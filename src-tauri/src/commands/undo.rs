use crate::error::AppError;
use serde::Serialize;
use std::path::Path;

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct RestoreReport {
    pub restored: u64,
    pub failed: u64,
}

/// ごみ箱から元のパスへ復元する(削除のUndo用)。
/// 同一パスの候補が複数ある場合は削除時刻が最新のものを選ぶ
#[tauri::command]
pub async fn restore_from_trash(paths: Vec<String>) -> Result<RestoreReport, AppError> {
    tauri::async_runtime::spawn_blocking(move || {
        let items = trash::os_limited::list().map_err(|e| AppError::msg(e.to_string()))?;
        let mut report = RestoreReport {
            restored: 0,
            failed: 0,
        };
        for target in &paths {
            let target_lower = target.to_lowercase();
            let best = items
                .iter()
                .filter(|i| {
                    Path::new(&i.original_parent)
                        .join(&i.name)
                        .to_string_lossy()
                        .to_lowercase()
                        == target_lower
                })
                .max_by_key(|i| i.time_deleted);
            match best {
                Some(item) => {
                    if trash::os_limited::restore_all([item.clone()]).is_ok() {
                        report.restored += 1;
                    } else {
                        report.failed += 1;
                    }
                }
                None => report.failed += 1,
            }
        }
        Ok(report)
    })
    .await
    .map_err(|e| AppError::msg(e.to_string()))?
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct TextPreview {
    pub text: String,
    pub truncated: bool,
}

const PREVIEW_MAX: u64 = 200_000;

/// テキストプレビュー用の先頭読み出し
#[tauri::command]
pub async fn read_text_preview(path: String) -> Result<TextPreview, AppError> {
    tauri::async_runtime::spawn_blocking(move || {
        use std::io::Read;
        let meta = std::fs::metadata(&path)?;
        let mut file = std::fs::File::open(&path)?;
        let mut buf = vec![0u8; PREVIEW_MAX.min(meta.len()) as usize];
        file.read_exact(&mut buf)?;
        Ok(TextPreview {
            text: String::from_utf8_lossy(&buf).into_owned(),
            truncated: meta.len() > PREVIEW_MAX,
        })
    })
    .await
    .map_err(|e| AppError::msg(e.to_string()))?
}
