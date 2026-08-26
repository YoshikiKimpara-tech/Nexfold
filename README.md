# CustomExplorer

自由にカスタマイズできる Windows 向けファイルエクスプローラー。Tauri 2 + React + TypeScript 製。

設計書は [doc/](doc/01-overview.md) にあります(アーキテクチャ / バックエンド / フロントエンド / 機能仕様 / ビルド・リリース)。

## 機能

- **タブ** — ペインごとに複数タブ (Ctrl+T / Ctrl+W、中クリックで閉じる)
- **デュアルペイン** — ツールバーで切替。ペイン間のドラッグ&ドロップでファイル移動(Ctrl押下でコピー)
- **お気に入りサイドバー** — フォルダ右クリック→ピン留め。ドライブ一覧と空き容量ゲージ付き
- **フォルダサイズ表示** — バックグラウンドで並列計算し、一覧に逐次表示
- **一括リネーム** — 置換 / 連番 / 正規表現の3モード、リアルタイムプレビュー付き (Ctrl+F2)
- **ファイル操作** — コピー / 移動 / ごみ箱削除 / 新規フォルダ / リネーム、進捗表示とキャンセル
- **エクスプローラーからのドロップ受け入れ** (OS→アプリ)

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

`%APPDATA%\com.customexplorer.app\themes\` に JSON を置くと設定ダイアログから選択できます:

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
