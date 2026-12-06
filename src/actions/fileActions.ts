import { appAlert, appConfirm } from "../stores/uiStore";
import { revealItemInDir } from "@tauri-apps/plugin-opener";
import { ja } from "../i18n/ja";
import {
  applyBatchRename as applyBatchRenameCmd,
  clearClipboard,
  copyItems,
  createFolder,
  createShellNew,
  deleteToTrash,
  existsConflicts,
  getClipboardFiles,
  lnkDirTarget,
  moveItems,
  openPathShell,
  renameItem,
  restoreFromTrash,
  setClipboardFiles,
  zipCreate,
  zipExtract,
} from "../ipc/commands";
import { useDirectoryStore } from "../stores/directoryStore";
import { useFavoritesStore } from "../stores/favoritesStore";
import { useFileOpsStore } from "../stores/fileOpsStore";
import { useSettingsStore } from "../stores/settingsStore";
import { otherPaneId, useTabsStore, type PaneId } from "../stores/tabsStore";
import { useUiStore } from "../stores/uiStore";
import { useUndoStore } from "../stores/undoStore";
import type { FileEntry } from "../types/fs";

const basename = (p: string) => p.replace(/[\\/]+$/, "").split("\\").pop() ?? p;
const parentOf = (p: string) => p.slice(0, p.lastIndexOf("\\")) || p;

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
  const norm = (p: string) => p.replace(/[\\/]+$/, "").toLowerCase();
  // 同一フォルダへのコピーは Explorer 同様「xxx - コピー」名で複製する
  const duplicateInPlace =
    mode === "copy" && sources.every((s) => norm(parentOf(s)) === norm(destDir));
  let overwrite = false;
  let conflicts: string[] = [];
  if (!duplicateInPlace) {
    conflicts = await existsConflicts(sources, destDir);
    if (conflicts.length > 0) {
      overwrite = await appConfirm(ja.dialogs.conflictBody(conflicts), {
        title: ja.dialogs.conflictTitle,
        okLabel: ja.dialogs.overwrite,
        cancelLabel: ja.dialogs.skip,
      });
    }
  }
  // 完了をステータスバーで通知し、対象行を一瞬ハイライトする (ポップアップは出さない)
  const notifyDone = (created: string[]) => {
    const overwritten = overwrite ? conflicts.length : 0;
    const skipped = overwrite ? 0 : conflicts.length;
    useFileOpsStore
      .getState()
      .finishOp("", ja.fileOp.transferDone(mode, created.length, overwritten, skipped));
    if (created.length > 0) {
      useUiStore.getState().setFlashPaths(new Set(created));
      setTimeout(() => useUiStore.getState().setFlashPaths(null), 2000);
    }
  };
  const opId = crypto.randomUUID();
  try {
    if (mode === "move") {
      const created = await moveItems(opId, sources, destDir, overwrite);
      reloadSourceDirs(sources);
      // Undoは「実際に移動されたもの」だけを対象にする
      // (同一フォルダへの移動やスキップ・キャンセル分は created に含まれない)
      const srcByName = new Map(sources.map((s) => [basename(s).toLowerCase(), s]));
      const moved = created.flatMap((to) => {
        const from = srcByName.get(basename(to).toLowerCase());
        return from ? [{ from, to }] : [];
      });
      if (moved.length > 0) {
        useUndoStore.getState().push({
          kind: "move",
          items: moved,
          desc: ja.undo.moveDesc(moved.length),
        });
      }
      notifyDone(created);
    } else {
      // 実際に作成されたパス (複製時は「- コピー」名) をUndoに積む
      const created = await copyItems(opId, sources, destDir, overwrite, duplicateInPlace);
      if (created.length > 0) {
        useUndoStore.getState().push({
          kind: "copy",
          createdPaths: created,
          desc: ja.undo.copyDesc(created.length),
        });
      }
      notifyDone(created);
    }
  } catch (e) {
    // 使用中ファイルの移動失敗など。気付けるようポップアップで通知する
    void appAlert(
      `${String(e)}\n${ja.dialogs.opFailedHint}`,
      mode === "move" ? ja.dialogs.opFailedMove : ja.dialogs.opFailedCopy,
    );
    if (mode === "move") reloadSourceDirs(sources); // 部分的に移動済みの可能性がある
  } finally {
    useDirectoryStore.getState().reloadByPath(destDir);
  }
}

