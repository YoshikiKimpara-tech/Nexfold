use crate::error::AppError;
use serde::Serialize;
use tauri::{AppHandle, Manager};

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct UserThemes {
    pub themes: Vec<serde_json::Value>,
    pub custom_css: Option<String>,
    pub themes_dir: String,
    /// Copilot のテーマスキル (`themes.ps1 save -Apply`) が `.apply` に書いた「切り替えてほしいテーマ名」。
    /// 読んだら消す (1回だけ適用する)
    pub apply: Option<String>,
}

/// %APPDATA%\<identifier>\themes の *.json と custom.css を読む。フォルダがなければ作る
#[tauri::command]
pub fn read_user_themes(app: AppHandle) -> Result<UserThemes, AppError> {
    let dir = app
        .path()
        .app_config_dir()
        .map_err(|e| AppError::msg(e.to_string()))?
        .join("themes");
    std::fs::create_dir_all(&dir)?;

    let mut themes = Vec::new();
    for entry in std::fs::read_dir(&dir)? {
        let Ok(entry) = entry else { continue };
        let path = entry.path();
        if path.extension().and_then(|e| e.to_str()) != Some("json") {
            continue;
        }
        let Ok(text) = std::fs::read_to_string(&path) else {
            continue;
        };
        if let Ok(value) = serde_json::from_str::<serde_json::Value>(&text) {
            if value.get("name").and_then(|n| n.as_str()).is_some() {
                themes.push(value);
            }
        }
    }

    let custom_css = std::fs::read_to_string(dir.join("custom.css")).ok();

    let apply_file = dir.join(".apply");
    let apply = std::fs::read_to_string(&apply_file)
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());
    if apply_file.exists() {
        let _ = std::fs::remove_file(&apply_file);
    }

    Ok(UserThemes {
        themes,
        custom_css,
        themes_dir: dir.to_string_lossy().into_owned(),
        apply,
    })
}
