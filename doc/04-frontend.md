# フロントエンド設計 (React / TypeScript)

対象: `src/` 配下。React 19 + Vite + TypeScript。状態管理は Zustand v5、
仮想化は @tanstack/react-virtual、DnDは @dnd-kit/core。UIフレームワーク・ルーター・i18nライブラリは不使用
(日本語文言は `src/i18n/ja.ts` の定数オブジェクト、スタイルは素のCSS + CSS変数)。

## 1. ディレクトリ構成

```
src/
├── App.tsx              # ルート: 初期ロード・レイアウト組み立て・DEVフック公開
├── main.tsx             # ReactDOM.createRoot / StrictMode
├── keymap.ts            # ActionId / DEFAULT_KEYMAP / eventToChord / resolveKeymap
├── actions/fileActions.ts   # ファイル操作のユースケース層(ストア横断処理)
├── components/
│   ├── layout/          # GlobalToolbar, StatusBar
│   ├── pane/            # PaneContainer, Pane, TabBar, PathBar
│   ├── filelist/        # FileList, FileRow, FileRowIcon, ColumnHeader
│   ├── sidebar/         # Sidebar
│   ├── menu/            # ContextMenu (アプリ内自前メニュー)
│   └── dialogs/         # Input/Confirm/BatchRename/Settings/Cleanup/Search/
│                        # SearchResultsOverlay/Preview/Workspaces/PaneChoice/
│                        # CommandPalette/NewItem/FavPort(エクスポート・インポート)
├── dnd/DndProvider.tsx  # DndContext + DragOverlay + OSドラッグ昇格
├── hooks/               # useFileIcon, useKeyboardShortcuts, useOsDrop
├── ipc/                 # commands.ts (invoke), events.ts (listen) の型付きラッパー, eventWiring.ts (イベント→store配線)
├── actions/             # fileActions.ts, favPortActions.ts
├── stores/              # Zustandストア 10本
├── styles/              # variables.css (トークン), global.css
├── themes/              # applyTheme.ts + 組み込みテーマ *.json ×16
├── types/fs.ts          # Rust構造体と1:1の型
├── utils/               # format.ts, storeLoad.ts (getWithRetry)
└── i18n/ja.ts           # 日本語文言定数
```

## 2. 状態管理(Zustandストア 10本)

永続化は zustand/persist ではなく、**plugin-store の `LazyStore` を各ストアが手書きで呼ぶ**方式。
起動直後のIPCレースで保存データが空で返る事故を防ぐため、共通で次のガードを敷いている:

- `utils/storeLoad.ts` の `getWithRetry`: 2秒タイムアウト×5回リトライで読み込み
- `loaded` / `canPersist` フラグ: **読み込みが成功するまで書き込みを一切行わない**
  (失敗時に空データで上書きしてユーザーデータを消すのを防ぐ)

| ストア | 永続化先 | 責務 |
|---|---|---|
| `tabsStore` | session.json | ペイン×タブ×履歴。`Pane{left,right}` / `Tab{id,path,history,historyIndex}`。navigate/goBack/goUp、タブ移動・分割・ワークスペース適用 |
| `directoryStore` | — | タブごとの `DirView`(entries/sort/selection/focusIndex/folderSizes/scanId)。load/softReload/dispose、サイズスキャンとフォルダ監視のライフサイクル管理 |
| `settingsStore` | settings.json | 全設定(下記 §8)。300msデバウンス保存。未知キー除去+不足キー補完のマイグレーション |
| `favoritesStore` | favorites.json | お気に入り(`{name,path,isDir?,group?}`)・グループ(2階層ネスト、`FavGroup{name,parent?}`)・折りたたみ状態。`exportJson(includeUngrouped, topGroups)` / `importJson(json, "merge"\|"replace")` でJSON入出力、`addUrl(url, group?)` でブラウザURL登録。`childOrder` (親ごとの子要素の混在表示順) + `placeChild()` でお気に入り⇔サブグループの自由並べ替え |
| `recentDirsStore` | recent.json | 最近開いたフォルダ(コマンドパレットの候補) |
| `workspacesStore` | workspaces.json | 名前付きタブレイアウト。`apply()` は「single保存×現在dual」のとき false を返し、呼び出し側が PaneChoiceDialog を出す |
| `fileOpsStore` | — | アプリ内クリップボード状態、進行中操作の進捗、ステータスバーメッセージ |
| `uiStore` | — | コンテキストメニュー / ダイアログ(判別ユニオン `DialogState`)/ ドラッグ状態 / dropMode(move⇔copy) |
| `searchStore` | — | 検索セッション(searchId発番、結果ストリーミング追記、キャンセル) |
| `undoStore` | — | Undoスタック(上限20)。copy/move/rename/delete/newFolder の5バリアント |
| `skillsStore` | —(実体は Rust 側 `app_config_dir/skills/`) | Copilot に渡すスキル一覧(`{root, skills[]}`)。`reload`/`ensureLoaded`/`inspect`/`add`/`remove`。設定「スキル」タブとチャットの「/」候補、初回メッセージのスクリプトパス算出が使う |

