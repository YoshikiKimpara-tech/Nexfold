import { create } from "zustand";
import type { PaneId } from "./tabsStore";

export interface MenuItem {
  label: string;
  onClick?: () => void;
  disabled?: boolean;
  separator?: boolean;
  danger?: boolean;
}

export type DialogState =
  | {
      kind: "input";
      title: string;
      placeholder?: string;
      initial?: string;
      selectBaseName?: boolean; // リネーム時に拡張子を除いて選択
      /** 空欄のままの確定も onSubmit("") で通知する (既定は空欄=キャンセル扱い) */
      allowEmpty?: boolean;
      /** ファイル/フォルダ名として検証し、Windows禁止文字をその場で警告してOKを無効化する */
      validateName?: boolean;
      /** 左下に出す代替アクション (例: フォルダ作成ダイアログから「ファイルを作成...」へ) */
      altAction?: { label: string; onClick: () => void };
      onSubmit: (value: string) => void;
    }
  | { kind: "batchRename"; tabId: string }
  | { kind: "settings" }
  | { kind: "cleanup" }
  | { kind: "search" }
  | {
      kind: "preview";
      path: string;
      name: string;
      ext: string;
      size: number;
      /** 開いた元のペイン (無ければ検索結果など。ペイン内表示には切り替えられない) */
      paneId?: PaneId;
      /** true = そのペインの中に表示 (設定 previewMode / ヘッダーのボタンで切替)。false/省略 = アプリ全体に重ねる */
      inPane?: boolean;
    }
  | { kind: "palette" }
  | { kind: "newItem" }
  | { kind: "favExport" }
  | { kind: "favImport"; json: string }
  | { kind: "workspaces" }
  | { kind: "tasks" }
  | { kind: "scraps" }
  | { kind: "accounts" }
  | { kind: "paneChoice"; workspaceName: string }
  | null;

export interface DragState {
  kind: "file" | "favorite" | "tab" | "favGroup";
  paths: string[];
  /** kind=file で発生源がviewを持たないとき (検索結果): paths のうちフォルダのもの */
  dirPaths?: string[];
  /** kind=favGroup のとき: ドラッグ中のグループ名 */
  groupName?: string;
  sourceTabId?: string;
  /** kind=favorite のとき: フォルダかどうか(false=ファイル) */
  favoriteIsDir?: boolean;
  /** kind=favorite のとき: お気に入り一覧の項目由来(並び替え可能) */
  favoriteReorderable?: boolean;
  /** kind=tab のとき */
  tabId?: string;
  tabPaneId?: string;
  label?: string;
}

/** アプリ内確認ダイアログ (ネイティブMessageBoxの代替。テーマに追従する) */
export interface ConfirmState {
  title: string;
  message: string;
  okLabel?: string;
  cancelLabel?: string;
  /** OKボタンを危険色にする (削除系) */
  danger?: boolean;
  /** キャンセルボタンを出さない (エラー通知などのアラート用) */
  okOnly?: boolean;
  onResult: (ok: boolean) => void;
}

interface UiState {
  menu: { x: number; y: number; items: MenuItem[] } | null;
  dialog: DialogState;
  /** 確認ダイアログ。他のダイアログの上にも重ねられる独立スロット */
  confirm: ConfirmState | null;
  /** 内部DnDでドラッグ中の内容(DragOverlay表示用) */
  drag: DragState | null;
  dropMode: "move" | "copy";
  /** ドラッグ中にホバーしているドロップ先の種類(バッジ表示用) */
  dragOverType: string | null;
  /** お気に入り並び替え: ホバー中の項目の下半分にいる(=直後へ挿入)か */
  dragOverAfter: boolean;
  /** OSからのドラッグのドロップ先ディレクトリ(ハイライト用) */
  osDropDir: string | null;
  /** コピー/移動直後に一瞬ハイライトする行のパス (上書きされたことを画面上で示す) */
  flashPaths: Set<string> | null;
  openMenu: (x: number, y: number, items: MenuItem[]) => void;
  closeMenu: () => void;
  openDialog: (dialog: DialogState) => void;
  closeDialog: () => void;
  openConfirm: (confirm: ConfirmState) => void;
  closeConfirm: () => void;
  setDrag: (drag: DragState | null) => void;
  setDropMode: (mode: "move" | "copy") => void;
  setDragOverType: (type: string | null) => void;
  setDragOverAfter: (after: boolean) => void;
  setOsDropDir: (dir: string | null) => void;
  setFlashPaths: (paths: Set<string> | null) => void;
}

export const useUiStore = create<UiState>((set) => ({
  menu: null,
  dialog: null,
  confirm: null,
  drag: null,
  dropMode: "copy",
  dragOverType: null,
  dragOverAfter: false,
  osDropDir: null,
  flashPaths: null,
  openMenu: (x, y, items) => set({ menu: { x, y, items } }),
  closeMenu: () => set({ menu: null }),
  openDialog: (dialog) => set({ dialog }),
  closeDialog: () => set({ dialog: null }),
  openConfirm: (confirm) => set({ confirm }),
  closeConfirm: () => set({ confirm: null }),
  setDrag: (drag) => set({ drag }),
  setDropMode: (dropMode) => set({ dropMode }),
  setDragOverType: (dragOverType) => set({ dragOverType }),
  setDragOverAfter: (dragOverAfter) => set({ dragOverAfter }),
  setOsDropDir: (osDropDir) => set({ osDropDir }),
  setFlashPaths: (flashPaths) => set({ flashPaths }),
}));

/** ネイティブ alert の代替。OKだけのポップアップでエラーなどを通知する */
export function appAlert(message: string, title?: string): Promise<void> {
  return new Promise((resolve) => {
    useUiStore.getState().openConfirm({
      title: title ?? "エラー",
      message,
      okOnly: true,
      onResult: () => resolve(),
    });
  });
}

/** ネイティブ confirm の代替。テーマ付きのアプリ内ダイアログで確認する */
export function appConfirm(
  message: string,
  opts: { title?: string; okLabel?: string; cancelLabel?: string; danger?: boolean } = {},
): Promise<boolean> {
  return new Promise((resolve) => {
    useUiStore.getState().openConfirm({
      title: opts.title ?? "確認",
      message,
      okLabel: opts.okLabel,
      cancelLabel: opts.cancelLabel,
      danger: opts.danger,
      onResult: resolve,
    });
  });
}
