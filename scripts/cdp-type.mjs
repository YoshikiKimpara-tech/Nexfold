// CDP経由でフォーカス中の要素に実際の文字入力 (Input.insertText) を送る
// usage: node cdp-type.mjs "<text>"
const text = process.argv[2] ?? "";
const targets = await (await fetch("http://127.0.0.1:9222/json")).json();
const page = targets.find((t) => t.type === "page");
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
const result = await new Promise((res) => {
  ws.onmessage = (ev) => { const m = JSON.parse(ev.data); if (m.id === 1) res(m); };
  ws.send(JSON.stringify({ id: 1, method: "Input.insertText", params: { text } }));
});
console.log("typed", JSON.stringify(text), result.error ? result.error.message : "ok");
ws.close();
