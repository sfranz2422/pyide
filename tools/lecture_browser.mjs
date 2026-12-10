// Driven by tools/test_lecture_browser.py: lecture slides (`:::lecture`) and
// their read-aloud captions (`:::say`), with speechSynthesis replaced by a
// recorder so what would be said can be read back.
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
const prof = fs.mkdtempSync(path.join(os.tmpdir(), "lecture-"));
const chrome = spawn(chromePath, ["--headless=new", "--remote-debugging-port=" + port,
  "--user-data-dir=" + prof, "--no-first-run"], { stdio: "ignore" });
const out = {};
const VOICE = `window.__said = []; window.__cancels = 0;
  window.SpeechSynthesisUtterance = function (t) { this.text = t; };
  Object.defineProperty(window, "speechSynthesis", { configurable: true, value: {
    speak: function (u) { window.__said.push(u.text); setTimeout(function () { u.onend && u.onend(); }, 10); },
    cancel: function () { window.__cancels++; } } });`;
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
  async function open(page, width, cookie) {
    const { targetId } = await send("Target.createTarget", { url: "about:blank" });
    const { sessionId: S } = await send("Target.attachToTarget", { targetId, flatten: true });
    await send("Network.enable", {}, S);
    await send("Network.setCookie", { name: "session", value: cookie || cfg.student, url: cfg.base }, S);
    await send("Emulation.setDeviceMetricsOverride", { width: width || 1300, height: 900, deviceScaleFactor: 1, mobile: false }, S);
    await send("Page.enable", {}, S);
    await send("Page.addScriptToEvaluateOnNewDocument", { source: VOICE }, S);
    await send("Page.navigate", { url: cfg.base + page }, S);
    const ev = async (e) => (await send("Runtime.evaluate", { expression: e, returnByValue: true, awaitPromise: true }, S)).result?.value;
    for (let k = 0; k < 150; k++) { await sleep(100); if (await ev("!!document.querySelector('.slide-nav .slide-btn')")) break; }
    ev.shot = async (name) => {
      if (!process.env.LECTURE_SHOT) return;
      const r = await send("Page.captureScreenshot", { format: "png" }, S);
      fs.writeFileSync(path.join(process.env.LECTURE_SHOT, name + ".png"), Buffer.from(r.data, "base64"));
    };
    return ev;
  }
  // The slide's body: the one visible .notes-body with a slide-nav after it.
  const BODY = "([...document.querySelectorAll('.notes-body')].find(b => b.offsetParent !== null && b.parentNode.querySelector('.slide-nav')) || document.querySelector('.notes-body'))";
  const STATE = `(function(){ var b = ${BODY}, r = document.querySelector('.slide-read');
    return { lecture: b.classList.contains('is-lecture'), say: b.querySelectorAll('.say-box').length, btn: b.querySelectorAll('.say-box .say-btn').length,
      marks: /%%LECTURE%%|%%SAYSTART%%|:::/.test(b.textContent), readShown: !!r && !r.hidden, readOn: !!r && r.classList.contains('is-on'),
      slide: (document.querySelector('.slide-pos')||{}).textContent }; })()`;
  const MOVE = (arrow) => `(function(){ var b=[...document.querySelectorAll('.slide-nav .slide-btn')].find(b=>b.textContent.trim()==='${arrow}'); b.click(); return true; })()`;

  // ---------------------------------------------- the student's own editor
  {
    const ev = await open(cfg.page);
    await sleep(600);
    await ev(MOVE("▶")); await sleep(700);
    const e = out.editor = {};
    e.lecture = await ev(STATE);
    await ev.shot("lecture-editor");
    await ev(`${BODY}.querySelector('.say-btn').click(); true`);
    await sleep(100);
    e.saidBtn = await ev("window.__said.slice()");
    await ev("window.__said = []; document.querySelector('.slide-read').click(); true");
    await sleep(100);
    e.kept = await ev("localStorage.getItem('pyide-read-aloud')");
    await ev("window.__said = []; window.__cancels = 0; true");
    await ev(MOVE("▶")); await sleep(700);
    e.plain = await ev(STATE);
    e.cancels = await ev("window.__cancels");
    await ev(MOVE("◀")); await sleep(700);
    e.saidAuto = await ev("window.__said.slice()");
  }
  // ------------------------------------- played a part at a time (animate:)
  {
    const ev = await open(cfg.played);
    await sleep(600);
    await ev("localStorage.setItem('pyide-read-aloud', '1'); true");
    // ▶ plays an unplayed slide before it moves on: press it until slide 2 is on screen.
    for (let k = 0; k < 20 && !/^2 \//.test((await ev("(document.querySelector('.slide-pos')||{}).textContent")) || ""); k++) {
      await ev(MOVE("▶")); await sleep(900);
    }
    // Part 1 (the heading and its line) has no caption; part 2 has it.
    const READY = "(function(){ var b=document.querySelector('.reveal-more button'); return !!b && !b.hidden && !b.disabled && b.offsetParent !== null; })()";
    const p = out.played = {};
    await ev("window.__said = []; true");
    for (let k = 0; k < 60 && !(await ev(READY)); k++) await sleep(150);
    await ev("document.querySelector('.reveal-more button').click(); true");
    await sleep(300);
    for (let k = 0; k < 80 && !(await ev(READY)); k++) await sleep(150);
    p.before = await ev("window.__said.slice()");
    await ev("document.querySelector('.reveal-more button').click(); true");
    for (let k = 0; k < 60 && (await ev("window.__said.length")) === 0; k++) await sleep(150);
    p.after = await ev("window.__said.slice()");
    p.parts = await ev("document.querySelectorAll('.reveal-part').length");
  }
  // ------------------------------------------------------------ a lesson
  {
    // A wide screen, as the teacher's (2280px): there a lesson's parts are a centered column.
    const ev = await open(cfg.lesson + "?preview=1", 2280, cfg.teacher);
    await sleep(800);
    // "Press ▶ Play to start", then the first part played: the Play row sits in the same centered column as the part.
    // The slide made as wide as the teacher's screen gives it (2280px there; this page puts a pane beside it).
    await ev("document.querySelector('.notes-body').style.width = '2000px'; document.querySelector('.notes-body').style.maxWidth = 'none'; true");
    const unplayed = await ev("(function(){ var p = document.querySelector('.reveal-start'); return p ? Math.round(p.getBoundingClientRect().left) : null; })()");
    await ev("document.querySelector('.reveal-more button').click(); true");
    await sleep(1500);
    out.lessonAlign = await ev(`(function(){ var m = document.querySelector('.reveal-more'), p = document.querySelector('.reveal-part');
      return { more: m ? Math.round(m.getBoundingClientRect().left) : null, part: p ? Math.round(p.getBoundingClientRect().left) : null }; })()`);
    out.lessonAlign.start = unplayed;
    await ev.shot("lesson-play");
    for (let k = 0; k < 20 && !/^2 \//.test((await ev("(document.querySelector('.slide-pos')||{}).textContent")) || ""); k++) {
      await ev(MOVE("▶")); await sleep(900);
    }
    for (let k = 0; k < 10; k++) { const b = await ev("(function(){ var b=document.querySelector('.reveal-more button'); if (b && !b.hidden && !b.disabled) { b.click(); return 1; } return 0; })()"); await sleep(b ? 1200 : 200); }
    out.lesson = await ev(STATE);
    // Go to slide (the teacher's preview): straight to slide 3, the locks off.
    out.jump = await ev(`(function(){ var j = document.getElementById('preview-jump'); if (!j) return { menu: false };
      var opts = [...j.options].map(o => o.textContent); j.value = '2'; j.dispatchEvent(new Event('change'));
      return { menu: true, opts: opts }; })()`);
    await sleep(800);
    out.jump.pos = await ev("document.querySelector('.slide-pos').textContent");
    out.jump.free = await ev("!document.getElementById('preview-free').hidden");
    out.jump.whole = await ev("!document.querySelector('.reveal-more') || document.querySelector('.reveal-more').hidden");
    await ev.shot("lecture-lesson");
  }
  // ------------------------------------------- a student's → key on a lesson
  {
    // → is the slide bar's ▶ (lesson.js, slideView step): on an unplayed slide
    // it plays the first part and stays; it used to turn the slide, parts unplayed.
    const ev = await open(cfg.lesson);
    await sleep(800);
    // From the start: the place is kept in the browser, and the preview above was here.
    await ev("localStorage.clear(); location.reload(); true");
    await sleep(1500);
    const key = "(document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight' })), true)";
    const pos = "(document.querySelector('.slide-pos') || {}).textContent || ''";
    out.arrowStart = await ev(pos);
    await ev(key);
    await sleep(1200);
    out.arrowAfter = { pos: await ev(pos), played: await ev("document.querySelectorAll('.reveal-part:not([hidden])').length > 0 && !document.querySelector('.reveal-start')") };
  }
  // ------------------------------------------------- the class's live page
  {
    const ev = await open(cfg.live);
    await sleep(2500);
    out.live = await ev(STATE);
    await ev.shot("lecture-live");
  }
} catch (e) {
  out.error = String(e && e.stack || e);
} finally {
  chrome.kill();
  try { fs.rmSync(prof, { recursive: true, force: true }); } catch (e) { /* in use */ }
}
console.log(JSON.stringify(out));
process.exit(0);