/** 直近のファイル操作を取り消す (Ctrl+Z) */
export async function undoLast() {
  const entry = useUndoStore.getState().pop();
  const status = (msg: string) => useFileOpsStore.getState().finishOp("", msg);
  if (!entry) {
    status(ja.undo.nothing);
    return;
  }
  try {
    switch (entry.kind) {
      case "copy": {
        // コピーの取り消し = 作成物をごみ箱へ(完全削除はしない)
        const o = await deleteToTrash(entry.createdPaths);
        if (o.errors.length > 0) throw new Error(o.errors.join("\n"));
        for (const p of new Set(entry.createdPaths.map(parentOf))) {
          useDirectoryStore.getState().reloadByPath(p);
        }
        break;
      }
      case "move": {
        // 元の場所へ移動し直す(元親フォルダごとにまとめて)
        const byParent = new Map<string, { from: string; to: string }[]>();
        for (const item of entry.items) {
          const parent = parentOf(item.from);
          byParent.set(parent, [...(byParent.get(parent) ?? []), item]);
        }
        for (const [parent, items] of byParent) {
          await moveItems(crypto.randomUUID(), items.map((i) => i.to), parent, false);
          useDirectoryStore.getState().reloadByPath(parent);
        }
        for (const p of new Set(entry.items.map((i) => parentOf(i.to)))) {
          useDirectoryStore.getState().reloadByPath(p);
        }
        break;
      }
      case "rename": {
        const results = await applyBatchRenameCmd(
          entry.pairs.map((p) => ({ oldPath: p.to, newName: basename(p.from) })),
        );
        const failed = results.filter((r) => !r.ok).length;
        if (failed > 0) throw new Error(ja.undo.partialFail(failed));
        for (const p of new Set(entry.pairs.map((x) => parentOf(x.from)))) {
          useDirectoryStore.getState().reloadByPath(p);
        }
        break;
      }
      case "delete": {
        const report = await restoreFromTrash(entry.paths);
        if (report.failed > 0) throw new Error(ja.undo.partialFail(report.failed));
        for (const p of new Set(entry.paths.map(parentOf))) {
          useDirectoryStore.getState().reloadByPath(p);
        }
        break;
      }
      case "newFolder": {
        const o = await deleteToTrash([entry.path]);
        if (o.errors.length > 0) throw new Error(o.errors.join("\n"));
        useDirectoryStore.getState().reloadByPath(parentOf(entry.path));
        break;
      }
    }
    status(ja.undo.done(entry.desc));
  } catch (e) {
    status(ja.undo.failed(entry.desc, String(e)));
  }
}

