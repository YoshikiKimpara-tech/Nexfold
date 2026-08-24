# CustomExplorer 実装TODO

プラン: `C:\Users\Rocks\.claude\plans\quiet-booping-floyd.md`

## Phase 0: 環境構築
- [x] Rust toolchain (rustup + stable-msvc) インストール
- [ ] VS 2022 Build Tools (C++ワークロード) インストール ← バックグラウンド実行中
- [x] create-tauri-app でスキャフォールド (react-ts, pnpm)
- [x] pnpm install
- [ ] 依存追加 (npm側 + Rust側crates)
- [ ] `pnpm tauri dev` で空ウィンドウ起動確認
- [ ] git init + 初回コミット

## Phase 1: 最小エクスプローラー(シングルペイン)
- [ ] Rust: error.rs / state.rs / list_dir / list_drives / get_file_icon
- [ ] ipc/commands.ts 型付きラッパー + types/fs.ts
- [ ] FileList (仮想化 + ソート + 選択)
- [ ] Toolbar (戻る/進む/上へ/アドレスバー)
- [ ] サイドバー(ドライブ一覧)
- [ ] ダブルクリックでフォルダ移動 / openPath
- [ ] 隠しファイルトグル
- [ ] 検証: System32スクロール、既定アプリで開く、日本語ソート

## Phase 2: タブ + デュアルペイン + お気に入り + 設定永続化
- [ ] tabsStore / TabBar (Ctrl+T/W、中クリック閉じ)
- [ ] PaneContainer (single/dual切替)
- [ ] FavoritesSection (ピン留め)
- [ ] settingsStore + plugin-store 永続化 + window-state
- [ ] 検証: 再起動で状態復元

## Phase 3: ファイル操作
- [ ] copy/move/delete_to_trash/create_folder/rename_item/exists_conflicts
- [ ] コンテキストメニュー / キーボードショートカット (keymap.ts)
- [ ] 進捗表示 (StatusBar) / ConflictDialog / 操作後リロード
- [ ] 検証: 大容量コピーでUI非ブロック、ごみ箱復元

## Phase 4: DnD
- [ ] @dnd-kit ペイン間/フォルダ行/タブ/お気に入りへのドロップ
- [ ] Ctrlでコピー、DragOverlayバッジ
- [ ] OS→アプリ onDragDropEvent
- [ ] 検証: 左→右移動、エクスプローラーからのドロップ

## Phase 5: フォルダサイズ + 列カスタマイズ
- [ ] start/cancel_folder_size_scan (jwalk + emit)
- [ ] フォルダサイズ列 / 列トグル・幅ドラッグ
- [ ] 検証: Program Filesで固まらない、スキャンリークなし

## Phase 6: 一括リネーム
- [ ] BatchRenameDialog (置換/連番/正規表現 + プレビュー)
- [ ] apply_batch_rename (二段階リネーム)
- [ ] 検証: 100件連番、A↔Bスワップ

## Phase 7: テーマ + 仕上げ
- [ ] variables.css 全トークン / applyTheme.ts / dark.json / light.json
- [ ] ユーザーテーマ読込 (%APPDATA%\themes) + custom.css注入
- [ ] SettingsDialog
- [ ] pnpm tauri build で NSISインストーラ生成
