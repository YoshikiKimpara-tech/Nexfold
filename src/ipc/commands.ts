import { invoke } from "@tauri-apps/api/core";
import type { DriveInfo, FileEntry, RenamePair, RenameResult } from "../types/fs";

export const listDir = (path: string, showHidden: boolean) =>
  invoke<FileEntry[]>("list_dir", { path, showHidden });

export const listDrives = () => invoke<DriveInfo[]>("list_drives");

/** パスの種類 ("dir" / "file" / "none") */
export const pathKind = (path: string) => invoke<string>("path_kind", { path });

export const startFolderSizeScan = (scanId: string, paths: string[]) =>
  invoke<void>("start_folder_size_scan", { scanId, paths });

export const cancelFolderSizeScan = (scanId: string) =>
  invoke<void>("cancel_folder_size_scan", { scanId });

/** 戻り値は実際に作成/移動されたパス一覧 (renameOnConflict時は「- コピー」名になる) */
export const copyItems = (
  opId: string,
  sources: string[],
  destDir: string,
  overwrite: boolean,
  renameOnConflict = false,
) => invoke<string[]>("copy_items", { opId, sources, destDir, overwrite, renameOnConflict });

export const moveItems = (opId: string, sources: string[], destDir: string, overwrite: boolean) =>
  invoke<string[]>("move_items", { opId, sources, destDir, overwrite });

export const cancelFileOp = (opId: string) => invoke<void>("cancel_file_op", { opId });

/** 部分失敗でも「実際に削除できたもの」を返す (Undo対象の正確な追跡用) */
export interface TrashOutcome {
  deleted: string[];
  errors: string[];
}
export const deleteToTrash = (paths: string[]) =>
  invoke<TrashOutcome>("delete_to_trash", { paths });

export const createFolder = (parent: string, name: string) =>
  invoke<string>("create_folder", { parent, name });

export const renameItem = (path: string, newName: string) =>
  invoke<string>("rename_item", { path, newName });

export const existsConflicts = (sources: string[], destDir: string) =>
  invoke<string[]>("exists_conflicts", { sources, destDir });

export const applyBatchRename = (pairs: RenamePair[]) =>
  invoke<RenameResult[]>("apply_batch_rename", { pairs });

export const getFileIcon = (path: string, ext: string, isDir: boolean) =>
  invoke<string>("get_file_icon", { path, ext, isDir });

/** 関連付けの既定動作でファイル/フォルダを開く (ShellExecuteW 直呼び) */
export const openPathShell = (path: string) => invoke<void>("open_path_shell", { path });
/** .lnk のリンク先が存在するフォルダならそのパス、それ以外は null */
export const lnkDirTarget = (path: string) =>
  invoke<string | null>("lnk_dir_target", { path });

/** OSへのドラッグアウト (シェルネイティブ DoDragDrop)。ドロップ完了まで解決しない */
export const startOsDrag = (paths: string[]) => invoke<void>("start_os_drag", { paths });

/** OSからのドロップ受け入れ (自前IDropTarget) をWebViewの子ウィンドウ群に登録する */
export const installOsDropTarget = () => invoke<string[]>("install_os_drop_target");

export const setDefaultFolderApp = (enable: boolean) =>
  invoke<boolean>("set_default_folder_app", { enable });

export const isDefaultFolderApp = () => invoke<boolean>("is_default_folder_app");

/** 起動引数のフォルダと `nexfold://` URL (actions/launchArgs.ts で処理) */
export const takeStartupDirs = () => invoke<string[]>("take_startup_dirs");

export interface ToastRequest {
  title: string;
  /** 本文 (タイトル含め3行までしか表示されない) */
  lines: string[];
  /** クリック / 「開く」で起動する URL (`nexfold://tasks`) */
  launch?: string;
  openLabel?: string;
  dismissLabel?: string;
  /** true = 閉じるまで画面に残るリマインダー表示 */
  sticky: boolean;
}

/** Windows のトースト通知 (画面右下) を出す */
export const showToast = (req: ToastRequest) => invoke<void>("show_toast", { req });