### DirView(1タブ=1ビュー)の要点

- `selection: Set<path>` + `anchorIndex`(Shift範囲選択の基点)+ `focusIndex`(キーボードナビ位置)
- `folderSizes: Map<path, {bytes, done}>` — スキャン進捗イベントでインクリメンタル更新
- `load()` は旧スキャンをキャンセルし、`scan-{seq}-{tabId}` / `watch-{tabId}` の命名でスキャン・監視を開始
  (サイズスキャンは設定 `folderSizeEnabled` がオンかつサイズ列表示中のときのみ起動)
- `softReload()` は一覧だけ再取得し選択・フォルダサイズを維持(自動更新用)
- ソートは `Intl.Collator("ja", {numeric:true})`。name/ext はフォルダ優先、size/modified は混在順

## 3. IPC層

- `ipc/commands.ts`: 全56 Rustコマンドの `invoke<T>` ラッパー(camelCase引数、型付き戻り値)
- `ipc/events.ts`: `listen` ラッパー(`app:open-folder`, `preview:key`, `os-drop:*` 含む)
- `ipc/eventWiring.ts` がモジュール読み込み時に全イベントを購読し、各ストアへディスパッチする
  (`folder-size:progress`→directoryStore、`file-op:*`→fileOpsStore、`search:*`→searchStore、
  `copilot:*`→chatStore(`output`/`status`/`done`/`commands`)、`fs:changed`→softReload、`app:open-folder`→tabsStore)。
  App.tsx は副作用importするだけ
- **注意**: 以前は App.tsx の `useEffect(..., [])` で購読していたが、開発中の HMR で store モジュール
  (や store が import する `i18n/ja.ts`) だけが差し替わると、新しい store が作られる一方で effect は
  再実行されず、購読が古い store を掴んだままになる事故があった (Copilot の返答が画面に出ている store に
  届かず「考え中」のまま止まる。リリースビルドでは起きない)。
  eventWiring.ts は `import.meta.hot.accept()` で自身を HMR 境界にし、`dispose` で旧購読を外して張り直す

## 4. アクション層 (`actions/fileActions.ts`)

ストア横断のユースケースを集約。コンポーネントはここを呼ぶだけにする。

- `transferItems(sources, destDir, mode)` — 衝突検出→確認→copy/move→undoスタック→両側再読込。
  DnDとペーストの共通経路
- `copySelection` / `pasteIntoActiveDir` — Windowsクリップボード(CF_HDROP)経由。エクスプローラー由来のペーストも受ける
- `undoLast` — スタックをpopして種別ごとに逆操作
- `deleteSelection` / `renameSelected` / `newFolderInActiveDir` / `openBatchRename`
- `openEntry`(フォルダ=navigate、ファイル=既定アプリ)/ `openInNewTab` / `openInOtherPane`(`otherPaneId`:
  2分割は相方、4分割は巡回順で次)/ `revealInExplorer` / `togglePin`
- `actions/launchArgs.ts` の `handleLaunchArgs`: 起動引数と single-instance の `app:open-folder` を一本化。
  フォルダはタブで開き、`nexfold://tasks`(通知クリック)はタスク画面を開く
- `reminders/taskReminders.ts`: タスクのリマインダー(`startTaskReminders` を App 起動時に1回。
  `checkTaskReminders` が時刻と `taskReminderLastAt`・繰り返し間隔を見て、設定の見た目に応じて `show_reminder_popup` か
  `show_toast` を呼ぶ。`snoozeReminder` は小窓の「あとで」、`sendTestReminder` は設定のテストボタン)
