import { useDraggable, useDroppable } from "@dnd-kit/core";
import clsx from "clsx";
import { Check, Copy } from "lucide-react";
import { memo, useState } from "react";
import { ja } from "../../i18n/ja";
import { COPY_COL_WIDTH } from "./ColumnHeader";
import { FileRowIcon } from "./FileRowIcon";
import { setClipboardText, startOsDrag } from "../../ipc/commands";
import { useDirectoryStore, type FolderSize } from "../../stores/directoryStore";
import { useFileOpsStore } from "../../stores/fileOpsStore";
import type { ColumnKey } from "../../stores/settingsStore";
import { useUiStore } from "../../stores/uiStore";
import type { FileEntry } from "../../types/fs";
import { formatBytes, formatDate } from "../../utils/format";

export interface RowColumn {
  key: ColumnKey;
  width: number;
}

interface Props {
  entry: FileEntry;
  tabId: string;
  index: number;
  selected: boolean;
  columns: RowColumn[];
  folderSize: FolderSize | undefined;
  top: number;
  /** 検索結果表示時: 親フォルダパスを併記 */
  showParent: boolean;
  onClick: (e: React.MouseEvent, index: number) => void;
  onDoubleClick: (entry: FileEntry) => void;
  onContextMenu: (e: React.MouseEvent, index: number) => void;
}

export function columnValue(
  entry: FileEntry,
  key: ColumnKey,
  folderSize: FolderSize | undefined,
): string {
  switch (key) {
    case "size":
      // ファイルは自身のサイズ、フォルダはバックグラウンド計算した合計
      if (!entry.isDir) return formatBytes(entry.size);
      if (!folderSize) return "";
      return folderSize.done ? formatBytes(folderSize.bytes) : `${formatBytes(folderSize.bytes)}…`;
    case "ext":
      return entry.isDir ? ja.list.folderType : entry.ext;
    case "modified":
      return formatDate(entry.modifiedMs);
  }
}

export const FileRow = memo(function FileRow({
  entry,
  tabId,
  index,
  selected,
  columns,
  folderSize,
  top,
  showParent,
  onClick,
  onDoubleClick,
  onContextMenu,
}: Props) {
  const drag = useDraggable({
    id: `row:${tabId}:${entry.path}`,
    data: { kind: "file", path: entry.path, tabId },
  });
  const drop = useDroppable({
    id: `dir:${tabId}:${entry.path}`,
    data: { type: "dir", dir: entry.path },
    disabled: !entry.isDir,
  });
  const osDropTarget = useUiStore((s) => entry.isDir && s.osDropDir === entry.path);
  const isDragSource = useUiStore((s) => s.drag?.paths.includes(entry.path) ?? false);
  // 切り取り中の項目は Explorer 同様に薄く表示する
  const cutPending = useFileOpsStore(
    (s) => s.clipboard?.mode === "cut" && s.clipboard.paths.includes(entry.path),
  );
  // コピー/移動直後の項目を一瞬ハイライト (上書きに気付けるように)
  const flashed = useUiStore((s) => s.flashPaths?.has(entry.path) ?? false);
  // パスコピー直後はチェックに変えて知らせる
  const [copied, setCopied] = useState(false);
  const copyPath = () => {
    void setClipboardText(entry.path).then(() => {
      setCopied(true);
      useFileOpsStore.getState().finishOp("", ja.list.pathCopied);
      window.setTimeout(() => setCopied(false), 1200);
    });
  };
  // Alt+ドラッグ = OSへのドラッグアウト(Teams・VSCode・ブラウザ・エクスプローラー等へドロップ可能)
  const beginOsDragOut = async () => {
    const view = useDirectoryStore.getState().views[tabId];
    const paths = view?.selection.has(entry.path) ? [...view.selection] : [entry.path];
    try {
      // シェルネイティブの DoDragDrop (エクスプローラーのドラッグと同じフォーマット一式)
      await startOsDrag(paths);
    } catch (e) {
      useFileOpsStore.getState().finishOp("", ja.fileOp.error(String(e)));
    }
  };

  return (
    <div
      ref={(el) => {
        drag.setNodeRef(el);
        drop.setNodeRef(el);
      }}
      {...drag.listeners}
      onPointerDownCapture={(e) => {
        if (e.altKey && e.button === 0) {
          e.stopPropagation();
          e.preventDefault();
          void beginOsDragOut();
        }
      }}
      className={clsx("file-row", {
        selected,
        "hidden-file": entry.isHidden,
        "cut-pending": cutPending,
        flash: flashed,
        "drop-target": (drop.isOver && !isDragSource) || osDropTarget,
        "drag-source": isDragSource,
      })}
      style={{ transform: `translateY(${top}px)` }}
      onClick={(e) => onClick(e, index)}
      onDoubleClick={() => onDoubleClick(entry)}
      onContextMenu={(e) => onContextMenu(e, index)}
      data-path={entry.path}
      data-is-dir={entry.isDir ? "1" : undefined}
    >
      <div
        className="col col-name"
        // 名前列は残り幅を全部使う (他の列は右端に固定幅で張り付く)
        style={{ flex: "1 1 100px", minWidth: 100 }}
        title={showParent ? entry.path : entry.name}
      >
        <FileRowIcon entry={entry} />
        <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
          {entry.name}
        </span>
        {showParent && (
          <span className="parent-path">
            {entry.path.slice(0, entry.path.length - entry.name.length - 1)}
          </span>
        )}
      </div>
      {/* パスをコピー。行の選択・ドラッグ・ダブルクリックには渡さない */}
      <div className="col col-copy" style={{ width: COPY_COL_WIDTH }}>
        <button
          className={clsx("copy-path-btn", copied && "copied")}
          title={ja.list.copyPath}
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => {
            e.stopPropagation();
            copyPath();
          }}
          onDoubleClick={(e) => e.stopPropagation()}
        >
          {copied ? <Check size={13} /> : <Copy size={13} />}
        </button>
      </div>
      {columns.map((c) => (
        <div
          key={c.key}
          className="col"
          style={{ width: c.width, flexShrink: 0, display: "flex", alignItems: "center", gap: 4 }}
        >
          <span
            className={clsx("col-value", { num: c.key === "size" })}
            style={{
              overflow: "hidden",
              textOverflow: "ellipsis",
              whiteSpace: "nowrap",
              flex: 1,
              textAlign: "right",
            }}
          >
            {columnValue(entry, c.key, folderSize)}
          </span>
        </div>
      ))}
    </div>
  );
});
