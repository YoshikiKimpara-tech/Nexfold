// Windowsのプレビューハンドラ (エクスプローラーのプレビューウィンドウと同じ仕組み) を
// アプリ内に埋め込んでホストする。PowerPoint等、Officeが登録するハンドラをそのまま使う
use crate::error::AppError;
use std::cell::RefCell;
use windows::core::{Interface, PCWSTR, PWSTR};
use windows::Win32::Foundation::{HWND, RECT};
use windows::Win32::System::Com::{
    CLSIDFromString, CoCreateInstance, CoInitializeEx, CLSCTX_INPROC_SERVER, CLSCTX_LOCAL_SERVER,
    COINIT_APARTMENTTHREADED, STGM_READ, STGM_SHARE_DENY_NONE,
};
use windows::Win32::UI::Input::KeyboardAndMouse::{GetFocus, SetFocus};
use windows::Win32::UI::Shell::PropertiesSystem::{IInitializeWithFile, IInitializeWithStream};
use windows::Win32::UI::Shell::{
    AssocQueryStringW, IPreviewHandler, SHCreateStreamOnFileEx, ASSOCF_NONE,
    ASSOCSTR_SHELLEXTENSION,
};
use windows::Win32::UI::Accessibility::{
    CUIAutomation, IUIAutomation, IUIAutomationElement, IUIAutomationInvokePattern,
    IUIAutomationRangeValuePattern, TreeScope_Subtree, UIA_ButtonControlTypeId,
    UIA_ControlTypePropertyId, UIA_InvokePatternId, UIA_RangeValuePatternId,
    UIA_ScrollBarControlTypeId,
};
use windows::Win32::UI::HiDpi::{SetThreadDpiHostingBehavior, DPI_HOSTING_BEHAVIOR_MIXED};
use windows::Win32::UI::WindowsAndMessaging::{
    CreateWindowExW, DestroyWindow, FindWindowExW, GetWindowLongPtrW, SetWindowLongPtrW,
    SetWindowPos, GWL_STYLE, HWND_TOP, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE, SWP_NOZORDER,
    WINDOW_EX_STYLE, WS_CHILD, WS_CLIPCHILDREN, WS_CLIPSIBLINGS, WS_VISIBLE,
};

fn to_wide(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(std::iter::once(0)).collect()
}

struct Session {
    handler: IPreviewHandler,
    host: HWND,
}

thread_local! {
    // プレビューハンドラはメインスレッド(STA)でのみ扱う
    static SESSION: RefCell<Option<Session>> = const { RefCell::new(None) };
}

/// {8895b1c6-b41f-4c1c-a562-0d564250836f} = プレビューハンドラのShell拡張カテゴリ
const PREVIEW_HANDLER_CATEGORY: &str = "{8895b1c6-b41f-4c1c-a562-0d564250836f}";

unsafe fn stop_on_this_thread() {
    SESSION.with(|s| {
        if let Some(session) = s.borrow_mut().take() {
            let _ = session.handler.Unload();
            let _ = DestroyWindow(session.host);
        }
    });
}

