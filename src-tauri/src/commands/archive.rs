// ZIPアーカイブ: 圧縮/展開/仮想フォルダ閲覧
// 「C:\a\b.zip\inner\dir」のような仮想パスで zip の中身をフォルダのように扱う
use crate::commands::fs_list::FileEntry;
use crate::commands::fs_ops::{collect_totals, FileOpDone, OpCtx};
use crate::error::AppError;
use crate::state::OpRegistry;
use std::collections::BTreeMap;
use std::fs::File;
use std::io::{BufReader, BufWriter, Read, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::AtomicBool;
use std::sync::Arc;
use std::time::Instant;
use tauri::{AppHandle, Emitter, Manager};
use zip::write::SimpleFileOptions;
use zip::{CompressionMethod, ZipArchive, ZipWriter};

const CHUNK: usize = 1024 * 1024;
/// これ以上のファイルは zip64 で書く (圧縮後サイズが4GBを超えうるため余裕を持たせる)
const LARGE_FILE_THRESHOLD: u64 = 0xF000_0000;

/// パスの途中に実在する .zip ファイルがあれば (zipパス, 内部パス"a/b") に分解する
pub(crate) fn split_zip_path(path: &Path) -> Option<(PathBuf, String)> {
    let mut acc = PathBuf::new();
    let mut comps = path.components().peekable();
    while let Some(c) = comps.next() {
        acc.push(c);
        let is_zip = acc
            .extension()
            .map(|e| e.eq_ignore_ascii_case("zip"))
            .unwrap_or(false);
        if is_zip && acc.is_file() {
            let inner: Vec<String> = comps
                .map(|c| c.as_os_str().to_string_lossy().into_owned())
                .collect();
            return Some((acc, inner.join("/")));
        }
    }
    None
}

/// zip内のエントリ名をデコードする (UTF-8でなければ日本語Windows定番のShift_JISとして解釈)
fn decode_zip_name(raw: &[u8]) -> String {
    match std::str::from_utf8(raw) {
        Ok(s) => s.to_string(),
        Err(_) => encoding_rs::SHIFT_JIS.decode(raw).0.into_owned(),
    }
}

/// zip-slip対策: エントリ名を安全な相対パスに変換する
fn sanitize_rel(name: &str) -> PathBuf {
    let mut p = PathBuf::new();
    for seg in name.split(['/', '\\']) {
        if seg.is_empty() || seg == "." || seg == ".." || seg.contains(':') {
            continue;
        }
        p.push(seg);
    }
    p
}

/// ローカル時刻→UTCの補正 (ミリ秒)。UTC = local + bias
fn local_bias_ms() -> i64 {
    use windows::Win32::System::Time::GetTimeZoneInformation;
    let mut tzi = Default::default();
    let id = unsafe { GetTimeZoneInformation(&mut tzi) };
    let mut bias = tzi.Bias;
    if id == 2 {
        bias += tzi.DaylightBias;
    } else if id == 1 {
        bias += tzi.StandardBias;
    }
    (bias as i64) * 60_000
}

fn days_from_civil(y: i64, m: i64, d: i64) -> i64 {
    let y = if m <= 2 { y - 1 } else { y };
    let era = (if y >= 0 { y } else { y - 399 }) / 400;
    let yoe = y - era * 400;
    let doy = (153 * (if m > 2 { m - 3 } else { m + 9 }) + 2) / 5 + d - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146097 + doe - 719468
}

fn civil_from_days(z: i64) -> (i64, i64, i64) {
    let z = z + 719468;
    let era = (if z >= 0 { z } else { z - 146096 }) / 146097;
    let doe = z - era * 146097;
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
    let y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    (if m <= 2 { y + 1 } else { y }, m, d)
}

/// zipのDOS時刻(ローカル時刻)をUTCエポックmsへ
fn zip_dt_to_ms(dt: zip::DateTime) -> Option<i64> {
    let (y, mo, d) = (dt.year() as i64, dt.month() as i64, dt.day() as i64);
    if mo == 0 || d == 0 {
        return None;
    }
    let days = days_from_civil(y, mo, d);
    let local_ms = (days * 86400
        + dt.hour() as i64 * 3600
        + dt.minute() as i64 * 60
        + dt.second() as i64)
        * 1000;
    Some(local_ms + local_bias_ms())
}

/// ファイルの更新日時をzipのDOS時刻(ローカル時刻)へ
fn mtime_to_zip_dt(meta: &std::fs::Metadata) -> Option<zip::DateTime> {
    let ms = meta
        .modified()
        .ok()?
        .duration_since(std::time::UNIX_EPOCH)
        .ok()?
        .as_millis() as i64;
    let local = ms - local_bias_ms();
    let secs = local.div_euclid(1000);
    let days = secs.div_euclid(86400);
    let rem = secs.rem_euclid(86400);
    let (y, mo, d) = civil_from_days(days);
    zip::DateTime::from_date_and_time(
        y as u16,
        mo as u8,
        d as u8,
        (rem / 3600) as u8,
        ((rem % 3600) / 60) as u8,
        (rem % 60) as u8,
    )
    .ok()
}

/// zip内の指定ディレクトリ直下のエントリを列挙する (仮想フォルダ閲覧用)
pub(crate) fn list_zip_children(zip_path: &Path, inner: &str) -> Result<Vec<FileEntry>, AppError> {
    let file = File::open(zip_path)?;
    let mut ar = ZipArchive::new(BufReader::new(file)).map_err(|e| AppError::msg(e.to_string()))?;
    let prefix = if inner.is_empty() {
        String::new()
    } else {
        format!("{}/", inner)
    };
    // name -> (is_dir, size, modified)
    let mut map: BTreeMap<String, (bool, u64, Option<i64>)> = BTreeMap::new();
    for i in 0..ar.len() {
        let e = ar
            .by_index_raw(i)
            .map_err(|e| AppError::msg(e.to_string()))?;
        let raw_name = decode_zip_name(e.name_raw());
        let is_dir_entry = raw_name.ends_with('/');
        let name = raw_name.trim_end_matches('/');
        if !name.starts_with(&prefix) || name.len() <= prefix.len() {
            continue;
        }
        let rest = &name[prefix.len()..];
        match rest.find('/') {
            // さらに深い階層のエントリ → 直下の中間ディレクトリだけ登録
            Some(p) => {
                map.entry(rest[..p].to_string())
                    .or_insert((true, 0, None));
            }
            None => {
                let modified = e.last_modified().and_then(zip_dt_to_ms);
                let entry = map.entry(rest.to_string()).or_insert((is_dir_entry, 0, None));
                *entry = (is_dir_entry, e.size(), modified);
            }
        }
    }
    let base = zip_path.to_string_lossy();
    let inner_win = inner.replace('/', "\\");
    Ok(map
        .into_iter()
        .map(|(name, (is_dir, size, modified_ms))| {
            let path = if inner_win.is_empty() {
                format!("{}\\{}", base, name)
            } else {
                format!("{}\\{}\\{}", base, inner_win, name)
            };
            let ext = if is_dir {
                String::new()
            } else {
                name.rsplit('.')
                    .next()
                    .filter(|e| e.len() < name.len())
                    .map(|e| e.to_lowercase())
                    .unwrap_or_default()
            };
            FileEntry {
                name,
                path,
                is_dir,
                size: if is_dir { 0 } else { size },
                modified_ms,
                is_hidden: false,
                is_readonly: false,
                ext,
            }
        })
        .collect())
}

/// zip内の1ファイルを一時フォルダへ展開してそのパスを返す (ダブルクリックで開く用)
pub(crate) fn extract_entry_to_temp(zip_path: &Path, inner: &str) -> Result<String, AppError> {
    let file = File::open(zip_path)?;
    let mut ar = ZipArchive::new(BufReader::new(file)).map_err(|e| AppError::msg(e.to_string()))?;
    let idx = (0..ar.len())
        .find(|&i| {
            ar.by_index_raw(i)
                .map(|e| decode_zip_name(e.name_raw()).trim_end_matches('/') == inner)
                .unwrap_or(false)
        })
        .ok_or_else(|| AppError::msg("zip内にエントリが見つかりません"))?;

    // zipパス+内部パスのハッシュで一時フォルダを分ける (同名ファイルの衝突防止)
    use std::hash::{Hash, Hasher};
    let mut h = std::collections::hash_map::DefaultHasher::new();
    zip_path.hash(&mut h);
    inner.hash(&mut h);
    let dir = std::env::temp_dir()
        .join("CustomExplorerZip")
        .join(format!("{:016x}", h.finish()));
    std::fs::create_dir_all(&dir)?;
    let fname = inner.rsplit('/').next().unwrap_or(inner);
    let out_path = dir.join(sanitize_rel(fname));

    let mut entry = ar.by_index(idx).map_err(|e| AppError::msg(e.to_string()))?;
    let mut out = File::create(&out_path)?;
    std::io::copy(&mut entry, &mut out)?;
    Ok(out_path.to_string_lossy().into_owned())
}

fn emit_done(app: &AppHandle, op_id: &str, result: &Result<String, AppError>) {
    let canceled = matches!(result, Err(AppError::Message(m)) if m == "__canceled__");
    let error = match result {
        Err(e) if !canceled => Some(e.to_string()),
        _ => None,
    };
    let _ = app.emit(
        "file-op:done",
        FileOpDone {
            op_id: op_id.to_string(),
            error,
            canceled,
        },
    );
}

/// 名前衝突しないパスを作る ("name.zip" → "name (2).zip")
fn unique_dest(dir: &Path, stem: &str, ext: &str) -> PathBuf {
    let mut cand = dir.join(format!("{}{}", stem, ext));
    let mut n = 2;
    while cand.exists() {
        cand = dir.join(format!("{} ({}){}", stem, n, ext));
        n += 1;
    }
    cand
}

fn zip_write_path(
    zw: &mut ZipWriter<BufWriter<File>>,
    src: &Path,
    rel: &str,
    ctx: &mut OpCtx,
) -> Result<(), AppError> {
    if ctx.canceled() {
        return Err(AppError::msg("__canceled__"));
    }
    let meta = src.symlink_metadata()?;
    if meta.is_dir() {
        zw.add_directory(format!("{}/", rel), SimpleFileOptions::default())
            .map_err(|e| AppError::msg(e.to_string()))?;
        for e in std::fs::read_dir(src)? {
            let e = e?;
            let child_rel = format!("{}/{}", rel, e.file_name().to_string_lossy());
            zip_write_path(zw, &e.path(), &child_rel, ctx)?;
        }
    } else {
        let mut opts = SimpleFileOptions::default()
            .compression_method(CompressionMethod::Deflated)
            .large_file(meta.len() >= LARGE_FILE_THRESHOLD);
        if let Some(dt) = mtime_to_zip_dt(&meta) {
            opts = opts.last_modified_time(dt);
        }
        ctx.current_name = src
            .file_name()
            .map(|n| n.to_string_lossy().into_owned())
            .unwrap_or_default();
        zw.start_file(rel, opts)
            .map_err(|e| AppError::msg(e.to_string()))?;
        let mut reader = File::open(src)?;
        let mut buf = vec![0u8; CHUNK];
        loop {
            if ctx.canceled() {
                return Err(AppError::msg("__canceled__"));
            }
            let n = reader.read(&mut buf)?;
            if n == 0 {
                break;
            }
            zw.write_all(&buf[..n])?;
            ctx.done_bytes += n as u64;
            ctx.emit_progress(false);
        }
        ctx.done_count += 1;
        ctx.emit_progress(false);
    }
    Ok(())
}

/// 選択項目を dest_dir\base_name.zip に圧縮する。作成したzipのパスを返す
#[tauri::command]
pub async fn zip_create(
    app: AppHandle,
    op_id: String,
    sources: Vec<String>,
    dest_dir: String,
    base_name: String,
) -> Result<String, AppError> {
    tauri::async_runtime::spawn_blocking(move || {
        let cancel = Arc::new(AtomicBool::new(false));
        app.state::<OpRegistry>()
            .0
            .insert(op_id.clone(), cancel.clone());

        let dest = unique_dest(Path::new(&dest_dir), &base_name, ".zip");
        let result: Result<String, AppError> = (|| {
            let mut ctx = OpCtx {
                app: app.clone(),
                op_id: op_id.clone(),
                cancel: cancel.clone(),
                done_count: 0,
                total_count: 0,
                done_bytes: 0,
                total_bytes: 0,
                current_name: String::new(),
                last_emit: Instant::now(),
            };
            for src in &sources {
                let _ = collect_totals(Path::new(src), &mut ctx.total_count, &mut ctx.total_bytes);
            }
            ctx.emit_progress(true);

            let mut zw = ZipWriter::new(BufWriter::new(File::create(&dest)?));
            for src in &sources {
                let p = Path::new(src);
                let rel = p
                    .file_name()
                    .map(|n| n.to_string_lossy().into_owned())
                    .ok_or_else(|| AppError::msg("不正なパスです"))?;
                zip_write_path(&mut zw, p, &rel, &mut ctx)?;
            }
            zw.finish().map_err(|e| AppError::msg(e.to_string()))?;
            ctx.emit_progress(true);
            Ok(dest.to_string_lossy().into_owned())
        })();

        if result.is_err() {
            let _ = std::fs::remove_file(&dest); // 書きかけを残さない
        }
        app.state::<OpRegistry>().0.remove(&op_id);
        emit_done(&app, &op_id, &result);
        result
    })
    .await
    .map_err(|e| AppError::msg(e.to_string()))?
}

/// zipを dest_dir\<zip名> フォルダへ展開する。作成したフォルダのパスを返す
#[tauri::command]
pub async fn zip_extract(
    app: AppHandle,
    op_id: String,
    zip_path: String,
    dest_dir: String,
) -> Result<String, AppError> {
    tauri::async_runtime::spawn_blocking(move || {
        let cancel = Arc::new(AtomicBool::new(false));
        app.state::<OpRegistry>()
            .0
            .insert(op_id.clone(), cancel.clone());

        let stem = Path::new(&zip_path)
            .file_stem()
            .map(|s| s.to_string_lossy().into_owned())
            .unwrap_or_else(|| "アーカイブ".into());
        let dest = unique_dest(Path::new(&dest_dir), &stem, "");
        let result: Result<String, AppError> = (|| {
            let file = File::open(&zip_path)?;
            let mut ar =
                ZipArchive::new(BufReader::new(file)).map_err(|e| AppError::msg(e.to_string()))?;
            let mut ctx = OpCtx {
                app: app.clone(),
                op_id: op_id.clone(),
                cancel: cancel.clone(),
                done_count: 0,
                total_count: 0,
                done_bytes: 0,
                total_bytes: 0,
                current_name: String::new(),
                last_emit: Instant::now(),
            };
            for i in 0..ar.len() {
                if let Ok(e) = ar.by_index_raw(i) {
                    if !e.is_dir() {
                        ctx.total_count += 1;
                        ctx.total_bytes += e.size();
                    }
                }
            }
            ctx.emit_progress(true);

            std::fs::create_dir_all(&dest)?;
            for i in 0..ar.len() {
                if ctx.canceled() {
                    return Err(AppError::msg("__canceled__"));
                }
                let mut entry = ar.by_index(i).map_err(|e| AppError::msg(e.to_string()))?;
                let name = decode_zip_name(entry.name_raw());
                let is_dir = name.ends_with('/');
                let rel = sanitize_rel(&name);
                if rel.as_os_str().is_empty() {
                    continue;
                }
                let out_path = dest.join(&rel);
                if is_dir {
                    std::fs::create_dir_all(&out_path)?;
                    continue;
                }
                if let Some(parent) = out_path.parent() {
                    std::fs::create_dir_all(parent)?;
                }
                ctx.current_name = rel
                    .file_name()
                    .map(|n| n.to_string_lossy().into_owned())
                    .unwrap_or_default();
                let mut out = File::create(&out_path)?;
                let mut buf = vec![0u8; CHUNK];
                loop {
                    if ctx.canceled() {
                        drop(out);
                        let _ = std::fs::remove_file(&out_path);
                        return Err(AppError::msg("__canceled__"));
                    }
                    let n = entry.read(&mut buf)?;
                    if n == 0 {
                        break;
                    }
                    out.write_all(&buf[..n])?;
                    ctx.done_bytes += n as u64;
                    ctx.emit_progress(false);
                }
                ctx.done_count += 1;
                ctx.emit_progress(false);
            }
            ctx.emit_progress(true);
            Ok(dest.to_string_lossy().into_owned())
        })();

        if result.is_err() {
            let _ = std::fs::remove_dir_all(&dest); // 展開しかけを残さない
        }
        app.state::<OpRegistry>().0.remove(&op_id);
        emit_done(&app, &op_id, &result);
        result
    })
    .await
    .map_err(|e| AppError::msg(e.to_string()))?
}
