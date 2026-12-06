//! Windows のトースト通知 (画面右下に出る OS の通知) と、そのために必要なアプリの登録。
//!
//! トーストは WinRT の `ToastNotificationManager` に AppUserModelID (AUMID) を渡して出す。
//! インストーラ無しの exe でも、HKCU\Software\Classes\AppUserModelId\<AUMID> に DisplayName と
//! IconUri を書いておけば、その名前とアイコンで通知センターに載る (スタートメニューのショートカットは不要)。
//! 通知のクリックは `nexfold://tasks` のような独自プロトコルで本アプリを起こす (起動中なら
//! single-instance 経由で既存ウィンドウへ引数が届き、フロントがタスク画面を開く)。
//! AUMID / プロトコルの登録はどちらも HKCU のみ (管理者権限不要、ユーザー単位)。

use crate::error::AppError;
use serde::Deserialize;
use std::path::{Path, PathBuf};
use tauri::Manager;
use windows::Data::Xml::Dom::XmlDocument;
use windows::UI::Notifications::{ToastNotification, ToastNotificationManager};
use windows_core::HSTRING;
use winreg::enums::HKEY_CURRENT_USER;
use winreg::RegKey;

/// 通知センターに登録するアプリの識別子 (tauri.conf.json の identifier と同じ)
pub const APP_USER_MODEL_ID: &str = "com.nexfold.app";
/// 通知クリックで本アプリを起こす URL スキーム (`nexfold://tasks`)
pub const PROTOCOL: &str = "nexfold";
const DISPLAY_NAME: &str = "Nexfold";
const ICON_PNG: &[u8] = include_bytes!("../../icons/128x128.png");

/// 起動引数が本アプリのプロトコル URL (`nexfold://...`) か
pub fn is_protocol_arg(arg: &str) -> bool {
    arg.to_ascii_lowercase().starts_with(&format!("{PROTOCOL}://"))
}

/// 通知に使うアイコン PNG を設定フォルダへ書き出し、そのパスを返す (IconUri / appLogoOverride 用。
/// exe 内のリソースは URI で参照できないのでファイルにする)
fn icon_path(app: &tauri::AppHandle) -> Option<PathBuf> {
    let dir = app.path().app_config_dir().ok()?;
    let _ = std::fs::create_dir_all(&dir);
    let p = dir.join("nexfold-icon.png");
    let stale = std::fs::metadata(&p)
        .map(|m| m.len() != ICON_PNG.len() as u64)
        .unwrap_or(true);
    if stale {
        std::fs::write(&p, ICON_PNG).ok()?;
    }
    Some(p)
}

fn file_uri(p: &Path) -> String {
    format!("file:///{}", p.display().to_string().replace('\\', "/"))
}

/// AUMID の登録: 通知センターに出る表示名とアイコン
fn register_aumid(icon: Option<&Path>) -> std::io::Result<()> {
    let hkcu = RegKey::predef(HKEY_CURRENT_USER);
    let (key, _) =
        hkcu.create_subkey(format!("Software\\Classes\\AppUserModelId\\{APP_USER_MODEL_ID}"))?;
    key.set_value("DisplayName", &DISPLAY_NAME)?;
    if let Some(icon) = icon {
        key.set_value("IconUri", &icon.display().to_string())?;
    }
    Ok(())
}

/// `nexfold:` プロトコルの登録 (通知クリックの受け口)。
/// 開発ビルド (target\debug / target\release 配下) から起動したときは、インストール版の登録が生きていれば
/// 上書きしない (インストール版の通知クリックが、存在しない/古いデバッグ exe を指さないように)
fn register_protocol() -> std::io::Result<()> {
    let exe = std::env::current_exe()?;
    let exe_s = exe.display().to_string();
    let hkcu = RegKey::predef(HKEY_CURRENT_USER);
    let cmd_path = format!("Software\\Classes\\{PROTOCOL}\\shell\\open\\command");
    let is_dev = exe_s.contains("\\target\\debug\\") || exe_s.contains("\\target\\release\\");
    if is_dev {
        if let Ok(key) = hkcu.open_subkey(&cmd_path) {
            if let Ok(cur) = key.get_value::<String, _>("") {
                // 登録済みのコマンド `"C:\...\Nexfold.exe" "%1"` から exe を取り出す
                let path = cur.trim_start_matches('"').split('"').next().unwrap_or("");
                if !path.is_empty() && path != exe_s && Path::new(path).exists() {
                    return Ok(());
                }
            }
        }
    }
    let (root, _) = hkcu.create_subkey(format!("Software\\Classes\\{PROTOCOL}"))?;
    root.set_value("", &format!("URL:{DISPLAY_NAME}"))?;
    root.set_value("URL Protocol", &"")?;
    let (icon, _) = hkcu.create_subkey(format!("Software\\Classes\\{PROTOCOL}\\DefaultIcon"))?;
    icon.set_value("", &format!("\"{exe_s}\",0"))?;
    let (cmd, _) = hkcu.create_subkey(&cmd_path)?;
    cmd.set_value("", &format!("\"{exe_s}\" \"%1\""))?;
    Ok(())
}

