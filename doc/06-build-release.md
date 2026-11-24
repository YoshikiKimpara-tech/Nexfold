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
- 成果物: `src-tauri/target/release/bundle/nsis/Nexfold_{version}_x64-setup.exe`

### 開発時のデバッグ手法(ヘッドレスE2E)

WebView2のリモートデバッグを使いCDP経由でUI操作・検証ができる:

```bash
WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS="--remote-debugging-port=9222" pnpm tauri dev
node scripts/cdp.mjs "<JS式>"   # Runtime.evaluate をWebSocketで叩くスクリプト
```

DEVビルドのみ `App.tsx` が `window.__stores`(各Zustandストア)/ `window.__actions` /
`window.__ui` を公開しており、ストア状態の検査やアクション実行を自動化できる。

**罠**: インストール版Nexfoldが起動中だと、WebView2が同一ユーザーデータフォルダの
ブラウザプロセスを共有するため `--remote-debugging-port` が無視される(ポート9222が開かない)。
`WEBVIEW2_USER_DATA_FOLDER` で dev 専用の別フォルダを指定すれば回避できる:

```bash
WEBVIEW2_USER_DATA_FOLDER="$LOCALAPPDATA\NexfoldDevProfile" \
WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS="--remote-debugging-port=9222" pnpm tauri dev
```

## 2. バージョニング

バージョンは **3箇所** を同時に上げる:

1. `src-tauri/tauri.conf.json` の `version` — **CIがタグとの一致をチェックし、不一致なら失敗する**
2. `package.json` の `version` — チェックなし(手動で揃える)
3. `src-tauri/Cargo.toml` の `version` — チェックなし(手動で揃える。`Cargo.lock` も追随させる)

タグは `v{version}` 形式(例: `v1.0.1`)。CIが検出するのは 1 のみなので、2・3 の上げ忘れに注意。

## 3. CI/CD (GitHub Actions)

- リポジトリは GitHub の公開リポジトリ (v1.5.8 までは GitLab + 開発PC上のセルフホストランナーで
  リリースしていたが、SignPath Foundation の無償署名を使うために移行した)
- ワークフローは `.github/workflows/release.yml` のみ。**タグ `v*` の push 時だけ** 起動し、
  ブランチ push では何も走らない
- ビルドは GitHub ホストの `windows-latest` ランナー (公開リポジトリなので無料枠は無制限)。
  コールドで 15〜20 分、`Swatinem/rust-cache` が効けば数分

### ジョブ構成

```
build (windows-latest)
  ├─ タグと tauri.conf.json の version 一致チェック (不一致なら失敗)
  ├─ pnpm/action-setup + setup-node 22 (pnpm キャッシュ) + rust-toolchain (rust-toolchain.toml を使用) + rust-cache
  ├─ pnpm install --frozen-lockfile → pnpm tauri build --bundles nsis
  └─ artifact "installer-unsigned" (nsis/*.exe)。artifact-id を出力

sign (ubuntu-latest、vars.SIGNPATH_ORGANIZATION_ID が設定されているときだけ)
  ├─ signpath/github-action-submit-signing-request で build の artifact を SignPath に送り、
  │  SignPath 側での手動承認→署名完了まで待つ (wait-for-completion)
  └─ artifact "installer-signed"

release (ubuntu-latest、build 成功 かつ sign が成功またはスキップのとき)
  └─ 署名済みがあればそれ、無ければ未署名のインストーラーを softprops/action-gh-release で
     GitHub Release (タグ名) に添付。未署名のときは本文に SmartScreen の案内を入れる
```

### SignPath Foundation (コード署名)

- 無償署名の条件: OSI ライセンス (MIT)、公開リポジトリ、**GitHub ホストランナーの workflow artifact** を署名対象にすること、
  README に署名ポリシーとプライバシーの記載 (`Free code signing provided by SignPath.io, certificate by SignPath Foundation`)、
  リリースごとの手動承認
