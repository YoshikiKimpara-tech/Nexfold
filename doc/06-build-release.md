# ビルド・リリース設計

## 1. ローカル開発

```bash
pnpm install
pnpm tauri dev      # 開発起動 (Vite devサーバ http://localhost:1420 + Rustデバッグビルド)
pnpm tauri build --bundles nsis   # リリースビルド + NSISインストーラ生成
```

- 必要環境: Node 20+ / pnpm 10 / Rust (msvc) / VS Build Tools (C++デスクトップ開発)
- Rustツールチェーンは `rust-toolchain.toml` で **1.98.0 に固定**(stable更新による不意の全再コンパイル防止)
- pnpm v10 はpostinstallスクリプトをブロックするため、`pnpm-workspace.yaml` の
  `onlyBuiltDependencies: [esbuild]` で許可している(package.json側の設定はCIのpnpmでは無視されるので注意)
- 成果物: `src-tauri/target/release/bundle/nsis/CustomExplorer_{version}_x64-setup.exe`

### 開発時のデバッグ手法(ヘッドレスE2E)

WebView2のリモートデバッグを使いCDP経由でUI操作・検証ができる:

```bash
WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS="--remote-debugging-port=9222" pnpm tauri dev
node cdp.mjs "<JS式>"   # Runtime.evaluate をWebSocketで叩くスクリプト
```

DEVビルドのみ `App.tsx` が `window.__stores`(各Zustandストア)/ `window.__actions` /
`window.__ui` を公開しており、ストア状態の検査やアクション実行を自動化できる。

## 2. バージョニング

バージョンは **3箇所** を同時に上げる(CIが不一致を検出して失敗させる):

1. `src-tauri/tauri.conf.json` の `version`
2. `package.json` の `version`
3. `src-tauri/Cargo.toml` の `version`

タグは `v{version}` 形式(例: `v1.0.1`)。

## 3. CI/CD (GitLab)

- リポジトリ: https://gitlab.com/yoshiki-kimpara/custom-explorer
- パイプラインは **タグpush時のみ** 起動(`workflow.rules: if $CI_COMMIT_TAG`)。ブランチpushでは何も走らない

### ランナー構成

**セルフホストランナー**(開発PC上、`C:\Users\Rocks\gitlab-runner\`)を使用:

- shell (powershell) executor、タグ `self-windows`、concurrent=1
- **手動起動方式**: リリース時に `start-runner.cmd` を起動してからタグをpushする。
  常駐サービスではないため、起動し忘れるとジョブはpendingのまま待ち続ける
- buildsディレクトリが永続するため `target/` のインクリメンタルビルドが効く(コールド約16分 → ウォーム数分)
- CIの `cache:` 機構は使わない(zipアーカイブの往復が逆効果。pnpmのsymlinkでアーカイブが壊れる問題もあった)
- 共有Windowsランナー(saas-windows-medium-amd64)は1回54分+キャッシュ保存が壊れるため廃止した経緯がある

### パイプライン定義 (`.gitlab-ci.yml`)

```
build-windows (stage: build, tags: self-windows, timeout: 1h)
  ├─ GIT_CLEAN_FLAGS: -ffdx -e src-tauri/target/ -e node_modules/
  │    ※ 必須。デフォルトのgit cleanはtarget/を消そうとしてWindowsのパス長制限で
  │      ジョブごと失敗する + インクリメンタルビルドが無効化される
  ├─ before_script: ツールチェーン確認 + タグとtauri.conf.jsonのversion一致チェック
  ├─ script: pnpm install --frozen-lockfile → pnpm tauri build --bundles nsis
  │          → build.env に BUILD_JOB_ID / INSTALLER_NAME を書き出し (dotenv)
  └─ artifacts: nsis/*.exe (expire_in: never)

release (stage: release, image: release-cli, 共有Linuxランナー)
  └─ GitLab Release を作成し、build-windowsジョブのartifactへの直リンクを
     Assets に添付 ($CI_PROJECT_URL/-/jobs/$BUILD_JOB_ID/artifacts/raw/...)
```

### リリース手順(まとめ)

1. `tauri.conf.json` / `package.json` / `Cargo.toml` の3箇所のversionを上げてコミット
2. `start-runner.cmd` でランナーを起動
3. `git push origin main && git tag vX.Y.Z && git push origin vX.Y.Z`
4. パイプライン完了後、GitLab Releases ページにインストーラのダウンロードリンクが載る

## 4. アプリアイコン

- ソース画像: `app-icon.png`(1024×1024推奨)。`pnpm tauri icon` で `src-tauri/icons/` 一式を再生成
- NSISインストーラ自体のアイコンも `tauri.conf.json` の `bundle.windows.nsis.installerIcon` でアプリと同じ `icon.ico` に統一
- 注意: アイコン差し替え後にexeへ反映されない場合は cargo のリソースキャッシュが原因。
  `touch src-tauri/build.rs` してからリビルドすると確実に埋め込み直される。
  また Windows のアイコン表示は **パス単位でキャッシュ**されるため、確認はexeをリネームコピーして行うこと
