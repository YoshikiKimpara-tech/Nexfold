use crate::commands::rename_batch::validate_name;
use crate::error::AppError;
use crate::state::OpRegistry;
use serde::Serialize;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager, State};

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct FileOpProgress {
    op_id: String,
    current_name: String,
    done_count: u64,
    total_count: u64,
    done_bytes: u64,
    total_bytes: u64,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub(crate) struct FileOpDone {
    pub(crate) op_id: String,
    pub(crate) error: Option<String>,
    pub(crate) canceled: bool,
}

const CHUNK: usize = 1024 * 1024;
const EMIT_INTERVAL: Duration = Duration::from_millis(100);

pub(crate) struct OpCtx {
    pub(crate) app: AppHandle,
    pub(crate) op_id: String,
    pub(crate) cancel: Arc<AtomicBool>,
    pub(crate) done_count: u64,
    pub(crate) total_count: u64,
    pub(crate) done_bytes: u64,
    pub(crate) total_bytes: u64,
    pub(crate) current_name: String,
    pub(crate) last_emit: Instant,
}

impl OpCtx {
    pub(crate) fn canceled(&self) -> bool {
        self.cancel.load(Ordering::Relaxed)
    }

    pub(crate) fn emit_progress(&mut self, force: bool) {
        if !force && self.last_emit.elapsed() < EMIT_INTERVAL {
            return;
        }
        let _ = self.app.emit(
            "file-op:progress",
            FileOpProgress {
                op_id: self.op_id.clone(),
                current_name: self.current_name.clone(),
                done_count: self.done_count,
                total_count: self.total_count,
                done_bytes: self.done_bytes,
                total_bytes: self.total_bytes,
            },
        );
        self.last_emit = Instant::now();
    }
}

/// 総ファイル数と総バイト数を数える(進捗の分母)
/// FILE_ATTRIBUTE_REPARSE_POINT (ジャンクション/シンボリックリンク)
const ATTR_REPARSE_POINT: u32 = 0x400;

/// symlink_metadata ではジャンクションも is_dir()=false になるため、属性で判定する
fn is_reparse_point(meta: &std::fs::Metadata) -> bool {
    use std::os::windows::fs::MetadataExt;
    meta.file_attributes() & ATTR_REPARSE_POINT != 0
}

pub(crate) fn collect_totals(path: &Path, count: &mut u64, bytes: &mut u64) -> std::io::Result<()> {
    let meta = path.symlink_metadata()?;
    // リンクはサイズ集計の対象外 (コピー側で明示エラーにする)
    if is_reparse_point(&meta) {
        return Ok(());
    }
    if meta.is_dir() {
        for e in std::fs::read_dir(path)? {
            let e = e?;
            collect_totals(&e.path(), count, bytes)?;
        }
    } else {
        *count += 1;
        *bytes += meta.len();
    }
    Ok(())
}

fn copy_file_chunked(src: &Path, dst: &Path, ctx: &mut OpCtx) -> Result<(), AppError> {
    let mut reader = std::fs::File::open(src)?;
    let mut writer = std::fs::File::create(dst)?;
    let mut buf = vec![0u8; CHUNK];
    loop {
        if ctx.canceled() {
            drop(writer);
            let _ = std::fs::remove_file(dst); // 書きかけを残さない
            return Err(AppError::msg("__canceled__"));
        }
        let n = reader.read(&mut buf)?;
        if n == 0 {
            break;
        }
        writer.write_all(&buf[..n])?;
        ctx.done_bytes += n as u64;
        ctx.emit_progress(false);
    }
    Ok(())
}

fn copy_recursive(src: &Path, dst: &Path, ctx: &mut OpCtx) -> Result<(), AppError> {
    if ctx.canceled() {
        return Err(AppError::msg("__canceled__"));
    }
    let meta = src.symlink_metadata()?;
    // ジャンクション/シンボリックリンクは対象外にする。ファイルリンクは暗黙に
    // リンク先の中身を実体として複製してしまい、移動ではリンクが実体コピーに化けるため
    if is_reparse_point(&meta) {
        return Err(AppError::msg(format!(
            "ジャンクション/シンボリックリンクはコピー・移動できません: {}",
            src.display()
        )));
    }
    if meta.is_dir() {
        std::fs::create_dir_all(dst)?;
        for e in std::fs::read_dir(src)? {
            let e = e?;
            copy_recursive(&e.path(), &dst.join(e.file_name()), ctx)?;
        }
    } else {
        ctx.current_name = src
            .file_name()
            .map(|n| n.to_string_lossy().into_owned())
            .unwrap_or_default();
        copy_file_chunked(src, dst, ctx)?;
        ctx.done_count += 1;
        ctx.emit_progress(false);
    }
    Ok(())
}

/// 「xxx - コピー」「xxx - コピー (2)」形式で衝突しない複製先を作る (Explorer風)
fn unique_copy_dest(dst: &Path) -> PathBuf {
    let parent = dst.parent().map(Path::to_path_buf).unwrap_or_default();
    let file_name = dst
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_default();
    // フォルダは拡張子分割しない
    let (stem, ext) = if dst.is_dir() {
        (file_name.clone(), String::new())
    } else {
        match file_name.rfind('.') {
            Some(p) if p > 0 => (file_name[..p].to_string(), file_name[p..].to_string()),
            _ => (file_name.clone(), String::new()),
        }
    };
    let mut cand = parent.join(format!("{} - コピー{}", stem, ext));
    let mut n = 2;
    while cand.exists() {
        cand = parent.join(format!("{} - コピー ({}){}", stem, n, ext));
        n += 1;
    }
    cand
}

fn dest_path_for(src: &str, dest_dir: &str) -> Result<(PathBuf, PathBuf), AppError> {
    let src_path = PathBuf::from(src);
    let name = src_path
        .file_name()
        .ok_or_else(|| AppError::msg("不正なパスです"))?
        .to_owned();
    let dst = Path::new(dest_dir).join(name);
    Ok((src_path, dst))
}

fn run_op(
    app: AppHandle,
    op_id: String,
    sources: Vec<String>,
    dest_dir: String,
    overwrite: bool,
    is_move: bool,
    rename_on_conflict: bool,
) -> Result<Vec<String>, AppError> {
    let cancel = Arc::new(AtomicBool::new(false));
    app.state::<OpRegistry>().0.insert(op_id.clone(), cancel.clone());

    let result: Result<Vec<String>, AppError> = (|| {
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

        // 移動はまず同一ボリューム内の rename(瞬時)を試し、残りだけコピー対象にする
        let mut created: Vec<String> = Vec::new();
        let mut to_copy: Vec<(PathBuf, PathBuf)> = Vec::new();
        for src in &sources {
            let (src_path, mut dst) = dest_path_for(src, &dest_dir)?;
            if src_path == dst {
                // 同じ場所: コピーで複製指定なら「- コピー」名で複製、それ以外は no-op
                if rename_on_conflict && !is_move {
                    dst = unique_copy_dest(&dst);
                } else {
                    continue;
                }
            } else if dst.exists() {
                if rename_on_conflict && !is_move {
                    dst = unique_copy_dest(&dst);
                } else if !overwrite {
                    continue; // 衝突スキップ(事前に exists_conflicts で確認済みの想定)
                } else if dst.is_dir() {
                    std::fs::remove_dir_all(&dst)?;
                } else {
                    std::fs::remove_file(&dst)?;
                }
            }
            if is_move {
                if std::fs::rename(&src_path, &dst).is_ok() {
                    created.push(dst.to_string_lossy().into_owned());
                    continue;
                }
            }
            to_copy.push((src_path, dst));
        }

        for (src, _) in &to_copy {
            let _ = collect_totals(src, &mut ctx.total_count, &mut ctx.total_bytes);
        }
        ctx.emit_progress(true);

        for (src, dst) in &to_copy {
            copy_recursive(src, dst, &mut ctx)?;
            if is_move {
                if src.is_dir() {
                    std::fs::remove_dir_all(src)?;
                } else {
                    std::fs::remove_file(src)?;
                }
            }
            created.push(dst.to_string_lossy().into_owned());
        }
        ctx.emit_progress(true);
        Ok(created)
    })();

    app.state::<OpRegistry>().0.remove(&op_id);
    let canceled = matches!(&result, Err(AppError::Message(m)) if m == "__canceled__");
    let error = match &result {
        Err(e) if !canceled => Some(e.to_string()),
        _ => None,
    };
    let _ = app.emit(
        "file-op:done",
        FileOpDone {
            op_id,
            error: error.clone(),
            canceled,
        },
    );
    if canceled { Ok(Vec::new()) } else { result }
}

/// テキストファイルの読み書き (お気に入りのインポート/エクスポート等)
#[tauri::command]
pub async fn read_text_file(path: String) -> Result<String, AppError> {
    tauri::async_runtime::spawn_blocking(move || Ok(std::fs::read_to_string(&path)?))
        .await
        .map_err(|e| AppError::msg(e.to_string()))?
}

/// 1ファイルの単純コピー (進捗・競合処理なし。スクラップが画像を attachments に取り込むときに使う)
#[tauri::command]
pub async fn copy_file(src: String, dst: String) -> Result<(), AppError> {
    tauri::async_runtime::spawn_blocking(move || {
        if let Some(parent) = std::path::Path::new(&dst).parent() {
            std::fs::create_dir_all(parent)?;
        }
        std::fs::copy(&src, &dst)?;
        Ok(())
    })
    .await
    .map_err(|e| AppError::msg(e.to_string()))?
}

#[tauri::command]
pub async fn write_text_file(path: String, content: String) -> Result<(), AppError> {
    tauri::async_runtime::spawn_blocking(move || {
        // 設定フォルダ内の新しいサブフォルダ (scraps/ 等) に初めて書くときのために親を作る
        if let Some(parent) = std::path::Path::new(&path).parent() {
            std::fs::create_dir_all(parent)?;
        }
        Ok(std::fs::write(&path, content)?)
    })
        .await
        .map_err(|e| AppError::msg(e.to_string()))?
}

#[tauri::command]
pub async fn copy_items(
    app: AppHandle,
    op_id: String,
    sources: Vec<String>,
    dest_dir: String,
    overwrite: bool,
    rename_on_conflict: bool,
) -> Result<Vec<String>, AppError> {
    tauri::async_runtime::spawn_blocking(move || {
        run_op(app, op_id, sources, dest_dir, overwrite, false, rename_on_conflict)
    })
    .await
    .map_err(|e| AppError::msg(e.to_string()))?
}

#[tauri::command]
pub async fn move_items(
    app: AppHandle,
    op_id: String,
    sources: Vec<String>,
    dest_dir: String,
    overwrite: bool,
) -> Result<Vec<String>, AppError> {
    tauri::async_runtime::spawn_blocking(move || {
        run_op(app, op_id, sources, dest_dir, overwrite, true, false)
    })
    .await
    .map_err(|e| AppError::msg(e.to_string()))?
}

#[tauri::command]
pub fn cancel_file_op(state: State<'_, OpRegistry>, op_id: String) {
    if let Some(flag) = state.0.get(&op_id) {
        flag.store(true, Ordering::Relaxed);
    }
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TrashOutcome {
    /// 実際に削除 (ごみ箱行き/完全削除) できたパス。部分失敗でもUndo対象を正しく追跡できるよう返す
    pub deleted: Vec<String>,
    pub errors: Vec<String>,
}

#[tauri::command]
pub async fn delete_to_trash(paths: Vec<String>) -> Result<TrashOutcome, AppError> {
    tauri::async_runtime::spawn_blocking(move || {
        let mut deleted: Vec<String> = Vec::new();
        let mut errors: Vec<String> = Vec::new();
        for p in &paths {
            if trash::delete(p).is_ok() {
                deleted.push(p.clone());
                continue;
            }
            // ネットワーク共有 (UNC / ネットワークドライブ) などごみ箱に入れられない
            // 場所は Explorer と同様に完全削除へフォールバックする
            let path = Path::new(p);
            let fallback = if path.is_dir() {
                std::fs::remove_dir_all(path)
            } else {
                std::fs::remove_file(path)
            };
            match fallback {
                Ok(()) => deleted.push(p.clone()),
                Err(e) => errors.push(format!("{}: {}", p, e)),
            }
        }
        Ok(TrashOutcome { deleted, errors })
    })
    .await
    .map_err(|e| AppError::msg(e.to_string()))?
}

#[tauri::command]
pub fn create_folder(parent: String, name: String) -> Result<String, AppError> {
    validate_name(&name).map_err(AppError::Message)?;
    let parent = PathBuf::from(parent);
    let mut candidate = parent.join(&name);
    let mut i = 2;
    while candidate.exists() {
        candidate = parent.join(format!("{} ({})", name, i));
        i += 1;
    }
    std::fs::create_dir(&candidate)?;
    Ok(candidate.to_string_lossy().into_owned())
}

#[tauri::command]
pub fn rename_item(path: String, new_name: String) -> Result<String, AppError> {
    validate_name(&new_name).map_err(AppError::Message)?;
    let old = PathBuf::from(&path);
    let parent = old
        .parent()
        .ok_or_else(|| AppError::msg("不正なパスです"))?;
    let new_path = parent.join(&new_name);
    if new_path == old {
        return Ok(path);
    }
    // 大文字小文字だけの変更は同名判定から除外
    if new_path.exists()
        && old.to_string_lossy().to_lowercase() != new_path.to_string_lossy().to_lowercase()
    {
        return Err(AppError::msg("同名のファイルが既に存在します"));
    }
    std::fs::rename(&old, &new_path)?;
    Ok(new_path.to_string_lossy().into_owned())
}

/// ペースト/ドロップ前の衝突検出。衝突するファイル名(拡張子付き)を返す
#[tauri::command]
pub fn exists_conflicts(sources: Vec<String>, dest_dir: String) -> Result<Vec<String>, AppError> {
    let mut conflicts = Vec::new();
    for src in &sources {
        let (src_path, dst) = dest_path_for(src, &dest_dir)?;
        if src_path != dst && dst.exists() {
            conflicts.push(
                dst.file_name()
                    .map(|n| n.to_string_lossy().into_owned())
                    .unwrap_or_default(),
            );
        }
    }
    Ok(conflicts)
}
