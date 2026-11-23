use crate::error::AppError;
use serde::Serialize;
use windows::core::w;
use windows::Win32::Foundation::{HANDLE, HGLOBAL, POINT};
use windows::Win32::System::DataExchange::{
    CloseClipboard, EmptyClipboard, GetClipboardData, GetClipboardSequenceNumber,
    IsClipboardFormatAvailable, OpenClipboard, RegisterClipboardFormatW, SetClipboardData,
};
use windows::Win32::System::Memory::{
    GlobalAlloc, GlobalLock, GlobalSize, GlobalUnlock, GMEM_MOVEABLE,
};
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

/// クリップボードのテキスト (CF_UNICODETEXT)。無ければ None (スクラップへの貼り付け用)
#[tauri::command]
pub fn get_clipboard_text() -> Result<Option<String>, AppError> {
    unsafe {
        if IsClipboardFormatAvailable(CF_UNICODETEXT).is_err() {
            return Ok(None);
        }
        OpenClipboard(None).map_err(|e| AppError::msg(e.to_string()))?;
        let result = (|| -> Option<String> {
            let h = GetClipboardData(CF_UNICODETEXT).ok()?;
            let hg = HGLOBAL(h.0);
            let p = GlobalLock(hg) as *const u16;
            if p.is_null() {
                return None;
            }
            let max = GlobalSize(hg) / 2;
            let mut len = 0usize;
            while len < max && *p.add(len) != 0 {
                len += 1;
            }
            let text = String::from_utf16_lossy(std::slice::from_raw_parts(p, len));
            let _ = GlobalUnlock(hg);
            Some(text)
        })();
        let _ = CloseClipboard();
        Ok(result.filter(|t| !t.trim().is_empty()))
    }
}

/// クリップボードの更新回数 (何かがコピーされるたびに増える)。切り取りツールの完了待ちに使う
#[tauri::command]
pub fn clipboard_sequence() -> u32 {
    unsafe { GetClipboardSequenceNumber() }
}

const CF_DIB: u32 = 8;

/// クリップボードの画像 (CF_DIB。スクリーンショットや画像のコピー) を PNG として path に保存する。
/// 画像が無ければ false。24/32bit の DIB だけ対応 (パレット形式は対象外)
#[tauri::command]
pub fn save_clipboard_image_png(path: String) -> Result<bool, AppError> {
    let bytes = unsafe {
        if IsClipboardFormatAvailable(CF_DIB).is_err() {
            return Ok(false);
        }
        OpenClipboard(None).map_err(|e| AppError::msg(e.to_string()))?;
        let got = (|| -> Option<Vec<u8>> {
            let h = GetClipboardData(CF_DIB).ok()?;
            let hg = HGLOBAL(h.0);
            let p = GlobalLock(hg) as *const u8;
            if p.is_null() {
                return None;
            }
            let v = std::slice::from_raw_parts(p, GlobalSize(hg)).to_vec();
            let _ = GlobalUnlock(hg);
            Some(v)
        })();
        let _ = CloseClipboard();
        got
    };
    let Some(bytes) = bytes else {
        return Ok(false);
    };
    let Some(img) = dib_to_rgba(&bytes) else {
        return Ok(false);
    };
    if let Some(parent) = std::path::Path::new(&path).parent() {
        std::fs::create_dir_all(parent).map_err(|e| AppError::msg(e.to_string()))?;
    }
    let file = std::fs::File::create(&path).map_err(|e| AppError::msg(e.to_string()))?;
    let mut out = std::io::BufWriter::new(file);
    image::DynamicImage::ImageRgba8(img)
        .write_to(&mut out, image::ImageFormat::Png)
        .map_err(|e| AppError::msg(e.to_string()))?;
    Ok(true)
}

/// パックド DIB (BITMAPINFOHEADER / V4 / V5 + ピクセル) を RGBA に変換する
fn dib_to_rgba(b: &[u8]) -> Option<image::RgbaImage> {
    if b.len() < 40 {
        return None;
    }
    let rd32 = |o: usize| u32::from_le_bytes(b[o..o + 4].try_into().unwrap());
    let rd16 = |o: usize| u16::from_le_bytes(b[o..o + 2].try_into().unwrap());
    let hdr = rd32(0) as usize;
    let width = rd32(4) as i32;
    let height = rd32(8) as i32;
    let bpp = rd16(14) as usize;
    let comp = rd32(16);
    if width <= 0 || height == 0 || hdr < 40 || !(bpp == 24 || bpp == 32) || !(comp == 0 || comp == 3) {
        return None;
    }
    let w = width as usize;
    let h = height.unsigned_abs() as usize;
    let top_down = height < 0;
    // BITMAPINFOHEADER + BI_BITFIELDS はヘッダ直後に 3 つのマスクが付く (V4/V5 はヘッダ内)
    let mut off = hdr;
    if comp == 3 && hdr == 40 {
        off += 12;
    }
    let stride = (w * bpp + 31) / 32 * 4;
    if b.len() < off + stride * h {
        return None;
    }
    let mut px = vec![0u8; w * h * 4];
    let mut any_alpha = false;
    for y in 0..h {
        let src_row = if top_down { y } else { h - 1 - y };
        let row = &b[off + src_row * stride..];
        for x in 0..w {
            let s = &row[x * bpp / 8..];
            let d = &mut px[(y * w + x) * 4..];
            d[0] = s[2];
            d[1] = s[1];
            d[2] = s[0];
            d[3] = if bpp == 32 { s[3] } else { 255 };
            if bpp == 32 && s[3] != 0 {
                any_alpha = true;
            }
        }
    }
    // アルファが全て 0 の 32bit DIB (多くのスクリーンショット) は不透明として扱う
    if bpp == 32 && !any_alpha {
        for p in px.chunks_exact_mut(4) {
            p[3] = 255;
        }
    }
    image::RgbaImage::from_raw(w as u32, h as u32, px)
}