export function copySelection(mode: "copy" | "cut") {
  const { view } = activeContext();
  if (view && view.selection.size > 0) {
    const paths = [...view.selection];
    // Windowsクリップボードへ書き込む(エクスプローラーへの貼り付けも可能)
    void setClipboardFiles(paths, mode === "cut");
    useFileOpsStore.getState().setClipboard({ paths, mode });
    if (mode === "copy") {
      // 切り取りは薄い表示で分かるが、コピーは何も起きないためフラッシュ+ステータスで通知
      useUiStore.getState().setFlashPaths(new Set(paths));
      setTimeout(() => useUiStore.getState().setFlashPaths(null), 2000);
      useFileOpsStore.getState().finishOp("", ja.fileOp.copiedToClipboard(paths.length));
    }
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
  // ネットワーク上 (UNC) の項目はごみ箱を経由できず完全削除になる
  const hasNetwork = paths.some((p) => p.startsWith("\\\\"));
  const ok = await appConfirm(ja.dialogs.confirmDelete(paths.length, hasNetwork), {
    title: ja.dialogs.confirmDeleteTitle,
    okLabel: ja.contextMenu.delete,
    danger: true,
  });
  if (!ok) return;
  try {
    const outcome = await deleteToTrash(paths);
    // 部分失敗でも、消せた分はUndoできるようにする
    if (outcome.deleted.length > 0) {
      useUndoStore.getState().push({
        kind: "delete",
        paths: outcome.deleted,
        desc: ja.undo.deleteDesc(outcome.deleted.length),
      });
    }
    if (outcome.errors.length > 0) {
      // 使用中ファイルなどで削除に失敗したらポップアップで通知する
      void appAlert(
        `${outcome.errors.join("\n")}\n${ja.dialogs.opFailedHint}`,
        ja.dialogs.opFailedDelete,
      );
    }
  } catch (e) {
    void appAlert(`${String(e)}\n${ja.dialogs.opFailedHint}`, ja.dialogs.opFailedDelete);
  } finally {
    useDirectoryStore.getState().reloadByPath(view.path);
  }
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
    validateName: true,
    onSubmit: (value) => {
      void renameItem(path, value)
        .then((newPath) => {
          useUndoStore.getState().push({
            kind: "rename",
            pairs: [{ from: path, to: newPath }],
            desc: ja.undo.renameDesc(1),
          });
          // リネーム後も同じファイルにカーソルを残す (ソートで位置が変わっても追跡)
          useDirectoryStore.getState().reloadByPath(view.path, newPath);
        })
        // 使用中ファイルのリネーム失敗など。気付けるようポップアップで通知する
        .catch((e) =>
          appAlert(`${String(e)}\n${ja.dialogs.opFailedHint}`, ja.dialogs.opFailedRename),
        );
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
    validateName: true,
    // フォルダーが既定だが、ここからファイル種別の選択にも切り替えられる
    altAction: {
      label: ja.dialogs.newItemAlt,
      onClick: () => useUiStore.getState().openDialog({ kind: "newItem" }),
    },
    onSubmit: (value) => {
      void createFolder(view.path, value)
        .then((created) => {
          useUndoStore.getState().push({
            kind: "newFolder",
            path: created,
            desc: ja.undo.newFolderDesc,
          });
          useDirectoryStore.getState().reloadByPath(view.path, created);
        })
        .catch((e) =>
          appAlert(`${String(e)}\n${ja.dialogs.opFailedHint}`, ja.dialogs.opFailedCreate),
        );
    },
  });
}

/** ShellNew種別で新規ファイルを作成する (名前入力ダイアログ → 作成 → フラッシュ表示) */
export function createNewFileInActiveDir(ext: string, label: string) {
  const { view } = activeContext();
  if (!view?.path) return;
  const dir = view.path;
  useUiStore.getState().openDialog({
    kind: "input",
    title: ja.dialogs.newItemTitle,
    initial: `新しい ${label}${ext}`,
    selectBaseName: true,
    validateName: true,
    onSubmit: (value) => {
      void createShellNew(dir, ext, value)
        .then((created) => {
          useUndoStore.getState().push({
            kind: "copy",
            createdPaths: [created],
            desc: ja.undo.newFileDesc,
          });
          useDirectoryStore.getState().reloadByPath(dir, created);
          useUiStore.getState().setFlashPaths(new Set([created]));
          setTimeout(() => useUiStore.getState().setFlashPaths(null), 2000);
        })
        .catch((e) =>
          appAlert(`${String(e)}\n${ja.dialogs.opFailedHint}`, ja.dialogs.opFailedCreate),
        );
    },
  });
}

export function openBatchRename() {
  const { tab, view } = activeContext();
  if (!view || view.selection.size === 0) return;
  useUiStore.getState().openDialog({ kind: "batchRename", tabId: tab.id });
}

