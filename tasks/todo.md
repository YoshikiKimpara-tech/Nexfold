# セルフホストランナー移行

- [x] gitlab-runner バイナリを C:\Users\Rocks\gitlab-runner\ にダウンロード (v19.3.1)
- [x] start-runner.cmd 作成
- [x] GitLab UIでプロジェクトランナー作成（tag=self-windows, runner id=55539094）
- [x] gitlab-runner register + config.toml (concurrent=1)
- [x] .gitlab-ci.yml 書き換え（tags差替/cache削除/before_script簡素化/バージョンチェック/frozen-lockfile/timeout 1h/リリース文言・リンク修正）
- [x] rust-toolchain.toml 作成 (1.98.0)
- [x] バージョン 0.1.2 に統一（tauri.conf.json / package.json / Cargo.toml / Cargo.lock）
- [x] 検証: verify → タグ v0.1.2 push → パイプライン監視 → リリース確認

## Review (2026-08-26)

v0.1.2 パイプラインで検証完了（pipeline 2790823547）:

- **build-windows: 16分16秒**（コールド。共有ランナーの54分16秒から約70%短縮）
  - 環境準備2秒（旧:VM起動4分42秒）、ツール導入ゼロ（旧:2分49秒）、キャッシュ往復ゼロ（旧:12分22秒※失敗していた）
  - pnpm install 12秒（ローカルストアから再利用）
  - タグ/tauri.conf.json バージョン一致チェック動作確認
- **release: 14秒**、Assets に `CustomExplorer_0.1.2_x64-setup.exe` の直リンク付与（dotenv変数展開OK）
- main push での空failedパイプラインも今回は発生せず
- 次回以降は builds ディレクトリの target/ が温まっているため数分レベルの見込み

## リリース手順（今後）

1. tauri.conf.json / package.json / src-tauri/Cargo.toml の version を上げる（タグと不一致だとCIが落ちる）
2. `C:\Users\Rocks\gitlab-runner\start-runner.cmd` を起動
3. コミット → `git tag vX.Y.Z` → `git push origin main vX.Y.Z`
4. パイプライン完了後、ランナーのウィンドウを Ctrl+C で閉じてよい
