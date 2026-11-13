---
name: custom-explorer-temp-paths
description: CustomExplorer の「作業セット」(作業単位でフォルダ・ファイルのパスや URL をグループにまとめて置く機能) を照会・グループ作成・登録・削除する。ユーザーが「作業セット」(旧称「一時パス」)「グループ○○を作って」「○○をグループに入れて/登録して」「グループ○○のパスを教えて/開いて」と言ったら使う。temp-paths.json は直接編集せず、同梱スクリプトで操作する。
---

# CustomExplorer の作業セット操作

データは `{{TEMP_PATHS_JSON}}` に保存されている。**このファイルを直接読み書きしない**。
必ず次のスクリプトを shell で実行する。出力は常に1行の JSON で、`ok` が true なら成功。

```
powershell -NoProfile -ExecutionPolicy Bypass -File "{{SCRIPT}}" <command> [options]
```

## コマンド

- `list` — 全グループと中身 (id, name, entries[].value / label / note)
- `add-group -Name "<グループ名>"` — グループを作る (同名があればそれを返す)
- `rename-group (-Id <id> | -Find "<名前>") -Name "<新しい名前>"`
- `remove-group (-Id <id> | -Find "<名前>")` — グループを中身ごと削除
- `add -Group "<グループ名 または id>" -Value "<フルパス または http(s) URL>" [-Label "<別名>"] [-Note "<メモ>"]`
  — 項目を登録 (グループがなければ作る)。同じ value が既にあれば、別名・メモだけ補う
- `set (-Id <項目id または先頭8文字> | -Find "<パス/URL/別名の一部>") [-Label "<別名>" | -ClearLabel] [-Note "<メモ>" | -ClearNote] [-Value "<新しいパス/URL>"]`
  — 項目の別名・メモ・パスを変える
- `remove (-Id <項目id または先頭8文字> | -Find "<パス/URL/別名の一部>")` — 項目を削除

項目には **別名 (label)** と **メモ (note)** を付けられる。別名はお気に入りの表示名と同じ役割で、一覧ではパスの代わりに表示される。
メモは行の付箋ボタンで小さなポップアップに出る自由テキスト (ID やアカウント名の控えなど。複数行可)。
ユーザーが「○○という名前で」「△△と呼んで」と言ったら `-Label`、「メモに〜と書いて」「〜を控えておいて」と言ったら `-Note` を使う。

## 手順

1. 削除や名前変更の前に `list` で id を確認する
2. `-Value` にはフォルダ/ファイルの**フルパス**か URL を入れる。相対パスや名前だけ (例: "report") は登録しない。
   ユーザーが名前しか言っていないときは、フルパスか URL を聞き返す
3. 「グループXのパスを開いて」と言われたら `list` で value を調べ、フォルダ/ファイルは shell で `explorer`、URL は `start` で開く
4. 「○○のメモを教えて」と言われたら `list` の note を答える (別名でも探せる)
5. `ok` が false なら `error` を読んで直して再実行する。成功したら何をしたかを短く報告する
