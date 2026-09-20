import { useUiStore } from "../stores/uiStore";

/** お気に入りエクスポートダイアログを開く */
export function openFavExport(): void {
  useUiStore.getState().openDialog({ kind: "favExport" });
}

/** JSONファイルを選んでお気に入りインポートダイアログを開く */
export async function pickFavImport(): Promise<void> {
  const { open } = await import("@tauri-apps/plugin-dialog");
  const picked = await open({
    multiple: false,
    filters: [{ name: "JSON", extensions: ["json"] }],
  });
  if (typeof picked !== "string") return;
  const { readTextFile } = await import("../ipc/commands");
  const json = await readTextFile(picked);
  useUiStore.getState().openDialog({ kind: "favImport", json });
}
