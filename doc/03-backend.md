# バックエンド設計 (Rust / Tauri)

対象: `src-tauri/src/` 配下。バージョン 1.4.10 時点の実装ベース。

## 1. モジュール構成

```
src-tauri/src/
├── main.rs          # エントリポイント (nexfold_lib::run() を呼ぶのみ)
├── lib.rs           # Builder構築・プラグイン登録・managed state・コマンド登録
├── error.rs         # AppError (thiserror + 手動Serialize)
├── state.rs         # ScanRegistry / OpRegistry / IconCache
└── commands/
    ├── mod.rs           # 21モジュールの宣言
    ├── fs_list.rs       # ディレクトリ列挙 (zip仮想パス対応) + path_kind + FileEntry 型
    ├── drives.rs        # ドライブ一覧 (sysinfo)
    ├── fs_ops.rs        # コピー/移動/削除/新規フォルダ/リネーム/衝突検出/テキストIO
    ├── folder_size.rs   # フォルダサイズ非同期スキャン (jwalk)
    ├── rename_batch.rs  # 二段階一括リネーム + 名前バリデーション
    ├── icons.rs         # SHGetFileInfoW → PNG data URL
    ├── themes.rs        # ユーザーテーマ JSON / custom.css 読み込み
    ├── toast.rs         # Windows トースト通知 (WinRT) + AUMID / nexfold: プロトコルの登録
    ├── reminder_popup.rs # リマインダーの小窓 (透明・最前面の別 WebviewWindow を右下に配置)
    ├── shell_menu.rs    # Win32 シェルコンテキストメニュー (copyaspath自前処理)
    ├── cleanup.rs       # システムクリーンアップ + ジャンク検出
    ├── search.rs        # ファイル名検索 (ストリーミング)
    ├── fonts.rs         # システムフォント列挙 (fontdb)
    ├── clipboard.rs     # Win32 クリップボード (CF_HDROP / テキスト)
    ├── secrets.rs       # アカウント管理の保存 (DPAPI で暗号化した accounts.dat)
    ├── shell_open.rs    # ShellExecuteW 既定verbでファイルを開く
    ├── drag_out.rs      # OSへのドラッグアウト (シェルIDataObject + DoDragDrop)
    ├── drop_target.rs   # OSからのドロップ受け入れ (自前IDropTarget、仮想ファイル対応)
    ├── default_app.rs   # 既定のフォルダーアプリ登録 (レジストリ) + 起動引数の受け渡し
    ├── undo.rs          # ごみ箱復元 + テキストプレビュー
    ├── watch.rs         # フォルダ監視 (notify) + WatchRegistry
    ├── window_icon.rs   # 窓の ICON_BIG / ICON_SMALL / クラスアイコンを DPI に合わせて exe のリソースから設定 (タスクバー用)
    ├── archive.rs       # ZIP圧縮/展開 + zip仮想パスの列挙
    ├── preview_host.rs  # PowerPointネイティブプレビュー (IPreviewHandler) + 常駐キーフック
    └── shell_new.rs     # レジストリShellNewの列挙・ファイル新規作成
```

## 2. Tauriコマンド一覧 (全65個)

すべて戻り値は `Result<T, AppError>`(戻り値なしのキャンセル系を除く)。重い処理は `async` +
`spawn_blocking`、またはスレッド起動 + イベントemitのストリーミング型。

### ファイルシステム

| コマンド | 引数 | 戻り値 | 説明 |
|---|---|---|---|
| `list_dir` | `path, show_hidden` | `Vec<FileEntry>` | `read_dir` 1階層列挙。`symlink_metadata` でリパースポイント解決を回避。hidden/system属性の除外制御。**実フォルダでなければ `C:\a\b.zip\inner` 形式のzip仮想パスとして解釈**し、ZIP内エントリを返す |
| `path_kind` | `path` | `"dir"\|"file"\|"none"` | パスバーのEnter時にフォルダ移動かファイルオープンかを判定 |
| `list_drives` | — | `Vec<DriveInfo>` | sysinfoでドライブ列挙。mount_pointでソート・重複除去 |
| `read_text_file` / `write_text_file` | `path` / `path, content` | `String` / — | お気に入りJSONインポート/エクスポート用の素朴なテキストIO |
| `create_folder` | `parent, name` | `String` (作成パス) | 既存なら `"名前 (2)"` 形式で連番付与 |
| `rename_item` | `path, new_name` | `String` (新パス) | 同名チェック(大文字小文字のみの変更は許可) |
| `exists_conflicts` | `sources, dest_dir` | `Vec<String>` | ペースト/ドロップ前の衝突ファイル名検出 |

