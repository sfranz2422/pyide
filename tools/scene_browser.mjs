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
  // A Chromebook's window: the stage alone is about as tall as what's under the heading.
  await send("Emulation.setDeviceMetricsOverride", { width: 1366, height: 650, deviceScaleFactor: 1, mobile: false }, S);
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
    robot: /robo-talk\.webp$/.test((${SC}.querySelector('.scene-actor.is-left img.scene-art')||{}).src || ''), kid: /ava-talk\.webp$/.test((${SC}.querySelector('.scene-actor.is-right img.scene-art')||{}).src || ''),
    board: ${SC}.querySelector('.scene-code').textContent, play: ${SC}.querySelector('.scene-play').textContent,
    skip: !${SC}.querySelector('.scene-skip').hidden,
    bad: ${SC}.querySelectorAll('.scene-bad').length })`);
  out.heldBefore = await ev(`${NEXT}.disabled`);
  await shot("scene-start");
  // Played at its own pace: the first beat, then the second.
  const BUBBLE = `(function(){ var b=[...${SC}.querySelectorAll('.scene-bubble')].filter(x=>!x.hidden); var a=b[0] && b[0].closest('.scene-actor');
    return b[0] ? { who: a.querySelector('.scene-name').textContent, kind: b[0].classList.contains('is-think') ? 'is-think' : b[0].classList.contains('is-talk') ? 'is-talk' : '',
      text: b[0].textContent, bubbles: b.length, talking: a.classList.contains('is-talking'), tied: ${SC}.querySelectorAll('.scene-board .scene-tie').length } : null; })()`;
  out.mid = {};
  // A talk box waits for a click (the teacher: "a mandatory click before saying the next line").
  const PLAYTXT = `${SC}.querySelector('.scene-play').textContent`;
  const POSES = `[...${SC}.querySelectorAll('.scene-actor')].map(a => { var i = a.querySelector('img.scene-art');
    return a.querySelector('.scene-name').textContent + ':' + (a.getAttribute('data-pose') || '') + ':' + (i && i.complete && i.naturalWidth ? i.getAttribute('src').split('/').pop() : 'drawn'); })`;
  // A guess (guess:): the scene holds until it's answered right. Answered here wrong first, then right.
  const ASK = `${SC}.classList.contains('is-asking')`;
  const SAID = `${SC}.querySelector('.scene-guess-said').textContent`;
  out.guesses = [];
  const handleGuess = async () => {
    const g = {};
    await sleep(300);
    const beat = await ev(`${SC}.getAttribute('data-beat')`);
    g.q = await ev(`${SC}.querySelector('.scene-guess-q').textContent`);
    g.playHidden = await ev(`${SC}.querySelector('.scene-play').hidden`);
    g.outBefore = await ev(`${SC}.querySelectorAll('.scene-out-line').length`);
    g.poses = await ev(POSES);
    // On the stage, over the floor: the board whole above it, and all of it inside the stage (no scrolling under it).
    g.docked = await ev(`(() => { const st = ${SC}.querySelector('.scene-stage'), q = st.querySelector(':scope > .scene-guess'); if (!q) return 'not on the stage';
      const s = st.getBoundingClientRect(), r = q.getBoundingClientRect(), b = st.querySelector('.scene-board').getBoundingClientRect();
      return r.top >= b.bottom - 1 && r.bottom <= s.bottom + 1 && r.top >= s.top; })()`);
    await sleep(700);
    g.inView = await ev(`(() => { const r = ${SC}.querySelector('.scene-guess').getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight + 1; })()`);
    await ev(`${SC}.querySelector('.scene-stage').click(); true`);
    await sleep(1500);
    g.held = beat === await ev(`${SC}.getAttribute('data-beat')`) && await ev(ASK);
    if (await ev(`!!${SC}.querySelector('.scene-guess-choice')`)) {
      await ev(`[...${SC}.querySelectorAll('.scene-guess-choice')].find(b=>b.textContent==='Go,rider').click(); true`);
      g.wrongDisabled = await ev(`[...${SC}.querySelectorAll('.scene-guess-choice')].find(b=>b.textContent==='Go,rider').disabled`);
      g.said = await ev(SAID);
      await shot("scene-guess");
      await ev(`[...${SC}.querySelectorAll('.scene-guess-choice')].find(b=>b.textContent==='Go, Jett').click(); true`);
    } else {
      await ev(`${SC}.querySelector('.scene-guess-box').value='2'; ${SC}.querySelector('.scene-guess-check').click(); true`);
      g.said = await ev(SAID);
      await ev(`var b=${SC}.querySelector('.scene-guess-box'); b.value='  1 '; b.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true})); true`);
    }
    g.right = await ev(SAID);
    await sleep(2200);
    g.askingAfter = await ev(ASK);
    g.outAfter = await ev(`${SC}.querySelectorAll('.scene-out-line').length`);
    out.guesses.push(g);
  };
  const advance = async () => {
    if (await ev(ASK)) {
      // Answered right and still held: say so, rather than answer it again until the test's time runs out.
      if (out.guesses.length >= 4) throw new Error("a guess answered right never let the scene go on");
      await handleGuess(); return;
    }
    if ((await ev(PLAYTXT)) === "Next ▶") await ev(`${SC}.querySelector('.scene-play').click(); true`);
  };
  await ev(`${SC}.querySelector('.scene-play').click(); true`);
  await sleep(500);
  out.mid.first = await ev(BUBBLE);
  await shot("scene-talk");
  const beatHeld = await ev(`${SC}.getAttribute('data-beat')`);
  await sleep(3500);
  out.mid.held = { same: beatHeld === await ev(`${SC}.getAttribute('data-beat')`), still: (await ev(BUBBLE) || {}).text === (out.mid.first || {}).text,
                   button: await ev(PLAYTXT), pulses: await ev(`${SC}.querySelector('.scene-play').classList.contains('is-ready')`) };
  // A click on the stage is Next too.
  await ev(`${SC}.querySelector('.scene-stage').click(); true`);
  await sleep(400);
  out.mid.stageNext = await ev(`${SC}.getAttribute('data-beat')`) !== beatHeld;
  for (let k = 0; k < 80; k++) { await sleep(100); const b = await ev(BUBBLE); if (b && b.who === "Ava") break; await advance(); }
  out.mid.second = await ev(BUBBLE);
  out.mid.skipShown = !(await ev(`${SC}.querySelector('.scene-skip').hidden`));
  out.mid.posesThink = await ev(POSES);
  // Robo points while the board is written on (still playing; ⏸ comes next, mid-line).
  for (let k = 0; k < 80; k++) { await sleep(100); if (await ev(`!!${SC}.querySelector('.scene-code-line.is-typing')`)) break; await advance(); }
  await sleep(150);
  out.mid.posesCode = await ev(POSES);
  await shot("scene-think");
  await ev(`${SC}.querySelector('.scene-play').click(); true`);      // ⏸
  const beat1 = await ev(`${SC}.getAttribute('data-beat')`);
  await sleep(4500);
  out.mid.pausedStill = beat1 === await ev(`${SC}.getAttribute('data-beat')`) && (await ev(`${SC}.querySelector('.scene-play').textContent`)).indexOf("Keep going") >= 0;
  // Then to the end, at its own pace.
  await ev(`${SC}.querySelector('.scene-play').click(); true`);
  const TIED = `({ board: [...${SC}.querySelectorAll('.scene-board .scene-tie')].map(x=>x.textContent),
    bubble: [...${SC}.querySelectorAll('.scene-bubble:not([hidden]) code.scene-tie')].map(x=>x.textContent),
    loose: [...${SC}.querySelectorAll('.scene-bubble:not([hidden]) code:not(.scene-tie)')].map(x=>x.textContent),
    pop: [...${SC}.querySelectorAll('.scene-tie')].every(x=>x.classList.contains('is-new')),
    lines: [...${SC}.querySelectorAll('.scene-code-line')].slice(0, 2).map(l=>l.textContent) })`;
  for (let k = 0; k < 300; k++) {
    await sleep(100);
    if (!out.tied && /^Jett came from/.test((await ev(BUBBLE) || {}).text || "")) { out.tied = await ev(TIED); await sleep(1200); await shot("scene-tied"); }
    if (await ev(`${SC}.hasAttribute('data-seen')`)) break; await advance();
  }
  await sleep(300);
  out.end = await ev(`({ code: [...${SC}.querySelectorAll('.scene-code-line')].map(l=>l.textContent), out: [...${SC}.querySelectorAll('.scene-out-line')].map(l=>l.textContent),
    words: [...${SC}.querySelectorAll('.scene-text-line')].map(l=>l.textContent), bubble: ([...${SC}.querySelectorAll('.scene-bubble')].find(x=>!x.hidden)||{}).textContent, seen: ${SC}.hasAttribute('data-seen'),
    replay: !${SC}.querySelector('.scene-replay').hidden, ties: ${SC}.querySelectorAll('.scene-board .scene-tie').length })`);
  // The board's code in color as the editor colors it; the student taller than the robot; a room behind them.
  out.look = await ev(`(() => {
    const kinds = l => [...l.querySelectorAll('span[class^=hi-]')].map(x => x.className + ':' + x.textContent);
    const lines = [...${SC}.querySelectorAll('.scene-code-line')];
    const h = sel => { const i = ${SC}.querySelector(sel + ' .scene-art'); return i ? Math.round(i.getBoundingClientRect().height) : 0; };
    return { first: kinds(lines[0]), words: lines[2] ? lines[2].querySelectorAll('span').length : -1,
             robo: h('.is-robo'), student: h('.is-student'),
             stage: getComputedStyle(${SC}.querySelector('.scene-stage')).backgroundImage.indexOf('repeating-linear-gradient') >= 0 };
  })()`);
  out.heldAfter = await ev(`${NEXT}.disabled`);
  await sleep(400);
  out.posesEnd = await ev(POSES);
  await shot("scene-end");
  // The teacher's preview of the notes on the assignment's page (skip: true): ⏭ Skip is theirs.
  const { targetId: T2 } = await send("Target.createTarget", { url: "about:blank" });
  const { sessionId: S2 } = await send("Target.attachToTarget", { targetId: T2, flatten: true });
  await send("Network.enable", {}, S2);
  await send("Network.setCookie", { name: "session", value: cfg.teacher, url: cfg.base }, S2);
  await send("Emulation.setDeviceMetricsOverride", { width: 1300, height: 900, deviceScaleFactor: 1, mobile: false }, S2);
  await send("Page.enable", {}, S2);
  await send("Page.navigate", { url: cfg.base + cfg.edit }, S2);
  const ev2 = async (e) => (await send("Runtime.evaluate", { expression: e, returnByValue: true, awaitPromise: true }, S2)).result?.value;
  for (let k = 0; k < 150; k++) { await sleep(100); if (await ev2("!!document.querySelector('.slide-nav .slide-btn')")) break; }
  for (let k = 0; k < 20 && !(await ev2("!!document.querySelector('.scene')")); k++) {
    await ev2("[...document.querySelectorAll('.slide-nav .slide-btn')].find(b=>b.textContent.trim()==='▶').click(); true"); await sleep(700);
  }
  out.teacherSkip = await ev2("!document.querySelector('.scene .scene-skip').hidden");
  await ev2("document.querySelector('.scene .scene-skip').click(); true");
  await sleep(200);
  out.skip = await ev2(`({ code: document.querySelectorAll('.scene .scene-code-line').length, out: document.querySelectorAll('.scene .scene-out-line').length, seen: document.querySelector('.scene').hasAttribute('data-seen'),
    guess: document.querySelector('.scene .scene-guess').hidden && !document.querySelector('.scene').classList.contains('is-asking') })`);
  out.firstSplit = await ev2("document.querySelector('.scene .scene-board').classList.contains('is-split')");
  // The files scene: the editor split, a typed answer, a sheet of paper.
  for (let k = 0; k < 20 && !(await ev2("!!document.querySelector('.scene .scene-files')")); k++) {
    await ev2("[...document.querySelectorAll('.slide-nav .slide-btn')].find(b=>b.textContent.trim()==='▶').click(); true"); await sleep(700);
  }
  out.paneBefore = await ev2("Math.round(document.querySelector('.scene .scene-pane-code').getBoundingClientRect().width)");
  await ev2("document.querySelector('.scene .scene-skip').click(); true");
  await sleep(300);
  out.paneAfter = await ev2("Math.round(document.querySelector('.scene .scene-pane-code').getBoundingClientRect().width)");
  out.files = await ev2(`(() => { const w = document.querySelector('.scene'), q = s => [...w.querySelectorAll(s)];
    return { split: w.querySelector('.scene-board').classList.contains('is-split'),
      tabs: q('.scene-pane-tab').map(x => x.textContent), out: q('.scene-out-line').map(l => l.textContent),
      typed: q('.scene-typed').map(x => x.textContent), typedColor: getComputedStyle(w.querySelector('.scene-typed')).color,
      outColor: getComputedStyle(w.querySelector('.scene-out-line')).color, error: q('.scene-out-line.is-error').map(l => l.textContent),
      sheets: q('.scene-sheet-name').map(x => x.textContent), lines: q('.scene-file-line').map(l => l.textContent),
      read: q('.scene-file-line.is-read').map(l => l.textContent), paper: getComputedStyle(w.querySelector('.scene-sheet')).backgroundColor,
      width: Math.round(w.querySelector('.scene-stage').getBoundingClientRect().width),
      codeOneLine: (() => { const lh = parseFloat(getComputedStyle(w.querySelector('.scene-code')).lineHeight); return q('.scene-code-line').every(l => l.getBoundingClientRect().height < lh * 1.5); })(),
      side: (() => { const a = w.querySelector('.scene-pane-code').getBoundingClientRect(), b = w.querySelector('.scene-side').getBoundingClientRect(); return b.left > a.right - 1; })() }; })()`);
  await ev2("document.querySelector('.scene').scrollIntoView({block: 'center'}); true"); await sleep(300);
  if (process.env.SCENE_SHOT) { const r = await send("Page.captureScreenshot", { format: "png" }, S2); fs.writeFileSync(path.join(process.env.SCENE_SHOT, "scene-files.png"), Buffer.from(r.data, "base64")); }
  // A student's full-screen reading slides: the split scene comes out of the reading column, its code on one line.
  out.wide = await ev2(`(async () => { const w = document.querySelector('.scene'); const narrow = Math.round(w.getBoundingClientRect().width);
    document.body.classList.add('notes-wide'); await new Promise(r => setTimeout(r, 300));
    const c = w.querySelector('.scene-code'), lh = parseFloat(getComputedStyle(c).lineHeight);
    return { narrow, inBody: !!w.closest('.notes-body'), wide: Math.round(w.getBoundingClientRect().width), fits: c.scrollWidth <= c.clientWidth,
      oneLine: [...w.querySelectorAll('.scene-code-line')].every(l => l.getBoundingClientRect().height < lh * 1.5), font: getComputedStyle(c).fontSize }; })()`);
  if (process.env.SCENE_SHOT) { await ev2("document.querySelector('.scene').scrollIntoView({block: 'center'}); true"); await sleep(300); const r = await send("Page.captureScreenshot", { format: "png" }, S2); fs.writeFileSync(path.join(process.env.SCENE_SHOT, "scene-files-wide.png"), Buffer.from(r.data, "base64")); }
  // The film beats: card:, enter:/exit:, (shocked), zoom:/wide, room:, the letterbox.
  await ev2("document.body.classList.remove('notes-wide'); true");
  for (let k = 0; k < 20 && !(await ev2("[...document.querySelectorAll('.scene')].some(s => [...s.querySelectorAll('.scene-name')].some(n => n.textContent === 'Sam') && s.offsetParent)")); k++) {
    await ev2("[...document.querySelectorAll('.slide-nav .slide-btn')].find(b=>b.textContent.trim()==='▶').click(); true"); await sleep(700);
  }
  const W = "[...document.querySelectorAll('.scene')].find(s => [...s.querySelectorAll('.scene-name')].some(n => n.textContent === 'Sam') && s.offsetParent)";
  const SCALE = `(() => { const m = /scale\\(([\\d.]+)\\)/.exec(${W}.querySelector('.scene-cam').style.transform); return m ? +m[1] : 1; })()`;
  const film = { offAtStart: await ev2(`[...${W}.querySelectorAll('.scene-actor')].find(a => /Sam/.test(a.textContent)).classList.contains('is-offstage')`),
    bad: await ev2(`[...${W}.querySelectorAll('.scene-bad')].map(b => b.textContent)`) };
  await ev2(`${W}.querySelector('.scene-play').click(); true`);
  await sleep(500);
  film.cardFirst = await ev2(`(() => { const c = ${W}.querySelector('.scene-card'); return !c.hidden && c.classList.contains('is-on') ? c.textContent.trim() : null; })()`);
  film.rolling = await ev2(`${W}.classList.contains('is-rolling')`);
  if (process.env.SCENE_SHOT) { await ev2(`${W}.scrollIntoView({block: 'center'}); true`); await sleep(300); const r = await send("Page.captureScreenshot", { format: "png" }, S2); fs.writeFileSync(path.join(process.env.SCENE_SHOT, "scene-film-card.png"), Buffer.from(r.data, "base64")); }
  for (let k = 0; k < 160; k++) {
    await sleep(150);
    const st = await ev2(`(() => { const w = ${W}, sam = [...w.querySelectorAll('.scene-actor')].find(a => /Sam/.test(a.textContent));
      return { beat: +w.getAttribute('data-beat'), waiting: w.classList.contains('is-waiting'), card: !w.querySelector('.scene-card').hidden,
        samOff: sam.classList.contains('is-offstage'), shocked: !!w.querySelector('.scene-figure.is-shocked'), scale: ${SCALE},
        room: w.querySelector('.scene-stage').style.getPropertyValue('--scene-art'), seen: w.hasAttribute('data-seen'), asking: w.classList.contains('is-asking'),
        bubble: (w.querySelector('.scene-bubble:not([hidden])') || {}).textContent || '' }; })()`);
    if (st.beat >= 2 && !st.card) film.cardGone = true;
    if (st.beat >= 3 && st.beat <= 4 && !st.samOff) film.onAfterEnter = true;
    if (st.shocked) film.shocked = true;
    if (st.beat === 6 || st.beat === 7) film.zoomBoard = Math.max(film.zoomBoard || 0, st.scale);
    if (st.beat === 7) { await sleep(1100); film.zoomFits = await ev2(`(() => { const w = ${W}, f = w.querySelector('.scene-stage').getBoundingClientRect();
      return [...w.querySelectorAll('.scene-code-line')].every(l => { const r = document.createRange(); r.selectNodeContents(l); const q = r.getBoundingClientRect(); return q.left >= f.left - 1 && q.right <= f.right + 1; }); })()`); }
    if (st.beat === 8 && st.scale === 1) film.wideAfter = true;
    if (st.beat === 10 || st.beat === 11) film.zoomSam = Math.max(film.zoomSam || 0, st.scale);
    if (st.room) film.room = st.room;
    if (st.beat === 6 && process.env.SCENE_SHOT && !film.shot) { film.shot = 1; await sleep(900); const r = await send("Page.captureScreenshot", { format: "png" }, S2); fs.writeFileSync(path.join(process.env.SCENE_SHOT, "scene-film-zoom.png"), Buffer.from(r.data, "base64")); }
    if (st.asking && !film.guessDocked) {
      await sleep(1200);
      // Zoomed on the code with a guess up: every code line is in the frame and above the panel.
      film.guessDocked = await ev2(`(() => { const w = ${W}, st = w.querySelector('.scene-stage'), q = st.querySelector(':scope > .scene-guess'); if (!q) return 'not on the stage';
        const f = st.getBoundingClientRect(), top = q.getBoundingClientRect().top;
        return [...w.querySelectorAll('.scene-code-line')].every(l => { const r = document.createRange(); r.selectNodeContents(l); const x = r.getBoundingClientRect(); return x.top >= f.top - 1 && x.bottom <= top + 1 && x.right <= f.right + 1; }); })()`);
      // What a mouse would hit at the right choice's middle: the choice itself.
      // A .click() from script goes through anything on top, and a hidden
      // card lay over every choice while this test passed (Dec 2026).
      film.choiceOnTop = await ev2(`(() => { const b = [...${W}.querySelectorAll('.scene-guess-choice')].find(b => b.textContent.startsWith('yes')); b.scrollIntoView({block: 'center'});
        const r = b.getBoundingClientRect(), t = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return !!t && (t === b || b.contains(t)); })()`);
      await ev2(`[...${W}.querySelectorAll('.scene-guess-choice')].find(b => b.textContent.startsWith('yes')).click(); true`);
    }
    if (st.waiting) await ev2(`${W}.querySelector('.scene-play').click(); true`);
    if (st.seen) { await sleep(1000); film.offAtEnd = st.samOff; film.zoomEnd = await ev2(`${SCALE}`) !== 1; film.rollingEnd = await ev2(`${W}.classList.contains('is-rolling')`); break; }
  }
  out.film = film;
  // The SQL slide: skipped to its end, the board's file name and colors.
  const Q = "[...document.querySelectorAll('.scene')].find(s => [...s.querySelectorAll('.scene-name')].some(n => n.textContent === 'Lily') && s.offsetParent)";
  for (let k = 0; k < 10 && !(await ev2(`!!${Q}`)); k++) {
    await ev2("[...document.querySelectorAll('.slide-nav .slide-btn')].find(b=>b.textContent.trim()==='▶').click(); true"); await sleep(700);
  }
  await ev2(`${Q}.querySelector('.scene-skip').click(); true`); await sleep(300);
  out.sql = await ev2(`(() => { const w = ${Q}, spans = l => [...l.querySelectorAll('span[class^=hi-]')].map(s => s.className + ':' + s.textContent), lines = w.querySelectorAll('.scene-code-line');
    return { tabs: [...w.querySelectorAll('.scene-pane-tab')].map(x => x.textContent), first: spans(lines[0]), second: spans(lines[1]) }; })()`);
  // The PHP slide, the next one: its board's file name and colors.
  const H = "[...document.querySelectorAll('.scene')].find(s => [...s.querySelectorAll('.scene-name')].some(n => n.textContent === 'Kai') && s.offsetParent)";
  for (let k = 0; k < 10 && !(await ev2(`!!${H}`)); k++) {
    await ev2("[...document.querySelectorAll('.slide-nav .slide-btn')].find(b=>b.textContent.trim()==='▶').click(); true"); await sleep(700);
  }
  await ev2(`${H}.querySelector('.scene-skip').click(); true`); await sleep(300);
  out.php = await ev2(`(() => { const w = ${H}, spans = l => [...l.querySelectorAll('span[class^=hi-]')].map(s => s.className + ':' + s.textContent), lines = w.querySelectorAll('.scene-code-line');
    return { tabs: [...w.querySelectorAll('.scene-pane-tab')].map(x => x.textContent), second: spans(lines[1]), fourth: spans(lines[3]) }; })()`);
  // A Python scene on a Flask page: the code pane is app.py, the file the student has.
  out.flaskTab = await ev2(`(async () => { const d = document.createElement('div'); document.body.appendChild(d);
    document.body.classList.add('ide-flaskide');
    try { await window.PyIDENotes.render(d, "\\u0060\\u0060\\u0060scene\\ncode: from flask import Flask\\ncode: x = 1\\noutput: 1\\n\\u0060\\u0060\\u0060\\n");
      return [...d.querySelectorAll('.scene-pane-tab')].map(x => x.textContent); }
    finally { document.body.classList.remove('ide-flaskide'); d.remove(); } })()`);
} catch (e) {
  out.error = String(e && e.stack || e);
} finally {
  chrome.kill();
  try { fs.rmSync(prof, { recursive: true, force: true }); } catch (e) { /* in use */ }
}
console.log(JSON.stringify(out));
process.exit(0);
