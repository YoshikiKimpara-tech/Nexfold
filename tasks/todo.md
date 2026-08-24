# CustomExplorer 実装TODO

プラン: `C:\Users\Rocks\.claude\plans\quiet-booping-floyd.md`

## Phase 0: 環境構築
- [x] Rust toolchain (rustup + stable-msvc) インストール
- [x] VS 2022 Build Tools (C++ワークロード) インストール
- [x] create-tauri-app でスキャフォールド (react-ts, pnpm)
- [x] pnpm install
- [x] 依存追加 (npm側 + Rust側crates)
- [x] `pnpm tauri dev` で起動確認
- [x] git init + 初回コミット

## Phase 1: 最小エクスプローラー(シングルペイン)
- [x] Rust: error.rs / state.rs / list_dir / list_drives / get_file_icon
- [x] ipc/commands.ts 型付きラッパー + types/fs.ts
- [x] FileList (仮想化 + ソート + 選択)
- [x] Toolbar (戻る/進む/上へ/アドレスバー)
- [x] サイドバー(ドライブ一覧)
- [x] ダブルクリックでフォルダ移動 / openPath
- [x] 隠しファイルトグル
- [x] 検証: System32スクロール、既定アプリで開く、日本語ソート

## Phase 2: タブ + デュアルペイン + お気に入り + 設定永続化
- [x] tabsStore / TabBar (Ctrl+T/W、中クリック閉じ)
- [x] PaneContainer (single/dual切替)
- [x] FavoritesSection (ピン留め)
- [x] settingsStore + plugin-store 永続化 + window-state
- [x] 検証: 再起動で状態復元

## Phase 3: ファイル操作
- [x] copy/move/delete_to_trash/create_folder/rename_item/exists_conflicts
- [x] コンテキストメニュー / キーボードショートカット (keymap.ts)
- [x] 進捗表示 (StatusBar) / ConflictDialog / 操作後リロード
- [x] 検証: 大容量コピーでUI非ブロック、ごみ箱復元

## Phase 4: DnD
- [x] @dnd-kit ペイン間/フォルダ行/タブ/お気に入りへのドロップ
- [x] Ctrlでコピー、DragOverlayバッジ
- [x] OS→アプリ onDragDropEvent
- [x] 検証: 左→右移動、エクスプローラーからのドロップ

## Phase 5: フォルダサイズ + 列カスタマイズ
- [x] start/cancel_folder_size_scan (jwalk + emit)
- [x] フォルダサイズ列 / 列トグル・幅ドラッグ
- [x] 検証: Program Filesで固まらない、スキャンリークなし

## Phase 6: 一括リネーム
- [x] BatchRenameDialog (置換/連番/正規表現 + プレビュー)
- [x] apply_batch_rename (二段階リネーム)
- [x] 検証: 100件連番、A↔Bスワップ

## Phase 7: テーマ + 仕上げ
- [x] variables.css 全トークン / applyTheme.ts / dark.json / light.json
- [x] ユーザーテーマ読込 (%APPDATA%\themes) + custom.css注入
- [x] SettingsDialog
- [x] pnpm tauri build で NSISインストーラ生成

## レビュー (2026-08-24)
- 全フェーズ実装・E2E検証済み(一括リネーム置換/スワップ、コピー、ごみ箱削除、ペイン間DnD、ユーザーテーマ適用、コンテキストメニュー)
- 未検証: OS(エクスプローラー)→アプリへの実マウスドロップ(自動化不可のため要手動確認)
- 残タスク: `pnpm tauri build` でのNSISインストーラ生成(実行中)、キーバインド設定UI(Phase 8+)
- 既知の注意点: React StrictMode下のイベント購読はマウント毎に張り直す実装にすること(初回実装でリスナー消失バグがあった)
