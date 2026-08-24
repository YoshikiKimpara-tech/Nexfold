import { useDraggable, useDroppable } from "@dnd-kit/core";
import { openPath } from "@tauri-apps/plugin-opener";
import clsx from "clsx";
import { FileText, HardDrive, Pin, Usb, X } from "lucide-react";
import { useEffect, useState } from "react";
import { listDrives } from "../../ipc/commands";
import { ja } from "../../i18n/ja";
import { useFavoritesStore, type Favorite } from "../../stores/favoritesStore";
import { useTabsStore } from "../../stores/tabsStore";
import type { DriveInfo } from "../../types/fs";
import { formatBytes } from "../../utils/format";

function openInActivePane(path: string) {
  const s = useTabsStore.getState();
  s.navigate(s.activePaneId, path);
}

function FavoriteItem({ favorite }: { favorite: Favorite }) {
  const unpin = useFavoritesStore((s) => s.unpin);
  const isFile = favorite.isDir === false;
  const drop = useDroppable({
    id: `fav:${favorite.path}`,
    data: { type: "fav", dir: favorite.path },
    disabled: isFile, // ファイルの中へはドロップできない
  });
  // お気に入り自体をドラッグしてペイン/タブへ「表示」できる
  const drag = useDraggable({
    id: `fav-drag:${favorite.path}`,
    data: { kind: "favorite", path: favorite.path, isDir: !isFile },
  });
  return (
    <button
      ref={(el) => {
        drop.setNodeRef(el);
        drag.setNodeRef(el);
      }}
      {...drag.listeners}
      className={clsx("sidebar-item", { "drop-target": drop.isOver })}
      title={favorite.path}
      onClick={() => (isFile ? void openPath(favorite.path) : openInActivePane(favorite.path))}
    >
      {isFile ? (
        <FileText size={14} color="var(--color-accent)" />
      ) : (
        <Pin size={14} color="var(--color-accent)" />
      )}
      <span className="label">{favorite.name}</span>
      <span
        className="icon-button"
        style={{ width: 18, height: 18 }}
        title={ja.contextMenu.unpinFromFavorites}
        onClick={(e) => {
          e.stopPropagation();
          unpin(favorite.path);
        }}
      >
        <X size={12} />
      </span>
    </button>
  );
}

function DriveItem({ drive }: { drive: DriveInfo }) {
  const drop = useDroppable({
    id: `drive:${drive.mountPoint}`,
    data: { type: "fav", dir: drive.mountPoint },
  });
  const used = drive.totalBytes > 0 ? (drive.totalBytes - drive.freeBytes) / drive.totalBytes : 0;
  return (
    <button
      ref={drop.setNodeRef}
      className={clsx("sidebar-item", { "drop-target": drop.isOver })}
      title={ja.sidebar.freeOf(formatBytes(drive.freeBytes), formatBytes(drive.totalBytes))}
      onClick={() => openInActivePane(drive.mountPoint)}
    >
      {drive.isRemovable ? (
        <Usb size={14} color="var(--color-text-muted)" />
      ) : (
        <HardDrive size={14} color="var(--color-text-muted)" />
      )}
      <span className="label">
        {drive.label ? `${drive.label} (${drive.mountPoint.replace(/\\$/, "")})` : drive.mountPoint}
        <div className="drive-gauge">
          <div style={{ width: `${Math.round(used * 100)}%` }} />
        </div>
      </span>
    </button>
  );
}

export function Sidebar() {
  const favorites = useFavoritesStore((s) => s.favorites);
  const [drives, setDrives] = useState<DriveInfo[]>([]);

  useEffect(() => {
    void listDrives().then(setDrives).catch(() => setDrives([]));
  }, []);

  return (
    <div className="sidebar">
      <div className="sidebar-section-title">{ja.sidebar.favorites}</div>
      {favorites.length === 0 ? (
        <div className="sidebar-empty">{ja.sidebar.noFavorites}</div>
      ) : (
        favorites.map((f) => <FavoriteItem key={f.path} favorite={f} />)
      )}

      <div className="sidebar-section-title" style={{ marginTop: 12 }}>
        {ja.sidebar.drives}
      </div>
      {drives.map((d) => (
        <DriveItem key={d.mountPoint} drive={d} />
      ))}
    </div>
  );
}
