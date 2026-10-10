// Windowsのプレビューハンドラ (エクスプローラーのプレビューウィンドウと同じ仕組み) を
// アプリ内に埋め込んでホストする。PowerPoint等、Officeが登録するハンドラをそのまま使う
use crate::error::AppError;
use std::cell::RefCell;
use windows::core::{Interface, PCWSTR, PWSTR};
use windows::Win32::Foundation::{HWND, RECT};
use windows::Win32::System::Com::{
    CLSIDFromString, CoCreateInstance, CoInitializeEx, CLSCTX_INPROC_SERVER, CLSCTX_LOCAL_SERVER,
    COINIT_APARTMENTTHREADED, COINIT_MULTITHREADED, STGM_READ, STGM_SHARE_DENY_NONE,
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
use std::sync::atomic::{AtomicBool, AtomicIsize, Ordering};
use std::sync::OnceLock;
use tauri::{Emitter, Manager};
use windows::Win32::Foundation::{LPARAM, LRESULT, WPARAM};
use windows::Win32::System::Threading::GetCurrentThreadId;
use windows::Win32::UI::WindowsAndMessaging::{
    CallNextHookEx, CreateWindowExW, DestroyWindow, DispatchMessageW, FindWindowExW,
    GetForegroundWindow, GetMessageW, GetWindowLongPtrW, GetWindowThreadProcessId, PeekMessageW,
    PostThreadMessageW, SetWindowLongPtrW, SetWindowPos, SetWindowsHookExW, TranslateMessage,
    GWL_STYLE, HHOOK, HWND_TOP, KBDLLHOOKSTRUCT, MSG, PM_NOREMOVE, SWP_NOACTIVATE, SWP_NOMOVE,
    SWP_NOSIZE, SWP_NOZORDER, WH_KEYBOARD_LL, WINDOW_EX_STYLE, WM_APP, WM_KEYDOWN, WS_CHILD,
    WS_CLIPCHILDREN, WS_CLIPSIBLINGS, WS_VISIBLE,
};

fn to_wide(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(std::iter::once(0)).collect()
}

struct Session {
    handler: IPreviewHandler,
    host: HWND,
    /// start毎に増える世代。古いstop (React StrictModeの二重実行等) を無視するために使う
    gen: u32,
}

static SESSION_GEN: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(0);
static HOOK_GEN: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(0);
// UIA (スライド番号取得/移動) 用のホストHWND。メインスレッドをブロックしないよう
// UIA呼び出しはワーカースレッドで行う (ハンドラ側プロセスが重いとCOM呼び出しが数百ms固まるため)
static UIA_HOST: AtomicIsize = AtomicIsize::new(0);
static UIA_INFO_BUSY: AtomicBool = AtomicBool::new(false);
static UIA_DELTA_BUSY: AtomicBool = AtomicBool::new(false);

thread_local! {
    // プレビューハンドラは専用STAスレッドでのみ扱う (run_previewのタスクとして実行)
    static SESSION: RefCell<Option<Session>> = const { RefCell::new(None) };
}

// ---- プレビューホスト専用STAスレッド ----
// DoPreview / Unload は大きいファイルで数秒ブロックするため、UIスレッドでは実行しない。
// ホスト子ウィンドウとハンドラCOMはこのスレッドが所有する (ウィンドウの作成/破棄も同スレッド)
type PreviewTask = Box<dyn FnOnce() + Send>;
static PREVIEW_TX: OnceLock<std::sync::Mutex<std::sync::mpsc::Sender<PreviewTask>>> =
    OnceLock::new();
static PREVIEW_TID: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(0);

fn run_preview<T: Send + 'static>(f: impl FnOnce() -> T + Send + 'static) -> Result<T, AppError> {
    let tx = PREVIEW_TX
        .get_or_init(|| {
            let (tx, rx) = std::sync::mpsc::channel::<PreviewTask>();
            let (ready_tx, ready_rx) = std::sync::mpsc::channel::<()>();
            std::thread::spawn(move || unsafe {
                let _ = CoInitializeEx(None, COINIT_APARTMENTTHREADED);
                let mut msg = MSG::default();
                // メッセージキューを作成してからスレッドIDを公開 (PostThreadMessageの取りこぼし防止)
                let _ = PeekMessageW(&mut msg, None, WM_APP, WM_APP, PM_NOREMOVE);
                PREVIEW_TID.store(GetCurrentThreadId(), Ordering::Release);
                let _ = ready_tx.send(());
                loop {
                    // 溜まったタスクを処理してからメッセージポンプへ (COMマーシャリングに必須)
                    while let Ok(task) = rx.try_recv() {
                        task();
                    }
                    if !GetMessageW(&mut msg, None, 0, 0).as_bool() {
                        break;
                    }
                    let _ = TranslateMessage(&msg);
                    DispatchMessageW(&msg);
                }
            });
            let _ = ready_rx.recv();
            std::sync::Mutex::new(tx)
        })
        .lock()
        .map_err(|_| AppError::msg("preview thread poisoned"))?
        .clone();
    let (rtx, rrx) = std::sync::mpsc::channel();
    tx.send(Box::new(move || {
        let _ = rtx.send(f());
    }))
    .map_err(|e| AppError::msg(e.to_string()))?;
    // GetMessage待ちのスレッドを起こす
    let tid = PREVIEW_TID.load(Ordering::Acquire);
    if tid != 0 {
        unsafe {
            let _ = PostThreadMessageW(tid, WM_APP, WPARAM(0), LPARAM(0));
        }
    }
    rrx.recv().map_err(|e| AppError::msg(e.to_string()))
}

