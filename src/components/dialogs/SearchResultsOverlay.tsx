import { useVirtualizer } from "@tanstack/react-virtual";
import { openPath } from "@tauri-apps/plugin-opener";
import clsx from "clsx";
import { Loader2, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { ja } from "../../i18n/ja";
import { showShellContextMenu } from "../../ipc/commands";
import { useSearchStore } from "../../stores/searchStore";
import { useSettingsStore } from "../../stores/settingsStore";
import { useTabsStore } from "../../stores/tabsStore";
import { FileRowIcon } from "../filelist/FileRowIcon";
import type { FileEntry } from "../../types/fs";
import { formatBytes, formatDate } from "../../utils/format";

/** 検索結果を第3のペインとして表示するオーバーレイ */
export function SearchResultsOverlay() {
  const s = useSearchStore();
  const [selected, setSelected] = useState<string | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);

  const virtualizer = useVirtualizer({
    count: s.entries.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => 30,
    overscan: 12,
  });

  useEffect(() => {
    if (!s.open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        useSearchStore.getState().close();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [s.open]);

  if (!s.open) return null;

  const openResult = (entry: FileEntry) => {
    if (entry.isDir) {
      const tabs = useTabsStore.getState();
      tabs.openTab(tabs.activePaneId, entry.path);
      useSearchStore.getState().close();
    } else {
      void openPath(entry.path);
    }
  };

  const contextMenu = (e: React.MouseEvent, entry: FileEntry) => {
    e.preventDefault();
    setSelected(entry.path);
    void showShellContextMenu(
      [entry.path],
      [],
      useSettingsStore.getState().hiddenMenuItems,
    ).catch(() => {});
  };

  return (
    <div className="search-pane">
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
              return (
                <div
                  key={entry.path}
                  className={clsx("search-result-row", { selected: selected === entry.path })}
                  style={{ transform: `translateY(${item.start}px)` }}
                  onClick={() => setSelected(entry.path)}
                  onDoubleClick={() => openResult(entry)}
                  onContextMenu={(e) => contextMenu(e, entry)}
                  title={entry.path}
                >
                  <FileRowIcon entry={entry} />
                  <span className="name">{entry.name}</span>
                  <span className="parent-path">
                    {entry.path.slice(0, entry.path.length - entry.name.length - 1)}
                  </span>
                  <span className="num">{entry.isDir ? "" : formatBytes(entry.size)}</span>
                  <span className="date">{formatDate(entry.modifiedMs)}</span>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