/** zip内の仮想パス ("C:\a\b.zip\inner") かどうか */
export const isZipVirtualPath = (p: string) => /\.zip\\/i.test(p);

export function openEntry(paneId: PaneId, entry: FileEntry) {
  // zipはフォルダのようにタブ内で中身を閲覧する (外部アプリで開くのは右クリックから)
  if (entry.isDir || entry.ext === "zip") {
    useTabsStore.getState().navigate(paneId, entry.path);
    return;
  }
  // ショートカットのリンク先がフォルダなら既定エクスプローラーではなくアプリ内で遷移
  if (entry.ext === "lnk") {
    void lnkDirTarget(entry.path)
      .then((target) => {
        if (target) useTabsStore.getState().navigate(paneId, target);
        else void openFileDefault(entry.path);
      })
      .catch(() => void openFileDefault(entry.path));
    return;
  }
  // plugin-opener は一部の関連付け(Office等)で失敗するため ShellExecuteW 直呼びで開く
  void openFileDefault(entry.path);
}

/** 関連付けの既定アプリでファイルを開く。失敗はステータスバーに表示 */
export function openFileDefault(path: string) {
  return openPathShell(path).catch((e) =>
    useFileOpsStore.getState().finishOp("", ja.fileOp.error(String(e))),
  );
}

export function openInNewTab(paneId: PaneId, path: string) {
  useTabsStore.getState().openTab(paneId, path);
}

/** 反対側のペインで開く (2分割は左右の相方、4分割は巡回順で次のペイン) */
export function openInOtherPane(paneId: PaneId, path: string) {
  useTabsStore.getState().navigate(otherPaneId(paneId), path);
}

export function revealInExplorer(path: string) {
  void revealItemInDir(path);
}

/** 選択項目をZIPに圧縮する。進捗/エラーは file-op イベント経由で表示される */
export async function compressToZip(sources: string[], destDir: string) {
  if (sources.length === 0) return;
  const stem = (p: string) => {
    const b = basename(p);
    const i = b.lastIndexOf(".");
    return i > 0 ? b.slice(0, i) : b;
  };
  const base = sources.length === 1 ? stem(sources[0]) : basename(destDir) || "アーカイブ";
  try {
    const created = await zipCreate(crypto.randomUUID(), sources, destDir, base);
    useUndoStore.getState().push({
      kind: "copy",
      createdPaths: [created],
      desc: ja.undo.zipCreateDesc(basename(created)),
    });
  } catch {
    // エラー/キャンセルは file-op:done イベント側で表示済み
  } finally {
    useDirectoryStore.getState().reloadByPath(destDir);
  }
}

/** zipを destDir\<zip名>\ に展開する */
export async function extractZipHere(zipPath: string, destDir: string) {
  try {
    const created = await zipExtract(crypto.randomUUID(), zipPath, destDir);
    useUndoStore.getState().push({
      kind: "copy",
      createdPaths: [created],
      desc: ja.undo.zipExtractDesc(basename(zipPath)),
    });
  } catch {
    // エラー/キャンセルは file-op:done イベント側で表示済み
  } finally {
    useDirectoryStore.getState().reloadByPath(destDir);
  }
}

/** Space プレビューを開く。出し方 (アプリ全体 / そのペインの中) は設定 previewMode に従う */
export function openPreview(paneId: PaneId, entry: FileEntry) {
  if (entry.isDir) return;
  useUiStore.getState().openDialog({
    kind: "preview",
    path: entry.path,
    name: entry.name,
    ext: entry.ext,
    size: entry.size,
    paneId,
    inPane: useSettingsStore.getState().previewMode === "pane",
  });
}

export function togglePin(path: string, isDir: boolean) {
  const fav = useFavoritesStore.getState();
  if (fav.isPinned(path)) fav.unpin(path);
  else fav.pin(path, isDir);
}
