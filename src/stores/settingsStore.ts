import { create } from "zustand";
import { LazyStore } from "@tauri-apps/plugin-store";
import { getWithRetry } from "../utils/storeLoad";

export type ColumnKey = "size" | "ext" | "modified";
/** 幅設定の対象列 (名前列も含む) */
export type SizableColumnKey = "name" | ColumnKey;

export interface ColumnSetting {
  key: ColumnKey;
  visible: boolean;
  /** 旧形式の幅 (現在は columnWidths を使用。互換のため残置) */
  width: number;
}

export type ColumnWidths = Record<"left" | "right", Record<SizableColumnKey, number>>;

/** サイズ列は固定幅 (リサイズ不可。値が短いので伸ばせる必要がない) */
export const SIZE_COL_WIDTH = 80;

/** ペインの配置: single=1つ / dual=2分割 (向きは paneDirection) / quad=4分割 (上2・下2) */
export type Layout = "single" | "dual" | "quad";

export interface Settings {
  theme: string;
  layout: Layout;
  /** ツールバーの分割ボタンで切り替わる分割のしかた (2分割 / 4分割) */
  splitMode: "dual" | "quad";
  sidebarVisible: boolean;
  /** サイドバーの幅 (px、140-480) */
  sidebarWidth: number;
  showHidden: boolean;
  /** 隠し表示ON時に隠し「ファイル」も表示する (オフなら隠しフォルダのみ) */
  showHiddenFiles: boolean;
  columns: ColumnSetting[];
  /** 列幅 (ペイン別・名前列含む) */
  columnWidths: ColumnWidths;
  keymapOverrides: Record<string, string>;
  /** ネイティブ右クリックメニューから隠す項目(ラベル部分一致) */
  hiddenMenuItems: string[];
  /** 空文字 = 既定フォント */
  fontFamily: string;
  fontSize: number;
  /** 2分割時の左(上)ペインの割合 (0.15-0.85)。4分割では左列の割合 */
  paneSplit: number;
  /** 4分割時の上段の割合 (0.15-0.85) */
  paneSplitV: number;
  /** デュアルペインの並び方向: row=左右 / column=上下 */
  paneDirection: "row" | "column";
  /** ファイルリストの背景画像 (ローカルパス、空 = なし) */
  backgroundImage: string;
  /** 背景画像の濃さ (0.05-1.0) */
  backgroundOpacity: number;
  /** 背景画像の表示位置 (0-100%、50=中央) */
  backgroundPosX: number;
  backgroundPosY: number;
  /** 背景画像の拡大率 (横幅に対する%、50-300、100=横幅フィット) */
  backgroundScale: number;
  /** フォルダサイズをバックグラウンド計算してサイズ列に表示する */
  folderSizeEnabled: boolean;
  /** ドラッグ&ドロップの移動/コピー前に確認ダイアログを出す */
  confirmDrop: boolean;
  /** ペイン境界線を表示する(オフでも掴んでリサイズは可能) */
  paneDividerVisible: boolean;
  /** テーマの彩度係数 (0-2、1=そのまま) */
  themeVividness: number;
  /** クイックオープンのグローバルホットキー (Win+R相当。空=無効) */
  quickOpenHotkey: string;
  /** 文字色: auto=テーマの明暗から白/黒を自動選択、black/white=固定 */
  textColorMode: "auto" | "black" | "white";
  /** タスクダイアログの配色: 明るいグレー固定 / テーマに合わせる */
  tasksDialogColor: "gray" | "theme";
  /** タスクダイアログの大きさ (右下のつまみで変えた値。null = 既定の CSS サイズ) */
  tasksDialogSize: { width: number; height: number } | null;
  /** スクラップダイアログの大きさ (同上) */
  scrapsDialogSize: { width: number; height: number } | null;
  /** アカウント管理ダイアログの大きさ (同上) */
  accountsDialogSize: { width: number; height: number } | null;
  /** クリップボードの中身をスクラップへ貼るグローバルホットキー (空=無効) */
  scrapHotkey: string;
  /** 期限付きタスクを Windows のトースト通知で知らせる (reminders/taskReminders.ts) */
  taskReminderEnabled: boolean;
  /** 通知する時刻 "HH:MM" (1日1回。過ぎてから起動したときは起動直後) */
  taskReminderTime: string;
  /** 明日が期限のタスクも通知に含める */
  taskReminderTomorrow: boolean;
  /** 通知の見た目: popup=アプリ自前の小窓 (テーマ連動) / windows=Windows 標準のトースト */
  taskReminderStyle: "popup" | "windows";
  /** 最初の通知のあと、この分数ごとに繰り返す (0 = 1日1回だけ) */
  taskReminderRepeatMinutes: number;
  /** 通知が自動で消えるまでの秒数 (0 = 閉じるまで残す) */
  taskReminderDismissSec: number;
  /** 最後に通知 (確認) した日時 ISO。繰り返し間隔の起点で、設定画面には出さない */
  taskReminderLastAt: string;
  /** プレビュー (Space) の出し方: overlay=アプリ全体に重ねる / pane=そのペインの中 */
  previewMode: "overlay" | "pane";
  /** Copilotチャットのモデル (空 = CLIの既定/auto) */
  copilotModel: string;
  /** Copilot CLIの場所 (copilot.exe か npm-loader.js のパス。空 = 自動検出) */
  copilotPath: string;
  /** CLIから取得したモデル一覧のキャッシュ (チャット起動時/設定の「更新」で更新) */
  copilotModelList: { id: string; name: string; description: string }[];
  /** CLIの起動フォルダ: fixed=固定フォルダ (対象フォルダはパスとして伝える) / target=チャットの対象フォルダに追従 */
  copilotCwdMode: "fixed" | "target";
  /** fixed時の起動フォルダ (空 = ユーザーフォルダ) */
  copilotFixedDir: string;
  /** チャット本文のフォント (空 = アプリと同じ) */
  chatFontFamily: string;
  /** チャット本文の文字サイズ px (0 = アプリと同じ) */
  chatFontSize: number;
  /** 吹き出しの色 (CSSカラー文字列。空 = テーマの既定) */
  chatUserBg: string;
  chatUserFg: string;
  chatBotBg: string;
  chatBotFg: string;
}

