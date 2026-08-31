//! 起動時のコマンドライン引数で渡されたフォルダの受け渡し。
//! (single-instance プラグイン経由で2つ目の起動から渡されるフォルダは
//!  lib.rs が `app:open-folder` イベントで直接フロントへ流す)

use std::sync::Mutex;

/// 起動時のコマンドライン引数で渡されたフォルダ (フロントが取りに来るまで保持)
pub struct StartupDirs(pub Mutex<Vec<String>>);

/// 起動引数のフォルダを一度だけ取り出す (取り出したら空になる)
#[tauri::command]
pub fn take_startup_dirs(state: tauri::State<'_, StartupDirs>) -> Vec<String> {
    std::mem::take(&mut *state.0.lock().unwrap())
}
