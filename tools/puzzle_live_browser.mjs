// Driven by tools/test_puzzle_live_browser.py: each case solved (or not) on a live page, as a student.
import { createRequire } from "node:module";
import { spawn } from "node:child_process";
import fs from "node:fs"; import os from "node:os"; import path from "node:path";
const require = createRequire(import.meta.url);
const WebSocket = require("ws");
const cfg = JSON.parse(fs.readFileSync(process.argv[2], "utf8"));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const port = 9500 + Math.floor(Math.random() * 90);
const prof = fs.mkdtempSync(path.join(os.tmpdir(), "solve-"));
const chrome = spawn(process.argv[3], ["--headless=new", "--remote-debugging-port=" + port, "--user-data-dir=" + prof, "--no-first-run"], { stdio: "ignore" });
const out = { cases: [] };
try {
  let url; for (let k = 0; k < 75 && !url; k++) { await sleep(200); try { url = (await (await fetch(`http://127.0.0.1:${port}/json/version`)).json()).webSocketDebuggerUrl; } catch (e) {} }
  const ws = new WebSocket(url); await new Promise((r) => ws.on("open", r));
  let id = 0; const w = {}; ws.on("message", (m) => { const d = JSON.parse(m); if (d.id && w[d.id]) { w[d.id](d); delete w[d.id]; } });
  const send = (method, params = {}, s) => new Promise((r) => { const i = ++id; w[i] = (d) => r(d.result || {}); ws.send(JSON.stringify({ id: i, method, params, sessionId: s })); });
  const { targetId } = await send("Target.createTarget", { url: "about:blank" });
  const { sessionId: S } = await send("Target.attachToTarget", { targetId, flatten: true });
  await send("Network.enable", {}, S); await send("Network.setCookie", { name: "session", value: cfg.student, url: cfg.base }, S);
  await send("Emulation.setDeviceMetricsOverride", { width: 1400, height: 1000, deviceScaleFactor: 1, mobile: false }, S);
  await send("Page.enable", {}, S); await send("Page.navigate", { url: cfg.base + cfg.page }, S);
  const ev = async (e) => (await send("Runtime.evaluate", { expression: e, returnByValue: true, awaitPromise: true }, S)).result?.value;
  const until = async (e, ms) => { for (let k = 0; k < (ms || 8000) / 100; k++) { if (await ev(e)) return true; await sleep(100); } return false; };
  await until("document.querySelectorAll('.puzzle').length + document.querySelectorAll('.puzzle-broken').length >= " + cfg.count, 20000);
  out.drawn = await ev("document.querySelectorAll('.puzzle').length");
  out.broken = await ev("[...document.querySelectorAll('.puzzle-broken')].map(e=>e.textContent)");
  out.where = await ev("location.href + ' | ' + document.title");
  out.notesText = await ev("[...document.querySelectorAll('.notes-body, #notes, .live-notes')].map(e => e.className + ': ' + e.textContent.slice(0, 200)).join(' || ')");
  out.codeBlocks = await ev("document.querySelectorAll('code.language-puzzle').length");
  out.hasPuzzleJs = await ev("!!window.IDEPuzzle + ' ' + !!window.IDESnippets");
  const PZ = (n) => `document.querySelectorAll('.puzzle')[${n}]`;
  for (const c of cfg.cases) {
    await ev(`(function(){ var w=${PZ(c.n)}; w.removeAttribute('data-solved'); var a=w.querySelector('.puzzle-code'); a.value=${JSON.stringify(c.code)}; a.dispatchEvent(new Event('input')); w.querySelector('.puzzle-run').click(); return true; })()`);
    await until(`/is-(solved|not)/.test(${PZ(c.n)}.querySelector('.puzzle-say').className)`, 60000);
    out.cases.push(await ev(`({solved: ${PZ(c.n)}.hasAttribute('data-solved'), say: ${PZ(c.n)}.querySelector('.puzzle-say').textContent + ' | ' + (${PZ(c.n)}.querySelector('.puzzle-screen').textContent||'')})`));
    if (cfg.shots) { const r = await send("Page.captureScreenshot", { format: "png" }, S); fs.writeFileSync(path.join(cfg.shots, "case" + out.cases.length + ".png"), Buffer.from(r.data, "base64")); }
  }
} catch (e) { out.error = String(e && e.stack || e); } finally { chrome.kill(); }
console.log(JSON.stringify(out));
process.exit(0);
