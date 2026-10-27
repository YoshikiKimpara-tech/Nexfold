use crate::error::AppError;
use serde::Deserialize;
use std::cell::Cell;
use std::sync::mpsc;
use windows::core::{Interface, PCWSTR, PSTR};
use windows::Win32::Foundation::{HWND, LPARAM, LRESULT, POINT, WPARAM};
use windows::Win32::System::Com::{CoInitializeEx, COINIT_APARTMENTTHREADED};
use windows::Win32::System::LibraryLoader::GetModuleHandleW;
use windows::Win32::UI::Shell::Common::ITEMIDLIST;
use windows::Win32::UI::Shell::{
    ILFindLastID, ILFree, IContextMenu, IContextMenu2, IContextMenu3, IShellFolder,
    SHBindToParent, SHParseDisplayName, CMF_EXPLORE, CMIC_MASK_PTINVOKE, CMINVOKECOMMANDINFO,
    CMINVOKECOMMANDINFOEX, GCS_VERBW,
};
use windows::Win32::UI::WindowsAndMessaging::{
    AppendMenuW, CreatePopupMenu, CreateWindowExW, DefWindowProcW, DeleteMenu, DestroyMenu,
    GetCursorPos, GetMenuItemCount, GetMenuItemID, GetMenuItemInfoW, GetMenuStringW,
    GetWindowLongPtrW, PostMessageW, RegisterClassW, SetForegroundWindow, SetWindowLongPtrW,
    TrackPopupMenuEx, GWLP_USERDATA, HMENU, MENUITEMINFOW, MF_BYPOSITION, MF_SEPARATOR, MF_STRING,
    MFT_SEPARATOR, MIIM_FTYPE, SW_SHOWNORMAL, TPM_LEFTALIGN, TPM_RETURNCMD, TPM_RIGHTBUTTON,
    WINDOW_EX_STYLE, WINDOW_STYLE, WM_DRAWITEM, WM_INITMENUPOPUP, WM_MEASUREITEM, WM_MENUCHAR,
    WM_NULL, WNDCLASSW,
};

// ---- メニューメッセージ転送用の非表示オーナーウィンドウ ----
// シェルの「新規作成」「送る」サブメニューは WM_INITMENUPOPUP を IContextMenu2/3 に
// 転送して初めて中身が作られる(7-Zip等のアイコン描画も WM_DRAWITEM 転送が必要)。
// tauri のメインウィンドウをオーナーにすると転送できないため、専用の wndproc を持つ
// 隠しウィンドウを作り、それをメニューのオーナーにする。

struct MenuMsgTarget {
    cm2: Option<IContextMenu2>,
    cm3: Option<IContextMenu3>,
}

unsafe extern "system" fn menu_host_proc(
    hwnd: HWND,
    msg: u32,
    wparam: WPARAM,
    lparam: LPARAM,
) -> LRESULT {
    if matches!(
        msg,
        WM_INITMENUPOPUP | WM_DRAWITEM | WM_MEASUREITEM | WM_MENUCHAR
    ) {
        let ptr = GetWindowLongPtrW(hwnd, GWLP_USERDATA) as *const MenuMsgTarget;
        if !ptr.is_null() {
            let target = &*ptr;
            if let Some(cm3) = &target.cm3 {
                let mut result = LRESULT(0);
                if cm3.HandleMenuMsg2(msg, wparam, lparam, Some(&mut result)).is_ok() {
                    return if msg == WM_MENUCHAR { result } else { LRESULT(0) };
                }
            } else if let Some(cm2) = &target.cm2 {
                if cm2.HandleMenuMsg(msg, wparam, lparam).is_ok() {
                    return LRESULT(0);
                }
            }
        }
    }
    DefWindowProcW(hwnd, msg, wparam, lparam)
}

thread_local! {
    static MENU_HOST_HWND: Cell<isize> = const { Cell::new(0) };
}

