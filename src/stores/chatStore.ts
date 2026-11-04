import { create } from "zustand";
import { ja } from "../i18n/ja";
import { copilotCancel, copilotCheck, copilotSend } from "../ipc/commands";
import { useSettingsStore } from "./settingsStore";
import { useTaskStore } from "./taskStore";

export interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  text: string;
  /** エラー表示用 (assistantのみ) */
  error?: boolean;
  /** 添付ファイルのパス (userのみ。プロンプトにはパスとして渡される) */
  attachments?: string[];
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
  /** 対象フォルダが変わったので次のメッセージに案内を添える */
  pendingDirNote?: boolean;
  /** 送信待ちの添付ファイル (📎ボタン / ペインからのD&Dで追加) */
  pendingAttachments: string[];
}

interface ChatState {
  sessions: Record<string, ChatSession>;
  /** Copilot CLI の有無 (null=未確認) */
  available: boolean | null;
  availableError: string;
  createChat: (targetDir: string) => string;
  /** チャットの対象フォルダを変更する (次回送信の作業ディレクトリ + 文脈への案内) */
  changeTargetDir: (chatId: string, dir: string) => void;
  send: (chatId: string, text: string) => void;
  /** 添付候補を追加する (重複は無視) */
  addAttachments: (chatId: string, paths: string[]) => void;
  removeAttachment: (chatId: string, path: string) => void;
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
        pendingAttachments: [],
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

    changeTargetDir: (chatId, dir) => {
      const session = get().sessions[chatId];
      if (!session || !dir || session.targetDir === dir) return;
      patch(chatId, {
        targetDir: dir,
        isUnc: dir.startsWith("\\\\"),
        // 会話が始まっていれば変更をCopilotにも伝える (未開始なら初回送信の処理に任せる)
        pendingDirNote: session.started,
      });
    },

    addAttachments: (chatId, paths) => {
      const session = get().sessions[chatId];
      if (!session) return;
      const merged = [
        ...session.pendingAttachments,
        ...paths.filter((p) => !session.pendingAttachments.includes(p)),
      ];
      patch(chatId, { pendingAttachments: merged });
    },

    removeAttachment: (chatId, path) => {
      const session = get().sessions[chatId];
      if (!session) return;
      patch(chatId, {
        pendingAttachments: session.pendingAttachments.filter((p) => p !== path),
      });
    },

    send: (chatId, text) => {
      const session = get().sessions[chatId];
      if (!session || session.running || !text.trim()) return;
      const attachments = session.pendingAttachments;
      const user: ChatMessage = {
        id: newMsgId(),
        role: "user",
        text,
        attachments: attachments.length ? attachments : undefined,
      };
      const assistant: ChatMessage = { id: newMsgId(), role: "assistant", text: "" };
      patch(chatId, {
        messages: [...session.messages, user, assistant],
        running: true,
        pendingAttachments: [],
      });

      const settings = useSettingsStore.getState();
      // CLIの起動フォルダ: 固定なら設定のフォルダ (空=ユーザーフォルダ)、追従なら対象フォルダ
      const fixedCwd = settings.copilotCwdMode !== "target";
      const cwd = fixedCwd ? settings.copilotFixedDir : session.targetDir;

      // 初回や対象フォルダ変更後は、本文の前にコンテキストを添える
      const parts: string[] = [];
      // 作業途中のつぶやきが英語で混ざらないよう、言語の指定は初回に伝える
      if (!session.started) parts.push(ja.chat.langNote);
      // cwdが対象フォルダと異なる (UNC / 固定起動) 場合は対象パスを明示。フォルダ変更後も案内する
      const cwdDiffers = session.isUnc || fixedCwd;
      if (session.pendingDirNote || (!session.started && cwdDiffers && session.targetDir)) {
        parts.push(
          session.isUnc
            ? ja.chat.uncContext(session.targetDir)
            : session.started
              ? ja.chat.dirChanged(session.targetDir)
              : ja.chat.fixedCwdContext(session.targetDir),
        );
      }
      // タスク管理の案内 (tasks.json の場所と形式) は初回のみ
      if (!session.started) {
        const taskPath = useTaskStore.getState().filePath;
        if (taskPath) parts.push(ja.chat.taskContext(taskPath));
      }
      parts.push(text);
      if (attachments.length) {
        parts.push(`${ja.chat.attachNote}\n${attachments.map((p) => `- ${p}`).join("\n")}`);
      }
      const prompt = parts.join("\n\n");
      copilotSend(
        chatId,
        session.sessionId,
        prompt,
        cwd,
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
      patch(chatId, { started: true, pendingDirNote: false });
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
      // Copilotがチャット経由でタスクを書き換えた可能性があるので読み直す
      void useTaskStore.getState().reload();
    },
  };
});
