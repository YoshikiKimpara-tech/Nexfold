# アーキテクチャ

## 1. プロセスモデル

Tauri 2 の標準構成。1つのRustプロセス(コア)と1つのWebView2ウィンドウ(main)で動作する。

```
┌─────────────────────────────────────────────────────────┐
│ Rust コア (nexfold.exe)                                │
│  ├─ Tauriコマンド ×55 (invoke で呼ばれる)                  │
│  ├─ managed state: WatchRegistry / ScanRegistry /        │
│  │                 OpRegistry / IconCache                │
│  ├─ バックグラウンドスレッド: jwalkスキャン / notify監視 /   │
│  │                 ファイル操作・ZIP (進捗をイベントemit)   │
│  ├─ Win32直接呼び出し: シェルメニュー / クリップボード /     │
│  │                  アイコン / ごみ箱 / IPreviewHandler    │
│  └─ 常駐LLキーフック (プレビュー中のキー捕捉 → preview:key) │
│            ▲ invoke (camelCase JSON)    │ emit (イベント)  │
│            │                            ▼                │
│ WebView2 (React SPA)                                     │
│  ├─ ipc/commands.ts・events.ts (型付きラッパー)           │
│  ├─ stores/ (Zustand ×10、うち5つ plugin-store 永続化)    │
│  ├─ actions/ (fileActions / favPortActions)              │
│  └─ components/ (仮想化リスト、DnD、ダイアログ)            │
└─────────────────────────────────────────────────────────┘
```

### 責務分担の原則

- **Rust側**: OS/ファイルシステムに触る処理すべて。重い処理はブロッキングスレッドか
  専用スレッドで実行し、**ストリーミング型(イベントemit + キャンセルフラグ)** で返す
- **フロント側**: 状態・表示・ソート・選択・プレビューの整形。エラー文言の組み立て
  (Rustはエラーを文字列でしか返さない)
- 境界の型は `src/types/fs.ts` と Rust構造体(`#[serde(rename_all = "camelCase")]`)で1:1対応

## 2. 非同期処理の3パターン

| パターン | 対象 | 仕組み |
|---|---|---|
| 単発 async | list_dir, delete_to_trash など | `spawn_blocking` で実行し結果を返す |
| ストリーミング | フォルダサイズ / 検索 / コピー・移動 / ZIP圧縮・展開 | 呼び出しは即return、専用スレッドが `*:progress` / `*:result` をemit、`*:done` で終了通知。`{scan\|op}_id` + `DashMap<id, AtomicBool>` でキャンセル |
| 監視 | フォルダ自動更新 | notifyウォッチャーをWatchRegistryに保持(タブごと `watch-{tabId}`)。400msデバウンスで `fs:changed` |

ID発番はフロント側(連番+tabId)。イベント受信側はIDの一致を確認してから状態に反映するため、
古いスキャンの残骸イベントは無害。

## 3. データフロー例: フォルダを開く

```
ユーザー操作 (ダブルクリック / パス入力 / お気に入り)
  → tabsStore.navigate(paneId, path)      # 履歴に積む
  → directoryStore.load(tabId, path)
      ├─ 旧scanId をキャンセル、stopWatch
      ├─ invoke list_dir → entries を格納
      ├─ サイズ列表示中なら start_folder_size_scan(scan-{seq}-{tabId})
      └─ start_watch(watch-{tabId})
  ← folder-size:progress → applySizeProgress (Map更新、行に逐次表示)
  ← fs:changed → softReload (選択・サイズ維持で一覧のみ再取得)
```

## 4. 永続化

すべて plugin-store(JSON、`%APPDATA%\com.nexfold.app\`)。

| ファイル | 内容 | 書き込み契機 |
|---|---|---|
| `settings.json` | 全設定(テーマ/レイアウト/列/フォント/背景 等) | 変更から300msデバウンス |
| `session.json` | ペイン×タブ構成(パスとアクティブindex) | タブ操作のたび |
| `favorites.json` | お気に入り/グループ(2階層)/折りたたみ | 変更のたび |
| `recent.json` | 最近開いたフォルダ(コマンドパレット用) | フォルダ移動のたび |
| `workspaces.json` | 名前付きタブレイアウト | 保存/削除時 |
| (window-state plugin) | ウィンドウ位置・サイズ | プラグイン任せ |

**IPCレース対策**(過去に起動直後の読み込み失敗で保存データが空上書きされる事故があった):

- 読み込みは `getWithRetry`(2秒タイムアウト×5回)
- 各ストアは `loaded` / `canPersist` フラグを持ち、**読み込み成功まで書き込み禁止**

このほか `themes/*.json` と `custom.css` を同じ `%APPDATA%` ディレクトリから読む(ユーザーテーマ)。

**注意**: `%APPDATA%\com.nexfold.app\` はインストーラの上書きインストールでも
アンインストールでも**削除されない**。設定・お気に入り等はバージョンを跨いで引き継がれる
(まっさらな状態を確認したいときはこのフォルダを退避/削除する)。

改名前 (CustomExplorer、v1.5.8 以前) の `%APPDATA%\com.customexplorer.app\` は、新フォルダが無ければ
初回起動時に丸ごと移される (`lib.rs` の `migrate_legacy_config_dir`。リネーム失敗時はコピー)。
旧名の同梱スキル `custom-explorer-*` は `copilot_skills::remove_old_named` が消す。

## 5. ウィンドウ・セキュリティ設定 (`tauri.conf.json`)

- productName: `Nexfold` / identifier: `com.nexfold.app`
- 単一ウィンドウ(1200×800、最小640×400)
- `assetProtocol: {enable: true, scope: ["**"]}` — 背景画像を任意パスから読むため
- CSPは null(ローカルアプリのため)。capabilitiesは mainウィンドウのみに付与
  (詳細は `03-backend.md` §7)

## 6. 設計上の主な決定と理由

| 決定 | 理由 |
|---|---|
| アプリ内DnDに @dnd-kit(HTML5 DnD不使用) | HTML5 DnDはTauriのdragDrop機構と競合する |
| OSドラッグアウトは tauri-plugin-drag に委譲 | WebViewからネイティブOLEドラッグは開始できない |
| 右クリックはWin32 IContextMenu をネイティブ表示 | 「新規作成(Office含む)」等の完全再現はシェル委譲でしか成立しない |
| クリップボードはCF_HDROPを自前実装 | 標準エクスプローラーとの相互コピペ互換のため |
| ソート・フィルタはフロント側 | 数万件でも1回のinvokeで返してJSでソートする方が単純で十分速い |
| エラーは文字列でフロントへ | 表示文言(日本語)の組み立てをフロントに一元化 |
| zustand/persist不使用、LazyStore手書き | 読み込み完了ガードとリトライを自前制御するため |
| PDFはpdf.jsで自前レンダリング(iframe不使用) | キー操作・テキスト選択・ズームを完全に制御するため(WebView2内蔵ビューアはフォーカスを奪いキーが届かない) |
| パワポはIPreviewHandlerを子ウィンドウで埋め込み | 忠実なスライド描画はOffice同梱ハンドラでしか得られない。スライド移動・番号取得はUIオートメーションで補完。**ホスト窓とハンドラはメッセージポンプ付き専用STAスレッドが所有**し、UIA呼び出しも別ワーカーで実行 — UIスレッドでCOMを呼ぶと大きいファイルの読込中アプリごと固まるため |
| プレビュー中のキーは常駐LLフックで捕捉 | ネイティブ領域クリック後はWebViewにキーが届かないため。フックは張りっぱなしでフラグ制御(脱着の非同期競合を回避) |
