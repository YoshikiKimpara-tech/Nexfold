use crate::error::AppError;
use serde::Deserialize;
use std::sync::mpsc;
use windows::core::PCWSTR;
use windows::Win32::Foundation::{HWND, LPARAM, POINT, WPARAM};
use windows::Win32::System::Com::{CoInitializeEx, COINIT_APARTMENTTHREADED};
use windows::Win32::UI::Shell::Common::ITEMIDLIST;
use windows::Win32::UI::Shell::{
    ILFindLastID, ILFree, IContextMenu, IShellFolder, SHBindToParent, SHParseDisplayName,
    CMF_EXPLORE, CMIC_MASK_PTINVOKE, CMINVOKECOMMANDINFO, CMINVOKECOMMANDINFOEX,
};
use windows::Win32::UI::WindowsAndMessaging::{
    AppendMenuW, CreatePopupMenu, DeleteMenu, DestroyMenu, GetCursorPos, GetMenuItemCount,
    GetMenuItemID, GetMenuItemInfoW, GetMenuStringW, PostMessageW, SetForegroundWindow,
    TrackPopupMenuEx, HMENU, MENUITEMINFOW, MF_BYPOSITION, MF_SEPARATOR, MF_STRING, MFT_SEPARATOR,
    MIIM_FTYPE, SW_SHOWNORMAL, TPM_LEFTALIGN, TPM_RETURNCMD, TPM_RIGHTBUTTON, WM_NULL,
};

#[derive(Deserialize, Clone)]
pub struct ExtraMenuItem {
    pub id: String,
    pub label: String,
}

const SHELL_ID_FIRST: u32 = 1;
const SHELL_ID_LAST: u32 = 0x6FFF;
const EXTRA_ID_BASE: u32 = 0x7000;

fn to_wide(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(std::iter::once(0)).collect()
}

/// ラベルの部分一致で項目を削除し、余ったセパレータを整理する
unsafe fn remove_hidden_items(hmenu: HMENU, hidden: &[String]) {
    let patterns: Vec<String> = hidden
        .iter()
        .map(|h| h.trim().to_lowercase())
        .filter(|h| !h.is_empty())
        .collect();

    if !patterns.is_empty() {
        for i in (0..GetMenuItemCount(Some(hmenu))).rev() {
            let id = GetMenuItemID(hmenu, i);
            if id != u32::MAX && id >= EXTRA_ID_BASE {
                continue; // アプリ独自項目は対象外
            }
            let mut buf = [0u16; 256];
            let len = GetMenuStringW(hmenu, i as u32, Some(&mut buf), MF_BYPOSITION);
            if len <= 0 {
                continue;
            }
            let caption = String::from_utf16_lossy(&buf[..len as usize])
                .replace('&', "")
                .to_lowercase();
            if patterns.iter().any(|p| caption.contains(p)) {
                let _ = DeleteMenu(hmenu, i as u32, MF_BYPOSITION);
            }
        }
    }

    // 連続・先頭のセパレータを除去
    let mut i = 0;
    let mut prev_sep = true;
    while i < GetMenuItemCount(Some(hmenu)) {
        let mut mii = MENUITEMINFOW {
            cbSize: std::mem::size_of::<MENUITEMINFOW>() as u32,
            fMask: MIIM_FTYPE,
            ..Default::default()
        };
        let is_sep = GetMenuItemInfoW(hmenu, i as u32, true, &mut mii).is_ok()
            && (mii.fType.0 & MFT_SEPARATOR.0) != 0;
        if is_sep && prev_sep {
            let _ = DeleteMenu(hmenu, i as u32, MF_BYPOSITION);
            continue;
        }
        prev_sep = is_sep;
        i += 1;
    }
    // 末尾のセパレータを除去
    let count = GetMenuItemCount(Some(hmenu));
    if count > 0 && prev_sep {
        let _ = DeleteMenu(hmenu, (count - 1) as u32, MF_BYPOSITION);
    }
}

/// IContextMenu からメニューを組み立てて表示・実行する共通処理
unsafe fn track_menu(
    hwnd: HWND,
    cm: &IContextMenu,
    extra: &[ExtraMenuItem],
    hidden: &[String],
) -> Result<Option<String>, AppError> {
    let hmenu = CreatePopupMenu().map_err(|e| AppError::msg(e.to_string()))?;

    let result = (|| -> Result<Option<String>, AppError> {
        for (i, item) in extra.iter().enumerate() {
            let wide = to_wide(&item.label);
            AppendMenuW(
                hmenu,
                MF_STRING,
                (EXTRA_ID_BASE + i as u32) as usize,
                PCWSTR::from_raw(wide.as_ptr()),
            )
            .map_err(|e| AppError::msg(e.to_string()))?;
        }
        if !extra.is_empty() {
            let _ = AppendMenuW(hmenu, MF_SEPARATOR, 0, PCWSTR::null());
        }

        cm.QueryContextMenu(
            hmenu,
            extra.len() as u32 + 1,
            SHELL_ID_FIRST,
            SHELL_ID_LAST,
            CMF_EXPLORE,
        )
        .ok()
        .map_err(|e| AppError::msg(format!("QueryContextMenu: {e}")))?;

        remove_hidden_items(hmenu, hidden);

        let mut pt = POINT::default();
        let _ = GetCursorPos(&mut pt);
        let _ = SetForegroundWindow(hwnd);

        let cmd = TrackPopupMenuEx(
            hmenu,
            (TPM_LEFTALIGN | TPM_RIGHTBUTTON | TPM_RETURNCMD).0,
            pt.x,
            pt.y,
            hwnd,
            None,
        );
        // TPM_RETURNCMD 指定時、戻り値(BOOL)が選択されたコマンドID
        let _ = PostMessageW(Some(hwnd), WM_NULL, WPARAM(0), LPARAM(0));
        let cmd = cmd.0 as u32;

        if cmd == 0 {
            return Ok(None); // キャンセル
        }
        if cmd >= EXTRA_ID_BASE {
            let idx = (cmd - EXTRA_ID_BASE) as usize;
            return Ok(extra.get(idx).map(|x| x.id.clone()));
        }

        let verb = (cmd - SHELL_ID_FIRST) as usize as *const i8;
        let info = CMINVOKECOMMANDINFOEX {
            cbSize: std::mem::size_of::<CMINVOKECOMMANDINFOEX>() as u32,
            fMask: CMIC_MASK_PTINVOKE,
            hwnd,
            lpVerb: windows::core::PCSTR(verb as *const u8),
            nShow: SW_SHOWNORMAL.0,
            ptInvoke: pt,
            ..Default::default()
        };
        cm.InvokeCommand(&info as *const _ as *const CMINVOKECOMMANDINFO)
            .map_err(|e| AppError::msg(format!("InvokeCommand: {e}")))?;
        Ok(None)
    })();

    let _ = DestroyMenu(hmenu);
    result
}

