import { create } from "zustand";
import { appConfigDir, join } from "@tauri-apps/api/path";
import { convertFileSrc } from "@tauri-apps/api/core";
import {
  copyFile,
  deleteToTrash,
  getClipboardFiles,
  getClipboardText,
  readTextFile,
  saveClipboardImagePng,
  writeFileBase64,
  writeTextFile,
} from "../ipc/commands";

/** スクラップ1件。scraps/scraps.json にそのまま保存される (Copilot のスキルも同じファイルを読み書きする) */
export interface ScrapItem {
  id: string;
  /** 投稿日時 (ISO) */
  createdAt: string;
  /** 本文 (複数行OK。画像やパスだけなら空文字) */
  text: string;
  /** 添付画像のファイル名 (scraps/attachments/ 内。PNG) */
  images: string[];
  /** 貼ったファイル・フォルダのフルパス */
  paths: string[];
  pinned: boolean;
}

interface ScrapState {
  items: ScrapItem[];
  /** scraps.json の絶対パス (load完了まで空) */
  filePath: string;
  /** 添付画像フォルダの絶対パス */
  attachmentsDir: string;
  loaded: boolean;
  load: () => Promise<void>;
  /** ファイルから読み直す (Copilotがチャット経由で書き換えた後の反映用) */
  reload: () => Promise<void>;
  /** 追加。本文・画像・パスのどれかがあれば登録する。images は attachments 内のファイル名 */
  add: (text: string, images?: string[], paths?: string[]) => ScrapItem | null;
  /**
   * パスの一覧のうち画像ファイル (png/jpg/gif/webp/bmp) は attachments にコピーして添付画像にし、残りはパスのまま返す。
   * ドロップ・コピペ・右クリックのどこから来ても、画像はサムネイル表示に揃えるため
   */
  importPaths: (paths: string[]) => Promise<{ images: string[]; paths: string[] }>;
  /** importPaths してから add する (画像ファイルはサムネイル、それ以外はパスのチップ) */
  addPaths: (text: string, paths: string[]) => Promise<ScrapItem | null>;
  /** 本文の書き換え (画像もパスも無い項目を空文字にはしない) */
  update: (id: string, text: string) => void;
  /** 削除。添付画像はごみ箱へ */
  remove: (id: string) => void;
  togglePin: (id: string) => void;
  /** 貼り付けられた画像 (File) を attachments に PNG/元形式で保存し、ファイル名を返す */
  saveImageFile: (file: File) => Promise<string>;
  /** クリップボードの画像を attachments に PNG で保存してファイル名を返す。画像が無ければ null */
  saveClipboardImage: () => Promise<string | null>;
  /** クリップボードの中身 (画像 → ファイル → テキストの順) をそのまま1件として追加する。何も無ければ null */
  addFromClipboard: () => Promise<"image" | "files" | "text" | null>;
}

/** Copilot が書いた JSON も受け入れられるよう、型を強制しつつ不正な行は捨てる */
function sanitize(raw: unknown): ScrapItem[] {
  if (!Array.isArray(raw)) return [];
  const out: ScrapItem[] = [];
  for (const s of raw) {
    if (!s || typeof s !== "object") continue;
    const o = s as Record<string, unknown>;
    const text = typeof o.text === "string" ? o.text.replace(/\r\n?/g, "\n").trim() : "";
    const strs = (v: unknown) =>
      Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && !!x.trim()) : [];
    const images = strs(o.images);
    const paths = strs(o.paths);
    if (!text && images.length === 0 && paths.length === 0) continue;
    out.push({
      id: typeof o.id === "string" && o.id ? o.id : crypto.randomUUID(),
      createdAt: typeof o.createdAt === "string" ? o.createdAt : new Date().toISOString(),
      text,
      images,
      paths,
      pinned: o.pinned === true,
    });
  }
  return out;
}

/** ピン留めが先、あとは新しい順 */
export function sortScraps(items: ScrapItem[]): ScrapItem[] {
  return [...items].sort((a, b) => {
    if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
    return a.createdAt < b.createdAt ? 1 : -1;
  });
}

