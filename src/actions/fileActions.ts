import { confirm } from "@tauri-apps/plugin-dialog";
import { openPath, revealItemInDir } from "@tauri-apps/plugin-opener";
import { ja } from "../i18n/ja";
import {
  clearClipboard,
  copyItems,
  createFolder,
  deleteToTrash,
  existsConflicts,
  getClipboardFiles,
  moveItems,
  renameItem,
  setClipboardFiles,
} from "../ipc/commands";
import { useDirectoryStore } from "../stores/directoryStore";
import { useFavoritesStore } from "../stores/favoritesStore";
import { useFileOpsStore } from "../stores/fileOpsStore";
import { useTabsStore, type PaneId } from "../stores/tabsStore";
import { useUiStore } from "../stores/uiStore";
import type { FileEntry } from "../types/fs";

export function activeContext() {
  const tabs = useTabsStore.getState();
  const paneId = tabs.activePaneId;
  const tab = tabs.activeTab(paneId);
  const view = useDirectoryStore.getState().views[tab.id];
  return { tabs, paneId, tab, view };
}

function reloadSourceDirs(paths: string[]) {
  const dirs = new Set(paths.map((p) => p.slice(0, p.lastIndexOf("\\")) || p));
  for (const dir of dirs) useDirectoryStore.getState().reloadByPath(dir);
}

/** 衝突確認込みでコピー/移動を実行する。DnDとペーストの共通処理 */
export async function transferItems(sources: string[], destDir: string, mode: "copy" | "move") {
  if (sources.length === 0) return;
  const conflicts = await existsConflicts(sources, destDir);
  let overwrite = false;
  if (conflicts.length > 0) {
    overwrite = await confirm(
      `${ja.dialogs.conflictBody(conflicts)}\n${ja.dialogs.overwrite}しますか?(いいえ = ${ja.dialogs.skip})`,
      { title: ja.dialogs.conflictTitle },
    );
  }
  const opId = crypto.randomUUID();
  try {
    if (mode === "move") {
      await moveItems(opId, sources, destDir, overwrite);
      reloadSourceDirs(sources);
    } else {
      await copyItems(opId, sources, destDir, overwrite);
    }
  } finally {
    useDirectoryStore.getState().reloadByPath(destDir);
  }
}

export function copySelection(mode: "copy" | "cut") {
  const { view } = activeContext();
  if (view && view.selection.size > 0) {
    const paths = [...view.selection];
    // Windowsクリップボードへ書き込む(エクスプローラーへの貼り付けも可能)
    void setClipboardFiles(paths, mode === "cut");
    useFileOpsStore.getState().setClipboard({ paths, mode });
  }
}

export async function pasteIntoActiveDir() {
  const { view } = activeContext();
  if (!view) return;
  // Windowsクリップボードから読む(エクスプローラーでコピーしたものも貼り付け可能)
  const clip = await getClipboardFiles().catch(() => null);
  if (!clip || clip.paths.length === 0) return;
  await transferItems(clip.paths, view.path, clip.cut ? "move" : "copy");
  if (clip.cut) {
    void clearClipboard();
    useFileOpsStore.getState().setClipboard(null);
  }
}

export async function deleteSelection() {
  const { view } = activeContext();
  if (!view || view.selection.size === 0) return;
  const paths = [...view.selection];
  const ok = await confirm(ja.dialogs.confirmDelete(paths.length), {
    title: ja.dialogs.confirmDeleteTitle,
  });
  if (!ok) return;
  await deleteToTrash(paths);
  useDirectoryStore.getState().reloadByPath(view.path);
}

export function renameSelected() {
  const { view } = activeContext();
  if (!view || view.selection.size !== 1) return;
  const path = [...view.selection][0];
  const name = path.split("\\").pop() ?? path;
  useUiStore.getState().openDialog({
    kind: "input",
    title: ja.dialogs.renameTitle,
    initial: name,
    selectBaseName: true,
    onSubmit: (value) => {
      void renameItem(path, value)
        .then(() => useDirectoryStore.getState().reloadByPath(view.path))
        .catch((e) => useFileOpsStore.getState().finishOp("", ja.fileOp.error(String(e))));
    },
  });
}

export function newFolderInActiveDir() {
  const { view } = activeContext();
  if (!view) return;
  useUiStore.getState().openDialog({
    kind: "input",
    title: ja.dialogs.newFolderTitle,
    placeholder: ja.dialogs.newFolderPlaceholder,
    initial: ja.contextMenu.newFolder,
    onSubmit: (value) => {
      void createFolder(view.path, value)
        .then(() => useDirectoryStore.getState().reloadByPath(view.path))
        .catch((e) => useFileOpsStore.getState().finishOp("", ja.fileOp.error(String(e))));
    },
  });
}

export function openBatchRename() {
  const { tab, view } = activeContext();
  if (!view || view.selection.size === 0) return;
  useUiStore.getState().openDialog({ kind: "batchRename", tabId: tab.id });
}

export function openEntry(paneId: PaneId, entry: FileEntry) {
  if (entry.isDir) useTabsStore.getState().navigate(paneId, entry.path);
  else void openPath(entry.path);
}

export function openInNewTab(paneId: PaneId, path: string) {
  useTabsStore.getState().openTab(paneId, path);
}

export function openInOtherPane(paneId: PaneId, path: string) {
  const other: PaneId = paneId === "left" ? "right" : "left";
  const tabs = useTabsStore.getState();
  tabs.navigate(other, path);
}

export function revealInExplorer(path: string) {
  void revealItemInDir(path);
}

export function togglePin(path: string, isDir: boolean) {
  const fav = useFavoritesStore.getState();
  if (fav.isPinned(path)) fav.unpin(path);
  else fav.pin(path, isDir);
}
