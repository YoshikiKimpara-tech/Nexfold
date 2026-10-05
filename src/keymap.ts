// actionId → デフォルトキー。settingsStore.keymapOverrides でユーザー上書き可能(将来UI追加予定)
export type ActionId =
  | "copy"
  | "cut"
  | "paste"
  | "delete"
  | "rename"
  | "newFolder"
  | "newItem"
  | "selectAll"
  | "refresh"
  | "back"
  | "forward"
  | "up"
  | "newTab"
  | "closeTab"
  | "switchPane"
  | "batchRename"
  | "undo"
  | "preview"
  | "palette";

export const DEFAULT_KEYMAP: Record<ActionId, string> = {
  copy: "Ctrl+C",
  cut: "Ctrl+X",
  paste: "Ctrl+V",
  delete: "Delete",
  rename: "F2",
  newFolder: "Ctrl+Shift+N",
  newItem: "Ctrl+Alt+N",
  selectAll: "Ctrl+A",
  refresh: "F5",
  back: "Alt+ArrowLeft",
  forward: "Alt+ArrowRight",
  up: "Alt+ArrowUp",
  newTab: "Ctrl+T",
  closeTab: "Ctrl+W",
  switchPane: "Tab",
  batchRename: "Ctrl+F2",
  undo: "Ctrl+Z",
  preview: "Space",
  palette: "Ctrl+P",
};

/** KeyboardEvent を "Ctrl+Shift+K" 形式に正規化 */
export function eventToChord(e: KeyboardEvent): string {
  const parts: string[] = [];
  if (e.ctrlKey) parts.push("Ctrl");
  if (e.altKey) parts.push("Alt");
  if (e.shiftKey) parts.push("Shift");
  const key = e.key === " " ? "Space" : e.key.length === 1 ? e.key.toUpperCase() : e.key;
  if (!["Control", "Alt", "Shift", "Meta"].includes(key)) parts.push(key);
  return parts.join("+");
}

export function resolveKeymap(overrides: Record<string, string>): Map<string, ActionId> {
  const map = new Map<string, ActionId>();
  for (const [action, chord] of Object.entries(DEFAULT_KEYMAP)) {
    map.set(overrides[action] ?? chord, action as ActionId);
  }
  return map;
}