/** リマインダーの小窓 (アプリ自前、テーマ連動) を画面右下に出す。payload は小窓側の window.__NEXFOLD_REMINDER__ になる */
export const showReminderPopup = (payload: unknown) =>
  invoke<void>("show_reminder_popup", { payload });

/** 小窓の中身の高さ (論理px) を伝えて、窓の大きさと位置を合わせてもらう */
export const reminderPopupResize = (height: number) =>
  invoke<void>("reminder_popup_resize", { height });

/** 小窓のボタン: open=メインを前面化してタスク画面 / snooze=minutes 分後にもう一度 / close */
export const reminderPopupAction = (action: "open" | "snooze" | "close", minutes?: number) =>
  invoke<void>("reminder_popup_action", { action, minutes: minutes ?? null });

export interface UserThemesResult {
  themes: unknown[];
  customCss: string | null;
  themesDir: string;
  /** Copilot のテーマスキルが「切り替えてほしい」と残したテーマ名 (読んだら Rust 側で消える) */
  apply: string | null;
}

export const readUserThemes = () => invoke<UserThemesResult>("read_user_themes");

export const startSearch = (
  scanId: string,
  root: string,
  query: string,
  showHidden: boolean,
) => invoke<void>("start_search", { scanId, root, query, showHidden });

export const cancelSearch = (scanId: string) => invoke<void>("cancel_search", { scanId });

export const listFonts = () => invoke<string[]>("list_fonts");

export interface ClipboardFiles {
  paths: string[];
  cut: boolean;
}

/** Windowsクリップボードへファイルをコピー/切り取り(エクスプローラーと互換) */
export const setClipboardFiles = (paths: string[], cut: boolean) =>
  invoke<void>("set_clipboard_files", { paths, cut });

export const getClipboardFiles = () => invoke<ClipboardFiles | null>("get_clipboard_files");

export const clearClipboard = () => invoke<void>("clear_clipboard");

export const setClipboardText = (text: string) => invoke<void>("set_clipboard_text", { text });

/** クリップボードのテキスト (無ければ null) */
export const getClipboardText = () => invoke<string | null>("get_clipboard_text");

/** クリップボードの更新回数 (コピーのたびに増える。切り取りツールの完了待ちに使う) */
export const clipboardSequence = () => invoke<number>("clipboard_sequence");

/** クリップボードの画像を PNG で保存する。画像が無ければ false */
export const saveClipboardImagePng = (path: string) =>
  invoke<boolean>("save_clipboard_image_png", { path });

export interface RestoreReport {
  restored: number;
  failed: number;
}

export const restoreFromTrash = (paths: string[]) =>
  invoke<RestoreReport>("restore_from_trash", { paths });

export interface TextPreview {
  text: string;
  truncated: boolean;
  /** NULバイトを含むなどテキストとして表示できない実体 */
  binary?: boolean;
}

export const readTextPreview = (path: string, maxBytes?: number) =>
  invoke<TextPreview>("read_text_preview", { path, maxBytes });

/** ファイルの更新日時(ms)とサイズ。プレビュー表示中の外部変更検知用 */
export const fileStat = (path: string) =>
  invoke<{ mtimeMs: number; size: number }>("file_stat", { path });

/** 選択項目を destDir\baseName.zip に圧縮する (衝突時は " (2)" 付与)。作成したzipのパスを返す */
export const zipCreate = (opId: string, sources: string[], destDir: string, baseName: string) =>
  invoke<string>("zip_create", { opId, sources, destDir, baseName });

/** zipを destDir\<zip名>\ に展開する (衝突時は " (2)" 付与)。作成したフォルダのパスを返す */
export const zipExtract = (opId: string, zipPath: string, destDir: string) =>
  invoke<string>("zip_extract", { opId, zipPath, destDir });

/** ネイティブプレビューハンドラ (PowerPoint等)。座標は物理ピクセル、scale=devicePixelRatio。
 *  戻り値はセッション世代 (stopに渡す。古いstopが新しいプレビューを壊さないように) */
