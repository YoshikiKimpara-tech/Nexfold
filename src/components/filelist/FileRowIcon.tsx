import { File, Folder } from "lucide-react";
import { useFileIcon } from "../../hooks/useFileIcon";
import type { FileEntry } from "../../types/fs";

export function FileRowIcon({ entry }: { entry: FileEntry }) {
  const icon = useFileIcon(entry);
  if (icon) return <img src={icon} alt="" draggable={false} />;
  return entry.isDir ? (
    <Folder size={16} color="var(--color-accent)" />
  ) : (
    <File size={16} color="var(--color-text-muted)" />
  );
}