/// 選択アイテムに対するシェルメニュー
unsafe fn show_item_menu(
    hwnd: HWND,
    paths: &[String],
    extra: &[ExtraMenuItem],
    hidden: &[String],
) -> Result<Option<String>, AppError> {
    let _ = CoInitializeEx(None, COINIT_APARTMENTTHREADED);

    let mut pidls: Vec<*mut ITEMIDLIST> = Vec::with_capacity(paths.len());
    for p in paths {
        let wide = to_wide(p);
        let mut pidl: *mut ITEMIDLIST = std::ptr::null_mut();
        SHParseDisplayName(PCWSTR::from_raw(wide.as_ptr()), None, &mut pidl, 0, None)
            .map_err(|e| AppError::msg(format!("SHParseDisplayName: {e}")))?;
        pidls.push(pidl);
    }

    let result = (|| -> Result<Option<String>, AppError> {
        // 先頭の親フォルダにバインド(複数選択は同一フォルダ内である前提)
        let psf: IShellFolder = SHBindToParent(pidls[0], None)
            .map_err(|e| AppError::msg(format!("SHBindToParent: {e}")))?;
        let children: Vec<*const ITEMIDLIST> =
            pidls.iter().map(|&p| ILFindLastID(p) as *const _).collect();
        let cm: IContextMenu = psf
            .GetUIObjectOf(hwnd, &children, None)
            .map_err(|e| AppError::msg(format!("GetUIObjectOf: {e}")))?;
        track_menu(hwnd, &cm, extra, hidden)
    })();

    for p in pidls {
        ILFree(Some(p));
    }
    result
}

/// フォルダの「背景」右クリックメニュー(新規作成・表示・プロパティなど)
unsafe fn show_background_menu(
    hwnd: HWND,
    dir: &str,
    extra: &[ExtraMenuItem],
    hidden: &[String],
) -> Result<Option<String>, AppError> {
    let _ = CoInitializeEx(None, COINIT_APARTMENTTHREADED);

    let wide = to_wide(dir);
    let mut pidl: *mut ITEMIDLIST = std::ptr::null_mut();
    SHParseDisplayName(PCWSTR::from_raw(wide.as_ptr()), None, &mut pidl, 0, None)
        .map_err(|e| AppError::msg(format!("SHParseDisplayName: {e}")))?;

    let result = (|| -> Result<Option<String>, AppError> {
        let mut child: *mut ITEMIDLIST = std::ptr::null_mut();
        let parent: IShellFolder = SHBindToParent(pidl, Some(&mut child))
            .map_err(|e| AppError::msg(format!("SHBindToParent: {e}")))?;
        let folder: IShellFolder = parent
            .BindToObject(child, None)
            .map_err(|e| AppError::msg(format!("BindToObject: {e}")))?;
        let cm: IContextMenu = folder
            .CreateViewObject(hwnd)
            .map_err(|e| AppError::msg(format!("CreateViewObject: {e}")))?;
        track_menu(hwnd, &cm, extra, hidden)
    })();

    ILFree(Some(pidl));
    result
}

fn run_on_main<
    F: FnOnce(HWND) -> Result<Option<String>, AppError> + Send + 'static,
>(
    window: tauri::WebviewWindow,
    f: F,
) -> Result<Option<String>, AppError> {
    let (tx, rx) = mpsc::channel();
    let win = window.clone();
    window
        .run_on_main_thread(move || {
            let result = match win.hwnd() {
                Ok(hwnd) => f(HWND(hwnd.0)),
                Err(e) => Err(AppError::msg(e.to_string())),
            };
            let _ = tx.send(result);
        })
        .map_err(|e| AppError::msg(e.to_string()))?;
    rx.recv().map_err(|e| AppError::msg(e.to_string()))?
}

#[tauri::command]
pub async fn show_shell_context_menu(
    window: tauri::WebviewWindow,
    paths: Vec<String>,
    extra_items: Vec<ExtraMenuItem>,
    hidden_items: Vec<String>,
) -> Result<Option<String>, AppError> {
    if paths.is_empty() {
        return Ok(None);
    }
    run_on_main(window, move |hwnd| unsafe {
        show_item_menu(hwnd, &paths, &extra_items, &hidden_items)
    })
}

#[tauri::command]
pub async fn show_shell_background_menu(
    window: tauri::WebviewWindow,
    dir: String,
    extra_items: Vec<ExtraMenuItem>,
    hidden_items: Vec<String>,
) -> Result<Option<String>, AppError> {
    run_on_main(window, move |hwnd| unsafe {
        show_background_menu(hwnd, &dir, &extra_items, &hidden_items)
    })
}
