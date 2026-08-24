use crate::error::AppError;
use serde::{Deserialize, Serialize};
use std::path::PathBuf;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RenamePair {
    pub old_path: String,
    pub new_name: String,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct RenameResult {
    pub old_path: String,
    pub new_path: Option<String>,
    pub ok: bool,
    pub error: Option<String>,
}

pub const INVALID_NAME_CHARS: &[char] = &['\\', '/', ':', '*', '?', '"', '<', '>', '|'];

pub fn validate_name(name: &str) -> Result<(), String> {
    if name.trim().is_empty() {
        return Err("名前が空です".into());
    }
    if name.contains(INVALID_NAME_CHARS) {
        return Err(r#"名前に使えない文字が含まれています (\ / : * ? " < > |)"#.into());
    }
    if name.ends_with('.') || name.ends_with(' ') {
        return Err("名前の末尾に . や空白は使えません".into());
    }
    Ok(())
}

/// A→B, B→A の入れ替えに耐えるよう、全件を一時名に退避してから最終名にする二段階リネーム
#[tauri::command]
pub fn apply_batch_rename(pairs: Vec<RenamePair>) -> Result<Vec<RenameResult>, AppError> {
    struct Staged {
        old_path: PathBuf,
        tmp_path: Option<PathBuf>, // None = 第一段階で失敗
        final_path: PathBuf,
        error: Option<String>,
    }

    let mut staged: Vec<Staged> = Vec::with_capacity(pairs.len());

    for pair in &pairs {
        let old_path = PathBuf::from(&pair.old_path);
        let parent = old_path.parent().unwrap_or(&old_path).to_path_buf();
        let final_path = parent.join(&pair.new_name);
        let mut error = validate_name(&pair.new_name).err();
        if error.is_none() && !old_path.exists() {
            error = Some("元のファイルが見つかりません".into());
        }
        let mut tmp_path = None;
        if error.is_none() {
            if old_path == final_path {
                // 変更なしはそのまま成功扱い
                tmp_path = Some(old_path.clone());
            } else {
                let tmp = parent.join(format!("{}.renaming.tmp", uuid::Uuid::new_v4()));
                match std::fs::rename(&old_path, &tmp) {
                    Ok(()) => tmp_path = Some(tmp),
                    Err(e) => error = Some(e.to_string()),
                }
            }
        }
        staged.push(Staged {
            old_path,
            tmp_path,
            final_path,
            error,
        });
    }

    let mut results = Vec::with_capacity(staged.len());
    for s in staged {
        if let Some(err) = s.error {
            results.push(RenameResult {
                old_path: s.old_path.to_string_lossy().into_owned(),
                new_path: None,
                ok: false,
                error: Some(err),
            });
            continue;
        }
        let tmp = s.tmp_path.unwrap();
        if tmp == s.final_path {
            results.push(RenameResult {
                old_path: s.old_path.to_string_lossy().into_owned(),
                new_path: Some(s.final_path.to_string_lossy().into_owned()),
                ok: true,
                error: None,
            });
            continue;
        }
        let (ok, new_path, error) = if s.final_path.exists() {
            // 衝突: 元の名前に戻す
            let _ = std::fs::rename(&tmp, &s.old_path);
            (false, None, Some("同名のファイルが既に存在します".to_string()))
        } else {
            match std::fs::rename(&tmp, &s.final_path) {
                Ok(()) => (
                    true,
                    Some(s.final_path.to_string_lossy().into_owned()),
                    None,
                ),
                Err(e) => {
                    let _ = std::fs::rename(&tmp, &s.old_path);
                    (false, None, Some(e.to_string()))
                }
            }
        };
        results.push(RenameResult {
            old_path: s.old_path.to_string_lossy().into_owned(),
            new_path,
            ok,
            error,
        });
    }
    Ok(results)
}
