# CustomExplorer 概要

## 1. 目的

Windows標準エクスプローラーの使いにくさを解消するために作った、
**外観・レイアウト・挙動を自由にカスタマイズできる**自作ファイルエクスプローラー。

方針として「エクスプローラーの置き換え」を目指すため、次を重視している:

- **Windowsとの完全互換**: 右クリックメニュー(新規作成・Office含む)、クリップボード相互コピペ、
  ごみ箱、シェルアイコン、他アプリ(Teams/VSCode等)へのドラッグアウトはすべてWin32ネイティブ実装
- **大量ファイルでも軽い**: 仮想化リスト、並列フォルダサイズ計算、ストリーミング検索
- **カスタマイズ**: テーマ16種+ユーザーテーマ+custom.css、彩度スライダー、背景画像、
  フォント、列、キーマップ(構造のみ)、各種挙動トグル

## 2. 技術スタック

| レイヤ | 技術 |
|---|---|
| フレームワーク | Tauri 2.x(WebView2)+ React 19 + TypeScript + Vite |
| 状態管理 | Zustand v5(10ストア、永続化は tauri-plugin-store) |
| UI | 素のCSS + CSS変数(テーマトークン)、lucide-react、@tanstack/react-virtual、@dnd-kit/core |
| プレビュー | pdfjs-dist(PDF自前レンダリング)/ marked + DOMPurify + mermaid(Markdown)/ Office IPreviewHandler(パワポ) |
| Rust主要crate | jwalk(並列走査)/ trash / notify(監視)/ sysinfo / fontdb / dashmap / image / zip / winreg / windows 0.62(Win32) |
| Tauriプラグイン | single-instance / global-shortcut / opener / store / dialog / window-state (OSドラッグアウトは自前のDoDragDrop実装) |
| ビルド | pnpm + cargo、NSISインストーラ、GitLab CI(セルフホストランナー、タグ駆動) |

- Rust: `rust-toolchain.toml` で 1.98.0 固定
- リポジトリ: https://gitlab.com/yoshiki-kimpara/custom-explorer

## 3. 主要機能(サマリ)

- ペインごとのタブ + デュアルペイン(タブのドラッグ移動・分割・自動シングル化)
- ファイル操作一式 + 進捗/キャンセル + Undo(Ctrl+Z、20段)+ ShellNewベースの新規作成ダイアログ
- Windowsネイティブ統合: シェル右クリックメニュー / CF_HDROPクリップボード /
  シェルアイコン / OS⇔アプリ双方向DnD
- ZIP(圧縮・展開・仮想フォルダとして内部ブラウズ)
- フォルダサイズの逐次表示、高速ファイル名検索(ストリーミング、結果からのファイル操作可)、
  インクリメンタルフィルタ(IME対応)
- お気に入り(ファイル・ブラウザURL可・2階層グループ・DnD・JSONインポート/エクスポート)、固定フォルダ、ドライブ容量ゲージ
- Spaceプレビュー: 画像/動画/音声/テキスト(Ctrl+F検索)/ Markdown(mermaid対応)/ HTML /
  **PDF(pdf.js: 選択コピー・Ctrl+ホイールズーム・ミドルドラッグパン)** /
  **PowerPoint(ネイティブハンドラ埋め込み+スライド移動+テキスト並列表示)**
- コマンドパレット(Ctrl+P)+ クイックオープン(グローバルホットキー)+ Alt+Enter最大化
- フォルダ自動更新(notify監視)
- テーマ16種 + ユーザーテーマ + 彩度調整 + 背景画像 + フォント設定
- クリーンアップ(Temp/ごみ箱/開発ジャンク検出)
- ワークスペース(タブレイアウトの保存/復元)

詳細仕様は `05-features.md` を参照。

## 4. ドキュメント構成

| ファイル | 内容 |
|---|---|
| [01-overview.md](01-overview.md) | 本書。目的・技術スタック・機能サマリ |
| [02-architecture.md](02-architecture.md) | プロセスモデル、IPC、非同期パターン、永続化、設計判断 |
| [03-backend.md](03-backend.md) | Rust側: コマンド56個、イベント、state、エラー、Win32詳細 |
| [04-frontend.md](04-frontend.md) | React側: ストア、コンポーネント、DnD、キーマップ、テーマ |
| [05-features.md](05-features.md) | 全機能の仕様 |
| [06-build-release.md](06-build-release.md) | ビルド、バージョニング、CI/CD、リリース手順 |
