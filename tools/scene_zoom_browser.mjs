// Driven by tools/test_scene_zoom_browser.py: a zoom: board scene, measured as it plays.
import { createRequire } from "node:module";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const require = createRequire(import.meta.url);
const WebSocket = require("ws");
const cfg = JSON.parse(fs.readFileSync(process.argv[2], "utf8"));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const port = 9600 + Math.floor(Math.random() * 300);
const prof = fs.mkdtempSync(path.join(os.tmpdir(), "scene-zoom-"));
const chrome = spawn(process.argv[3], ["--headless=new", "--remote-debugging-port=" + port,
  "--user-data-dir=" + prof, "--no-first-run"], { stdio: "ignore" });
const out = { zoomedSamples: 0, worst: 0, worstAt: null, longSeen: 0 }; const longs = new Set();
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
  // A Chromebook's window, the notes beside the editor (one slide: never wide).
  await send("Emulation.setDeviceMetricsOverride", { width: 1366, height: 650, deviceScaleFactor: 1, mobile: false }, S);
  await send("Page.enable", {}, S);
  await send("Page.navigate", { url: cfg.base + cfg.page }, S);
  const ev = async (e) => (await send("Runtime.evaluate", { expression: e, returnByValue: true, awaitPromise: true }, S)).result?.value;
  const SC = "document.querySelector('.scene')";
  for (let k = 0; k < 150; k++) { await sleep(100); if (await ev(`!!${SC}`)) break; }
  await ev(`${SC}.scrollIntoView(); ${SC}.querySelector('.scene-play').click(); true`);
  // Every code line against the stage, while the camera is on the board and
  // standing still (a pan between two shots crosses the edge on the way).
  const M = `(() => { const w = ${SC}; const st = w.querySelector('.scene-stage').getBoundingClientRect(); const cam = w.querySelector('.scene-cam');
    const still = cam.getAnimations().length === 0;
    let worst = 0, text = '', longs = [];
    w.querySelectorAll('.scene-code-line').forEach(l => { if (!l.textContent) return;
      if (l.textContent.length > 60) longs.push(l.textContent);
      const rg = document.createRange(); rg.selectNodeContents(l); const q = rg.getBoundingClientRect(); if (!q.width) return;
      const cut = Math.max(0, st.left - q.left, q.right - st.right);
      if (cut > worst) { worst = cut; text = l.textContent.slice(0, 40); } });
    return { zoomed: w.classList.contains('is-zoomed'), still, worst: Math.round(worst), text, longs, wide: document.body.classList.contains('notes-wide'), stageW: Math.round(st.width), beat: w.getAttribute('data-beat'),
             play: w.querySelector('.scene-play').textContent, seen: w.hasAttribute('data-seen') }; })()`;
  out.wide = await ev("document.body.classList.contains('notes-wide')");
  for (let k = 0; k < 400; k++) {
    await sleep(60);
    const m = await ev(M);
    if (!m) break;
    if (m.zoomed && m.still) {
      out.zoomedSamples++;
      m.longs.forEach(t => longs.add(t)); out.longSeen = longs.size;
      if (m.worst > out.worst) { out.worst = m.worst; out.worstAt = m; }
    }
    if (m.play === "Next ▶") await ev(`${SC}.querySelector('.scene-play').click(); true`);
    if (m.seen) break;
  }
} catch (e) {
  out.error = String(e && e.stack || e);
} finally {
  chrome.kill();
  try { fs.rmSync(prof, { recursive: true, force: true }); } catch (e) { /* still closing */ }
}
console.log(JSON.stringify(out));
process.exit(0);
