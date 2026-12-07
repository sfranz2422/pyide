// Driven by tools/test_puzzle_progress.py: puzzles posting their runs and solves, and every real lesson's keys.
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

const port = 9600 + Math.floor(Math.random() * 300);
const prof = fs.mkdtempSync(path.join(os.tmpdir(), "pzp-"));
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
  await send("Network.setCookie", { name: "session", value: cfg.student, url: cfg.base }, S);
  await send("Emulation.setDeviceMetricsOverride", { width: 1300, height: 900, deviceScaleFactor: 1, mobile: false }, S);
  await send("Page.enable", {}, S);
  await send("Page.navigate", { url: cfg.base + cfg.page }, S);
  const ev = async (e) => (await send("Runtime.evaluate", { expression: e, returnByValue: true, awaitPromise: true }, S)).result?.value;
  const shot = async (name) => {
    if (!process.env.SCENE_SHOT) return;
    const r = await send("Page.captureScreenshot", { format: "png" }, S);
    fs.writeFileSync(path.join(process.env.SCENE_SHOT, name + ".png"), Buffer.from(r.data, "base64"));
  };
  for (let k = 0; k < 150; k++) { await sleep(100); if (await ev("!!document.querySelector('.puzzle[data-puzzle-key]')")) break; }
  const PZ = "document.querySelector('.puzzle[data-puzzle-key]')";
  const place = async (pairs) => {
    await ev(`${PZ}.querySelector('.puzzle-reset').click(); true`);
    for (const [card, bin] of pairs) {
      await ev(`[...${PZ}.querySelectorAll('.pz-tray .pz-chip')].find(x=>x.textContent.trim()===${JSON.stringify(card)}).click(); true`);
      await sleep(150);
      await ev(`${PZ}.querySelector('.pz-sort-bin[data-bin=${JSON.stringify(bin)}]').click(); true`);
      await sleep(150);
    }
    await ev(`${PZ}.querySelector('.puzzle-run').click(); true`);
    await sleep(700);
    return await ev(`/is-solved/.test(${PZ}.querySelector('.puzzle-say').className)`);
  };
  out.broken = await ev("[...document.querySelectorAll('.puzzle-broken')].map(x=>x.textContent)");
  out.firstKind = await ev(`${PZ}.className`);
  const HB = `${PZ}.querySelector('.puzzle-hint-btn')`, HT = `(${PZ}.querySelector('.puzzle-hint').hidden ? '' : ${PZ}.querySelector('.puzzle-hint').textContent)`;
  out.hint = {};
  out.wrong = await place([["keyboard", "Output"], ["mouse", "Input"], ["monitor", "Input"]]);
  out.hint.after1 = await ev(`${HB}.hidden`);
  out.wrong2 = await place([["keyboard", "Input"], ["mouse", "Output"], ["monitor", "Input"]]);
  out.hint.after2 = await ev(`${HB}.hidden`);
  await ev(`${HB}.click(); true`); await sleep(150);
  out.hint.first = await ev(HT);
  // Solved with a hint still to open: the button goes.
  out.right = await place([["keyboard", "Input"], ["mouse", "Input"], ["monitor", "Output"]]);
  out.hint.solvedBtn = await ev(`${HB}.hidden`);
  await sleep(600);
  await send("Page.reload", {}, S);
  for (let k = 0; k < 150; k++) { await sleep(100); if (await ev("!!document.querySelector('.puzzle[data-puzzle-key]')")) break; }
  out.hint.reloaded = await ev(HT);
  // A later visit, two more runs that don't solve it: the second hint.
  await place([["keyboard", "Output"], ["mouse", "Input"], ["monitor", "Input"]]);
  await place([["keyboard", "Output"], ["mouse", "Input"], ["monitor", "Input"]]);
  out.hint.another = await ev(`${HB}.textContent`);
  await ev(`${HB}.click(); true`); await sleep(150);
  out.hint.second = await ev(HT);
  out.hint.gone = await ev(`${HB}.hidden`);
  await sleep(600);
  await sleep(800);
  // Every slide's puzzles, as the page draws them.
  const seen = [];
  for (let k = 0; k < 10; k++) {
    for (const key of await ev("[...document.querySelectorAll('.puzzle[data-puzzle-key]')].map(x=>x.dataset.puzzleKey)")) if (!seen.includes(key)) seen.push(key);
    const more = await ev("(() => { const b = [...document.querySelectorAll('.slide-nav .slide-btn')].find(b=>b.textContent.trim()==='▶'); if (!b || b.disabled) return false; b.click(); return true; })()");
    if (!more) break;
    await sleep(500);
  }
  out.pageKeys = seen;
  // The real lessons, drawn by the page's own notes.js and puzzle.js.
  out.realKeys = [];
  for (const lesson of cfg.real) {
    out.realKeys.push(await ev(`(async () => { const d = document.createElement('div'); d.style.display = 'none'; document.body.appendChild(d);
      await window.PyIDENotes.render(d, ${JSON.stringify(lesson.notes)});
      const keys = [...d.querySelectorAll('[data-puzzle-key]')].map(x => x.dataset.puzzleKey); d.remove();
      return keys.filter((k, i) => keys.indexOf(k) === i); })()`));
  }
  // PZ_SHOT=/dir: a picture of the teacher's page too, to look at.
  if (process.env.PZ_SHOT) {
    await send("Network.setCookie", { name: "session", value: cfg.teacher, url: cfg.base }, S);
    await send("Page.navigate", { url: cfg.base + cfg.progress }, S);
    await sleep(1500);
    const r = await send("Page.captureScreenshot", { format: "png" }, S);
    fs.writeFileSync(path.join(process.env.PZ_SHOT, "puzzle-progress.png"), Buffer.from(r.data, "base64"));
  }
} catch (e) {
  out.error = String(e && e.stack || e);
} finally {
  chrome.kill();
  try { fs.rmSync(prof, { recursive: true, force: true }); } catch (e) { /* in use */ }
}
console.log(JSON.stringify(out));
process.exit(0);
