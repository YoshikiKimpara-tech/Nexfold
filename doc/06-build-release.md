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
node scripts/cdp.mjs "<JS式>"   # Runtime.evaluate をWebSocketで叩くスクリプト
```

DEVビルドのみ `App.tsx` が `window.__stores`(各Zustandストア)/ `window.__actions` /
`window.__ui` を公開しており、ストア状態の検査やアクション実行を自動化できる。

**罠**: インストール版CustomExplorerが起動中だと、WebView2が同一ユーザーデータフォルダの
ブラウザプロセスを共有するため `--remote-debugging-port` が無視される(ポート9222が開かない)。
`WEBVIEW2_USER_DATA_FOLDER` で dev 専用の別フォルダを指定すれば回避できる:

```bash
WEBVIEW2_USER_DATA_FOLDER="$LOCALAPPDATA\CustomExplorerDevProfile" \
WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS="--remote-debugging-port=9222" pnpm tauri dev
```

## 2. バージョニング

バージョンは **3箇所** を同時に上げる:

1. `src-tauri/tauri.conf.json` の `version` — **CIがタグとの一致をチェックし、不一致なら失敗する**
2. `package.json` の `version` — チェックなし(手動で揃える)
3. `src-tauri/Cargo.toml` の `version` — チェックなし(手動で揃える。`Cargo.lock` も追随させる)

タグは `v{version}` 形式(例: `v1.0.1`)。CIが検出するのは 1 のみなので、2・3 の上げ忘れに注意。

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
- **再構築手順**(PC買い替え・再インストール時): 認証トークンは再利用できないため、
  GitLab UI の Settings → CI/CD → Runners で新規プロジェクトランナー(タグ `self-windows`)を作成し、
  公式バイナリを配置して `gitlab-runner register --executor shell --shell powershell` で登録し直す。
  `config.toml` にはトークンが平文で入るので共有・コミットしないこと

### パイプライン定義 (`.gitlab-ci.yml`)

```
グローバル variables:
  ├─ GIT_FETCH_EXTRA_FLAGS: --force
  │    ※ タグを打ち直したとき (同名タグの移動) にランナー作業ディレクトリのfetchが
  │      "would clobber existing tag" で失敗しないようにする
  └─ GIT_CLEAN_FLAGS: -ffdx -e src-tauri/target/ -e node_modules/
       ※ 必須。デフォルトのgit cleanはtarget/を消そうとしてWindowsのパス長制限で
         ジョブごと失敗する + インクリメンタルビルドが無効化される。
         releaseジョブも同じ作業ディレクトリを使うため全ジョブに適用

build-windows (stage: build, tags: self-windows, timeout: 1h)
  ├─ before_script: ツールチェーン確認 + タグとtauri.conf.jsonのversion一致チェック
  ├─ script: pnpm install --frozen-lockfile → pnpm tauri build --bundles nsis
  │          → build.env に BUILD_JOB_ID / INSTALLER_NAME を書き出し (dotenv)
  └─ artifacts: nsis/*.exe (expire_in: never)

release (stage: release, tags: self-windows)
  └─ scripts/create-release.ps1 が Releases API を CI_JOB_TOKEN で直接叩いて
     GitLab Release を作成し、build-windowsジョブのartifactへの直リンクを
     Assets に添付 ($CI_PROJECT_URL/-/jobs/$BUILD_JOB_ID/artifacts/raw/...)。
     共有ランナー(無料枠のcompute minutes)を一切使わない。
     409 (既存) は成功扱い。失敗時は %USERPROFILE%\gitlab-runner\release-error.log に詳細を残す
```

注意点:

- **create-release.ps1 は UTF-8 BOM 付きで保存すること**。CIのインラインスクリプトや
  BOMなし.ps1はPowerShell 5.1がANSI(CP932)解釈し、日本語文字列直後の閉じクォートが
  多バイト文字に飲み込まれてパースエラーになる(ジョブが数秒で script_failure)
- タグを打ち直す場合は `git push origin :refs/tags/vX.Y.Z && git push origin vX.Y.Z`
  (削除→再push)。パイプラインは再pushで新規作成される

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
- **タスクバー等で古いアイコンが表示され続ける場合**(exe本体は新アイコンなのに直らないとき)は
  Windowsのアイコンキャッシュを削除する:

  ```powershell
  Stop-Process -Name explorer -Force
  Remove-Item "$env:LocalAppData\IconCache.db" -Force -ErrorAction SilentlyContinue
  Remove-Item "$env:LocalAppData\Microsoft\Windows\Explorer\iconcache_*.db" -Force -ErrorAction SilentlyContinue
  Start-Process explorer
  ```

  ピン留めしている場合はピンの `.lnk` も独自キャッシュを持つため、ピン外し→再ピンも必要
- アイコンのソース画像は**実際に透過している**ことを確認すること。生成AIの出力は市松模様が
  ピクセルとして焼き込まれた偽透過(アルファチャンネルなし)の場合がある。
  `PixelFormat` が `Format32bppArgb` で四隅の alpha=0 なら本物

## 5. 配布時の注意(コード署名なし)

インストーラは**未署名**のため、配布先で実行すると Microsoft Defender SmartScreen の
「WindowsによってPCが保護されました」警告が出る。「**詳細情報**」→「**実行**」で
インストール可能(個人配布の標準的な運用)。

将来警告を消したい場合の選択肢: OV/EVコード署名証明書(年1〜7万円)、
Azure Trusted Signing(月約$10)、Microsoft Store配布。署名する場合、セルフホストランナーなら
証明書をPC内に置いたまま `tauri.conf.json` の `bundle.windows.signCommand` でCIに組み込める。