- `reminders/ReminderPopup.tsx`: 小窓の中身。**別ウィンドウ**で動く(`main.tsx` が `window.__NEXFOLD_REMINDER__` の
  有無で App と切り替える)。設定ストアを読み込み専用で `load` してテーマ・フォントを適用し(書き込みはしない)、
  `<html class="reminder-mode">` で背景を透明にする。中身の高さを ResizeObserver で測って `reminder_popup_resize` へ

## 5. コンポーネント階層

```
App
└── DndProvider (DndContext + DragOverlay)
    ├── GlobalToolbar     # サイドバー/レイアウト/隠しファイル/検索/クリーンアップ/WS/
    │                     # お気に入り入出力(★メニュー)/テーマ/設定
    ├── Sidebar           # 固定フォルダ + お気に入り(2階層グループ) + ドライブ(容量ゲージ)
    ├── PaneContainer     # single/dual/quad 切替、スプリッター(quad は .pane-row 2段)、SplitDropZone
    │   └── Pane ×1〜4    # mousedown captureでアクティブペイン切替 (PaneId: left/right/bottomLeft/bottomRight)
    │       └── .pane-content  # PathBar + FileList。ペイン内プレビュー (PreviewOverlay host="pane") はここに重ねる
    │       ├── TabBar → TabItem×n  # タブ縮小(最小56px)+ホイール横スクロール+タブ一覧▼
    │       ├── PathBar   # 戻る/進む/上へ、ブレッドクラム(空き領域クリックで直接入力)、
    │       │             # パスコピー、ピン。ファイルパス入力なら既定アプリで開く
    │       └── FileList  # useVirtualizer + ColumnHeader + FileRow(memo)×n + フィルタバー
    ├── StatusBar         # 件数/選択数、操作進捗+キャンセル、通知
    ├── ContextMenu       # アプリ内自前メニュー(お気に入り等で使用)
    └── ダイアログ群       # 全てApp直下に常時マウントし、uiStore.dialog.kind で自己表示判定
```

- 仮想化: 行高は `--row-height`(= `max(28, fontSize+15)`)、フォント変更時に再測定
- ファイル一覧の右クリックはネイティブシェルメニュー(`show_shell_context_menu` /
  `show_shell_background_menu`)にアプリ独自項目(ExtraMenuItem)を合流させる
- ダイアログ・検索オーバーレイ表示中は `useKeyboardShortcuts` がグローバルキーを無効化
- 設定ダイアログはセクション構成(外観 / 背景画像 / 表示 / 操作 / ショートカット)。
  タイトルバーのドラッグで移動でき、再オープンで中央に戻る。背景調整の結果が見えるよう
  設定だけは背面の暗幕なし(`.dialog-backdrop.transparent`)

## 6. ドラッグ&ドロップ設計 (`dnd/DndProvider.tsx`)

HTML5 DnD は Tauri の dragDrop 機構と競合するため、アプリ内DnDは @dnd-kit で実装。

### draggable / droppable の id 規約

| 種別 | draggable id | droppable id (type) |
|---|---|---|
| ファイル行 | `row:{tabId}:{path}` | `dir:{tabId}:{path}` (dir、フォルダのみ有効) |
| タブ | `tabdrag:{tabId}` | `tab:{tabId}` (tab) / `tabbar:{paneId}` (tabbar) |
| お気に入り | `fav-drag:{path}` | `fav:{path}` (fav) / `group:{name}` (group) |
| 固定フォルダ/ドライブ | `sys-drag:{path}` | `sys:{path}` / `drive:{mount}` (fav) |
| リスト全体 | — | `list:{tabId}` (list) |
| 分割ゾーン | — | `split-right` / `split-bottom` (split、シングル表示+タブドラッグ中のみ。`splitDirection` で方向を持つ) |

### collisionDetection の優先順位

`pointerWithin`(空なら `rectIntersection`)の結果から、
**split > dir/tab/fav/group(具体ターゲット) > list/tabbar(コンテナ)** の順で採用。

### 挙動

- 既定はコピー、Ctrl押下で `dropMode` を move に切替(バッジ表示も追従)。
  同一フォルダへのドロップはモードによらず no-op