unsafe fn start_on_this_thread(
    parent: HWND,
    path: &str,
    x: i32,
    y: i32,
    w: i32,
    h: i32,
    scale: f64,
) -> Result<(), AppError> {
    let _ = CoInitializeEx(None, COINIT_APARTMENTTHREADED);
    stop_on_this_thread();

    // 拡張子に登録されたプレビューハンドラのCLSIDを引く
    let ext = std::path::Path::new(path)
        .extension()
        .map(|e| format!(".{}", e.to_string_lossy()))
        .ok_or_else(|| AppError::msg("拡張子がありません"))?;
    let ext_w = to_wide(&ext);
    let cat_w = to_wide(PREVIEW_HANDLER_CATEGORY);
    let mut buf = [0u16; 64];
    let mut len = buf.len() as u32;
    AssocQueryStringW(
        ASSOCF_NONE,
        ASSOCSTR_SHELLEXTENSION,
        PCWSTR::from_raw(ext_w.as_ptr()),
        PCWSTR::from_raw(cat_w.as_ptr()),
        Some(PWSTR::from_raw(buf.as_mut_ptr())),
        &mut len,
    )
    .ok()
    .map_err(|_| AppError::msg("この形式のプレビューハンドラが見つかりません"))?;
    let clsid = CLSIDFromString(PCWSTR::from_raw(buf.as_ptr()))
        .map_err(|e| AppError::msg(e.to_string()))?;

    let handler: IPreviewHandler = CoCreateInstance(&clsid, None, CLSCTX_LOCAL_SERVER)
        .or_else(|_| CoCreateInstance(&clsid, None, CLSCTX_INPROC_SERVER))
        .map_err(|e| AppError::msg(format!("プレビューハンドラを起動できません: {e}")))?;

    // ファイルで初期化 (ハンドラによって File/Stream の対応が異なるため両方試す)
    let path_w = to_wide(path);
    let init_file = handler
        .cast::<IInitializeWithFile>()
        .ok()
        .and_then(|i| i.Initialize(PCWSTR::from_raw(path_w.as_ptr()), STGM_READ.0).ok());
    if init_file.is_none() {
        let init_stream = handler.cast::<IInitializeWithStream>().ok().and_then(|i| {
            let stream = SHCreateStreamOnFileEx(
                PCWSTR::from_raw(path_w.as_ptr()),
                (STGM_READ | STGM_SHARE_DENY_NONE).0,
                0,
                false,
                None,
            )
            .ok()?;
            i.Initialize(&stream, STGM_READ.0).ok()
        });
        if init_stream.is_none() {
            return Err(AppError::msg("プレビューハンドラを初期化できません"));
        }
    }

    // WebViewは WS_CLIPSIBLINGS なしで作られており、兄弟ウィンドウの上に描画してしまう。
    // ネイティブプレビューを重ねられるようスタイルを付与する (一度だけで十分だが冪等)
    let webview = FindWindowExW(
        Some(parent),
        None,
        PCWSTR::from_raw(to_wide("WRY_WEBVIEW").as_ptr()),
        PCWSTR::null(),
    );
    if let Ok(webview) = webview {
        let style = GetWindowLongPtrW(webview, GWL_STYLE);
        SetWindowLongPtrW(webview, GWL_STYLE, style | (WS_CLIPSIBLINGS.0 as isize));
    }

    // 埋め込み先の子ウィンドウを作ってハンドラに渡す。プレビューハンドラは別プロセス
    // (prevhost.exe) で動きDPI認識が異なるため、混在DPIホスティングを許可する
    let prev_hosting = SetThreadDpiHostingBehavior(DPI_HOSTING_BEHAVIOR_MIXED);
    // SS_WHITERECT(6): ハンドラが描画しない余白 (レターボックス) が黒く見えないよう白背景に
    let host = CreateWindowExW(
        WINDOW_EX_STYLE(0),
        PCWSTR::from_raw(to_wide("STATIC").as_ptr()),
        PCWSTR::null(),
        WS_CHILD | WS_VISIBLE | WS_CLIPCHILDREN | WS_CLIPSIBLINGS | windows::Win32::UI::WindowsAndMessaging::WINDOW_STYLE(6),
        x,
        y,
        w,
        h,
        Some(parent),
        None,
        None,
        None,
    );
    let _ = SetThreadDpiHostingBehavior(prev_hosting);
    let host = host.map_err(|e| AppError::msg(e.to_string()))?;
    // WebViewより手前に出す (兄弟z順で最前面へ)
    let _ = SetWindowPos(
        host,
        Some(HWND_TOP),
        0,
        0,
        0,
        0,
        SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE,
    );

    // ハンドラへ渡すRECTも物理ピクセル (prevhostはDPI仮想化なしでそのまま解釈する)
    let _ = scale;
    let rect = RECT {
        left: 0,
        top: 0,
        right: w,
        bottom: h,
    };
    // 一部ハンドラがフォーカスを奪うため、DoPreview後に元へ戻す
    let focus_before = GetFocus();
    let result: Result<(), AppError> = (|| {
        handler
            .SetWindow(host, &rect)
            .map_err(|e| AppError::msg(e.to_string()))?;
        handler
            .DoPreview()
            .map_err(|e| AppError::msg(format!("プレビューを表示できません: {e}")))?;
        let _ = handler.SetRect(&rect);
        Ok(())
    })();
    if !focus_before.is_invalid() {
        let _ = SetFocus(Some(focus_before));
    }
    match result {
        Ok(()) => {
            SESSION.with(|s| *s.borrow_mut() = Some(Session { handler, host }));
            Ok(())
        }
        Err(e) => {
            let _ = DestroyWindow(host);
            Err(e)
        }
    }
}

