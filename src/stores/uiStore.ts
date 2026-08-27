import { create } from "zustand";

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
      onSubmit: (value: string) => void;
    }
  | { kind: "batchRename"; tabId: string }
  | { kind: "settings" }
  | { kind: "cleanup" }
  | { kind: "search" }
  | { kind: "preview"; path: string; name: string; ext: string; size: number }
  | { kind: "workspaces" }
  | { kind: "paneChoice"; workspaceName: string }
  | null;

export interface DragState {
  kind: "file" | "favorite" | "tab";
  paths: string[];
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

interface UiState {
  menu: { x: number; y: number; items: MenuItem[] } | null;
  dialog: DialogState;
  /** 内部DnDでドラッグ中の内容(DragOverlay表示用) */
  drag: DragState | null;
  dropMode: "move" | "copy";
  /** ドラッグ中にホバーしているドロップ先の種類(バッジ表示用) */
  dragOverType: string | null;
  /** OSからのドラッグのドロップ先ディレクトリ(ハイライト用) */
  osDropDir: string | null;
  openMenu: (x: number, y: number, items: MenuItem[]) => void;
  closeMenu: () => void;
  openDialog: (dialog: DialogState) => void;
  closeDialog: () => void;
  setDrag: (drag: DragState | null) => void;
  setDropMode: (mode: "move" | "copy") => void;
  setDragOverType: (type: string | null) => void;
  setOsDropDir: (dir: string | null) => void;
}

export const useUiStore = create<UiState>((set) => ({
  menu: null,
  dialog: null,
  drag: null,
  dropMode: "copy",
  dragOverType: null,
  osDropDir: null,
  openMenu: (x, y, items) => set({ menu: { x, y, items } }),
  closeMenu: () => set({ menu: null }),
  openDialog: (dialog) => set({ dialog }),
  closeDialog: () => set({ dialog: null }),
  setDrag: (drag) => set({ drag }),
  setDropMode: (dropMode) => set({ dropMode }),
  setDragOverType: (dragOverType) => set({ dragOverType }),
  setOsDropDir: (osDropDir) => set({ osDropDir }),
}));
