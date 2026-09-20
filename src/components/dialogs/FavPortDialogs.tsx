import { save } from "@tauri-apps/plugin-dialog";
import { useMemo, useState } from "react";
import { ja } from "../../i18n/ja";
import { writeTextFile } from "../../ipc/commands";
import { useFavoritesStore } from "../../stores/favoritesStore";
import { useFileOpsStore } from "../../stores/fileOpsStore";
import { useUiStore } from "../../stores/uiStore";

/** お気に入りのエクスポート (グループ選択) ダイアログ */
export function FavExportDialog() {
  const dialog = useUiStore((s) => s.dialog);
  if (dialog?.kind !== "favExport") return null;
  return <ExportInner />;
}

function ExportInner() {
  const closeDialog = useUiStore((s) => s.closeDialog);
  const groups = useFavoritesStore((s) => s.groups);
  const favorites = useFavoritesStore((s) => s.favorites);
  const tops = groups.filter((g) => !g.parent);
  const [ungrouped, setUngrouped] = useState(true);
  const [selected, setSelected] = useState<Set<string>>(
    () => new Set(tops.map((g) => g.name)),
  );

  const groupNames = new Set(groups.map((g) => g.name));
  const ungroupedCount = favorites.filter((f) => !f.group || !groupNames.has(f.group)).length;
  const countOf = (top: string) => {
    const subs = new Set(
      groups.filter((g) => g.name === top || g.parent === top).map((g) => g.name),
    );
    return favorites.filter((f) => f.group != null && subs.has(f.group)).length;
  };

  const doExport = async () => {
    const json = useFavoritesStore.getState().exportJson(ungrouped, [...selected]);
    const count = (JSON.parse(json) as { favorites: unknown[] }).favorites.length;
    const path = await save({
      defaultPath: "favorites.json",
      filters: [{ name: "JSON", extensions: ["json"] }],
    });
    if (!path) return;
    await writeTextFile(path, json);
    closeDialog();
    useFileOpsStore.getState().finishOp("", ja.favPort.exported(count));
  };

  return (
    <div className="dialog-backdrop" onMouseDown={closeDialog}>
      <div className="dialog" onMouseDown={(e) => e.stopPropagation()}>
        <div className="dialog-title">{ja.favPort.exportTitle}</div>
        <div className="fav-port-list">
          <label className="settings-row" style={{ justifyContent: "flex-start", gap: 8 }}>
            <input
              type="checkbox"
              checked={ungrouped}
              onChange={(e) => setUngrouped(e.target.checked)}
            />
            <span>
              {ja.favPort.ungrouped} ({ungroupedCount})
            </span>
          </label>
          {tops.map((g) => (
            <label
              key={g.name}
              className="settings-row"
              style={{ justifyContent: "flex-start", gap: 8 }}
            >
              <input
                type="checkbox"
                checked={selected.has(g.name)}
                onChange={(e) => {
                  const next = new Set(selected);
                  if (e.target.checked) next.add(g.name);
                  else next.delete(g.name);
                  setSelected(next);
                }}
              />
              <span>
                {g.name} ({countOf(g.name)})
              </span>
            </label>
          ))}
        </div>
        <div className="dialog-buttons">
          <button className="button secondary" onClick={closeDialog}>
            {ja.dialogs.cancel}
          </button>
          <button className="button primary" onClick={() => void doExport()}>
            {ja.favPort.exportButton}
          </button>
        </div>
      </div>
    </div>
  );
}

/** お気に入りのインポート (追加 / 完全上書き) ダイアログ */
export function FavImportDialog() {
  const dialog = useUiStore((s) => s.dialog);
  if (dialog?.kind !== "favImport") return null;
  return <ImportInner json={dialog.json} />;
}

function ImportInner({ json }: { json: string }) {
  const closeDialog = useUiStore((s) => s.closeDialog);
  const summary = useMemo(() => {
    try {
      const d = JSON.parse(json) as { favorites?: unknown[]; groups?: unknown[] };
      if (!Array.isArray(d.favorites) || !Array.isArray(d.groups)) return null;
      return { favorites: d.favorites.length, groups: d.groups.length };
    } catch {
      return null;
    }
  }, [json]);

  const apply = (mode: "merge" | "replace") => {
    try {
      const r = useFavoritesStore.getState().importJson(json, mode);
      closeDialog();
      useFileOpsStore.getState().finishOp("", ja.favPort.imported(r.favorites, r.groups));
    } catch (e) {
      closeDialog();
      useFileOpsStore.getState().finishOp("", ja.fileOp.error(String(e)));
    }
  };

  return (
    <div className="dialog-backdrop" onMouseDown={closeDialog}>
      <div className="dialog" onMouseDown={(e) => e.stopPropagation()}>
        <div className="dialog-title">{ja.favPort.importTitle}</div>
        <div className="confirm-message">
          {summary
            ? ja.favPort.importSummary(summary.favorites, summary.groups)
            : ja.favPort.invalid}
        </div>
        <div className="dialog-buttons">
          <button className="button secondary" onClick={closeDialog}>
            {ja.dialogs.cancel}
          </button>
          {summary && (
            <>
              <button className="button danger" onClick={() => apply("replace")}>
                {ja.favPort.replace}
              </button>
              <button className="button primary" onClick={() => apply("merge")}>
                {ja.favPort.merge}
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
