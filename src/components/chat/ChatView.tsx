import { useDroppable } from "@dnd-kit/core";
import { open, save } from "@tauri-apps/plugin-dialog";
import clsx from "clsx";
import DOMPurify from "dompurify";
import {
  CircleStop,
  Copy,
  Download,
  FolderOpen,
  Paperclip,
  SendHorizontal,
  X,
} from "lucide-react";
import { CopilotIcon } from "../icons/CopilotIcon";
import { marked } from "marked";
import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { ja } from "../../i18n/ja";
import { openPathShell, setClipboardText, writeTextFile } from "../../ipc/commands";
import { useChatStore, type ChatMessage } from "../../stores/chatStore";
import { useFileOpsStore } from "../../stores/fileOpsStore";
import { useSettingsStore } from "../../stores/settingsStore";
import { useTabsStore } from "../../stores/tabsStore";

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

interface Props {
  chatId: string;
}

/** 応答メッセージ (Markdown描画) */
function AssistantMessage({
  msg,
  thinking,
  targetDir,
}: {
  msg: ChatMessage;
  thinking: boolean;
  targetDir: string;
}) {
  const html = useMemo(
    () => DOMPurify.sanitize(marked.parse(msg.text, { async: false }) as string),
    [msg.text],
  );
  if (!msg.text && thinking) {
    return (
      <div className="chat-message assistant">
        <div className="chat-bubble thinking">{ja.chat.thinking}</div>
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
  return (
    <div className="chat-message assistant">
      <div className="chat-assistant-block">
        <div
          className="chat-bubble preview-markdown chat-markdown"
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
    </div>
  );
}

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
  const [input, setInput] = useState("");
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const attachments = session?.pendingAttachments ?? [];
  // デュアルペインの反対側からファイルをドロップして添付できるようにする
  const drop = useDroppable({ id: `chat:${chatId}`, data: { type: "chat", chatId } });

  const messages = session?.messages ?? [];
  const running = session?.running ?? false;

  // 新しいチャンクが届いたら最下部へ追従
  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages]);

  useEffect(() => {
    inputRef.current?.focus();
  }, [chatId]);

  if (!session) return null;

  const doSend = () => {
    const text = input.trim();
    if (!text || running || available === false) return;
    send(chatId, text);
    setInput("");
  };

  const pickAttachments = () => {
    void open({ multiple: true }).then((picked) => {
      if (!picked) return;
      const list = Array.isArray(picked) ? picked : [picked];
      useChatStore.getState().addAttachments(chatId, list);
    });
  };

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
      <div className="chat-header">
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
          messages.map((m, i) =>
            m.role === "user" ? (
              <div key={m.id} className="chat-message user">
                <div className="chat-bubble">
                  {m.text}
                  {m.attachments && (
                    <div className="chat-attach-list">
                      {m.attachments.map((p) => (
                        <span key={p} className="chat-attach-chip" title={p}>
                          📎 {p.split("\\").pop()}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            ) : (
              <AssistantMessage
                key={m.id}
                msg={m}
                thinking={running && i === messages.length - 1}
                targetDir={session.isUnc ? "" : session.targetDir}
              />
            ),
          )
        )}
      </div>

      {attachments.length > 0 && (
        <div className="chat-pending-attach">
          {attachments.map((p) => (
            <span key={p} className="chat-attach-chip" title={p}>
              📎 {p.split("\\").pop()}
              <button
                className="chat-attach-remove"
                onClick={() => useChatStore.getState().removeAttachment(chatId, p)}
              >
                <X size={11} />
              </button>
            </span>
          ))}
        </div>
      )}
      <div className="chat-input-row">
        <button
          className="icon-button chat-attach-button"
          title={ja.chat.attach}
          disabled={running}
          onClick={pickAttachments}
        >
          <Paperclip size={15} />
        </button>
        <textarea
          ref={inputRef}
          className="chat-input"
          placeholder={ja.chat.placeholder}
          value={input}
          rows={Math.min(6, Math.max(1, input.split("\n").length))}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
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
            disabled={!input.trim() || available === false}
            onClick={doSend}
          >
            <SendHorizontal size={16} />
          </button>
        )}
      </div>
    </div>
  );
}
