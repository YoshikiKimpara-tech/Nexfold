import { useDraggable, useDroppable } from "@dnd-kit/core";
import clsx from "clsx";
import { File, Folder } from "lucide-react";
import { memo } from "react";
import { useFileIcon } from "../../hooks/useFileIcon";
import { ja } from "../../i18n/ja";
import type { FolderSize } from "../../stores/directoryStore";
import type { ColumnSetting } from "../../stores/settingsStore";
import { useUiStore } from "../../stores/uiStore";
import type { FileEntry } from "../../types/fs";
import { formatBytes, formatDate } from "../../utils/format";

interface Props {
  entry: FileEntry;
  tabId: string;
  index: number;
  selected: boolean;
  columns: ColumnSetting[];
  folderSize: FolderSize | undefined;
  top: number;
  /** 検索結果表示時: 親フォルダパスを併記 */
  showParent: boolean;
  onClick: (e: React.MouseEvent, index: number) => void;
  onDoubleClick: (entry: FileEntry) => void;
  onContextMenu: (e: React.MouseEvent, index: number) => void;
}

function Icon({ entry }: { entry: FileEntry }) {
  const icon = useFileIcon(entry);
  if (icon) return <img src={icon} alt="" draggable={false} />;
  return entry.isDir ? (
    <Folder size={16} color="var(--color-accent)" />
  ) : (
    <File size={16} color="var(--color-text-muted)" />
  );
}

function columnValue(
  entry: FileEntry,
  key: ColumnSetting["key"],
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

  return (
    <div
      ref={(el) => {
        drag.setNodeRef(el);
        drop.setNodeRef(el);
      }}
      {...drag.listeners}
      className={clsx("file-row", {
        selected,
        "hidden-file": entry.isHidden,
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
      <div className="col col-name" title={showParent ? entry.path : entry.name}>
        <Icon entry={entry} />
        <span style={{ overflow: "hidden", textOverflow: "ellipsis", flexShrink: 0 }}>
          {entry.name}
        </span>
        {showParent && (
          <span className="parent-path">
            {entry.path.slice(0, entry.path.length - entry.name.length - 1)}
          </span>
        )}
      </div>
      {columns
        .filter((c) => c.visible)
        .map((c) => (
          <div
            key={c.key}
            className={clsx("col", { num: c.key === "size" })}
            style={{ width: c.width }}
          >
            {columnValue(entry, c.key, folderSize)}
          </div>
        ))}
    </div>
  );
});
