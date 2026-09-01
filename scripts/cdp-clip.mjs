// CDP経由で指定範囲のスクリーンショットを保存する
// usage: node cdp-clip.mjs <out.png> <x> <y> <w> <h>
const [out, x, y, w, h] = process.argv.slice(2);
const targets = await (await fetch("http://127.0.0.1:9222/json")).json();
const page = targets.find((t) => t.type === "page");
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
const result = await new Promise((res) => {
  ws.onmessage = (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.id === 1) res(msg.result);
  };
  ws.send(JSON.stringify({
    id: 1,
    method: "Page.captureScreenshot",
    params: { format: "png", clip: { x: Number(x), y: Number(y), width: Number(w), height: Number(h), scale: 2 } },
  }));
});
const { writeFileSync } = await import("fs");
writeFileSync(out, Buffer.from(result.data, "base64"));
console.log("saved:", out);
ws.close();
