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
  // The click kinds, answered wrong: what each says, and what it marks.
  {
    const W = out.wrong = {};
    const P = (id) => `document.getElementById('p-${id}').querySelector('.puzzle')`;
    const say = (id) => ev(`${P(id)}.querySelector('.puzzle-say').textContent`);
    const check = async (id) => { await ev(`${P(id)}.querySelector('.puzzle-run').click(); true`); await sleep(200); return say(id); };
    const reset = (id) => ev(`${P(id)}.querySelector('.puzzle-reset').click(); true`);
    // steps: two swapped
    await reset("steps");
    await ev(`(function(){ var pz=${P("steps")}, want=["Unplug the power cord","Shut down the computer"];
      want.forEach(function(t){ Array.prototype.find.call(pz.querySelectorAll('.puzzle-order-line'), function(b){ return b.textContent.trim()===t; }).click(); }); return 1; })()`);
    W.steps = await check("steps");
    W.stepsRan = await ev(`${P("steps")}.querySelector('.puzzle-screen').hidden`);
    // label: two swapped, one left empty
    await reset("label");
    await ev(`(function(){ var pz=${P("label")}, chip=function(t){ return Array.prototype.find.call(pz.querySelectorAll('.pz-tray .pz-chip'), function(c){ return c.textContent===t; }); }, spots=pz.querySelectorAll('.pz-spot');
      chip('RAM slots').click(); spots[0].click(); chip('CPU socket').click(); spots[1].click(); return 1; })()`);
    W.label = await check("label");
    W.labelMarks = await ev(`JSON.parse(${P("label")}.querySelector('.pz-label').getAttribute('data-marks'))`);
    await ev(`${P("label")}.querySelectorAll('.pz-spot')[0].click(); true`);
    W.labelBack = await ev(`${P("label")}.querySelector('.pz-tray').textContent.indexOf('RAM slots') >= 0`);
    // sort: a monitor in Input
    await reset("sort");
    await ev(`(function(){ var pz=${P("sort")}; Array.prototype.find.call(pz.querySelectorAll('.pz-tray .pz-chip'), function(c){ return c.textContent==='monitor'; }).click();
      pz.querySelector('.pz-sort-bin[data-bin="Input"]').click(); return 1; })()`);
    W.sort = await check("sort");
    W.sortWrong = await ev(`${P("sort")}.querySelectorAll('.pz-sort-bin[data-bin="Input"] .pz-chip.is-wrong').length`);
    // blanks: = clicked into the == blank, the rest empty
    await reset("blanks");
    await ev(`(function(){ var pz=${P("blanks")}; Array.prototype.find.call(pz.querySelectorAll('.pz-blanks-tray .pz-tile'), function(c){ return c.textContent==='='; }).click();
      pz.querySelectorAll('.pz-blank')[1].click(); return 1; })()`);
    W.blanks = await check("blanks");
    W.blanksWrong = await ev(`${P("blanks")}.querySelectorAll('.pz-blank.is-wrong').length`);
    // A real drag, with the mouse and then a finger: the tile pressed, moved over
    // the blank and let go there. HTML drag and drop would pass the mouse and fail the finger.
    const centre = (sel) => ev(`(function(){ var e=${sel}; if (!e) return null; var r=e.getBoundingClientRect(); return [r.left + r.width/2, r.top + r.height/2]; })()`);
    const tileSel = (t) => `Array.prototype.find.call(${P("blanks")}.querySelectorAll('.pz-blanks-tray .pz-tile'), function(c){ return c.textContent===${JSON.stringify(t)}; })`;
    const mouseDrag = async (from, to) => {
      if (!from || !to) return;
      await send("Input.dispatchMouseEvent", { type: "mousePressed", x: from[0], y: from[1], button: "left", clickCount: 1 }, S);
      for (let k = 1; k <= 8; k++) await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: from[0] + (to[0] - from[0]) * k / 8, y: from[1] + (to[1] - from[1]) * k / 8, button: "left", buttons: 1 }, S);
      await send("Input.dispatchMouseEvent", { type: "mouseReleased", x: to[0], y: to[1], button: "left", clickCount: 1 }, S);
      await sleep(200);
    };
    await reset("blanks");
    await ev(`${P("blanks")}.scrollIntoView({block: "center"}); true`);
    await sleep(200);
    await mouseDrag(await centre(tileSel("if")), await centre(`${P("blanks")}.querySelectorAll('.pz-blank')[0]`));
    W.dragMouse = await ev(`${P("blanks")}.querySelectorAll('.pz-blank')[0].textContent`);
    W.ghostsLeft = await ev(`document.querySelectorAll('.pz-tile-ghost').length`);
    W.dragOutFrom = await centre(`${P("blanks")}.querySelectorAll('.pz-blank')[0].querySelector('.pz-tile')`);
    W.dragOutTo = await centre(`${P("blanks")}.querySelector('.pz-blanks-tray')`);
    // Dragged back out of its blank onto the tray: back with the others.
    await mouseDrag(await centre(`${P("blanks")}.querySelectorAll('.pz-blank')[0].querySelector('.pz-tile')`), await centre(`${P("blanks")}.querySelector('.pz-blanks-tray')`));
    W.dragOut = await ev(`[${P("blanks")}.querySelectorAll('.pz-blank')[0].textContent, !!${tileSel("if")}]`);
    // and in again, for the finger's turn below to find the == tile where it was
    await mouseDrag(await centre(tileSel("if")), await centre(`${P("blanks")}.querySelectorAll('.pz-blank')[0]`));
    const from = await centre(tileSel("==")), to = await centre(`${P("blanks")}.querySelectorAll('.pz-blank')[1]`);
    if (from && to) await send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: from[0], y: from[1] }] }, S);
    for (let k = 1; k <= 8; k++) await send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: from[0] + (to[0] - from[0]) * k / 8, y: from[1] + (to[1] - from[1]) * k / 8 }] }, S);
    await send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] }, S);
    await sleep(200);
    W.dragTouch = await ev(`${P("blanks")}.querySelectorAll('.pz-blank')[1].textContent`);
    // A drag that goes wrong never leaves its moving copy on the page (Dec 2026):
    // a near miss, a second finger, and the puzzle gone from the page mid-drag.
    const ghosts = () => ev(`document.querySelectorAll('.pz-tile-ghost').length`);
    const sweep = () => ev(`document.querySelectorAll('.pz-tile-ghost').forEach(function(g){ g.remove(); }); true`);
    const slot0 = `${P("blanks")}.querySelectorAll('.pz-blank')[0]`;
    await sweep(); await reset("blanks");
    { const t = await centre(slot0), f = await centre(tileSel("if"));
      const top = await ev(`${slot0}.getBoundingClientRect().top`);
      await mouseDrag(f, [t[0], top - 15]);
      W.nearMiss = await ev(`${slot0}.textContent`); }
    await reset("blanks");
    { const f = await centre(tileSel("if")), g = await centre(tileSel("==")), t = await centre(slot0);
      const touch = (type, pts) => send("Input.dispatchTouchEvent", { type, touchPoints: pts.map((q, i) => ({ x: q[0], y: q[1], id: i })) }, S);
      await touch("touchStart", [f]); await touch("touchMove", [[f[0] + 20, f[1] - 20]]);
      await touch("touchStart", [[f[0] + 20, f[1] - 20], g]); await touch("touchMove", [t, [g[0] + 10, g[1] + 10]]);
      await touch("touchEnd", []); await sleep(200);
      W.twoFingers = [await ev(`${slot0}.textContent`), await ghosts()]; }
    await sweep(); await reset("blanks");
    { const f = await centre(tileSel("if"));
      await send("Input.dispatchMouseEvent", { type: "mousePressed", x: f[0], y: f[1], button: "left", clickCount: 1 }, S);
      await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: f[0] + 30, y: f[1] - 30, button: "left", buttons: 1 }, S);
      const during = await ghosts();
      await ev(`(function(){ var w=${P("blanks")}.querySelector('.pz-blanks'); window._pzAt=[w.parentNode, w.nextSibling]; window._pzW=w; w.remove(); return 1; })()`);
      await sleep(300);
      W.goneMidDrag = [during, await ghosts()];
      await send("Input.dispatchMouseEvent", { type: "mouseReleased", x: f[0], y: f[1], button: "left", clickCount: 1 }, S);
      await ev(`window._pzAt[0].insertBefore(window._pzW, window._pzAt[1]); true`);
      await sweep(); await reset("blanks"); }
    // spot: a miss, then one found
    await reset("spot");
    await ev(`(function(){ var h=${P("spot")}.querySelector('.pz-spot-page'), r=h.shadowRoot; r.querySelector('input[placeholder]').click(); return 1; })()`);
    W.spotMiss = await say("spot");
    W.spotMark = await ev(`${P("spot")}.querySelector('.pz-spot-page').shadowRoot.querySelectorAll('.pz-miss').length`);
    await ev(`(function(){ var r=${P("spot")}.querySelector('.pz-spot-page').shadowRoot; r.querySelector('h2').click(); return 1; })()`);
    W.spotOne = await say("spot");
    W.spotList = await ev(`[...${P("spot")}.querySelectorAll('.pz-found li')].map(l=>l.textContent)`);
    W.spotScripts = await ev(`${P("spot")}.querySelector('.pz-spot-page').shadowRoot.querySelectorAll('script').length`);
    // bits: too big
    await reset("bits");
    await ev(`(function(){ var s=${P("bits")}.querySelectorAll('.pz-bit'); s[0].click(); return 1; })()`);
    W.bitsBig = await say("bits");
    W.bitsSum = await ev(`${P("bits")}.querySelector('.pz-bits-sum').textContent`);
    // cards: straight into the locked door
    await ev(`(function(){ var pz=${P("cards")}; pz.querySelector('.pz-cards-clear').click();
      ['Right','Right','Down'].forEach(function(t){ pz.querySelector('.pz-card-palette .pz-card[aria-label="'+t+'"]').click(); }); pz.querySelector('.puzzle-run').click(); return 1; })()`);
    await until(`/is-(solved|not)/.test(${P("cards")}.querySelector('.puzzle-say').className)`, 20000);
    W.cards = await say("cards");
    W.cardsCode = await ev(`${P("cards")}.querySelector('.puzzle-code').value`);
    // home: > 70 for the fan turns it on at 72 too
    await reset("home");
    await ev(`(function(){ var row=${P("home")}.querySelector('.pz-rule'), sel=row.querySelectorAll('select'), inp=row.querySelector('input');
      sel[0].value='temperature'; sel[0].dispatchEvent(new Event('change')); sel[1].value='is above'; sel[1].dispatchEvent(new Event('change'));
      inp.value='70'; inp.dispatchEvent(new Event('input')); sel[2].value='fan on'; sel[2].dispatchEvent(new Event('change')); return 1; })()`);
    W.home = await check("home");
    W.homeMarks = await ev(`JSON.parse(${P("home")}.querySelector('.pz-home').getAttribute('data-marks'))`);
    W.homeUnfinished = await (async () => { await ev(`(function(){ ${P("home")}.querySelector('.pz-rule-add').click(); var r=${P("home")}.querySelectorAll('.pz-rule')[1]; var s=r.querySelectorAll('select'); s[0].value='motion'; s[0].dispatchEvent(new Event('change')); return 1; })()`); return check("home"); })();
    await shot("demo-wrong-home");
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
