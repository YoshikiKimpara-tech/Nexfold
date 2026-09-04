import { useEffect, useMemo, useRef, useState } from "react";
import { Folder, File as FileIcon } from "lucide-react";
import { openFileDefault } from "../../actions/fileActions";
import { ja } from "../../i18n/ja";
import { useFavoritesStore } from "../../stores/favoritesStore";
import { useRecentDirsStore } from "../../stores/recentDirsStore";
import { useTabsStore } from "../../stores/tabsStore";
import { useUiStore } from "../../stores/uiStore";

interface Item {
  label: string;
  path: string;
  kind: "fav" | "tab" | "recent";
  isDir: boolean;
}

const basename = (p: string) => p.replace(/[\\/]+$/, "").split("\\").pop() || p;

/** 部分列マッチのスコア (大きいほど良い、マッチしなければ null) */
function fuzzyScore(query: string, text: string): number | null {
  const q = query.toLowerCase();
  const t = text.toLowerCase();
  let ti = 0;
  let score = 0;
  let streak = 0;
  for (const ch of q) {
    const idx = t.indexOf(ch, ti);
    if (idx < 0) return null;
    streak = idx === ti ? streak + 1 : 1;
    // 連続一致と単語頭一致を優遇する
    score += streak * 2 + (idx === 0 || "\\/ ._-".includes(t[idx - 1]) ? 3 : 0);
    ti = idx + 1;
  }
  return score - t.length * 0.01; // 同点なら短い候補を優先
}

function buildItems(): Item[] {
  const seen = new Set<string>();
  const items: Item[] = [];
  const add = (item: Item) => {
    const key = item.path.replace(/[\\/]+$/, "").toLowerCase();
    if (!key || seen.has(key)) return;
    seen.add(key);
    items.push(item);
  };
  for (const f of useFavoritesStore.getState().favorites) {
    add({ label: f.name, path: f.path, kind: "fav", isDir: f.isDir !== false });
  }
  const tabs = useTabsStore.getState();
  for (const pane of Object.values(tabs.panes)) {
    for (const tab of pane.tabs) {
      for (const p of tab.history) {
        if (p) add({ label: basename(p), path: p, kind: "tab", isDir: true });
      }
    }
  }
  for (const p of useRecentDirsStore.getState().dirs) {
    add({ label: basename(p), path: p, kind: "recent", isDir: true });
  }
  return items;
}

const KIND_BONUS: Record<Item["kind"], number> = { fav: 50, tab: 20, recent: 0 };
const MAX_RESULTS = 15;

export function CommandPalette() {
  const dialog = useUiStore((s) => s.dialog);
  if (dialog?.kind !== "palette") return null;
  return <PaletteInner />;
}

function PaletteInner() {
  const closeDialog = useUiStore((s) => s.closeDialog);
  const [query, setQuery] = useState("");
  const [index, setIndex] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);

  const allItems = useMemo(buildItems, []);

  const results = useMemo(() => {
    const q = query.trim();
    if (!q) return allItems.slice(0, MAX_RESULTS);
    return allItems
      .map((item) => {
        // 名前マッチを優遇しつつ、パス全体でもマッチさせる
        const byName = fuzzyScore(q, item.label);
        const byPath = fuzzyScore(q, item.path);
        const score = Math.max(byName != null ? byName + 20 : -Infinity, byPath ?? -Infinity);
        return { item, score };
      })
      .filter((r) => r.score !== -Infinity)
      .sort((a, b) => b.score + KIND_BONUS[b.item.kind] - (a.score + KIND_BONUS[a.item.kind]))
      .slice(0, MAX_RESULTS)
      .map((r) => r.item);
  }, [query, allItems]);

  useEffect(() => setIndex(0), [query]);

  useEffect(() => {
    listRef.current
      ?.children[index]?.scrollIntoView({ block: "nearest" });
  }, [index]);

  const pick = (item: Item, newTab: boolean) => {
    closeDialog();
    const tabs = useTabsStore.getState();
    if (!item.isDir) {
      void openFileDefault(item.path);
    } else if (newTab) {
      tabs.openTab(tabs.activePaneId, item.path);
    } else {
      tabs.navigate(tabs.activePaneId, item.path);
    }
  };

  const badge = (kind: Item["kind"]) =>
    kind === "fav" ? ja.palette.badgeFav : kind === "tab" ? ja.palette.badgeTab : ja.palette.badgeRecent;

  return (
    <div className="palette-backdrop" onMouseDown={closeDialog}>
      <div className="palette" onMouseDown={(e) => e.stopPropagation()}>
        <input
          autoFocus
          value={query}
          placeholder={ja.palette.placeholder}
          spellCheck={false}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              closeDialog();
            } else if (e.key === "ArrowDown") {
              e.preventDefault();
              setIndex((i) => Math.min(results.length - 1, i + 1));
            } else if (e.key === "ArrowUp") {
              e.preventDefault();
              setIndex((i) => Math.max(0, i - 1));
            } else if (e.key === "Enter" && results[index]) {
              e.preventDefault();
              pick(results[index], e.ctrlKey);
            }
          }}
        />
        <div className="palette-list" ref={listRef}>
          {results.length === 0 ? (
            <div className="palette-empty">{ja.palette.empty}</div>
          ) : (
            results.map((item, i) => (
              <button
                key={item.path}
                className={i === index ? "palette-item selected" : "palette-item"}
                onMouseMove={() => setIndex(i)}
                onClick={(e) => pick(item, e.ctrlKey)}
              >
                {item.isDir ? <Folder size={14} /> : <FileIcon size={14} />}
                <span className="palette-name">{item.label}</span>
                <span className="palette-path">{item.path}</span>
                <span className={`palette-badge kind-${item.kind}`}>{badge(item.kind)}</span>
              </button>
            ))
          )}
        </div>
        <div className="palette-hint">{ja.palette.hint}</div>
      </div>
    </div>
  );
}