/// {8895b1c6-b41f-4c1c-a562-0d564250836f} = プレビューハンドラのShell拡張カテゴリ
const PREVIEW_HANDLER_CATEGORY: &str = "{8895b1c6-b41f-4c1c-a562-0d564250836f}";

/// gen=None は無条件停止 (新しいstartの前処理)。Some(g) は世代が一致するときだけ停止
unsafe fn stop_on_this_thread(gen: Option<u32>) {
    SESSION.with(|s| {
        let matches = match (&*s.borrow(), gen) {
            (Some(session), Some(g)) => session.gen == g,
            (Some(_), None) => true,
            (None, _) => false,
        };
        if matches {
            if let Some(session) = s.borrow_mut().take() {
                UIA_HOST.store(0, Ordering::Relaxed);
                let _ = session.handler.Unload();
                let _ = DestroyWindow(session.host);
            }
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
) -> Result<u32, AppError> {
    let _ = CoInitializeEx(None, COINIT_APARTMENTTHREADED);
    stop_on_this_thread(None);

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
            let gen = SESSION_GEN.fetch_add(1, Ordering::Relaxed) + 1;
            UIA_HOST.store(host.0 as isize, Ordering::Relaxed);
            SESSION.with(|s| *s.borrow_mut() = Some(Session { handler, host, gen }));
            Ok(gen)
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

/// (現在スライド, 総数)。取得できないときは (0, 0)。
/// ワーカースレッドで実行する (UIスレッドで呼ぶとハンドラ側が重いときアプリ全体が固まる)
unsafe fn slide_info_bg() -> (f64, f64) {
    let hwnd = UIA_HOST.load(Ordering::Relaxed);
    if hwnd == 0 {
        return (0.0, 0.0);
    }
    // 前回の呼び出しがまだ返っていなければスキップ (ハング時のスレッド積み上がり防止)
    if UIA_INFO_BUSY.swap(true, Ordering::Acquire) {
        return (0.0, 0.0);
    }
    let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
    let r = (|| -> windows::core::Result<(f64, f64)> {
        let ua: IUIAutomation = CoCreateInstance(&CUIAutomation, None, CLSCTX_INPROC_SERVER)?;
        let el = find_scrollbar(&ua, HWND(hwnd as _))?;
        let p: IUIAutomationRangeValuePattern =
            el.GetCurrentPattern(UIA_RangeValuePatternId)?.cast()?;
        Ok((p.CurrentValue()?, p.CurrentMaximum()?))
    })()
    .unwrap_or((0.0, 0.0));
    UIA_INFO_BUSY.store(false, Ordering::Release);
    r
}

/// スライドを1枚移動する。スクロールバー内の「1画面分移動」ボタンをInvokeする
/// (RangeValueのSetValueはバーだけ動いて表示が追従しないため、実ボタンを押す)
unsafe fn slide_delta_bg(delta: i32) {
    let hwnd = UIA_HOST.load(Ordering::Relaxed);
    if hwnd == 0 {
        return;
    }
    if UIA_DELTA_BUSY.swap(true, Ordering::Acquire) {
        return;
    }
    let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
    let _ = (|| -> windows::core::Result<()> {
        let ua: IUIAutomation = CoCreateInstance(&CUIAutomation, None, CLSCTX_INPROC_SERVER)?;
        let bar = find_scrollbar(&ua, HWND(hwnd as _))?;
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
    UIA_DELTA_BUSY.store(false, Ordering::Release);
}

// ---- プレビュー中のキーボードフック ----
// PDF/パワポ等の埋め込みプレビューをクリックするとフォーカスがWebViewの外へ移り、
// Space/Escが届かなくなる。プレビュー表示中だけ低レベルフックでキーを拾い、
// フロントへイベントで通知する (Space/Escは常に、ナビキーはパワポ表示中のみ奪う)

static HOOK_APP: OnceLock<tauri::AppHandle> = OnceLock::new();
static HOOK_MAIN_HWND: AtomicIsize = AtomicIsize::new(0);
static HOOK_CAPTURE_NAV: AtomicBool = AtomicBool::new(false);
/// プレビュー表示中のみtrue。フック自体は常駐させ、フラグで有効/無効を切り替える
/// (インストール/アンインストールの非同期競合を避けるため)
static HOOK_ACTIVE: AtomicBool = AtomicBool::new(false);

thread_local! {
    static KB_HOOK: RefCell<Option<HHOOK>> = const { RefCell::new(None) };
}

static DBG_SEEN: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(0);
static DBG_FG: AtomicIsize = AtomicIsize::new(0);
static DBG_LAST_VK: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(0);
static DBG_LAST_MATCH: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(0);

/// フックの動作診断用 (installed, 観測数, 直近前面hwnd, 登録hwnd, 直近vk, 直近判定)
#[tauri::command]
pub async fn preview_keys_debug(
    window: tauri::WebviewWindow,
) -> Result<(bool, u32, i64, i64, u32, u32), AppError> {
    run_main(&window, || {
        let installed = KB_HOOK.with(|h| h.borrow().is_some());
        (
            installed,
            DBG_SEEN.load(Ordering::Relaxed),
            DBG_FG.load(Ordering::Relaxed) as i64,
            HOOK_MAIN_HWND.load(Ordering::Relaxed) as i64,
            DBG_LAST_VK.load(Ordering::Relaxed),
            DBG_LAST_MATCH.load(Ordering::Relaxed),
        )
    })
}

unsafe extern "system" fn kb_hook_proc(code: i32, wparam: WPARAM, lparam: LPARAM) -> LRESULT {
    // 矢印等の拡張キーは WM_SYSKEYDOWN で届くことがあるため両方対象にする
    let msg = wparam.0 as u32;
    if code >= 0 && (msg == WM_KEYDOWN || msg == 0x0104) {
        DBG_SEEN.fetch_add(1, Ordering::Relaxed);
        let kb = &*(lparam.0 as *const KBDLLHOOKSTRUCT);
        let vk = kb.vkCode;
        DBG_LAST_VK.store(vk, Ordering::Relaxed);
        let is_close = vk == 0x20 || vk == 0x1B; // Space / Esc
        let is_nav = matches!(vk, 0x21 | 0x22 | 0x26 | 0x28 | 0x09); // PgUp/PgDn/↑/↓/Tab(テキスト表示切替)
        if (is_close || is_nav) && HOOK_ACTIVE.load(Ordering::Relaxed) {
            // 前面ウィンドウが自プロセスのものかで判定 (hwnd比較より頑健)
            let fg = GetForegroundWindow();
            let mut fg_pid = 0u32;
            let _ = GetWindowThreadProcessId(fg, Some(&mut fg_pid));
            DBG_FG.store(fg.0 as isize, Ordering::Relaxed);
            let fg_match = fg_pid == std::process::id();
            let nav_on = HOOK_CAPTURE_NAV.load(Ordering::Relaxed);
            DBG_LAST_MATCH.store(
                (fg_match as u32) | ((nav_on as u32) << 1),
                Ordering::Relaxed,
            );
            if fg_match && (is_close || nav_on) {
                if let Some(app) = HOOK_APP.get() {
                    let _ = app.emit("preview:key", vk);
                }
                return LRESULT(1); // 既定動作 (ビューアのスクロール等) を止める
            }
        }
    }
    CallNextHookEx(None, code, wparam, lparam)
}

unsafe fn hook_start_on_this_thread() {
    KB_HOOK.with(|h| {
        if h.borrow().is_none() {
            if let Ok(hook) = SetWindowsHookExW(WH_KEYBOARD_LL, Some(kb_hook_proc), None, 0) {
                *h.borrow_mut() = Some(hook);
            }
        }
    });
}

/// プレビュー用キーフックを開始する (capture_nav=true でナビキーも奪う)。世代番号を返す
#[tauri::command]
pub async fn preview_keys_start(
    window: tauri::WebviewWindow,
    capture_nav: bool,
) -> Result<u32, AppError> {
    let _ = HOOK_APP.set(window.app_handle().clone());
    let hwnd = window
        .hwnd()
        .map_err(|e| AppError::msg(e.to_string()))?
        .0 as isize;
    HOOK_MAIN_HWND.store(hwnd, Ordering::Relaxed);
    HOOK_CAPTURE_NAV.store(capture_nav, Ordering::Relaxed);
    let gen = HOOK_GEN.fetch_add(1, Ordering::Relaxed) + 1;
    HOOK_ACTIVE.store(true, Ordering::Relaxed);
    // フックは一度張ったら常駐 (張り外しの非同期競合を避ける)。反応はHOOK_ACTIVEで制御
    run_main(&window, || unsafe {
        hook_start_on_this_thread();
    })?;
    Ok(gen)
}

/// 世代が一致するときだけ無効化する (古いstopが新しいプレビューのフックを止めないように)
#[tauri::command]
pub async fn preview_keys_stop(_window: tauri::WebviewWindow, gen: u32) -> Result<(), AppError> {
    if HOOK_GEN.load(Ordering::Relaxed) != gen {
        return Ok(());
    }
    HOOK_ACTIVE.store(false, Ordering::Relaxed);
    HOOK_CAPTURE_NAV.store(false, Ordering::Relaxed);
    Ok(())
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
) -> Result<u32, AppError> {
    let parent = window
        .hwnd()
        .map_err(|e| AppError::msg(e.to_string()))?
        .0 as isize;
    // 専用STAスレッドで実行 (大きいファイルのDoPreviewでUIを固めない)
    tauri::async_runtime::spawn_blocking(move || {
        run_preview(move || unsafe {
            start_on_this_thread(HWND(parent as _), &path, x, y, w, h, scale)
        })?
    })
    .await
    .map_err(|e| AppError::msg(e.to_string()))?
}

#[tauri::command]
pub async fn preview_host_resize(
    x: i32,
    y: i32,
    w: i32,
    h: i32,
    scale: f64,
) -> Result<(), AppError> {
    tauri::async_runtime::spawn_blocking(move || {
        run_preview(move || unsafe {
            resize_on_this_thread(x, y, w, h, scale);
        })
    })
    .await
    .map_err(|e| AppError::msg(e.to_string()))?
}

#[tauri::command]
pub async fn preview_host_stop(gen: u32) -> Result<(), AppError> {
    tauri::async_runtime::spawn_blocking(move || {
        run_preview(move || unsafe {
            stop_on_this_thread(Some(gen));
        })
    })
    .await
    .map_err(|e| AppError::msg(e.to_string()))?
}

/// (現在スライド, 総数) を返す。取得できないときは (0, 0)
#[tauri::command]
pub async fn preview_host_slide() -> Result<(f64, f64), AppError> {
    tauri::async_runtime::spawn_blocking(|| unsafe { slide_info_bg() })
        .await
        .map_err(|e| AppError::msg(e.to_string()))
}

/// スライドを delta 枚だけ移動する
#[tauri::command]
pub async fn preview_host_slide_delta(delta: i32) -> Result<(), AppError> {
    tauri::async_runtime::spawn_blocking(move || unsafe { slide_delta_bg(delta) })
        .await
        .map_err(|e| AppError::msg(e.to_string()))
}

/// 指定スライドのテキストを抽出する (pptx/ppsx。ハンドラは選択非対応のためコピー用)
#[tauri::command]
pub async fn pptx_slide_text(path: String, slide: u32) -> Result<String, AppError> {
    tauri::async_runtime::spawn_blocking(move || {
        use std::io::Read;
        let file = std::fs::File::open(&path)?;
        let mut ar = zip::ZipArchive::new(std::io::BufReader::new(file))
            .map_err(|e| AppError::msg(e.to_string()))?;
        let mut xml = String::new();
        ar.by_name(&format!("ppt/slides/slide{slide}.xml"))
            .map_err(|_| AppError::msg("スライドが見つかりません"))?
            .read_to_string(&mut xml)?;
        // 段落 (</a:p>) を改行に、テキストラン (<a:t>...</a:t>) を拾う
        let run_re = regex::Regex::new(r"(?s)<a:t>(.*?)</a:t>").unwrap();
        let unescape = |s: &str| {
            s.replace("&lt;", "<")
                .replace("&gt;", ">")
                .replace("&quot;", "\"")
                .replace("&apos;", "'")
                .replace("&amp;", "&")
        };
        let mut lines: Vec<String> = Vec::new();
        for para in xml.split("</a:p>") {
            let text: String = run_re
                .captures_iter(para)
                .map(|c| unescape(&c[1]))
                .collect();
            if !text.trim().is_empty() {
                lines.push(text);
            }
        }
        Ok(lines.join("\n"))
    })
    .await
    .map_err(|e| AppError::msg(e.to_string()))?
}

/// 全スライドのテキストを抽出する (選択コピー用のテキスト表示モード)
#[tauri::command]
pub async fn pptx_all_text(path: String) -> Result<String, AppError> {
    tauri::async_runtime::spawn_blocking(move || {
        use std::io::Read;
        let file = std::fs::File::open(&path)?;
        let mut ar = zip::ZipArchive::new(std::io::BufReader::new(file))
            .map_err(|e| AppError::msg(e.to_string()))?;
        let re = regex::Regex::new(r"^ppt/slides/slide(\d+)\.xml$").unwrap();
        let run_re = regex::Regex::new(r"(?s)<a:t>(.*?)</a:t>").unwrap();
        let mut slides: Vec<(u32, String)> = Vec::new();
        let names: Vec<String> = ar.file_names().map(str::to_string).collect();
        for name in names {
            let Some(cap) = re.captures(&name) else { continue };
            let num: u32 = cap[1].parse().unwrap_or(0);
            let mut xml = String::new();
            if ar.by_name(&name).map(|mut f| f.read_to_string(&mut xml)).is_err() {
                continue;
            }
            let unescape = |s: &str| {
                s.replace("&lt;", "<")
                    .replace("&gt;", ">")
                    .replace("&quot;", "\"")
                    .replace("&apos;", "'")
                    .replace("&amp;", "&")
            };
            let mut lines: Vec<String> = Vec::new();
            for para in xml.split("</a:p>") {
                let text: String = run_re.captures_iter(para).map(|c| unescape(&c[1])).collect();
                if !text.trim().is_empty() {
                    lines.push(text);
                }
            }
            slides.push((num, lines.join("\n")));
        }
        slides.sort_by_key(|(n, _)| *n);
        let out = slides
            .into_iter()
            .map(|(n, t)| format!("――― スライド {n} ―――\n{t}"))
            .collect::<Vec<_>>()
            .join("\n\n");
        Ok(out)
    })
    .await
    .map_err(|e| AppError::msg(e.to_string()))?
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