### ファイル操作(進捗ストリーミング型)

| コマンド | 引数 | 説明 |
|---|---|---|
| `copy_items` | `op_id, sources, dest_dir, overwrite, rename_on_conflict` | 1MBチャンクの再帰コピー。100ms間隔で `file-op:progress` をemit。`rename_on_conflict` で「xxx - コピー」名の複製。戻り値は実際に作成されたパス一覧(Undo用) |
| `move_items` | 同上 | まず `fs::rename`(同一ボリューム)を試行、失敗分のみコピー→削除 |
| `cancel_file_op` | `op_id` | OpRegistryのキャンセルフラグを立てる |
| `zip_create` | `op_id, sources, dest_zip` | 選択項目をZIP化(進捗イベント共通、キャンセル可) |
| `zip_extract` | `op_id, zip_path, dest_dir` | ZIPをフォルダへ展開(同上) |
| `delete_to_trash` | `paths` | 1件ずつ `trash::delete`。失敗時(ネットワーク共有等)は完全削除にフォールバック |
| `apply_batch_rename` | `pairs: Vec<RenamePair>` | 二段階リネーム: 全件を `{uuid}.renaming.tmp` に退避→最終名へ。A↔Bスワップ対応。失敗時ロールバック |

### フォルダサイズ / 検索(ScanRegistry共用)

| コマンド | 説明 |
|---|---|
| `start_folder_size_scan(scan_id, paths)` | jwalk (`RayonNewPool(2)`) でパスごとの合計バイトを集計。200ms間隔で `folder-size:progress`、完了で `folder-size:done` |
| `cancel_folder_size_scan(scan_id)` | キャンセルフラグを立てる |
| `start_search(scan_id, root, query, show_hidden)` | ファイル名の小文字部分一致。jwalk (`RayonNewPool(4)`)。200件 or 150msごとに `search:result` をバッチemit、終了時 `search:done`。最大5000件で `truncated=true` |
| `cancel_search(scan_id)` | キャンセルフラグを立てる |

### Windowsシェル統合

| コマンド | 説明 |
|---|---|
| `get_file_icon(path, ext, is_dir)` | SHGetFileInfoW → GDIでRGBA化 → PNG base64 data URL。IconCacheでキャッシュ |
| `show_shell_context_menu(paths, extra_items, hidden_items)` | 選択アイテムのシェルメニュー表示。アプリ独自項目が選ばれたらその `id` を返す(シェル項目実行/キャンセルは `None`)。**「パスのコピー」(copyaspath) は `GetCommandString` で動詞を検出して自前処理し、ダブルクォートなしでクリップボードへ入れる** |
| `show_shell_background_menu(dir, extra_items, hidden_items)` | フォルダ背景メニュー(新規作成・プロパティ等) |
| `set_clipboard_files(paths, cut)` | CF_HDROP + "Preferred DropEffect"(copy=5 / cut=2)。エクスプローラー互換 |
| `get_clipboard_files()` | `Option<ClipboardFiles>`。DropEffectからcut判定 |
| `clear_clipboard()` / `set_clipboard_text(text)` | 切り取り貼り付け後のクリア / パスコピー用テキスト書き込み |

### その他