const DEFAULT_SETTINGS: Settings = {
  theme: "dark",
  layout: "single",
  splitMode: "dual",
  sidebarVisible: true,
  sidebarWidth: 210,
  showHidden: false,
  showHiddenFiles: false,
  columns: [
    { key: "size", visible: true, width: 80 },
    { key: "ext", visible: false, width: 70 },
    { key: "modified", visible: true, width: 150 },
  ],
  columnWidths: {
    left: { name: 280, size: 80, ext: 70, modified: 150 },
    right: { name: 280, size: 80, ext: 70, modified: 150 },
  },
  keymapOverrides: {},
  hiddenMenuItems: ["クイック アクセスにピン留め"],
  fontFamily: "",
  fontSize: 13,
  paneSplit: 0.5,
  paneSplitV: 0.5,
  paneDirection: "row",
  backgroundImage: "",
  backgroundOpacity: 0.15,
  backgroundPosX: 50,
  backgroundPosY: 50,
  backgroundScale: 100,
  folderSizeEnabled: false,
  confirmDrop: true,
  paneDividerVisible: true,
  themeVividness: 1,
  quickOpenHotkey: "Ctrl+Shift+Space",
  textColorMode: "auto",
  tasksDialogColor: "gray",
  tasksDialogSize: null,
  scrapsDialogSize: null,
  accountsDialogSize: null,
  scrapHotkey: "",
  taskReminderEnabled: true,
  taskReminderTime: "09:00",
  taskReminderTomorrow: true,
  taskReminderStyle: "popup",
  taskReminderRepeatMinutes: 0,
  taskReminderDismissSec: 20,
  taskReminderLastAt: "",
  previewMode: "overlay",
  copilotModel: "",
  copilotPath: "",
  copilotModelList: [],
  copilotCwdMode: "fixed",
  copilotFixedDir: "",
  chatFontFamily: "",
  chatFontSize: 0,
  chatUserBg: "",
  chatUserFg: "",
  chatBotBg: "",
  chatBotFg: "",
};

