use crate::error::AppError;
use windows::core::{Interface, PCWSTR};
use windows::Win32::System::Com::{
    CoCreateInstance, CoInitializeEx, IPersistFile, CLSCTX_INPROC_SERVER,
    COINIT_APARTMENTTHREADED, STGM_READ,
};
use windows::Win32::UI::Shell::{IShellLinkW, ShellLink, ShellExecuteW};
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

/// ショートカット (.lnk) のリンク先が「存在するフォルダ」ならそのパスを返す。
/// ファイルや解決失敗は None (呼び出し側が .lnk 自体をShellExecuteで開く)
#[tauri::command]
pub async fn lnk_dir_target(path: String) -> Result<Option<String>, AppError> {
    tauri::async_runtime::spawn_blocking(move || unsafe {
        let _ = CoInitializeEx(None, COINIT_APARTMENTTHREADED);
        let link: IShellLinkW = CoCreateInstance(&ShellLink, None, CLSCTX_INPROC_SERVER)
            .map_err(|e| AppError::msg(e.to_string()))?;
        let pf: IPersistFile = link.cast().map_err(|e| AppError::msg(e.to_string()))?;
        let wide = to_wide(&path);
        pf.Load(PCWSTR::from_raw(wide.as_ptr()), STGM_READ)
            .map_err(|e| AppError::msg(e.to_string()))?;
        let mut buf = [0u16; 1024];
        if link.GetPath(&mut buf, std::ptr::null_mut(), 0).is_err() {
            return Ok(None);
        }
        let len = buf.iter().position(|&c| c == 0).unwrap_or(0);
        if len == 0 {
            return Ok(None);
        }
        let target = String::from_utf16_lossy(&buf[..len]);
        if std::path::Path::new(&target).is_dir() {
            Ok(Some(target))
        } else {
            Ok(None)
        }
    })
    .await
    .map_err(|e| AppError::msg(e.to_string()))?
}
