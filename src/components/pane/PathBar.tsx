import { ArrowLeft, ArrowRight, ArrowUp, RotateCw } from "lucide-react";
import { useEffect, useState } from "react";
import { ja } from "../../i18n/ja";
import { useTabsStore, type PaneId } from "../../stores/tabsStore";

interface Props {
  paneId: PaneId;
}

export function PathBar({ paneId }: Props) {
  const pane = useTabsStore((s) => s.panes[paneId]);
  const tab = pane.tabs.find((t) => t.id === pane.activeTabId) ?? pane.tabs[0];
  const { navigate, goBack, goForward, goUp, refresh } = useTabsStore.getState();

  const [input, setInput] = useState(tab.path);
  useEffect(() => setInput(tab.path), [tab.path, tab.id]);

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
      <button className="icon-button" title={ja.toolbar.refresh} onClick={() => refresh(paneId)}>
        <RotateCw size={15} />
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
    </div>
  );
}
