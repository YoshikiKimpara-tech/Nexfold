import { useDroppable } from "@dnd-kit/core";
import { convertFileSrc } from "@tauri-apps/api/core";
import { appCacheDir } from "@tauri-apps/api/path";
import { open, save } from "@tauri-apps/plugin-dialog";
import clsx from "clsx";
import DOMPurify from "dompurify";
import {
  Ban,
  Check,
  CircleStop,
  Copy,
  Download,
  FolderOpen,
  History,
  ListChecks,
  Loader2,
  Paperclip,
  SendHorizontal,
  X,
} from "lucide-react";
import { CopilotIcon } from "../icons/CopilotIcon";
import { marked } from "marked";
import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { ja } from "../../i18n/ja";
import {
  openPathShell,
  setClipboardText,
  writeFileBase64,
  writeTextFile,
} from "../../ipc/commands";
import { useChatHistoryStore } from "../../stores/chatHistoryStore";
import { isImagePath, useChatStore, type ChatMessage } from "../../stores/chatStore";
import { useDirectoryStore, type DirView } from "../../stores/directoryStore";
import { useFileOpsStore } from "../../stores/fileOpsStore";
import { useSettingsStore } from "../../stores/settingsStore";
import { useSkillsStore } from "../../stores/skillsStore";
import { useTabsStore, type PaneId } from "../../stores/tabsStore";
import { appConfirm, useUiStore } from "../../stores/uiStore";

/** 回答を .md ファイルとして保存する (保存先はダイアログで選択) */
async function saveAsMarkdown(text: string, defaultDir: string) {
  const stamp = new Date().toISOString().slice(0, 16).replace(/[-:T]/g, "");
  const path = await save({
    defaultPath: defaultDir ? `${defaultDir}\\copilot-${stamp}.md` : `copilot-${stamp}.md`,
    filters: [{ name: "Markdown", extensions: ["md"] }],
  });
  if (!path) return;
  await writeTextFile(path, text);
  useFileOpsStore.getState().finishOp("", ja.chat.savedMsg(path));
}

const baseName = (p: string) => p.split("\\").pop() ?? p;

/** 添付のチップ。画像はサムネイル付き */
function AttachChip({ path, onRemove }: { path: string; onRemove?: () => void }) {
  const image = isImagePath(path);
  return (
    <span className={clsx("chat-attach-chip", { image })} title={path}>
      {image ? (
        <img className="chat-attach-thumb" src={convertFileSrc(path)} alt="" />
      ) : (
        <span>📎</span>
      )}
      <span className="chat-attach-name">{baseName(path)}</span>
      {onRemove && (
        <button className="chat-attach-remove" onClick={onRemove}>
          <X size={11} />
        </button>
      )}
    </span>
  );
}

interface Props {
  chatId: string;
}

function formatClock(ms: number): string {
  const d = new Date(ms);
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  return `${hh}:${mm}`;
}

