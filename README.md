# Nexfold

A customizable file explorer for Windows, built with Tauri 2, React and TypeScript.
Tabs, dual panes, favorites, background folder sizes, batch rename, a tasks / work-set
panel, a scrap timeline for notes, screenshots and file links, a DPAPI-encrypted account vault, and an optional GitHub
Copilot chat for the folder you are looking at.
The UI is currently Japanese only. Licensed under the [MIT License](LICENSE).

**Download:** the latest installer (`Nexfold_<version>_x64-setup.exe`) is on the
[Releases page](../../releases/latest). Requires Windows 10/11 x64 with the
WebView2 runtime (pre-installed on current Windows).

## Code signing policy

Free code signing provided by [SignPath.io](https://signpath.io), certificate by
[SignPath Foundation](https://signpath.org).

- Installers are built only on GitHub-hosted runners by the
  [Release workflow](.github/workflows/release.yml) from a tagged commit of this
  repository, and submitted to SignPath from that workflow's artifact.
  Nothing built on a developer machine is signed or published.
- Every signing request is approved manually before a release is published.
- Team roles: committer, reviewer, approver and release manager are all
  [Yoshiki Kimpara](https://github.com/YoshikiKimpara-tech) (sole maintainer).
- Until signing is configured, releases are marked as unsigned and Windows
  SmartScreen may warn; choose "More info" → "Run anyway" to install.

## Privacy policy

Nexfold does not collect or transmit any personal data, telemetry or
usage statistics. All settings, favorites, tasks and work sets are stored locally
under `%APPDATA%\com.nexfold.app\`.

The optional Copilot chat feature launches the GitHub Copilot CLI that you have
installed and authenticated yourself; the messages you type and the folder context
you choose are sent to GitHub Copilot through that CLI under GitHub's terms. The
feature is off until you open a chat tab, and this application itself never
contacts any server.

---

自由にカスタマイズできる Windows 向けファイルエクスプローラー。Tauri 2 + React + TypeScript 製。

設計書は [doc/](doc/01-overview.md) にあります(アーキテクチャ / バックエンド / フロントエンド / 機能仕様 / ビルド・リリース)。

## 機能

- **タブ** — ペインごとに複数タブ (Ctrl+T / Ctrl+W、中クリックで閉じる)
- **分割ペイン** — ツールバーで切替。2分割 (左右 / 上下) か 4分割 (上2・下2) かは設定で選ぶ。ペイン間のドラッグ&ドロップでファイル移動(Ctrl押下でコピー)
- **お気に入りサイドバー** — フォルダ右クリック→ピン留め。ドライブ一覧と空き容量ゲージ付き
- **フォルダサイズ表示** — バックグラウンドで並列計算し、一覧に逐次表示
- **一括リネーム** — 置換 / 連番 / 正規表現の3モード、リアルタイムプレビュー付き (Ctrl+F2)
- **ファイル操作** — コピー / 移動 / ごみ箱削除 / 新規フォルダ / リネーム、進捗表示とキャンセル
- **エクスプローラーからのドロップ受け入れ** (OS→アプリ)
- **タスク・作業セット・スクラップ** — 期限付き TODO (期限が今日・期限切れのものは設定した時刻に Windows の通知でリマインド)、作業ごとのパス置き場、メモ・スクショ・パスを放り込むタイムライン。Copilot チャットからも操作できる
- **アカウント管理** — サービスごとのカードに ID とパスワードを保存。Windows の DPAPI で暗号化され、同じ Windows ユーザーだけが読める (Copilot には渡さない)

## キーボードショートカット

| キー | 動作 |
|---|---|
| Ctrl+C / X / V | コピー / 切り取り / 貼り付け |
| Delete / F2 / Ctrl+F2 | 削除 / リネーム / 一括リネーム |
| Ctrl+Shift+N | 新しいフォルダー |
| Ctrl+T / Ctrl+W | タブを開く / 閉じる |
| Alt+← / → / ↑ | 戻る / 進む / 上へ |
| F5 / Ctrl+A / Tab | 更新 / 全選択 / ペイン切替 |

キー割り当ては `src/keymap.ts` の `actionId` に対して `settings.json` の `keymapOverrides` で上書きできます(設定UIは今後追加予定)。

## テーマのカスタマイズ

`%APPDATA%\com.nexfold.app\themes\` に JSON を置くと設定ダイアログから選択できます:

```json
{
  "name": "mytheme",
  "type": "dark",
  "colors": { "bg": "#0b1e2d", "accent": "#2ec4b6", "...": "..." }
}
```

キー一覧は `src/themes/dark.json` を参照。同フォルダの `custom.css` は起動時にそのまま注入されるので、CSSで細部の上書きも可能です。

## 開発

```bash
pnpm install
pnpm tauri dev      # 開発起動
pnpm tauri build    # NSISインストーラ生成 (src-tauri/target/release/bundle/)
```

必要環境: Node 20+ / pnpm / Rust (stable-msvc) / VS Build Tools (C++)

## 構成

- `src-tauri/src/commands/` — Rust側: ディレクトリ列挙、フォルダサイズ(jwalk)、ファイル操作、一括リネーム、SHGetFileInfoWによるアイコン取得
- `src/stores/` — Zustand: タブ/ペイン、ディレクトリビュー、設定(永続化)、お気に入り
- `src/components/` — 仮想化ファイルリスト(@tanstack/react-virtual)、DnD(@dnd-kit)
