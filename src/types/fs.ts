// Rust側 (src-tauri/src/commands) の Serialize 構造体と対になる型

export interface FileEntry {
  name: string;
  path: string;
  isDir: boolean;
  size: number;
  modifiedMs: number | null;
  isHidden: boolean;
  isReadonly: boolean;
  ext: string;
}

export interface DriveInfo {
  mountPoint: string;
  label: string;
  totalBytes: number;
  freeBytes: number;
  isRemovable: boolean;
}

export interface RenamePair {
  oldPath: string;
  newName: string;
}

export interface RenameResult {
  oldPath: string;
  newPath: string | null;
  ok: boolean;
  error: string | null;
}

export type SortKey = "name" | "size" | "ext" | "modified";

export interface SizeProgressPayload {
  scanId: string;
  path: string;
  bytes: number;
  done: boolean;
}

export interface FileOpProgressPayload {
  opId: string;
  currentName: string;
  doneCount: number;
  totalCount: number;
  doneBytes: number;
  totalBytes: number;
}

export interface FileOpDonePayload {
  opId: string;
  error: string | null;
  canceled: boolean;
}
