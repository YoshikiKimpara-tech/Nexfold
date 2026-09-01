//! OSからのドロップ受け入れ (Explorer / Outlook / ブラウザ等 → アプリ)。
//!
//! Tauri標準の dragDrop 機構は CF_HDROP (実ファイルのパス) しか扱えず、
//! Outlookのメール/添付のような「仮想ファイル」ドラッグ
//! (CFSTR_FILEDESCRIPTORW + CFSTR_FILECONTENTS の IStream) を受け取れない。
//! そこで wry が登録した IDropTarget を Revoke して自前実装に差し替え、
//! - CF_HDROP: パスをそのままフロントへ
//! - 仮想ファイル: Drop の場で %TEMP% に取り出してからパスをフロントへ (virtual=true)
//! をイベント (os-drop:over / os-drop:drop / os-drop:leave) で通知する。
//! 座標はクライアント領域の物理ピクセル (フロントで devicePixelRatio 割り)。

use serde::Serialize;
use std::cell::Cell;
use std::io::Write;
use std::time::Instant;
use tauri::Emitter;
use windows::core::{implement, PCWSTR};
use windows::Win32::Foundation::{HWND, POINT, POINTL, S_OK};
use windows::Win32::Graphics::Gdi::ScreenToClient;
use windows::Win32::System::Com::{
    IDataObject, IStream, DVASPECT_CONTENT, FORMATETC, TYMED_HGLOBAL, TYMED_ISTREAM,
};
use windows::Win32::System::DataExchange::RegisterClipboardFormatW;
use windows::Win32::System::Memory::{GlobalLock, GlobalSize, GlobalUnlock};
use windows::Win32::System::Ole::{
    IDropTarget, IDropTarget_Impl, OleInitialize, RegisterDragDrop, ReleaseStgMedium,
    RevokeDragDrop, CF_HDROP, DROPEFFECT, DROPEFFECT_COPY, DROPEFFECT_NONE,
};
use windows::Win32::System::SystemServices::MODIFIERKEYS_FLAGS;
use windows::Win32::UI::Shell::{DragQueryFileW, FILEDESCRIPTORW, FILEGROUPDESCRIPTORW, HDROP};
use windows::core::BOOL;
use windows::Win32::Foundation::LPARAM;
use windows::Win32::UI::WindowsAndMessaging::{EnumChildWindows, GetPropW};

fn to_wide(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(std::iter::once(0)).collect()
}

/// デバッグ用ステージログ (%TEMP%\ce-drag.log)
fn dbg_log(msg: &str) {
    use std::io::Write;
    if let Ok(mut f) = std::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(std::env::temp_dir().join("ce-drag.log"))
    {
        let _ = writeln!(f, "{}", msg);
    }
}

#[derive(Serialize, Clone)]
struct OverPayload {
    x: i32,
    y: i32,
}

#[derive(Serialize, Clone)]
struct DropPayload {
    paths: Vec<String>,
    x: i32,
    y: i32,
    /// 仮想ファイル(TEMPへ取り出したもの)なら true — フロントは move で回収する
    r#virtual: bool,
}

fn cf_descriptor() -> u16 {
    unsafe { RegisterClipboardFormatW(PCWSTR::from_raw(to_wide("FileGroupDescriptorW").as_ptr())) as u16 }
}

fn cf_contents() -> u16 {
    unsafe { RegisterClipboardFormatW(PCWSTR::from_raw(to_wide("FileContents").as_ptr())) as u16 }
}

unsafe fn format_available(data: &IDataObject, cf: u16, tymed: u32) -> bool {
    let fe = FORMATETC {
        cfFormat: cf,
        ptd: std::ptr::null_mut(),
        dwAspect: DVASPECT_CONTENT.0 as u32,
        lindex: -1,
        tymed,
    };
    data.QueryGetData(&fe) == S_OK
}

/// ファイル名に使えない文字を除去
fn sanitize_name(name: &str) -> String {
    let cleaned: String = name
        .chars()
        .map(|c| match c {
            '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*' => '_',
            c if (c as u32) < 0x20 => '_',
            c => c,
        })
        .collect();
    let trimmed = cleaned.trim().trim_end_matches('.').to_string();
    if trimmed.is_empty() {
        "untitled".into()
    } else {
        trimmed
    }
}

