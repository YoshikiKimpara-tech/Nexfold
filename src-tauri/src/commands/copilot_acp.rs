//! Copilot CLI を ACP (Agent Client Protocol) サーバーモードで常駐させ、
//! JSON-RPC (stdio, 1行1メッセージ) でチャットをやり取りする。
//!
//! 1メッセージ=1プロセスだった旧方式に比べ、CLI起動 (数秒) が初回だけになり応答が速い。
//! さらに session/new の応答でモデル一覧が取れ、プロンプトに画像ブロックを含められ、
//! session/load で過去セッションの文脈を復元できる。

use crate::commands::copilot_chat::{base_command, resolve_cwd};
use crate::error::AppError;
use base64::Engine;
use dashmap::DashMap;
use serde::Serialize;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::io::{BufRead, BufReader, Read, Write};
use std::process::{Child, ChildStdin, Stdio};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{mpsc, Arc, Mutex};
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager, State};

/// ACP の送受信を debug ビルドのときだけ stderr に出す (長い行は先頭だけ)
fn acp_trace(chat_id: &str, dir: &str, line: &str) {
    #[cfg(debug_assertions)]
    {
        let head: String = line.chars().take(160).collect();
        eprintln!("[acp {chat_id}] {dir} {head}");
    }
    #[cfg(not(debug_assertions))]
    {
        let _ = (chat_id, dir, line);
    }
}

/// chat_id -> 常駐プロセス
#[derive(Default)]
pub struct AcpRegistry(pub DashMap<String, Arc<AcpProc>>);

