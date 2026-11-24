import { create } from "zustand";
import { secretsLoad, secretsSave } from "../ipc/commands";

/** サービス内の1組の ID / パスワード (1つのサービスに複数アカウントがあることも多いので配列にしている) */
export interface AccountEntry {
  id: string;
  /** 見出し (「本垢」「仕事用」など。空でもよい) */
  label: string;
  loginId: string;
  password: string;
}

/** サービス1件 = 画面のカード1枚 */
export interface AccountService {
  id: string;
  /** サービス名 (Google、Amazon…) */
  name: string;
  /** ログインページなどの URL (空可) */
  url: string;
  /** メモ (秘密の質問、2段階認証の控え場所など。本文は暗号化ファイルの中なので何を書いてもよい) */
  note: string;
  entries: AccountEntry[];
  createdAt: string;
  updatedAt: string;
}

/** 保存ファイルの中身 (暗号化前の JSON) */
interface AccountsFile {
  version: 1;
  services: AccountService[];
}

interface AccountState {
  services: AccountService[];
  loaded: boolean;
  /** 読み込みに失敗した理由 (別ユーザーのデータ等)。null なら正常 */
  loadError: string | null;
  load: () => Promise<void>;
  /** 追加。id / 日時はここで付ける */
  add: (draft: ServiceDraft) => Promise<AccountService>;
  update: (id: string, draft: ServiceDraft) => Promise<void>;
  remove: (id: string) => Promise<void>;
  /** 平文 JSON として書き出す内容を返す (保存先の選択は画面側)。 */
  exportJson: () => string;
  /** 書き出した JSON を取り込む。同じ id は上書き、無いものは追加。取り込んだ件数を返す */
  importJson: (text: string) => Promise<number>;
}

/** 入力フォームの内容 (id / 日時以外) */
export interface ServiceDraft {
  name: string;
  url: string;
  note: string;
  entries: AccountEntry[];
}

const newId = () => crypto.randomUUID();

/** 空の1組 */
export function emptyEntry(): AccountEntry {
  return { id: newId(), label: "", loginId: "", password: "" };
}

/** 読んだ JSON の型を強制し、壊れている行は捨てる */
function sanitize(raw: unknown): AccountService[] {
  const root = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const list = Array.isArray(root.services) ? root.services : Array.isArray(raw) ? raw : [];
  const str = (v: unknown) => (typeof v === "string" ? v : "");
  const out: AccountService[] = [];
  for (const s of list) {
    if (!s || typeof s !== "object") continue;
    const o = s as Record<string, unknown>;
    const entries: AccountEntry[] = Array.isArray(o.entries)
      ? o.entries
          .filter((e): e is Record<string, unknown> => !!e && typeof e === "object")
          .map((e) => ({
            id: str(e.id) || newId(),
            label: str(e.label),
            loginId: str(e.loginId),
            password: str(e.password),
          }))
      : [];
    const name = str(o.name).trim();
    if (!name && entries.length === 0) continue;
    const now = new Date().toISOString();
    out.push({
      id: str(o.id) || newId(),
      name: name || "(名前なし)",
      url: str(o.url).trim(),
      note: str(o.note),
      entries,
      createdAt: str(o.createdAt) || now,
      updatedAt: str(o.updatedAt) || now,
    });
  }
  return out;
}

/** 名前順 (日本語も自然に並ぶように localeCompare) */
export function sortServices(items: AccountService[]): AccountService[] {
  return [...items].sort((a, b) => a.name.localeCompare(b.name, "ja", { sensitivity: "base", numeric: true }));
}

/** フォームの内容を保存用に整える (空の組は捨てる) */
function cleanDraft(d: ServiceDraft): ServiceDraft {
  return {
    name: d.name.trim(),
    url: d.url.trim(),
    note: d.note.replace(/\r\n?/g, "\n").trimEnd(),
    entries: d.entries
      .map((e) => ({ ...e, label: e.label.trim(), loginId: e.loginId.trim() }))
      .filter((e) => e.loginId || e.password || e.label),
  };
}

export const useAccountStore = create<AccountState>((set, get) => {
  const persist = async (services: AccountService[]) => {
    set({ services });
    const file: AccountsFile = { version: 1, services };
    await secretsSave(JSON.stringify(file));
  };

  return {
    services: [],
    loaded: false,
    loadError: null,

    load: async () => {
      try {
        const text = await secretsLoad();
        set({ services: text ? sanitize(JSON.parse(text)) : [], loadError: null, loaded: true });
      } catch (err) {
        // 復号できない (別ユーザー / 別 PC のファイル) ときは空で開くが、上書き保存して消さないよう loadError を立てる
        set({ services: [], loadError: String(err), loaded: true });
      }
    },

    add: async (draft) => {
      const d = cleanDraft(draft);
      const now = new Date().toISOString();
      const svc: AccountService = { id: newId(), ...d, createdAt: now, updatedAt: now };
      await persist([...get().services, svc]);
      return svc;
    },

    update: async (id, draft) => {
      const d = cleanDraft(draft);
      const now = new Date().toISOString();
      await persist(get().services.map((s) => (s.id === id ? { ...s, ...d, updatedAt: now } : s)));
    },

    remove: async (id) => {
      await persist(get().services.filter((s) => s.id !== id));
    },

    exportJson: () => {
      const file: AccountsFile = { version: 1, services: get().services };
      return JSON.stringify(file, null, 2);
    },

    importJson: async (text) => {
      const incoming = sanitize(JSON.parse(text));
      if (incoming.length === 0) return 0;
      const byId = new Map(get().services.map((s) => [s.id, s]));
      for (const s of incoming) byId.set(s.id, s);
      await persist([...byId.values()]);
      return incoming.length;
    },
  };
});

const PW_LETTERS = "abcdefghijkmnopqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ"; // l / I / O は紛らわしいので除く
const PW_DIGITS = "23456789";
const PW_SYMBOLS = "!@#$%&*-_=+?";

/** ランダムなパスワード。英字・数字 (・記号) を必ず1文字以上含む */
export function generatePassword(length = 16, symbols = true): string {
  const pool = PW_LETTERS + PW_DIGITS + (symbols ? PW_SYMBOLS : "");
  const pick = (chars: string) => chars[crypto.getRandomValues(new Uint32Array(1))[0] % chars.length];
  for (;;) {
    let out = "";
    for (let i = 0; i < length; i++) out += pick(pool);
    const ok =
      /[a-zA-Z]/.test(out) && /[0-9]/.test(out) && (!symbols || [...PW_SYMBOLS].some((c) => out.includes(c)));
    if (ok) return out;
  }
}