/** 添付画像のファイル名の先頭 (ローカル時刻 + 連番)。同じ秒に複数貼っても衝突しない */
function imageStamp(n: number): string {
  const d = new Date();
  const p = (v: number, l = 2) => String(v).padStart(l, "0");
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}-${p(d.getMilliseconds(), 3)}${n ? `-${n}` : ""}`;
}
function imageFileName(ext: string, n: number): string {
  return `${imageStamp(n)}.${ext}`;
}

let imageSeq = 0;

const IMAGE_EXTS = new Set(["png", "jpg", "jpeg", "gif", "webp", "bmp"]);

/** サムネイル表示できる画像ファイルのパスか (拡張子で判定) */
export function isImagePath(p: string): boolean {
  const m = /\.([a-z0-9]{1,5})$/i.exec(p.replace(/[\\/]+$/, ""));
  return !!m && IMAGE_EXTS.has(m[1].toLowerCase());
}

export const useScrapStore = create<ScrapState>((set, get) => {
  const save = (items: ScrapItem[]) => {
    set({ items });
    const path = get().filePath;
    if (path) void writeTextFile(path, JSON.stringify(items, null, 2)).catch(() => {});
  };
  const normText = (t: string) => t.replace(/\r\n?/g, "\n").trim();

  return {
    items: [],
    filePath: "",
    attachmentsDir: "",
    loaded: false,

    load: async () => {
      try {
        const dir = await join(await appConfigDir(), "scraps");
        set({ filePath: await join(dir, "scraps.json"), attachmentsDir: await join(dir, "attachments") });
      } catch {
        // パス解決に失敗したらスクラップ機能は無効のまま
      }
      await get().reload();
      set({ loaded: true });
    },

    reload: async () => {
      const path = get().filePath;
      if (!path) return;
      try {
        const text = await readTextFile(path);
        set({ items: sanitize(JSON.parse(text)) });
      } catch {
        // ファイルなし/壊れている → 空扱い (次の保存で作り直される)
      }
    },

    add: (text, images = [], paths = []) => {
      const t = normText(text);
      const ps = [...new Set(paths.map((p) => p.trim()).filter(Boolean))];
      if (!t && images.length === 0 && ps.length === 0) return null;
      const item: ScrapItem = {
        id: crypto.randomUUID(),
        createdAt: new Date().toISOString(),
        text: t,
        images: [...images],
        paths: ps,
        pinned: false,
      };
      save([...get().items, item]);
      return item;
    },

    importPaths: async (paths) => {
      const dir = get().attachmentsDir;
      const images: string[] = [];
      const rest: string[] = [];
      for (const raw of paths) {
        const p = raw.trim();
        if (!p) continue;
        if (!dir || !isImagePath(p)) {
          rest.push(p);
          continue;
        }
        // 元のファイル名を残す (検索で引けるように)。先頭の時刻で衝突を避ける
        const base = p.replace(/[\\/]+$/, "").split(/[\\/]/).pop() ?? "image.png";
        const name = `${imageStamp(imageSeq++)}-${base}`;
        try {
          await copyFile(p, `${dir}\\${name}`);
          images.push(name);
        } catch {
          rest.push(p); // 読めない (消えた・権限) 画像はパスのまま
        }
      }
      return { images, paths: rest };
    },

    addPaths: async (text, paths) => {
      const { images, paths: rest } = await get().importPaths(paths);
      return get().add(text, images, rest);
    },

    update: (id, text) => {
      const t = normText(text);
      save(
        get().items.map((s) => {
          if (s.id !== id) return s;
          if (!t && s.images.length === 0 && s.paths.length === 0) return s;
          return { ...s, text: t };
        }),
      );
    },

    remove: (id) => {
      const target = get().items.find((s) => s.id === id);
      save(get().items.filter((s) => s.id !== id));
      const dir = get().attachmentsDir;
      if (target && target.images.length && dir) {
        void deleteToTrash(target.images.map((n) => `${dir}\\${n}`)).catch(() => {});
      }
    },

    togglePin: (id) => {
      save(get().items.map((s) => (s.id === id ? { ...s, pinned: !s.pinned } : s)));
    },

    saveImageFile: async (file) => {
      const dir = get().attachmentsDir;
      if (!dir) throw new Error("scraps dir not ready");
      const ext = (file.type.split("/")[1] || "png").replace("jpeg", "jpg");
      const bytes = new Uint8Array(await file.arrayBuffer());
      let bin = "";
      for (let i = 0; i < bytes.length; i += 0x8000) {
        bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      }
      const name = imageFileName(ext, imageSeq++);
      await writeFileBase64(`${dir}\\${name}`, btoa(bin));
      return name;
    },

    saveClipboardImage: async () => {
      const dir = get().attachmentsDir;
      if (!dir) return null;
      const name = imageFileName("png", imageSeq++);
      return (await saveClipboardImagePng(`${dir}\\${name}`)) ? name : null;
    },

    addFromClipboard: async () => {
      if (!get().attachmentsDir) return null;
      const name = await get().saveClipboardImage();
      if (name) {
        get().add("", [name]);
        return "image";
      }
      const files = await getClipboardFiles().catch(() => null);
      if (files && files.paths.length) {
        await get().addPaths("", files.paths);
        return "files";
      }
      const text = await getClipboardText().catch(() => null);
      if (text) {
        get().add(text);
        return "text";
      }
      return null;
    },
  };
});

/** 添付画像の表示用 URL */
export function scrapImageSrc(name: string): string {
  const dir = useScrapStore.getState().attachmentsDir;
  return convertFileSrc(`${dir}\\${name}`);
}

/** 添付画像のフルパス */
export function scrapImagePath(name: string): string {
  return `${useScrapStore.getState().attachmentsDir}\\${name}`;
}