/** 応答メッセージ (Markdown描画) */
function AssistantMessage({
  msg,
  thinking,
  thinkingText,
  status,
  targetDir,
}: {
  msg: ChatMessage;
  thinking: boolean;
  /** 本文がまだ無いときの表示 (起動中 / 実行中ツール / 考え中) */
  thinkingText: string;
  /** 本文が出始めた後に走っているツール名 */
  status: string;
  targetDir: string;
}) {
  const html = useMemo(
    () => DOMPurify.sanitize(marked.parse(msg.text, { async: false }) as string),
    [msg.text],
  );
  if (!msg.text && thinking) {
    // 本文が来るまでの表示: スピナー + 状態テキスト + 動く「…」(末尾の "..." はCSS側で動かすので外す)
    return (
      <div className="chat-message assistant">
        <div className="chat-bubble thinking">
          <Loader2 size={15} className="spin chat-thinking-spinner" />
          <span>
            {thinkingText.replace(/\.{3}$/, "")}
            <span className="chat-dots" />
          </span>
        </div>
      </div>
    );
  }
  if (msg.error) {
    return (
      <div className="chat-message assistant">
        <div className="chat-bubble error">{msg.text}</div>
      </div>
    );
  }
  const doneTime = msg.doneAt ? formatClock(msg.doneAt) : "";
  const doneLabel = msg.canceled
    ? doneTime
      ? ja.chat.stoppedAt(doneTime)
      : ja.chat.stopped
    : doneTime
      ? ja.chat.doneAt(doneTime)
      : ja.chat.done;
  return (
    <div className="chat-message assistant">
      <div className={clsx("chat-assistant-block", thinking && "streaming")}>
        <div
          className={clsx("chat-bubble preview-markdown chat-markdown", thinking && "streaming")}
          // marked + DOMPurify でサニタイズ済み。リンクは既定ブラウザで開く
          dangerouslySetInnerHTML={{ __html: html }}
          onClick={(e) => {
            const a = (e.target as HTMLElement).closest("a");
            if (a?.href) {
              e.preventDefault();
              if (/^https?:/i.test(a.href)) void openPathShell(a.href).catch(() => {});
            }
          }}
        />
        {thinking ? (
          // 生成中は常に「何をしているか」を出す (本文が流れてきていても途中だと分かるように)
          <div className="chat-status-line">
            <Loader2 size={13} className="spin" />
            <span>
              {(status ? ja.chat.working(status) : ja.chat.responding).replace(/\.{3}$/, "")}
              <span className="chat-dots" />
            </span>
          </div>
        ) : (
          <div className="chat-msg-footer">
            <span className={clsx("chat-msg-done", msg.canceled && "canceled")}>
              {msg.canceled ? <Ban size={11} /> : <Check size={12} />}
              {doneLabel}
            </span>
            <div className="chat-msg-actions">
              <button
                className="icon-button"
                title={ja.chat.copyMsg}
                onClick={() => {
                  void setClipboardText(msg.text);
                  useFileOpsStore.getState().finishOp("", ja.chat.copiedMsg);
                }}
              >
                <Copy size={13} />
              </button>
              <button
                className="icon-button"
                title={ja.chat.saveMsg}
                onClick={() => void saveAsMarkdown(msg.text, targetDir).catch(() => {})}
              >
                <Download size={13} />
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

/** 貼り付けられた画像をキャッシュフォルダに保存してパスを返す */
async function savePastedImages(files: File[]): Promise<string[]> {
  const dir = (await appCacheDir()).replace(/[\\/]+$/, "");
  const paths: string[] = [];
  for (const file of files) {
    const ext = (file.type.split("/")[1] || "png").replace("jpeg", "jpg");
    const bytes = new Uint8Array(await file.arrayBuffer());
    let bin = "";
    for (let i = 0; i < bytes.length; i += 0x8000) {
      bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    }
    const stamp = new Date().toISOString().replace(/[-:TZ.]/g, "").slice(0, 17);
    const path = `${dir}\\chat-images\\paste-${stamp}-${paths.length}.${ext}`;
    await writeFileBase64(path, btoa(bin));
    paths.push(path);
  }
  return paths;
}

/** フォルダペインで選択中のパス。反対側ペインのアクティブなフォルダタブ → チャットと同じペインのフォルダタブ、の順で
 *  選択のあるタブを探す (チャットタブ自身はフォルダを持たないので、隣で選んでいるものを「これ」として渡せるように) */
function selectedPathsFor(
  chatId: string,
  panes: Record<PaneId, { tabs: { id: string; chatId?: string }[]; activeTabId: string }>,
  views: Record<string, DirView>,
): string[] {
  const myPane: PaneId = panes.right?.tabs.some((t) => t.chatId === chatId) ? "right" : "left";
  const other: PaneId = myPane === "left" ? "right" : "left";
  const candidates: { id: string; chatId?: string }[] = [];
  const otherPane = panes[other];
  if (otherPane) {
    const active = otherPane.tabs.find((t) => t.id === otherPane.activeTabId);
    if (active && !active.chatId) candidates.push(active);
  }
  for (const t of panes[myPane]?.tabs ?? []) if (!t.chatId) candidates.push(t);
  for (const t of candidates) {
    const sel = views[t.id]?.selection;
    if (sel && sel.size > 0) return [...sel];
  }
  return [];
}

const fmtDate = (iso: string) => {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getMonth() + 1}/${d.getDate()} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

export function ChatView({ chatId }: Props) {
  const session = useChatStore((s) => s.sessions[chatId]);
  const available = useChatStore((s) => s.available);
  const availableError = useChatStore((s) => s.availableError);
  const send = useChatStore((s) => s.send);
  const cancel = useChatStore((s) => s.cancel);
  const chatFontFamily = useSettingsStore((s) => s.chatFontFamily);
  const chatFontSize = useSettingsStore((s) => s.chatFontSize);
  const chatUserBg = useSettingsStore((s) => s.chatUserBg);
  const chatUserFg = useSettingsStore((s) => s.chatUserFg);
  const chatBotBg = useSettingsStore((s) => s.chatBotBg);
  const chatBotFg = useSettingsStore((s) => s.chatBotFg);
  const settingsModel = useSettingsStore((s) => s.copilotModel);
  const [input, setInput] = useState("");
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const attachments = session?.pendingAttachments ?? [];
  // 「フォルダペインで選択中のファイルを添付」ボタン用 (件数表示と無効化)
  const panes = useTabsStore((s) => s.panes);
  const views = useDirectoryStore((s) => s.views);
  const selectedPaths = useMemo(
    () => selectedPathsFor(chatId, panes, views),
    [chatId, panes, views],
  );
  // 入力欄の「/」候補 (スキル)。アプリのスキル一覧 + Copilot が広告するスキル (起動後に届く)
  const skills = useSkillsStore((s) => s.skills);
  const skillsLoaded = useSkillsStore((s) => s.loaded);
  const sessionCommands = session?.commands;
  const [slashIdx, setSlashIdx] = useState(0);
  // Esc で閉じた (入力が変わるまで出さない)
  const [slashClosed, setSlashClosed] = useState(false);
  useEffect(() => {
    void useSkillsStore.getState().ensureLoaded();
  }, []);
  const slashItems = useMemo(() => {
    const m = /^\/([^\s]*)$/.exec(input);
    if (!m || slashClosed) return null;
    const q = m[1].toLowerCase();
    const seen = new Set<string>();
    const all: { name: string; description: string }[] = [];
    for (const s of skills) {
      seen.add(s.name);
      all.push({ name: s.name, description: s.description });
    }
    // Copilot 側のコマンド一覧にはスラッシュコマンド全般が入っているので、スキル (input.hint で判別) だけ足す
    for (const c of sessionCommands ?? []) {
      if (c.hint === "instructions for the skill" && !seen.has(c.name)) {
        seen.add(c.name);
        all.push({ name: c.name, description: c.description });
      }
    }
    return all.filter(
      (it) => it.name.toLowerCase().includes(q) || it.description.toLowerCase().includes(q),
    );
  }, [input, slashClosed, skills, sessionCommands]);
  useEffect(() => {
    setSlashIdx(0);
  }, [input]);
  useEffect(() => {
    document
      .querySelector(".chat-slash-item.selected")
      ?.scrollIntoView({ block: "nearest" });
  }, [slashIdx, slashItems]);
  // デュアルペインの反対側からファイルをドロップして添付できるようにする
  const drop = useDroppable({ id: `chat:${chatId}`, data: { type: "chat", chatId } });

  const messages = session?.messages ?? [];
  const running = session?.running ?? false;
  const busy = running || (session?.starting ?? false);

  // 新しいチャンクが届いたら最下部へ追従
  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages]);

  useEffect(() => {
    inputRef.current?.focus();
  }, [chatId]);

  // 入力欄にフォーカスがあるとファイル一覧側のショートカット (Space/Ctrl+C/Ctrl+Shift+N...) が
  // TEXTAREA扱いで無効になる。ファイル一覧はmousedownでフォーカス移動を抑止しているので、
  // チャット外をクリックしたら明示的にフォーカスを外す
  useEffect(() => {
    const onMouseDown = (e: MouseEvent) => {
      const ta = inputRef.current;
      if (!ta || document.activeElement !== ta) return;
      if ((e.target as HTMLElement | null)?.closest(".chat-view")) return;
      ta.blur();
    };
    document.addEventListener("mousedown", onMouseDown, true);
    return () => document.removeEventListener("mousedown", onMouseDown, true);
  }, []);

  if (!session) return null;

  const doSend = () => {
    if (busy) return;
    if (!input.trim() && attachments.length === 0) return;
    send(chatId, input);
    setInput("");
  };

  /** 候補からスキルを選ぶ → 入力欄を「/名前 」にして指示の続きを書けるようにする */
  const pickSlash = (name: string) => {
    setInput(`/${name} `);
    inputRef.current?.focus();
  };
  const slashOpen = slashItems !== null && (slashItems.length > 0 || (skillsLoaded && input === "/"));

  const pickAttachments = () => {
    void open({ multiple: true }).then((picked) => {
      if (!picked) return;
      const list = Array.isArray(picked) ? picked : [picked];
      useChatStore.getState().addAttachments(chatId, list);
    });
  };

  /** フォルダペインで選択中のファイル/フォルダを添付に追加 */
  const attachSelected = () => {
    if (!selectedPaths.length) return;
    useChatStore.getState().addAttachments(chatId, selectedPaths);
    useFileOpsStore.getState().finishOp("", ja.chat.attachedSelected(selectedPaths.length));
    inputRef.current?.focus();
  };

  /** 入力欄への画像の貼り付け → 添付に追加 (テキストの貼り付けは通常どおり) */
  const onPaste = (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const files = Array.from(e.clipboardData?.items ?? [])
      .filter((it) => it.kind === "file" && it.type.startsWith("image/"))
      .map((it) => it.getAsFile())
      .filter((f): f is File => !!f);
    if (!files.length) return;
    e.preventDefault();
    savePastedImages(files)
      .then((paths) => {
        if (paths.length) useChatStore.getState().addAttachments(chatId, paths);
      })
      .catch((err) => useFileOpsStore.getState().finishOp("", String(err)));
  };

  /** このチャットタブがあるペイン (履歴から開くときに同じペインへ) */
  const paneOf = (): PaneId => {
    const tabs = useTabsStore.getState();
    for (const pid of Object.keys(tabs.panes) as PaneId[]) {
      if (tabs.panes[pid].tabs.some((t) => t.chatId === chatId)) return pid;
    }
    return tabs.activePaneId;
  };

  const openHistoryMenu = (e: React.MouseEvent) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const history = useChatHistoryStore.getState();
    const items = history.entries.length
      ? history.entries.map((entry) => ({
          label: `${entry.title || "(無題)"}　${fmtDate(entry.updatedAt)}　${baseName(entry.targetDir)}`,
          onClick: () => {
            const paneId = paneOf();
            useTabsStore.getState().openChatTab(paneId, entry.targetDir, entry);
          },
        }))
      : [{ label: ja.chat.historyEmpty, disabled: true }];
    useUiStore.getState().openMenu(rect.left, rect.bottom + 2, [
      ...items,
      { label: "", separator: true },
      {
        label: ja.chat.historyClear,
        danger: true,
        disabled: history.entries.length === 0,
        onClick: () => {
          void appConfirm(ja.chat.historyClearConfirm, { title: ja.chat.history, danger: true }).then(
            (ok) => {
              if (ok) useChatHistoryStore.getState().clear();
            },
          );
        },
      },
    ]);
  };

  const thinkingText = session.starting
    ? ja.chat.starting
    : session.status
      ? ja.chat.working(session.status)
      : ja.chat.thinking;

  return (
    <div
      ref={drop.setNodeRef}
      className={clsx("chat-view", { "drop-target": drop.isOver })}
      style={
        {
          // 未設定ならCSS側のフォールバック (アプリのフォント/サイズ) が効く
          "--chat-font-family": chatFontFamily || undefined,
          "--chat-font-size": chatFontSize ? `${chatFontSize}px` : undefined,
          "--chat-user-bg": chatUserBg || undefined,
          // 背景を変えたら枠線も同色にして、テーマの枠線色が浮かないようにする
          "--chat-user-border": chatUserBg || undefined,
          "--chat-user-fg": chatUserFg || undefined,
          "--chat-bot-bg": chatBotBg || undefined,
          "--chat-bot-fg": chatBotFg || undefined,
        } as CSSProperties
      }
    >
      {/* ヘッダは2段: 上段はパスバー、下段は列ヘッダと同じ高さにして、隣のフォルダペインと段が揃うようにする */}
      <div className="chat-header">
        <div className="chat-header-main">
          <button
            className="icon-button chat-dir-change"
            title={ja.chat.changeDir}
            onClick={() => {
              void open({
                directory: true,
                defaultPath: session.isUnc ? undefined : session.targetDir || undefined,
              }).then((dir) => {
                if (typeof dir === "string" && dir) {
                  useChatStore.getState().changeTargetDir(chatId, dir);
                  useTabsStore.getState().setChatTabTarget(chatId, dir);
                }
              });
            }}
          >
            <FolderOpen size={13} />
          </button>
          <span className="chat-header-dir" title={session.targetDir}>
            {session.targetDir || "—"}
          </span>
          {session.isUnc && <span className="chat-unc-badge">{ja.chat.uncBadge}</span>}
          <CopilotIcon size={15} className="chat-header-icon chat-header-logo" />
        </div>
        <div className="chat-header-sub">
          <span className="chat-header-model" title={session.model || settingsModel}>
            {ja.chat.modelLabel(session.started ? session.model : settingsModel)}
          </span>
          <span style={{ flex: 1 }} />
          <button className="chat-sub-button" title={ja.chat.history} onClick={openHistoryMenu}>
            <History size={12} />
            {ja.chat.history}
          </button>
        </div>
      </div>

      <div className="chat-messages" ref={scrollRef}>
        {available === false ? (
          <div className="chat-notice error">
            <p>{ja.chat.notInstalled}</p>
            <p>{ja.chat.installHint}</p>
            {availableError && <p className="chat-notice-detail">{availableError}</p>}
          </div>
        ) : messages.length === 0 ? (
          <div className="chat-notice">{ja.chat.greeting(session.targetDir)}</div>
        ) : (
          <>
            {session.restored && <div className="chat-notice">{ja.chat.historyRestored}</div>}
            {messages.map((m, i) =>
              m.role === "user" ? (
                <div key={m.id} className="chat-message user">
                  <div className="chat-bubble">
                    {m.text}
                    {m.attachments && m.attachments.some(isImagePath) && (
                      <div className="chat-bubble-images">
                        {m.attachments.filter(isImagePath).map((p) => (
                          <img
                            key={p}
                            className="chat-bubble-image"
                            src={convertFileSrc(p)}
                            alt={baseName(p)}
                            title={p}
                            onClick={() => void openPathShell(p).catch(() => {})}
                          />
                        ))}
                      </div>
                    )}
                    {m.attachments && m.attachments.some((p) => !isImagePath(p)) && (
                      <div className="chat-attach-list">
                        {m.attachments
                          .filter((p) => !isImagePath(p))
                          .map((p) => (
                            <AttachChip key={p} path={p} />
                          ))}
                      </div>
                    )}
                  </div>
                </div>
              ) : (
                <AssistantMessage
                  key={m.id}
                  msg={m}
                  thinking={busy && i === messages.length - 1}
                  thinkingText={thinkingText}
                  status={session.status}
                  targetDir={session.isUnc ? "" : session.targetDir}
                />
              ),
            )}
          </>
        )}
      </div>

      {attachments.length > 0 && (
        <div className="chat-pending-attach">
          {attachments.map((p) => (
            <AttachChip
              key={p}
              path={p}
              onRemove={() => useChatStore.getState().removeAttachment(chatId, p)}
            />
          ))}
        </div>
      )}
      <div className="chat-input-row">
        {slashOpen && slashItems && (
          <div className="chat-slash-menu">
            {slashItems.length === 0 ? (
              <div className="chat-slash-empty">{ja.chat.slashEmpty}</div>
            ) : (
              <div className="chat-slash-list">
                {slashItems.map((it, i) => (
                  <button
                    key={it.name}
                    className={clsx("chat-slash-item", i === slashIdx && "selected")}
                    // 入力欄のフォーカスを奪わない
                    onMouseDown={(e) => e.preventDefault()}
                    onMouseEnter={() => setSlashIdx(i)}
                    onClick={() => pickSlash(it.name)}
                    title={it.description}
                  >
                    <span className="chat-slash-name">/{it.name}</span>
                    <span className="chat-slash-desc">{it.description}</span>
                  </button>
                ))}
              </div>
            )}
            <div className="chat-slash-hint">{ja.chat.slashHint}</div>
          </div>
        )}
        <button
          className="icon-button chat-attach-button"
          title={ja.chat.attach}
          disabled={busy}
          onClick={pickAttachments}
        >
          <Paperclip size={15} />
        </button>
        <button
          className="icon-button chat-attach-button"
          title={ja.chat.attachSelected(selectedPaths.length)}
          disabled={busy || selectedPaths.length === 0}
          onClick={attachSelected}
        >
          <ListChecks size={15} />
        </button>
        <textarea
          ref={inputRef}
          className="chat-input"
          placeholder={ja.chat.placeholder}
          value={input}
          rows={Math.min(6, Math.max(1, input.split("\n").length))}
          onChange={(e) => {
            setInput(e.target.value);
            setSlashClosed(false);
          }}
          onPaste={onPaste}
          onKeyDown={(e) => {
            // 「/」候補が出ている間は ↑↓ / Enter / Tab / Esc を候補の操作に使う
            if (slashOpen && slashItems && slashItems.length > 0) {
              const n = slashItems.length;
              if (e.key === "ArrowDown") {
                e.preventDefault();
                setSlashIdx((i) => (i + 1) % n);
                return;
              }
              if (e.key === "ArrowUp") {
                e.preventDefault();
                setSlashIdx((i) => (i - 1 + n) % n);
                return;
              }
              if ((e.key === "Enter" && !e.nativeEvent.isComposing) || e.key === "Tab") {
                e.preventDefault();
                pickSlash(slashItems[Math.min(slashIdx, n - 1)].name);
                return;
              }
              if (e.key === "Escape") {
                e.preventDefault();
                setSlashClosed(true);
                return;
              }
            }
            // IME変換確定のEnterでは送信しない
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              doSend();
            }
          }}
        />
        {running ? (
          <button className="chat-send-button" title={ja.chat.stop} onClick={() => cancel(chatId)}>
            <CircleStop size={16} />
          </button>
        ) : (
          <button
            className="chat-send-button"
            title={ja.chat.send}
            disabled={busy || (!input.trim() && attachments.length === 0) || available === false}
            onClick={doSend}
          >
            <SendHorizontal size={16} />
          </button>
        )}
      </div>
    </div>
  );
}
