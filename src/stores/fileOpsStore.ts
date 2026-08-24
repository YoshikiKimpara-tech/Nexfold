import { create } from "zustand";
import type { FileOpProgressPayload } from "../types/fs";

export interface Clipboard {
  paths: string[];
  mode: "copy" | "cut";
}

interface FileOpsState {
  clipboard: Clipboard | null;
  ops: Record<string, FileOpProgressPayload>;
  lastMessage: string | null;
  setClipboard: (clipboard: Clipboard | null) => void;
  applyProgress: (p: FileOpProgressPayload) => void;
  finishOp: (opId: string, message: string | null) => void;
}

export const useFileOpsStore = create<FileOpsState>((set) => ({
  clipboard: null,
  ops: {},
  lastMessage: null,
  setClipboard: (clipboard) => set({ clipboard }),
  applyProgress: (p) => set((s) => ({ ops: { ...s.ops, [p.opId]: p } })),
  finishOp: (opId, message) =>
    set((s) => {
      const ops = { ...s.ops };
      delete ops[opId];
      return { ops, lastMessage: message };
    }),
}));
