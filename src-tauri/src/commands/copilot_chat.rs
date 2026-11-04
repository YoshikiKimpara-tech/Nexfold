use crate::error::AppError;
use dashmap::DashMap;
use serde::Serialize;
use std::io::{Read, Write};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use tauri::{AppHandle, Emitter, Manager, State};

/// 実行中のCopilotプロセス (chat_id -> プロセス)
#[derive(Default)]
pub struct ChatRegistry(pub DashMap<String, ChatProc>);

pub struct ChatProc {
    child: Arc<Mutex<Child>>,
    canceled: Arc<AtomicBool>,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct ChatChunk {
    chat_id: String,
    chunk: String,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct ChatDone {
    chat_id: String,
    ok: bool,
    canceled: bool,
    error: Option<String>,
}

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

fn base_command(custom: &str) -> Result<Command, AppError> {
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

/// 作業ディレクトリの決定。空 (固定起動の既定) / UNC (Copilotを起動できない) / 存在しないパスはホームへ逃がす
fn resolve_cwd(cwd: &str) -> String {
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

/// 1メッセージを送信し、応答を copilot:output でストリーミングする。
/// 文脈は session_id で維持する (初回= --session-id 採番、以降= --resume)
#[tauri::command]
pub fn copilot_send(
    app: AppHandle,
    state: State<'_, ChatRegistry>,
    chat_id: String,
    session_id: String,
    message: String,
    cwd: String,
    first: bool,
    model: String,
    exe: String,
) -> Result<(), AppError> {
    if state.0.contains_key(&chat_id) {
        return Err(AppError::msg("前の応答がまだ完了していません"));
    }

    let mut cmd = base_command(&exe)?;
    cmd.args([
        "-s",
        "--allow-all-tools",
        "--allow-all-paths",
        "--log-level",
        "none",
    ]);
    let model = model.trim();
    if !model.is_empty() {
        cmd.args(["--model", model]);
    }
    if first {
        cmd.args(["--session-id", &session_id]);
    } else {
        cmd.args(["--resume", &session_id]);
    }
    // --resume はセッションに保存された cwd を優先してプロセスの cwd を無視するため、
    // 起動フォルダの設定を途中で変えても効くよう -C で毎回明示する
    let cwd = resolve_cwd(&cwd);
    cmd.args(["-C", &cwd]);
    cmd.current_dir(&cwd);
    cmd.stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());

    let mut child = cmd
        .spawn()
        .map_err(|e| AppError::msg(format!("Copilot CLI を起動できません: {e}")))?;

    let mut stdin = child.stdin.take();
    let mut stdout = child.stdout.take();
    let mut stderr = child.stderr.take();

    let child = Arc::new(Mutex::new(child));
    let canceled = Arc::new(AtomicBool::new(false));
    state.0.insert(
        chat_id.clone(),
        ChatProc {
            child: child.clone(),
            canceled: canceled.clone(),
        },
    );

    std::thread::spawn(move || {
        // プロンプトはstdinで渡す (引数だと改行や引用符の制約があるため)
        if let Some(mut si) = stdin.take() {
            let _ = si.write_all(message.as_bytes());
            // drop でEOF → copilotが応答を開始する
        }

        // stderrは別スレッドで回収 (パイプ詰まり防止)
        let err_handle = std::thread::spawn(move || {
            let mut buf = String::new();
            if let Some(ref mut se) = stderr {
                let _ = se.read_to_string(&mut buf);
            }
            buf
        });

        // stdoutをUTF-8境界を保ちながらストリーミング
        let mut pending: Vec<u8> = Vec::new();
        if let Some(ref mut so) = stdout {
            let mut buf = [0u8; 4096];
            loop {
                let n = match so.read(&mut buf) {
                    Ok(0) | Err(_) => break,
                    Ok(n) => n,
                };
                pending.extend_from_slice(&buf[..n]);
                let valid = match std::str::from_utf8(&pending) {
                    Ok(s) => s.len(),
                    Err(e) => e.valid_up_to(),
                };
                if valid > 0 {
                    let chunk = String::from_utf8_lossy(&pending[..valid]).into_owned();
                    pending.drain(..valid);
                    let _ = app.emit(
                        "copilot:output",
                        ChatChunk {
                            chat_id: chat_id.clone(),
                            chunk,
                        },
                    );
                }
            }
        }
        if !pending.is_empty() {
            let _ = app.emit(
                "copilot:output",
                ChatChunk {
                    chat_id: chat_id.clone(),
                    chunk: String::from_utf8_lossy(&pending).into_owned(),
                },
            );
        }

        let status = child.lock().ok().and_then(|mut c| c.wait().ok());
        let stderr_text = err_handle.join().unwrap_or_default();
        let was_canceled = canceled.load(Ordering::Relaxed);
        let ok = status.map(|s| s.success()).unwrap_or(false);

        let error = if ok || was_canceled {
            None
        } else {
            // stderr末尾を返す (ログイン切れなどの手がかり)
            let tail: String = stderr_text
                .lines()
                .rev()
                .take(5)
                .collect::<Vec<_>>()
                .into_iter()
                .rev()
                .collect::<Vec<_>>()
                .join("\n");
            Some(if tail.trim().is_empty() {
                "Copilot CLI がエラー終了しました".to_string()
            } else {
                tail
            })
        };

        let _ = app.emit(
            "copilot:done",
            ChatDone {
                chat_id: chat_id.clone(),
                ok,
                canceled: was_canceled,
                error,
            },
        );
        app.state::<ChatRegistry>().0.remove(&chat_id);
    });

    Ok(())
}

/// 実行中の応答を中断する
#[tauri::command]
pub fn copilot_cancel(state: State<'_, ChatRegistry>, chat_id: String) {
    if let Some(proc) = state.0.get(&chat_id) {
        proc.canceled.store(true, Ordering::Relaxed);
        if let Ok(mut child) = proc.child.lock() {
            let _ = child.kill();
        }
    }
}
