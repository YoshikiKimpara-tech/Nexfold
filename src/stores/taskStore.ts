import { create } from "zustand";
import { appConfigDir, join } from "@tauri-apps/api/path";
import { readTextFile, writeTextFile } from "../ipc/commands";

/** タスク1件。tasks.json にそのまま保存される (Copilotも同じファイルを読み書きする) */
export interface TaskItem {
  id: string;
  /** 1行のタイトル (一覧に出るのはこれだけ) */
  title: string;
  /** メモ・詳細 (複数行OK。なし = 空文字)。一覧ではタイトルをクリックすると開く */
  note: string;
  /** 期限 YYYY-MM-DD (なし = 空文字) */
  due: string;
  done: boolean;
  /** 登録日時 (ISO) */
  createdAt: string;
}

interface TaskState {
  tasks: TaskItem[];
  /** tasks.json の絶対パス (Copilotへの案内文にも使う。load完了まで空) */
  filePath: string;
  loaded: boolean;
  load: () => Promise<void>;
  /** ファイルから読み直す (Copilotがチャット経由で書き換えた後の反映用) */
  reload: () => Promise<void>;
  add: (title: string, note: string, due: string) => void;
  /** タイトル・メモ・期限を書き換える (タイトルが空なら何もしない) */
  update: (id: string, title: string, note: string, due: string) => void;
  toggle: (id: string) => void;
  remove: (id: string) => void;
}

/** Copilotが書いたJSONも受け入れられるよう、型を強制しつつ不正な行は捨てる */
function sanitize(raw: unknown): TaskItem[] {
  if (!Array.isArray(raw)) return [];
  const out: TaskItem[] = [];
  for (const t of raw) {
    if (!t || typeof t !== "object") continue;
    const o = t as Record<string, unknown>;
    const rawTitle = typeof o.title === "string" ? o.title.replace(/\r\n?/g, "\n").trim() : "";
    if (!rawTitle) continue;
    let note = typeof o.note === "string" ? o.note.replace(/\r\n?/g, "\n").trim() : "";
    // タイトルに改行が入っていたら (旧データ / Copilotが複数行で書いた場合) 1行目だけをタイトルにし、残りはメモへ
    let title = rawTitle;
    const nl = rawTitle.indexOf("\n");
    if (nl >= 0) {
      title = rawTitle.slice(0, nl).trim();
      const rest = rawTitle.slice(nl + 1).trim();
      if (rest) note = note ? `${rest}\n${note}` : rest;
    }
    out.push({
      id: typeof o.id === "string" && o.id ? o.id : crypto.randomUUID(),
      title,
      note,
      due: typeof o.due === "string" ? o.due : "",
      done: o.done === true,
      createdAt: typeof o.createdAt === "string" ? o.createdAt : new Date().toISOString(),
    });
  }
  return out;
}

/** 未完了→期限昇順(なしは後ろ)→作成順 で並べる */
export function sortTasks(tasks: TaskItem[]): TaskItem[] {
  return [...tasks].sort((a, b) => {
    if (a.done !== b.done) return a.done ? 1 : -1;
    if (a.due !== b.due) {
      if (!a.due) return 1;
      if (!b.due) return -1;
      return a.due < b.due ? -1 : 1;
    }
    return a.createdAt < b.createdAt ? -1 : 1;
  });
}

/** タイトルは1行に潰す */
const normTitle = (title: string) => title.replace(/\s+/g, " ").trim();
/** メモは複数行OK。改行コードは LF に揃える */
const normNote = (note: string) => note.replace(/\r\n?/g, "\n").trim();

export const useTaskStore = create<TaskState>((set, get) => {
  const save = (tasks: TaskItem[]) => {
    set({ tasks });
    const path = get().filePath;
    if (path) void writeTextFile(path, JSON.stringify(tasks, null, 2)).catch(() => {});
  };

  return {
    tasks: [],
    filePath: "",
    loaded: false,

    load: async () => {
      try {
        const path = await join(await appConfigDir(), "tasks.json");
        set({ filePath: path });
      } catch {
        // パス解決に失敗したらタスク機能は無効のまま
      }
      await get().reload();
      set({ loaded: true });
    },

    reload: async () => {
      const path = get().filePath;
      if (!path) return;
      try {
        const text = await readTextFile(path);
        set({ tasks: sanitize(JSON.parse(text)) });
      } catch {
        // ファイルなし/壊れている → 空扱い (手動保存時に作り直される)
      }
    },

    add: (title, note, due) => {
      const t = normTitle(title);
      if (!t) return;
      save([
        ...get().tasks,
        {
          id: crypto.randomUUID(),
          title: t,
          note: normNote(note),
          due,
          done: false,
          createdAt: new Date().toISOString(),
        },
      ]);
    },

    update: (id, title, note, due) => {
      const t = normTitle(title);
      if (!t) return;
      save(
        get().tasks.map((x) => (x.id === id ? { ...x, title: t, note: normNote(note), due } : x)),
      );
    },

    toggle: (id) => {
      save(get().tasks.map((t) => (t.id === id ? { ...t, done: !t.done } : t)));
    },

    remove: (id) => {
      save(get().tasks.filter((t) => t.id !== id));
    },
  };
});