/// CF_HDROP からパス一覧を取り出す
unsafe fn extract_hdrop(data: &IDataObject) -> Vec<String> {
    let fe = FORMATETC {
        cfFormat: CF_HDROP.0,
        ptd: std::ptr::null_mut(),
        dwAspect: DVASPECT_CONTENT.0 as u32,
        lindex: -1,
        tymed: TYMED_HGLOBAL.0 as u32,
    };
    let Ok(mut stg) = data.GetData(&fe) else {
        return Vec::new();
    };
    let mut paths = Vec::new();
    let hglobal = stg.u.hGlobal;
    let locked = GlobalLock(hglobal);
    if !locked.is_null() {
        let hdrop = HDROP(locked as *mut _);
        let count = DragQueryFileW(hdrop, u32::MAX, None);
        for i in 0..count {
            let len = DragQueryFileW(hdrop, i, None);
            let mut buf = vec![0u16; len as usize + 1];
            let got = DragQueryFileW(hdrop, i, Some(&mut buf));
            if got > 0 {
                paths.push(String::from_utf16_lossy(&buf[..got as usize]));
            }
        }
        let _ = GlobalUnlock(hglobal);
    }
    ReleaseStgMedium(&mut stg);
    paths
}

/// 仮想ファイル (FileGroupDescriptorW + FileContents) を TEMP に取り出す
unsafe fn extract_virtual(data: &IDataObject) -> Vec<String> {
    let fe_desc = FORMATETC {
        cfFormat: cf_descriptor(),
        ptd: std::ptr::null_mut(),
        dwAspect: DVASPECT_CONTENT.0 as u32,
        lindex: -1,
        tymed: TYMED_HGLOBAL.0 as u32,
    };
    let Ok(mut stg) = data.GetData(&fe_desc) else {
        return Vec::new();
    };

    // 名前一覧を読む
    let mut names: Vec<String> = Vec::new();
    let hglobal = stg.u.hGlobal;
    let locked = GlobalLock(hglobal);
    if !locked.is_null() {
        let size = GlobalSize(hglobal);
        // FILEGROUPDESCRIPTORW は packed のため read_unaligned でコピーして読む
        let fgd_ptr = locked as *const FILEGROUPDESCRIPTORW;
        let count = std::ptr::addr_of!((*fgd_ptr).cItems).read_unaligned() as usize;
        let item_size = std::mem::size_of::<FILEDESCRIPTORW>();
        let base = std::ptr::addr_of!((*fgd_ptr).fgd) as *const u8;
        for i in 0..count {
            let offset = i * item_size;
            if 4 + offset + item_size > size {
                break;
            }
            let fd: FILEDESCRIPTORW =
                std::ptr::read_unaligned(base.add(offset) as *const FILEDESCRIPTORW);
            // packed構造体のフィールド参照はUBなので値でコピーしてから使う
            let name_buf: [u16; 260] = fd.cFileName;
            let name_end = name_buf.iter().position(|&c| c == 0).unwrap_or(260);
            names.push(String::from_utf16_lossy(&name_buf[..name_end]));
        }
        let _ = GlobalUnlock(hglobal);
    }
    ReleaseStgMedium(&mut stg);
    if names.is_empty() {
        return Vec::new();
    }

    let dir = std::env::temp_dir().join(format!("CustomExplorerDrop-{}", uuid::Uuid::new_v4()));
    if std::fs::create_dir_all(&dir).is_err() {
        return Vec::new();
    }

    let fc = cf_contents();
    let mut out = Vec::new();
    for (i, name) in names.iter().enumerate() {
        let fe = FORMATETC {
            cfFormat: fc,
            ptd: std::ptr::null_mut(),
            dwAspect: DVASPECT_CONTENT.0 as u32,
            lindex: i as i32,
            tymed: (TYMED_ISTREAM.0 | TYMED_HGLOBAL.0) as u32,
        };
        let Ok(mut stg) = data.GetData(&fe) else {
            continue;
        };
        let mut bytes: Option<Vec<u8>> = None;
        if stg.tymed == TYMED_ISTREAM.0 as u32 {
            let pstm = &stg.u.pstm;
            if let Some(stream) = pstm.as_ref() {
                bytes = Some(read_stream(stream));
            }
        } else if stg.tymed == TYMED_HGLOBAL.0 as u32 {
            let h = stg.u.hGlobal;
            let p = GlobalLock(h);
            if !p.is_null() {
                let size = GlobalSize(h);
                bytes = Some(std::slice::from_raw_parts(p as *const u8, size).to_vec());
                let _ = GlobalUnlock(h);
            }
        }
        ReleaseStgMedium(&mut stg);

        if let Some(bytes) = bytes {
            let mut path = dir.join(sanitize_name(name));
            // 同名は連番で回避
            let mut n = 2;
            while path.exists() {
                let stem = sanitize_name(name);
                path = dir.join(format!("{} ({})", stem, n));
                n += 1;
            }
            if let Ok(mut f) = std::fs::File::create(&path) {
                if f.write_all(&bytes).is_ok() {
                    out.push(path.to_string_lossy().into_owned());
                }
            }
        }
    }
    out
}