pub struct AcpProc {
    chat_id: String,
    child: Mutex<Child>,
    stdin: Mutex<ChildStdin>,
    next_id: AtomicU64,
    /// 送信済みリクエスト id -> 応答待ちチャネル
    pending: Mutex<HashMap<u64, mpsc::Sender<Result<Value, String>>>>,
    session_id: Mutex<Option<String>>,
    /// session/load 中は履歴の再生 (agent_message_chunk) が流れてくるので UI へ出さない
    loading: AtomicBool,
    /// プロンプト実行中か (多重送信防止)
    prompt_active: AtomicBool,
    /// stderr 末尾 (エラー表示用)
    stderr_tail: Mutex<Vec<String>>,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct ModelInfo {
    pub id: String,
    pub name: String,
    pub description: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AcpStartResult {
    pub session_id: String,
    pub models: Vec<ModelInfo>,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct ChatChunk {
    chat_id: String,
    chunk: String,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct ChatStatus {
    chat_id: String,
    status: String,
}

/// Copilot が広告するスラッシュコマンド (available_commands_update)。スキルも `/スキル名` として含まれる
#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct ChatCommand {
    name: String,
    description: String,
    /// 引数の説明 (input.hint)。スキルは "instructions for the skill"
    hint: String,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct ChatCommands {
    chat_id: String,
    commands: Vec<ChatCommand>,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct ChatDone {
    chat_id: String,
    ok: bool,
    canceled: bool,
    error: Option<String>,
}

const INIT_TIMEOUT: Duration = Duration::from_secs(60);
const SESSION_TIMEOUT: Duration = Duration::from_secs(180);

impl AcpProc {
    /// プロセスを起動し、stdout 読み取りスレッドを立てる
    fn spawn(app: AppHandle, chat_id: String, cwd: &str, model: &str, exe: &str) -> Result<Arc<Self>, AppError> {
        let mut cmd = base_command(exe)?;
        cmd.args(["--acp", "--allow-all-tools", "--allow-all-paths", "--log-level", "none"]);
        let model = model.trim();
        if !model.is_empty() {
            cmd.args(["--model", model]);
        }
        cmd.current_dir(cwd);
        cmd.stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped());
        let mut child = cmd
            .spawn()
            .map_err(|e| AppError::msg(format!("Copilot CLI を起動できません: {e}")))?;
        let stdin = child.stdin.take().ok_or_else(|| AppError::msg("stdin を開けません"))?;
        let stdout = child.stdout.take().ok_or_else(|| AppError::msg("stdout を開けません"))?;
        let stderr = child.stderr.take();

        let proc = Arc::new(AcpProc {
            chat_id,
            child: Mutex::new(child),
            stdin: Mutex::new(stdin),
            next_id: AtomicU64::new(1),
            pending: Mutex::new(HashMap::new()),
            session_id: Mutex::new(None),
            loading: AtomicBool::new(false),
            prompt_active: AtomicBool::new(false),
            stderr_tail: Mutex::new(Vec::new()),
        });

        // stderr は捨てつつ末尾だけ保持 (パイプ詰まり防止 + エラー表示)
        if let Some(mut se) = stderr {
            let p = proc.clone();
            std::thread::spawn(move || {
                let mut buf = [0u8; 2048];
                let mut acc = String::new();
                while let Ok(n) = se.read(&mut buf) {
                    if n == 0 {
                        break;
                    }
                    acc.push_str(&String::from_utf8_lossy(&buf[..n]));
                    if let Some(idx) = acc.rfind('\n') {
                        let lines: Vec<String> = acc[..idx].lines().map(|s| s.to_string()).collect();
                        acc = acc[idx + 1..].to_string();
                        if let Ok(mut tail) = p.stderr_tail.lock() {
                            tail.extend(lines);
                            let over = tail.len().saturating_sub(8);
                            if over > 0 {
                                tail.drain(..over);
                            }
                        }
                    }
                }
            });
        }

        // stdout: JSON-RPC を1行ずつ処理
        let p = proc.clone();
        std::thread::spawn(move || {
            let reader = BufReader::new(stdout);
            for line in reader.split(b'\n') {
                let Ok(line) = line else { break };
                let text = String::from_utf8_lossy(&line);
                let text = text.trim();
                if text.is_empty() {
                    continue;
                }
                acp_trace(&p.chat_id, "<-", text);
                let Ok(msg) = serde_json::from_str::<Value>(text) else { continue };
                p.handle_message(&app, msg);
            }
            acp_trace(&p.chat_id, "EOF", "");
            // EOF = プロセス終了。待っているリクエストをすべてエラーで起こす
            p.fail_all_pending("Copilot CLI が終了しました");
            if p.prompt_active.swap(false, Ordering::SeqCst) {
                let _ = app.emit(
                    "copilot:done",
                    ChatDone {
                        chat_id: p.chat_id.clone(),
                        ok: false,
                        canceled: false,
                        error: Some(p.error_detail("Copilot CLI が終了しました")),
                    },
                );
            }
            app.state::<AcpRegistry>().0.remove_if(&p.chat_id, |_, v| Arc::ptr_eq(v, &p));
        });

        Ok(proc)
    }

    fn error_detail(&self, base: &str) -> String {
        let tail = self
            .stderr_tail
            .lock()
            .map(|t| t.join("\n"))
            .unwrap_or_default();
        if tail.trim().is_empty() {
            base.to_string()
        } else {
            format!("{base}\n{tail}")
        }
    }

    fn fail_all_pending(&self, reason: &str) {
        if let Ok(mut pending) = self.pending.lock() {
            for (_, tx) in pending.drain() {
                let _ = tx.send(Err(reason.to_string()));
            }
        }
    }

    fn write_line(&self, v: &Value) -> Result<(), AppError> {
        let mut s = serde_json::to_string(v).map_err(|e| AppError::msg(e.to_string()))?;
        acp_trace(&self.chat_id, "->", &s);
        s.push('\n');
        let mut stdin = self.stdin.lock().map_err(|_| AppError::msg("stdin lock"))?;
        stdin
            .write_all(s.as_bytes())
            .and_then(|_| stdin.flush())
            .map_err(|e| AppError::msg(format!("Copilot CLI への送信に失敗: {e}")))
    }

    fn notify(&self, method: &str, params: Value) -> Result<(), AppError> {
        self.write_line(&json!({"jsonrpc": "2.0", "method": method, "params": params}))
    }

    /// リクエストを送り応答を待つ。timeout=None は無期限 (プロセス終了で起きる)
    fn request(&self, method: &str, params: Value, timeout: Option<Duration>) -> Result<Value, AppError> {
        let id = self.next_id.fetch_add(1, Ordering::SeqCst);
        let (tx, rx) = mpsc::channel();
        self.pending
            .lock()
            .map_err(|_| AppError::msg("pending lock"))?
            .insert(id, tx);
        if let Err(e) = self.write_line(&json!({"jsonrpc": "2.0", "id": id, "method": method, "params": params})) {
            if let Ok(mut p) = self.pending.lock() {
                p.remove(&id);
            }
            return Err(e);
        }
        let res = match timeout {
            Some(t) => rx.recv_timeout(t).map_err(|_| "応答がタイムアウトしました".to_string()),
            None => rx.recv().map_err(|_| "応答が途絶えました".to_string()),
        };
        if let Ok(mut p) = self.pending.lock() {
            p.remove(&id);
        }
        match res {
            Ok(Ok(v)) => Ok(v),
            Ok(Err(e)) | Err(e) => Err(AppError::msg(self.error_detail(&format!("{method}: {e}")))),
        }
    }

    fn handle_message(&self, app: &AppHandle, msg: Value) {
        let method = msg.get("method").and_then(|m| m.as_str()).map(|s| s.to_string());
        let id = msg.get("id").cloned();
        match (method, id) {
            // 応答
            (None, Some(id)) => {
                let Some(id) = id.as_u64() else { return };
                let tx = self.pending.lock().ok().and_then(|mut p| p.remove(&id));
                if let Some(tx) = tx {
                    let res = if let Some(err) = msg.get("error") {
                        let m = err.get("message").and_then(|m| m.as_str()).unwrap_or("error");
                        let data = err.get("data").map(|d| d.to_string()).unwrap_or_default();
                        Err(if data.is_empty() || data == "null" { m.to_string() } else { format!("{m} {data}") })
                    } else {
                        Ok(msg.get("result").cloned().unwrap_or(Value::Null))
                    };
                    let _ = tx.send(res);
                }
            }
            // エージェントからのリクエスト (権限確認など)
            (Some(method), Some(id)) => {
                let result = match method.as_str() {
                    "session/request_permission" => {
                        let opts = msg
                            .pointer("/params/options")
                            .and_then(|o| o.as_array())
                            .cloned()
                            .unwrap_or_default();
                        let pick = |kind: &str| {
                            opts.iter()
                                .find(|o| o.get("kind").and_then(|k| k.as_str()) == Some(kind))
                                .and_then(|o| o.get("optionId").cloned())
                        };
                        let option_id = pick("allow_always")
                            .or_else(|| pick("allow_once"))
                            .or_else(|| opts.first().and_then(|o| o.get("optionId").cloned()));
                        match option_id {
                            Some(oid) => Ok(json!({"outcome": {"outcome": "selected", "optionId": oid}})),
                            None => Ok(json!({"outcome": {"outcome": "cancelled"}})),
                        }
                    }
                    _ => Err(json!({"code": -32601, "message": format!("unsupported: {method}")})),
                };
                let reply = match result {
                    Ok(r) => json!({"jsonrpc": "2.0", "id": id, "result": r}),
                    Err(e) => json!({"jsonrpc": "2.0", "id": id, "error": e}),
                };
                let _ = self.write_line(&reply);
            }
            // 通知
            (Some(method), None) => {
                if method == "session/update" {
                    self.handle_update(app, msg.pointer("/params/update").unwrap_or(&Value::Null));
                }
            }
            (None, None) => {}
        }
    }

    fn handle_update(&self, app: &AppHandle, update: &Value) {
        let kind = update.get("sessionUpdate").and_then(|k| k.as_str()).unwrap_or("");
        match kind {
            "agent_message_chunk" => {
                if self.loading.load(Ordering::Relaxed) {
                    return;
                }
                if let Some(text) = update.pointer("/content/text").and_then(|t| t.as_str()) {
                    let _ = app.emit(
                        "copilot:output",
                        ChatChunk {
                            chat_id: self.chat_id.clone(),
                            chunk: text.to_string(),
                        },
                    );
                }
            }
            "tool_call" => {
                if self.loading.load(Ordering::Relaxed) {
                    return;
                }
                let title = update.get("title").and_then(|t| t.as_str()).unwrap_or("");
                let _ = app.emit(
                    "copilot:status",
                    ChatStatus {
                        chat_id: self.chat_id.clone(),
                        status: title.to_string(),
                    },
                );
            }
            "tool_call_update" => {
                if self.loading.load(Ordering::Relaxed) {
                    return;
                }
                if update.get("status").and_then(|s| s.as_str()) == Some("completed") {
                    let _ = app.emit(
                        "copilot:status",
                        ChatStatus {
                            chat_id: self.chat_id.clone(),
                            status: String::new(),
                        },
                    );
                }
            }
            // 使えるスラッシュコマンド (セッション作成直後と、スキルの再読込時に届く)。チャットの「/」候補に使う
            "available_commands_update" => {
                let commands = update
                    .get("availableCommands")
                    .and_then(|c| c.as_array())
                    .map(|arr| {
                        arr.iter()
                            .filter_map(|c| {
                                Some(ChatCommand {
                                    name: c.get("name")?.as_str()?.to_string(),
                                    description: c
                                        .get("description")
                                        .and_then(|d| d.as_str())
                                        .unwrap_or("")
                                        .to_string(),
                                    hint: c
                                        .pointer("/input/hint")
                                        .and_then(|h| h.as_str())
                                        .unwrap_or("")
                                        .to_string(),
                                })
                            })
                            .collect()
                    })
                    .unwrap_or_default();
                let _ = app.emit(
                    "copilot:commands",
                    ChatCommands {
                        chat_id: self.chat_id.clone(),
                        commands,
                    },
                );
            }
            _ => {}
        }
    }

    /// プロセスツリーごと終了する。
    /// node ローダー経由で起動したときは copilot.exe が孫プロセスになるので、
    /// node だけ kill すると copilot.exe が (パイプを握ったまま) 生き残ってしまう
    fn kill(&self) {
        if let Ok(mut c) = self.child.lock() {
            let pid = c.id();
            {
                use std::os::windows::process::CommandExt;
                let _ = std::process::Command::new("taskkill")
                    .args(["/T", "/F", "/PID", &pid.to_string()])
                    .creation_flags(0x0800_0000) // CREATE_NO_WINDOW
                    .stdin(Stdio::null())
                    .stdout(Stdio::null())
                    .stderr(Stdio::null())
                    .status();
            }
            let _ = c.kill();
            let _ = c.wait();
        }
    }
}

fn parse_models(v: &Value) -> Vec<ModelInfo> {
    let mut out: Vec<ModelInfo> = Vec::new();
    if let Some(arr) = v.pointer("/models/availableModels").and_then(|a| a.as_array()) {
        for m in arr {
            let id = m.get("modelId").and_then(|s| s.as_str()).unwrap_or("").to_string();
            if id.is_empty() || out.iter().any(|x| x.id == id) {
                continue;
            }
            out.push(ModelInfo {
                id,
                name: m.get("name").and_then(|s| s.as_str()).unwrap_or("").to_string(),
                description: m.get("description").and_then(|s| s.as_str()).unwrap_or("").to_string(),
            });
        }
    }
    out
}

fn initialize(proc: &AcpProc) -> Result<Value, AppError> {
    proc.request(
        "initialize",
        json!({
            "protocolVersion": 1,
            "clientCapabilities": {"fs": {"readTextFile": false, "writeTextFile": false}, "terminal": false},
            "clientInfo": {"name": "CustomExplorer", "version": env!("CARGO_PKG_VERSION")}
        }),
        Some(INIT_TIMEOUT),
    )
}

/// チャット用の常駐プロセスを起動し、セッションを作る (resume_session_id があれば復元する)。
/// 戻り値のモデル一覧は設定画面のプルダウンに使う
#[tauri::command]
pub fn copilot_acp_start(
    app: AppHandle,
    state: State<'_, AcpRegistry>,
    chat_id: String,
    cwd: String,
    model: String,
    exe: String,
    resume_session_id: Option<String>,
) -> Result<AcpStartResult, AppError> {
    if let Some((_, old)) = state.0.remove(&chat_id) {
        acp_trace(&chat_id, "KILL-OLD", "");
        old.kill();
    }
    let cwd = resolve_cwd(&cwd);
    // 同梱スキル (タスク/作業セット) の書き出しと、アプリのスキルフォルダの Copilot への登録 (差分があるときだけ書く)
    crate::commands::copilot_skills::ensure_installed(&app, &exe);
    let proc = AcpProc::spawn(app, chat_id.clone(), &cwd, &model, &exe)?;
    acp_trace(&chat_id, "SPAWNED", &format!("pid={}", proc.child.lock().map(|c| c.id()).unwrap_or(0)));
    state.0.insert(chat_id.clone(), proc.clone());

    let started = (|| -> Result<AcpStartResult, AppError> {
        initialize(&proc)?;
        let resume = resume_session_id.filter(|s| !s.trim().is_empty());
        if let Some(sid) = resume {
            proc.loading.store(true, Ordering::SeqCst);
            let res = proc.request(
                "session/load",
                json!({"sessionId": sid, "cwd": cwd, "mcpServers": []}),
                Some(SESSION_TIMEOUT),
            );
            proc.loading.store(false, Ordering::SeqCst);
            let v = res?;
            *proc.session_id.lock().unwrap() = Some(sid.clone());
            return Ok(AcpStartResult { session_id: sid, models: parse_models(&v) });
        }
        let v = proc.request(
            "session/new",
            json!({"cwd": cwd, "mcpServers": []}),
            Some(SESSION_TIMEOUT),
        )?;
        let sid = v
            .get("sessionId")
            .and_then(|s| s.as_str())
            .ok_or_else(|| AppError::msg("セッションIDを取得できませんでした"))?
            .to_string();
        *proc.session_id.lock().unwrap() = Some(sid.clone());
        Ok(AcpStartResult { session_id: sid, models: parse_models(&v) })
    })();

    if started.is_err() {
        state.0.remove(&chat_id);
        proc.kill();
    }
    started
}

fn image_mime(path: &str) -> Option<&'static str> {
    let ext = std::path::Path::new(path)
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| e.to_ascii_lowercase())?;
    match ext.as_str() {
        "png" => Some("image/png"),
        "jpg" | "jpeg" => Some("image/jpeg"),
        "gif" => Some("image/gif"),
        "webp" => Some("image/webp"),
        _ => None,
    }
}

/// 1メッセージ送信。応答は copilot:output / copilot:status でストリーミングし、完了で copilot:done。
/// images は画像ブロックとして添付する (パスのまま渡すより確実に見てもらえる)
#[tauri::command]
pub fn copilot_acp_prompt(
    app: AppHandle,
    state: State<'_, AcpRegistry>,
    chat_id: String,
    text: String,
    images: Vec<String>,
) -> Result<(), AppError> {
    let proc = state
        .0
        .get(&chat_id)
        .map(|p| p.clone())
        .ok_or_else(|| AppError::msg("チャットのプロセスがありません"))?;
    if proc.prompt_active.swap(true, Ordering::SeqCst) {
        return Err(AppError::msg("前の応答がまだ完了していません"));
    }
    let sid = proc
        .session_id
        .lock()
        .ok()
        .and_then(|s| s.clone())
        .ok_or_else(|| AppError::msg("セッションがありません"))?;

    let mut blocks = vec![json!({"type": "text", "text": text})];
    for path in images {
        let Some(mime) = image_mime(&path) else { continue };
        match std::fs::read(&path) {
            Ok(bytes) => {
                let data = base64::engine::general_purpose::STANDARD.encode(bytes);
                blocks.push(json!({"type": "image", "data": data, "mimeType": mime}));
            }
            Err(e) => {
                blocks.push(json!({"type": "text", "text": format!("(画像 {path} を読めませんでした: {e})")}));
            }
        }
    }

    std::thread::spawn(move || {
        let res = proc.request("session/prompt", json!({"sessionId": sid, "prompt": blocks}), None);
        proc.prompt_active.store(false, Ordering::SeqCst);
        let done = match res {
            Ok(v) => {
                let stop = v.get("stopReason").and_then(|s| s.as_str()).unwrap_or("");
                ChatDone {
                    chat_id: proc.chat_id.clone(),
                    ok: true,
                    canceled: stop == "cancelled",
                    error: None,
                }
            }
            Err(e) => ChatDone {
                chat_id: proc.chat_id.clone(),
                ok: false,
                canceled: false,
                error: Some(e.to_string()),
            },
        };
        let _ = app.emit("copilot:done", done);
    });
    Ok(())
}

/// 実行中の応答を中断する (プロセスは残す)
#[tauri::command]
pub fn copilot_acp_cancel(state: State<'_, AcpRegistry>, chat_id: String) {
    if let Some(proc) = state.0.get(&chat_id) {
        if let Some(sid) = proc.session_id.lock().ok().and_then(|s| s.clone()) {
            let _ = proc.notify("session/cancel", json!({"sessionId": sid}));
        }
    }
}

/// チャットを閉じたときにプロセスを終了する
#[tauri::command]
pub fn copilot_acp_stop(state: State<'_, AcpRegistry>, chat_id: String) {
    if let Some((_, proc)) = state.0.remove(&chat_id) {
        proc.kill();
    }
}

/// 利用可能なモデル一覧 (設定画面用)。一時プロセスを起動して session/new の応答から取る
#[tauri::command]
pub fn copilot_models(app: AppHandle, exe: String) -> Result<Vec<ModelInfo>, AppError> {
    let cwd = resolve_cwd("");
    let proc = AcpProc::spawn(app, format!("models-{}", uuid::Uuid::new_v4()), &cwd, "", &exe)?;
    let res = (|| -> Result<Vec<ModelInfo>, AppError> {
        initialize(&proc)?;
        let v = proc.request("session/new", json!({"cwd": cwd, "mcpServers": []}), Some(SESSION_TIMEOUT))?;
        Ok(parse_models(&v))
    })();
    proc.kill();
    res
}

fn is_uuid_like(s: &str) -> bool {
    s.len() >= 8 && s.chars().all(|c| c.is_ascii_hexdigit() || c == '-')
}

/// チャット履歴の物理削除。アプリ側の保存分 (chat-history.json) はフロントが消し、ここでは
/// Copilot CLI 側に残る会話データ (`~/.copilot/session-state/<id>` と `session-store.db` の行) と、
/// 貼り付け画像 (app_cache_dir/chat-images 配下のみ) を削除する
#[tauri::command]
pub fn chat_history_purge(session_ids: Vec<String>, files: Vec<String>) -> Result<(), AppError> {
    let home = std::env::var("USERPROFILE").map_err(|_| AppError::msg("USERPROFILE が取得できません"))?;
    let copilot = std::path::Path::new(&home).join(".copilot");
    let ids: Vec<&String> = session_ids.iter().filter(|s| is_uuid_like(s)).collect();
    let mut errors: Vec<String> = Vec::new();

    // セッションごとのフォルダ (履歴・チェックポイント・ファイル断片)
    for id in &ids {
        for sub in ["session-state", "chats", "sidebar-sessions-state"] {
            let dir = copilot.join(sub).join(id);
            if dir.is_dir() {
                if let Err(e) = std::fs::remove_dir_all(&dir) {
                    errors.push(format!("{}: {e}", dir.display()));
                }
            }
        }
    }

    // sqlite のセッションストア: session_id 列を持つ全テーブルと sessions 本体から行を消す
    // (スキーマはCLIのバージョンで変わるので列名で動的に判定する)
    let db = copilot.join("session-store.db");
    if db.exists() && !ids.is_empty() {
        let res = (|| -> rusqlite::Result<()> {
            let conn = rusqlite::Connection::open(&db)?;
            conn.busy_timeout(Duration::from_secs(5))?;
            let tables: Vec<String> = conn
                .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'")?
                .query_map([], |r| r.get::<_, String>(0))?
                .filter_map(|r| r.ok())
                .collect();
            for table in &tables {
                let has_session_id = conn
                    .prepare(&format!("PRAGMA table_info(\"{table}\")"))?
                    .query_map([], |r| r.get::<_, String>(1))?
                    .filter_map(|r| r.ok())
                    .any(|c| c == "session_id");
                if has_session_id {
                    let mut stmt = conn.prepare(&format!("DELETE FROM \"{table}\" WHERE session_id = ?1"))?;
                    for id in &ids {
                        stmt.execute([id.as_str()])?;
                    }
                }
            }
            if tables.iter().any(|t| t == "sessions") {
                let mut stmt = conn.prepare("DELETE FROM sessions WHERE id = ?1")?;
                for id in &ids {
                    stmt.execute([id.as_str()])?;
                }
            }
            Ok(())
        })();
        if let Err(e) = res {
            errors.push(format!("session-store.db: {e}"));
        }
    }

    // 貼り付け画像 (安全のため chat-images 配下だけ)
    for f in &files {
        let lower = f.replace('/', "\\").to_ascii_lowercase();
        if lower.contains("\\chat-images\\") && std::path::Path::new(f).is_file() {
            if let Err(e) = std::fs::remove_file(f) {
                errors.push(format!("{f}: {e}"));
            }
        }
    }

    if errors.is_empty() {
        Ok(())
    } else {
        Err(AppError::msg(errors.join("\n")))
    }
}

/// base64 のバイト列をファイルに書く (チャットへ貼り付けた画像の保存用)
#[tauri::command]
pub fn write_file_base64(path: String, data: String) -> Result<(), AppError> {
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(data.as_bytes())
        .map_err(|e| AppError::msg(format!("base64 decode: {e}")))?;
    if let Some(parent) = std::path::Path::new(&path).parent() {
        std::fs::create_dir_all(parent).map_err(|e| AppError::msg(e.to_string()))?;
    }
    std::fs::write(&path, bytes).map_err(|e| AppError::msg(format!("書き込みに失敗: {e}")))
}
