use crate::error::AppError;
use serde::Serialize;
use std::os::windows::fs::MetadataExt;
use std::path::{Path, PathBuf};
use windows::core::PCWSTR;
use windows::Win32::UI::Shell::{SHEmptyRecycleBinW, SHQueryRecycleBinW, SHQUERYRBINFO};

const SHERB_NOCONFIRMATION: u32 = 0x1;
const SHERB_NOPROGRESSUI: u32 = 0x2;
const SHERB_NOSOUND: u32 = 0x4;
const ATTR_REPARSE_POINT: u32 = 0x400;

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct CleanupCategory {
    pub id: String,
    pub path: Option<String>,
    pub bytes: u64,
    pub count: u64,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct JunkItem {
    pub path: String,
    pub bytes: u64,
    pub kind: String,
    pub is_dir: bool,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct DeleteReport {
    pub freed_bytes: u64,
    pub deleted: u64,
    pub failed: u64,
}

/// リパースポイント(ジャンクション/シンボリックリンク)には潜らない再帰サイズ集計
fn dir_stats(path: &Path) -> (u64, u64) {
    let mut bytes = 0u64;
    let mut count = 0u64;
    let Ok(rd) = std::fs::read_dir(path) else {
        return (0, 0);
    };
    for e in rd.flatten() {
        let Ok(meta) = e.path().symlink_metadata() else {
            continue;
        };
        if meta.file_attributes() & ATTR_REPARSE_POINT != 0 {
            continue;
        }
        if meta.is_dir() {
            let (b, c) = dir_stats(&e.path());
            bytes += b;
            count += c;
        } else {
            bytes += meta.len();
            count += 1;
        }
    }
    (bytes, count)
}

fn entry_size(path: &Path) -> u64 {
    match path.symlink_metadata() {
        Ok(m) if m.is_dir() => dir_stats(path).0,
        Ok(m) => m.len(),
        Err(_) => 0,
    }
}

/// クリーンアップで消さない保護対象 (copilot系の一時ファイル/キャッシュ)
fn is_protected_temp(name_lower: &str) -> bool {
    name_lower.contains("copilot")
}

/// Tempカテゴリのサイズ集計 (保護対象はスキップし、削除対象と表示を一致させる)
fn temp_stats(dir: &Path) -> (u64, u64) {
    let mut bytes = 0u64;
    let mut count = 0u64;
    let Ok(rd) = std::fs::read_dir(dir) else {
        return (0, 0);
    };
    for e in rd.flatten() {
        let name_lower = e.file_name().to_string_lossy().to_lowercase();
        if is_protected_temp(&name_lower) {
            continue;
        }
        let Ok(meta) = e.path().symlink_metadata() else {
            continue;
        };
        if meta.file_attributes() & ATTR_REPARSE_POINT != 0 {
            continue;
        }
        if meta.is_dir() {
            let (b, c) = dir_stats(&e.path());
            bytes += b;
            count += c;
        } else {
            bytes += meta.len();
            count += 1;
        }
    }
    (bytes, count)
}

fn windows_temp() -> PathBuf {
    let windir = std::env::var("SystemRoot").unwrap_or_else(|_| "C:\\Windows".into());
    Path::new(&windir).join("Temp")
}

fn recycle_bin_stats() -> (u64, u64) {
    unsafe {
        let mut info = SHQUERYRBINFO {
            cbSize: std::mem::size_of::<SHQUERYRBINFO>() as u32,
            ..Default::default()
        };
        if SHQueryRecycleBinW(PCWSTR::null(), &mut info).is_ok() {
            (info.i64Size.max(0) as u64, info.i64NumItems.max(0) as u64)
        } else {
            (0, 0)
        }
    }
}

/// システム系クリーンアップ対象のサイズを調べる
#[tauri::command]
pub async fn scan_cleanup() -> Result<Vec<CleanupCategory>, AppError> {
    tauri::async_runtime::spawn_blocking(|| {
        let mut result = Vec::new();

        let user_temp = std::env::temp_dir();
        let (bytes, count) = temp_stats(&user_temp);
        result.push(CleanupCategory {
            id: "user_temp".into(),
            path: Some(user_temp.to_string_lossy().into_owned()),
            bytes,
            count,
        });

        let win_temp = windows_temp();
        let (bytes, count) = temp_stats(&win_temp);
        result.push(CleanupCategory {
            id: "windows_temp".into(),
            path: Some(win_temp.to_string_lossy().into_owned()),
            bytes,
            count,
        });

        let (bytes, count) = recycle_bin_stats();
        result.push(CleanupCategory {
            id: "recycle_bin".into(),
            path: None,
            bytes,
            count,
        });

        Ok(result)
    })
    .await
    .map_err(|e| AppError::msg(e.to_string()))?
}

/// 一時フォルダの中身を削除(使用中のファイルはスキップ)
fn clean_temp_dir(dir: &Path, report: &mut DeleteReport) {
    let Ok(rd) = std::fs::read_dir(dir) else {
        return;
    };
    for e in rd.flatten() {
        let path = e.path();
        // copilot系の一時ファイルは消さない (ユーザー指定の保護対象)
        let name_lower = e.file_name().to_string_lossy().to_lowercase();
        if is_protected_temp(&name_lower) {
            continue;
        }
        let size = entry_size(&path);
        let ok = match path.symlink_metadata() {
            Ok(m) if m.is_dir() && m.file_attributes() & ATTR_REPARSE_POINT == 0 => {
                std::fs::remove_dir_all(&path).is_ok()
            }
            Ok(m) if m.is_dir() => std::fs::remove_dir(&path).is_ok(),
            Ok(_) => std::fs::remove_file(&path).is_ok(),
            Err(_) => false,
        };
        if ok {
            report.freed_bytes += size;
            report.deleted += 1;
        } else {
            report.failed += 1;
        }
    }
}

#[tauri::command]
pub async fn run_cleanup(categories: Vec<String>) -> Result<DeleteReport, AppError> {
    tauri::async_runtime::spawn_blocking(move || {
        let mut report = DeleteReport {
            freed_bytes: 0,
            deleted: 0,
            failed: 0,
        };
        for cat in &categories {
            match cat.as_str() {
                "user_temp" => clean_temp_dir(&std::env::temp_dir(), &mut report),
                "windows_temp" => clean_temp_dir(&windows_temp(), &mut report),
                "recycle_bin" => {
                    let (bytes, count) = recycle_bin_stats();
                    let ok = unsafe {
                        SHEmptyRecycleBinW(
                            None,
                            PCWSTR::null(),
                            SHERB_NOCONFIRMATION | SHERB_NOPROGRESSUI | SHERB_NOSOUND,
                        )
                        .is_ok()
                    };
                    if ok {
                        report.freed_bytes += bytes;
                        report.deleted += count;
                    } else if count > 0 {
                        report.failed += count;
                    }
                }
                _ => {}
            }
        }
        Ok(report)
    })
    .await
    .map_err(|e| AppError::msg(e.to_string()))?
}

const JUNK_DIRS: &[&str] = &["node_modules", "__pycache__", ".pytest_cache"];
const JUNK_EXTS: &[&str] = &["tmp", "temp", "bak", "old"];
const MAX_JUNK_ITEMS: usize = 1000;

fn junk_kind_for_dir(path: &Path, name_lower: &str) -> Option<String> {
    if JUNK_DIRS.contains(&name_lower) {
        return Some(name_lower.to_string());
    }
    // "target" は Cargo.toml が隣にある場合のみ(Rustのビルド出力と確定できるとき)
    if name_lower == "target" {
        if let Some(parent) = path.parent() {
            if parent.join("Cargo.toml").exists() {
                return Some("target".into());
            }
        }
    }
    None
}

fn junk_kind_for_file(name_lower: &str) -> Option<String> {
    if name_lower == "thumbs.db" {
        return Some("thumbs.db".into());
    }
    if name_lower.starts_with("~$") {
        return Some("officeロック".into());
    }
    if let Some(ext) = name_lower.rsplit('.').next() {
        if name_lower.contains('.') && JUNK_EXTS.contains(&ext) {
            return Some(format!(".{ext}"));
        }
    }
    None
}

fn walk_junk(dir: &Path, out: &mut Vec<JunkItem>) {
    if out.len() >= MAX_JUNK_ITEMS {
        return;
    }
    let Ok(rd) = std::fs::read_dir(dir) else {
        return;
    };
    for e in rd.flatten() {
        if out.len() >= MAX_JUNK_ITEMS {
            return;
        }
        let path = e.path();
        let Ok(meta) = path.symlink_metadata() else {
            continue;
        };
        if meta.file_attributes() & ATTR_REPARSE_POINT != 0 {
            continue;
        }
        let name_lower = e.file_name().to_string_lossy().to_lowercase();
        if meta.is_dir() {
            if let Some(kind) = junk_kind_for_dir(&path, &name_lower) {
                out.push(JunkItem {
                    bytes: dir_stats(&path).0,
                    path: path.to_string_lossy().into_owned(),
                    kind,
                    is_dir: true,
                });
                continue; // 検出したジャンクフォルダの中は探索しない
            }
            walk_junk(&path, out);
        } else if let Some(kind) = junk_kind_for_file(&name_lower) {
            out.push(JunkItem {
                bytes: meta.len(),
                path: path.to_string_lossy().into_owned(),
                kind,
                is_dir: false,
            });
        }
    }
}

/// 指定フォルダ配下のジャンク(開発キャッシュ・一時ファイル)を検出する
#[tauri::command]
pub async fn scan_junk(dir: String) -> Result<Vec<JunkItem>, AppError> {
    tauri::async_runtime::spawn_blocking(move || {
        let mut out = Vec::new();
        walk_junk(Path::new(&dir), &mut out);
        out.sort_by(|a, b| b.bytes.cmp(&a.bytes));
        Ok(out)
    })
    .await
    .map_err(|e| AppError::msg(e.to_string()))?
}

#[tauri::command]
pub async fn delete_junk(paths: Vec<String>, permanent: bool) -> Result<DeleteReport, AppError> {
    tauri::async_runtime::spawn_blocking(move || {
        let mut report = DeleteReport {
            freed_bytes: 0,
            deleted: 0,
            failed: 0,
        };
        for p in &paths {
            let path = Path::new(p);
            let size = entry_size(path);
            let ok = if permanent {
                match path.symlink_metadata() {
                    Ok(m) if m.is_dir() => std::fs::remove_dir_all(path).is_ok(),
                    Ok(_) => std::fs::remove_file(path).is_ok(),
                    Err(_) => false,
                }
            } else {
                trash::delete(path).is_ok()
            };
            if ok {
                report.freed_bytes += size;
                report.deleted += 1;
            } else {
                report.failed += 1;
            }
        }
        Ok(report)
    })
    .await
    .map_err(|e| AppError::msg(e.to_string()))?
}