| コマンド | 説明 |
|---|---|
| `read_user_themes()` | `app_config_dir()/themes` の `*.json`(`name` フィールド必須)と `custom.css` を収集 |
| `list_fonts()` | fontdbでシステムフォントファミリ列挙(BTreeSetで重複排除+ソート) |
| `scan_cleanup()` | user_temp / windows_temp / recycle_bin(SHQueryRecycleBinW)の3カテゴリのサイズ・件数 |
| `run_cleanup(categories)` | temp内を1件ずつ削除(使用中はスキップ)、ごみ箱は SHEmptyRecycleBinW |
| `scan_junk(dir)` | ジャンク検出(下記ルール)。サイズ降順、最大1000件 |
| `delete_junk(paths, permanent)` | 物理削除 or ごみ箱 |
| `open_path_shell(path)` | `ShellExecuteW` の既定verbで開く(エクスプローラーのダブルクリック相当。plugin-openerがOffice等で失敗するため) |
| `lnk_dir_target(path)` | .lnk を IShellLinkW + IPersistFile で解決し、リンク先が存在するフォルダならそのパスを返す (ファイル/解決失敗は None)。フォルダへのショートカットをアプリ内遷移にするために使う |
| `start_os_drag(paths)` | OSへのドラッグアウト。シェルの `IDataObject`(`SHCreateShellItemArrayFromIDLists`→`BHID_DataObject`)+ 自前 `IDropSource` で `DoDragDrop`(COPY/LINKのみ許可)。`IDragSourceHelper` でアイコンのドラッグイメージ付き。**必ずメインスレッドで実行**(ワーカースレッドだとキャプチャを取れず実マウスでもハングする)し、asyncコマンド側で完了を待つ |
| `install_os_drop_target()` | OSからのドロップ受け入れを自前IDropTargetに差し替え(wry/Chromiumが登録した子ウィンドウ群をRevoke→Register)。CF_HDROPに加えOutlook等の仮想ファイル(FileGroupDescriptorW+FileContents: ISTREAM/**ISTORAGE(.msg)**/HGLOBAL、tymedは単独指定で順に試行)をTEMPへ取り出し `os-drop:*` イベントで通知。フロントのマウント後に呼ぶ(Chromium子ウィンドウ生成後である必要) |
| `set_default_folder_app(enable)` | `HKCU\Software\Classes\{Folder,Directory,Drive}\shell\open\command` を自exeに向ける(HKLM側 DelegateExecute は空文字で打ち消し)/削除して解除 |
| `is_default_folder_app()` | Folder キーが現在のexeを指しているか |
| `take_startup_dirs()` | 起動引数で渡されたフォルダ(と `nexfold://` URL)を一度だけ取り出す(StartupDirs state) |
| `show_reminder_popup(payload)` | **リマインダーの小窓**(既定の見た目)。label `reminder` の WebviewWindow を 枠なし / 透明 / 最前面 / タスクバー非表示 / フォーカスを奪わない で作り、`initialization_script` で `window.__NEXFOLD_REMINDER__ = payload` を入れて同じ `index.html` を開く(main.tsx がそれを見て `ReminderPopup` だけ描画)。`primary_monitor().work_area()` の右下(余白16px)に置く。既にあれば作り直す。window-state プラグインの denylist に入れてあり位置は保存しない。capabilities の windows に `reminder` を追加済み |
| `reminder_popup_resize(height)` | 小窓のページが中身の高さ(論理px)を伝える。幅372固定・高さ80〜640に収めて右下に置き直す |
| `reminder_popup_action(action, minutes?)` | `open` = メインを show/unminimize/set_focus して `app:open-folder` に `["nexfold://tasks"]` を emit(フロントの `handleLaunchArgs` がタスク画面を開く)/ `snooze` = メインへ `reminder:snooze`(分数)を emit / `close`。いずれも小窓を閉じる |
| `show_toast(req)` | **Windows のトースト通知**(タスクのリマインダー)。`req = {title, lines[], launch?, openLabel?, dismissLabel?, sticky}`。WinRT の `XmlDocument` に ToastGeneric の XML を流し `ToastNotificationManager::CreateToastNotifierWithId(AUMID)` で表示。`sticky` なら `scenario="reminder"`(閉じるまで残る。Windows の仕様で操作ボタンが必須なので「開く」= `activationType="protocol"` と「閉じる」= `dismiss` を付ける)。`launch` は本文クリック / 開くボタンで起動する URL。アイコンは `icons/128x128.png` を `app_config_dir/nexfold-icon.png` に書き出して `appLogoOverride` に使う |
| `restore_from_trash(paths)` | `trash::os_limited::list()` から元パス一致を探し `restore_all`(複数候補は削除時刻が最新を採用) |
| `read_text_preview(path, max_bytes?)` | 先頭最大200,000バイト(既定)を返す。HTMLレンダリングは8MB・md整形は2MBを指定(途中で切るとHTMLの描画が壊れるため)。上限16MB |
| `file_stat(path)` | `{mtimeMs, size}` だけ返す軽量コマンド。プレビュー表示中に1秒ごとに呼び、外部変更を検知して読み直す |
| `start_watch(watch_id, path)` | notify `NonRecursive` 監視。400msデバウンスで `fs:changed` をemit |
| `stop_watch(watch_id)` | watcherをdropして停止 |
| `list_shell_new()` | レジストリ(HKCR)の ShellNew を列挙(NullFile/Data/FileName の3形式、FileNameは %WINDIR%\ShellNew → Templates の順で解決)。Win11ストア版メモ帳で欠ける `.txt` は自前でフォールバック追加 |
| `create_shell_new(dir, ext, name)` | ShellNew定義に従い新規ファイル作成(既存なら連番付与) |

### Copilotチャット (`copilot_chat.rs`)

