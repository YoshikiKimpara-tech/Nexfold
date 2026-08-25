import { ArrowLeft, ArrowRight, ArrowUp, Check, Copy, Search, X } from "lucide-react";
import { useEffect, useState } from "react";
import { ja } from "../../i18n/ja";
import { setClipboardText } from "../../ipc/commands";
import { useDirectoryStore } from "../../stores/directoryStore";
import { useTabsStore, type PaneId } from "../../stores/tabsStore";

interface Props {
  paneId: PaneId;
}

export function PathBar({ paneId }: Props) {
  const pane = useTabsStore((s) => s.panes[paneId]);
  const tab = pane.tabs.find((t) => t.id === pane.activeTabId) ?? pane.tabs[0];
  const { navigate, goBack, goForward, goUp } = useTabsStore.getState();
  const searchQuery = useDirectoryStore((s) => s.views[tab.id]?.searchQuery ?? null);

  const [input, setInput] = useState(tab.path);
  const [copied, setCopied] = useState(false);
  useEffect(() => setInput(tab.path), [tab.path, tab.id]);

  const copyPath = () => {
    void setClipboardText(tab.path).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1200);
    });
  };

  const canBack = tab.historyIndex > 0;
  const canForward = tab.historyIndex < tab.history.length - 1;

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
      <input
        value={input}
        placeholder={ja.toolbar.pathPlaceholder}
        spellCheck={false}
        onChange={(e) => setInput(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && input.trim()) navigate(paneId, input.trim());
          if (e.key === "Escape") setInput(tab.path);
        }}
        onFocus={(e) => e.target.select()}
      />
      <button className="icon-button" title={ja.toolbar.copyPath} onClick={copyPath}>
        {copied ? <Check size={14} color="var(--color-accent)" /> : <Copy size={14} />}
      </button>
      {searchQuery != null && (
        <div className="search-chip" title={ja.search.results(searchQuery, 0).split(":")[0]}>
          <Search size={13} />
          <span className="chip-label">{searchQuery}</span>
          <button
            className="icon-button"
            style={{ width: 20, height: 20 }}
            title={ja.search.clear}
            onClick={() => useDirectoryStore.getState().clearSearch(tab.id)}
          >
            <X size={12} />
          </button>
        </div>
      )}
    </div>
  );
}
