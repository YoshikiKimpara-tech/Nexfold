// CDP経由でスクリーンショットを保存する簡易スクリプト
// usage: node cdp-screenshot.mjs <output.png>
const out = process.argv[2] ?? "screenshot.png";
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
  ws.send(JSON.stringify({ id: 1, method: "Page.captureScreenshot", params: { format: "png" } }));
});
const { writeFileSync } = await import("fs");
writeFileSync(out, Buffer.from(result.data, "base64"));
console.log("saved:", out);
ws.close();