export const previewHostStart = (
  path: string,
  x: number,
  y: number,
  w: number,
  h: number,
  scale: number,
) => invoke<number>("preview_host_start", { path, x, y, w, h, scale });

export const previewHostResize = (x: number, y: number, w: number, h: number, scale: number) =>
  invoke<void>("preview_host_resize", { x, y, w, h, scale });

export const previewHostStop = (gen: number) => invoke<void>("preview_host_stop", { gen });

/** (現在スライド, 総数)。取得できないときは (0, 0) */
export const previewHostSlide = () => invoke<[number, number]>("preview_host_slide");

/** スライドを delta 枚移動 */
export const previewHostSlideDelta = (delta: number) =>
  invoke<void>("preview_host_slide_delta", { delta });

/** pptx内のスライド数 (数えられない形式は0) */
export const pptxSlideCount = (path: string) => invoke<number>("pptx_slide_count", { path });

/** 指定スライドのテキストを抽出 (コピー用) */
export const pptxSlideText = (path: string, slide: number) =>
  invoke<string>("pptx_slide_text", { path, slide });

/** 全スライドのテキストを抽出 (テキスト表示モード用) */
export const pptxAllText = (path: string) => invoke<string>("pptx_all_text", { path });

/** プレビュー用キーフック開始 (Space/Escを常時、captureNav=trueで↑↓等も拾い "preview:key" を発火)。
 *  戻り値は世代番号 (stopに渡す) */
export const previewKeysStart = (captureNav: boolean) =>
  invoke<number>("preview_keys_start", { captureNav });

export const previewKeysStop = (gen: number) => invoke<void>("preview_keys_stop", { gen });

/** テキストファイルの読み書き (お気に入りのインポート/エクスポート等) */
export const readTextFile = (path: string) => invoke<string>("read_text_file", { path });
export const writeTextFile = (path: string, content: string) =>
  invoke<void>("write_text_file", { path, content });

export interface ShellNewType {
  ext: string;
  label: string;
}

/** エクスプローラーの「新規作成」と同じ、レジストリ由来のファイル種別一覧 */
export const listShellNew = () => invoke<ShellNewType[]>("list_shell_new");

/** ShellNew定義に従って新規ファイルを作成 (作成したパスを返す) */
export const createShellNew = (dir: string, ext: string, name: string) =>
  invoke<string>("create_shell_new", { dir, ext, name });

export const startWatch = (watchId: string, path: string) =>
  invoke<void>("start_watch", { watchId, path });

export const stopWatch = (watchId: string) => invoke<void>("stop_watch", { watchId });

export interface CleanupCategory {
  id: string;
  path: string | null;
  bytes: number;
  count: number;
}

export interface JunkItem {
  path: string;
  bytes: number;
  kind: string;
  isDir: boolean;
}

export interface DeleteReport {
  freedBytes: number;
  deleted: number;
  failed: number;
}

export const scanCleanup = () => invoke<CleanupCategory[]>("scan_cleanup");

export const runCleanup = (categories: string[]) =>
  invoke<DeleteReport>("run_cleanup", { categories });

export const scanJunk = (dir: string) => invoke<JunkItem[]>("scan_junk", { dir });

export const deleteJunk = (paths: string[], permanent: boolean) =>
  invoke<DeleteReport>("delete_junk", { paths, permanent });

export interface ExtraMenuItem {
  id: string;
  label: string;
}

/** ネイティブシェルメニューを表示。独自項目が選ばれたらそのidを返す */
export const showShellContextMenu = (
  paths: string[],
  extraItems: ExtraMenuItem[],
  hiddenItems: string[],
) => invoke<string | null>("show_shell_context_menu", { paths, extraItems, hiddenItems });

/** フォルダ背景のネイティブメニュー(新規作成・表示・プロパティなど) */
export const showShellBackgroundMenu = (
  dir: string,
  extraItems: ExtraMenuItem[],
  hiddenItems: string[],
) => invoke<string | null>("show_shell_background_menu", { dir, extraItems, hiddenItems });

