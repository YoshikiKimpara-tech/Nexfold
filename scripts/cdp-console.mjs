// CDP経由でキー入力を送りつつ、その間のコンソール出力/例外を拾う
// usage: node cdp-console.mjs <key> [ctrl] [shift] [alt]
const [key, ...mods] = process.argv.slice(2);
const ctrl = mods.includes("ctrl");
const shift = mods.includes("shift");
const alt = mods.includes("alt");
const modifiers = (alt ? 1 : 0) | (ctrl ? 2 : 0) | (shift ? 8 : 0);
const VK = { " ": 32, Escape: 27, Enter: 13, ArrowDown: 40, ArrowUp: 38, Delete: 46, F2: 113 };
const code = key === " " ? "Space" : key.length === 1 ? `Key${key.toUpperCase()}` : key;
const vk = VK[key] ?? key.toUpperCase().charCodeAt(0);
const targets = await (await fetch("http://127.0.0.1:9222/json")).json();
const page = targets.find((t) => t.type === "page");
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
let id = 0;
const logs = [];
ws.addEventListener("message", (ev) => {
  const m = JSON.parse(ev.data);
  if (m.method === "Runtime.exceptionThrown") {
    const d = m.params.exceptionDetails;
    logs.push("EXCEPTION: " + (d.exception?.description || d.text).slice(0, 600));
  } else if (m.method === "Runtime.consoleAPICalled") {
    logs.push(`console.${m.params.type}: ` + m.params.args.map((a) => a.value ?? a.description ?? "").join(" ").slice(0, 300));
  }
});
const send = (method, params) =>
  new Promise((res) => {
    const i = ++id;
    const h = (ev) => { const m = JSON.parse(ev.data); if (m.id === i) { ws.removeEventListener("message", h); res(m); } };
    ws.addEventListener("message", h);
    ws.send(JSON.stringify({ id: i, method, params }));
  });
await send("Runtime.enable", {});
const base = { key, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk, modifiers };
const text = !ctrl && !alt && key.length === 1 ? key : undefined;
await send("Input.dispatchKeyEvent", { type: text ? "keyDown" : "rawKeyDown", ...base, ...(text ? { text, unmodifiedText: text } : {}) });
await send("Input.dispatchKeyEvent", { type: "keyUp", ...base });
await new Promise((r) => setTimeout(r, 1000));
console.log(JSON.stringify({ sent: key, mods, logs }, null, 1));
ws.close();
