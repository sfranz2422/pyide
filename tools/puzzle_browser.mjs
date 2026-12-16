// Driven by tools/test_puzzle.py: a ```puzzle on a locked slide in a
// student's own editor, in Chrome, its program run by the real Python in
// the snippet worker, answered question by question.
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
const prof = fs.mkdtempSync(path.join(os.tmpdir(), "puzzle-"));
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
  const ev = async (e) => (await send("Runtime.evaluate", { expression: e, returnByValue: true, awaitPromise: true }, S)).result?.value;
  const until = async (expr, ms) => { for (let k = 0; k < (ms || 8000) / 100; k++) { if (await ev(expr)) return true; await sleep(100); } return false; };
  const shot = async (name) => {
    if (!process.env.PUZZLE_SHOT) return;
    const r = await send("Page.captureScreenshot", { format: "png" }, S);
    fs.writeFileSync(path.join(process.env.PUZZLE_SHOT, name + ".png"), Buffer.from(r.data, "base64"));
  };
  async function open() {
    await send("Page.navigate", { url: cfg.base + cfg.page }, S);
    await sleep(500);
    await until("!!document.querySelector('.puzzle')", 15000);
  }

  // ▶ found by its arrow: the bar ends with notes.js's Read to me now.
  const HELD = "[...document.querySelectorAll('.slide-nav .slide-btn')].find(b => b.textContent.trim() === '▶').disabled";
  const ROBOT = "(function(){ var r=document.querySelector('.puzzle-robot'); return {r: r.style.getPropertyValue('--r'), c: r.style.getPropertyValue('--c')}; })()";
  const SAY = "document.querySelector('.puzzle-say').textContent";
  const OPEN_ASK = "document.querySelector('.puzzle-answer:not([disabled])')";
  const ENDED = "(function(){ var s=document.querySelector('.puzzle-say'); return !document.querySelector('.puzzle-answer:not([disabled])') && /is-(solved|not)/.test(s.className); })()";
  const write = (code) => ev(`(function(){ var a=document.querySelector('.puzzle-code'); a.value=${JSON.stringify(code)}; a.dispatchEvent(new Event('input')); return true; })()`);
  const runIt = () => ev("document.querySelector('.puzzle-run').click(); true");
  // Answers the open question; resolves what the robot said at once (a bump
  // is said before the run goes on, and the verdict replaces it after).
  const answer = (a) => ev(`(function(){ var i=${OPEN_ASK}; i.value=${JSON.stringify(a)};
    i.dispatchEvent(new KeyboardEvent('keydown', {key: 'Enter', bubbles: true, cancelable: true}));
    return document.querySelector('.puzzle-say').textContent; })()`);
  const ask = async () => { if (!(await until(OPEN_ASK, 30000))) throw new Error("no question came: " + await ev("document.querySelector('.puzzle-screen').textContent")); };

  await open();
  out.board = await ev("({cells: document.querySelectorAll('.puzzle-cell').length, walls: document.querySelectorAll('.puzzle-cell.is-wall').length, gems: document.querySelectorAll('.puzzle-gem').length, robots: document.querySelectorAll('.puzzle-robot').length, box: !!document.querySelector('.puzzle textarea')})");
  out.heldBefore = await ev(HELD);
  out.pasteRefused = await ev("(function(){ var a=document.querySelector('.puzzle-code'); var e=new Event('paste',{bubbles:true,cancelable:true}); a.dispatchEvent(e); return e.defaultPrevented; })()");
  out.dropRefused = await ev("(function(){ var a=document.querySelector('.puzzle-code'); var e=new Event('drop',{bubbles:true,cancelable:true}); a.dispatchEvent(e); return e.defaultPrevented; })()");

  // Typed for real, key by key (Dec 2026, the teacher: the editor's colors and
  // automatic indenting in the puzzle boxes too, as in a Try It box).
  const PCM = "document.querySelector('.puzzle .CodeMirror').CodeMirror";
  out.pcm = await ev("!!document.querySelector('.puzzle .CodeMirror.try-cm')");
  if (out.pcm) {
    await write("");
    await ev(`${PCM}.focus(); true`);
    await send("Input.insertText", { text: "for n in range(2):" }, S);
    for (const type of ["rawKeyDown", "char", "keyUp"]) {
      await send("Input.dispatchKeyEvent", { type, key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13, text: type === "char" ? "\r" : undefined }, S);
    }
    await send("Input.insertText", { text: "print(n)" }, S);
    await sleep(200);
    out.ptyped = { value: await ev("document.querySelector('.puzzle-code').value"),
      keyword: await ev("[...document.querySelectorAll('.puzzle .CodeMirror .cm-keyword')].map(e => e.textContent)"),
      pasted: await ev(`(function(){ ${PCM}.replaceSelection('PASTED', null, 'paste'); return document.querySelector('.puzzle-code').value.indexOf('PASTED') >= 0; })()`) };
    await write("");
    out.ptyped.placeholder = await ev("getComputedStyle(document.querySelector('.puzzle .CodeMirror-line'), '::after').content");
    out.ptyped.cleared = await ev(`${PCM}.getValue()`);
  }

  // Two questions: one answered, then the second, then it ends short.
  await write('print("Robot ready!")\ninput("Which way? ")\ninput("Which way? ")\n');
  await runIt();
  await ask();
  out.firstAsk = await ev("(function(){ var s=document.querySelector('.puzzle-screen'), q=s.querySelector('.puzzle-ask'); return {text: s.textContent.replace('Output:\\n','').replace(q.textContent,'').trim(), prompt: q.textContent}; })()");
  await shot("1-asking");
  await answer("down");
  await sleep(200);
  await ask();
  out.afterDown = Object.assign(await ev(ROBOT), await ev("({asks: document.querySelectorAll('.puzzle-ask').length, echo: document.querySelector('.puzzle-screen').textContent.indexOf('Which way? down') >= 0})"));
  await answer("right");
  await until(ENDED, 30000);
  out.short = { solved: await ev("document.querySelector('.puzzle').hasAttribute('data-solved')"), say: await ev(SAY) };
  out.heldShort = await ev(HELD);
  await shot("2-short");

  // A wall.
  await write('input("Which way? ")\n');
  await runIt();
  await ask();
  const bumpSay = await answer("right");
  out.bump = Object.assign(await ev(ROBOT), { say: /wall/i.test(bumpSay) });
  await until(ENDED, 30000);

  // A question the robot doesn't listen to.
  await write('input("Where to? ")\n');
  await runIt();
  await ask();
  const deafSay = await answer("down");
  out.deaf = Object.assign(await ev(ROBOT), { say: deafSay.indexOf("Which way?") >= 0 });
  await until(ENDED, 30000);

  // No space after the question.
  await write('input("Which way?")\n');
  await runIt();
  await ask();
  await answer("down");
  await until(ENDED, 30000);
  out.squash = /squashed/.test(await ev(SAY));

  // An error after the last question.
  await write('input("Which way? ")\nprint(x)\n');
  await runIt();
  await ask();
  await answer("down");
  await until(ENDED, 30000);
  out.error1 = { err: await ev("!!document.querySelector('.puzzle-screen .try-out-err')"), solved: await ev("document.querySelector('.puzzle').hasAttribute('data-solved')") };

  // Solved: down, right, right, up.
  await write('print("Robot ready!")\ninput("Which way? ")\ninput("Which way? ")\ninput("Which way? ")\ninput("Which way? ")\nprint("Got it!")\n');
  await runIt();
  for (const a of ["down", "right", "right", "up"]) { await ask(); await answer(a); await sleep(100); }
  await until(ENDED, 30000);
  out.solved = await ev("document.querySelector('.puzzle').hasAttribute('data-solved')");
  await sleep(200);
  out.heldAfter = await ev(HELD);
  await shot("3-solved");

  await open();
  out.kept = { code: await ev("document.querySelector('.puzzle-code').value.indexOf('Got it!') >= 0"),
               solved: await ev("document.querySelector('.puzzle').hasAttribute('data-solved')"),
               held: await ev(HELD) };
  // ---------------------------------------------------------- COMMANDS
  // A lesson that teaches robot.move("right"): its key (and empty box) write moves that way.
  await send("Page.navigate", { url: cfg.base + cfg.keymove }, S);
  await sleep(500);
  await until("document.querySelectorAll('.puzzle').length === 1", 15000);
  out.keyMove = await ev(`(function(){ var k=document.querySelector('.puzzle-key'), sd=document.querySelector('.puzzle-side'); var kr=k?k.getBoundingClientRect():{}, sr=sd.getBoundingClientRect();
    return {key: k ? k.textContent : '', ph: document.querySelector('.puzzle-code').placeholder, wide: document.body.classList.contains('notes-wide'),
            right: !!k && kr.left >= sr.right - 1 && kr.top < sr.bottom}; })()`);
  await send("Page.navigate", { url: cfg.base + cfg.robot }, S);
  await sleep(500);
  await until("document.querySelectorAll('.puzzle').length === 5", 15000);
  const rb = out.robot = {};
  const PZ = (n) => `document.querySelectorAll('.puzzle')[${n}]`;
  const runRobot = async (n, code) => {
    await ev(`(function(){ var w=${PZ(n)}, a=w.querySelector('.puzzle-code'); a.value=${JSON.stringify(code)}; a.dispatchEvent(new Event('input')); w.querySelector('.puzzle-run').click(); return true; })()`);
    await until(`/is-(solved|not)/.test(${PZ(n)}.querySelector('.puzzle-say').className)`, 40000);
    return ev(`({solved: ${PZ(n)}.hasAttribute('data-solved'), say: ${PZ(n)}.querySelector('.puzzle-say').textContent})`);
  };
  rb.limitShown = await ev(`/At most 2 lines/.test(${PZ(0)}.textContent)`);
  // The robot's key: on the right of the box, the moves as the class learned them, only what the board has.
  rb.key = await ev(`(function(){ var w=${PZ(0)}, k=w.querySelector('.puzzle-key'), sd=w.querySelector('.puzzle-side'); if (!k) return null;
    var kr=k.getBoundingClientRect(), sr=sd.getBoundingClientRect();
    return {under: kr.top >= sr.bottom - 1, text: k.textContent,
            chartKey: !!${PZ(3)}.querySelector('.puzzle-key'), jsText: (${PZ(2)}.querySelector('.puzzle-key')||{}).textContent || ''}; })()`);
  // Over the limit first (a solved puzzle stays solved), then the loop.
  rb.long = await runRobot(0, "robot.right()\nrobot.right()\nrobot.right()\nrobot.right()\n");
  const loop = await runRobot(0, "for i in range(4):\n    robot.right()\n");
  rb.loop = { solved: loop.solved, c: await ev(`${PZ(0)}.querySelector('.puzzle-robot').style.getPropertyValue('--c')`),
              gotGem: await ev(`${PZ(0)}.querySelector('.puzzle-gem').classList.contains('is-got')`) };
  await shot("4-robot-loop");
  // The robot's answers and its steps, straight from the worker.
  const drive = (code, grid) => ev(`IDESnippets.drive(${JSON.stringify(code)}, {grid: ${JSON.stringify(grid)}, at: [0, 0]})`);
  const g1 = [["R", ".", "#", "G"]];
  const q = await drive('print(robot.is_wall("right"), robot.is_wall("up"), robot.sees_gem("right"), robot.gems_left())', g1);
  rb.query = { text: q.text, error: q.error };
  const bmp = await drive("robot.left()\nrobot.right(4)", [["R", ".", ".", ".", "G"]]);
  rb.bump = { first: bmp.trace.events[0], n: bmp.trace.events.length, left: bmp.trace.left };
  const er = await drive("robot.right()\nrobot.jump()", g1);
  rb.error = { error: er.error, n: er.trace && er.trace.events.length };
  rb.badWay = { error: (await drive('robot.move("sideways")', g1)).error };
  const t0 = Date.now();
  const fv = await drive("while True:\n    robot.left()", g1);
  rb.forever = { error: fv.error, ms: Date.now() - t0 };
  // Objects: follow, and commands: follow.
  const only = (code, grid) => ev(`IDESnippets.drive(${JSON.stringify(code)}, {grid: ${JSON.stringify(grid)}, at: [0, 0], only: ["follow"]})`);
  const ORDER = "class Order:\n    def __init__(self, way, steps):\n        self.way = way\n        self.steps = steps\n";
  const fok = await only(ORDER + 'trip = Order("right", 3)\nrobot.follow(trip)', [["R", ".", ".", "G"]]);
  rb.follow = { ok: { left: fok.trace && fok.trace.left, error: fok.error },
                refused: (await only("robot.right()", [["R", "G"]])).error,
                noAttr: (await only("robot.follow(3)", [["R", "G"]])).error };
  // JavaScript (lang: js): the third puzzle.
  const runJs = async (code) => {
    const r = await runRobot(2, code);
    return Object.assign(r, { screen: await ev(`${PZ(2)}.querySelector('.puzzle-screen').textContent`) });
  };
  rb.js = {};
  rb.js.noScript = await runJs("let steps = 4;\nrobot.right(steps);\n");
  rb.js.ask = await runJs('<script>\nconsole.log(robot.isWall("up"), robot.seesGem("left"), robot.gemsLeft());\nalert("Hi");\n</script>');
  rb.js.forever = await runJs("<script>while (true) {}</script>");
  rb.js.typo = await runJs("<script>robot.right(4;</script>");
  rb.js.solved = await runJs('<h1>Robot run</h1>\n<p>Go!</p>\n<script>\n    let steps = 4;\n    robot.right(steps);\n    console.log("got it");\n</script>');
  await shot("6-robot-js");
  // Charts: the fourth (bars) and fifth (a line) puzzles, real pandas and matplotlib.
  const runChart = async (n, code) => {
    const r = await runRobot(n, code);
    return Object.assign(r, { screen: await ev(`${PZ(n)}.querySelector('.puzzle-screen').hidden ? '' : ${PZ(n)}.querySelector('.puzzle-screen').textContent`),
                              img: await ev(`!${PZ(n)}.querySelector('.puzzle-mine').hidden && ${PZ(n)}.querySelector('.puzzle-mine-img').src.startsWith('data:image/png')`) });
  };
  const PD = 'import pandas as pd\nimport matplotlib.pyplot as plt\n';
  // Before any chart run: this worker has never imported pandas. Its import is done before
  // the program's clock starts (snippet_worker.js PRELOAD), so the program finds it instant.
  rb.preload = await ev(`IDESnippets.run('import time\\nt = time.time()\\nimport pandas, matplotlib.pyplot\\nprint(round(time.time() - t, 2))')`);
  rb.chart = {};
  rb.chart.barOff = await runChart(3, PD + 'df = pd.DataFrame({"snack": ["Popcorn", "Nachos", "Pretzels"], "sold": [12, 8, 9]})\nplt.bar(df["snack"], df["sold"])\nplt.show()\n');
  rb.chart.bar = await runChart(3, PD + 'df = pd.DataFrame({"snack": ["Popcorn", "Nachos", "Pretzels"], "sold": [12, 7, 9]})\nplt.bar(df["snack"], df["sold"])\nplt.show()\n');
  await ev(`${PZ(3)}.scrollIntoView(); true`);
  await sleep(300);
  await shot("7-chart-bar");
  rb.chart.none = await runChart(3, 'print("no chart")\n');
  rb.chart.dfPlot = await runChart(3, PD + 'df = pd.DataFrame({"sold": [12, 7, 9]}, index=["Popcorn", "Nachos", "Pretzels"])\ndf["sold"].plot(kind="bar")\nplt.show()\n');
  rb.chart.swapped = await runChart(4, PD + 'df = pd.DataFrame({"year": [2011, 2012, 2013], "minutes": [103, 101, 99]})\nplt.plot(df["minutes"], df["year"])\nplt.show()\n');
  rb.chart.line = await runChart(4, PD + 'df = pd.DataFrame({"year": [2011, 2012, 2013], "minutes": [103, 101, 99]})\nplt.plot(df["year"], df["minutes"])\nplt.show()\n');
  await ev(`${PZ(4)}.scrollIntoView(); true`);
  await sleep(300);
  await shot("8-chart-line");
  // Two boards, one program.
  rb.memorised = await runRobot(1, "robot.right()\n");
  rb.ifSolved = (await runRobot(1, 'if robot.sees_gem("right"):\n    robot.right()\nelse:\n    robot.down()\n')).solved;
  await shot("5-robot-if");
  // ---------------------------------------------------------- MATCH
  await send("Page.navigate", { url: cfg.base + cfg.match }, S);
  await sleep(500);
  await until("document.querySelectorAll('.puzzle').length === 16", 15000);
  const runMatch = async (n, code) => {
    await ev(`(function(){ var w=document.querySelectorAll('.puzzle')[${n}]; w.removeAttribute('data-solved'); var a=w.querySelector('.puzzle-code'); a.value=${JSON.stringify(code)}; a.dispatchEvent(new Event('input')); w.querySelector('.puzzle-say').className='puzzle-say'; w.querySelector('.puzzle-run').click(); return true; })()`);
    await until(`/is-(solved|not)/.test(document.querySelectorAll('.puzzle')[${n}].querySelector('.puzzle-say').className)`, 60000);
    return ev(`({solved: document.querySelectorAll('.puzzle')[${n}].hasAttribute('data-solved'), say: document.querySelectorAll('.puzzle')[${n}].querySelector('.puzzle-say').textContent})`);
  };
  const mt = out.match = { page: {}, sql: {} };
  mt.page.css = await runMatch(0, "<style>\n  h1 { color: firebrick; text-align: center; }\n</style>\n<h1>Menu</h1>\n<ul>\n  <li>Tea</li>\n  <li>Cake</li>\n</ul>\n");
  await ev(`document.querySelectorAll('.puzzle')[0].scrollIntoView(); true`);
  await shot("9-match-page");
  mt.page.noColor = await runMatch(0, '<h1 style="text-align: center">Menu</h1>\n<ul><li>Tea</li><li>Cake</li></ul>');
  mt.page.missing = await runMatch(0, '<h1 style="color: firebrick; text-align: center">Menu</h1>\n<ul><li>Tea</li></ul>');
  mt.page.script = await runMatch(0, '<script>document.write(' + JSON.stringify('<h1 style="color: firebrick; text-align: center">Menu</h1><ul><li>Tea</li><li>Cake</li></ul>') + ')</script>');
  await until("document.querySelectorAll('.puzzle')[1].querySelectorAll('.puzzle-sql-data table').length === 1", 40000);
  mt.sql.panel = await ev("document.querySelectorAll('.puzzle')[1].querySelector('.puzzle-sql-data').textContent");
  mt.sql.tables = await ev("(function(){ var d=document.querySelectorAll('.puzzle')[1].querySelector('.puzzle-sql-data'); return [d.querySelector('.puzzle-table-name').textContent, d.querySelectorAll('table tr').length - 1]; })()");
  mt.sql.unordered = await runMatch(1, "SELECT name, price FROM snacks WHERE price >= 3;");
  mt.sql.typo = await runMatch(1, "SELECT nme FROM snacks;");
  // A first SELECT that isn't the answer: the LAST one is the result, as query.sql shows it.
  mt.sql.right = await runMatch(1, "SELECT * FROM snacks;\nSELECT name, price\nFROM snacks\nWHERE price >= 3\nORDER BY price DESC;");
  mt.sql.shown = await ev("!document.querySelectorAll('.puzzle')[1].querySelector('.puzzle-mine').hidden && document.querySelectorAll('.puzzle')[1].querySelectorAll('.puzzle-mine table tr').length === 3");
  await ev(`document.querySelectorAll('.puzzle')[1].scrollIntoView(); true`);
  await shot("10-match-sql");
  mt.sql.anyOrder = await runMatch(2, "SELECT name, price FROM snacks WHERE price < 4 ORDER BY name DESC;");
  // Objects: the fifth.
  const PET = "class Pet:\n    def __init__(self, name):\n        self.name = name\n        self.energy = 10\n";
  const ob = mt.objects = {};
  ob.targetCards = await ev("[...document.querySelectorAll('.puzzle')[4].querySelectorAll('.puzzle-fig:first-child .puzzle-obj-head')].map(h => h.textContent)");
  ob.short = await runMatch(4, PET + 'rex = Pet("Rex")\n');
  ob.short.diffRows = await ev("[...document.querySelectorAll('.puzzle')[4].querySelectorAll('.puzzle-mine .puzzle-obj-row.is-diff .puzzle-obj-attr')].map(e => e.textContent)");
  ob.error = await runMatch(4, PET + 'rex = Pet("Rex")\nrex.energy = rexx.energy - 4\n');
  ob.right = await runMatch(4, PET + 'rex = Pet("Rex")\nrex.energy = rex.energy - 4\ntom = Pet("Tom")\nprint("made two")\n');
  ob.right.screen = await ev("document.querySelectorAll('.puzzle')[4].querySelector('.puzzle-screen').textContent");
  await ev(`document.querySelectorAll('.puzzle')[4].scrollIntoView(); true`);
  await shot("12-objects");
  // Data: the sixth, with real pandas.
  const da = mt.data = {};
  da.drawn = await ev("(function(){ var t=document.querySelectorAll('.puzzle')[5].querySelector('.puzzle-fig'); return {tables: t.querySelectorAll('table').length, cells: t.querySelectorAll('.puzzle-list-cell').length, dictRows: t.querySelectorAll('.puzzle-dict .puzzle-obj-row').length}; })()");
  da.drawnText = await ev("document.querySelectorAll('.puzzle')[5].querySelector('.puzzle-fig').textContent");
  da.short = await runMatch(5, 'import pandas as pd\nsnacks = pd.DataFrame({"snack": ["Popcorn"], "sold": [12]})\nscores = [3, 4, 2]\nprices = {"tea": 2, "cake": 4}\n');
  da.shortDiff = await ev("[...document.querySelectorAll('.puzzle')[5].querySelectorAll('.puzzle-mine .puzzle-list-cell.is-diff .puzzle-list-i')].map(e => e.textContent)");
  da.blank = await runMatch(5, 'import pandas as pd\nsnacks = pd.DataFrame({"snack": ["Popcorn", _____], "sold": [12, 7]})\n');
  da.right = await runMatch(5, 'import pandas as pd\nsnacks = pd.DataFrame({"snack": ["Popcorn", "Nachos"], "sold": [12, 7]})\nscores = [3, 5, 2]\nprices = {"tea": 2, "cake": 4}\n');
  await ev(`document.querySelectorAll('.puzzle')[5].scrollIntoView(); true`);
  await shot("13-data");
  // Output: the seventh, real Python with input() answered.
  const op = mt.output = {};
  const O7 = "document.querySelectorAll('.puzzle')[6]";
  op.target = await ev(`[...${O7}.querySelectorAll('.puzzle-fig:first-child .puzzle-out-line')].map(l => l.textContent)`);
  op.cap = await ev(`${O7}.querySelector('.puzzle-fig:first-child .puzzle-cap').textContent`);
  const NT = 'name = input("Name? ")\nn = int(input("Tickets? "))\nprint(f"Hello, {name}!")\n';
  op.off = await runMatch(6, NT + 'print(f" Total:  ${n * 2}")\n');
  op.offMark = await ev(`(function(){ var r=${O7}.querySelector('.puzzle-mine .puzzle-out-line.is-diff'); var c=r && r.querySelector('.puzzle-out-char'); return r ? {line: r.querySelector('.puzzle-out-n').textContent, char: c ? c.textContent : null} : null; })()`);
  op.tooMany = await runMatch(6, NT + 'input("More? ")\n');
  op.right = await runMatch(6, NT + 'print(f"  Total:  ${n * 2}")\n');
  await ev(`${O7}.scrollIntoView(); true`);
  await shot("14-output");
  // Cases: the eighth.
  const cs = mt.cases = {};
  const C8 = "document.querySelectorAll('.puzzle')[7]";
  const MARKS = `[...${C8}.querySelectorAll('.puzzle-case-mark')].map(m => m.textContent).join('')`;
  cs.table = { head: await ev(`[...${C8}.querySelectorAll('.puzzle-cases th')].map(h => h.textContent)`), marks: await ev(MARKS) };
  cs.half = await runMatch(7, 'def grade(s):\n    return "A"\ns = int(input("Score? "))\nprint("You passed!")\n');
  cs.half.marks = await ev(MARKS);
  cs.both = await runMatch(7, 'def grade(s):\n    if s >= 90:\n        return "A"\n    return "C"\n\ndef greet(name):\n    print("Hello, " + name + "!")\n\ns = int(input("Score? "))\nif s >= 60:\n    print("You passed!")\nprint("Try again")\n\ndef tenth(n):\n    return n * 0.1\n');
  cs.both.marks = await ev(MARKS);
  cs.right = await runMatch(7, 'def grade(s):\n    if s >= 90:\n        return "A"\n    return "C"\n\ndef greet(name):\n    print("Hello, " + name + "!")\n\ns = int(input("Score? "))\nif s == 100:\n    print("Perfect " + str(s))\nelif s >= 60:\n    print("You passed!")\nelse:\n    print("Try again")\n\ndef tenth(n):\n    return n * 0.1\n');
  cs.right.marks = await ev(MARKS);
  await ev(`${C8}.scrollIntoView(); true`);
  await shot("15-cases");
  // Order: the ninth (fixed indents, an extra line) and tenth (indent: yes).
  const od = mt.order = {};
  const O9 = "document.querySelectorAll('.puzzle')[8]", O10 = "document.querySelectorAll('.puzzle')[9]";
  const state = (P) => ev(`({pool: ${P}.querySelectorAll('.puzzle-order-line').length, built: ${P}.querySelectorAll('.puzzle-order-row').length, typing: getComputedStyle(${P}.querySelector('.puzzle-code')).display !== 'none'})`);
  od.start = await state(O9);
  // Click lines in by their words, in the given order.
  const add = (P, text) => ev(`(function(){ var b=[...${P}.querySelectorAll('.puzzle-order-line')].find(x => x.textContent.trim() === ${JSON.stringify(text)}); if (!b) return false; b.click(); return true; })()`);
  const check = async (P) => {
    await ev(`(function(){ var w=${P}; w.removeAttribute('data-solved'); w.querySelector('.puzzle-say').className='puzzle-say'; w.querySelector('.puzzle-run').click(); return 1; })()`);
    await until(`/is-(solved|not)/.test(${P}.querySelector('.puzzle-say').className)`, 10000);
    return ev(`({solved: ${P}.hasAttribute('data-solved'), say: ${P}.querySelector('.puzzle-say').textContent})`);
  };
  await add(O9, 'name = input("Name? ")'); await add(O9, 'if name = "Ava":');
  od.withExtra = await check(O9);
  await ev(`${O9}.querySelectorAll('.puzzle-order-row')[1].querySelector('[aria-label="Take it out"]').click(); true`);
  for (const t of ['if name == "Ava":', 'print("Hi, Ava!")', 'else:', 'print("Who are you?")']) await add(O9, t);
  od.right = await check(O9);
  await until(`/Hi, Ava!/.test(${O9}.querySelector('.puzzle-screen').textContent)`, 60000);
  od.ran = await ev(`${O9}.querySelector('.puzzle-screen').textContent`);
  await ev(`${O9}.scrollIntoView(); true`);
  await shot("16-order");
  await send("Page.reload", {}, S);
  await sleep(800);
  await until("document.querySelectorAll('.puzzle').length === 16", 15000);
  od.kept = await ev(`${O9}.querySelectorAll('.puzzle-order-row').length`);
  await ev(`${O9}.querySelector('.puzzle-reset').click(); true`);
  od.over = await ev(`({pool: ${O9}.querySelectorAll('.puzzle-order-line').length, built: ${O9}.querySelectorAll('.puzzle-order-row').length})`);
  // indent: yes
  od.indent = { flat: await ev(`[...${O10}.querySelectorAll('.puzzle-order-line')].every(b => !/^ /.test(b.textContent))`) };
  for (const t of ["for i in range(2):", 'print("Hi")', 'print("Bye")']) await add(O10, t);
  await ev(`${O10}.querySelectorAll('.puzzle-order-row')[1].querySelector('[aria-label="More indent"]').click(); true`);
  od.indent.solved = (await check(O10)).solved;
  // Grid: the eleventh.
  const gr = mt.grid = {};
  const G11 = "document.querySelectorAll('.puzzle')[10]";
  gr.target = await ev(`({squares: ${G11}.querySelectorAll('.puzzle-fig:first-child .puzzle-grid-sq').length, coloured: ${G11}.querySelectorAll('.puzzle-fig:first-child .puzzle-grid-sq:not(.is-empty)').length})`);
  gr.top = await runMatch(10, 'for col in range(COLS):\n    paint(0, col, "red")\n');
  gr.topDiff = await ev(`${G11}.querySelectorAll('.puzzle-mine .puzzle-grid-sq.is-diff').length`);
  gr.off = await runMatch(10, 'paint(2, 0, "red")\n');
  gr.list = await runMatch(10, 'grid = [["red", "red", "red", "red"], [".", "blue", ".", "blue"]]\n');
  gr.loops = await runMatch(10, 'for col in range(COLS):\n    paint(0, col, "red")\nfor col in range(1, COLS, 2):\n    paint(1, col, "blue")\n');
  await ev(`${G11}.scrollIntoView(); true`);
  await shot("17-grid");
  // Trace: the twelfth.
  const tc = mt.trace = {};
  const T12 = "document.querySelectorAll('.puzzle')[11]";
  await until(`${T12}.querySelectorAll('.puzzle-trace-in').length === 6`, 60000);
  tc.drawn = await ev(`({lines: ${T12}.querySelectorAll('.puzzle-trace-code .puzzle-out-line').length, marked: (${T12}.querySelector('.is-after .puzzle-out-n')||{}).textContent,
    rows: ${T12}.querySelectorAll('.puzzle-trace-table tr').length - 1, cols: [...${T12}.querySelectorAll('.puzzle-trace-table th')].map(h => h.textContent),
    typing: getComputedStyle(${T12}.querySelector('.puzzle-code')).display !== 'none'})`);
  const fill = (vals) => ev(`(function(){ var ins=[...${T12}.querySelectorAll('.puzzle-trace-in')]; ${JSON.stringify(vals)}.forEach(function(v,i){ ins[i].value=v; ins[i].dispatchEvent(new Event('input')); }); return true; })()`);
  await fill(["2", "2", "5", "5", "3", "10"]);
  tc.wrong = await runMatch(11, "");
  tc.marked = await ev(`${T12}.querySelectorAll('.puzzle-trace-in.is-wrong').length`);
  await fill(["2", "2", "5", "7", "3", "10"]);
  tc.right = await runMatch(11, "");
  await ev(`${T12}.scrollIntoView(); true`);
  await shot("18-trace");
  tc.fits = await ev(`(function(){ var n=document.querySelector('.notes-body'); return n.scrollWidth <= n.clientWidth + 1; })()`);
  await send("Page.reload", {}, S);
  await sleep(800);
  await until(`document.querySelectorAll('.puzzle').length === 16 && ${T12}.querySelectorAll('.puzzle-trace-in').length === 6`, 60000);
  tc.kept = await ev(`[...${T12}.querySelectorAll('.puzzle-trace-in')].map(x => x.value)`);
  // Train (13th), lights (14th), conveyor (15th), launch (16th).
  {
    const TN = "document.querySelectorAll('.puzzle')[12]";
    const tn = mt.train = {};
    const cars = (sel) => ev(`[...${sel}.querySelectorAll('.puzzle-car')].map(c => c.querySelector('.puzzle-car-name').textContent + c.querySelector('.puzzle-car-i').textContent)`);
    tn.drawn = { target: await cars(`${TN}.querySelector('.puzzle-train-fig')`), mine: await cars(`${TN}.querySelector('.puzzle-mine')`) };
    tn.short = await runMatch(12, 'train.append("yellow")\n');
    tn.diff = await ev(`${TN}.querySelectorAll('.puzzle-mine .puzzle-car.is-diff').length`);
    tn.op = await ev(`${TN}.querySelector('.puzzle-train-op').textContent`);
    tn.replaced = await runMatch(12, 'train = ["red", "green", "blue", "yellow"]\n');
    tn.right = await runMatch(12, 'train.insert(1, "green")\ntrain.append("yellow")\n');
    tn.shownAfter = await ev(`!${TN}.querySelector('.puzzle-mine').hidden && ${TN}.querySelector('.puzzle-mine').getBoundingClientRect().height > 20`);
    await ev(`${TN}.scrollIntoView(); true`);
    await shot("20-train");
    const LT = "document.querySelectorAll('.puzzle')[13]";
    const lt = mt.lights = {};
    const cap1 = await ev(`${LT}.querySelector('.puzzle-cap').textContent`);
    await sleep(800);
    lt.looped = cap1 !== await ev(`${LT}.querySelector('.puzzle-cap').textContent`);
    lt.noClear = await runMatch(13, 'for c in range(COLS):\n    light(0, c, "yellow")\n    show()\n');
    lt.right = await runMatch(13, 'for c in range(COLS):\n    clear()\n    light(0, c, "yellow")\n    show()\n');
    lt.frames = await ev(`${LT}.querySelector('.puzzle-mine').getAttribute('data-frames')`);
    await ev(`${LT}.scrollIntoView(); true`);
    await shot("21-lights");
    const CV = "document.querySelectorAll('.puzzle')[14]";
    const cv = mt.conveyor = {};
    cv.drawn = await ev(`({crates: ${CV}.querySelectorAll('.puzzle-belt .puzzle-crate').length, bins: [...${CV}.querySelectorAll('.puzzle-bin')].map(b => b.getAttribute('data-bin'))})`);
    cv.wrong = await runMatch(14, 'if color == "red":\n    send("left")\nelse:\n    send("right")\n');
    cv.marks = await ev(`JSON.parse(${CV}.getAttribute('data-marks'))`);
    cv.right = await runMatch(14, 'if weight > 10:\n    send("trash")\nelif color == "red":\n    send("left")\nelse:\n    send("right")\n');
    cv.binned = await ev(`Object.fromEntries([...${CV}.querySelectorAll('.puzzle-bin')].map(b => [b.getAttribute('data-bin'), b.querySelectorAll('.puzzle-crate').length]))`);
    await ev(`${CV}.scrollIntoView(); true`);
    await shot("22-conveyor");
    const LN = "document.querySelectorAll('.puzzle')[15]";
    const ln = mt.launch = {};
    ln.drawn = await ev(`({pads: ${LN}.querySelectorAll('.puzzle-pad').length, walls: ${LN}.querySelectorAll('.puzzle-launch-wall').length})`);
    ln.wall = await runMatch(15, 'angle = 20\npower = 13\nlaunch(angle, power)\n');
    ln.short = await runMatch(15, 'angle = 60\npower = 11\nlaunch(angle, power)\n');
    ln.right = await runMatch(15, 'angle = 65\npower = 12.4\nlaunch(angle, power)\n');
    ln.land = await ev(`(${LN}.querySelector('.puzzle-arc')||{getAttribute(){return null}}).getAttribute('data-land')`);
    await ev(`${LN}.scrollIntoView(); true`);
    await shot("23-launch");
  }
  await ev(`(function(){ var w=document.querySelectorAll('.puzzle')[3]; var a=w.querySelector('.puzzle-code'); a.value='<h1>Menu</h1>'; w.querySelector('.puzzle-run').click(); return 1; })()`);
  await sleep(300);
  mt.phpHere = await ev("document.querySelectorAll('.puzzle')[3].querySelector('.puzzle-screen').textContent");
  // PHP, in a PHP lesson's editor (a FlaskIDE project): PHP itself, from its CDN.
  await send("Page.navigate", { url: cfg.base + cfg.phpmatch }, S);
  await sleep(500);
  await until("document.querySelectorAll('.puzzle').length === 1 && !!window.PhpRuntime", 20000);
  out.php = {};
  out.php.broken = await runMatch(0, '<h1><?php echo "Menu" ?></h1>\n<p><?php echo count([1, 2]) ?> items</p>\n<?php nope( ?>');
  // HTML first, PHP inside it: a page, not a block of PHP.
  out.php.right = await runMatch(0, '<h1><?php echo "Menu"; ?></h1>\n<p><?php echo count(["Tea", "Cake"]); ?> items</p>');
  await shot("11-match-php");
  // ---------------------------------------------------------- MOVES: lamps, doors, the flag, say, define:
  {
    await send("Page.navigate", { url: cfg.base + cfg.moves }, S);
    await sleep(500);
    await until("document.querySelectorAll('.puzzle').length === 4", 15000);
    const mv = out.moves = {};
    const P0 = PZ(0);
    mv.key = await ev(`(${P0}.querySelector('.puzzle-key')||{}).textContent || ''`);
    mv.drawn = await ev(`({lamps: ${P0}.querySelectorAll('.puzzle-lamp').length, doors: ${P0}.querySelectorAll('.puzzle-door').length, flags: ${P0}.querySelectorAll('.puzzle-flag').length,
      on: ${P0}.querySelectorAll('.puzzle-cell.is-on').length, open: ${P0}.querySelectorAll('.puzzle-cell.is-open').length})`);
    mv.dark = await runRobot(0, 'robot.right()\nrobot.down()\n');
    mv.solved = await runRobot(0, 'robot.right(2)\nrobot.light_on()\nrobot.left()\nrobot.open("down")\nrobot.down(2)\nrobot.right()\nrobot.say("Lights on!")\n');
    mv.after = await ev(`({on: ${P0}.querySelectorAll('.puzzle-cell.is-on').length, open: ${P0}.querySelectorAll('.puzzle-cell.is-open').length})`);
    mv.bubble = await ev(`({text: ${P0}.querySelector('.puzzle-bubble').textContent, shown: !${P0}.querySelector('.puzzle-bubble').hidden})`);
    // A long say() in the top-right corner of a small board: the whole bubble shows,
    // never clipped by the board (it was cut off, mostly hidden: the teacher, Dec 2026).
    await runRobot(0, 'robot.right(2)\nrobot.say("Hello there, I am the robot!")\n');
    await ev(`(function(){ var b=${P0}.querySelector('.puzzle-bubble'); var r=b.getBoundingClientRect(); window.scrollBy(0, r.top - 150); return 1; })()`);
    mv.whole = await ev(`(function(){ var b=${P0}.querySelector('.puzzle-bubble'); if (b.hidden) return 'hidden';
      var r=b.getBoundingClientRect(), robot=${P0}.querySelector('.puzzle-robot').getBoundingClientRect();
      var my=(r.top+r.bottom)/2, mx=(r.left+r.right)/2, pts=[[r.left+4,my],[r.right-4,my],[mx,r.top+4],[mx,r.bottom-4]];   // its four edges (the corners are rounded off)
      b.style.pointerEvents='auto';   // elementFromPoint skips pointer-events: none
      var hit=pts.map(function(p){ var e=document.elementFromPoint(p[0],p[1]); return e===b ? 'ok' : (e ? e.className || e.tagName : 'none'); }), seen=hit.every(function(h){ return h==='ok'; }); b.style.pointerEvents='';
      return { seen: seen ? true : hit, inBoard: !!b.closest('.puzzle-board'), above: r.bottom <= robot.top + robot.height * 0.5,
               near: Math.abs((r.left + r.right) / 2 - (robot.left + robot.right) / 2) < r.width,
               tail: Math.abs(r.left + (parseFloat(b.style.getPropertyValue('--tail')) || 12) + 8 - (robot.left + robot.right) / 2) < robot.width / 2 }; })()`);
    await shot("19-say-corner");
    await ev(`${P0}.scrollIntoView(); true`);
    await shot("19-moves");
    const g = [["R", ".", "L"], ["#", "D", "#"], [".", ".", "F"]];
    const q = await ev(`IDESnippets.drive('robot.right()\\nprint(robot.is_door("down"), robot.is_wall("down"), end=" ")\\nrobot.right()\\nprint(robot.on_lamp(), end=" ")\\nrobot.light_on()\\nprint(robot.on_lamp())\\nrobot.light_on()', {grid: ${JSON.stringify(g)}, at: [0, 0]})`);
    mv.query = q.text;
    mv.twice = q.trace && q.trace.events.length && q.trace.events[q.trace.events.length - 1].bump;
    mv.asked = await ev(`${PZ(1)}.textContent.indexOf("Teach the robot a new move: def stair(): — then use it.") >= 0`);
    mv.noDef = await runRobot(1, 'robot.right()\nrobot.down()\nrobot.right()\nrobot.down()\nrobot.right()\nrobot.down()\nrobot.right()\n');
    mv.withDef = await runRobot(1, 'def stair():\n    robot.right()\n    robot.down()\n\nfor i in range(3):\n    stair()\nrobot.right()\n');
    mv.sayLabel = await runRobot(3, 'snack = input("Snack? ")\nrobot.right(3)\nrobot.say("snack")\n');
    mv.sayRight = await runRobot(3, 'snack = input("Snack? ")\nrobot.right(3)\nrobot.say(snack)\n');
    mv.js = await runRobot(2, '<script>\nfor (let i = 0; i < 4; i++) {\n  robot.right();\n  if (robot.onLamp()) {\n    robot.lightOn();\n  }\n}\n</script>');
  }
} catch (e) {
  out.error = String(e && e.stack || e);
} finally {
  chrome.kill();
  try { fs.rmSync(prof, { recursive: true, force: true }); } catch (e) { /* in use */ }
}
console.log(JSON.stringify(out));
process.exit(0);
