import { create } from "zustand";
import { ja } from "../i18n/ja";
import {
  copilotAcpCancel,
  copilotAcpPrompt,
  copilotAcpStart,
  copilotAcpStop,
  copilotCheck,
} from "../ipc/commands";
import type { CopilotCommand } from "../ipc/events";
import { refreshUserThemesFromChat } from "../themes/applyTheme";
import { useChatHistoryStore, type ChatHistoryEntry } from "./chatHistoryStore";
import { useSettingsStore } from "./settingsStore";
import { useSkillsStore } from "./skillsStore";
import { useScrapStore } from "./scrapStore";
import { useTaskStore } from "./taskStore";
import { useTempPathsStore } from "./tempPathsStore";

export interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  text: string;
  /** エラー表示用 (assistantのみ) */
  error?: boolean;
  /** 添付ファイルのパス (userのみ。画像はプロンプトに画像ブロックとして、他はパスとして渡される) */
  attachments?: string[];
  /** 応答が終わった時刻 (assistantのみ。「回答完了 hh:mm」の表示用) */
  doneAt?: number;
  /** ユーザーが停止した応答 (assistantのみ) */
  canceled?: boolean;
}

export interface ChatSession {
  chatId: string;
  /** Copilot CLI 側のセッションID (ACPの session/new で採番。履歴の復元時は過去のID) */
  sessionId: string;
  /** チャットの対象フォルダ (= CLIの作業ディレクトリ) */
  targetDir: string;
  /** UNCパス (Copilot自体はホームで起動し、パスをコンテキストとして渡す) */
  isUnc: boolean;
  messages: ChatMessage[];
  running: boolean;
  /** 常駐プロセスを起動中 (初回送信時) */
  starting: boolean;
  /** 常駐プロセスが起動済みか */
  started: boolean;
  /** 初回の文脈 (言語・タスク案内) を送信済みか */
  contextSent: boolean;
  /** 実行中のツール名など (応答待ち中の表示) */
  status: string;
  /** このチャットの起動時に使ったモデル */
  model: string;
  /** 履歴から復元したチャットか (Copilot側の session/load で文脈を戻す) */
  restored: boolean;
  createdAt: string;
  /** 対象フォルダが変わったので次のメッセージに案内を添える */
  pendingDirNote?: boolean;
  /** 送信待ちの添付ファイル (📎ボタン / ペインからのD&D / 画像の貼り付け) */
  pendingAttachments: string[];
  /** 入力欄の下書き (タブを切り替えて ChatView が外れても消えないようセッション側に持つ) */
  draft: string;
  /** Copilot が広告するスラッシュコマンド (起動後に届く。スキルも含む)。入力欄の「/」候補に使う */
  commands: CopilotCommand[];
}

interface ChatState {
  sessions: Record<string, ChatSession>;
  /** Copilot CLI の有無 (null=未確認) */
  available: boolean | null;
  availableError: string;
  /** 新しいチャットを作る。restore を渡すと履歴から復元する */
  createChat: (targetDir: string, restore?: ChatHistoryEntry) => string;
  /** チャットの対象フォルダを変更する (文脈への案内。プロセスのcwdは変わらないのでパスで伝える) */
  changeTargetDir: (chatId: string, dir: string) => void;
  send: (chatId: string, text: string) => void;
  /** 添付候補を追加する (重複は無視) */
  addAttachments: (chatId: string, paths: string[]) => void;
  removeAttachment: (chatId: string, path: string) => void;
  setDraft: (chatId: string, text: string) => void;
  cancel: (chatId: string) => void;
  dispose: (chatId: string) => void;
  /** イベント受信: 応答チャンク追記 */
  appendChunk: (chatId: string, chunk: string) => void;
  /** イベント受信: ツール実行などの状態 (空 = 解除) */
  setStatus: (chatId: string, status: string) => void;
  /** イベント受信: 使えるスラッシュコマンド一覧 */
  setCommands: (chatId: string, commands: CopilotCommand[]) => void;
  /** イベント受信: 応答完了 */
  finish: (chatId: string, ok: boolean, canceled: boolean, error: string | null) => void;
}

let nextChatId = 1;
let nextMsgId = 1;
const newMsgId = () => `msg-${nextMsgId++}`;

/** プロンプトに画像ブロックとして渡す拡張子 */
export const isImagePath = (p: string) => /\.(png|jpe?g|gif|webp)$/i.test(p);

