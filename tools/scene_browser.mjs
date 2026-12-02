// Driven by tools/test_scene_browser.py: a ```scene, played in Chrome.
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
const prof = fs.mkdtempSync(path.join(os.tmpdir(), "scene-"));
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
  for (let k = 0; k < 150; k++) { await sleep(100); if (await ev("!!document.querySelector('.slide-nav .slide-btn')")) break; }
  const NEXT = "[...document.querySelectorAll('.slide-nav .slide-btn')].find(b=>b.textContent.trim()==='▶')";
  await ev(`${NEXT}.click(); true`);
  for (let k = 0; k < 50; k++) { await sleep(100); if (await ev("!!document.querySelector('.scene')")) break; }
  const SC = "document.querySelector('.scene')";
  out.drawn = await ev(`({ names: [...${SC}.querySelectorAll('.scene-name')].map(n=>n.textContent),
    robot: !!${SC}.querySelector('.scene-actor.is-left circle[fill="#f5a623"]'), kid: !!${SC}.querySelector('.scene-actor.is-right circle[fill="#f2c9a0"]'),
    board: ${SC}.querySelector('.scene-code').textContent, play: ${SC}.querySelector('.scene-play').textContent,
    bad: ${SC}.querySelectorAll('.scene-bad').length })`);
  out.heldBefore = await ev(`${NEXT}.disabled`);
  await shot("scene-start");
  // Played at its own pace: the first beat, then the second.
  const BUBBLE = `(function(){ var b=[...${SC}.querySelectorAll('.scene-bubble')].filter(x=>!x.hidden); var a=b[0] && b[0].closest('.scene-actor');
    return b[0] ? { who: a.querySelector('.scene-name').textContent, kind: b[0].classList.contains('is-think') ? 'is-think' : b[0].classList.contains('is-talk') ? 'is-talk' : '',
      text: b[0].textContent, bubbles: b.length, talking: a.classList.contains('is-talking') } : null; })()`;
  out.mid = {};
  await ev(`${SC}.querySelector('.scene-play').click(); true`);
  await sleep(500);
  out.mid.first = await ev(BUBBLE);
  await shot("scene-talk");
  for (let k = 0; k < 80; k++) { await sleep(100); const b = await ev(BUBBLE); if (b && b.who === "Ava") break; }
  out.mid.second = await ev(BUBBLE);
  await shot("scene-think");
  await ev(`${SC}.querySelector('.scene-play').click(); true`);      // ⏸
  const beat1 = await ev(`${SC}.getAttribute('data-beat')`);
  await sleep(4500);
  out.mid.pausedStill = beat1 === await ev(`${SC}.getAttribute('data-beat')`) && (await ev(`${SC}.querySelector('.scene-play').textContent`)).indexOf("Keep going") >= 0;
  // Then to the end, at its own pace.
  await ev(`${SC}.querySelector('.scene-play').click(); true`);
  for (let k = 0; k < 300; k++) { await sleep(100); if (await ev(`${SC}.hasAttribute('data-seen')`)) break; }
  await sleep(300);
  out.end = await ev(`({ code: [...${SC}.querySelectorAll('.scene-code-line')].map(l=>l.textContent), out: [...${SC}.querySelectorAll('.scene-out-line')].map(l=>l.textContent),
    words: [...${SC}.querySelectorAll('.scene-text-line')].map(l=>l.textContent), bubble: ([...${SC}.querySelectorAll('.scene-bubble')].find(x=>!x.hidden)||{}).textContent, seen: ${SC}.hasAttribute('data-seen'),
    replay: !${SC}.querySelector('.scene-replay').hidden })`);
  out.heldAfter = await ev(`${NEXT}.disabled`);
  await shot("scene-end");
  // Replay, then skip straight to the end.
  await ev(`${SC}.querySelector('.scene-replay').click(); true`);
  await sleep(600);
  await ev(`${SC}.querySelector('.scene-skip').click(); true`);
  await sleep(200);
  out.skip = await ev(`({ code: ${SC}.querySelectorAll('.scene-code-line').length, out: ${SC}.querySelectorAll('.scene-out-line').length, seen: ${SC}.hasAttribute('data-seen') })`);
} catch (e) {
  out.error = String(e && e.stack || e);
} finally {
  chrome.kill();
  try { fs.rmSync(prof, { recursive: true, force: true }); } catch (e) { /* in use */ }
}
console.log(JSON.stringify(out));
process.exit(0);
