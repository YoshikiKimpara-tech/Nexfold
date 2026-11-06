//! Copilot CLI の起動方法の解決と疎通確認。チャット本体は copilot_acp.rs (ACPサーバーモード)

use crate::error::AppError;
use std::process::{Command, Stdio};

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

/// copilot の起動方法を解決する。
/// npm版は .cmd シム経由だと cmd.exe の引数制約を踏むので node で直接起動する。
/// custom = 設定の「Copilot CLIの場所」(空なら自動検出)
fn copilot_launcher(custom: &str) -> Option<(String, Vec<String>)> {
    let custom = custom.trim();
    if !custom.is_empty() {
        // .js (npm-loader.js など) は node 経由、それ以外は直接実行
        if custom.to_ascii_lowercase().ends_with(".js") {
            return Some(("node".into(), vec![custom.to_string()]));
        }
        return Some((custom.to_string(), vec![]));
    }
    if let Ok(appdata) = std::env::var("APPDATA") {
        let loader = std::path::Path::new(&appdata)
            .join("npm")
            .join("node_modules")
            .join("@github")
            .join("copilot")
            .join("npm-loader.js");
        if loader.exists() {
            return Some(("node".into(), vec![loader.to_string_lossy().into_owned()]));
        }
    }
    // スタンドアロン版 (インストーラ配布の copilot.exe)
    if let Ok(path) = std::env::var("PATH") {
        for dir in std::env::split_paths(&path) {
            if dir.join("copilot.exe").exists() {
                return Some(("copilot.exe".into(), vec![]));
            }
        }
    }
    None
}

pub(crate) fn base_command(custom: &str) -> Result<Command, AppError> {
    let (prog, args) = copilot_launcher(custom).ok_or_else(|| {
        AppError::msg("Copilot CLI が見つかりません。`npm install -g @github/copilot` でインストールしてください")
    })?;
    let mut cmd = Command::new(prog);
    cmd.args(args);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    Ok(cmd)
}

/// 作業ディレクトリの決定。空 / UNC (Copilotを起動できない) / 存在しないパスはホームへ逃がす
pub(crate) fn resolve_cwd(cwd: &str) -> String {
    let home = || std::env::var("USERPROFILE").unwrap_or_else(|_| "C:\\".into());
    if cwd.is_empty() || cwd.starts_with("\\\\") {
        return home();
    }
    if std::path::Path::new(cwd).is_dir() {
        cwd.to_string()
    } else {
        home()
    }
}

/// インストール確認。バージョン文字列を返す
#[tauri::command]
pub fn copilot_check(exe: String) -> Result<String, AppError> {
    let out = base_command(&exe)
        .map(|mut c| c.arg("--version").stdin(Stdio::null()).output())?
        .map_err(|e| AppError::msg(format!("Copilot CLI を起動できません: {e}")))?;
    if !out.status.success() {
        return Err(AppError::msg("Copilot CLI の起動に失敗しました"));
    }
    // 1行目だけ返す ("Run 'copilot update' ..." の案内行は省く)
    Ok(String::from_utf8_lossy(&out.stdout)
        .lines()
        .next()
        .unwrap_or("")
        .trim()
        .to_string())
}