/** Copilot CLI のインストール確認。バージョン文字列を返す (exe: 空 = 自動検出) */
export const copilotCheck = (exe: string) => invoke<string>("copilot_check", { exe });

export interface CopilotModel {
  id: string;
  name: string;
  description: string;
}

/** チャット用の常駐プロセス (ACPモード) を起動してセッションを作る。
 *  resumeSessionId を渡すと過去セッションの文脈を復元する。
 *  cwd = CLIの起動フォルダ (空/UNC/存在しない → ユーザーフォルダ) */
export const copilotAcpStart = (
  chatId: string,
  cwd: string,
  model: string,
  exe: string,
  resumeSessionId?: string,
) =>
  invoke<{ sessionId: string; models: CopilotModel[] }>("copilot_acp_start", {
    chatId,
    cwd,
    model,
    exe,
    resumeSessionId: resumeSessionId ?? null,
  });

/** 1メッセージ送信。応答は copilot:output / copilot:status / copilot:done イベントで届く。
 *  images は画像ブロックとして一緒に送る */
export const copilotAcpPrompt = (chatId: string, text: string, images: string[]) =>
  invoke<void>("copilot_acp_prompt", { chatId, text, images });

export const copilotAcpCancel = (chatId: string) => invoke<void>("copilot_acp_cancel", { chatId });

export const copilotAcpStop = (chatId: string) => invoke<void>("copilot_acp_stop", { chatId });

/** 利用可能なモデル一覧 (一時プロセスを起動して取得。数秒かかる) */
export const copilotModels = (exe: string) => invoke<CopilotModel[]>("copilot_models", { exe });

/** Copilot に渡すスキル (アプリの設定フォルダ skills/<name>/SKILL.md)。Rust 側 copilot_skills.rs が管理 */
export interface SkillInfo {
  /** SKILL.md の name (無ければフォルダ名)。`/name 指示` で呼べる */
  name: string;
  description: string;
  /** スキルフォルダのフルパス */
  dir: string;
  /** アプリ同梱 (タスク/作業セット)。削除不可 */
  builtin: boolean;
}

/** スキル一覧。同梱スキルの書き出しと Copilot への登録もここで済む (exe: Copilot CLI の場所、空 = 自動検出) */
export const copilotSkillsList = (exe: string) =>
  invoke<{ root: string; skills: SkillInfo[] }>("copilot_skills_list", { exe });

/** 追加元 (SKILL.md かフォルダ) を調べて、取り込んだ場合のスキル情報を返す (コピーはしない) */
export const copilotSkillInspect = (source: string) =>
  invoke<SkillInfo>("copilot_skill_inspect", { source });

/** スキルを取り込む (SKILL.md を選んだらそのフォルダごと)。overwrite=false で同名があればエラー */
export const copilotSkillAdd = (source: string, overwrite: boolean) =>
  invoke<SkillInfo>("copilot_skill_add", { source, overwrite });

/** ユーザースキルをフォルダごと削除 (同梱スキルは不可) */
export const copilotSkillRemove = (name: string) =>
  invoke<void>("copilot_skill_remove", { name });

/** チャット履歴の物理削除: Copilot CLI側のセッションデータ (フォルダ + sqliteの行) と貼り付け画像 */
export const chatHistoryPurge = (sessionIds: string[], files: string[]) =>
  invoke<void>("chat_history_purge", { sessionIds, files });

/** base64 のバイト列をファイルに保存 (貼り付け画像用) */
export const writeFileBase64 = (path: string, data: string) =>
  invoke<void>("write_file_base64", { path, data });

/** アカウント管理の保存データ (DPAPI で暗号化された accounts.dat) を復号して JSON 文字列で返す。無ければ null */
export const secretsLoad = () => invoke<string | null>("secrets_load");
/** アカウント管理の JSON を暗号化して保存する */
export const secretsSave = (json: string) => invoke<void>("secrets_save", { json });

/** 1ファイルをそのままコピーする (進捗なし。スクラップへの画像取り込み用)。親フォルダは作る */
export const copyFile = (src: string, dst: string) => invoke<void>("copy_file", { src, dst });