- ファイル行を「お気に入り」タイトル / グループヘッダー / 空ヒント(type=group)へドロップすると
  ピン留め(グループヘッダーならそのグループへ所属)
- お気に入り項目のドラッグを別のお気に入り項目(`favPath`)へドロップすると
  その項目の直前へ並び替え(挿入先のグループを引き継ぐ。上辺のアクセント線で挿入位置を表示)
- DragOverlay のバッジはカーソル右下(+12,+16)に追従する自前 Modifier
- **OSドラッグ昇格**: fileドラッグ中にポインタがウィンドウ外へ出ると
  `@crabnebula/tauri-plugin-drag` の `startDrag` へ自動移行(アイコンはドラッグ開始時に先読み。
  data URLの `data:image/png;base64,` プレフィックスは必須。合成EscapeでdndKit側を解除)
- Alt+左ドラッグは FileRow の `onPointerDownCapture` で即OSドラッグアウト
- **OS→アプリ**: `useOsDrop` が `onDragDropEvent` の物理座標を `devicePixelRatio` で割って
  `elementFromPoint` からドロップ先ディレクトリを解決し、`transferItems(copy)` へ

## 7. キーバインド (`keymap.ts`)

- `DEFAULT_KEYMAP: Record<ActionId, chord>`(20アクション。palette=Ctrl+P、
  newFolder=Ctrl+Shift+N は即フォルダー作成、newItem=Ctrl+Alt+N が種別選択ダイアログ)。
  `settings.keymapOverrides` で上書き可能な構造(設定UIは未実装)
- `eventToChord(e)` が `"Ctrl+Shift+K"` 形式に正規化、`resolveKeymap` が chord→ActionId のMapを返す
- `useKeyboardShortcuts` へのハードコード分: Alt+Enter(ウィンドウ最大化トグル、最優先)/
  矢印キーによるフォーカス移動 / Shift範囲選択 / Ctrl+↑↓(先頭・末尾ジャンプ)/ Enter /
  Backspace(履歴戻る)/ Shift+Backspace(常に親へ)/
  どのショートカットでもない文字キー・IME切替キー → フィルタ入力欄へ自動フォーカス
  (空のフィルタ入力欄はショートカットを妨げない)
- PreviewOverlay / SearchResultsOverlay は capture フェーズの独自ハンドラで
  ↑↓ / Enter / Space / Esc / Tab / Ctrl+F / Ctrl+C を処理。パワポのネイティブ領域に
  フォーカスが移った場合は Rust 常駐キーフックの `preview:key` イベント経由で同じ操作を受ける

## 8. 設定項目 (`settingsStore`)

