import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import type {
  FileEntry,
  FileOpDonePayload,
  FileOpProgressPayload,
  SizeProgressPayload,
} from "../types/fs";

export interface SearchBatchPayload {
  scanId: string;
  entries: FileEntry[];
}

export interface SearchDonePayload {
  scanId: string;
  total: number;
  truncated: boolean;
}

export const onFolderSizeProgress = (cb: (p: SizeProgressPayload) => void): Promise<UnlistenFn> =>
  listen<SizeProgressPayload>("folder-size:progress", (e) => cb(e.payload));

export const onFolderSizeDone = (cb: (scanId: string) => void): Promise<UnlistenFn> =>
  listen<{ scanId: string }>("folder-size:done", (e) => cb(e.payload.scanId));

export const onFileOpProgress = (cb: (p: FileOpProgressPayload) => void): Promise<UnlistenFn> =>
  listen<FileOpProgressPayload>("file-op:progress", (e) => cb(e.payload));

export const onFileOpDone = (cb: (p: FileOpDonePayload) => void): Promise<UnlistenFn> =>
  listen<FileOpDonePayload>("file-op:done", (e) => cb(e.payload));

export const onSearchResult = (cb: (p: SearchBatchPayload) => void): Promise<UnlistenFn> =>
  listen<SearchBatchPayload>("search:result", (e) => cb(e.payload));

export const onSearchDone = (cb: (p: SearchDonePayload) => void): Promise<UnlistenFn> =>
  listen<SearchDonePayload>("search:done", (e) => cb(e.payload));

export const onFsChanged = (cb: (watchId: string) => void): Promise<UnlistenFn> =>
  listen<{ watchId: string }>("fs:changed", (e) => cb(e.payload.watchId));

/** 2つ目のインスタンスがフォルダ引数付きで起動されたとき (既定のフォルダーアプリ機能)。
 *  リマインダーの「開く」も `nexfold://tasks` をこのイベントで流す */
export const onOpenFolder = (cb: (dirs: string[]) => void): Promise<UnlistenFn> =>
  listen<string[]>("app:open-folder", (e) => cb(e.payload));

/** リマインダーの小窓の「あとで」(分数)。メインウィンドウが受けて後でもう一度出す */
export const onReminderSnooze = (cb: (minutes: number) => void): Promise<UnlistenFn> =>
  listen<number>("reminder:snooze", (e) => cb(e.payload));

export interface CopilotChunkPayload {
  chatId: string;
  chunk: string;
}

export interface CopilotDonePayload {
  chatId: string;
  ok: boolean;
  canceled: boolean;
  error: string | null;
}

export const onCopilotOutput = (cb: (p: CopilotChunkPayload) => void): Promise<UnlistenFn> =>
  listen<CopilotChunkPayload>("copilot:output", (e) => cb(e.payload));

export const onCopilotDone = (cb: (p: CopilotDonePayload) => void): Promise<UnlistenFn> =>
  listen<CopilotDonePayload>("copilot:done", (e) => cb(e.payload));

export interface CopilotStatusPayload {
  chatId: string;
  /** 実行中のツール名など (空 = 完了) */
  status: string;
}

export const onCopilotStatus = (cb: (p: CopilotStatusPayload) => void): Promise<UnlistenFn> =>
  listen<CopilotStatusPayload>("copilot:status", (e) => cb(e.payload));

/** Copilot が広告するスラッシュコマンド (ACP の available_commands_update)。スキルも `/スキル名` として含まれる */
export interface CopilotCommand {
  name: string;
  description: string;
  /** 引数の説明 (input.hint)。スキルは "instructions for the skill" */
  hint: string;
}

export interface CopilotCommandsPayload {
  chatId: string;
  commands: CopilotCommand[];
}

export const onCopilotCommands = (cb: (p: CopilotCommandsPayload) => void): Promise<UnlistenFn> =>
  listen<CopilotCommandsPayload>("copilot:commands", (e) => cb(e.payload));
