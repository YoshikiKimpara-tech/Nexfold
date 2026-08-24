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
  | null;

interface UiState {
  menu: { x: number; y: number; items: MenuItem[] } | null;
  dialog: DialogState;
  /** 内部DnDでドラッグ中のパス一覧(DragOverlay表示用) */
  dragPaths: string[] | null;
  dropMode: "move" | "copy";
  /** OSからのドラッグのドロップ先ディレクトリ(ハイライト用) */
  osDropDir: string | null;
  openMenu: (x: number, y: number, items: MenuItem[]) => void;
  closeMenu: () => void;
  openDialog: (dialog: DialogState) => void;
  closeDialog: () => void;
  setDragPaths: (paths: string[] | null) => void;
  setDropMode: (mode: "move" | "copy") => void;
  setOsDropDir: (dir: string | null) => void;
}

export const useUiStore = create<UiState>((set) => ({
  menu: null,
  dialog: null,
  dragPaths: null,
  dropMode: "move",
  osDropDir: null,
  openMenu: (x, y, items) => set({ menu: { x, y, items } }),
  closeMenu: () => set({ menu: null }),
  openDialog: (dialog) => set({ dialog }),
  closeDialog: () => set({ dialog: null }),
  setDragPaths: (dragPaths) => set({ dragPaths }),
  setDropMode: (dropMode) => set({ dropMode }),
  setOsDropDir: (osDropDir) => set({ osDropDir }),
}));
