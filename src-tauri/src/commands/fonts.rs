use crate::error::AppError;
use std::collections::BTreeSet;

/// システムにインストールされているフォントファミリ名の一覧
#[tauri::command]
pub async fn list_fonts() -> Result<Vec<String>, AppError> {
    tauri::async_runtime::spawn_blocking(|| {
        let mut db = fontdb::Database::new();
        db.load_system_fonts();
        let mut families: BTreeSet<String> = BTreeSet::new();
        for face in db.faces() {
            for (family, _lang) in &face.families {
                let f = family.trim();
                if !f.is_empty() {
                    families.insert(f.to_string());
                }
            }
        }
        Ok(families.into_iter().collect())
    })
    .await
    .map_err(|e| AppError::msg(e.to_string()))?
}
