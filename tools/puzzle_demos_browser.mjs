// Driven by tools/test_puzzle_demos_browser.py: the teacher's puzzle
// samples page in Chrome; each card's "✓ Fill in an answer" pressed and
// the puzzle's verdict read back.
import { createRequire } from "node:module";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const require = createRequire(import.meta.url);
const WebSocket = require("ws");
const cfg = JSON.parse(fs.readFileSync(process.argv[2], "utf8"));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const port = 9300 + Math.floor(Math.random() * 300);
const prof = fs.mkdtempSync(path.join(os.tmpdir(), "demos-"));
const chrome = spawn(process.argv[3], ["--headless=new", "--remote-debugging-port=" + port,
  "--user-data-dir=" + prof, "--no-first-run"], { stdio: "ignore" });
const out = { solved: {} };
try {
  let url;
  for (let k = 0; k < 75 && !url; k++) {
    await sleep(200);
    try { url = (await (await fetch(`http://127.0.0.1:${port}/json/version`)).json()).webSocketDebuggerUrl; } catch (e) { /* not up */ }
  }
  const ws = new WebSocket(url);
  await new Promise((r) => ws.on("open", r));
  let id = 0; const waiting = {};
  ws.on("message", (m) => { const d = JSON.parse(m); if (d.id && waiting[d.id]) { waiting[d.id](d); delete waiting[d.id]; } });
  const send = (method, params = {}, sessionId) => new Promise((r) => {
    const i = ++id; waiting[i] = (d) => r(d.result || {}); ws.send(JSON.stringify({ id: i, method, params, sessionId }));
  });
  const { targetId } = await send("Target.createTarget", { url: "about:blank" });
  const { sessionId: S } = await send("Target.attachToTarget", { targetId, flatten: true });
  await send("Network.enable", {}, S);
  await send("Network.setCookie", { name: "session", value: cfg.teacher, url: cfg.base }, S);
  await send("Emulation.setDeviceMetricsOverride", { width: 1300, height: 900, deviceScaleFactor: 1, mobile: false }, S);
  await send("Page.enable", {}, S);
  const ev = async (e) => (await send("Runtime.evaluate", { expression: e, returnByValue: true, awaitPromise: true }, S)).result?.value;
  const until = async (expr, ms) => { for (let k = 0; k < ms / 100; k++) { if (await ev(expr)) return true; await sleep(100); } return false; };
  const shot = async (name) => {
    if (!process.env.PUZZLE_SHOT) return;
    const r = await send("Page.captureScreenshot", { format: "png" }, S);
    fs.writeFileSync(path.join(process.env.PUZZLE_SHOT, name + ".png"), Buffer.from(r.data, "base64"));
  };
  await send("Page.navigate", { url: cfg.base + "/teacher/puzzles" }, S);
  await sleep(800);
  await until(`document.querySelectorAll('.pd-card .puzzle').length === ${cfg.ids.length}`, 20000);
  out.drawn = await ev("document.querySelectorAll('.pd-card .puzzle').length");
  await shot("demo-top");
  for (const pid of cfg.ids) {
    const C = `document.getElementById('p-${pid}')`;
    await ev(`${C}.scrollIntoView(); ${C}.querySelector('.puzzle-say').className = 'puzzle-say'; ${C}.querySelector('.pd-fill').click(); true`);
    await until(`/is-(solved|not)/.test(${C}.querySelector('.puzzle-say').className) && !${C}.querySelector('.puzzle-answer:not([disabled])') && !${C}.querySelector('.pd-fill').disabled`, 120000);
    await sleep(300);
    out.solved[pid] = await ev(`({solved: /is-solved/.test(${C}.querySelector('.puzzle-say').className), say: ${C}.querySelector('.puzzle-say').textContent})`);
    await shot("demo-" + pid);
  }
  await ev("document.getElementById('pd-reset').click(); true");
  await sleep(1500);
  await until(`document.querySelectorAll('.pd-card .puzzle').length === ${cfg.ids.length}`, 20000);
  out.afterReset = await ev("document.querySelectorAll('.pd-card .puzzle[data-solved]').length");
} catch (e) {
  out.error = String(e && e.stack || e);
} finally {
  chrome.kill();
  console.log(JSON.stringify(out));
  process.exit(0);
}
