import { create } from "zustand";

export type UndoEntry =
  | { kind: "copy"; createdPaths: string[]; desc: string }
  | { kind: "move"; items: { from: string; to: string }[]; desc: string }
  | { kind: "rename"; pairs: { from: string; to: string }[]; desc: string }
  | { kind: "delete"; paths: string[]; desc: string }
  | { kind: "newFolder"; path: string; desc: string };

const MAX_STACK = 20;

interface UndoState {
  stack: UndoEntry[];
  push: (entry: UndoEntry) => void;
  pop: () => UndoEntry | undefined;
}

export const useUndoStore = create<UndoState>((set, get) => ({
  stack: [],
  push: (entry) => set((s) => ({ stack: [...s.stack.slice(-(MAX_STACK - 1)), entry] })),
  pop: () => {
    const stack = [...get().stack];
    const entry = stack.pop();
    set({ stack });
    return entry;
  },
}));