| キー | デフォルト | 意味 |
|---|---|---|
| `theme` | `"dark"` | テーマ名(組み込み16 + ユーザーテーマ) |
| `themeVividness` | `1` | 彩度係数 0〜2(スライダ0〜200%) |
| `layout` | `"single"` | single / dual(2分割)/ quad(4分割、上2・下2) |
| `splitMode` | `"dual"` | ツールバーの分割ボタンで切り替わる分割のしかた(dual / quad) |
| `paneSplitV` | `0.5` | 4分割の上段の高さ比率 0.15〜0.85 |
| `taskReminderEnabled` / `taskReminderTime` / `taskReminderTomorrow` | `true` / `"09:00"` / `true` | タスクのリマインダー通知(有効 / 時刻 / 明日が期限も含める) |
| `taskReminderStyle` | `"popup"` | 通知の見た目: popup=アプリ自前の小窓(テーマ連動)/ windows=Windows 標準トースト |
| `taskReminderRepeatMinutes` / `taskReminderDismissSec` | `0` / `20` | 繰り返し間隔(0=1日1回)/ 自動で消えるまでの秒数(0=閉じるまで残す) |
| `taskReminderLastAt` | `""` | 最後にリマインダーを確認した日時 ISO(繰り返しの起点。UIには出さない) |
| `previewMode` | `"overlay"` | Space プレビューの出し方: overlay=アプリ全体に重ねる / pane=そのペインの中 |
| `sidebarVisible` | `true` | サイドバー表示 |
| `sidebarWidth` | `210` | サイドバー幅 (px、140〜480。右端ドラッグで変更、ダブルクリックでリセット) |
| `showHidden` | `false` | 隠し項目表示(変更時に全ビュー再読込) |
| `showHiddenFiles` | `false` | 隠し表示ON時に隠し「ファイル」も出す(オフなら隠しフォルダのみ) |
| `columns` | size/ext/modified 各visible | 列の表示可否(幅は columnWidths へ移行) |
| `columnWidths` | name:280 他 | 列幅。**ペイン別(left/right)+名前列も対象**。ヘッダドラッグで変更(名前min100/他min50) |
| `keymapOverrides` | `{}` | actionId→chord の上書き(UIは将来) |
| `hiddenMenuItems` | `["クイック アクセスにピン留め"]` | ネイティブメニューから隠す項目(部分一致) |
| `fontFamily` / `fontSize` | `""` / `13` | UIフォント(空=既定)/ 10〜24px |
| `paneSplit` | `0.5` | 左ペイン幅比率 0.15〜0.85 |
| `backgroundImage` / `backgroundOpacity` | `""` / `0.15` | 背景画像パス / 濃さ 0.05〜0.6 |
| `backgroundPosX` / `backgroundPosY` | `50` / `50` | 背景画像の表示位置 (50=中央、大きいほど右/下。画像・ペイン実寸からpx計算し端揃えを超えて移動可) |
| `backgroundScale` | `100` | 背景画像の拡大率 (ウィンドウ幅に対する%、50〜300。ペイン/サイドバーのリサイズで画像サイズが変わらない) |
| `paneDirection` | `"row"` | デュアルペインの並び方向 (row=左右 / column=上下) |
| `folderSizeEnabled` | `false` | フォルダサイズのバックグラウンド計算(オフなら列は空欄、スキャン自体を起動しない) |
| `confirmDrop` | `true` | DnD前の確認ダイアログ |
| `paneDividerVisible` | `true` | ペイン境界線の表示 |
| `quickOpenHotkey` | `"Ctrl+Shift+Space"` | クイックオープンのグローバルホットキー(空=無効) |

補足: サイズ/種類/更新日時列は `ColumnHeader.tsx` の `FIXED_COL_WIDTHS`(80/70/135px)で固定になり、
伸縮するのは名前列のみ(`columnWidths` は互換のため残置)。種類列は既定で非表示。

## 9. テーマシステム

- `styles/variables.css` が `:root` に全トークンを定義。テーマの色は `--color-*` 12キー固定:
  `bg / bg-secondary / bg-tertiary / bg-hover / bg-selected / bg-selected-inactive /
  text / text-muted / accent / border / danger / drop-target`
- 組み込み16テーマは `src/themes/*.json`(`{name, type: "dark"|"light", colors}`)。
  dark系12 + light系4
- `applyTheme(name, vividness)`: colors を `--color-*` に流し込み。彩度係数≠1のときは
  RGB→HSL変換してSのみ乗算(H/L不変、rgbaのアルファ維持)→RGBに戻す
- ユーザーテーマ: `read_user_themes` で `%APPDATA%\com.nexfold.app\themes\*.json` を読み、
  組み込みと名前が衝突しないものを追加。`custom.css` は `<style id="user-css">` としてheadに注入
- 背景画像: `.app-main::before` 疑似要素に `convertFileSrc()` のasset URLを敷く
  (左右ペインをまたいで1枚。`pointer-events:none`、コンテンツは z-index で上に載せるため
  行のhover/選択色は不透明を維持)
- フォント: `applyFont` が `--font-family` / `--font-size-base` / `--row-height` を更新し、
  仮想リストの行高が追従

## 10. DEV専用フック(ヘッドレスE2E用)

`App.tsx` モジュールトップで `import.meta.env.DEV` のときのみ window に公開
(プロダクションではViteの定数畳み込みで除去される):

- `window.__stores` — `{dir, tabs, ops, settings, fav, search}` のZustandフック(`getState/setState/subscribe` 可)
- `window.__actions` — `fileActions` モジュール名前空間(動的importのため非同期に生える)
- `window.__ui` — `useUiStore` フック本体

WebView2 の `--remote-debugging-port` + CDP の `Runtime.evaluate` からこれらを叩いて
UI操作・状態検証を自動化する(詳細は `doc/06-build-release.md`)。
