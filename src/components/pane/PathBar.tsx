import { ArrowLeft, ArrowRight, ArrowUp, Check, ChevronRight, Copy, History, Pin } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { ja } from "../../i18n/ja";
import { pathKind, setClipboardText } from "../../ipc/commands";
import { openFileDefault } from "../../actions/fileActions";
import { useFavoritesStore } from "../../stores/favoritesStore";
import { useRecentDirsStore } from "../../stores/recentDirsStore";
import { useTabsStore, type PaneId } from "../../stores/tabsStore";
import { useUiStore } from "../../stores/uiStore";

/** お気に入り登録用にパスを正規化(末尾セパレータ除去。ドライブルートは "C:\" を維持) */
function normalizeForPin(path: string): string {
  const trimmed = path.replace(/[\\/]+$/, "");
  return /^[A-Za-z]:$/.test(trimmed) ? `${trimmed}\\` : trimmed || path;
}

interface Props {
  paneId: PaneId;
}

interface Segment {
  label: string;
  path: string;
}

/** パスをクリック可能なセグメント列に分解する (ドライブ / UNC 対応) */
function pathSegments(path: string): Segment[] {
  const p = path.replace(/\//g, "\\").replace(/[\\]+$/, "");
  if (p.startsWith("\\\\")) {
    // UNC: \\server\share までを1つのルートセグメントにする
    const parts = p.slice(2).split("\\").filter(Boolean);
    if (parts.length < 2) return [{ label: p || path, path: p || path }];
    let acc = `\\\\${parts[0]}\\${parts[1]}`;
    const segs: Segment[] = [{ label: acc, path: acc }];
    for (const part of parts.slice(2)) {
      acc += `\\${part}`;
      segs.push({ label: part, path: acc });
    }
    return segs;
  }
  const parts = p.split("\\").filter(Boolean);
  if (parts.length === 0) return [{ label: path, path }];
  // ドライブルートは "C:\" の形で navigate する
  const segs: Segment[] = [{ label: parts[0], path: `${parts[0]}\\` }];
  let acc = parts[0];
  for (const part of parts.slice(1)) {
    acc += `\\${part}`;
    segs.push({ label: part, path: acc });
  }
  return segs;
}

export function PathBar({ paneId }: Props) {
  const pane = useTabsStore((s) => s.panes[paneId]);
  const tab = pane.tabs.find((t) => t.id === pane.activeTabId) ?? pane.tabs[0];
  const { navigate, goBack, goForward, goUp } = useTabsStore.getState();

  const [editing, setEditing] = useState(false);
  const [input, setInput] = useState(tab.path);
  const [copied, setCopied] = useState(false);
  const crumbsRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    setInput(tab.path);
    setEditing(false);
  }, [tab.path, tab.id]);

  // 深い階層では末尾(現在のフォルダ)が見えるよう右端へスクロール
  useEffect(() => {
    if (!editing && crumbsRef.current) {
      crumbsRef.current.scrollLeft = crumbsRef.current.scrollWidth;
    }
  }, [tab.path, editing]);

  const copyPath = () => {
    void setClipboardText(tab.path).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1200);
    });
  };

  const canBack = tab.historyIndex > 0;
  const canForward = tab.historyIndex < tab.history.length - 1;
  const segments = pathSegments(tab.path);
  // まっさらなタブはブレッドクラムではなく常にパス入力欄を出す
  const isBlank = !tab.path;

  // 表示中のフォルダをワンクリックでお気に入り登録/解除できる星ボタン
  const pinPath = normalizeForPin(tab.path);
  const pinned = useFavoritesStore((s) =>
    s.favorites.some((f) => f.path.toLowerCase() === pinPath.toLowerCase()),
  );
  const togglePinned = () => {
    const fav = useFavoritesStore.getState();
    if (pinned) fav.unpin(pinPath);
    else fav.pin(pinPath, true);
  };

  return (
    <div className="path-bar">
      <button
        className="icon-button"
        title={ja.toolbar.back}
        disabled={!canBack}
        onClick={() => goBack(paneId)}
      >
        <ArrowLeft size={16} />
      </button>
      <button
        className="icon-button"
        title={ja.toolbar.forward}
        disabled={!canForward}
        onClick={() => goForward(paneId)}
      >
        <ArrowRight size={16} />
      </button>
      <button className="icon-button" title={ja.toolbar.up} onClick={() => goUp(paneId)}>
        <ArrowUp size={16} />
      </button>
      {editing || isBlank ? (
        <input
          value={input}
          placeholder={ja.toolbar.pathPlaceholder}
          spellCheck={false}
          autoFocus
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && input.trim()) {
              const target = input.trim();
              const tabId = tab.id;
              const wasBlank = !tab.path;
              // ファイルのフルパスなら既定アプリで開く。それ以外は従来どおり移動
              void pathKind(target).then((kind) => {
                if (kind === "file") {
                  void openFileDefault(target);
                  // クイックオープン等の空タブから開いた場合はタブを残さない
                  if (wasBlank) useTabsStore.getState().closeTab(paneId, tabId);
                } else {
                  navigate(paneId, target);
                }
              });
              setEditing(false);
            }
            if (e.key === "Escape") {
              setInput(tab.path);
              setEditing(false);
            }
          }}
          onFocus={(e) => e.target.select()}
          onBlur={() => setEditing(false)}
        />
      ) : (
        <div
          ref={crumbsRef}
          className="path-crumbs"
          title={ja.toolbar.editPath}
          onClick={(e) => {
            // セグメントボタン以外(空き領域)のクリックで入力モードへ
            if (e.target === e.currentTarget) {
              setInput(tab.path);
              setEditing(true);
            }
          }}
        >
          {/* 長いパスでも右端にクリック用の余白を残す (押すと入力モードへ) */}
          {segments.map((seg, i) => (
            <span key={seg.path} className="crumb-unit">
              {i > 0 && <ChevronRight size={12} className="crumb-sep" />}
              <button
                className="crumb"
                title={seg.path}
                onClick={() => {
                  if (i < segments.length - 1) navigate(paneId, seg.path);
                }}
                onDoubleClick={() => {
                  // 現在のフォルダ(末尾)はダブルクリックでパス編集
                  if (i === segments.length - 1) {
                    setInput(tab.path);
                    setEditing(true);
                  }
                }}
              >
                {seg.label}
              </button>
            </span>
          ))}
          <span className="crumb-tail" />
        </div>
      )}
      <button className="icon-button" title={ja.toolbar.copyPath} onClick={copyPath}>
        {copied ? <Check size={14} color="var(--color-accent)" /> : <Copy size={14} />}
      </button>
      <button
        className="icon-button"
        title={ja.toolbar.history}
        onClick={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          const dirs = useRecentDirsStore.getState().dirs.slice(0, 20);
          useUiStore.getState().openMenu(
            r.left,
            r.bottom + 4,
            dirs.length
              ? dirs.map((d) => ({ label: d, onClick: () => navigate(paneId, d) }))
              : [{ label: ja.toolbar.historyEmpty, disabled: true }],
          );
        }}
      >
        <History size={15} />
      </button>
      <button
        className={pinned ? "icon-button active" : "icon-button"}
        title={pinned ? ja.contextMenu.unpinCurrentFromFavorites : ja.contextMenu.pinCurrentToFavorites}
        disabled={isBlank}
        onClick={togglePinned}
      >
        <Pin size={14} fill={pinned ? "currentColor" : "none"} />
      </button>
    </div>
  );
}