/** 履歴のタイトル = 最初の質問の1行目 */
function titleOf(messages: ChatMessage[]): string {
  const first = messages.find((m) => m.role === "user")?.text ?? "";
  const line = first.split("\n").find((l) => l.trim()) ?? "";
  return line.length > 40 ? `${line.slice(0, 40)}…` : line;
}

/** 先頭が `/スキル名` のメッセージか (Copilot がプロンプト先頭のスラッシュコマンドをネイティブに展開する) */
export const isSlashCommand = (text: string) => /^\/[^\s/\\]+/.test(text.trimStart());

export const useChatStore = create<ChatState>((set, get) => {
  const patch = (chatId: string, p: Partial<ChatSession>) =>
    set((s) => {
      const session = s.sessions[chatId];
      if (!session) return s;
      return { sessions: { ...s.sessions, [chatId]: { ...session, ...p } } };
    });

  /** 最後の応答メッセージをエラーにして停止状態へ */
  const failLast = (chatId: string, error: string) => {
    const s = get().sessions[chatId];
    if (!s) return;
    const messages = [...s.messages];
    const last = messages[messages.length - 1];
    if (last && last.role === "assistant") {
      messages[messages.length - 1] = { ...last, text: last.text || error, error: true };
    }
    patch(chatId, { messages, running: false, starting: false, status: "" });
  };

  /** 履歴へ保存 (セッションIDが決まってから) */
  const saveHistory = (chatId: string) => {
    const s = get().sessions[chatId];
    if (!s || !s.sessionId || s.messages.length === 0) return;
    const history = useChatHistoryStore.getState();
    const prev = history.entries.find((e) => e.id === s.sessionId);
    history.upsert({
      id: s.sessionId,
      sessionId: s.sessionId,
      title: titleOf(s.messages) || prev?.title || "",
      targetDir: s.targetDir,
      model: s.model,
      createdAt: prev?.createdAt || s.createdAt,
      updatedAt: new Date().toISOString(),
      // 応答途中のテキストもそのまま残す (次回表示用)
      messages: s.messages,
    });
  };

  /** 常駐プロセスを起動する (未起動のときだけ)。復元チャットは過去セッションを load する */
  const ensureStarted = async (chatId: string): Promise<boolean> => {
    const s = get().sessions[chatId];
    if (!s) return false;
    if (s.started) return true;
    const settings = useSettingsStore.getState();
    patch(chatId, { starting: true, model: settings.copilotModel });
    const start = (resume?: string) =>
      copilotAcpStart(chatId, s.targetDir, settings.copilotModel, settings.copilotPath, resume);
    try {
      let res;
      let restored = s.restored;
      if (s.restored && s.sessionId) {
        try {
          res = await start(s.sessionId);
        } catch {
          // 過去セッションが消えていたら新規セッションで続ける (表示上の履歴はそのまま)
          res = await start();
          restored = false;
        }
      } else {
        res = await start();
      }
      if (!get().sessions[chatId]) {
        // 起動待ちの間にタブが閉じられた
        void copilotAcpStop(chatId);
        return false;
      }
      patch(chatId, {
        sessionId: res.sessionId,
        started: true,
        starting: false,
        restored,
        // 復元できたチャットは初回の文脈を送信済みとみなす
        contextSent: restored,
      });
      if (res.models.length) settings.update({ copilotModelList: res.models });
      set({ available: true, availableError: "" });
      return true;
    } catch (e) {
      failLast(chatId, String(e));
      return false;
    }
  };

  return {
    sessions: {},
    available: null,
    availableError: "",

    createChat: (targetDir, restore) => {
      const chatId = `chat-${nextChatId++}`;
      const session: ChatSession = {
        chatId,
        sessionId: restore?.sessionId ?? "",
        targetDir,
        isUnc: targetDir.startsWith("\\\\"),
        messages: restore ? restore.messages.map((m) => ({ ...m, id: newMsgId() })) : [],
        running: false,
        starting: false,
        started: false,
        contextSent: false,
        status: "",
        model: restore?.model ?? "",
        restored: !!restore,
        createdAt: restore?.createdAt || new Date().toISOString(),
        pendingAttachments: [],
        draft: "",
        commands: [],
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
        // 起動済みならcwdは変わらないので、パスを文脈として伝える (未起動なら新しいcwdで起動される)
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

    setDraft: (chatId, text) => {
      if (get().sessions[chatId]) patch(chatId, { draft: text });
    },

    send: (chatId, text) => {
      const session = get().sessions[chatId];
      if (!session || session.running || session.starting) return;
      if (!text.trim() && session.pendingAttachments.length === 0) return;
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
        status: "",
        pendingAttachments: [],
      });

      void (async () => {
        if (!(await ensureStarted(chatId))) return;
        const s = get().sessions[chatId];
        if (!s) return;

        // 初回や対象フォルダ変更後は、本文の前にコンテキストを添える
        const parts: string[] = [];
        // 作業途中のつぶやきが英語で混ざらないよう、言語の指定は初回に伝える
        if (!s.contextSent) parts.push(ja.chat.langNote);
        // UNCフォルダはcwdにできないため対象パスを明示。フォルダ変更後も案内する
        if (s.pendingDirNote || (!s.contextSent && s.isUnc)) {
          parts.push(
            s.isUnc ? ja.chat.uncContext(s.targetDir) : ja.chat.dirChanged(s.targetDir),
          );
        }
        // タスク/作業セットの案内 (操作はスキルのスクリプトで行う) は初回のみ
        if (!s.contextSent) {
          await useSkillsStore.getState().ensureLoaded();
          const skills = useSkillsStore.getState().root;
          const taskPath = useTaskStore.getState().filePath;
          if (taskPath && skills) {
            parts.push(ja.chat.taskContext(taskPath, `${skills}\\nexfold-tasks`));
          }
          const tempPath = useTempPathsStore.getState().filePath;
          if (tempPath && skills) {
            parts.push(ja.chat.tempPathsContext(tempPath, `${skills}\\nexfold-temp-paths`));
          }
          const scrapPath = useScrapStore.getState().filePath;
          if (scrapPath && skills) {
            parts.push(ja.chat.scrapsContext(scrapPath, `${skills}\\nexfold-scraps`));
          }
        }
        // 「/スキル名 指示」は Copilot がプロンプト先頭にあるときだけネイティブに展開する
        // (後ろにあるとスキルを探すツール呼び出しが1往復増える) ので、文脈の案内より前に置く
        if (isSlashCommand(text)) parts.unshift(text.trimStart());
        else parts.push(text);
        const images = attachments.filter(isImagePath);
        const files = attachments.filter((p) => !isImagePath(p));
        if (files.length) {
          parts.push(`${ja.chat.attachNote}\n${files.map((p) => `- ${p}`).join("\n")}`);
        }
        if (images.length) {
          parts.push(ja.chat.imageNote(images.length));
        }
        patch(chatId, { contextSent: true, pendingDirNote: false });
        try {
          await copilotAcpPrompt(chatId, parts.join("\n\n"), images);
        } catch (e) {
          failLast(chatId, String(e));
          return;
        }
        saveHistory(chatId);
      })();
    },

    cancel: (chatId) => {
      void copilotAcpCancel(chatId);
    },

    dispose: (chatId) => {
      const session = get().sessions[chatId];
      if (!session) return;
      if (session.started || session.starting) void copilotAcpStop(chatId);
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
      patch(chatId, { messages, status: "" });
    },

    setStatus: (chatId, status) => {
      if (get().sessions[chatId]) patch(chatId, { status });
    },

    setCommands: (chatId, commands) => {
      if (get().sessions[chatId]) patch(chatId, { commands });
    },

    finish: (chatId, ok, canceled, error) => {
      const session = get().sessions[chatId];
      if (!session) return;
      const messages = [...session.messages];
      const last = messages[messages.length - 1];
      if (last && last.role === "assistant") {
        if (canceled) {
          // CLIが末尾に流してくる "Info: Operation cancelled by user" は自前の表示と重複するので落とす
          const text = last.text.replace(/\n?-? ?Info: Operation cancelled by user\s*$/i, "").trimEnd();
          messages[messages.length - 1] = {
            ...last,
            text: text ? `${text}\n\n${ja.chat.canceled}` : ja.chat.canceled,
            doneAt: Date.now(),
            canceled: true,
          };
        } else if (!ok) {
          messages[messages.length - 1] = {
            ...last,
            text: last.text || error || ja.chat.failed,
            error: true,
          };
        } else {
          messages[messages.length - 1] = { ...last, doneAt: Date.now() };
        }
      }
      patch(chatId, { messages, running: false, status: "" });
      saveHistory(chatId);
      // Copilotがチャット経由でタスク/作業セット/テーマを書き換えた可能性があるので読み直す
      void useTaskStore.getState().reload();
      void useTempPathsStore.getState().reload();
      void refreshUserThemesFromChat();
    },
  };
});
