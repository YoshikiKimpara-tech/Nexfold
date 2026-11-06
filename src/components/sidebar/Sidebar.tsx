import { useDraggable, useDroppable } from "@dnd-kit/core";
import { desktopDir, downloadDir, pictureDir } from "@tauri-apps/api/path";
import { openFileDefault } from "../../actions/fileActions";
import { openFavExport, pickFavImport } from "../../actions/favPortActions";
import clsx from "clsx";
import {
  ChevronDown,
  ChevronRight,
  Download,
  FileText,
  Folder,
  Globe,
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
import {
  orderedChildren,
  useFavoritesStore,
  type FavGroup,
  type Favorite,
} from "../../stores/favoritesStore";
import { useSettingsStore } from "../../stores/settingsStore";
import { useTabsStore } from "../../stores/tabsStore";
import { appConfirm, useUiStore, type MenuItem } from "../../stores/uiStore";
import type { DriveInfo } from "../../types/fs";
import { formatBytes } from "../../utils/format";

/** クリック: 仮開き (同パスのタブがあれば切替、なければ仮開きタブで表示。次の仮開きで置き換わる)。
 *  Ctrl+クリック: 今開いているタブに上書き表示 */
function openFolder(e: React.MouseEvent, path: string) {
  const s = useTabsStore.getState();
  if (e.ctrlKey) {
    s.navigate(s.activePaneId, path);
    return;
  }
  s.openPreviewTab(s.activePaneId, path);
}

/** ダブルクリック: 仮開きを確定して通常タブにする (シングルクリックで既に開いている) */
function pinFolder(path: string) {
  const s = useTabsStore.getState();
  const pane = s.panes[s.activePaneId];
  const norm = (p: string) => p.replace(/[\\/]+$/, "").toLowerCase();
  const tab = pane.tabs.find((t) => t.kind !== "chat" && norm(t.path) === norm(path));
  if (tab) s.pinTab(s.activePaneId, tab.id);
  else openFolderInTab(path);
}

/** 同じパスのタブがあればそれに切替、なければ新しいタブで開く(既存タブを上書きしない) */
function openFolderInTab(path: string) {
  const s = useTabsStore.getState();
  const pane = s.panes[s.activePaneId];
  const norm = (p: string) => p.replace(/[\\/]+$/, "").toLowerCase();
  const existing = pane.tabs.find((t) => norm(t.path) === norm(path));
  if (existing) s.activateTab(s.activePaneId, existing.id);
  // まっさらな新規タブがアクティブならそのタブで開く(空タブを放置しない)
  else if (!s.activeTab(s.activePaneId).path) s.navigate(s.activePaneId, path);
  else s.openTab(s.activePaneId, path);
}

/** お気に入りのドラッグを受けてグループへ移動させるヘッダー */
function GroupDropHeader({
  group,
  children,
  ...rest
}: { group: string | null; children: ReactNode } & React.ComponentProps<"button">) {
  const drop = useDroppable({
    id: `group:${group ?? " none"}`,
    data: { type: "group", group },
  });
  // ファイル行のドラッグはドロップでピン留めできるためハイライト対象にする
  const droppableDragging = useUiStore(
    (s) => s.drag?.kind === "favorite" || s.drag?.kind === "file",
  );
  // グループヘッダー自身もドラッグして並び替えできる (お気に入りタイトルは不可)
  const drag = useDraggable({
    id: `groupdrag:${group ?? " none"}`,
    data: { kind: "favGroup", group },
    disabled: group === null,
  });
  const groupDragging = useUiStore((s) => s.drag?.kind === "favGroup");
  const insertAfter = useUiStore((s) => s.dragOverAfter);
  return (
    <button
      ref={(el) => {
        drop.setNodeRef(el);
        drag.setNodeRef(el);
      }}
      {...drag.listeners}
      {...rest}
      className={clsx(rest.className, {
        "drop-target": drop.isOver && droppableDragging,
        "reorder-target": drop.isOver && groupDragging && !insertAfter,
        "reorder-target-after": drop.isOver && groupDragging && insertAfter,
      })}
    >
      {children}
    </button>
  );
}

/** お気に入りが空のときのヒント。ここへのドロップでもピン留めできる */
function EmptyFavoritesHint() {
  const drop = useDroppable({
    id: "group:__empty",
    data: { type: "group", group: null },
  });
  const fileDragging = useUiStore((s) => s.drag?.kind === "file");
  return (
    <div
      ref={drop.setNodeRef}
      className={clsx("sidebar-empty", { "drop-target": drop.isOver && fileDragging })}
    >
      {ja.sidebar.noFavorites}
    </div>
  );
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
      onClick={(e) => openFolder(e, path)}
      onDoubleClick={() => pinFolder(path)}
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
  // 表示名(ニックネーム)の変更。実フォルダ名は変えない
  items.push({
    label: ja.contextMenu.renameFavorite,
    onClick: () =>
      useUiStore.getState().openDialog({
        kind: "input",
        title: ja.contextMenu.renameFavoriteTitle,
        initial: favorite.name,
        allowEmpty: true,
        onSubmit: (name) => useFavoritesStore.getState().renameFavorite(favorite.path, name),
      }),
  });
  // グループへの出し入れ・並び替えはすべてドラッグ&ドロップで行う
  items.push({ separator: true, label: "" });
  items.push({
    label: ja.contextMenu.unpinFromFavorites,
    danger: true,
    onClick: () => fav.unpin(favorite.path),
  });
  useUiStore.getState().openMenu(e.clientX, e.clientY, items);
}

function FavoriteItem({ favorite, depth = 1 }: { favorite: Favorite; depth?: number }) {
  const unpin = useFavoritesStore((s) => s.unpin);
  const isFile = favorite.isDir === false;
  // ファイルの中へは転送できないが、並び替えの挿入先にはなるため droppable 自体は常に有効
  const drop = useDroppable({
    id: `fav:${favorite.path}`,
    data: { type: "fav", dir: isFile ? undefined : favorite.path, favPath: favorite.path },
  });
  // お気に入り自体をドラッグしてペイン/タブへ「表示」、他のお気に入りへ落として並び替え
  const drag = useDraggable({
    id: `fav-drag:${favorite.path}`,
    data: { kind: "favorite", path: favorite.path, isDir: !isFile, fromFavorites: true },
  });
  const reorderDragging = useUiStore(
    (s) =>
      (s.drag?.kind === "favorite" && !!s.drag.favoriteReorderable) ||
      // サブグループのヘッダーもお気に入り項目の位置へ挿入できる
      s.drag?.kind === "favGroup",
  );
  const fileDragging = useUiStore((s) => s.drag?.kind === "file");
  // 挿入位置インジケータ: 上半分ホバー=上辺の線(前へ)、下半分=下辺の線(後ろへ)
  const insertAfter = useUiStore((s) => s.dragOverAfter);
  return (
    <button
      ref={(el) => {
        drop.setNodeRef(el);
        drag.setNodeRef(el);
      }}
      {...drag.listeners}
      className={clsx("sidebar-item", {
        "reorder-target": drop.isOver && reorderDragging && !insertAfter,
        "reorder-target-after": drop.isOver && reorderDragging && insertAfter,
        "drop-target": drop.isOver && !reorderDragging && !(isFile && fileDragging),
        grouped: !!favorite.group,
        "grouped-deep": !!favorite.group && depth >= 2,
      })}
      title={isFile ? `${favorite.path}\n${ja.sidebar.fileOpenHint}` : favorite.path}
      // ファイルは誤クリックで開かないようダブルクリックのみで開く (フォルダはクリック)
      onClick={(e) => {
        if (!isFile) openFolder(e, favorite.path);
      }}
      onDoubleClick={() => {
        if (isFile) void openFileDefault(favorite.path);
        else pinFolder(favorite.path);
      }}
      onContextMenu={(e) => favoriteContextMenu(e, favorite)}
    >
      {/^https?:\/\//i.test(favorite.path) ? (
        <Globe size={14} color="var(--color-accent)" />
      ) : isFile ? (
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
          // 誤クリックで消えないよう確認してから外す
          void appConfirm(ja.sidebar.confirmUnpin(favorite.name), {
            title: ja.contextMenu.unpinFromFavorites,
            danger: true,
          }).then((ok) => {
            if (ok) unpin(favorite.path);
          });
        }}
      >
        <X size={12} />
      </span>
    </button>
  );
}