/// 起動時に呼ぶ: アイコンの書き出し + AUMID + プロトコルの登録。失敗しても起動は続ける (通知が出ないだけ)
pub fn register_app_identity(app: &tauri::AppHandle) {
    let icon = icon_path(app);
    if let Err(e) = register_aumid(icon.as_deref()) {
        eprintln!("[toast] AUMID の登録に失敗: {e}");
    }
    if let Err(e) = register_protocol() {
        eprintln!("[toast] プロトコルの登録に失敗: {e}");
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ToastRequest {
    pub title: String,
    /// 本文 (ToastGeneric はタイトル含め3行まで。3行目以降は捨てる)
    pub lines: Vec<String>,
    /// クリック / 「開く」ボタンで起動する URL (`nexfold://tasks`)。無ければクリックで閉じるだけ
    pub launch: Option<String>,
    /// 「開く」ボタンのラベル (launch があるときだけ)
    pub open_label: Option<String>,
    /// 「閉じる」ボタンのラベル (sticky のときだけ)
    pub dismiss_label: Option<String>,
    /// true = リマインダー扱い: 展開表示され、閉じるまで画面に残る (Windows の仕様で操作ボタンが必須)
    pub sticky: bool,
}

fn xml_escape(s: &str) -> String {
    s.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
        .replace('\'', "&apos;")
}

fn build_xml(app: &tauri::AppHandle, req: &ToastRequest) -> String {
    let mut xml = String::from("<toast");
    if req.sticky {
        xml.push_str(r#" scenario="reminder""#);
    }
    if let Some(l) = &req.launch {
        xml.push_str(&format!(
            r#" activationType="protocol" launch="{}""#,
            xml_escape(l)
        ));
    }
    xml.push_str(r#"><visual><binding template="ToastGeneric">"#);
    if let Some(icon) = icon_path(app) {
        xml.push_str(&format!(
            r#"<image placement="appLogoOverride" src="{}"/>"#,
            xml_escape(&file_uri(&icon))
        ));
    }
    xml.push_str(&format!("<text>{}</text>", xml_escape(&req.title)));
    for l in req.lines.iter().filter(|l| !l.trim().is_empty()).take(2) {
        xml.push_str(&format!("<text>{}</text>", xml_escape(l)));
    }
    xml.push_str("</binding></visual>");
    if req.sticky {
        xml.push_str("<actions>");
        if let (Some(l), Some(label)) = (&req.launch, &req.open_label) {
            xml.push_str(&format!(
                r#"<action content="{}" activationType="protocol" arguments="{}"/>"#,
                xml_escape(label),
                xml_escape(l)
            ));
        }
        xml.push_str(&format!(
            r#"<action content="{}" activationType="system" arguments="dismiss"/>"#,
            xml_escape(req.dismiss_label.as_deref().unwrap_or("OK"))
        ));
        xml.push_str("</actions>");
    }
    xml.push_str("</toast>");
    xml
}

fn werr(e: windows_core::Error) -> AppError {
    AppError::msg(format!("通知を表示できませんでした: {e}"))
}

/// トースト通知を出す (タスクのリマインダー用)
#[tauri::command]
pub async fn show_toast(app: tauri::AppHandle, req: ToastRequest) -> Result<(), AppError> {
    tauri::async_runtime::spawn_blocking(move || {
        let xml = build_xml(&app, &req);
        let doc = XmlDocument::new().map_err(werr)?;
        doc.LoadXml(&HSTRING::from(xml)).map_err(werr)?;
        let toast = ToastNotification::CreateToastNotification(&doc).map_err(werr)?;
        let notifier =
            ToastNotificationManager::CreateToastNotifierWithId(&HSTRING::from(APP_USER_MODEL_ID))
                .map_err(werr)?;
        notifier.Show(&toast).map_err(werr)?;
        Ok(())
    })
    .await
    .map_err(|e| AppError::msg(e.to_string()))?
}
