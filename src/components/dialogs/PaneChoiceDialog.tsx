import { ja } from "../../i18n/ja";
import { useSettingsStore, type Layout } from "../../stores/settingsStore";
import { visiblePaneIds, type PaneId } from "../../stores/tabsStore";
import { useUiStore } from "../../stores/uiStore";
import { useWorkspacesStore } from "../../stores/workspacesStore";

/** ペインの呼び名 (2分割は向きで左右/上下、4分割は左上・右上・左下・右下) */
export function paneName(paneId: PaneId, layout: Layout, direction: "row" | "column"): string {
  const n = ja.workspace.paneNames;
  if (layout === "quad") {
    return { left: n.topLeft, right: n.topRight, bottomLeft: n.bottomLeft, bottomRight: n.bottomRight }[
      paneId
    ];
  }
  if (direction === "column") return paneId === "left" ? n.top : n.bottom;
  return paneId === "left" ? n.left : n.right;
}

/** シングルペイン保存のワークスペースを、分割表示中に開くときのペイン選択 */
export function PaneChoiceDialog() {
  const dialog = useUiStore((s) => s.dialog);
  const closeDialog = useUiStore((s) => s.closeDialog);
  const layout = useSettingsStore((s) => s.layout);
  const direction = useSettingsStore((s) => s.paneDirection);

  if (dialog?.kind !== "paneChoice") return null;

  const pick = (paneId: PaneId) => {
    useWorkspacesStore.getState().applyToPane(dialog.workspaceName, paneId);
    closeDialog();
  };

  return (
    <div className="dialog-backdrop" onMouseDown={closeDialog}>
      <div className="dialog" onMouseDown={(e) => e.stopPropagation()}>
        <div className="dialog-title">{ja.workspace.paneChoiceTitle}</div>
        <div>{ja.workspace.paneChoiceBody(dialog.workspaceName)}</div>
        <div className="dialog-buttons">
          <button className="button secondary" onClick={closeDialog}>
            {ja.dialogs.cancel}
          </button>
          {visiblePaneIds(layout).map((id) => (
            <button key={id} className="button primary" onClick={() => pick(id)}>
              {paneName(id, layout, direction)}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
