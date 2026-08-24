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
struct SizeProgress {
    scan_id: String,
    path: String,
    bytes: u64,
    done: bool,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct ScanDone {
    scan_id: String,
}

const EMIT_INTERVAL: Duration = Duration::from_millis(200);

#[tauri::command]
pub fn start_folder_size_scan(
    app: AppHandle,
    state: State<'_, ScanRegistry>,
    scan_id: String,
    paths: Vec<String>,
) -> Result<(), AppError> {
    let cancel = Arc::new(AtomicBool::new(false));
    state.0.insert(scan_id.clone(), cancel.clone());

    std::thread::spawn(move || {
        for path in &paths {
            if cancel.load(Ordering::Relaxed) {
                break;
            }
            let mut total: u64 = 0;
            let mut last_emit = Instant::now();
            let walker = WalkDir::new(path)
                .skip_hidden(false)
                .parallelism(Parallelism::RayonNewPool(2));
            for entry in walker {
                if cancel.load(Ordering::Relaxed) {
                    break;
                }
                if let Ok(e) = entry {
                    if e.file_type().is_file() {
                        if let Ok(md) = e.metadata() {
                            total += md.len();
                        }
                    }
                }
                if last_emit.elapsed() >= EMIT_INTERVAL {
                    let _ = app.emit(
                        "folder-size:progress",
                        SizeProgress {
                            scan_id: scan_id.clone(),
                            path: path.clone(),
                            bytes: total,
                            done: false,
                        },
                    );
                    last_emit = Instant::now();
                }
            }
            if !cancel.load(Ordering::Relaxed) {
                let _ = app.emit(
                    "folder-size:progress",
                    SizeProgress {
                        scan_id: scan_id.clone(),
                        path: path.clone(),
                        bytes: total,
                        done: true,
                    },
                );
            }
        }
        let _ = app.emit("folder-size:done", ScanDone { scan_id: scan_id.clone() });
        app.state::<ScanRegistry>().0.remove(&scan_id);
    });
    Ok(())
}

#[tauri::command]
pub fn cancel_folder_size_scan(state: State<'_, ScanRegistry>, scan_id: String) {
    if let Some(flag) = state.0.get(&scan_id) {
        flag.store(true, Ordering::Relaxed);
    }
}