/// メニューオーナー用の隠しウィンドウをこのスレッドに1つだけ作って返す
unsafe fn menu_host_window() -> HWND {
    MENU_HOST_HWND.with(|cell| {
        if cell.get() == 0 {
            let class_name = to_wide("CustomExplorerMenuHost");
            let hinstance = GetModuleHandleW(None).unwrap_or_default();
            let wc = WNDCLASSW {
                lpfnWndProc: Some(menu_host_proc),
                hInstance: hinstance.into(),
                lpszClassName: PCWSTR::from_raw(class_name.as_ptr()),
                ..Default::default()
            };
            let _ = RegisterClassW(&wc); // 2回目以降は既登録エラーになるが無視してよい
            if let Ok(hwnd) = CreateWindowExW(
                WINDOW_EX_STYLE(0),
                PCWSTR::from_raw(class_name.as_ptr()),
                PCWSTR::null(),
                WINDOW_STYLE(0),
                0,
                0,
                0,
                0,
                None,
                None,
                Some(hinstance.into()),
                None,
            ) {
                cell.set(hwnd.0 as isize);
            }
        }
        HWND(cell.get() as *mut _)
    })
}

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
/// copy_paths: 「パスのコピー」を自前処理するための対象パス (クォートなしで入れる)
unsafe fn track_menu(
    hwnd: HWND,
    cm: &IContextMenu,
    extra: &[ExtraMenuItem],
    hidden: &[String],
    copy_paths: &[String],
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

        // 「新規作成」「送る」等の遅延生成サブメニューを動かすため、
        // メニューメッセージを IContextMenu2/3 に転送する隠しウィンドウをオーナーにする
        let target = MenuMsgTarget {
            cm2: cm.cast().ok(),
            cm3: cm.cast().ok(),
        };
        let host = menu_host_window();
        let owner = if host.0.is_null() { hwnd } else { host };
        SetWindowLongPtrW(owner, GWLP_USERDATA, &target as *const MenuMsgTarget as isize);

        let mut pt = POINT::default();
        let _ = GetCursorPos(&mut pt);
        let _ = SetForegroundWindow(owner);

        let cmd = TrackPopupMenuEx(
            hmenu,
            (TPM_LEFTALIGN | TPM_RIGHTBUTTON | TPM_RETURNCMD).0,
            pt.x,
            pt.y,
            owner,
            None,
        );
        // TPM_RETURNCMD 指定時、戻り値(BOOL)が選択されたコマンドID
        let _ = PostMessageW(Some(owner), WM_NULL, WPARAM(0), LPARAM(0));
        SetWindowLongPtrW(owner, GWLP_USERDATA, 0);
        let cmd = cmd.0 as u32;

        if cmd == 0 {
            return Ok(None); // キャンセル
        }
        if cmd >= EXTRA_ID_BASE {
            let idx = (cmd - EXTRA_ID_BASE) as usize;
            return Ok(extra.get(idx).map(|x| x.id.clone()));
        }

        // 「パスのコピー」(copyaspath) はシェルに任せるとダブルクォートが付くため、
        // クォートなしのパスを自前でクリップボードへ入れる
        if !copy_paths.is_empty() {
            let mut buf = [0u16; 128];
            if cm
                .GetCommandString(
                    (cmd - SHELL_ID_FIRST) as usize,
                    GCS_VERBW,
                    None,
                    PSTR(buf.as_mut_ptr() as *mut u8),
                    buf.len() as u32,
                )
                .is_ok()
            {
                let len = buf.iter().position(|&c| c == 0).unwrap_or(0);
                let verb = String::from_utf16_lossy(&buf[..len]).to_ascii_lowercase();
                if verb == "copyaspath" {
                    let _ = crate::commands::clipboard::set_clipboard_text(
                        copy_paths.join("\r\n"),
                    );
                    return Ok(None);
                }
            }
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
        track_menu(hwnd, &cm, extra, hidden, paths)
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
        track_menu(hwnd, &cm, extra, hidden, &[])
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

/// 起動時にシェル拡張 (7-Zip/Git/クラウド等のDLLやCOMサーバー) を裏スレッドで先読みする。
/// 初回の右クリックで QueryContextMenu が拡張のロード待ちで数秒かかるのを防ぐ
pub fn warm_up() {
    std::thread::spawn(|| unsafe {
        let _ = CoInitializeEx(None, COINIT_APARTMENTTHREADED);
        let windir = std::env::var("SystemRoot").unwrap_or_else(|_| "C:\\Windows".into());
        // 代表的な対象 (exeファイルとフォルダ) でメニューを組み立てて捨てる
        for target in [format!("{windir}\\explorer.exe"), windir.clone()] {
            let wide = to_wide(&target);
            let mut pidl: *mut ITEMIDLIST = std::ptr::null_mut();
            if SHParseDisplayName(PCWSTR::from_raw(wide.as_ptr()), None, &mut pidl, 0, None)
                .is_err()
            {
                continue;
            }
            let _ = (|| -> windows::core::Result<()> {
                let psf: IShellFolder = SHBindToParent(pidl, None)?;
                let children = [ILFindLastID(pidl) as *const ITEMIDLIST];
                let cm: IContextMenu = psf.GetUIObjectOf(HWND::default(), &children, None)?;
                let hmenu = CreatePopupMenu()?;
                let _ = cm.QueryContextMenu(hmenu, 1, SHELL_ID_FIRST, SHELL_ID_LAST, CMF_EXPLORE);
                let _ = DestroyMenu(hmenu);
                Ok(())
            })();
            ILFree(Some(pidl));
        }
        // フォルダ背景メニュー (新規作成サブメニュー等) も先読み
        let wide = to_wide(&windir);
        let mut pidl: *mut ITEMIDLIST = std::ptr::null_mut();
        if SHParseDisplayName(PCWSTR::from_raw(wide.as_ptr()), None, &mut pidl, 0, None).is_ok() {
            let _ = (|| -> windows::core::Result<()> {
                let mut child: *mut ITEMIDLIST = std::ptr::null_mut();
                let parent: IShellFolder = SHBindToParent(pidl, Some(&mut child))?;
                let folder: IShellFolder = parent.BindToObject(child, None)?;
                let cm: IContextMenu = folder.CreateViewObject(HWND::default())?;
                let hmenu = CreatePopupMenu()?;
                let _ = cm.QueryContextMenu(hmenu, 1, SHELL_ID_FIRST, SHELL_ID_LAST, CMF_EXPLORE);
                let _ = DestroyMenu(hmenu);
                Ok(())
            })();
            ILFree(Some(pidl));
        }
    });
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
