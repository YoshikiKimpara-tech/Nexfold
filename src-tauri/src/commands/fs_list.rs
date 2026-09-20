use crate::error::AppError;
use serde::Serialize;
use std::os::windows::fs::MetadataExt;
use std::path::Path;

const ATTR_READONLY: u32 = 0x1;
const ATTR_HIDDEN: u32 = 0x2;
const ATTR_SYSTEM: u32 = 0x4;

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct FileEntry {
    pub name: String,
    pub path: String,
    pub is_dir: bool,
    pub size: u64,
    pub modified_ms: Option<i64>,
    pub is_hidden: bool,
    pub is_readonly: bool,
    pub ext: String,
}

pub(crate) fn to_entry(path: &Path, meta: &std::fs::Metadata) -> FileEntry {
    let name = path
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_default();
    let attrs = meta.file_attributes();
    let is_dir = meta.is_dir();
    let ext = if is_dir {
        String::new()
    } else {
        path.extension()
            .map(|e| e.to_string_lossy().to_lowercase())
            .unwrap_or_default()
    };
    let modified_ms = meta
        .modified()
        .ok()
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as i64);
    FileEntry {
        name,
        path: path.to_string_lossy().into_owned(),
        is_dir,
        size: if is_dir { 0 } else { meta.len() },
        modified_ms,
        is_hidden: attrs & (ATTR_HIDDEN | ATTR_SYSTEM) != 0,
        is_readonly: attrs & ATTR_READONLY != 0,
        ext,
    }
}

/// パスの種類を返す ("dir" / "file" / "none")。パスバーでファイルパス直打ちを開くために使う
#[tauri::command]
pub async fn path_kind(path: String) -> Result<String, AppError> {
    tauri::async_runtime::spawn_blocking(move || {
        let p = std::path::Path::new(&path);
        Ok(if p.is_dir() {
            "dir".to_string()
        } else if p.is_file() {
            "file".to_string()
        } else {
            "none".to_string()
        })
    })
    .await
    .map_err(|e| AppError::msg(e.to_string()))?
}

#[tauri::command]
pub async fn list_dir(path: String, show_hidden: bool) -> Result<Vec<FileEntry>, AppError> {
    tauri::async_runtime::spawn_blocking(move || {
        // 実フォルダでなければ zip の仮想パス (C:\a\b.zip\inner) として解釈を試みる
        let p = std::path::Path::new(&path);
        if !p.is_dir() {
            if let Some((zip, inner)) = crate::commands::archive::split_zip_path(p) {
                return crate::commands::archive::list_zip_children(&zip, &inner);
            }
        }
        let mut entries = Vec::new();
        for dirent in std::fs::read_dir(&path)? {
            let Ok(dirent) = dirent else { continue };
            // symlink_metadata: リパースポイント先の解決で固まるのを避ける
            let Ok(meta) = dirent.path().symlink_metadata() else {
                continue;
            };
            let entry = to_entry(&dirent.path(), &meta);
            if !show_hidden && entry.is_hidden {
                continue;
            }
            entries.push(entry);
        }
        Ok(entries)
    })
    .await
    .map_err(|e| AppError::msg(e.to_string()))?
}
