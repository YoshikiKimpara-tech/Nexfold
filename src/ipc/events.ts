import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import type {
  FileOpDonePayload,
  FileOpProgressPayload,
  SizeProgressPayload,
} from "../types/fs";

export const onFolderSizeProgress = (cb: (p: SizeProgressPayload) => void): Promise<UnlistenFn> =>
  listen<SizeProgressPayload>("folder-size:progress", (e) => cb(e.payload));

export const onFolderSizeDone = (cb: (scanId: string) => void): Promise<UnlistenFn> =>
  listen<{ scanId: string }>("folder-size:done", (e) => cb(e.payload.scanId));

export const onFileOpProgress = (cb: (p: FileOpProgressPayload) => void): Promise<UnlistenFn> =>
  listen<FileOpProgressPayload>("file-op:progress", (e) => cb(e.payload));

export const onFileOpDone = (cb: (p: FileOpDonePayload) => void): Promise<UnlistenFn> =>
  listen<FileOpDonePayload>("file-op:done", (e) => cb(e.payload));
