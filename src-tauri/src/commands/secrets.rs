//! アカウント管理 (ID / パスワード) の保存。平文では置かず、Windows の DPAPI (CryptProtectData) で
//! **ログイン中の Windows ユーザーだけが復号できる**形にして `<app_config_dir>/accounts.dat` に書く。
//! マスターパスワード無しで使える反面、別の PC / 別のユーザーアカウントでは読めない (移行は画面の書き出し/取り込みで)。
//! Copilot のスキルにはあえて出さない (チャット経由で秘密が LLM に渡らないように)。
use crate::error::AppError;
use std::path::PathBuf;
use tauri::{AppHandle, Manager};
use windows::core::PCWSTR;
use windows::Win32::Foundation::{LocalFree, HLOCAL};
use windows::Win32::Security::Cryptography::{
    CryptProtectData, CryptUnprotectData, CRYPTPROTECT_UI_FORBIDDEN, CRYPT_INTEGER_BLOB,
};

/// ファイル先頭の目印 (形式を変えたときの判別用)
const MAGIC: &[u8; 4] = b"NXA1";
/// DPAPI の追加エントロピー。同じユーザーでも、このアプリ以外が CryptUnprotectData しただけでは開かないようにする
/// (秘密鍵ではないので強い保護ではない。鍵そのものは Windows のユーザープロファイルに紐づく)
const ENTROPY: &[u8] = b"nexfold-accounts-v1";

fn data_file(app: &AppHandle) -> Result<PathBuf, AppError> {
    let dir = app
        .path()
        .app_config_dir()
        .map_err(|e| AppError::msg(e.to_string()))?;
    Ok(dir.join("accounts.dat"))
}

fn blob(bytes: &[u8]) -> CRYPT_INTEGER_BLOB {
    CRYPT_INTEGER_BLOB {
        cbData: bytes.len() as u32,
        pbData: bytes.as_ptr() as *mut u8,
    }
}

/// 出力 BLOB を Vec にコピーして LocalFree する
unsafe fn take(out: CRYPT_INTEGER_BLOB) -> Vec<u8> {
    let v = std::slice::from_raw_parts(out.pbData, out.cbData as usize).to_vec();
    let _ = LocalFree(Some(HLOCAL(out.pbData as *mut _)));
    v
}

fn protect(plain: &[u8]) -> Result<Vec<u8>, AppError> {
    let input = blob(plain);
    let entropy = blob(ENTROPY);
    let mut out = CRYPT_INTEGER_BLOB::default();
    unsafe {
        CryptProtectData(
            &input,
            PCWSTR::null(),
            Some(&entropy),
            None,
            None,
            CRYPTPROTECT_UI_FORBIDDEN,
            &mut out,
        )
        .map_err(|e| AppError::msg(format!("暗号化に失敗しました: {e}")))?;
        Ok(take(out))
    }
}

fn unprotect(cipher: &[u8]) -> Result<Vec<u8>, AppError> {
    let input = blob(cipher);
    let entropy = blob(ENTROPY);
    let mut out = CRYPT_INTEGER_BLOB::default();
    unsafe {
        CryptUnprotectData(
            &input,
            None,
            Some(&entropy),
            None,
            None,
            CRYPTPROTECT_UI_FORBIDDEN,
            &mut out,
        )
        .map_err(|e| {
            AppError::msg(format!(
                "復号に失敗しました (別の Windows ユーザー / PC で保存したデータの可能性): {e}"
            ))
        })?;
        Ok(take(out))
    }
}

/// 保存済みの JSON を復号して返す。ファイルが無ければ None
#[tauri::command]
pub async fn secrets_load(app: AppHandle) -> Result<Option<String>, AppError> {
    let path = data_file(&app)?;
    tauri::async_runtime::spawn_blocking(move || {
        if !path.exists() {
            return Ok(None);
        }
        let bytes = std::fs::read(&path)?;
        if bytes.len() < MAGIC.len() || &bytes[..MAGIC.len()] != MAGIC {
            return Err(AppError::msg("accounts.dat の形式が不明です"));
        }
        let plain = unprotect(&bytes[MAGIC.len()..])?;
        String::from_utf8(plain)
            .map(Some)
            .map_err(|e| AppError::msg(e.to_string()))
    })
    .await
    .map_err(|e| AppError::msg(e.to_string()))?
}

/// JSON を暗号化して保存する (一時ファイルに書いてから置き換え。途中で落ちても前の内容が残る)
#[tauri::command]
pub async fn secrets_save(app: AppHandle, json: String) -> Result<(), AppError> {
    let path = data_file(&app)?;
    tauri::async_runtime::spawn_blocking(move || {
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent)?;
        }
        let mut bytes = MAGIC.to_vec();
        bytes.extend(protect(json.as_bytes())?);
        let tmp = path.with_extension("dat.tmp");
        std::fs::write(&tmp, &bytes)?;
        std::fs::rename(&tmp, &path)?;
        Ok(())
    })
    .await
    .map_err(|e| AppError::msg(e.to_string()))?
}
