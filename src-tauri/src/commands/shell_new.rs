// エクスプローラーの「新規作成」メニューと同じ、レジストリ (ShellNew) ベースの
// 新規ファイル種別の列挙と作成
use crate::error::AppError;
use serde::Serialize;
use std::io::Write;
use std::path::{Path, PathBuf};
use winreg::enums::HKEY_CLASSES_ROOT;
use winreg::RegKey;

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct ShellNewType {
    pub ext: String,
    pub label: String,
}

enum NewKind {
    NullFile,
    Data(Vec<u8>),
    Template(String),
}

/// 拡張子キー配下から ShellNew 定義を探す (直下 or プログレッシブID版サブキー)
fn find_shell_new(hkcr: &RegKey, ext: &str) -> Option<NewKind> {
    let ext_key = hkcr.open_subkey(ext).ok()?;
    let mut candidates: Vec<RegKey> = Vec::new();
    if let Ok(k) = ext_key.open_subkey("ShellNew") {
        candidates.push(k);
    }
    for sub in ext_key.enum_keys().flatten() {
        if let Ok(k) = ext_key.open_subkey(format!("{sub}\\ShellNew")) {
            candidates.push(k);
        }
    }
    for k in candidates {
        // Handler/Command ベース (ショートカット等) は対象外
        if k.get_raw_value("Command").is_ok() || k.get_raw_value("Handler").is_ok() {
            continue;
        }
        if let Ok(v) = k.get_value::<String, _>("FileName") {
            return Some(NewKind::Template(v));
        }
        if let Ok(v) = k.get_raw_value("Data") {
            return Some(NewKind::Data(v.bytes));
        }
        if k.get_raw_value("NullFile").is_ok() {
            return Some(NewKind::NullFile);
        }
    }
    None
}

/// 拡張子の表示名 (例: ".docx" → "Microsoft Word 文書")
fn label_for(hkcr: &RegKey, ext: &str) -> Option<String> {
    let progid: String = hkcr.open_subkey(ext).ok()?.get_value("").ok()?;
    if progid.is_empty() {
        return None;
    }
    let label: String = hkcr.open_subkey(&progid).ok()?.get_value("").ok()?;
    if label.trim().is_empty() {
        None
    } else {
        Some(label)
    }
}

/// 「新規作成」できるファイル種別を列挙する
#[tauri::command]
pub async fn list_shell_new() -> Result<Vec<ShellNewType>, AppError> {
    tauri::async_runtime::spawn_blocking(|| {
        let hkcr = RegKey::predef(HKEY_CLASSES_ROOT);
        let mut out: Vec<ShellNewType> = Vec::new();
        for key in hkcr.enum_keys().flatten() {
            if !key.starts_with('.') {
                continue;
            }
            // ショートカットは新規作成の対象にしない
            if key.eq_ignore_ascii_case(".lnk") {
                continue;
            }
            if find_shell_new(&hkcr, &key).is_none() {
                continue;
            }
            let Some(label) = label_for(&hkcr, &key) else {
                continue;
            };
            out.push(ShellNewType { ext: key, label });
        }
        out.sort_by(|a, b| a.label.to_lowercase().cmp(&b.label.to_lowercase()));
        out.dedup_by(|a, b| a.ext == b.ext);
        // Win11のストア版メモ帳環境では .txt にShellNewが無いことがあるため定番として先頭に足す
        if !out.iter().any(|t| t.ext.eq_ignore_ascii_case(".txt")) {
            out.insert(
                0,
                ShellNewType {
                    ext: ".txt".into(),
                    label: "テキスト ドキュメント".into(),
                },
            );
        }
        Ok(out)
    })
    .await
    .map_err(|e| AppError::msg(e.to_string()))?
}

fn unique_path(dir: &Path, name: &str, ext: &str) -> PathBuf {
    let mut cand = dir.join(format!("{name}{ext}"));
    let mut n = 2;
    while cand.exists() {
        cand = dir.join(format!("{name} ({n}){ext}"));
        n += 1;
    }
    cand
}

/// ShellNew定義に従って新規ファイルを作成する。作成したパスを返す
#[tauri::command]
pub async fn create_shell_new(dir: String, ext: String, name: String) -> Result<String, AppError> {
    tauri::async_runtime::spawn_blocking(move || {
        let hkcr = RegKey::predef(HKEY_CLASSES_ROOT);
        let kind = find_shell_new(&hkcr, &ext).unwrap_or(NewKind::NullFile);
        // nameに拡張子が含まれていれば外す (二重付与防止)
        let base = name
            .strip_suffix(&ext)
            .map(str::to_string)
            .unwrap_or(name);
        let path = unique_path(Path::new(&dir), base.trim_end_matches('.'), &ext);
        match kind {
            NewKind::NullFile => {
                std::fs::File::create(&path)?;
            }
            NewKind::Data(bytes) => {
                std::fs::File::create(&path)?.write_all(&bytes)?;
            }
            NewKind::Template(file) => {
                // テンプレートの場所: 絶対パス / %WINDIR%\ShellNew / ユーザーTemplates
                let src = [
                    PathBuf::from(&file),
                    PathBuf::from(std::env::var("WINDIR").unwrap_or_default())
                        .join("ShellNew")
                        .join(&file),
                    PathBuf::from(std::env::var("APPDATA").unwrap_or_default())
                        .join("Microsoft\\Windows\\Templates")
                        .join(&file),
                ]
                .into_iter()
                .find(|p| p.is_file());
                match src {
                    Some(src) => {
                        std::fs::copy(&src, &path)?;
                        // CopyFileExW はテンプレートの更新日時を引き継ぐため「今」に直す
                        // (エクスプローラーの新規作成と同じ見え方にする)
                        let f = std::fs::OpenOptions::new().write(true).open(&path)?;
                        let _ = f.set_modified(std::time::SystemTime::now());
                    }
                    None => {
                        std::fs::File::create(&path)?;
                    }
                }
            }
        }
        Ok(path.to_string_lossy().into_owned())
    })
    .await
    .map_err(|e| AppError::msg(e.to_string()))?
}
