import { useDraggable, useDroppable } from "@dnd-kit/core";
import { desktopDir, downloadDir, pictureDir } from "@tauri-apps/api/path";
import { openPath } from "@tauri-apps/plugin-opener";
import clsx from "clsx";
import {
  ChevronDown,
  ChevronRight,
  Download,
  FileText,
  Folder,
  HardDrive,
  Image,
  Monitor,
  Pin,
  Usb,
  X,
} from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { listDrives } from "../../ipc/commands";
import { ja } from "../../i18n/ja";
import { useFavoritesStore, type Favorite } from "../../stores/favoritesStore";
import { useTabsStore } from "../../stores/tabsStore";
import { useUiStore, type MenuItem } from "../../stores/uiStore";
import type { DriveInfo } from "../../types/fs";
import { formatBytes } from "../../utils/format";

function openInActivePane(path: string) {
  const s = useTabsStore.getState();
  s.navigate(s.activePaneId, path);
}

/** ダウンロード/ピクチャなどの固定フォルダ(削除不可) */
function SystemFolderItem({ path, label, icon }: { path: string; label: string; icon: ReactNode }) {
  const drop = useDroppable({ id: `sys:${path}`, data: { type: "fav", dir: path } });
  const drag = useDraggable({
    id: `sys-drag:${path}`,
    data: { kind: "favorite", path, isDir: true },
  });
  return (
    <button
      ref={(el) => {
        drop.setNodeRef(el);
        drag.setNodeRef(el);
      }}
      {...drag.listeners}
      className={clsx("sidebar-item", { "drop-target": drop.isOver })}
      title={path}
      onClick={() => openInActivePane(path)}
    >
      {icon}
      <span className="label">{label}</span>
    </button>
  );
}

function favoriteContextMenu(e: React.MouseEvent, favorite: Favorite) {
  e.preventDefault();
  const fav = useFavoritesStore.getState();
  const items: MenuItem[] = [];
  for (const g of fav.groups) {
    if (favorite.group !== g) {
      items.push({
        label: ja.sidebar.moveToGroup(g),
        onClick: () => fav.setGroup(favorite.path, g),
      });
    }
  }
  items.push({
    label: ja.sidebar.newGroup,
    onClick: () =>
      useUiStore.getState().openDialog({
        kind: "input",
        title: ja.sidebar.newGroupTitle,
        placeholder: ja.sidebar.newGroupPlaceholder,
        onSubmit: (name) => {
          const s = useFavoritesStore.getState();
          s.addGroup(name);
          s.setGroup(favorite.path, name.trim());
        },
      }),
  });
  if (favorite.group) {
    items.push({
      label: ja.sidebar.removeFromGroup,
      onClick: () => fav.setGroup(favorite.path, null),
    });
  }
  items.push({ separator: true, label: "" });
  items.push({
    label: ja.contextMenu.unpinFromFavorites,
    danger: true,
    onClick: () => fav.unpin(favorite.path),
  });
  useUiStore.getState().openMenu(e.clientX, e.clientY, items);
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
      className={clsx("sidebar-item", { "drop-target": drop.isOver, grouped: !!favorite.group })}
      title={favorite.path}
      onClick={() => (isFile ? void openPath(favorite.path) : openInActivePane(favorite.path))}
      onContextMenu={(e) => favoriteContextMenu(e, favorite)}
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
        <div className="drive-free">
          {ja.sidebar.freeOf(formatBytes(drive.freeBytes), formatBytes(drive.totalBytes))}
        </div>
      </span>
    </button>
  );
}

export function Sidebar() {
  const favorites = useFavoritesStore((s) => s.favorites);
  const groups = useFavoritesStore((s) => s.groups);
  const collapsed = useFavoritesStore((s) => s.collapsed);
  const toggleCollapsed = useFavoritesStore((s) => s.toggleCollapsed);
  const [drives, setDrives] = useState<DriveInfo[]>([]);
  const [systemDirs, setSystemDirs] = useState<{
    desktop: string;
    downloads: string;
    pictures: string;
  } | null>(null);

  useEffect(() => {
    void listDrives().then(setDrives).catch(() => setDrives([]));
    void Promise.all([desktopDir(), downloadDir(), pictureDir()])
      .then(([desktop, downloads, pictures]) => setSystemDirs({ desktop, downloads, pictures }))
      .catch(() => setSystemDirs(null));
  }, []);

  return (
    <div className="sidebar">
      {systemDirs && (
        <>
          <SystemFolderItem
            path={systemDirs.desktop}
            label={ja.sidebar.desktop}
            icon={<Monitor size={14} color="var(--color-text-muted)" />}
          />
          <SystemFolderItem
            path={systemDirs.downloads}
            label={ja.sidebar.downloads}
            icon={<Download size={14} color="var(--color-text-muted)" />}
          />
          <SystemFolderItem
            path={systemDirs.pictures}
            label={ja.sidebar.pictures}
            icon={<Image size={14} color="var(--color-text-muted)" />}
          />
        </>
      )}

      <div className="sidebar-section-title" style={{ marginTop: systemDirs ? 12 : 0 }}>
        {ja.sidebar.favorites}
      </div>
      {favorites.length === 0 ? (
        <div className="sidebar-empty">{ja.sidebar.noFavorites}</div>
      ) : (
        <>
          {favorites
            .filter((f) => !f.group || !groups.includes(f.group))
            .map((f) => (
              <FavoriteItem key={f.path} favorite={f} />
            ))}
          {groups.map((g) => {
            const members = favorites.filter((f) => f.group === g);
            const isCollapsed = collapsed.includes(g);
            return (
              <div key={g}>
                <button
                  className="sidebar-item group-header"
                  onClick={() => toggleCollapsed(g)}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    useUiStore.getState().openMenu(e.clientX, e.clientY, [
                      {
                        label: ja.sidebar.renameGroup,
                        onClick: () =>
                          useUiStore.getState().openDialog({
                            kind: "input",
                            title: ja.sidebar.renameGroupTitle,
                            initial: g,
                            onSubmit: (name) =>
                              useFavoritesStore.getState().renameGroup(g, name),
                          }),
                      },
                      { separator: true, label: "" },
                      {
                        label: ja.sidebar.deleteGroup,
                        danger: true,
                        onClick: () => useFavoritesStore.getState().removeGroup(g),
                      },
                    ]);
                  }}
                >
                  {isCollapsed ? <ChevronRight size={13} /> : <ChevronDown size={13} />}
                  <Folder size={13} color="var(--color-text-muted)" />
                  <span className="label">{g}</span>
                  <span className="sub">{members.length}</span>
                </button>
                {!isCollapsed && members.map((f) => <FavoriteItem key={f.path} favorite={f} />)}
              </div>
            );
          })}
        </>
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
