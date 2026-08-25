use crate::error::AppError;
use serde::Serialize;
use windows::core::w;
use windows::Win32::Foundation::{HANDLE, HGLOBAL, POINT};
use windows::Win32::System::DataExchange::{
    CloseClipboard, EmptyClipboard, GetClipboardData, IsClipboardFormatAvailable, OpenClipboard,
    RegisterClipboardFormatW, SetClipboardData,
};
use windows::Win32::System::Memory::{GlobalAlloc, GlobalLock, GlobalUnlock, GMEM_MOVEABLE};
use windows::Win32::UI::Shell::{DragQueryFileW, DROPFILES, HDROP};

const CF_HDROP: u32 = 15;
const DROPEFFECT_COPY_LINK: u32 = 5; // DROPEFFECT_COPY | DROPEFFECT_LINK (Explorerのコピーと同じ)
const DROPEFFECT_MOVE: u32 = 2;

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct ClipboardFiles {
    pub paths: Vec<String>,
    pub cut: bool,
}

fn effect_format() -> u32 {
    unsafe { RegisterClipboardFormatW(w!("Preferred DropEffect")) }
}

unsafe fn alloc_global(bytes: &[u8]) -> Result<HGLOBAL, AppError> {
    let h = GlobalAlloc(GMEM_MOVEABLE, bytes.len()).map_err(|e| AppError::msg(e.to_string()))?;
    let p = GlobalLock(h) as *mut u8;
    if p.is_null() {
        return Err(AppError::msg("GlobalLock failed"));
    }
    std::ptr::copy_nonoverlapping(bytes.as_ptr(), p, bytes.len());
    let _ = GlobalUnlock(h);
    Ok(h)
}

/// CF_HDROP + Preferred DropEffect でWindowsクリップボードへ書き込む
/// (エクスプローラー側での貼り付けとも互換)
#[tauri::command]
pub fn set_clipboard_files(paths: Vec<String>, cut: bool) -> Result<(), AppError> {
    unsafe {
        // DROPFILES ヘッダ + ワイド文字パス列(各NUL終端 + 末尾に追加NUL)
        let mut wide: Vec<u16> = Vec::new();
        for p in &paths {
            wide.extend(p.encode_utf16());
            wide.push(0);
        }
        wide.push(0);

        let header = DROPFILES {
            pFiles: std::mem::size_of::<DROPFILES>() as u32,
            pt: POINT::default(),
            fNC: false.into(),
            fWide: true.into(),
        };
        let mut bytes: Vec<u8> = Vec::with_capacity(
            std::mem::size_of::<DROPFILES>() + wide.len() * 2,
        );
        bytes.extend_from_slice(std::slice::from_raw_parts(
            &header as *const _ as *const u8,
            std::mem::size_of::<DROPFILES>(),
        ));
        bytes.extend_from_slice(std::slice::from_raw_parts(
            wide.as_ptr() as *const u8,
            wide.len() * 2,
        ));

        OpenClipboard(None).map_err(|e| AppError::msg(e.to_string()))?;
        let result = (|| -> Result<(), AppError> {
            EmptyClipboard().map_err(|e| AppError::msg(e.to_string()))?;

            let hdrop = alloc_global(&bytes)?;
            SetClipboardData(CF_HDROP, Some(HANDLE(hdrop.0)))
                .map_err(|e| AppError::msg(e.to_string()))?;

            let effect: u32 = if cut { DROPEFFECT_MOVE } else { DROPEFFECT_COPY_LINK };
            let heffect = alloc_global(&effect.to_le_bytes())?;
            SetClipboardData(effect_format(), Some(HANDLE(heffect.0)))
                .map_err(|e| AppError::msg(e.to_string()))?;
            Ok(())
        })();
        let _ = CloseClipboard();
        result
    }
}

/// Windowsクリップボードからファイル一覧を読む(エクスプローラーでコピーしたものも取れる)
#[tauri::command]
pub fn get_clipboard_files() -> Result<Option<ClipboardFiles>, AppError> {
    unsafe {
        if IsClipboardFormatAvailable(CF_HDROP).is_err() {
            return Ok(None);
        }
        OpenClipboard(None).map_err(|e| AppError::msg(e.to_string()))?;
        let result = (|| -> Result<Option<ClipboardFiles>, AppError> {
            let Ok(handle) = GetClipboardData(CF_HDROP) else {
                return Ok(None);
            };
            let hdrop = HDROP(handle.0);
            let count = DragQueryFileW(hdrop, u32::MAX, None);
            let mut paths = Vec::with_capacity(count as usize);
            for i in 0..count {
                let len = DragQueryFileW(hdrop, i, None) as usize;
                let mut buf = vec![0u16; len + 1];
                DragQueryFileW(hdrop, i, Some(&mut buf));
                paths.push(String::from_utf16_lossy(&buf[..len]));
            }

            let mut cut = false;
            if IsClipboardFormatAvailable(effect_format()).is_ok() {
                if let Ok(h) = GetClipboardData(effect_format()) {
                    let p = GlobalLock(HGLOBAL(h.0)) as *const u32;
                    if !p.is_null() {
                        cut = (*p & DROPEFFECT_MOVE) != 0 && (*p & 1) == 0;
                        let _ = GlobalUnlock(HGLOBAL(h.0));
                    }
                }
            }
            Ok(Some(ClipboardFiles { paths, cut }))
        })();
        let _ = CloseClipboard();
        result
    }
}

const CF_UNICODETEXT: u32 = 13;

/// テキストをクリップボードへ(パスのコピー用)
#[tauri::command]
pub fn set_clipboard_text(text: String) -> Result<(), AppError> {
    unsafe {
        let mut wide: Vec<u16> = text.encode_utf16().collect();
        wide.push(0);
        let bytes =
            std::slice::from_raw_parts(wide.as_ptr() as *const u8, wide.len() * 2).to_vec();
        OpenClipboard(None).map_err(|e| AppError::msg(e.to_string()))?;
        let result = (|| -> Result<(), AppError> {
            EmptyClipboard().map_err(|e| AppError::msg(e.to_string()))?;
            let h = alloc_global(&bytes)?;
            SetClipboardData(CF_UNICODETEXT, Some(HANDLE(h.0)))
                .map_err(|e| AppError::msg(e.to_string()))?;
            Ok(())
        })();
        let _ = CloseClipboard();
        result
    }
}

/// 切り取り→貼り付け完了後にクリップボードを空にする
#[tauri::command]
pub fn clear_clipboard() -> Result<(), AppError> {
    unsafe {
        OpenClipboard(None).map_err(|e| AppError::msg(e.to_string()))?;
        let _ = EmptyClipboard();
        let _ = CloseClipboard();
    }
    Ok(())
}
