import { X } from "lucide-react";
import { ja } from "../../i18n/ja";
import { cancelFileOp } from "../../ipc/commands";
import { useFileOpsStore } from "../../stores/fileOpsStore";
import { formatBytes } from "../../utils/format";

/** コピー/移動などの進捗カード (右下に浮かせて表示。ステータスバーの細いバーより目立つように) */
export function OpsPanel() {
  const ops = useFileOpsStore((s) => s.ops);
  const list = Object.values(ops);
  if (list.length === 0) return null;
  return (
    <div className="ops-panel">
      {list.map((op) => {
        const ratio = op.totalBytes > 0 ? op.doneBytes / op.totalBytes : 0;
        const pct = Math.min(100, Math.round(ratio * 100));
        return (
          <div className="ops-card" key={op.opId}>
            <div className="ops-card-head">
              <span className="ops-card-title">
                {ja.fileOp.progressTitle(op.doneCount, op.totalCount)}
              </span>
              <span className="ops-card-pct">{pct}%</span>
              <button
                className="icon-button ops-card-cancel"
                title={ja.fileOp.cancel}
                onClick={() => void cancelFileOp(op.opId)}
              >
                <X size={14} />
              </button>
            </div>
            <div className="ops-card-name" title={op.currentName}>
              {op.currentName}
            </div>
            <div className="ops-track">
              <div style={{ width: `${pct}%` }} />
            </div>
            <div className="ops-card-bytes">
              {formatBytes(op.doneBytes)} / {formatBytes(op.totalBytes)}
            </div>
          </div>
        );
      })}
    </div>
  );
}