unsafe fn resize_on_this_thread(x: i32, y: i32, w: i32, h: i32, scale: f64) {
    SESSION.with(|s| {
        if let Some(session) = s.borrow().as_ref() {
            let _ = SetWindowPos(
                session.host,
                None,
                x,
                y,
                w,
                h,
                SWP_NOZORDER | SWP_NOACTIVATE,
            );
            let _ = scale;
            let rect = RECT {
                left: 0,
                top: 0,
                right: w,
                bottom: h,
            };
            let _ = session.handler.SetRect(&rect);
        }
    });
}

unsafe fn control_type_condition(
    ua: &IUIAutomation,
    type_id: i32,
) -> windows::core::Result<windows::Win32::UI::Accessibility::IUIAutomationCondition> {
    let mut v = windows::Win32::System::Variant::VARIANT::default();
    {
        let inner = &mut *v.Anonymous.Anonymous;
        inner.vt = windows::Win32::System::Variant::VT_I4;
        inner.Anonymous.lVal = type_id;
    }
    ua.CreatePropertyCondition(UIA_ControlTypePropertyId, &v)
}

/// ハンドラ内のスクロールバー要素を探す (PowerPointプレビューでは値がスライド番号そのもの)
unsafe fn find_scrollbar(
    ua: &IUIAutomation,
    host: HWND,
) -> windows::core::Result<IUIAutomationElement> {
    let root = ua.ElementFromHandle(host)?;
    let cond = control_type_condition(ua, UIA_ScrollBarControlTypeId.0)?;
    root.FindFirst(TreeScope_Subtree, &cond)
}

/// (現在スライド, 総数)。取得できないときは (0, 0)
unsafe fn slide_info_on_this_thread() -> (f64, f64) {
    SESSION.with(|s| {
        let borrowed = s.borrow();
        let Some(session) = borrowed.as_ref() else {
            return (0.0, 0.0);
        };
        (|| -> windows::core::Result<(f64, f64)> {
            let ua: IUIAutomation = CoCreateInstance(&CUIAutomation, None, CLSCTX_INPROC_SERVER)?;
            let el = find_scrollbar(&ua, session.host)?;
            let p: IUIAutomationRangeValuePattern =
                el.GetCurrentPattern(UIA_RangeValuePatternId)?.cast()?;
            Ok((p.CurrentValue()?, p.CurrentMaximum()?))
        })()
        .unwrap_or((0.0, 0.0))
    })
}

