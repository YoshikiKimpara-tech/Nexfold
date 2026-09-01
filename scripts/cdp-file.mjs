// CDP経由でRuntime.evaluateを実行する (式はファイルから読む — シェルの引数エスケープ問題を回避)
// usage: node cdp-file.mjs <expr-file>
import { readFileSync } from "fs";
const expr = readFileSync(process.argv[2], "utf8");
const targets = await (await fetch("http://127.0.0.1:9222/json")).json();
const page = targets.find((t) => t.type === "page");
if (!page) {
  console.error("no page target");
  process.exit(1);
}
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((res, rej) => {
  ws.onopen = res;
  ws.onerror = rej;
});
const result = await new Promise((res) => {
  ws.onmessage = (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.id === 1) res(msg.result);
  };
  ws.send(
    JSON.stringify({
      id: 1,
      method: "Runtime.evaluate",
      params: { expression: expr, awaitPromise: true, returnByValue: true },
    }),
  );
});
console.log(JSON.stringify(result, null, 2));
ws.close();
