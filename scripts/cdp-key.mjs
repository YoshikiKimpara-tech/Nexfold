// CDP経由で実際のキー入力 (Input.dispatchKeyEvent) を送る
// usage: node cdp-key.mjs <key> [ctrl] [shift] [alt]
//   例: node cdp-key.mjs " "            (Space)
//       node cdp-key.mjs n ctrl shift    (Ctrl+Shift+N)
const [key, ...mods] = process.argv.slice(2);
const ctrl = mods.includes("ctrl");
const shift = mods.includes("shift");
const alt = mods.includes("alt");
const modifiers = (alt ? 1 : 0) | (ctrl ? 2 : 0) | (shift ? 8 : 0);
const VK = { " ": 32, Escape: 27, Enter: 13, ArrowDown: 40, ArrowUp: 38, Delete: 46, F2: 113 };
const code =
  key === " " ? "Space" : key.length === 1 ? `Key${key.toUpperCase()}` : key;
const vk = VK[key] ?? key.toUpperCase().charCodeAt(0);
const targets = await (await fetch("http://127.0.0.1:9222/json")).json();
const page = targets.find((t) => t.type === "page");
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
let id = 0;
const send = (method, params) =>
  new Promise((res) => {
    const i = ++id;
    const h = (ev) => { const m = JSON.parse(ev.data); if (m.id === i) { ws.removeEventListener("message", h); res(m); } };
    ws.addEventListener("message", h);
    ws.send(JSON.stringify({ id: i, method, params }));
  });
const base = { key: key === " " ? " " : key, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk, modifiers };
const text = !ctrl && !alt && key.length === 1 ? key : undefined;
await send("Input.dispatchKeyEvent", { type: text ? "keyDown" : "rawKeyDown", ...base, ...(text ? { text, unmodifiedText: text } : {}) });
await send("Input.dispatchKeyEvent", { type: "keyUp", ...base });
console.log("sent", key, mods.join("+"));
ws.close();
