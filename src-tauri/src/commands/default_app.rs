//! 「フォルダを開く既定のアプリ」への登録と、起動引数で渡されたフォルダの受け渡し。
//!
//! HKCU\Software\Classes\{Folder,Directory,Drive}\shell\open\command を本アプリに向けると、
//! 他アプリの「エクスプローラーで開く」(ShellExecuteでのフォルダオープン) や
//! デスクトップ等でのフォルダダブルクリックが本アプリで開くようになる。
//! フォルダのopenは主に Folder クラス側 (Explorer.exe + DelegateExecute) で解決されるため、
//! Folder への登録が本命。HKLM側の DelegateExecute はHKCU/HKLMのマージビューで
//! 透けて残り commandより優先されるので、HKCU側で空文字を書いて打ち消す。
//! HKCUのみ書くため解除すればHKLMの既定 (Explorer) に戻る。
//! ※ explorer.exe を直接起動するアプリまでは差し替えられない。

use crate::error::AppError;
use std::sync::Mutex;
use winreg::enums::HKEY_CURRENT_USER;
use winreg::RegKey;

/// 起動時のコマンドライン引数で渡されたフォルダ (フロントが取りに来るまで保持)。
/// 通知クリックなどの `nexfold://...` URL (toast.rs) も同じ経路で渡す
pub struct StartupDirs(pub Mutex<Vec<String>>);

const CLASSES: [&str; 3] = ["Folder", "Directory", "Drive"];

fn exe_command() -> Result<String, AppError> {
    let exe = std::env::current_exe().map_err(|e| AppError::msg(e.to_string()))?;
    Ok(format!("\"{}\" \"%1\"", exe.display()))
}

#[tauri::command]
pub fn set_default_folder_app(enable: bool) -> Result<bool, AppError> {
    let hkcu = RegKey::predef(HKEY_CURRENT_USER);
    if enable {
        let cmd = exe_command()?;
        for class in CLASSES {
            let key_path = format!("Software\\Classes\\{}\\shell\\open\\command", class);
            let (key, _) = hkcu
                .create_subkey(&key_path)
                .map_err(|e| AppError::msg(format!("レジストリ書き込みに失敗: {}", e)))?;
            key.set_value("", &cmd)
                .map_err(|e| AppError::msg(format!("レジストリ書き込みに失敗: {}", e)))?;
            // HKLM側の DelegateExecute (Explorer委譲) はマージビューで透けて優先されるため、
            // HKCU側に空文字を書いて無効化する (削除では打ち消せない)
            key.set_value("DelegateExecute", &"")
                .map_err(|e| AppError::msg(format!("レジストリ書き込みに失敗: {}", e)))?;
        }
    } else {
        for class in CLASSES {
            let _ = hkcu.delete_subkey_all(format!("Software\\Classes\\{}\\shell\\open", class));
        }
    }
    Ok(enable)
}

#[tauri::command]
pub fn is_default_folder_app() -> bool {
    let Ok(cmd) = exe_command() else {
        return false;
    };
    let hkcu = RegKey::predef(HKEY_CURRENT_USER);
    let Ok(key) = hkcu.open_subkey("Software\\Classes\\Folder\\shell\\open\\command") else {
        return false;
    };
    key.get_value::<String, _>("").map(|v| v == cmd).unwrap_or(false)
}

/// 起動引数のフォルダ (と `nexfold://` URL) を一度だけ取り出す (取り出したら空になる)
#[tauri::command]
pub fn take_startup_dirs(state: tauri::State<'_, StartupDirs>) -> Vec<String> {
    std::mem::take(&mut *state.0.lock().unwrap())
}
