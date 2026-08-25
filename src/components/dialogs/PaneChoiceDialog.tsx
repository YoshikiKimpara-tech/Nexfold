import { ja } from "../../i18n/ja";
import { useUiStore } from "../../stores/uiStore";
import { useWorkspacesStore } from "../../stores/workspacesStore";

/** シングルペイン保存のワークスペースを、デュアル表示中に開くときのペイン選択 */
export function PaneChoiceDialog() {
  const dialog = useUiStore((s) => s.dialog);
  const closeDialog = useUiStore((s) => s.closeDialog);

  if (dialog?.kind !== "paneChoice") return null;

  const pick = (paneId: "left" | "right") => {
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
          <button className="button primary" onClick={() => pick("left")}>
            {ja.workspace.leftPane}
          </button>
          <button className="button primary" onClick={() => pick("right")}>
            {ja.workspace.rightPane}
          </button>
        </div>
      </div>
    </div>
  );
}