unsafe fn read_stream(stream: &IStream) -> Vec<u8> {
    let mut data = Vec::new();
    let mut buf = [0u8; 64 * 1024];
    loop {
        let mut read = 0u32;
        let hr = stream.Read(
            buf.as_mut_ptr() as *mut _,
            buf.len() as u32,
            Some(&mut read),
        );
        if read == 0 {
            break;
        }
        data.extend_from_slice(&buf[..read as usize]);
        if hr != S_OK {
            break;
        }
    }
    data
}

#[implement(IDropTarget)]
struct DropTarget {
    window: tauri::WebviewWindow,
    hwnd: isize,
    acceptable: Cell<bool>,
    has_hdrop: Cell<bool>,
    last_over: Cell<Option<Instant>>,
}

impl DropTarget_Impl {
    fn client_pos(&self, pt: &POINTL) -> (i32, i32) {
        let mut p = POINT { x: pt.x, y: pt.y };
        unsafe {
            let _ = ScreenToClient(HWND(self.hwnd as *mut _), &mut p);
        }
        (p.x, p.y)
    }

    fn emit_over(&self, pt: &POINTL, force: bool) {
        // マウス移動のたびに飛ぶので 30fps 程度に間引く
        let now = Instant::now();
        if !force {
            if let Some(last) = self.last_over.get() {
                if now.duration_since(last).as_millis() < 33 {
                    return;
                }
            }
        }
        self.last_over.set(Some(now));
        let (x, y) = self.client_pos(pt);
        let _ = self.window.emit("os-drop:over", OverPayload { x, y });
    }
}

impl IDropTarget_Impl for DropTarget_Impl {
    fn DragEnter(
        &self,
        pdataobj: windows::core::Ref<'_, IDataObject>,
        _grfkeystate: MODIFIERKEYS_FLAGS,
        pt: &POINTL,
        pdweffect: *mut DROPEFFECT,
    ) -> windows::core::Result<()> {
        let mut ok = false;
        let mut hdrop = false;
        if let Some(data) = pdataobj.as_ref() {
            unsafe {
                hdrop = format_available(data, CF_HDROP.0, TYMED_HGLOBAL.0 as u32);
                ok = hdrop
                    || format_available(data, cf_descriptor(), TYMED_HGLOBAL.0 as u32);
            }
        }
        dbg_log(&format!("drop_target: DragEnter ok={} hdrop={}", ok, hdrop));
        self.acceptable.set(ok);
        self.has_hdrop.set(hdrop);
        unsafe {
            *pdweffect = if ok { DROPEFFECT_COPY } else { DROPEFFECT_NONE };
        }
        if ok {
            self.emit_over(pt, true);
        }
        Ok(())
    }

    fn DragOver(
        &self,
        _grfkeystate: MODIFIERKEYS_FLAGS,
        pt: &POINTL,
        pdweffect: *mut DROPEFFECT,
    ) -> windows::core::Result<()> {
        let ok = self.acceptable.get();
        unsafe {
            *pdweffect = if ok { DROPEFFECT_COPY } else { DROPEFFECT_NONE };
        }
        if ok {
            self.emit_over(pt, false);
        }
        Ok(())
    }

    fn DragLeave(&self) -> windows::core::Result<()> {
        let _ = self.window.emit("os-drop:leave", ());
        Ok(())
    }

