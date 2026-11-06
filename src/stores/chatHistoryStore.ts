import { create } from "zustand";
import { appConfigDir, join } from "@tauri-apps/api/path";
import { chatHistoryPurge, readTextFile, writeTextFile } from "../ipc/commands";
import type { ChatMessage } from "./chatStore";
import { useFileOpsStore } from "./fileOpsStore";

/** 保存される過去チャット1件。Copilot側のセッション (sessionId) と対応し、再開時は session/load で文脈を戻す */
export interface ChatHistoryEntry {
  /** = Copilot のセッションID */
  id: string;
  sessionId: string;
  /** 最初の質問の1行目 */
  title: string;
  targetDir: string;
  model: string;
  createdAt: string;
  updatedAt: string;
  messages: ChatMessage[];
}

interface ChatHistoryState {
  entries: ChatHistoryEntry[];
  filePath: string;
  loaded: boolean;
  load: () => Promise<void>;
  upsert: (entry: ChatHistoryEntry) => void;
  remove: (id: string) => void;
  clear: () => void;
}

/** 保持する件数の上限 (古いものから消える) */
const MAX_ENTRIES = 50;

function sanitize(raw: unknown): ChatHistoryEntry[] {
  if (!Array.isArray(raw)) return [];
  const out: ChatHistoryEntry[] = [];
  for (const e of raw) {
    if (!e || typeof e !== "object") continue;
    const o = e as Record<string, unknown>;
    if (typeof o.id !== "string" || typeof o.sessionId !== "string") continue;
    if (!Array.isArray(o.messages)) continue;
    out.push({
      id: o.id,
      sessionId: o.sessionId,
      title: typeof o.title === "string" ? o.title : "",
      targetDir: typeof o.targetDir === "string" ? o.targetDir : "",
      model: typeof o.model === "string" ? o.model : "",
      createdAt: typeof o.createdAt === "string" ? o.createdAt : "",
      updatedAt: typeof o.updatedAt === "string" ? o.updatedAt : "",
      messages: o.messages as ChatMessage[],
    });
  }
  return out;
}

let saveTimer: ReturnType<typeof setTimeout> | null = null;

/** 履歴を消すときは Copilot CLI 側の会話データと貼り付け画像も物理削除する (失敗はステータスバーに) */
function purge(entries: ChatHistoryEntry[]) {
  if (entries.length === 0) return;
  const sessionIds = entries.map((e) => e.sessionId);
  const files = entries.flatMap((e) => e.messages.flatMap((m) => m.attachments ?? []));
  void chatHistoryPurge(sessionIds, files).catch((err) =>
    useFileOpsStore.getState().finishOp("", String(err)),
  );
}

export const useChatHistoryStore = create<ChatHistoryState>((set, get) => {
  const persist = (entries: ChatHistoryEntry[]) => {
    set({ entries });
    const path = get().filePath;
    if (!path) return;
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      void writeTextFile(path, JSON.stringify(entries)).catch(() => {});
    }, 300);
  };

  return {
    entries: [],
    filePath: "",
    loaded: false,

    load: async () => {
      try {
        const path = await join(await appConfigDir(), "chat-history.json");
        set({ filePath: path });
        const text = await readTextFile(path).catch(() => "");
        const entries = text.trim() ? sanitize(JSON.parse(text)) : [];
        set({ entries, loaded: true });
      } catch {
        set({ loaded: true });
      }
    },

    upsert: (entry) => {
      const rest = get().entries.filter((e) => e.id !== entry.id);
      // 新しい順に並べ、上限を超えた古いものは落とす
      persist([entry, ...rest].slice(0, MAX_ENTRIES));
    },

    remove: (id) => {
      const target = get().entries.filter((e) => e.id === id);
      purge(target);
      persist(get().entries.filter((e) => e.id !== id));
    },

    clear: () => {
      purge(get().entries);
      persist([]);
    },
  };
});
