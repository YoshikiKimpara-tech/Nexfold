import { open } from "@tauri-apps/plugin-dialog";
import DOMPurify from "dompurify";
import { CircleStop, Folder, FolderOpen, SendHorizontal } from "lucide-react";
import { CopilotIcon } from "../icons/CopilotIcon";
import { marked } from "marked";
import { useEffect, useMemo, useRef, useState } from "react";
import { ja } from "../../i18n/ja";
import { openPathShell } from "../../ipc/commands";
import { useChatStore, type ChatMessage } from "../../stores/chatStore";
import { useTabsStore } from "../../stores/tabsStore";

interface Props {
  chatId: string;
}

/** 応答メッセージ (Markdown描画) */
function AssistantMessage({ msg, thinking }: { msg: ChatMessage; thinking: boolean }) {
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
    </div>
  );
}

export function ChatView({ chatId }: Props) {
  const session = useChatStore((s) => s.sessions[chatId]);
  const available = useChatStore((s) => s.available);
  const availableError = useChatStore((s) => s.availableError);
  const send = useChatStore((s) => s.send);
  const cancel = useChatStore((s) => s.cancel);
  const [input, setInput] = useState("");
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);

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

  return (
    <div className="chat-view">
      <div className="chat-header">
        <CopilotIcon size={15} className="chat-header-icon" />
        <Folder size={13} />
        <span className="chat-header-dir" title={session.targetDir}>
          {session.targetDir || "—"}
        </span>
        {session.isUnc && <span className="chat-unc-badge">{ja.chat.uncBadge}</span>}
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
                <div className="chat-bubble">{m.text}</div>
              </div>
            ) : (
              <AssistantMessage
                key={m.id}
                msg={m}
                thinking={running && i === messages.length - 1}
              />
            ),
          )
        )}
      </div>

      <div className="chat-input-row">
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