- 承認後に GitHub の Settings → Secrets and variables → Actions へ設定する:
  - Variables: `SIGNPATH_ORGANIZATION_ID` / `SIGNPATH_PROJECT_SLUG` / `SIGNPATH_SIGNING_POLICY_SLUG`
  - Secrets: `SIGNPATH_API_TOKEN`
  設定されるまで sign ジョブはスキップされ、未署名のまま Release に載る
- 署名するのはインストーラー (NSIS) だけ。展開後の exe には Mark of the Web が付かないので SmartScreen は出ない。
  発行元には「SignPath Foundation」と表示される
- 署名待ち (手動承認) の間、sign ジョブは待機し続ける。SignPath の画面で承認すると続きが動く

### リリース手順(まとめ)

1. `tauri.conf.json` / `package.json` / `Cargo.toml` (+ `Cargo.lock`) と `doc/05-features.md` 冒頭の version を上げてコミット
2. `git tag vX.Y.Z && git push origin main vX.Y.Z`
3. Actions の Release ワークフローが完了 (署名設定済みなら SignPath で承認) すると、Releases ページにインストーラーが載る
4. タグを打ち直す場合は `git push origin :refs/tags/vX.Y.Z && git push origin vX.Y.Z` (削除→再push)。
   既存の Release が同名で残っていると action-gh-release はそこへ上書き添付する

## 4. アプリアイコン

- アイコンはドット絵 (フォルダから顔を出すおばけ)。原稿は `scripts/icon/gen-icon.mjs` の中の文字グリッド
  (24×24 を 32 の枠に余白つきで配置。ico の 16px 用に 16×16 を別描き)。24×24 の上下の空きは 1 行ずつ
  (空きが多いとタスクバーで他のアプリより小さく見える)
- 再生成の手順: `node scripts/icon/gen-icon.mjs` → `pnpm tauri icon app-icon.png` (icns / Square*Logo /
  android / ios を作る) → もう一度 `node scripts/icon/gen-icon.mjs` (32/64/128/256/512 の PNG と `icon.ico` を
  最近傍拡大のにじまない版で上書きする。`tauri icon` の出力は縮小でぼやけるため)
- `app-icon.png` (1024×1024) はスクリプトが出力する `tauri icon` 用の入力。手で描き直すものではない
- `icon.ico` の**先頭エントリは 48px** にしてある。tauri-codegen は ico の先頭エントリをそのまま窓アイコン (WM_SETICON) に
  使い、タスクバー・Alt+Tab はそれを拡縮して描くため (16 を先頭にするとタスクバーで引き伸ばされてつぶれる)。
  ico を作り直したら `touch src-tauri/build.rs` でコード生成をやり直させる
- ただし tao が WM_SETICON するのは ICON_SMALL だけで、タスクバーが見る ICON_BIG とクラスアイコンは空のまま
  (Windows が exe の ico から勝手に選んだ 32px 版などを伸縮して出す)。`commands/window_icon.rs` が起動時と DPI 変更時に
  exe のリソース (id 32512) から窓の DPI に合う大きさ (150% なら大 48 / 小 24) を `LoadImageW` で取り出し、
  ICON_BIG / ICON_SMALL / GCLP_HICON / GCLP_HICONSM にすべて渡す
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

## 5. 配布時の注意(コード署名)

署名は §3 の SignPath Foundation で行う。署名設定前 (または sign ジョブをスキップした) リリースは
**未署名**で、配布先で実行すると Microsoft Defender SmartScreen の「WindowsによってPCが保護されました」
警告が出る。「**詳細情報**」→「**実行**」でインストール可能。

署名済みでも SmartScreen の「評判」が溜まるまでは警告が出ることがある (ダウンロード数と時間で解消)。
SignPath 以外の選択肢: OV/EV コード署名証明書 (年1〜8万円、USB トークン必須)、Azure Trusted Signing (月約$10)。
自前の証明書を使う場合は `tauri.conf.json` の `bundle.windows.signCommand` でビルド中に exe とインストーラーの両方へ署名できる。
