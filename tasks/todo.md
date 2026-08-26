# セルフホストランナー移行

- [ ] gitlab-runner バイナリを C:\Users\Rocks\gitlab-runner\ にダウンロード
- [ ] start-runner.cmd 作成
- [ ] GitLab UIでプロジェクトランナー作成（ユーザー操作: tag=self-windows, glrt-トークン共有）
- [ ] gitlab-runner register + config.toml (concurrent=1)
- [ ] .gitlab-ci.yml 書き換え（tags差替/cache削除/before_script簡素化/バージョンチェック/frozen-lockfile/timeout 1h/リリース文言・リンク修正）
- [ ] rust-toolchain.toml 作成 (1.98.0)
- [ ] バージョン 0.1.2 に統一（tauri.conf.json / package.json / Cargo.toml / Cargo.lock）
- [ ] 検証: verify → タグ v0.1.2 push → パイプライン監視 → リリース確認