    fn Drop(
        &self,
        pdataobj: windows::core::Ref<'_, IDataObject>,
        _grfkeystate: MODIFIERKEYS_FLAGS,
        pt: &POINTL,
        pdweffect: *mut DROPEFFECT,
    ) -> windows::core::Result<()> {
        unsafe {
            *pdweffect = DROPEFFECT_NONE;
        }
        let Some(data) = pdataobj.as_ref() else {
            let _ = self.window.emit("os-drop:leave", ());
            return Ok(());
        };
        let (paths, virtual_) = unsafe {
            if self.has_hdrop.get() {
                (extract_hdrop(data), false)
            } else {
                (extract_virtual(data), true)
            }
        };
        dbg_log(&format!(
            "drop_target: Drop paths={} virtual={}",
            paths.len(),
            virtual_
        ));
        if paths.is_empty() {
            let _ = self.window.emit("os-drop:leave", ());
            return Ok(());
        }
        unsafe {
            *pdweffect = DROPEFFECT_COPY;
        }
        let (x, y) = self.client_pos(pt);
        let _ = self.window.emit(
            "os-drop:drop",
            DropPayload {
                paths,
                x,
                y,
                r#virtual: virtual_,
            },
        );
        Ok(())
    }
}

unsafe fn register_on(window: &tauri::WebviewWindow, root: HWND, hwnd: HWND) -> String {
    let revoke = RevokeDragDrop(hwnd);
    let target: IDropTarget = DropTarget {
        window: window.clone(),
        // 座標変換は常にルート(=WebViewのクライアント原点)基準
        hwnd: root.0 as isize,
        acceptable: Cell::new(false),
        has_hdrop: Cell::new(false),
        last_over: Cell::new(None),
    }
    .into();
    let reg = RegisterDragDrop(hwnd, &target);
    format!(
        "hwnd={:X} revoke={:?} register={:?}",
        hwnd.0 as isize, revoke.err(), reg.err()
    )
}

unsafe extern "system" fn enum_children(hwnd: HWND, lparam: LPARAM) -> BOOL {
    let list = &mut *(lparam.0 as *mut Vec<isize>);
    // 既にOLEドロップターゲットを持つ子 (wry/Chromiumが登録したもの) を差し替え対象にする
    let prop = to_wide("OleDropTargetInterface");
    if !GetPropW(hwnd, PCWSTR::from_raw(prop.as_ptr())).is_invalid() {
        list.push(hwnd.0 as isize);
    }
    BOOL(1)
}

/// wry / Chromium のドロップターゲットを自前実装に差し替える (メインスレッドで実行)。
/// ドロップはカーソル直下の最深ウィンドウ (Chrome_RenderWidgetHostHWND 等) が受けるため、
/// ルートだけでなく既存ターゲットを持つ子ウィンドウ全てに登録する。
/// Chromiumの子ウィンドウはWebView生成後にしか存在しないため、
/// フロントのマウント後に install_os_drop_target コマンド経由でも呼ばれる。
pub fn install(window: tauri::WebviewWindow) -> Vec<String> {
    let w = window.clone();
    let (tx, rx) = std::sync::mpsc::channel();
    let _ = window.run_on_main_thread(move || unsafe {
        let mut log = Vec::new();
        let ole = OleInitialize(None);
        log.push(format!("OleInitialize={:?}", ole.err()));
        let Ok(h) = w.hwnd() else {
            let _ = tx.send(log);
            return;
        };
        let root = HWND(h.0);
        log.push(register_on(&w, root, root));
        let mut children: Vec<isize> = Vec::new();
        let _ = EnumChildWindows(
            Some(root),
            Some(enum_children),
            LPARAM(&mut children as *mut Vec<isize> as isize),
        );
        log.push(format!("children_with_target={}", children.len()));
        for child in children {
            log.push(register_on(&w, root, HWND(child as *mut _)));
        }
        let _ = tx.send(log);
    });
    rx.recv().unwrap_or_default()
}

/// フロントのマウント後に呼ばれる (Chromiumの子ウィンドウ生成後である必要があるため)。
/// 同期コマンドはメインスレッドで実行され recv とデッドロックするので async にする。
#[tauri::command]
pub async fn install_os_drop_target(window: tauri::WebviewWindow) -> Vec<String> {
    install(window)
}
