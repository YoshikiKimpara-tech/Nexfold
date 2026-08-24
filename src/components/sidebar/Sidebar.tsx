import { HardDrive, Pin, Usb, X } from "lucide-react";
import { useEffect, useState } from "react";
import { listDrives } from "../../ipc/commands";
import { ja } from "../../i18n/ja";
import { useFavoritesStore } from "../../stores/favoritesStore";
import { useTabsStore } from "../../stores/tabsStore";
import type { DriveInfo } from "../../types/fs";
import { formatBytes } from "../../utils/format";

export function Sidebar() {
  const favorites = useFavoritesStore((s) => s.favorites);
  const unpin = useFavoritesStore((s) => s.unpin);
  const [drives, setDrives] = useState<DriveInfo[]>([]);

  useEffect(() => {
    void listDrives().then(setDrives).catch(() => setDrives([]));
  }, []);

  const open = (path: string) => {
    const s = useTabsStore.getState();
    s.navigate(s.activePaneId, path);
  };

  return (
    <div className="sidebar">
      <div className="sidebar-section-title">{ja.sidebar.favorites}</div>
      {favorites.length === 0 ? (
        <div className="sidebar-empty">{ja.sidebar.noFavorites}</div>
      ) : (
        favorites.map((f) => (
          <button
            key={f.path}
            className="sidebar-item"
            title={f.path}
            onClick={() => open(f.path)}
          >
            <Pin size={14} color="var(--color-accent)" />
            <span className="label">{f.name}</span>
            <span
              className="icon-button"
              style={{ width: 18, height: 18 }}
              title={ja.contextMenu.unpinFromFavorites}
              onClick={(e) => {
                e.stopPropagation();
                unpin(f.path);
              }}
            >
              <X size={12} />
            </span>
          </button>
        ))
      )}

      <div className="sidebar-section-title" style={{ marginTop: 12 }}>
        {ja.sidebar.drives}
      </div>
      {drives.map((d) => {
        const used = d.totalBytes > 0 ? (d.totalBytes - d.freeBytes) / d.totalBytes : 0;
        return (
          <button
            key={d.mountPoint}
            className="sidebar-item"
            title={ja.sidebar.freeOf(formatBytes(d.freeBytes), formatBytes(d.totalBytes))}
            onClick={() => open(d.mountPoint)}
          >
            {d.isRemovable ? (
              <Usb size={14} color="var(--color-text-muted)" />
            ) : (
              <HardDrive size={14} color="var(--color-text-muted)" />
            )}
            <span className="label">
              {d.label ? `${d.label} (${d.mountPoint.replace(/\\$/, "")})` : d.mountPoint}
              <div className="drive-gauge">
                <div style={{ width: `${Math.round(used * 100)}%` }} />
              </div>
            </span>
          </button>
        );
      })}
    </div>
  );
}
