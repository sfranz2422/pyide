// Driven by tools/test_answer_key.py: in Chrome, a ```solution never shows on
// the teacher's own slide (notes.js), and the key page's ▶ Show the output
// runs a prediction in the teacher's browser.
import { createRequire } from "node:module";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const require = createRequire(import.meta.url);
const WebSocket = require("ws");
const cfg = JSON.parse(fs.readFileSync(process.argv[2], "utf8"));
const chromePath = process.argv[3];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const port = 9700 + Math.floor(Math.random() * 400);
const prof = fs.mkdtempSync(path.join(os.tmpdir(), "key-browser-"));
const chrome = spawn(chromePath, ["--headless=new", "--remote-debugging-port=" + port,
  "--user-data-dir=" + prof, "--no-first-run"], { stdio: "ignore" });
const out = {};
try {
  let url;
  for (let k = 0; k < 75 && !url; k++) {
    await sleep(200);
    try { url = (await (await fetch(`http://127.0.0.1:${port}/json/version`)).json()).webSocketDebuggerUrl; } catch (e) { /* not up yet */ }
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
  const go = async (u, ready) => {
    await send("Page.navigate", { url: cfg.base + u }, S);
    for (let k = 0; k < 150; k++) { await sleep(100); if (await ev(`!!document.querySelector(${JSON.stringify(ready)})`)) break; }
    await sleep(1500);
  };

  // The teacher's own editor: the slide with the puzzle and its solution.
  await go(cfg.edit, "button.tab");
  // The editor opens main.py; the notes are drawn when their tab is.
  await ev("[...document.querySelectorAll('button.tab')].find(b => b.textContent.indexOf('notes.md') >= 0).click(); true");
  for (let k = 0; k < 100 && !(await ev("!!document.querySelector('#notes-body .puzzle')")); k++) await sleep(150);
  out.slideText = await ev("document.querySelector('#notes-body').innerText");
  out.solutionPre = await ev("document.querySelectorAll('#notes-body code.language-solution').length");
  out.puzzleShown = await ev("!!document.querySelector('#notes-body .puzzle')");

  // The key page: the solution is there, and a prediction's output runs.
  await go(cfg.key, ".key-run");
  out.keyHasSolution = await ev("document.body.innerText.indexOf('SECRETSLIDE') >= 0");
  await ev("document.querySelector('.key-run').click(); true");
  for (let k = 0; k < 600 && !(await ev("!document.querySelector('.key-run')")); k++) await sleep(200);
  out.output = await ev("(document.querySelector('.key-out pre')||{}).textContent");
} catch (e) {
  out.error = String(e && e.stack || e);
} finally {
  chrome.kill();
  try { fs.rmSync(prof, { recursive: true, force: true }); } catch (e) { /* left for the OS */ }
}
console.log(JSON.stringify(out));
process.exit(0);
