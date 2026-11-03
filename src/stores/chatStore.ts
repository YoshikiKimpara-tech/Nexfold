import { create } from "zustand";
import { ja } from "../i18n/ja";
import { copilotCancel, copilotCheck, copilotSend } from "../ipc/commands";
import { useSettingsStore } from "./settingsStore";

export interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  text: string;
  /** エラー表示用 (assistantのみ) */
  error?: boolean;
}

export interface ChatSession {
  chatId: string;
  /** Copilot CLI 側のセッションID (--resume で文脈維持) */
  sessionId: string;
  /** チャットの対象フォルダ (タブ作成時のアクティブフォルダ) */
  targetDir: string;
  /** UNCパス (Copilot自体はホームで起動し、パスをコンテキストとして渡す) */
  isUnc: boolean;
  messages: ChatMessage[];
  running: boolean;
  /** 1回でも送信済みか (初回= --session-id 採番、以降= --resume) */
  started: boolean;
}

interface ChatState {
  sessions: Record<string, ChatSession>;
  /** Copilot CLI の有無 (null=未確認) */
  available: boolean | null;
  availableError: string;
  createChat: (targetDir: string) => string;
  send: (chatId: string, text: string) => void;
  cancel: (chatId: string) => void;
  dispose: (chatId: string) => void;
  /** イベント受信: 応答チャンク追記 */
  appendChunk: (chatId: string, chunk: string) => void;
  /** イベント受信: 応答完了 */
  finish: (chatId: string, ok: boolean, canceled: boolean, error: string | null) => void;
}

let nextChatId = 1;
let nextMsgId = 1;
const newMsgId = () => `msg-${nextMsgId++}`;

export const useChatStore = create<ChatState>((set, get) => {
  const patch = (chatId: string, p: Partial<ChatSession>) =>
    set((s) => {
      const session = s.sessions[chatId];
      if (!session) return s;
      return { sessions: { ...s.sessions, [chatId]: { ...session, ...p } } };
    });

  return {
    sessions: {},
    available: null,
    availableError: "",

    createChat: (targetDir) => {
      const chatId = `chat-${nextChatId++}`;
      const session: ChatSession = {
        chatId,
        sessionId: crypto.randomUUID(),
        targetDir,
        isUnc: targetDir.startsWith("\\\\"),
        messages: [],
        running: false,
        started: false,
      };
      set((s) => ({ sessions: { ...s.sessions, [chatId]: session } }));
      // CLIの有無を確認 (成功するまでは新規チャットのたびに再確認。設定変更後のリトライを兼ねる)
      if (get().available !== true) {
        copilotCheck(useSettingsStore.getState().copilotPath)
          .then(() => set({ available: true, availableError: "" }))
          .catch((e) => set({ available: false, availableError: String(e) }));
      }
      return chatId;
    },

    send: (chatId, text) => {
      const session = get().sessions[chatId];
      if (!session || session.running || !text.trim()) return;
      const user: ChatMessage = { id: newMsgId(), role: "user", text };
      const assistant: ChatMessage = { id: newMsgId(), role: "assistant", text: "" };
      patch(chatId, { messages: [...session.messages, user, assistant], running: true });

      // UNCフォルダは初回メッセージに対象パスを添えて教える (cwdにできないため)
      const prompt =
        !session.started && session.isUnc
          ? `${ja.chat.uncContext(session.targetDir)}\n\n${text}`
          : text;
      const settings = useSettingsStore.getState();
      copilotSend(
        chatId,
        session.sessionId,
        prompt,
        session.targetDir,
        !session.started,
        settings.copilotModel,
        settings.copilotPath,
      ).catch(
        (e) => {
          const s = get().sessions[chatId];
          if (!s) return;
          const messages = s.messages.map((m) =>
            m.id === assistant.id ? { ...m, text: String(e), error: true } : m,
          );
          patch(chatId, { messages, running: false });
        },
      );
      patch(chatId, { started: true });
    },

    cancel: (chatId) => {
      void copilotCancel(chatId);
    },

    dispose: (chatId) => {
      const session = get().sessions[chatId];
      if (!session) return;
      if (session.running) void copilotCancel(chatId);
      set((s) => {
        const sessions = { ...s.sessions };
        delete sessions[chatId];
        return { sessions };
      });
    },

    appendChunk: (chatId, chunk) => {
      const session = get().sessions[chatId];
      if (!session) return;
      const messages = [...session.messages];
      const last = messages[messages.length - 1];
      if (!last || last.role !== "assistant") return;
      messages[messages.length - 1] = { ...last, text: last.text + chunk };
      patch(chatId, { messages });
    },

    finish: (chatId, ok, canceled, error) => {
      const session = get().sessions[chatId];
      if (!session) return;
      const messages = [...session.messages];
      const last = messages[messages.length - 1];
      if (last && last.role === "assistant") {
        if (canceled) {
          messages[messages.length - 1] = {
            ...last,
            text: last.text ? `${last.text}\n\n${ja.chat.canceled}` : ja.chat.canceled,
          };
        } else if (!ok) {
          messages[messages.length - 1] = {
            ...last,
            text: last.text || error || ja.chat.failed,
            error: true,
          };
        }
      }
      patch(chatId, { messages, running: false });
    },
  };
});