const store = new LazyStore("settings.json");

interface SettingsState extends Settings {
  loaded: boolean;
  load: () => Promise<void>;
  update: (patch: Partial<Settings>) => void;
}

let saveTimer: ReturnType<typeof setTimeout> | null = null;
// 保存済み設定の読込に成功するまでは書き込まない(デフォルト値での上書き防止)
let canPersist = false;

function persist(state: Settings) {
  if (!canPersist) return;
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
      const saved = await getWithRetry<Partial<Settings>>(store, "settings");
      canPersist = true;
      // 旧バージョンの列(folderSize等)を除去し、不足列を補完する
      const known = new Set(DEFAULT_SETTINGS.columns.map((c) => c.key));
      const columns = (saved?.columns ?? []).filter((c) => known.has(c.key));
      for (const dc of DEFAULT_SETTINGS.columns) {
        if (!columns.some((c) => c.key === dc.key)) columns.push({ ...dc });
      }
      // 列幅は不足キーをデフォルトで補完 (旧バージョンからの移行)
      const cwDef = DEFAULT_SETTINGS.columnWidths;
      const columnWidths: ColumnWidths = {
        left: { ...cwDef.left, ...saved?.columnWidths?.left },
        right: { ...cwDef.right, ...saved?.columnWidths?.right },
      };
      set({
        ...DEFAULT_SETTINGS,
        ...saved,
        columns: columns.length ? columns : DEFAULT_SETTINGS.columns,
        columnWidths,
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
      splitMode: s.splitMode,
      sidebarVisible: s.sidebarVisible,
      sidebarWidth: s.sidebarWidth,
      showHidden: s.showHidden,
      showHiddenFiles: s.showHiddenFiles,
      columns: s.columns,
      columnWidths: s.columnWidths,
      keymapOverrides: s.keymapOverrides,
      hiddenMenuItems: s.hiddenMenuItems,
      fontFamily: s.fontFamily,
      fontSize: s.fontSize,
      paneSplit: s.paneSplit,
      paneSplitV: s.paneSplitV,
      paneDirection: s.paneDirection,
      backgroundImage: s.backgroundImage,
      backgroundOpacity: s.backgroundOpacity,
      backgroundPosX: s.backgroundPosX,
      backgroundPosY: s.backgroundPosY,
      backgroundScale: s.backgroundScale,
      folderSizeEnabled: s.folderSizeEnabled,
      confirmDrop: s.confirmDrop,
      paneDividerVisible: s.paneDividerVisible,
      themeVividness: s.themeVividness,
      quickOpenHotkey: s.quickOpenHotkey,
      textColorMode: s.textColorMode,
      tasksDialogColor: s.tasksDialogColor,
      tasksDialogSize: s.tasksDialogSize,
      scrapsDialogSize: s.scrapsDialogSize,
      accountsDialogSize: s.accountsDialogSize,
      scrapHotkey: s.scrapHotkey,
      taskReminderEnabled: s.taskReminderEnabled,
      taskReminderTime: s.taskReminderTime,
      taskReminderTomorrow: s.taskReminderTomorrow,
      taskReminderStyle: s.taskReminderStyle,
      taskReminderRepeatMinutes: s.taskReminderRepeatMinutes,
      taskReminderDismissSec: s.taskReminderDismissSec,
      taskReminderLastAt: s.taskReminderLastAt,
      previewMode: s.previewMode,
      copilotModel: s.copilotModel,
      copilotPath: s.copilotPath,
      copilotModelList: s.copilotModelList,
      copilotCwdMode: s.copilotCwdMode,
      copilotFixedDir: s.copilotFixedDir,
      chatFontFamily: s.chatFontFamily,
      chatFontSize: s.chatFontSize,
      chatUserBg: s.chatUserBg,
      chatUserFg: s.chatUserFg,
      chatBotBg: s.chatBotBg,
      chatBotFg: s.chatBotFg,
    });
  },
}));
