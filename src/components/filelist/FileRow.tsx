import { useDraggable, useDroppable } from "@dnd-kit/core";
import clsx from "clsx";
import { Check, Copy } from "lucide-react";
import { memo, useState } from "react";
import { ja } from "../../i18n/ja";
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
  /** 名前列の幅 (ペイン別設定) */
  nameWidth: number;
  folderSize: FolderSize | undefined;
  top: number;
  /** 検索結果表示時: 親フォルダパスを併記 */
  showParent: boolean;
  onClick: (e: React.MouseEvent, index: number) => void;
  onDoubleClick: (entry: FileEntry) => void;
  onContextMenu: (e: React.MouseEvent, index: number) => void;
}

function columnValue(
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
  nameWidth,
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
  const [copied, setCopied] = useState(false);

  const copyPath = () => {
    void setClipboardText(entry.path).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1200);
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
        // ペイン幅が足りないときは名前列だけ縮めて他の列を見えるまま保つ
        style={{ width: nameWidth, flex: "0 1 auto", minWidth: 100 }}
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
      {columns.map((c, i) => (
        <div
          key={c.key}
          className="col"
          style={{ width: c.width, display: "flex", alignItems: "center", gap: 4 }}
        >
          <span
            className={clsx("col-value", { num: c.key === "size" })}
            style={{
              overflow: "hidden",
              textOverflow: "ellipsis",
              whiteSpace: "nowrap",
              // サイズ列は右寄せを維持しつつ、コピーボタンをその直後に置く
              flex: c.key === "size" ? 1 : undefined,
              textAlign: c.key === "size" ? "right" : undefined,
            }}
          >
            {columnValue(entry, c.key, folderSize)}
          </span>
          {i === columns.length - 1 && copyButton(copied, copyPath)}
        </div>
      ))}
      {columns.length === 0 && copyButton(copied, copyPath)}
    </div>
  );
});

/** 最終カラムの値の直後に置くパスコピーボタン */
function copyButton(copied: boolean, copyPath: () => void) {
  return (
    <button
      className="row-copy"
      title={ja.toolbar.copyPath}
      // 行のドラッグ開始・クリック選択・ダブルクリックを巻き込まない
      onPointerDownCapture={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
      onClick={(e) => {
        e.stopPropagation();
        copyPath();
      }}
    >
      {copied ? <Check size={13} color="var(--color-accent)" /> : <Copy size={13} />}
    </button>
  );
}
