import { useDraggable } from "@dnd-kit/core";
import { useVirtualizer } from "@tanstack/react-virtual";
import { openFileDefault } from "../../actions/fileActions";
import clsx from "clsx";
import { Loader2, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { ja } from "../../i18n/ja";
import {
  deleteToTrash,
  setClipboardFiles,
  showShellContextMenu,
  startOsDrag,
} from "../../ipc/commands";
import { useDirectoryStore } from "../../stores/directoryStore";
import { useFileOpsStore } from "../../stores/fileOpsStore";
import { useSearchStore } from "../../stores/searchStore";
import { useSettingsStore } from "../../stores/settingsStore";
import { useTabsStore } from "../../stores/tabsStore";
import { appAlert, appConfirm, useUiStore } from "../../stores/uiStore";
import { useUndoStore } from "../../stores/undoStore";
import { FileRowIcon } from "../filelist/FileRowIcon";
import type { FileEntry } from "../../types/fs";
import { formatBytes, formatDate } from "../../utils/format";

const parentOf = (p: string) => p.slice(0, p.lastIndexOf("\\")) || p;

/** 検索結果の1行。ペインの行と同じくドラッグ元になれる */
function SearchResultRow({
  entry,
  top,
  selected,
  dragPaths,
  dragDirPaths,
  onClick,
  onDoubleClick,
  onContextMenu,
}: {
  entry: FileEntry;
  top: number;
  selected: boolean;
  dragPaths: string[];
  dragDirPaths: string[];
  onClick: (e: React.MouseEvent) => void;
  onDoubleClick: () => void;
  onContextMenu: (e: React.MouseEvent) => void;
}) {
  const drag = useDraggable({
    id: `search-drag:${entry.path}`,
    data: { kind: "file", path: entry.path, paths: dragPaths, dirPaths: dragDirPaths },
  });
  return (
    <div
      ref={drag.setNodeRef}
      {...drag.listeners}
      className={clsx("search-result-row", { selected })}
      style={{ transform: `translateY(${top}px)` }}
      // Alt+ドラッグ = OSへのドラッグアウト (ペインの行と同じ)
      onPointerDownCapture={(e) => {
        if (e.altKey && e.button === 0) {
          e.stopPropagation();
          e.preventDefault();
          void startOsDrag(dragPaths).catch(() => {});
        }
      }}
      onClick={onClick}
      onDoubleClick={onDoubleClick}
      onContextMenu={onContextMenu}
      title={entry.path}
    >
      <span className="name" style={{ flex: "0 0 38%" }}>
        <FileRowIcon entry={entry} />
        <span className="name-text">{entry.name}</span>
      </span>
      <span className="parent-path" style={{ flex: 1 }}>
        {entry.path.slice(0, entry.path.length - entry.name.length - 1)}
      </span>
      <span className="num" style={{ width: 90, textAlign: "right" }}>
        {entry.isDir ? "" : formatBytes(entry.size)}
      </span>
      <span className="date" style={{ width: 130 }}>
        {formatDate(entry.modifiedMs)}
      </span>
    </div>
  );
}

/** 検索結果を第3のペインとして表示するオーバーレイ */
export function SearchResultsOverlay() {
  const s = useSearchStore();
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [anchorIndex, setAnchorIndex] = useState<number | null>(null);
  const [focusIndex, setFocusIndex] = useState<number | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);

  const virtualizer = useVirtualizer({
    count: s.entries.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => 30,
    overscan: 12,
  });

  useEffect(() => {
    if (!s.open) return;
    setSelected(new Set());
    setAnchorIndex(null);
    setFocusIndex(null);
  }, [s.open, s.searchId]);

  // ペインと同等のキーボード操作: ↑↓移動(Shiftで範囲) / Enter開く / Space=プレビュー /
  // Ctrl+A全選択 / Ctrl+C・Xコピー / Delete削除 / Escで閉じる
  useEffect(() => {
    if (!s.open) return;
    const onKey = (e: KeyboardEvent) => {
      // プレビュー等のダイアログや確認が上に開いているときはそちらに任せる
      const ui = useUiStore.getState();
      if (ui.dialog || ui.confirm) return;
      const state = useSearchStore.getState();
      const selectedPaths = () => {
        if (selected.size > 0) return [...selected];
        const focused = focusIndex != null ? state.entries[focusIndex] : undefined;
        return focused ? [focused.path] : [];
      };
      if (e.key === "Escape") {
        e.stopPropagation();
        state.close();
        return;
      }
      if (e.key === "ArrowUp" || e.key === "ArrowDown") {
        e.preventDefault();
        e.stopPropagation();
        const step = e.key === "ArrowUp" ? -1 : 1;
        const base = focusIndex ?? (step === 1 ? -1 : state.entries.length);
        const next = Math.min(state.entries.length - 1, Math.max(0, base + step));
        virtualizer.scrollToIndex(next, { align: "auto" });
        setFocusIndex(next);
        if (e.shiftKey && anchorIndex != null) {
          const [from, to] = [Math.min(anchorIndex, next), Math.max(anchorIndex, next)];
          setSelected(new Set(state.entries.slice(from, to + 1).map((x) => x.path)));
        } else {
          setAnchorIndex(next);
          setSelected(new Set([state.entries[next].path]));
        }
        return;
      }
      if (e.ctrlKey && (e.key === "a" || e.key === "A")) {
        e.preventDefault();
        e.stopPropagation();
        setSelected(new Set(state.entries.map((x) => x.path)));
        return;
      }
      if (e.ctrlKey && ["c", "C", "x", "X"].includes(e.key)) {
        const paths = selectedPaths();
        if (paths.length === 0) return;
        e.preventDefault();
        e.stopPropagation();
        const cut = e.key === "x" || e.key === "X";
        void setClipboardFiles(paths, cut);
        useFileOpsStore.getState().setClipboard({ paths, mode: cut ? "cut" : "copy" });
        if (!cut) {
          useFileOpsStore.getState().finishOp("", ja.fileOp.copiedToClipboard(paths.length));
        }
        return;
      }
      if (e.key === "Delete") {
        const paths = selectedPaths();
        if (paths.length === 0) return;
        e.preventDefault();
        e.stopPropagation();
        const hasNetwork = paths.some((p) => p.startsWith("\\\\"));
        void appConfirm(ja.dialogs.confirmDelete(paths.length, hasNetwork), {
          title: ja.dialogs.confirmDeleteTitle,
          okLabel: ja.contextMenu.delete,
          danger: true,
        }).then(async (ok) => {
          if (!ok) return;
          try {
            const outcome = await deleteToTrash(paths);
            if (outcome.deleted.length > 0) {
              useUndoStore.getState().push({
                kind: "delete",
                paths: outcome.deleted,
                desc: ja.undo.deleteDesc(outcome.deleted.length),
              });
              useSearchStore.getState().removeEntries(outcome.deleted);
            }
            setSelected(new Set());
            if (outcome.errors.length > 0) {
              void appAlert(
                `${outcome.errors.join("\n")}\n${ja.dialogs.opFailedHint}`,
                ja.dialogs.opFailedDelete,
              );
            }
          } catch (err) {
            // 使用中ファイルなどで削除に失敗したらポップアップで通知する
            void appAlert(`${String(err)}\n${ja.dialogs.opFailedHint}`, ja.dialogs.opFailedDelete);
          } finally {
            for (const p of new Set(paths.map(parentOf))) {
              useDirectoryStore.getState().reloadByPath(p);
            }
          }
        });
        return;
      }
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        e.stopPropagation();
        const entry = focusIndex != null ? state.entries[focusIndex] : undefined;
        if (entry) {
          if (e.key === "Enter") {
            openResult(entry);
          } else if (!entry.isDir) {
            useUiStore.getState().openDialog({
              kind: "preview",
              path: entry.path,
              name: entry.name,
              ext: entry.ext,
              size: entry.size,
            });
          }
        }
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [s.open, virtualizer, selected, anchorIndex, focusIndex]);

  if (!s.open) return null;

  const openResult = (entry: FileEntry) => {
    if (entry.isDir) {
      const tabs = useTabsStore.getState();
      tabs.openTab(tabs.activePaneId, entry.path);
      useSearchStore.getState().close();
    } else {
      void openFileDefault(entry.path);
    }
  };

  const handleRowClick = (e: React.MouseEvent, entry: FileEntry, index: number) => {
    if (e.shiftKey && anchorIndex != null) {
      const [from, to] = [Math.min(anchorIndex, index), Math.max(anchorIndex, index)];
      setSelected(new Set(s.entries.slice(from, to + 1).map((x) => x.path)));
    } else if (e.ctrlKey) {
      const next = new Set(selected);
      if (next.has(entry.path)) next.delete(entry.path);
      else next.add(entry.path);
      setSelected(next);
      setAnchorIndex(index);
    } else {
      setSelected(new Set([entry.path]));
      setAnchorIndex(index);
    }
    setFocusIndex(index);
  };

  const contextMenu = (e: React.MouseEvent, entry: FileEntry, index: number) => {
    e.preventDefault();
    let paths: string[];
    if (selected.has(entry.path)) {
      paths = [...selected];
    } else {
      paths = [entry.path];
      setSelected(new Set([entry.path]));
      setAnchorIndex(index);
      setFocusIndex(index);
    }
    void showShellContextMenu(paths, [], useSettingsStore.getState().hiddenMenuItems)
      .then(() => {
        // シェル側の操作(削除・貼り付け等)をペインへ反映するため遅延リロード
        setTimeout(() => {
          for (const p of new Set(paths.map(parentOf))) {
            useDirectoryStore.getState().reloadByPath(p);
          }
        }, 800);
      })
      .catch(() => {});
  };

  /** その行をドラッグしたときに一緒に運ぶパス (選択に含まれれば選択全体) */
  const dragPathsFor = (entry: FileEntry) =>
    selected.has(entry.path) ? [...selected] : [entry.path];
  const dirPathsFor = (paths: string[]) => {
    const byPath = new Map(s.entries.map((x) => [x.path, x.isDir]));
    return paths.filter((p) => byPath.get(p));
  };

  return (
    <div
      className="dialog-backdrop"
      onMouseDown={() => useSearchStore.getState().close()}
    >
      <div className="search-pane" onMouseDown={(e) => e.stopPropagation()}>
        <div className="search-pane-header">
        {s.loading ? (
          <Loader2 size={14} className="spin" />
        ) : null}
        <span className="label">
          {s.loading
            ? ja.search.searching(s.query)
            : `${ja.search.results(s.query, s.entries.length)}${s.truncated ? ` ${ja.search.truncated}` : ""}`}
        </span>
        <span className="sub" title={s.root}>
          {s.root}
        </span>
        <button
          className="icon-button"
          title={ja.search.clear}
          onClick={() => useSearchStore.getState().close()}
        >
          <X size={15} />
        </button>
      </div>
      <div className="file-list-header">
        <span className="col" style={{ flex: "0 0 38%" }}>
          {ja.columns.name}
        </span>
        <span className="col" style={{ flex: 1 }}>
          {ja.search.location}
        </span>
        <span className="col" style={{ width: 90 }}>
          {ja.columns.size}
        </span>
        <span className="col" style={{ width: 130 }}>
          {ja.columns.modified}
        </span>
      </div>
      <div className="search-pane-body" ref={scrollRef}>
        {s.error ? (
          <div className="file-list-empty" style={{ color: "var(--color-danger)" }}>
            {s.error}
          </div>
        ) : s.entries.length === 0 && !s.loading ? (
          <div className="file-list-empty">{ja.list.empty}</div>
        ) : (
          <div style={{ height: virtualizer.getTotalSize(), position: "relative" }}>
            {virtualizer.getVirtualItems().map((item) => {
              const entry = s.entries[item.index];
              const paths = dragPathsFor(entry);
              return (
                <SearchResultRow
                  key={entry.path}
                  entry={entry}
                  top={item.start}
                  selected={selected.has(entry.path)}
                  dragPaths={paths}
                  dragDirPaths={dirPathsFor(paths)}
                  onClick={(e) => handleRowClick(e, entry, item.index)}
                  onDoubleClick={() => openResult(entry)}
                  onContextMenu={(e) => contextMenu(e, entry, item.index)}
                />
              );
            })}
          </div>
        )}
        </div>
      </div>
    </div>
  );
}