| コマンド | 説明 |
|---|---|
| `copilot_check(exe)` | CLIの疎通確認。`--version` を実行しバージョン行(1行目)を返す。exe空=自動検出 |

### Copilotチャット本体 — ACPサーバーモード (`copilot_acp.rs`)

チャットは **`copilot --acp`**(Agent Client Protocol: stdio上のJSON-RPC、1行1メッセージ)で
**チャットごとに1プロセスを常駐**させる。旧方式(1メッセージ=1プロセス `copilot -p`)はCLI起動に毎回5〜8秒
かかっていたが、常駐化で2回目以降は1〜3秒程度になる。`--allow-all-tools --allow-all-paths --log-level none`、
model非空なら `--model`。cwdはチャットの対象フォルダ(空/UNC/不存在ならUSERPROFILE)。CREATE_NO_WINDOW。

**Copilotスキル (`copilot_skills.rs`)**: スキル(SKILL.md + 任意のスクリプト)は **アプリのスキルフォルダ
`app_config_dir/skills/<name>/`** に置き、このフォルダを Copilot の **`~/.copilot/settings.json` の
`skillDirectories`** に登録する(`copilot skill add <dir>` が書くのと同じ設定。JSON を自前で読めない形式なら
CLI にフォールバック)。登録フォルダのスキルは ACP サーバーモードでも読み込まれ、`available_commands_update` で
`/スキル名` のスラッシュコマンドとして広告される(→ `copilot:commands` イベントでフロントへ)。
`--add-dir <dir>` の `.github/skills` は ACP では読み込まれず、以前使っていた個人スキル置き場
`~/.copilot/skills/` は「アプリのものをユーザーのホームに散らす」形だったので、この方式に変えた
(旧配置の `.version` 付きフォルダは見つけ次第消す)。
- **同梱スキル**(タスク/作業セット): JSON を Copilot が手で編集すると形式を壊しやすいため、操作は
  **スキル同梱の PowerShell スクリプト** にやらせる。`src-tauri/skills/<name>/{SKILL.md, scripts/*.ps1}` を
  `include_str!` で埋め込み、`ensure_installed`(`copilot_acp_start` と `copilot_skills_list` のたび)が
  テンプレート+パスの FNV ハッシュを `<skill>/.version` と比べて違うときだけ書き出す(通常は小ファイルを読むだけ)。
  `{{TASKS_JSON}}` / `{{TEMP_PATHS_JSON}}` / `{{SCRIPT}}` を絶対パスに置換するので SKILL.md の実行コマンドはフルパス。
  フロント側(chatStore)も初回メッセージにスクリプトと SKILL.md のフルパスを書くので、Copilot は探し回らない。
  削除・上書き不可(`builtin: true`)
- **ユーザースキル**: `copilot_skill_inspect(source)`(取り込んだ場合の name/dir を返す。同名の上書き確認用)/
  `copilot_skill_add(source, overwrite)`(SKILL.md を選んだらそのフォルダごと、他の .md は単体を SKILL.md として
  コピー。`.git`/`node_modules` は除外、深さ8まで)/ `copilot_skill_remove(name)`(フォルダごと削除、スキルフォルダ配下のみ)/
  `copilot_skills_list(exe)`(`{root, skills[{name, description, dir, builtin}]}`)。name は SKILL.md の frontmatter
  (`---` 囲み、引用符除去、`>` 折り返し対応)から取り、フォルダ名に使えない文字は `-` に置換
- `nexfold-tasks` / `scripts/tasks.ps1`: `list [-All]` / `add -Title -Note -Due` / `done|undone|remove (-Id|-Find)` /
  `update ...`。出力は1行JSON(`ok`, `today`, `task(s)`, `error`)。期限の形式検証、タイトル1行化、`\n`→改行、LF統一、
  配列全体の書き戻し(UTF-8 BOMなし)をスクリプト側で保証。PS 5.1互換・ASCIIのみ
- `nexfold-temp-paths` / `scripts/temp-paths.ps1`: `list` / `add-group` / `rename-group` / `remove-group` /
  `add -Group -Value` / `remove`。value はフルパスか http(s) URL のみ受け付け、root の他キーは保持
