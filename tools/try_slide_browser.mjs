// Driven by tools/test_try_slide_browser.py: a Try It step typed on the
// slide (```tests try, checks_in_notes.js tryStep) in a student's own
// editor, in Chrome, with the real Python — the page's for the check, the
// snippet worker for the output under the box.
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

const port = 9300 + Math.floor(Math.random() * 300);
const prof = fs.mkdtempSync(path.join(os.tmpdir(), "try-slide-"));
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
  async function open(cookie, page) {
    const { targetId } = await send("Target.createTarget", { url: "about:blank" });
    const { sessionId: S } = await send("Target.attachToTarget", { targetId, flatten: true });
    await send("Network.enable", {}, S);
    if (cookie) await send("Network.setCookie", { name: "session", value: cookie, url: cfg.base }, S);
    await send("Emulation.setDeviceMetricsOverride", { width: 1300, height: 900, deviceScaleFactor: 1, mobile: false }, S);
    await send("Page.enable", {}, S);
    await send("Page.navigate", { url: cfg.base + page }, S);
    const ev = async (e) => (await send("Runtime.evaluate", { expression: e, returnByValue: true, awaitPromise: true }, S)).result?.value;
    for (let k = 0; k < 150; k++) { await sleep(100); if (await ev("!!document.querySelector('.try-step') && !!window.IDEHints")) break; }
    ev.S = S;
    ev.shot = async (name) => {
      if (!process.env.TRY_SHOT) return;
      const r = await send("Page.captureScreenshot", { format: "png" }, S);
      fs.writeFileSync(path.join(process.env.TRY_SHOT, name + ".png"), Buffer.from(r.data, "base64"));
    };
    return ev;
  }
  const until = async (ev, expr, ms) => { for (let k = 0; k < (ms || 6000) / 100; k++) { if (await ev(expr)) return true; await sleep(100); } return false; };
  const PANEL = "(function(){ var p=document.querySelector('.hint-panel'); if(!p||p.hidden) return null; return { title: (p.querySelector('.hint-title')||{}).textContent, hints: [...p.querySelectorAll('.hint-text')].map(e=>e.textContent), code: (p.querySelector('.hint-code')||{}).textContent || '', button: (p.querySelector('.hint-go')||{}).textContent || '', pass: p.classList.contains('is-pass'), select: getComputedStyle(p.querySelector('.hint-title')).userSelect }; })()";
  const STEP = (n) => `document.querySelectorAll('.try-step')[${n}]`;
  const type = (n, text) => `(function(){ var a=${STEP(n)}.querySelector('.try-code'); a.focus(); a.value=${JSON.stringify(text)}; a.dispatchEvent(new Event('input')); return true; })()`;
  const checkStep = (n) => `${STEP(n)}.querySelector('.tests-run').click(); true`;
  const marks = (n) => `[...${STEP(n)}.querySelectorAll('.test-line')].map(li => li.querySelector('.tests-mark').textContent)`;
  const closeCard = "(function(){ var b=document.querySelector('.hint-panel:not([hidden]) .hint-close'); if(b) b.click(); return true; })()";

  const s = await open(cfg.student, cfg.page);
  out.boxes = await s("document.querySelectorAll('.try-step .try-code').length");
  out.cards = await s("document.querySelectorAll('.try-step .tests-card[data-try] .tests-run').length");
  out.noBubble = await s("!document.querySelector('.editor-tip')");
  out.expectBig = await s("(function(){ var p=[...document.querySelectorAll('.pop-box p')].find(p=>/should print/.test(p.textContent)); return !!p && p.classList.contains('says-expect') && parseFloat(getComputedStyle(p).fontSize) > parseFloat(getComputedStyle(p.parentNode).fontSize); })()");
  // The code to type, in the editor's colors (Dec 2026), its text unchanged.
  out.typeThis = await s(`(function(){ var c=[...document.querySelectorAll('.pop-box p > code')].find(c => /hay/.test(c.textContent) && c.parentNode.textContent.trim() === c.textContent.trim());
    if (!c) return null; var str=c.querySelector('.hi-string'), b=c.querySelector('.hi-builtin');
    return { text: c.textContent, builtin: b && b.textContent, colored: !!str && getComputedStyle(str).color !== getComputedStyle(c).color,
             expect: [...document.querySelectorAll('.says-expect code')].some(e => e.classList.contains('hi-code')),
             inSentence: [...document.querySelectorAll('.pop-box p code')].filter(e => /crop/.test(e.textContent)).every(e => e.querySelector('.hi-string, .hi-builtin')) }; })()`);
  // Python has to be up in the page before a check can run.
  await until(s, "(function(){ var c=document.querySelector('.try-step .tests-run'); return c && !c.hidden; })()", 20000);

  // ▶ Run, before any check: what the box prints, under it, and nothing checked.
  out.empty = await s(`${STEP(0)}.querySelector('.try-out').textContent`);
  await s(type(0, 'print("hay" + "ride")'));
  await s(`${STEP(0)}.querySelector('.try-run').click(); true`);
  await until(s, `/hayride/.test(${STEP(0)}.querySelector('.try-out').textContent)`, 60000);
  out.ran = { shown: await s(`${STEP(0)}.querySelector('.try-out').textContent`), marks: await s(marks(0)) };
  await s(type(0, ''));
  // Paste is refused: typing it is the exercise.
  out.pasteRefused = await s(`(function(){ var a=${STEP(0)}.querySelector('.try-code'); var e=new Event('paste',{bubbles:true,cancelable:true}); a.dispatchEvent(e); return e.defaultPrevented; })()`);

  // Typed for real, key by key (Dec 2026, the teacher: code colors and automatic
  // indentation): the editor's colors, and Enter after a colon indents the next line.
  const CMX = `${STEP(0)}.querySelector('.CodeMirror').CodeMirror`;
  out.cm = await s(`!!${STEP(0)}.querySelector('.CodeMirror.try-cm')`);
  if (out.cm) {
    await s(`${CMX}.focus(); true`);
    await send("Input.insertText", { text: "for n in range(3):" }, s.S);
    for (const type of ["rawKeyDown", "char", "keyUp"]) {
      await send("Input.dispatchKeyEvent", { type, key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13, text: type === "char" ? "\r" : undefined }, s.S);
    }
    await send("Input.insertText", { text: "print(n)" }, s.S);
    await sleep(200);
    await s(`${STEP(0)}.scrollIntoView({block: 'center'}); true`); await s.shot("try-colors");
    out.placeholder = await s(`getComputedStyle(${STEP(1)}.querySelector('.CodeMirror-line'), '::after').content`);
    out.typedReal = { value: await s(`${STEP(0)}.querySelector('.try-code').value`),
      keyword: await s(`[...${STEP(0)}.querySelectorAll('.CodeMirror .cm-keyword')].map(e => e.textContent)`),
      theme: await s(`${CMX}.getOption('theme') === document.querySelector('.CodeMirror:not(.try-cm)').CodeMirror.getOption('theme')`),
      pasted: await s(`(function(){ ${CMX}.replaceSelection('PASTED', null, 'paste'); return ${STEP(0)}.querySelector('.try-code').value.indexOf('PASTED') >= 0; })()`) };
    /* Copy and paste WITHIN the box (Dec 2026, the teacher): what was
       copied from this box goes back in; the slide's code, or another
       box's, doesn't. The copy event is what code_box.js listens for. */
    const COPY = (sel) => `(function(){ var e=new Event('copy',{bubbles:true,cancelable:true}); ${sel}.dispatchEvent(e); return true; })()`;
    const PASTE = (cm, text) => `(function(){ var before=${cm}.getValue(); ${cm}.execCommand('goDocEnd'); ${cm}.replaceSelection(${JSON.stringify(text)}, null, 'paste'); return ${cm}.getValue() !== before; })()`;
    await s(`${CMX}.setSelection({line: 1, ch: 4}, {line: 1, ch: 12}); true`);
    await s(COPY(`${CMX}.getInputField()`));
    await s(`${CMX}.execCommand('goDocEnd'); ${CMX}.replaceSelection('\\n', null, '+input'); true`);
    out.own = { back: await s(PASTE(CMX, "print(n)")) };
    const SELFOR = `${CMX}.setSelection({line: 0, ch: 0}, {line: 0, ch: 3}); true`;   // "for"
    await s(SELFOR); await s(COPY(`${CMX}.getInputField()`));
    out.own.other = await s(PASTE(CMX, "print(n)"));        // not what was copied last
    await s(SELFOR); await s(COPY(`${CMX}.getInputField()`));
    out.own.again = await s(PASTE(CMX, "for"));             // the control: that copy goes back in
    await s(SELFOR); await s(COPY(`${CMX}.getInputField()`));
    await s(COPY(`${STEP(0)}.closest('.slide-body, .notes-body, body').querySelector('.pop-box code, .pop-box pre')`));
    out.own.afterSlide = await s(PASTE(CMX, "for"));        // the slide's code was copied since
    const CM1 = `${STEP(1)}.querySelector('.CodeMirror').CodeMirror`;
    if (await s(`!!${STEP(1)}.querySelector('.CodeMirror')`)) {
      await s(SELFOR); await s(COPY(`${CMX}.getInputField()`));
      out.own.otherBox = await s(PASTE(CM1, "for"));        // copied in box 0, pasted into box 1
      await s(`${CM1}.setValue(''); true`);
    }
    out.own.value = await s(`${STEP(0)}.querySelector('.try-code').value`);
    await s(type(0, ''));
    out.typedReal.cleared = await s(`${CMX}.getValue()`);
  }

  // Wrong (glued without +): the step's own card fails, and the hint card comes up.
  await s(type(0, 'print("hay" "ride")'));
  for (let k = 0; k < 90; k++) {           // the first check waits for Python to load
    await s(checkStep(0));
    if (await until(s, `${marks(0)}.some(m => m === '✗' || m === '✓')`, 3000)) break;
  }
  out.wrongMarks = await s(marks(0));
  await until(s, "!!document.querySelector('.hint-panel:not([hidden])')");
  out.wrongCard = await s(PANEL);
  out.wrongOutput = await until(s, `/hayride/.test(${STEP(0)}.querySelector('.try-out').textContent)`, 60000)
    && await s(`${STEP(0)}.querySelector('.try-out').textContent`);
  await s.shot("1-wrong");
  await s("document.querySelector('.hint-panel .hint-go').click(); true");
  await until(s, "document.querySelectorAll('.hint-panel .hint-text').length === 1");
  out.hint1 = await s(PANEL);
  out.copyRefused = await s("(function(){ var e=new Event('copy',{bubbles:true,cancelable:true}); document.querySelector('.hint-panel .hint-text').dispatchEvent(e); return e.defaultPrevented; })()");
  await s(closeCard);
  // The plain card on the next slide is another test called "Uses +": untouched.
  out.mainCardUntouched = await s("[...document.querySelectorAll('.tests-card:not([data-try]) .tests-mark')].every(m => m.textContent === '○')");

  // Right: passes, the Great Job card, and its output under the box.
  await s(type(0, 'print("hay" + "ride")'));
  await s(`${STEP(0)}.querySelector('.try-out').textContent = ''; true`);
  await s(checkStep(0));
  await until(s, `${marks(0)}.every(m => m === '✓')`, 20000);
  out.rightMarks = await s(marks(0));
  out.passed = await s(`${STEP(0)}.querySelector('.tests-card').hasAttribute('data-passed')`);
  await until(s, "!!document.querySelector('.hint-panel.is-pass:not([hidden])')");
  out.rightCard = await s(PANEL);
  await until(s, `/hayride/.test(${STEP(0)}.querySelector('.try-out').textContent)`, 30000);
  out.rightOutput = await s(`${STEP(0)}.querySelector('.try-out').textContent`);
  await s.shot("2-right");
  await s(closeCard);

  // The next box starts with the code so far, to type under.
  await s(`${STEP(1)}.querySelector('.try-code').focus(); true`);
  out.prefill = await s(`${STEP(1)}.querySelector('.try-code').value`);
  await s(type(1, 'print("hay" + "ride")\ncrop = "pump" + "kin"\nprint(crop)'));
  await s(checkStep(1));
  await until(s, `${marks(1)}.every(m => m === '✓')`, 20000);
  out.secondMarks = await s(marks(1));
  await until(s, `/pumpkin/.test(${STEP(1)}.querySelector('.try-out').textContent)`, 30000);
  out.secondOutput = await s(`${STEP(1)}.querySelector('.try-out').textContent`);
  out.mainStillUntouched = await s("[...document.querySelectorAll('.tests-card:not([data-try]) .tests-mark')].every(m => m.textContent === '○')");

  // A reload keeps what was typed.
  const r = await open(cfg.student, cfg.page);
  out.kept = await r(`${STEP(1)}.querySelector('.try-code').value`);
  // A Try It split over slides: the first box on the next slide starts from
  // the box last typed in. (The steps before are taken off the page, as an
  // earlier slide's are.)
  await r(`${STEP(0)}.remove(); ${STEP(0)}.remove(); ${STEP(0)}.querySelector('.try-code').focus(); true`);
  out.nextSlide = await r(`${STEP(0)}.querySelector('.try-code').value`);
  // v14: each step on its own slide.
  const NEXT = "(function(){ var b=[...document.querySelectorAll('.slide-nav .slide-btn')].find(b=>b.textContent.trim()==='▶'); b.click(); return true; })()";
  const PREV = "(function(){ var b=[...document.querySelectorAll('.slide-nav .slide-btn')].find(b=>b.textContent.trim()==='◀'); b.click(); return true; })()";
  const BOX = "document.querySelector('.try-step .try-code')";
  const v = await open(cfg.student, cfg.v14), o = out.v14 = {};
  await v(`${BOX}.focus(); true`);
  o.firstFresh = await v(`${BOX}.value`);
  await v(`(function(){ var a=${BOX}; a.value='print("hay" + "ride")'; a.dispatchEvent(new Event('input')); return 1; })()`);
  await v(NEXT); await sleep(600);
  await v(`${BOX}.focus(); true`);
  o.second = await v(`${BOX}.value`);
  await v(`(function(){ var a=${BOX}; a.value=a.value + 'crop = "pump" + "kin"\\nprint(crop)'; a.dispatchEvent(new Event('input')); return 1; })()`);
  // Back to step 1 and type there: now the box last typed in is step 1's.
  await v(PREV); await sleep(600);
  await v(`(function(){ var a=${BOX}; a.value=a.value + '\\n# BACK'; a.dispatchEvent(new Event('input')); return 1; })()`);
  await v(NEXT); await sleep(400); await v(NEXT); await sleep(600);
  await v(`${BOX}.focus(); true`);
  o.third = await v(`${BOX}.value`);
  // Turtle: a box's drawing, and a drawing to match.
  {
    const t = out.turtle = {};
    let w = await open(cfg.student, cfg.turtle);
    const OUT = "document.querySelector('.try-step .try-out')", RUN = "document.querySelector('.try-step .try-run').click(); true";
    const T = "import turtle\nt = turtle.Turtle()\n";
    const PZ = "document.querySelector('.puzzle')", SAY = `${PZ}.querySelector('.puzzle-say').textContent`;
    const putPz = (code) => `(function(){ var a=${PZ}.querySelector('.puzzle-code'); a.value=${JSON.stringify("@")}; a.value=CODE; a.dispatchEvent(new Event('input')); ${PZ}.querySelector('.puzzle-run').click(); return 1; })()`.replace("CODE", () => JSON.stringify(code));
    await until(w, `${PZ}.querySelectorAll('.pz-turtle-fig:not(.is-mine) .pz-turtle-art line').length === 4`, 60000);
    t.target = await w(`${PZ}.querySelectorAll('.pz-turtle-fig:not(.is-mine) .pz-turtle-art line').length`);
    t.note = await w(`${PZ}.querySelector('.pz-turtle-note').textContent`);
    await until(w, "(function(){ var c=document.querySelector('.try-step .tests-run'); return c && !c.hidden; })()", 30000);
    await w(type(0, T + "t.forward(80)\nt.left(90)\nt.forward(50)"));
    await w(RUN); await until(w, `${OUT}.querySelectorAll('.pz-turtle-art line').length === 2`, 30000); await sleep(1500);
    t.lines = await w(`${OUT}.querySelectorAll('.pz-turtle-art line').length`); t.out = await w(`${OUT}.textContent`);
    await w.shot("turtle-try");
    for (let k = 0; k < 40; k++) { await w(checkStep(0)); if (await until(w, "document.querySelector('.try-step .tests-card').hasAttribute('data-passed')", 2500)) break; }
    t.passed = await w("document.querySelector('.try-step .tests-card').hasAttribute('data-passed')");
    t.card = await w("document.querySelectorAll('.try-step .pz-turtle-target .pz-turtle-art line').length");
    t.leak = await w("/draw: /.test(document.documentElement.innerHTML)");
    await w(closeCard); await sleep(500);
    await w.shot("turtle-card");
    await w(type(0, T + "t.forward(80)\nt.right(90)\nt.forward(50)")); await w(checkStep(0));
    await until(w, "/flipped/.test(document.querySelector('.try-step .tests-card').textContent)", 15000);
    t.why = await w("[...document.querySelectorAll('.try-step .tests-why')].map(e => e.textContent).join(' ')");
    await w(closeCard); await sleep(2500);
    await w(type(0, T + "t.forward(80)\nprint('done')"));
    await w(RUN); await sleep(300); await until(w, `/done/.test(${OUT}.textContent)`, 30000); await sleep(1200);
    t.both = await w(`${OUT}.textContent`); t.bothLines = await w(`${OUT}.querySelectorAll('.pz-turtle-art line').length`);
    await w(type(0, "print('plain')"));
    await w(RUN); await sleep(300); await until(w, `/plain/.test(${OUT}.textContent)`, 30000);
    t.plain = await w(`${OUT}.querySelectorAll('.pz-turtle-page').length`);
    for (let k = 0; k < 2; k++) { await w("document.querySelector('.snippet .snippet-run').click(); true"); await sleep(400); await until(w, "!document.querySelector('.snippet .snippet-run').disabled && document.querySelectorAll('.snippet .pz-turtle-art line').length > 10", 30000); await sleep(3500); }
    t.runLines = await w("document.querySelectorAll('.snippet .pz-turtle-art line').length"); t.runPages = await w("document.querySelectorAll('.snippet .pz-turtle-page').length");
    await w(putPz(T + "for i in range(4):\n    t.forward(100)\n    t.left(80)"));
    await until(w, `/leaves/.test(${SAY})`, 30000);
    t.wrong = await w(SAY); t.bad = await w(`${PZ}.querySelectorAll('.is-mine .is-bad').length`);
    await w(`${PZ}.scrollIntoView(); true`); await w.shot("turtle-wrong");
    await w(putPz(T + "for i in range(4):\n    t.forward(100)\n    t.left(90)"));
    await until(w, `/Solved/.test(${SAY})`, 30000); t.right = await w(SAY);
    await w.shot("turtle-right");
    w = await open(cfg.student, cfg.turtle); await until(w, `!!${PZ}`); 
    t.again = await w(`${PZ}.querySelectorAll('.pz-turtle-fig:not(.is-mine) .pz-turtle-art line').length`);
  }
  // v21: a guess before the step (notes.js enhanceGuesses).
  {
    const g = out.guess = {};
    const LOOK = `(function(){ var b=document.querySelector('.try-guess'), s=document.querySelector('.try-step'), x=[...document.querySelectorAll('.pop-box p')].find(p=>/should print/.test(p.textContent));
      var vis=function(n){ return !!n && n.getClientRects().length>0; }, words=function(sel){ return b ? [...b.querySelectorAll(sel)].map(c=>c.textContent.trim()) : null; };
      return { q: (words('.scene-guess-q')||[])[0], choices: words('.scene-guess-choice'), struck: words('.scene-guess-choice.is-wrong'), marked: words('.scene-guess-choice.is-right'),
        said: (words('.scene-guess-said')||[])[0], guessed: !!b && b.hasAttribute('data-guessed'), expect: vis(x), step: vis(s), seen: document.body.innerText }; })()`;
    const pick = (t) => `[...document.querySelectorAll('.try-guess .scene-guess-choice')].find(c=>c.textContent.trim()===${JSON.stringify(t)}).click(); true`;
    const HINT = "(document.querySelector('.reveal-hint')||{}).textContent";
    const PLAY = "(function(){ var b=[...document.querySelectorAll('button')].find(b=>/^▶ Play/.test(b.textContent)&&b.getClientRects().length); if(b) b.click(); return !!b; })()";
    const start = async (page) => { const w = await open(cfg.student, page); await until(w, "[...document.querySelectorAll('button')].some(b=>/^▶ Play/.test(b.textContent)&&b.getClientRects().length)"); return w; };
    let w = await start(cfg.guess);
    await w(PLAY); await until(w, "!!document.querySelector('.try-guess')"); await sleep(3500);
    g.start = await w(LOOK); g.held = await w(HINT);
    await w.shot("guess-1");
    await w(pick("False")); g.wrong = await w(LOOK);
    await w.shot("guess-2");
    await w(pick("True")); await sleep(200); g.right = await w(LOOK); g.heldAfter = await w(HINT);
    await w.shot("guess-3");
    w = await open(cfg.student, cfg.guess); await until(w, "!!document.querySelector('.try-guess')"); await sleep(400);
    g.kept = await w(LOOK);
    w = await start(cfg.guess2);
    await w(PLAY); await until(w, "!!document.querySelector('.try-guess')"); await sleep(3000);
    await w(PLAY); await until(w, "!!document.querySelector('.try-step')"); await sleep(1500);
    g.two = await w(LOOK);
    await w(pick("True")); await sleep(200); g.three = await w(LOOK);
    await w(NEXT); await sleep(500); await w(PLAY); await until(w, "/5 == 6/.test(document.body.innerText) && !!document.querySelector('.try-guess')"); await sleep(3000);
    g.again = await w(LOOK);
    await w(PLAY); await until(w, "!!document.querySelector('.try-step')"); await sleep(2500);
    await w(NEXT); await sleep(500); await w(PLAY); await until(w, "!!document.querySelector('.scene-bad')"); await sleep(2500);
    g.bad = await w(LOOK);
  }
  // The directions beside the box; a held box shows the code so far.
  {
    const pr = out.pair = {};
    const w = await open(cfg.student, cfg.pair);
    const NX = "(function(){ var b=[...document.querySelectorAll('.slide-nav .slide-btn')].find(b=>b.textContent.trim()==='▶'); b.click(); return true; })()";
    await w(NX); await sleep(700);
    const B = "document.querySelector('.try-step .try-code')";
    await w(`${B}.focus(); true`);
    await w(`(function(){ var a=${B}; a.value='print("a")'; a.dispatchEvent(new Event('input')); return 1; })()`);
    pr.paired = await w("(function(){ var g=document.querySelector('.try-pair-grid'); return !!g && !!g.querySelector(':scope > .pop-box') && !!g.querySelector(':scope > .try-step'); })()");
    pr.side = await w("(function(){ var g=document.querySelector('.try-pair-grid'); if(!g) return null; var p=g.querySelector('.pop-box').getBoundingClientRect(), t=g.querySelector('.try-step').getBoundingClientRect(); return t.left >= p.right - 1 && Math.abs(t.top - p.top) < 40; })()");
    pr.sticky = await w("getComputedStyle(document.querySelector('.try-pair-grid > .pop-box')).position");
    await w(NX); await sleep(900);
    const S2 = "document.querySelector('.try-step')";
    pr.heldValue = await w(`${S2}.querySelector('.try-code').value`);
    pr.heldShown = await w(`${S2}.getClientRects().length > 0 && ${S2}.classList.contains('guess-hold')`);
    pr.heldReadOnly = await w(`${S2}.querySelector('.try-code').readOnly && (!${S2}.querySelector('.try-code')._cm || ${S2}.querySelector('.try-code')._cm.getOption('readOnly') === 'nocursor')`);
    pr.heldCard = await w(`${S2}.querySelector('.tests-card').getClientRects().length > 0`);
    pr.heldRun = await w(`${S2}.querySelector('.try-run').getClientRects().length > 0`);
    await w("(function(){ var b=[...document.querySelectorAll('.scene-guess-choice')].find(x=>x.textContent.trim()==='b'); b.click(); return 1; })()");
    await sleep(500);
    pr.openReadOnly = await w(`${S2}.querySelector('.try-code').readOnly`);
    pr.openCard = await w(`${S2}.querySelector('.tests-card').getClientRects().length > 0`);
    pr.openRun = await w(`${S2}.querySelector('.try-run').getClientRects().length > 0`);
    await w.shot("pair");
  }
  // A box reading the project's data file.
  {
    const dd = out.data = {};
    const w = await open(cfg.student, cfg.data);
    await w("document.querySelector('.try-step .try-code').focus(); true");
    await w("(function(){ var a=document.querySelector('.try-step .try-code'); a.setRangeText('print(len(rows))', a.selectionStart, a.selectionEnd, 'end'); a.dispatchEvent(new Event('input')); return 1; })()");
    for (let k = 0; k < 120; k++) { if (await w("(function(){ var b=document.querySelector('.try-step .tests-run'); return b && !b.hidden && !b.disabled; })()")) break; await sleep(500); }
    // The first check waits for Python to load: press until it answers.
    for (let k = 0; k < 90; k++) {
      await w("document.querySelector('.try-step .tests-run').click(); true");
      let got = false;
      for (let j = 0; j < 10; j++) { await sleep(300); if (await w("/[✓✗]/.test([...document.querySelectorAll('.try-step .tests-mark')].map(m=>m.textContent).join(''))")) { got = true; break; } }
      if (got) break;
    }
    dd.marks = await w("[...document.querySelectorAll('.try-step .tests-mark')].map(m=>m.textContent).join('')");
    for (let k = 0; k < 150; k++) { if (await w("/Output/.test((document.querySelector('.try-step .try-out')||{}).textContent||'') && !/Running/.test(document.querySelector('.try-step .try-out').textContent)")) break; await sleep(300); }
    dd.out = await w("(document.querySelector('.try-step .try-out')||{}).textContent || ''");
  }
} catch (e) {
  out.error = String(e && e.stack || e);
} finally {
  chrome.kill();
  try { fs.rmSync(prof, { recursive: true, force: true }); } catch (e) { /* still closing */ }
}
console.log(JSON.stringify(out));
process.exit(0);
