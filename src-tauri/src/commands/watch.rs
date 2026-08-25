use crate::error::AppError;
use dashmap::DashMap;
use notify::{RecommendedWatcher, RecursiveMode, Watcher};
use serde::Serialize;
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::Duration;
use tauri::{AppHandle, Emitter, State};

/// タブごとのフォルダ監視 (watch_id -> watcher)。dropで監視停止
#[derive(Default)]
pub struct WatchRegistry(pub DashMap<String, RecommendedWatcher>);

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct FsChanged {
    watch_id: String,
}

/// フォルダを監視して変更を "fs:changed" でまとめて通知する(400msデバウンス)
#[tauri::command]
pub fn start_watch(
    app: AppHandle,
    state: State<'_, WatchRegistry>,
    watch_id: String,
    path: String,
) -> Result<(), AppError> {
    let pending = Arc::new(AtomicBool::new(false));
    let id = watch_id.clone();
    let mut watcher = notify::recommended_watcher(
        move |res: Result<notify::Event, notify::Error>| {
            if res.is_err() {
                return;
            }
            // 連続イベントを1回にまとめる
            if pending.swap(true, Ordering::SeqCst) {
                return;
            }
            let app = app.clone();
            let id = id.clone();
            let pending = pending.clone();
            std::thread::spawn(move || {
                std::thread::sleep(Duration::from_millis(400));
                pending.store(false, Ordering::SeqCst);
                let _ = app.emit("fs:changed", FsChanged { watch_id: id });
            });
        },
    )
    .map_err(|e| AppError::msg(e.to_string()))?;

    watcher
        .watch(Path::new(&path), RecursiveMode::NonRecursive)
        .map_err(|e| AppError::msg(e.to_string()))?;

    // 同じidの旧watcherはdropされて停止する
    state.0.insert(watch_id, watcher);
    Ok(())
}

#[tauri::command]
pub fn stop_watch(state: State<'_, WatchRegistry>, watch_id: String) {
    state.0.remove(&watch_id);
}
