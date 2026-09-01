//! OSへのドラッグアウト (アプリ → Explorer / Teams / ブラウザ等)。
//!
//! 以前は tauri-plugin-drag (CF_HDROPのみ) を使っていたが、Edge等のブラウザが
//! 受け付けないケースがあったため、シェルの IDataObject (CF_HDROP に加えて
//! Shell IDList Array 等、エクスプローラーのドラッグと同じフォーマット一式) を
//! DoDragDrop で渡す自前実装に置き換えた。

use crate::error::AppError;
use windows::core::implement;
use windows::Win32::Foundation::{
    COLORREF, DRAGDROP_S_CANCEL, DRAGDROP_S_DROP, DRAGDROP_S_USEDEFAULTCURSORS, POINT, SIZE, S_OK,
};
use windows::Win32::Graphics::Gdi::{
    CreateCompatibleDC, CreateDIBSection, DeleteDC, DeleteObject, SelectObject, BITMAPINFO,
    BITMAPINFOHEADER, BI_RGB, DIB_RGB_COLORS, HBITMAP,
};
use windows::Win32::Storage::FileSystem::FILE_FLAGS_AND_ATTRIBUTES;
use windows::Win32::System::Com::{CoCreateInstance, IBindCtx, IDataObject, CLSCTX_INPROC_SERVER};
use windows::Win32::System::Ole::{
    DoDragDrop, IDropSource, IDropSource_Impl, OleInitialize, DROPEFFECT, DROPEFFECT_COPY,
    DROPEFFECT_LINK,
};
use windows::Win32::System::SystemServices::{MODIFIERKEYS_FLAGS, MK_LBUTTON};
use windows::Win32::UI::Shell::Common::ITEMIDLIST;
use windows::Win32::UI::Shell::{
    IDragSourceHelper, ILFree, SHCreateShellItemArrayFromIDLists, SHGetFileInfoW,
    SHParseDisplayName, BHID_DataObject, CLSID_DragDropHelper, SHDRAGIMAGE, SHFILEINFOW,
    SHGFI_ICON, SHGFI_LARGEICON,
};
use windows::Win32::UI::Input::KeyboardAndMouse::{GetAsyncKeyState, VK_LBUTTON};
use windows::Win32::UI::WindowsAndMessaging::{DestroyIcon, DrawIconEx, DI_NORMAL};
use windows::core::BOOL;

fn to_wide(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(std::iter::once(0)).collect()
}

/// デバッグ用ステージログ (%TEMP%\ce-drag.log)。問題解析時のみ参照する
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

#[implement(IDropSource)]
struct DropSource;

impl IDropSource_Impl for DropSource_Impl {
    fn QueryContinueDrag(
        &self,
        fescapepressed: BOOL,
        grfkeystate: MODIFIERKEYS_FLAGS,
    ) -> windows::core::HRESULT {
        if fescapepressed.as_bool() {
            return DRAGDROP_S_CANCEL;
        }
        if (grfkeystate.0 & MK_LBUTTON.0) == 0 {
            return DRAGDROP_S_DROP;
        }
        S_OK
    }

    fn GiveFeedback(&self, _dweffect: DROPEFFECT) -> windows::core::HRESULT {
        DRAGDROP_S_USEDEFAULTCURSORS
    }
}

/// パス群からシェル標準の IDataObject を作る (エクスプローラーのドラッグと同等)
unsafe fn shell_data_object(paths: &[String]) -> Result<IDataObject, AppError> {
    let mut pidls: Vec<*const ITEMIDLIST> = Vec::with_capacity(paths.len());
    for p in paths {
        let wide = to_wide(p);
        let mut pidl: *mut ITEMIDLIST = std::ptr::null_mut();
        if let Err(e) = SHParseDisplayName(
            windows::core::PCWSTR::from_raw(wide.as_ptr()),
            None,
            &mut pidl,
            0,
            None,
        ) {
            for q in &pidls {
                ILFree(Some(*q));
            }
            return Err(AppError::msg(format!("パスを解決できません: {} ({})", p, e)));
        }
        pidls.push(pidl);
    }
    let result = SHCreateShellItemArrayFromIDLists(&pidls).and_then(|sia| {
        sia.BindToHandler::<Option<&IBindCtx>, IDataObject>(None, &BHID_DataObject)
    });
    for q in &pidls {
        ILFree(Some(*q));
    }
    result.map_err(|e| AppError::msg(format!("データオブジェクトの作成に失敗: {}", e)))
}