/// スライドを1枚移動する。スクロールバー内の「1画面分移動」ボタンをInvokeする
/// (RangeValueのSetValueはバーだけ動いて表示が追従しないため、実ボタンを押す)
unsafe fn slide_delta_on_this_thread(delta: i32) {
    SESSION.with(|s| {
        let borrowed = s.borrow();
        let Some(session) = borrowed.as_ref() else {
            return;
        };
        let _ = (|| -> windows::core::Result<()> {
            let ua: IUIAutomation = CoCreateInstance(&CUIAutomation, None, CLSCTX_INPROC_SERVER)?;
            let bar = find_scrollbar(&ua, session.host)?;
            // ボタンは文書順に [1行上, 1画面上, 1画面下, 1行下] (Thumbはボタンでない)
            let cond = control_type_condition(&ua, UIA_ButtonControlTypeId.0)?;
            let buttons = bar.FindAll(TreeScope_Subtree, &cond)?;
            if buttons.Length()? >= 4 {
                let idx = if delta > 0 { 2 } else { 1 };
                let btn = buttons.GetElement(idx)?;
                let ip: IUIAutomationInvokePattern =
                    btn.GetCurrentPattern(UIA_InvokePatternId)?.cast()?;
                for _ in 0..delta.abs() {
                    ip.Invoke()?;
                }
            }
            Ok(())
        })();
    });
}

fn run_main<T: Send + 'static>(
    window: &tauri::WebviewWindow,
    f: impl FnOnce() -> T + Send + 'static,
) -> Result<T, AppError> {
    let (tx, rx) = std::sync::mpsc::channel();
    window
        .run_on_main_thread(move || {
            let _ = tx.send(f());
        })
        .map_err(|e| AppError::msg(e.to_string()))?;
    rx.recv().map_err(|e| AppError::msg(e.to_string()))
}

/// ネイティブプレビューを開始する。座標は物理ピクセル (CSS座標 × devicePixelRatio)
#[tauri::command]
pub async fn preview_host_start(
    window: tauri::WebviewWindow,
    path: String,
    x: i32,
    y: i32,
    w: i32,
    h: i32,
    scale: f64,
) -> Result<(), AppError> {
    let parent = window
        .hwnd()
        .map_err(|e| AppError::msg(e.to_string()))?
        .0 as isize;
    run_main(&window, move || unsafe {
        start_on_this_thread(HWND(parent as _), &path, x, y, w, h, scale)
    })?
}

#[tauri::command]
pub async fn preview_host_resize(
    window: tauri::WebviewWindow,
    x: i32,
    y: i32,
    w: i32,
    h: i32,
    scale: f64,
) -> Result<(), AppError> {
    run_main(&window, move || unsafe {
        resize_on_this_thread(x, y, w, h, scale);
    })
}

#[tauri::command]
pub async fn preview_host_stop(window: tauri::WebviewWindow) -> Result<(), AppError> {
    run_main(&window, move || unsafe {
        stop_on_this_thread();
    })
}

/// (現在スライド, 総数) を返す。取得できないときは (0, 0)
#[tauri::command]
pub async fn preview_host_slide(window: tauri::WebviewWindow) -> Result<(f64, f64), AppError> {
    run_main(&window, move || unsafe { slide_info_on_this_thread() })
}

/// スライドを delta 枚だけ移動する
#[tauri::command]
pub async fn preview_host_slide_delta(
    window: tauri::WebviewWindow,
    delta: i32,
) -> Result<(), AppError> {
    run_main(&window, move || unsafe {
        slide_delta_on_this_thread(delta);
    })
}

/// pptx (zip) 内のスライド数を数える。旧形式ppt等、数えられない場合は 0
#[tauri::command]
pub async fn pptx_slide_count(path: String) -> Result<u32, AppError> {
    tauri::async_runtime::spawn_blocking(move || {
        let Ok(file) = std::fs::File::open(&path) else {
            return Ok(0);
        };
        let Ok(ar) = zip::ZipArchive::new(std::io::BufReader::new(file)) else {
            return Ok(0);
        };
        let re = regex::Regex::new(r"^ppt/slides/slide\d+\.xml$").unwrap();
        Ok(ar.file_names().filter(|n| re.is_match(n)).count() as u32)
    })
    .await
    .map_err(|e| AppError::msg(e.to_string()))?
}