function groupContextMenu(e: React.MouseEvent, group: FavGroup) {
  e.preventDefault();
  const items: MenuItem[] = [];
  // サブグループは最上位グループの下にのみ作れる (2階層まで)
  if (!group.parent) {
    items.push({
      label: ja.sidebar.newSubGroup,
      onClick: () =>
        useUiStore.getState().openDialog({
          kind: "input",
          title: ja.sidebar.newGroupTitle,
          placeholder: ja.sidebar.newGroupPlaceholder,
          onSubmit: (name) => useFavoritesStore.getState().addGroup(name, group.name),
        }),
    });
  }
  items.push({
    label: ja.sidebar.renameGroup,
    onClick: () =>
      useUiStore.getState().openDialog({
        kind: "input",
        title: ja.sidebar.renameGroupTitle,
        initial: group.name,
        onSubmit: (name) => useFavoritesStore.getState().renameGroup(group.name, name),
      }),
  });
  items.push({
    label: ja.sidebar.addUrl,
    onClick: () =>
      useUiStore.getState().openDialog({
        kind: "input",
        title: ja.sidebar.addUrlTitle,
        placeholder: ja.sidebar.addUrlPlaceholder,
        onSubmit: (url) => useFavoritesStore.getState().addUrl(url, group.name),
      }),
  });
  items.push({ separator: true, label: "" });
  items.push({
    label: ja.sidebar.deleteGroup,
    danger: true,
    onClick: () => useFavoritesStore.getState().removeGroup(group.name),
  });
  useUiStore.getState().openMenu(e.clientX, e.clientY, items);
}

