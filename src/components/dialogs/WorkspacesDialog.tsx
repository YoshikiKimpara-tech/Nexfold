import { Columns2, LayoutGrid, Square, Trash2 } from "lucide-react";
import { useState } from "react";
import { ja } from "../../i18n/ja";
import { useFileOpsStore } from "../../stores/fileOpsStore";
import { useUiStore } from "../../stores/uiStore";
import { useWorkspacesStore, workspacePanes, workspaceTabCount } from "../../stores/workspacesStore";

export function WorkspacesDialog() {
  const dialog = useUiStore((s) => s.dialog);
  const closeDialog = useUiStore((s) => s.closeDialog);
  const workspaces = useWorkspacesStore((s) => s.workspaces);
  const [name, setName] = useState("");

  if (dialog?.kind !== "workspaces") return null;

  const save = () => {
    const n = name.trim();
    if (!n) return;
    useWorkspacesStore.getState().saveCurrent(n);
    useFileOpsStore.getState().finishOp("", ja.workspace.saved(n));
    setName("");
  };

  return (
    <div className="dialog-backdrop" onMouseDown={closeDialog}>
      <div className="dialog" onMouseDown={(e) => e.stopPropagation()}>
        <div className="dialog-title">{ja.workspace.title}</div>

        {workspaces.length === 0 ? (
          <div className="cleanup-hint">{ja.workspace.empty}</div>
        ) : (
          <div className="cleanup-list">
            {workspaces.map((w) => (
              <div key={w.name} className="cleanup-row">
                {w.layout === "quad" ? (
                  <LayoutGrid size={14} color="var(--color-text-muted)" />
                ) : w.layout === "dual" ? (
                  <Columns2 size={14} color="var(--color-text-muted)" />
                ) : (
                  <Square size={13} color="var(--color-text-muted)" />
                )}
                <span
                  className="label"
                  title={Object.values(workspacePanes(w))
                    .flatMap((p) => p.paths)
                    .join("\n")}
                >
                  {w.name}
                </span>
                <span className="sub">{workspaceTabCount(w)} タブ</span>
                <button
                  className="button secondary"
                  onClick={() => {
                    const done = useWorkspacesStore.getState().apply(w.name);
                    if (done) {
                      closeDialog();
                    } else {
                      // シングル保存をデュアル表示中に開く → ペインを選ばせる
                      useUiStore.getState().openDialog({
                        kind: "paneChoice",
                        workspaceName: w.name,
                      });
                    }
                  }}
                >
                  {ja.workspace.apply}
                </button>
                <button
                  className="icon-button"
                  title={ja.workspace.remove}
                  onClick={() => useWorkspacesStore.getState().remove(w.name)}
                >
                  <Trash2 size={14} />
                </button>
              </div>
            ))}
          </div>
        )}

        <div className="field">
          {ja.workspace.saveCurrent}
          <div style={{ display: "flex", gap: 8 }}>
            <input
              value={name}
              placeholder={ja.workspace.namePlaceholder}
              spellCheck={false}
              style={{ flex: 1, minWidth: 0 }}
              onChange={(e) => setName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") save();
              }}
            />
            <button className="button primary" disabled={!name.trim()} onClick={save}>
              {ja.workspace.save}
            </button>
          </div>
        </div>

        <div className="dialog-buttons">
          <button className="button secondary" onClick={closeDialog}>
            {ja.cleanup.close}
          </button>
        </div>
      </div>
    </div>
  );
}
