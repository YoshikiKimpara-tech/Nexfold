import { useEffect, useState } from "react";
import { getFileIcon } from "../ipc/commands";
import type { FileEntry } from "../types/fs";

const cache = new Map<string, string>();
const pending = new Map<string, Promise<string>>();

function iconKey(e: FileEntry): string {
  if (e.isDir) return "\0dir";
  if (["exe", "lnk", "ico", "url"].includes(e.ext)) return `\0path:${e.path.toLowerCase()}`;
  return e.ext || "\0file";
}

export function useFileIcon(entry: FileEntry): string | null {
  const key = iconKey(entry);
  const [icon, setIcon] = useState<string | null>(() => cache.get(key) ?? null);

  useEffect(() => {
    const hit = cache.get(key);
    if (hit) {
      setIcon(hit);
      return;
    }
    let alive = true;
    let p = pending.get(key);
    if (!p) {
      p = getFileIcon(entry.path, entry.ext, entry.isDir);
      pending.set(key, p);
    }
    p.then((url) => {
      cache.set(key, url);
      pending.delete(key);
      if (alive) setIcon(url);
    }).catch(() => {
      pending.delete(key);
    });
    return () => {
      alive = false;
    };
  }, [key, entry.path, entry.ext, entry.isDir]);

  return icon;
}
