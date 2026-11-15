---
name: custom-explorer-tasks
description: CustomExplorer のタスク (TODO・やること・期限付きの予定) を照会・登録・完了・取り消し・削除・変更する。ユーザーが「タスク」「やること」「TODO」「今日/今週の予定」「〜を登録して/消して/完了にして/期限を変えて」と言ったら使う。tasks.json は直接編集せず、同梱スクリプトで操作する。
---

# CustomExplorer のタスク操作

タスクは `{{TASKS_JSON}}` に保存されている。**このファイルを直接読み書きしない** (形式を壊しやすい)。
必ず次のスクリプトを shell で実行する。出力は常に1行の JSON で、`ok` が true なら成功。

```
powershell -NoProfile -ExecutionPolicy Bypass -File "{{SCRIPT}}" <command> [options]
```

## コマンド

- `list` — 未完了タスクの一覧。`-All` を付けると完了済みも出る。出力の `today` が今日の日付
- `add -Title "<1行のタイトル>" [-Label "<別名>"] [-Note "<メモ>"] [-Due YYYY-MM-DD]` — 登録。メモ内の改行は `\n` と書く。
  タイトルが URL だけのときなど一覧に出す名前を付けたいときは `-Label` (別名) を付ける
- `done` / `undone` / `remove` — 完了 / 完了取り消し / 削除。対象は `-Id <id または先頭8文字>` か `-Find "<タイトルの一部>"`
- `update (-Id ... | -Find ...) [-Title "<新タイトル>"] [-Label "<新しい別名>"] [-Note "<新メモ>"] [-Due YYYY-MM-DD] [-ClearDue] [-ClearNote] [-ClearLabel]` — 変更
- `-Find` はタイトルだけでなく別名にも一致する

## 手順

1. 完了・削除・変更など対象を特定する操作は、先に `list` で id を確認してから実行する (同じようなタイトルがあっても間違えないため)
2. 「明日」「来週金曜」などの期限は、`list` の出力にある `today` を基準に YYYY-MM-DD へ直す。期限が言われなければ `-Due` は付けない
3. `-Title` はユーザーの言葉を短い1行にまとめ、詳細・補足・箇条書きは `-Note` に入れる
4. 「終わった」「完了」は `done` (要素は消さない)。「消して」「削除」と言われたときだけ `remove`
5. `ok` が false なら `error` を読んで直して再実行する。成功したら、何をしたか (title と due) を短く報告する