- `nexfold-scraps` / `scripts/scraps.ps1`: スクラップ(時系列メモ)の `list [-Limit n] [-Find text] [-All]`(ピン留め→新しい順、
  画像は `attachments\` のフルパスで返す)/ `add -Text <text> [-Path p1,p2]` / `update -Id -Text` / `pin|unpin|remove -Id`
  (remove は添付画像ファイルも消す)。保存先 `app_config_dir/scraps/scraps.json`、プレースホルダ `{{SCRAPS_JSON}}`
- `nexfold-themes` / `scripts/themes.ps1`: 配色テーマの `list` / `show -Name` / `save -Name [-From <ベース>] [-Type]
  [-Bg -BgSecondary ... 12色] [-Apply]` / `remove -Name`。`-From` (組み込み可) か同名の既存テーマの色を引き継いで指定分だけ
  上書きするので、「もっと青く」のような差分指示で破綻しにくい。色は `#rgb/#rrggbb/#rrggbbaa` か `rgba()` のみ、
  組み込みと同名は拒否。保存先は `app_config_dir/themes/<name>.json`。`-Apply` は `themes/.apply` にテーマ名を書き、
  `read_user_themes`(themes.rs)がそれを読んで `apply` として返し即削除 → フロント(`refreshUserThemesFromChat`)が
  応答完了時に切り替える。組み込みテーマ JSON は `src/themes/*.json` を `include_str!` でスキルの `reference/` に同梱
  (`BuiltinSkill.extra`)し、Copilot が「nord をベースに」と読める。プレースホルダ `{{THEMES_DIR}}` / `{{SKILL_DIR}}`
- 書き出しに失敗してもチャットは起動する(stderr にログのみ)

| コマンド | 説明 |
|---|---|
| `copilot_acp_start(chat_id, cwd, model, exe, resume_session_id?)` | プロセス起動 → `initialize` → `session/new`(cwd指定)。`resume_session_id` があれば代わりに `session/load` で過去セッションの文脈を復元(履歴機能)。戻り値 `{sessionId, models[]}`。**models は `session/new` の応答 `models.availableModels`** で、設定画面のモデル一覧に使う |
| `copilot_acp_prompt(chat_id, text, images[])` | `session/prompt` を別スレッドで送り即return。textはtextブロック、imagesはファイルを読んでbase64の **imageブロック**(png/jpg/gif/webp)にして同梱。応答は `session/update` 通知を `copilot:output`(agent_message_chunk) / `copilot:status`(tool_call のtitle、完了で空) に変換してemit。`session/prompt` の応答(stopReason)で `copilot:done`(cancelled→canceled) |
| `copilot_acp_cancel(chat_id)` | `session/cancel` 通知(プロセスは残る) |
| `copilot_acp_stop(chat_id)` | プロセスkill(タブを閉じたとき)。`taskkill /T /F` で**ツリーごと**落とす(node ローダー経由だと copilot.exe が孫プロセスで、node だけ kill すると生き残るため) |
| `copilot_models(exe)` | 一時プロセスで `initialize`+`session/new` してモデル一覧だけ取ってkill(設定の「更新」ボタン) |
| `write_file_base64(path, data)` | base64をファイルに書く(チャットへ貼り付けた画像を `app_cache_dir/chat-images/` に保存) |
| `chat_history_purge(session_ids[], files[])` | 履歴の物理削除。`~/.copilot/{session-state,chats,sidebar-sessions-state}/<id>` を削除し、`~/.copilot/session-store.db`(sqlite、**rusqlite bundled**)の `session_id` 列を持つ全テーブル+`sessions` から該当行を削除(スキーマ差異に備えて列名で動的判定)。files は `\chat-images\` 配下のみ削除。idはUUID様の文字列のみ受け付ける |

**ACPクライアントの実装メモ**: 読み取りスレッドが stdout を1行ずつパースし、`id`付き応答は `pending`(id→mpsc)へ、
エージェントからのリクエスト `session/request_permission` は `allow_always`>`allow_once`>先頭 を自動選択して応答、
それ以外のメソッドは -32601。`session/load` 中は履歴再生の agent_message_chunk が流れるので `loading` フラグで抑止。
プロセス終了(EOF)時は待機中リクエストを全部エラーで起こし、プロンプト実行中なら `copilot:done(ok=false)` をemit。
stderr末尾8行はエラーメッセージに添える。debugビルドでは送受信の各行(先頭160文字)と KILL-OLD / SPAWNED / EOF を
`[acp <chat_id>]` 付きで stderr に出す(`pnpm tauri dev` のコンソールで見える。releaseビルドでは何も出さない)。

**CLIの解決順**: 設定のパス指定(.jsはnode経由) → `%APPDATA%\npm\node_modules\@github\copilot\npm-loader.js`(node直接起動。.cmdシム経由はcmd.exeの引数制約を踏むため) → PATH上の `copilot.exe`。

### PowerPointネイティブプレビュー / キーフック (`preview_host.rs`)

| コマンド | 説明 |
|---|---|
| `preview_host_start(path, x, y, w, h, scale)` | 拡張子から `AssocQueryStringW(ASSOCSTR_SHELLEXTENSION)` で IPreviewHandler CLSID を解決し `CLSCTX_LOCAL_SERVER` で起動。メインウィンドウ上に STATIC 子ウィンドウ(白背景)をホストとして作り、そこへハンドラを埋め込む。座標は**物理ピクセル**(CSS×devicePixelRatio)。世代番号(gen)を返す。**専用STAスレッド(メッセージポンプ付き)がホスト窓とハンドラを所有**し、start/resize/stop はそこで実行(大きいファイルの DoPreview/Unload が数秒ブロックしてもUIが固まらない) |
| `preview_host_resize(x, y, w, h, scale)` | ホスト子ウィンドウの位置・サイズ変更(最大化・テキスト並列表示の追従) |
| `preview_host_stop(gen)` | 世代一致時のみ破棄(React StrictMode の古いstopが新セッションを壊さないように) |
| `preview_host_slide()` | `(current, total)`。UIオートメーションでハンドラ内スクロールバーの RangeValue を読む(値=スライド番号)。**ワーカースレッド(MTA)で実行**(UIスレッドだとハンドラ側が重い瞬間にアプリ全体が固まるため)。前回呼び出しが未完ならスキップ |
| `preview_host_slide_delta(delta)` | スライド移動。スクロールバーの「1画面分」ページボタンを InvokePattern で押す(SetValueはバーだけ動いて画面が変わらないため)。同じくワーカースレッド実行 + busyガード |
| `pptx_slide_count(path)` | pptx/ppsx はzipなので `ppt/slides/slideN.xml` を数える(旧形式は0) |
| `pptx_slide_text(path, slide)` / `pptx_all_text(path)` | スライドXMLから `<a:t>` ランを段落単位で抽出(テキスト並列表示・コピー用) |
| `preview_keys_start(capture_nav)` → gen | **常駐**低レベルキーフック(WH_KEYBOARD_LL、一度張ったら外さない)を有効化。Space/Escは常に、`capture_nav=true` なら ↑↓/PgUp/PgDn/Tab も奪って `preview:key`(仮想キーコード)をemit。前面ウィンドウのPIDが自プロセスのときだけ反応 |
| `preview_keys_stop(gen)` | 世代一致時のみ無効化(フラグのみ、アンフックしない) |
| `preview_keys_debug()` | フックの内部状態(installed/seen/lastVk等)をデバッグ用に返す |

WebView2(wry)の子ウィンドウには `WS_CLIPSIBLINGS` を付与し、ホストは `HWND_TOP` +
`DPI_HOSTING_BEHAVIOR_MIXED` で重ねる(これがないとハンドラが描画されない/ぼやける)。

**ジャンク判定ルール** (`cleanup.rs`):
- ディレクトリ名: `node_modules`, `__pycache__`, `.pytest_cache`
- `target` は親に `Cargo.toml` がある場合のみ(Rustビルドディレクトリと確定できる場合のみ)
- 拡張子: `tmp`, `temp`, `bak`, `old` / ファイル名 `thumbs.db` / `~$` 始まり(Officeロックファイル)
- リパースポイントはスキップ。検出したジャンクフォルダの内部には潜らない

## 3. イベント (Rust → フロント)

ペイロードはすべて `#[serde(rename_all = "camelCase")]`。

| イベント名 | ペイロード | 発行タイミング |
|---|---|---|
| `folder-size:progress` | `{scanId, path, bytes, done}` | 200ms間隔 |
| `folder-size:done` | `{scanId}` | スキャン完了 |
| `file-op:progress` | `{opId, currentName, doneCount, totalCount, doneBytes, totalBytes}` | 100ms間隔 |
| `file-op:done` | `{opId, error?, canceled}` | 操作完了/失敗/キャンセル |
| `search:result` | `{scanId, entries: FileEntry[]}` | 200件 or 150msごとのバッチ |
| `search:done` | `{scanId, total, truncated}` | 検索完了(5000件超過で truncated) |
| `fs:changed` | `{watchId}` | フォルダ変更(400msデバウンス) |
| `preview:key` | `u32`(仮想キーコード) | プレビュー用キーフックが奪ったキー(Space/Esc/ナビ/Tab) |
| `app:open-folder` | `string[]` | 2つ目の起動インスタンスから渡されたフォルダ(single-instance) |
| `os-drop:*` | ドロップ位置・パス等 | OSからのドロップ受け入れ(drop_target.rs) |
| `reminder:snooze` | `u32`(分) | リマインダーの小窓の「あとで」(reminder_popup.rs → main ウィンドウ) |
| `copilot:output` | `{chatId, chunk}` | Copilot応答のストリーミング(ACPの agent_message_chunk) |
| `copilot:status` | `{chatId, status}` | 実行中ツールのタイトル(tool_call)。完了で空文字 |
| `copilot:done` | `{chatId, ok, canceled, error?}` | 1プロンプトの完了(session/promptの応答) / プロセス異常終了 |

キャンセルは `AppError::Message("__canceled__")` を内部センチネルとして伝播し、
`file-op:done` の `canceled: true` に変換される(コマンド自体は `Ok` を返す)。

## 4. Managed State

| 型 | 中身 | 用途 |
|---|---|---|
| `WatchRegistry` | `DashMap<String, RecommendedWatcher>` | タブごとの監視。同一idへのinsertで旧watcherがdropされ自動停止 |
| `ScanRegistry` | `DashMap<String, Arc<AtomicBool>>` | scan_id→キャンセルフラグ。**フォルダサイズと検索で共用** |
| `OpRegistry` | `DashMap<String, Arc<AtomicBool>>` | op_id→キャンセルフラグ(コピー/移動) |
| `IconCache` | `DashMap<String, String>` | アイコンキャッシュ(プロセス寿命、上限なし)。キー: dir→`"\0dir"`、exe/lnk/ico/url→フルパス、その他→拡張子 |
| `AcpRegistry` | `DashMap<String, Arc<AcpProc>>` | chat_id→常駐Copilotプロセス(ACP)。Child/stdin/pendingリクエスト/sessionId/loading/prompt_active/stderr末尾。EOFで自動削除 |

## 5. エラー設計

```rust
pub enum AppError {
    Io(#[from] std::io::Error),
    Trash(#[from] trash::Error),
    Message(String),
}
```

- `Serialize` は手動実装で **常に文字列** (`to_string()`) としてフロントに渡す。表示文言の組み立てはフロント側の責務
- バリデーションメッセージは日本語リテラル(例: `"名前に使えない文字が含まれています (\ / : * ? " < > |)"`)
- 名前検証 `validate_name()` は rename_batch / create_folder / rename_item で共用

## 6. Win32 API 直接使用箇所

windows crate 0.62 (features: Win32_UI_Shell, Win32_UI_Shell_Common, Win32_UI_WindowsAndMessaging,
Win32_Graphics_Gdi, Win32_Storage_FileSystem, Win32_Foundation, Win32_System_Com,
Win32_System_DataExchange, Win32_System_Memory)。

### icons.rs — アイコン取得
`SHGetFileInfoW` (SMALLICON、失敗時は `SHGFI_USEFILEATTRIBUTES` で拡張子ベースにフォールバック)
→ `GetIconInfo` → `GetDIBits`(top-down 32bit)→ BGRA→RGBAスワップ(全アルファ0の旧形式は不透明扱い)
→ `image` crateでPNGエンコード。`DeleteObject` / `DestroyIcon` を必ず実行。

### shell_menu.rs — コンテキストメニュー
- `run_on_main()`: `window.run_on_main_thread()` + mpscチャネルでUIスレッドにディスパッチ(COMはSTA初期化)
- アイテムメニュー: `SHParseDisplayName` → `SHBindToParent` → `GetUIObjectOf` で `IContextMenu`
- 背景メニュー: `BindToObject` → `CreateViewObject`
- アプリ独自項目は `EXTRA_ID_BASE = 0x7000` 起点で先頭に `AppendMenuW`、シェル項目は ID 1〜0x6FFF で `QueryContextMenu`
- `hidden_items` はラベル部分一致(`&` 除去+小文字化)で `DeleteMenu`、その後セパレータの連続/先頭/末尾を整理
- **メニューメッセージ転送**: 「新規作成」「送る」等のサブメニューは `WM_INITMENUPOPUP` を
  `IContextMenu2/3::HandleMenuMsg(2)` に転送して初めて中身が作られる(7-Zip等のアイコン描画は
  `WM_DRAWITEM`/`WM_MEASUREITEM`)。専用 wndproc を持つ隠しウィンドウ(`NexfoldMenuHost`、
  スレッドに1つ、`GWLP_USERDATA` に転送先を差し込む)をメニューのオーナーにして転送する
- `GetCursorPos` の物理座標で `TrackPopupMenuEx`(`TPM_RETURNCMD`、オーナーは上記隠しウィンドウ)、直前に `SetForegroundWindow`、直後に `PostMessageW(WM_NULL)`
- シェル項目は `InvokeCommand`(序数verb)で実行
- **`warm_up()`**: 起動時(lib.rs setup)にバックグラウンドSTAスレッドでダミーの
  IContextMenu(explorer.exe / windir)と背景メニューを構築・破棄し、シェル拡張DLL・COMサーバーを
  プリロードして初回右クリックの遅延を減らす

### clipboard.rs — クリップボード
`DROPFILES`(fWide=true)+ワイド文字パス列を `GlobalAlloc(GMEM_MOVEABLE)` で確保して
`CF_HDROP` に設定。`RegisterClipboardFormatW("Preferred DropEffect")` で copy(5)/cut(2) を区別。
読み取りは `DragQueryFileW`。

### secrets.rs — アカウント管理の保存
`secrets_save(json)` / `secrets_load()`。JSON を `CryptProtectData`(ユーザースコープ、`CRYPTPROTECT_UI_FORBIDDEN`、
追加エントロピー `nexfold-accounts-v1`)で暗号化し、`<app_config_dir>/accounts.dat` に `NXA1` + BLOB で書く(一時ファイル→rename)。
復号は同じ Windows ユーザーのみ可能。失敗時はその旨のメッセージを返し、フロントは上書き保存を止める。
Copilot スキルには意図的に出していない。

### toast.rs — トースト通知のためのアプリ登録
インストーラ無しの exe でも通知センターにアプリ名・アイコンで載るよう、起動時(lib.rs setup、別スレッド)に
`register_app_identity` が HKCU のみに書く(管理者権限不要):
- `HKCU\Software\Classes\AppUserModelId\com.nexfold.app`: `DisplayName=Nexfold`、`IconUri=<nexfold-icon.png>`。
  AUMID は tauri.conf.json の identifier と同じ。スタートメニューのショートカットは不要
- `HKCU\Software\Classes\nexfold`(`URL Protocol`、`DefaultIcon`、`shell\open\command = "<exe>" "%1"`):
  通知クリックの受け口。`nexfold://tasks` で起動されると lib.rs の起動引数フィルタ(`toast::is_protocol_arg`)が
  フォルダ引数と同じ経路(StartupDirs / single-instance の `app:open-folder`)でフロントに渡し、フロントがタスク画面を開く。
  **開発ビルド(`target\debug|release` 配下)から起動したときは、インストール版の登録が生きていれば上書きしない**
  (インストール版の通知クリックが存在しないデバッグ exe を指さないように)

### cleanup.rs — ごみ箱
`SHQueryRecycleBinW`(全ドライブのサイズ・件数)、`SHEmptyRecycleBinW`(確認/進捗UI/音なしフラグ)。

## 7. プラグインとパーミッション

lib.rs で登録: `single-instance`(最初に登録。2つ目の起動をブロックし、引数のフォルダを
`app:open-folder` イベントで既存ウィンドウへ渡してフォーカス)/ `global-shortcut`(クイックオープン)/
`opener` / `store` / `dialog` / `window-state`。tauri本体は `protocol-asset` feature(背景画像用)。
OSドラッグアウトは旧 `drag` プラグインを廃止し `drag_out.rs` の自前実装(ブラウザ対応のため)。

`capabilities/default.json`(mainウィンドウのみ):
- `core:default`, `store:default`, `dialog:default`, `window-state:default`
- `opener:default` + `opener:allow-open-path` **scope `{"path": "**"}`**(お気に入りファイルを既定アプリで開くために全パス許可が必要)
- `opener:allow-reveal-item-in-dir`
- `global-shortcut:allow-register / unregister / unregister-all`(クイックオープンのホットキー)
- `core:window:allow-show / unminimize / set-focus`(クイックオープンの前面化)
- `core:window:allow-toggle-maximize / is-maximized`(Alt+Enterの最大化トグル)

## 8. フロントとの型契約(主要構造体)

| 構造体 | フィールド |
|---|---|
| `FileEntry` | `name, path, isDir, size`(dirは常に0)`, modifiedMs?, isHidden, isReadonly, ext`(小文字) |
| `DriveInfo` | `mountPoint, label, totalBytes, freeBytes, isRemovable` |
| `RenamePair` / `RenameResult` | `oldPath, newName` / `oldPath, newPath?, ok, error?` |
| `ClipboardFiles` | `paths, cut` |
| `CleanupCategory` / `JunkItem` / `DeleteReport` | クリーンアップ画面用 |
| `RestoreReport` / `TextPreview` | `restored, failed` / `text, truncated` |
| `UserThemes` | `themes, customCss?, themesDir` |
