---
name: custom-explorer-temp-paths
description: CustomExplorer の「一時パス」(作業単位でフォルダ・ファイルのパスや URL をグループにまとめて置く機能) を照会・グループ作成・登録・削除する。ユーザーが「一時パス」「グループ○○を作って」「○○をグループに入れて/登録して」「グループ○○のパスを教えて/開いて」と言ったら使う。temp-paths.json は直接編集せず、同梱スクリプトで操作する。
---

# CustomExplorer の一時パス操作

データは `{{TEMP_PATHS_JSON}}` に保存されている。**このファイルを直接読み書きしない**。
必ず次のスクリプトを shell で実行する。出力は常に1行の JSON で、`ok` が true なら成功。

```
powershell -NoProfile -ExecutionPolicy Bypass -File "{{SCRIPT}}" <command> [options]
```

## コマンド

- `list` — 全グループと中身 (id, name, entries[].value)
- `add-group -Name "<グループ名>"` — グループを作る (同名があればそれを返す)
- `rename-group (-Id <id> | -Find "<名前>") -Name "<新しい名前>"`
- `remove-group (-Id <id> | -Find "<名前>")` — グループを中身ごと削除
- `add -Group "<グループ名 または id>" -Value "<フルパス または http(s) URL>"` — 項目を登録 (グループがなければ作る)
- `remove (-Id <項目id または先頭8文字> | -Find "<パス/URLの一部>")` — 項目を削除

## 手順

1. 削除や名前変更の前に `list` で id を確認する
2. `-Value` にはフォルダ/ファイルの**フルパス**か URL を入れる。相対パスや名前だけ (例: "report") は登録しない。
   ユーザーが名前しか言っていないときは、フルパスか URL を聞き返す
3. 「グループXのパスを開いて」と言われたら `list` で value を調べ、フォルダ/ファイルは shell で `explorer`、URL は `start` で開く
4. `ok` が false なら `error` を読んで直して再実行する。成功したら何をしたかを短く報告する