/// 先頭パスのシェルアイコンを 32bpp DIB に描いてドラッグイメージにする (失敗しても無視)
unsafe fn attach_drag_image(data: &IDataObject, first_path: &str) {
    const SIZE_PX: i32 = 48;
    let wide = to_wide(first_path);
    let mut sfi = SHFILEINFOW::default();
    let ok = SHGetFileInfoW(
        windows::core::PCWSTR::from_raw(wide.as_ptr()),
        FILE_FLAGS_AND_ATTRIBUTES(0),
        Some(&mut sfi),
        std::mem::size_of::<SHFILEINFOW>() as u32,
        SHGFI_ICON | SHGFI_LARGEICON,
    );
    if ok == 0 || sfi.hIcon.is_invalid() {
        return;
    }

    let bmi = BITMAPINFO {
        bmiHeader: BITMAPINFOHEADER {
            biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
            biWidth: SIZE_PX,
            biHeight: -SIZE_PX,
            biPlanes: 1,
            biBitCount: 32,
            biCompression: BI_RGB.0,
            ..Default::default()
        },
        ..Default::default()
    };
    let hdc = CreateCompatibleDC(None);
    let mut bits: *mut core::ffi::c_void = std::ptr::null_mut();
    let hbm: HBITMAP = match CreateDIBSection(Some(hdc), &bmi, DIB_RGB_COLORS, &mut bits, None, 0) {
        Ok(b) => b,
        Err(_) => {
            let _ = DeleteDC(hdc);
            let _ = DestroyIcon(sfi.hIcon);
            return;
        }
    };
    let old = SelectObject(hdc, hbm.into());
    let drew = DrawIconEx(hdc, 0, 0, sfi.hIcon, SIZE_PX, SIZE_PX, 0, None, DI_NORMAL).is_ok();
    SelectObject(hdc, old);
    let _ = DeleteDC(hdc);
    let _ = DestroyIcon(sfi.hIcon);
    if !drew {
        let _ = DeleteObject(hbm.into());
        return;
    }

    let mut img = SHDRAGIMAGE {
        sizeDragImage: SIZE {
            cx: SIZE_PX,
            cy: SIZE_PX,
        },
        ptOffset: POINT {
            x: SIZE_PX / 2,
            y: SIZE_PX / 2,
        },
        hbmpDragImage: hbm,
        crColorKey: COLORREF(0xFFFFFFFF),
    };
    let helper: Result<IDragSourceHelper, _> =
        CoCreateInstance(&CLSID_DragDropHelper, None, CLSCTX_INPROC_SERVER);
    match helper {
        // 成功時は hbmpDragImage の所有権がヘルパーに移る
        Ok(h) if h.InitializeFromBitmap(&mut img, data).is_ok() => {}
        _ => {
            let _ = DeleteObject(hbm.into());
        }
    }
}

/// OSドラッグを開始する。マウス左ボタンが押されたままの状態で呼ぶこと。
/// ドロップ完了/キャンセルまでブロックする。
/// 実績のある旧 drag-rs プラグインと同じく async コマンド + run_on_main_thread で
/// メインスレッド上で DoDragDrop を回す (ワーカースレッドだと実マウスでも
/// キャプチャを取れず入力が届かないままハングする)。
#[tauri::command]
pub async fn start_os_drag(
    window: tauri::WebviewWindow,
    paths: Vec<String>,
) -> Result<(), AppError> {
    if paths.is_empty() {
        return Ok(());
    }
    let (tx, rx) = std::sync::mpsc::channel();
    window
        .run_on_main_thread(move || unsafe {
            let _ = tx.send(drag_on_this_thread(&paths));
        })
        .map_err(|e| AppError::msg(e.to_string()))?;
    // コマンドはasyncなのでワーカースレッド側で完了を待つ (メインはドラッグ中もポンプされる)
    tauri::async_runtime::spawn_blocking(move || {
        rx.recv().map_err(|e| AppError::msg(e.to_string()))?
    })
    .await
    .map_err(|e| AppError::msg(e.to_string()))?
}

unsafe fn drag_on_this_thread(paths: &[String]) -> Result<(), AppError> {
    {
        dbg_log("start_os_drag: enter");
        // 左ボタンが既に離されていたら何もしない。押下なしで DoDragDrop に入ると
        // マウスキャプチャが効かず、入力を受け取れないまま固まることがある
        if (GetAsyncKeyState(VK_LBUTTON.0 as i32) as u16 & 0x8000) == 0 {
            dbg_log("start_os_drag: button not down, skip");
            return Ok(());
        }
        // tao が初期化済みなら S_FALSE が返るだけ
        let _ = OleInitialize(None);
        dbg_log("start_os_drag: ole init done");
        let data = shell_data_object(&paths)?;
        dbg_log("start_os_drag: data object ok");
        attach_drag_image(&data, &paths[0]);
        dbg_log("start_os_drag: drag image done");
        let source: IDropSource = DropSource.into();
        let mut effect = DROPEFFECT(0);
        // MOVEを許可すると「ターゲットがコピー後にソース削除を期待する」ケースで
        // 削除されず不整合になりうるため、コピー/リンクのみ許可する
        let hr = DoDragDrop(
            &data,
            &source,
            DROPEFFECT_COPY | DROPEFFECT_LINK,
            &mut effect,
        );
        dbg_log(&format!("start_os_drag: DoDragDrop returned {:?} effect={:?}", hr, effect));
        Ok(())
    }
}
