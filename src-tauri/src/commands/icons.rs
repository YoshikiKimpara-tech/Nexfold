use crate::error::AppError;
use crate::state::IconCache;
use base64::Engine;
use tauri::State;
use windows::core::PCWSTR;
use windows::Win32::Graphics::Gdi::{
    DeleteObject, GetDC, GetDIBits, GetObjectW, ReleaseDC, BITMAP, BITMAPINFO, BITMAPINFOHEADER,
    BI_RGB, DIB_RGB_COLORS,
};
use windows::Win32::Storage::FileSystem::{FILE_ATTRIBUTE_DIRECTORY, FILE_ATTRIBUTE_NORMAL};
use windows::Win32::UI::Shell::{
    SHGetFileInfoW, SHFILEINFOW, SHGFI_ICON, SHGFI_SMALLICON, SHGFI_USEFILEATTRIBUTES,
};
use windows::Win32::UI::WindowsAndMessaging::{DestroyIcon, GetIconInfo, HICON, ICONINFO};

fn to_wide(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(std::iter::once(0)).collect()
}

/// HICON を RGBA ピクセルに変換して PNG data URL にする
unsafe fn icon_to_data_url(hicon: HICON) -> Result<String, AppError> {
    let mut info = ICONINFO::default();
    GetIconInfo(hicon, &mut info).map_err(|e| AppError::msg(e.to_string()))?;

    let result = (|| {
        let mut bm = BITMAP::default();
        if GetObjectW(
            info.hbmColor.into(),
            std::mem::size_of::<BITMAP>() as i32,
            Some(&mut bm as *mut _ as *mut _),
        ) == 0
        {
            return Err(AppError::msg("GetObjectW failed"));
        }
        let (w, h) = (bm.bmWidth, bm.bmHeight);
        if w <= 0 || h <= 0 || w > 256 || h > 256 {
            return Err(AppError::msg("unexpected icon size"));
        }

        let mut bmi = BITMAPINFO {
            bmiHeader: BITMAPINFOHEADER {
                biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
                biWidth: w,
                biHeight: -h, // top-down
                biPlanes: 1,
                biBitCount: 32,
                biCompression: BI_RGB.0,
                ..Default::default()
            },
            ..Default::default()
        };
        let mut pixels = vec![0u8; (w * h * 4) as usize];
        let hdc = GetDC(None);
        let lines = GetDIBits(
            hdc,
            info.hbmColor,
            0,
            h as u32,
            Some(pixels.as_mut_ptr() as *mut _),
            &mut bmi,
            DIB_RGB_COLORS,
        );
        ReleaseDC(None, hdc);
        if lines == 0 {
            return Err(AppError::msg("GetDIBits failed"));
        }

        // BGRA -> RGBA。アルファが全て0の古い形式は不透明として扱う
        let has_alpha = pixels.chunks_exact(4).any(|p| p[3] != 0);
        for p in pixels.chunks_exact_mut(4) {
            p.swap(0, 2);
            if !has_alpha {
                p[3] = 255;
            }
        }

        let img = image::RgbaImage::from_raw(w as u32, h as u32, pixels)
            .ok_or_else(|| AppError::msg("image conversion failed"))?;
        let mut png = std::io::Cursor::new(Vec::new());
        image::DynamicImage::ImageRgba8(img)
            .write_to(&mut png, image::ImageFormat::Png)
            .map_err(|e| AppError::msg(e.to_string()))?;
        let b64 = base64::engine::general_purpose::STANDARD.encode(png.into_inner());
        Ok(format!("data:image/png;base64,{}", b64))
    })();

    let _ = DeleteObject(info.hbmColor.into());
    let _ = DeleteObject(info.hbmMask.into());
    result
}

fn cache_key(path: &str, ext: &str, is_dir: bool) -> String {
    if is_dir {
        return "\u{0}dir".into();
    }
    // 実行ファイル系はファイル個別のアイコンを持つのでフルパスをキーにする
    match ext {
        "exe" | "lnk" | "ico" | "url" => format!("\u{0}path:{}", path.to_lowercase()),
        "" => "\u{0}file".into(),
        _ => ext.into(),
    }
}

#[tauri::command]
pub async fn get_file_icon(
    state: State<'_, IconCache>,
    path: String,
    ext: String,
    is_dir: bool,
) -> Result<String, AppError> {
    let key = cache_key(&path, &ext, is_dir);
    if let Some(hit) = state.0.get(&key) {
        return Ok(hit.clone());
    }

    let by_path = key.starts_with("\u{0}path:");
    let url = tauri::async_runtime::spawn_blocking(move || {
        let (query, attrs, mut flags) = if by_path {
            (path.clone(), FILE_ATTRIBUTE_NORMAL, SHGFI_ICON | SHGFI_SMALLICON)
        } else if is_dir {
            (
                "folder".to_string(),
                FILE_ATTRIBUTE_DIRECTORY,
                SHGFI_ICON | SHGFI_SMALLICON | SHGFI_USEFILEATTRIBUTES,
            )
        } else {
            (
                format!("file.{}", ext),
                FILE_ATTRIBUTE_NORMAL,
                SHGFI_ICON | SHGFI_SMALLICON | SHGFI_USEFILEATTRIBUTES,
            )
        };
        let wide = to_wide(&query);
        let mut sfi = SHFILEINFOW::default();
        unsafe {
            let res = SHGetFileInfoW(
                PCWSTR::from_raw(wide.as_ptr()),
                attrs,
                Some(&mut sfi),
                std::mem::size_of::<SHFILEINFOW>() as u32,
                flags,
            );
            // パス指定で失敗したら拡張子ベースにフォールバック
            if (res == 0 || sfi.hIcon.is_invalid()) && by_path {
                flags |= SHGFI_USEFILEATTRIBUTES;
                let wide2 = to_wide(&format!("file.{}", ext));
                sfi = SHFILEINFOW::default();
                SHGetFileInfoW(
                    PCWSTR::from_raw(wide2.as_ptr()),
                    FILE_ATTRIBUTE_NORMAL,
                    Some(&mut sfi),
                    std::mem::size_of::<SHFILEINFOW>() as u32,
                    flags,
                );
            }
            if sfi.hIcon.is_invalid() {
                return Err(AppError::msg("icon not found"));
            }
            let url = icon_to_data_url(sfi.hIcon);
            let _ = DestroyIcon(sfi.hIcon);
            url
        }
    })
    .await
    .map_err(|e| AppError::msg(e.to_string()))??;

    state.0.insert(key, url.clone());
    Ok(url)
}
