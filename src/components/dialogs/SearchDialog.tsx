import { open } from "@tauri-apps/plugin-dialog";
import { useEffect, useRef, useState } from "react";
import { activeContext } from "../../actions/fileActions";
import { ja } from "../../i18n/ja";
import { useDirectoryStore } from "../../stores/directoryStore";
import { useSettingsStore } from "../../stores/settingsStore";
import { useUiStore } from "../../stores/uiStore";

export function SearchDialog() {
  const dialog = useUiStore((s) => s.dialog);
  const closeDialog = useUiStore((s) => s.closeDialog);
  const isOpen = dialog?.kind === "search";

  const [query, setQuery] = useState("");
  const [root, setRoot] = useState("");
  const [includeHidden, setIncludeHidden] = useState(false);
  const queryRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!isOpen) return;
    const { view } = activeContext();
    setRoot(view?.path ?? "C:\\");
    setIncludeHidden(useSettingsStore.getState().showHidden);
    setQuery("");
    setTimeout(() => queryRef.current?.focus(), 0);
  }, [isOpen]);

  if (!isOpen) return null;

  const browse = async () => {
    const dir = await open({ directory: true, defaultPath: root });
    if (typeof dir === "string") setRoot(dir);
  };

  const run = () => {
    const q = query.trim();
    const r = root.trim();
    if (!q || !r) return;
    const { tab } = activeContext();
    useDirectoryStore.getState().startSearch(tab.id, q, includeHidden, r);
    closeDialog();
  };

  return (
    <div className="dialog-backdrop" onMouseDown={closeDialog}>
      <div className="dialog" onMouseDown={(e) => e.stopPropagation()}>
        <div className="dialog-title">{ja.search.title}</div>

        <label className="field">
          {ja.search.queryLabel}
          <input
            ref={queryRef}
            value={query}
            spellCheck={false}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") run();
              if (e.key === "Escape") closeDialog();
            }}
          />
        </label>

        <label className="field">
          {ja.search.rootLabel}
          <div style={{ display: "flex", gap: 8 }}>
            <input
              value={root}
              spellCheck={false}
              style={{ flex: 1, minWidth: 0 }}
              onChange={(e) => setRoot(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") run();
              }}
            />
            <button className="button secondary" onClick={() => void browse()}>
              {ja.search.browse}
            </button>
          </div>
        </label>

        <label className="check" style={{ display: "flex", alignItems: "center", gap: 6 }}>
          <input
            type="checkbox"
            checked={includeHidden}
            onChange={(e) => setIncludeHidden(e.target.checked)}
          />
          {ja.search.includeHidden}
        </label>

        <div className="dialog-buttons">
          <button className="button secondary" onClick={closeDialog}>
            {ja.dialogs.cancel}
          </button>
          <button className="button primary" disabled={!query.trim() || !root.trim()} onClick={run}>
            {ja.search.run}
          </button>
        </div>
      </div>
    </div>
  );
}
