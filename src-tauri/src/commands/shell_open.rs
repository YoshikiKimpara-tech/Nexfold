use crate::error::AppError;
use windows::core::PCWSTR;
use windows::Win32::System::Com::{CoInitializeEx, COINIT_APARTMENTTHREADED};
use windows::Win32::UI::Shell::ShellExecuteW;
use windows::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;

fn to_wide(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(std::iter::once(0)).collect()
}

/// 既定の関連付けでファイル/フォルダを開く。
/// plugin-opener (openコマンド経由) では一部の関連付け (Office等) で失敗することが
/// あるため、エクスプローラーのダブルクリックと同じ ShellExecuteW の既定verbを使う。
#[tauri::command]
pub async fn open_path_shell(path: String) -> Result<(), AppError> {
    tauri::async_runtime::spawn_blocking(move || unsafe {
        // zip内の仮想パスなら一時フォルダへ展開してそれを開く
        let mut path = path;
        let p = std::path::Path::new(&path);
        if !p.exists() {
            if let Some((zip, inner)) = crate::commands::archive::split_zip_path(p) {
                if !inner.is_empty() {
                    path = crate::commands::archive::extract_entry_to_temp(&zip, &inner)?;
                }
            }
        }
        let _ = CoInitializeEx(None, COINIT_APARTMENTTHREADED);
        let wide = to_wide(&path);
        // verb=NULL で関連付けの既定動作(ダブルクリック相当)
        let inst = ShellExecuteW(
            None,
            PCWSTR::null(),
            PCWSTR::from_raw(wide.as_ptr()),
            None,
            None,
            SW_SHOWNORMAL,
        );
        let code = inst.0 as isize;
        if code <= 32 {
            return Err(AppError::msg(format!(
                "関連付けられたアプリで開けませんでした (ShellExecute code {})",
                code
            )));
        }
        Ok(())
    })
    .await
    .map_err(|e| AppError::msg(e.to_string()))?
}