/** グループ見出し + 直下のお気に入り。トップレベルはさらにサブグループも描画する */
function GroupBlock({ group, depth }: { group: FavGroup; depth: 1 | 2 }) {
  const favorites = useFavoritesStore((s) => s.favorites);
  const groups = useFavoritesStore((s) => s.groups);
  const collapsed = useFavoritesStore((s) => s.collapsed);
  const toggleCollapsed = useFavoritesStore((s) => s.toggleCollapsed);

  const childOrder = useFavoritesStore((s) => s.childOrder);
  const members = favorites.filter((f) => f.group === group.name);
  const subs = depth === 1 ? groups.filter((g) => g.parent === group.name) : [];
  // お気に入りとサブグループを childOrder の混在順で描画する (D&Dで自由に並べ替え可能)
  const children = orderedChildren({ favorites, groups, childOrder }, group.name).filter(
    (c) => c.kind === "fav" || depth === 1,
  );
  const total =
    members.length +
    subs.reduce((sum, s) => sum + favorites.filter((f) => f.group === s.name).length, 0);
  const isCollapsed = collapsed.includes(group.name);

  return (
    <div>
      <GroupDropHeader
        group={group.name}
        className={clsx("sidebar-item group-header", { subgroup: depth === 2 })}
        onClick={() => toggleCollapsed(group.name)}
        onContextMenu={(e) => groupContextMenu(e, group)}
      >
        {isCollapsed ? <ChevronRight size={13} /> : <ChevronDown size={13} />}
        <Folder size={13} color="var(--color-accent)" />
        <span className="label">{group.name}</span>
        <span className="sub">{total}</span>
      </GroupDropHeader>
      {!isCollapsed && (
        <>
          {children.map((c) =>
            c.kind === "fav" ? (
              <FavoriteItem key={c.fav.path} favorite={c.fav} depth={depth} />
            ) : (
              <GroupBlock key={c.group.name} group={c.group} depth={2} />
            ),
          )}
        </>
      )}
    </div>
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
      onClick={(e) => openFolder(e, drive.mountPoint)}
      onDoubleClick={() => pinFolder(drive.mountPoint)}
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

/** サイドバー右端のリサイズハンドル(ペイン境界線と同じ操作感。ダブルクリックで既定幅) */
export function SidebarResizer() {
  const startResize = (e: React.MouseEvent) => {
    e.preventDefault();
    const left = document.querySelector(".sidebar")?.getBoundingClientRect().left ?? 0;
    const onMove = (ev: MouseEvent) => {
      const sidebarWidth = Math.min(480, Math.max(140, ev.clientX - left));
      useSettingsStore.getState().update({ sidebarWidth });
    };
    const onUp = () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
      document.body.style.cursor = "";
    };
    document.body.style.cursor = "ew-resize";
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };
  return (
    <div
      className="pane-divider invisible"
      onMouseDown={startResize}
      onDoubleClick={() => useSettingsStore.getState().update({ sidebarWidth: 210 })}
    />
  );
}

export function Sidebar() {
  const sidebarWidth = useSettingsStore((s) => s.sidebarWidth);
  const favorites = useFavoritesStore((s) => s.favorites);
  const groups = useFavoritesStore((s) => s.groups);
  const childOrder = useFavoritesStore((s) => s.childOrder);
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
    // 容量表示が実態とずれないよう、フォーカス復帰時と60秒間隔で取り直す
    const refresh = () => void listDrives().then(setDrives).catch(() => {});
    window.addEventListener("focus", refresh);
    const iv = window.setInterval(refresh, 60_000);
    return () => {
      window.removeEventListener("focus", refresh);
      window.clearInterval(iv);
    };
  }, []);

  return (
    <div className="sidebar" style={{ width: sidebarWidth }}>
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

      <GroupDropHeader
        group={null}
        className="sidebar-section-title as-button"
        style={{ marginTop: systemDirs ? 12 : 0 }}
        onContextMenu={(e) => {
          e.preventDefault();
          useUiStore.getState().openMenu(e.clientX, e.clientY, [
            {
              label: ja.sidebar.createGroup,
              onClick: () =>
                useUiStore.getState().openDialog({
                  kind: "input",
                  title: ja.sidebar.newGroupTitle,
                  placeholder: ja.sidebar.newGroupPlaceholder,
                  onSubmit: (name) => useFavoritesStore.getState().addGroup(name),
                }),
            },
            {
              label: ja.sidebar.addUrl,
              onClick: () =>
                useUiStore.getState().openDialog({
                  kind: "input",
                  title: ja.sidebar.addUrlTitle,
                  placeholder: ja.sidebar.addUrlPlaceholder,
                  onSubmit: (url) => useFavoritesStore.getState().addUrl(url),
                }),
            },
            { separator: true, label: "" },
            {
              label: ja.sidebar.exportFavorites,
              onClick: openFavExport,
            },
            {
              label: ja.sidebar.importFavorites,
              onClick: () => void pickFavImport(),
            },
          ]);
        }}
      >
        {ja.sidebar.favorites}
      </GroupDropHeader>
      {favorites.length === 0 ? (
        <EmptyFavoritesHint />
      ) : (
        <>
          {orderedChildren({ favorites, groups, childOrder }, "").map((c) =>
            c.kind === "fav" ? (
              <FavoriteItem key={c.fav.path} favorite={c.fav} />
            ) : (
              <GroupBlock key={c.group.name} group={c.group} depth={1} />
            ),
          )}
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
