//! 窓のアイコンをタスクバー向けに整える。
//!
//! tao は WM_SETICON を ICON_SMALL にしか送らない (ICON_BIG とクラスアイコンは空のまま)。タスクバーは
//! ICON_BIG → クラスアイコン → exe のアイコンの順に探すので、何もしないと Windows が exe の icon.ico から
//! 勝手に選んだ大きさ (32px 版など、余白の多いもの) を伸縮して出す。ここで exe に埋め込んだ icon.ico
//! (tauri-build が付けるリソース id 32512) から窓の DPI に合う大きさ (150% なら大 48 / 小 24) を取り出し、
//! ICON_BIG / ICON_SMALL とクラスアイコンの両方に渡す。DPI が変わったとき (別のモニタへ移動) も呼び直す。
use windows::core::PCWSTR;
use windows::Win32::Foundation::{HINSTANCE, HWND, LPARAM, WPARAM};
use windows::Win32::System::LibraryLoader::GetModuleHandleW;
use windows::Win32::UI::HiDpi::{GetDpiForWindow, GetSystemMetricsForDpi};
use windows::Win32::UI::WindowsAndMessaging::{
    LoadImageW, SendMessageW, SetClassLongPtrW, GCLP_HICON, GCLP_HICONSM, ICON_BIG, ICON_SMALL, IMAGE_ICON,
    LR_DEFAULTCOLOR, LR_SHARED, SM_CXICON, SM_CXSMICON, WM_SETICON,
};

/// tauri-build が icon.ico を埋め込むときのリソース id (IDI_APPLICATION と同じ)
const APP_ICON_ID: usize = 32512;

pub fn apply(window: &tauri::Window) {
    let Ok(h) = window.hwnd() else { return };
    apply_hwnd(HWND(h.0));
}

fn apply_hwnd(hwnd: HWND) {
    unsafe {
        let hinst = GetModuleHandleW(None).map(|m| HINSTANCE(m.0)).unwrap_or_default();
        let dpi = match GetDpiForWindow(hwnd) {
            0 => 96,
            d => d,
        };
        let big = GetSystemMetricsForDpi(SM_CXICON, dpi);
        let small = GetSystemMetricsForDpi(SM_CXSMICON, dpi);
        // LR_SHARED: システムが共有するハンドルなので解放しない (同じ大きさを再要求しても同じものが返る)
        let load = |px: i32| {
            LoadImageW(
                Some(hinst),
                PCWSTR(APP_ICON_ID as *const u16),
                IMAGE_ICON,
                px,
                px,
                LR_DEFAULTCOLOR | LR_SHARED,
            )
            .ok()
        };
        if let Some(icon) = load(big) {
            SendMessageW(hwnd, WM_SETICON, Some(WPARAM(ICON_BIG as usize)), Some(LPARAM(icon.0 as isize)));
            SetClassLongPtrW(hwnd, GCLP_HICON, icon.0 as isize);
        }
        if let Some(icon) = load(small) {
            SendMessageW(hwnd, WM_SETICON, Some(WPARAM(ICON_SMALL as usize)), Some(LPARAM(icon.0 as isize)));
            SetClassLongPtrW(hwnd, GCLP_HICONSM, icon.0 as isize);
        }
    }
}
