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
    /// NULバイトを含むなどテキストとして表示できない実体
    pub binary: bool,
}

const PREVIEW_MAX: u64 = 200_000;

/// 文字コードを判別してデコードする (BOM → UTF-8 → Shift_JIS の順で判定)
fn decode_preview(buf: &[u8]) -> String {
    if buf.starts_with(&[0xEF, 0xBB, 0xBF]) {
        return String::from_utf8_lossy(&buf[3..]).into_owned();
    }
    if buf.starts_with(&[0xFF, 0xFE]) {
        return encoding_rs::UTF_16LE.decode(&buf[2..]).0.into_owned();
    }
    if buf.starts_with(&[0xFE, 0xFF]) {
        return encoding_rs::UTF_16BE.decode(&buf[2..]).0.into_owned();
    }
    match std::str::from_utf8(buf) {
        Ok(s) => s.to_string(),
        // 読み切り位置でマルチバイト文字が途切れているだけなら UTF-8 として扱う
        Err(e) if e.error_len().is_none() && buf.len() - e.valid_up_to() <= 3 => {
            String::from_utf8_lossy(buf).into_owned()
        }
        // UTF-8として不正 → 日本語Windows定番の Shift_JIS として解釈
        Err(_) => encoding_rs::SHIFT_JIS.decode(buf).0.into_owned(),
    }
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct FileStat {
    pub mtime_ms: f64,
    pub size: u64,
}

/// 更新日時とサイズだけ返す (プレビュー表示中の外部変更検知用。1秒ごとに呼ばれるので軽量に)
#[tauri::command]
pub fn file_stat(path: String) -> Result<FileStat, AppError> {
    let meta = std::fs::metadata(&path)?;
    let mtime_ms = meta
        .modified()
        .ok()
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|d| d.as_secs_f64() * 1000.0)
        .unwrap_or(0.0);
    Ok(FileStat { mtime_ms, size: meta.len() })
}

/// テキストプレビュー用の先頭読み出し
#[tauri::command]
pub async fn read_text_preview(
    path: String,
    max_bytes: Option<u64>,
) -> Result<TextPreview, AppError> {
    tauri::async_runtime::spawn_blocking(move || {
        use std::io::Read;
        // 既定200KB。HTMLレンダリング等は呼び出し側が大きめの上限を指定する (最大16MB)
        let cap = max_bytes.unwrap_or(PREVIEW_MAX).min(16_000_000);
        let meta = std::fs::metadata(&path)?;
        let mut file = std::fs::File::open(&path)?;
        let mut buf = vec![0u8; cap.min(meta.len()) as usize];
        file.read_exact(&mut buf)?;
        // UTF-16 (BOM付き) はNULを含むため、BOMなしでNULがあればバイナリとみなす
        let has_bom = buf.starts_with(&[0xEF, 0xBB, 0xBF])
            || buf.starts_with(&[0xFF, 0xFE])
            || buf.starts_with(&[0xFE, 0xFF]);
        let binary = !has_bom && buf.iter().take(8192).any(|&b| b == 0);
        Ok(TextPreview {
            text: if binary {
                String::new()
            } else {
                decode_preview(&buf)
            },
            truncated: meta.len() > cap,
            binary,
        })
    })
    .await
    .map_err(|e| AppError::msg(e.to_string()))?
}
