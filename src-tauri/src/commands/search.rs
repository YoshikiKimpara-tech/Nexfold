use crate::commands::fs_list::{to_entry, FileEntry};
use crate::error::AppError;
use crate::state::ScanRegistry;
use jwalk::{Parallelism, WalkDir};
use serde::Serialize;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager, State};

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct SearchBatch {
    scan_id: String,
    entries: Vec<FileEntry>,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct SearchDone {
    scan_id: String,
    total: u64,
    truncated: bool,
}

const EMIT_INTERVAL: Duration = Duration::from_millis(150);
const BATCH_SIZE: usize = 200;
const MAX_RESULTS: u64 = 5000;

/// ファイル名の部分一致検索。結果は search:result イベントでストリーミング返却する
#[tauri::command]
pub fn start_search(
    app: AppHandle,
    state: State<'_, ScanRegistry>,
    scan_id: String,
    root: String,
    query: String,
    show_hidden: bool,
) -> Result<(), AppError> {
    let needle = query.to_lowercase();
    if needle.is_empty() {
        return Err(AppError::msg("検索文字列が空です"));
    }
    let cancel = Arc::new(AtomicBool::new(false));
    state.0.insert(scan_id.clone(), cancel.clone());

    std::thread::spawn(move || {
        let mut batch: Vec<FileEntry> = Vec::new();
        let mut total: u64 = 0;
        let mut truncated = false;
        let mut last_emit = Instant::now();

        let walker = WalkDir::new(&root)
            .skip_hidden(!show_hidden)
            .parallelism(Parallelism::RayonNewPool(4));

        for entry in walker {
            if cancel.load(Ordering::Relaxed) {
                break;
            }
            let Ok(e) = entry else { continue };
            let name = e.file_name().to_string_lossy();
            if !name.to_lowercase().contains(&needle) {
                continue;
            }
            let path = e.path();
            if path.to_string_lossy().eq_ignore_ascii_case(&root) {
                continue; // ルート自身は除外
            }
            let Ok(meta) = path.symlink_metadata() else {
                continue;
            };
            batch.push(to_entry(&path, &meta));
            total += 1;
            if total >= MAX_RESULTS {
                truncated = true;
                break;
            }
            if batch.len() >= BATCH_SIZE || last_emit.elapsed() >= EMIT_INTERVAL {
                let _ = app.emit(
                    "search:result",
                    SearchBatch {
                        scan_id: scan_id.clone(),
                        entries: std::mem::take(&mut batch),
                    },
                );
                last_emit = Instant::now();
            }
        }

        if !batch.is_empty() && !cancel.load(Ordering::Relaxed) {
            let _ = app.emit(
                "search:result",
                SearchBatch {
                    scan_id: scan_id.clone(),
                    entries: batch,
                },
            );
        }
        let _ = app.emit(
            "search:done",
            SearchDone {
                scan_id: scan_id.clone(),
                total,
                truncated,
            },
        );
        app.state::<ScanRegistry>().0.remove(&scan_id);
    });
    Ok(())
}

#[tauri::command]
pub fn cancel_search(state: State<'_, ScanRegistry>, scan_id: String) {
    if let Some(flag) = state.0.get(&scan_id) {
        flag.store(true, Ordering::Relaxed);
    }
}
