//! タスクのリマインダーをアプリ自前の小窓で出す (Windows 標準トーストの代わり。toast.rs はそちら)。
//!
//! 画面右下 (作業領域の内側、タスクバーは避ける) に、枠なし・透明・最前面・タスクバー非表示の
//! WebviewWindow を作り、同じフロントエンドのバンドルを `window.__NEXFOLD_REMINDER__` 付きで読み込ませる
//! (main.tsx がそれを見て ReminderPopup だけを描画する)。テーマ・フォントはアプリと同じ CSS 変数なので
//! 見た目がアプリに揃う。中身の高さはページ側が測って `reminder_popup_resize` で伝え、ここで右下に置き直す。
//! ボタン操作は `reminder_popup_action` に集約 (開く = メインを前面化して `app:open-folder` に
//! `nexfold://tasks` を流す / あとで = メインに `reminder:snooze` を投げる / 閉じる)。

use crate::error::AppError;
use tauri::{Emitter, LogicalSize, Manager, PhysicalPosition, PhysicalSize, WebviewUrl, WebviewWindowBuilder};

pub const WINDOW_LABEL: &str = "reminder";
/// 小窓の幅 (論理px)。高さはページが測って伝える
const WIDTH: f64 = 372.0;
const INITIAL_HEIGHT: f64 = 180.0;
/// 画面端からの余白 (論理px)
const MARGIN: f64 = 16.0;

/// 作業領域 (タスクバーを除いた画面) の右下に合わせて位置を決める。size は物理px
fn place_bottom_right(win: &tauri::WebviewWindow, size: PhysicalSize<u32>) {
    let Ok(Some(monitor)) = win.primary_monitor() else {
        return;
    };
    let scale = monitor.scale_factor();
    let area = monitor.work_area();
    let margin = (MARGIN * scale).round() as i32;
    let x = area.position.x + area.size.width as i32 - size.width as i32 - margin;
    let y = area.position.y + area.size.height as i32 - size.height as i32 - margin;
    let _ = win.set_position(PhysicalPosition::new(x.max(area.position.x), y.max(area.position.y)));
}

/// リマインダーの小窓を出す (既にあれば作り直す)。payload はそのままページへ渡す JSON
#[tauri::command]
pub async fn show_reminder_popup(app: tauri::AppHandle, payload: serde_json::Value) -> Result<(), AppError> {
    if let Some(old) = app.get_webview_window(WINDOW_LABEL) {
        let _ = old.close();
    }
    let script = format!("window.__NEXFOLD_REMINDER__ = {};", payload);
    let win = WebviewWindowBuilder::new(&app, WINDOW_LABEL, WebviewUrl::App("index.html".into()))
        .title("Nexfold リマインダー")
        .inner_size(WIDTH, INITIAL_HEIGHT)
        .decorations(false)
        .transparent(true)
        .shadow(false)
        .always_on_top(true)
        .skip_taskbar(true)
        .resizable(false)
        .maximizable(false)
        .minimizable(false)
        .focused(false)
        .visible(false) // 位置を決めてから見せる (左上に一瞬出るのを避ける)
        .initialization_script(&script)
        .build()
        .map_err(|e| AppError::msg(format!("リマインダーの窓を作れませんでした: {e}")))?;
    let scale = win.scale_factor().unwrap_or(1.0);
    let size = LogicalSize::new(WIDTH, INITIAL_HEIGHT).to_physical::<u32>(scale);
    place_bottom_right(&win, size);
    let _ = win.show();
    Ok(())
}

/// ページが中身の高さを測って呼ぶ。大きさを変えて右下に置き直す (論理px)
#[tauri::command]
pub fn reminder_popup_resize(app: tauri::AppHandle, height: f64) -> Result<(), AppError> {
    let Some(win) = app.get_webview_window(WINDOW_LABEL) else {
        return Ok(());
    };
    let scale = win.scale_factor().unwrap_or(1.0);
    let h = height.clamp(80.0, 640.0);
    let size = LogicalSize::new(WIDTH, h).to_physical::<u32>(scale);
    let _ = win.set_size(size);
    place_bottom_right(&win, size);
    let _ = win.show();
    Ok(())
}

/// 小窓のボタン: open = メインウィンドウを前面化してタスク画面を開かせる / snooze = メインに通知して後でもう一度 /
/// close = 閉じるだけ。どの場合も小窓は閉じる
#[tauri::command]
pub fn reminder_popup_action(app: tauri::AppHandle, action: String, minutes: Option<u32>) -> Result<(), AppError> {
    match action.as_str() {
        "open" => {
            if let Some(main) = app.get_webview_window("main") {
                let _ = main.show();
                let _ = main.unminimize();
                let _ = main.set_focus();
                let _ = main.emit("app:open-folder", vec!["nexfold://tasks".to_string()]);
            }
        }
        "snooze" => {
            if let Some(main) = app.get_webview_window("main") {
                let _ = main.emit("reminder:snooze", minutes.unwrap_or(60));
            }
        }
        _ => {}
    }
    if let Some(win) = app.get_webview_window(WINDOW_LABEL) {
        let _ = win.close();
    }
    Ok(())
}
