import { create } from "zustand";
import { LazyStore } from "@tauri-apps/plugin-store";

export type ColumnKey = "size" | "ext" | "modified";

export interface ColumnSetting {
  key: ColumnKey;
  visible: boolean;
  width: number;
}

export interface Settings {
  theme: string;
  layout: "single" | "dual";
  sidebarVisible: boolean;
  showHidden: boolean;
  columns: ColumnSetting[];
  keymapOverrides: Record<string, string>;
  /** ネイティブ右クリックメニューから隠す項目(ラベル部分一致) */
  hiddenMenuItems: string[];
  /** 空文字 = 既定フォント */
  fontFamily: string;
  fontSize: number;
}

const DEFAULT_SETTINGS: Settings = {
  theme: "dark",
  layout: "single",
  sidebarVisible: true,
  showHidden: false,
  columns: [
    { key: "size", visible: true, width: 100 },
    { key: "ext", visible: true, width: 70 },
    { key: "modified", visible: true, width: 140 },
  ],
  keymapOverrides: {},
  hiddenMenuItems: ["クイック アクセスにピン留め"],
  fontFamily: "",
  fontSize: 13,
};

const store = new LazyStore("settings.json");

interface SettingsState extends Settings {
  loaded: boolean;
  load: () => Promise<void>;
  update: (patch: Partial<Settings>) => void;
}

let saveTimer: ReturnType<typeof setTimeout> | null = null;

function persist(state: Settings) {
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    void store.set("settings", state).then(() => store.save());
  }, 300);
}

export const useSettingsStore = create<SettingsState>((set, get) => ({
  ...DEFAULT_SETTINGS,
  loaded: false,
  load: async () => {
    try {
      const saved = await store.get<Partial<Settings>>("settings");
      // 旧バージョンの列(folderSize等)を除去し、不足列を補完する
      const known = new Set(DEFAULT_SETTINGS.columns.map((c) => c.key));
      const columns = (saved?.columns ?? []).filter((c) => known.has(c.key));
      for (const dc of DEFAULT_SETTINGS.columns) {
        if (!columns.some((c) => c.key === dc.key)) columns.push({ ...dc });
      }
      set({
        ...DEFAULT_SETTINGS,
        ...saved,
        columns: columns.length ? columns : DEFAULT_SETTINGS.columns,
        loaded: true,
      });
    } catch {
      set({ loaded: true });
    }
  },
  update: (patch) => {
    set(patch);
    const s = get();
    persist({
      theme: s.theme,
      layout: s.layout,
      sidebarVisible: s.sidebarVisible,
      showHidden: s.showHidden,
      columns: s.columns,
      keymapOverrides: s.keymapOverrides,
      hiddenMenuItems: s.hiddenMenuItems,
      fontFamily: s.fontFamily,
      fontSize: s.fontSize,
    });
  },
}));
