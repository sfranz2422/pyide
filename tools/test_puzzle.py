#!/usr/bin/env python3
"""A ```puzzle on the slide (static/puzzle.js), in node and in Chrome.

    python3 tools/test_puzzle.py
    PUZZLE_SHOT=/some/dir python3 tools/test_puzzle.py   # and screenshots

The teacher's pilot of a CodeCombat-style box (Nov 2026), first in the 100
Days input() lesson: a board with a robot and a gem, and a program whose
every input() the student answers — right, left, up, down — moving the
robot. Solved when the program ENDS with the robot on the gem, so the
number of input() lines is the puzzle.

In node: the board's rules (parse, a step, the distance, the verdict).
In Chrome, with the real Python in the snippet worker: a run stops at each
question and goes on after Enter, too few questions says how far is left, a
question the robot doesn't listen to and a wall don't move it, an error
isn't solved, solving it opens a `locked: yes` slide, and a reload keeps
both what was typed and that it was solved.
"""
import json
import os
import shutil
import subprocess
import sys
import tempfile
import threading

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
TMP = tempfile.mkdtemp()
os.environ["DATABASE_URL"] = "sqlite:///" + os.path.join(TMP, "puzzle.db")
os.environ["TEACHER_EMAILS"] = "teacher@example.org"
os.environ["SECRET_KEY"] = "k" * 32
os.environ.pop("ALLOWED_EMAIL_DOMAINS", None)
sys.path.insert(0, ROOT)

results = []


def check(label, ok, detail=""):
    results.append(bool(ok))
    print("  %-4s %-76s %s" % ("ok" if ok else "FAIL", label, "" if ok else str(detail)[:400]))


if not shutil.which("node"):
    print("node is needed.")
    sys.exit(1)

# ------------------------------------------------------------------ node
NODE = r"""
global.window = {}; global.location = { pathname: "/x" };
require(process.argv[1]);
const P = window.IDEPuzzle, out = {};
const p = P._parse("ask: Which way?\ncode: print('hi')\nR # G\n. . .");
out.parsed = { ask: p.ask, start: p.start, rows: p.rows, cols: p.cols, robot: p.robot, gem: p.gem };
out.right = P._step(p, [1, 0], "Which way? ", " RIGHT ").at;
out.short = P._step(p, [1, 0], "Which way? ", "d").at;
out.wall = P._step(p, [0, 0], "Which way? ", "right");
out.edge = P._step(p, [0, 0], "Which way? ", "up");
out.word = P._step(p, [0, 0], "Which way? ", "forward");
out.other = P._step(p, [0, 0], "Where to? ", "down");
out.dist = P._distance(p, [0, 0]);
out.solved = P._verdict(p, [0, 2], true, "");
out.left = P._verdict(p, [1, 2], true, "");
out.never = P._verdict(p, [0, 0], false, "");
out.error = P._verdict(p, [0, 2], true, "Line 2: NameError");
out.bad = [];
for (const t of ["R . G\n. .", "R R G", ". . G", "R . .", "R x G", ""]) {
  try { P._parse(t); out.bad.push(null); } catch (e) { out.bad.push(e.message); }
}
// COMMANDS: boards, a line limit, gems.
// Its own try: a board that won't read fails these checks, not every check above.
let q;
try { q = P._parse("max lines: 2\nR . G G\n\nR\n.\nG"); } catch (e) { out.cmd = e.message; q = P._parse("max lines: 2\nR . G G"); q.boards.push(q.boards[0]); }
if (!out.cmd) out.cmd = { ask: q.ask, max: q.maxLines, boards: q.boards.length, gems: q.boards.map(b => b.gems.length), size: [q.boards[1].rows, q.boards[1].cols] };
out.lines = P._codeLines("# a comment\nfor i in range(3):\n\n    robot.right()   # go\n");
const ok = { error: "", trace: { events: [{ at: [0, 1] }], left: 0 } };
out.judgeSolved = P._judge(q, "a\nb", [ok, ok]);
out.judgeLong = P._judge(q, "a\nb\nc", [ok, ok]);
out.judgeOneBoard = P._judge(q, "a", [ok, { error: "", trace: { events: [{ at: [0, 1] }], left: 1 } }]);
out.judgeStill = P._judge(q, "a", [ok, { error: "", trace: { events: [], left: 1 } }]);
// The robot's key (THE ROBOT'S KEY): what it lists, and which way it writes a move.
{
  const codes = (p, f) => P._robotKey(P._parse(p), f || "dirs").map(r => r.code);
  out.keyPlain = codes("R . G");
  out.keyThings = codes("R L D K X C G");
  out.keyOnly = codes("commands: follow\nR . G");
  out.keyJs = codes("lang: js\nR . G");
  out.keyMove = codes("R . G", "move");
  out.formNotes = [P._moveForm("")];
  P.notes('robot.move("up")\nrobot.move("left")\nrobot.right()'); out.formNotes.push(P._moveForm("robot.right()"));
  P.notes("robot.right()"); out.formNotes.push(P._moveForm('robot.move("up")'));
  P.notes(""); out.formNotes.push(P._moveForm('code: robot.move("up")'));
  const still = P._parse("R . G"); still.moveForm = "move";
  out.stillMove = P._judge(still, "a", [{ error: "", trace: { events: [], left: 1 } }]).say;
}
out.judgeError = P._judge(q, "a", [ok, { error: "Line 1: NameError", trace: { events: [{ at: [0, 1] }], left: 0 } }]);
const blank = { error: "Line 3: NameError: name '_____' is not defined", trace: { events: [], left: 1 } };
out.judgeBlank = P._judge(q, "robot.say(bin(_____))", [blank, blank]);
try { out.only = P._parse("commands: robot.follow(), gems_left\nR G").only; } catch (e) { out.only = e.message; }
out.badOnly = []; for (const t of ["commands: jump\nR G", "ask: Which way?\ncommands: follow\nR G"]) {
  try { P._parse(t); out.badOnly.push(null); } catch (e) { out.badOnly.push(e.message); }
}
out.js = (() => { try { const j = P._parse("lang: js\ncommands: isWall, right\nR G"); return { lang: j.lang, only: j.only }; } catch (e) { return e.message; } })();
out.jsBad = []; for (const t of ["lang: js\ncommands: is_wall\nR G", "lang: ruby\nR G", "lang: js\nask: Which way?\nR G"]) {
  try { P._parse(t); out.jsBad.push(null); } catch (e) { out.jsBad.push(e.message); }
}
out.scripts = P._scriptsOf('<h1>x</h1>\n<script>let a = 1;</script>\n<p>robot.right()</p>\n<SCRIPT type="text/javascript">\nrobot.right(a);\n</SCRIPT>');
out.commentScript = P._scriptsOf('<!-- Your <script> goes right here, just above </body> -->\n<script>robot.right();</script>');
out.chart = (() => { try { const c = P._parse("chart: bar\ntarget: Ice cream 12, Nachos 7\ncode: import pandas as pd"); return { chart: c.chart, target: c.target, start: c.start }; } catch (e) { return e.message; } })();
out.chartBad = []; for (const t of ["chart: pie\ntarget: a 1, b 2", "chart: bar\nR G", "chart: bar", "chart: bar\ntarget: Popcorn", "target: a 1, b 2\nR G", "chart: line\ntarget: Jan 1 2, Feb 3"]) {
  try { P._parse(t); out.chartBad.push(null); } catch (e) { out.chartBad.push(e.message); }
}
const L = P._parse("chart: line\ntarget: 2011 103, 2012 101, 2013 99"), B = P._parse("chart: bar\ntarget: Popcorn 12, Nachos 7");
out.jc = {
  lineOk: P._judgeChart(L, { bars: [], lines: [{ x: [2011, 2012, 2013], y: [103, 101, 99] }] }, ""),
  swapped: P._judgeChart(L, { bars: [], lines: [{ x: [103, 101, 99], y: [2011, 2012, 2013] }] }, ""),
  lineOff: P._judgeChart(L, { bars: [], lines: [{ x: [2011, 2012, 2013], y: [103, 100, 99] }] }, ""),
  barsAsLine: P._judgeChart(B, { bars: [], lines: [{ x: ["Popcorn", "Nachos"], y: [12, 7] }] }, ""),
  barOk: P._judgeChart(B, { bars: [{ label: "popcorn ", height: 12 }, { label: "Nachos", height: 7.0 }], lines: [] }, ""),
  barOff: P._judgeChart(B, { bars: [{ label: "Popcorn", height: 12 }, { label: "Nachos", height: 8 }], lines: [] }, ""),
  barLabel: P._judgeChart(B, { bars: [{ label: "Nachos", height: 7 }, { label: "Popcorn", height: 12 }], lines: [] }, ""),
  barCount: P._judgeChart(B, { bars: [{ label: "Popcorn", height: 12 }], lines: [] }, ""),
  none: P._judgeChart(B, null, ""),
  error: P._judgeChart(B, { bars: [{ label: "Popcorn", height: 12 }, { label: "Nachos", height: 7 }], lines: [] }, "Line 3: NameError")
};
out.matchBad = []; for (const t of ["match: css\ntarget:\n<p>", "match: page\ntarget:\n", "match: sql\ntarget:\na | b\n1 | 2", "match: sql\nsetup:\nCREATE TABLE t (a);\ntarget:\na | b\n1", "match: page\nsetup:\nx\ntarget:\n<p>"]) {
  try { P._parse(t); out.matchBad.push(null); } catch (e) { out.matchBad.push(e.message); }
}
const MP = P._parse("match: page\ncode: <h1>\ntarget:\n<h1>Hi</h1>\ncode: <p>not a code line here</p>");
out.matchPage = { target: MP.target, start: MP.start };
const el = (tag, text, style) => ({ tag, text, attrs: {}, style: Object.assign({ color: "rgb(0, 0, 0)" }, style || {}) });
const W = { title: "", els: [el("h1", "Menu", { color: "rgb(178, 34, 34)" }), el("li", "Tea")] };
out.jp = {
  same: P._judgePage(W, { title: "", els: [el("h1", "Menu", { color: "rgb(178, 34, 34)" }), el("li", "Tea")] }, ""),
  color: P._judgePage(W, { title: "", els: [el("h1", "Menu"), el("li", "Tea")] }, ""),
  text: P._judgePage(W, { title: "", els: [el("h1", "Menus", { color: "rgb(178, 34, 34)" }), el("li", "Tea")] }, ""),
  tag: P._judgePage(W, { title: "", els: [el("h2", "Menu"), el("li", "Tea")] }, ""),
  fewer: P._judgePage(W, { title: "", els: [el("h1", "Menu", { color: "rgb(178, 34, 34)" })] }, ""),
  more: P._judgePage(W, { title: "", els: [el("h1", "Menu", { color: "rgb(178, 34, 34)" }), el("li", "Tea"), el("p", "Extra")] }, ""),
  title: P._judgePage({ title: "Cafe", els: [] }, { title: "", els: [] }, "")
};
const T = P._parse("match: sql\nsetup:\nCREATE TABLE t (a);\ntarget:\nname | n\nA | 1.50\nB | 2");
out.jt = {
  ok: P._judgeTable(T, { cols: ["NAME", "n"], rows: [["A", 1.5], ["B", 2]] }, ""),
  order: P._judgeTable(T, { cols: ["name", "n"], rows: [["B", 2], ["A", 1.5]] }, ""),
  cell: P._judgeTable(T, { cols: ["name", "n"], rows: [["A", 1.5], ["B", 3]] }, ""),
  col: P._judgeTable(T, { cols: ["title", "n"], rows: [["A", 1.5], ["B", 2]] }, ""),
  none: P._judgeTable(T, null, ""),
  error: P._judgeTable(T, null, "no such column: nme")
};
// OBJECTS: the target as Python writes an object, and the judging.
try {
  const O = P._parse('match: objects\ntarget:\nrex = Pet(name="Rex, Jr", energy=6, w=2.5, good=True, owner=None)\n# a comment\nmia = Cat()');
  out.objTarget = O.target;
  const pet = (attrs, name, cls) => ({ name: name || "rex", cls: cls || "Pet", attrs });
  const all = { name: "Rex, Jr", energy: { int: 6 }, w: 2.5, good: true, owner: null };
  const mia = pet({}, "mia", "Cat");
  out.jo = {
    ok: P._judgeObjects(O, [pet(all), mia], ""),
    floatSix: P._judgeObjects(O, [pet(Object.assign({}, all, { energy: 6.0 })), mia], ""),
    missing: P._judgeObjects(O, [pet(all)], ""),
    cls: P._judgeObjects(O, [pet(all, "rex", "Dog"), mia], ""),
    noAttr: P._judgeObjects(O, [pet({ name: "Rex, Jr" }), mia], ""),
    value: P._judgeObjects(O, [pet(Object.assign({}, all, { energy: { int: 10 } })), mia], ""),
    str: P._judgeObjects(O, [pet(Object.assign({}, all, { good: "True" })), mia], ""),
    extra: P._judgeObjects(O, [pet(Object.assign({ hunger: { int: 1 } }, all)), mia], ""),
    error: P._judgeObjects(O, [], "Line 3: NameError: name 'Pet' is not defined")
  };
} catch (e) { out.objTarget = e.message; }
out.objBad = []; for (const t of ["match: objects\ntarget:\nrex Pet(name=1)", "match: objects\ntarget:\nrex = Pet(name)", "match: objects\ntarget:\nrex = Pet(n=[1])", "match: objects\ntarget:\n# only a comment"]) {
  try { P._parse(t); out.objBad.push(null); } catch (e) { out.objBad.push(e.message); }
}
// DATA: the target's variables, and the judging.
try {
  const D = P._parse('match: data\ntarget:\nsnacks =\n| snack | sold |\n|---|---|\n| Popcorn | 12 |\n| Nachos | 7.5 |\n\nscores = [3, "a, b", True, None]\nprices = {"tea": 2}\navg = 106');
  out.dataTarget = D.target;
  const fr = (rows, cols) => ({ frame: { cols: cols || ["snack", "sold"], rows } });
  const good = { snacks: fr([["Popcorn", { int: 12 }], ["Nachos", 7.5]]), scores: { list: [{ int: 3 }, "a, b", true, null] }, prices: { dict: [["tea", { int: 2 }]] }, avg: 106.0 };
  const w = (o) => Object.assign({}, good, o);
  out.jd = {
    ok: P._judgeData(D, good, ""),
    missing: P._judgeData(D, { scores: good.scores, prices: good.prices, avg: 106 }, ""),
    kind: P._judgeData(D, w({ snacks: { list: [] } }), ""),
    cols: P._judgeData(D, w({ snacks: fr([["Popcorn", 12], ["Nachos", 7.5]], ["snack", "sold", "price"]) }), ""),
    colName: P._judgeData(D, w({ snacks: fr([["Popcorn", 12], ["Nachos", 7.5]], ["snack", "Sold"]) }), ""),
    rows: P._judgeData(D, w({ snacks: fr([["Popcorn", 12]]) }), ""),
    cell: P._judgeData(D, w({ snacks: fr([["Popcorn", 12], ["Nachos", 8]]) }), ""),
    item: P._judgeData(D, w({ scores: { list: [{ int: 3 }, "a,b", true, null] } }), ""),
    len: P._judgeData(D, w({ scores: { list: [3] } }), ""),
    key: P._judgeData(D, w({ prices: { dict: [["cake", 4]] } }), ""),
    val: P._judgeData(D, w({ prices: { dict: [["tea", 3]] } }), ""),
    extraKey: P._judgeData(D, w({ prices: { dict: [["tea", 2], ["pie", 1]] } }), ""),
    scalar: P._judgeData(D, w({ avg: 105.5 }), ""),
    error: P._judgeData(D, {}, "Line 2: NameError: name 'pd' is not defined")
  };
} catch (e) { out.dataTarget = e.message; }
out.dataBad = []; for (const t of ["match: data\ntarget:\nscores 3", "match: data\ntarget:\nscores = [1, 2", "match: data\ntarget:\nsnacks =\nx = 1", "match: data\ntarget:\nt =\n| a | b |\n| 1 |", "match: data\ntarget:\nx = 1 2"]) {
  try { P._parse(t); out.dataBad.push(null); } catch (e) { out.dataBad.push(e.message); }
}
out.lift = P._liftImports("import pandas as pd\nimport numpy, os.path as op\nfrom matplotlib import pyplot\nx = 'import nothing'\n");
// OUTPUT: the printout, spaces kept, and the judging.
try {
  const Q = P._parse("match: output\ninput: Ava, 3\ntarget:\nName? Ava\nHello, Ava!   \n  Total:  $6\n\n");
  out.outTarget = { lines: Q.target, inputs: Q.inputs };
  out.jout = {
    ok: P._judgeOutput(Q, "Name? Ava\nHello, Ava!\n  Total:  $6  \n\n", ""),
    comma: P._judgeOutput(Q, "Name? Ava\nHello Ava!\n  Total:  $6\n", ""),
    space: P._judgeOutput(Q, "Name? Ava\nHello, Ava!\n Total:  $6\n", ""),
    short: P._judgeOutput(Q, "Name? Ava\nHello, Ava!\n", ""),
    none: P._judgeOutput(Q, "", ""),
    long: P._judgeOutput(Q, "Name? Ava\nHello, Ava!\n  Total:  $6\nBye\n", ""),
    errBefore: P._judgeOutput(Q, "Name? Ava\n", "Line 2: NameError: name 'nme' is not defined"),
    errAfter: P._judgeOutput(Q, "Name? Ava\nHello, Ava!\n  Total:  $6\n", "Line 4: ZeroDivisionError: division by zero")
  };
} catch (e) { out.outTarget = e.message; }
out.outBad = []; for (const t of ["match: output\ntarget:\n", "match: data\ninput: 1\ntarget:\nx = 1", "match: output\nsetup:\nx\ntarget:\nhi"]) {
  try { P._parse(t); out.outBad.push(null); } catch (e) { out.outBad.push(e.message); }
}
// CASES: a row a case, and the judging.
try {
  const K = P._parse('match: cases\ntarget:\ngrade(95) -> "A"\n# a comment\ngreet("Ava") -> prints Hello, Ava!\nINPUT 95, yes -> prints You passed!');
  out.onlyRows = P._parse('match: cases\ntarget:\ninput 3 -> prints only Hi\nf() -> prints only Yo').target;
  out.quoted = { cases: P._parse('match: cases\ntarget:\ninput "  YES ", no, \'a, b\' -> prints x').target[0].inputs,
                 output: P._parse('match: output\ninput: " Ava ", 3\ntarget:\nhi').inputs,
                 said: P._judgeCases(P._parse('match: cases\ntarget:\ninput "  YES " -> prints only No school!'), [{ ok: false, got: "", error: "" }], "").say };
  out.casesTarget = K.target;
  const ok = { ok: true, got: "'A'", error: "" };
  out.jc2 = {
    all: P._judgeCases(K, [ok, { ok: true }, { ok: true }], ""),
    wrong: P._judgeCases(K, [{ ok: false, got: "'B'", error: "" }, { ok: true }, { ok: true }], ""),
    nofn: P._judgeCases(K, [{ ok: false, got: "", error: "NameError: name 'grade' is not defined" }, { ok: false, error: "NameError: name 'greet' is not defined" }, { ok: true }], ""),
    printed: P._judgeCases(K, [ok, { ok: false, got: "Hi Ava", error: "" }, { ok: true }], ""),
    prog: P._judgeCases(K, [ok, { ok: true }, { ok: false, got: "Try again", error: "" }], ""),
    progErr: P._judgeCases(K, [ok, { ok: true }, { ok: false, got: "", error: "Line 2: ValueError: invalid literal" }], ""),
    whole: P._judgeCases(K, null, "Line 1: SyntaxError: invalid syntax")
  };
} catch (e) { out.casesTarget = e.message; }
out.casesBad = []; for (const t of ["match: cases\ntarget:\ngrade(95)", "match: cases\ntarget:\n# nothing", "match: cases\ninput: 3\ntarget:\ninput 3 -> prints x"]) {
  try { P._parse(t); out.casesBad.push(null); } catch (e) { out.casesBad.push(e.message); }
}
// ORDER: the lines, the shuffle, and the judging.
try {
  const R = P._parse('match: order\ninput: Ava\ntarget:\nname = input("Name? ")\nif name == "Ava":\n    print("Hi, Ava!")\nprint("Hi, Ava!")\nextra:\nif name = "Ava":');
  out.orderParse = { target: R.target, extra: R.extra, inputs: R.inputs };
  const T = R.target.map(t => Object.assign({ extra: false }, t));
  const I = P._parse('match: order\nindent: yes\ntarget:\nfor i in range(2):\n    print("Hi")');
  out.jor = {
    ok: P._judgeOrder(R, T),
    empty: P._judgeOrder(R, []),
    place: P._judgeOrder(R, [T[0], T[2], T[1], T[3]]),
    sameWords: P._judgeOrder(R, [T[0], T[1], T[3], T[2]]),
    extra: P._judgeOrder(R, [T[0], { text: 'if name = "Ava":', indent: 0, extra: true }]),
    short: P._judgeOrder(R, T.slice(0, 2)),
    more: P._judgeOrder(I, [{ text: "for i in range(2):", indent: 0 }, { text: 'print("Hi")', indent: 0 }]),
    less: P._judgeOrder(I, [{ text: "for i in range(2):", indent: 1 }, { text: 'print("Hi")', indent: 1 }]),
    indentOk: P._judgeOrder(I, [{ text: "for i in range(2):", indent: 0 }, { text: 'print("Hi")', indent: 1 }])
  };
  out.shuffle = { same: JSON.stringify(P._seededShuffle(["a", "b", "c", "d"], "s1")) === JSON.stringify(P._seededShuffle(["a", "b", "c", "d"], "s1")),
                  never: P._seededShuffle(["a", "b"], "x").join("") !== "ab" && P._seededShuffle(["a", "b"], "y").join("") !== "ab" };
} catch (e) { out.orderParse = e.message; }
out.orderBad = []; for (const t of ["match: order\ntarget:\nx = 1", "match: cases\ntarget:\nf() -> 1\nextra:\ny"]) {
  try { P._parse(t); out.orderBad.push(null); } catch (e) { out.orderBad.push(e.message); }
}
// GRID: the picture and the judging.
try {
  const G = P._parse("match: grid\ntarget:\nR r R\n# a comment\n. B .");
  out.gridTarget = G.target;
  out.jg = {
    ok: P._judgeGrid(G, [["R", "R", "R"], [".", "B", "."]], ""),
    one: P._judgeGrid(G, [["R", "R", "R"], [".", ".", "."]], ""),
    many: P._judgeGrid(G, [["R", "G", "R"], [".", "B", "Y"]], ""),
    small: P._judgeGrid(G, [["R", "R", "R"]], ""),
    error: P._judgeGrid(G, null, "Line 1: ValueError: row 2 is off the grid")
  };
} catch (e) { out.gridTarget = e.message; }
out.gridBad = []; for (const t of ["match: grid\ntarget:\nR X", "match: grid\ntarget:\nR R\nR", "match: grid\ntarget:\n"]) {
  try { P._parse(t); out.gridBad.push(null); } catch (e) { out.gridBad.push(e.message); }
}
// TRACE: the program, the snapshot rows, and the judging.
try {
  const Tr = P._parse("match: trace\nwatch: n, total\nafter: 3\ntarget:\ntotal = 0\nfor n in [2, 5, 3]:\n    total = total + n\nprint(total)");
  out.traceParse = { watch: Tr.watch, after: Tr.after, lines: Tr.program.split("\n").length };
  const rows = [[2, 2], [5, 7], [3, 10]];
  out.jt2 = {
    ok: P._judgeTrace(Tr, rows, [["2", "2"], ["5", "7"], ["3", "10.0"]]),
    wrong: P._judgeTrace(Tr, rows, [["2", "2"], ["5", "5"], ["3", "8"]]),
    first: P._judgeTrace(Tr, rows, [["2", "0"], ["5", "7"], ["3", "10"]]),
    blank: P._judgeTrace(Tr, rows, [["2", "2"], ["5", "7"], ["3", ""]])
  };
  out.traceProg = P._traceProgram(Tr.program, Tr.after, Tr.watch);
  out.typed = [P._sameTyped('"Ava"', "Ava"), P._sameTyped("'Ava'", "Ava"), P._sameTyped("TRUE", true), P._sameTyped("7.0", 7), P._sameTyped("ava", "Ava"), P._sameTyped("", 0), P._sameTyped("None", null)];
} catch (e) { out.traceParse = e.message; }
out.traceBad = []; for (const t of ["match: trace\nwatch: n\nafter: 2\ntarget:\nx = 1\nfor n in []:\n    y = 1", "match: trace\nafter: 1\ntarget:\nx = 1",
                                   "match: trace\nwatch: n\nafter: 9\ntarget:\nx = 1", "match: trace\nwatch: 2x\nafter: 1\ntarget:\nx = 1", "match: cases\nwatch: x\ntarget:\nf() -> 1"]) {
  try { P._parse(t); out.traceBad.push(null); } catch (e) { out.traceBad.push(e.message); }
}
// MOVES: lamps, doors, the flag, define:.
out.movesBad = [];
for (const t of ["ask: Which way?\nR L G", "R . .", "R F F", "define: 2go\nR G", "match: output\ndefine: x\ntarget:\nHi", "R Z G"]) {
  try { P._parse(t); out.movesBad.push(null); } catch (e) { out.movesBad.push(e.message); }
}
try {
  const M = P._parse("define: stair\nR . L\n# D F");
  out.movesParse = { lamps: M.boards[0].lamps, doors: M.boards[0].doors, flag: M.boards[0].flag, define: M.define };
  const ok = { error: "", trace: { events: [{ at: [0, 1] }], left: 0, dark: 0, end: [1, 2] } };
  out.jm = {
    ok: P._judge(M, "def stair():\n    robot.right()\n\nstair()\n", [ok]),
    noDef: P._judge(M, "robot.right()\n", [ok]),
    unused: P._judge(M, "def stair():\n    robot.right()\n", [ok]),
    inComment: P._judge(M, "# def stair():\nrobot.right()  # stair()\n", [ok]),
    dark: P._judge(M, "def stair():\n    pass\nstair()\n", [{ error: "", trace: { events: [{ at: [0, 1] }], left: 0, dark: 1, end: [0, 1] } }]),
    jsDef: P._judge(Object.assign({}, M, { lang: "js" }), "<script>\nfunction stair() { robot.right(); }\nstair();\n</script>", [ok]),
    jsArrow: P._judge(Object.assign({}, M, { lang: "js" }), "<script>\nconst stair = () => robot.right();\nstair();\n</script>", [ok])
  };
  // define: Frog.move — a method, written in the class with self and called on an object.
  const MM = P._parse("define: Frog.move\nR . L\n# D F");
  const cls = "class Frog:\n    def __init__(self, n):\n        self.n = n\n";
  out.jmm = {
    ok: P._judge(MM, cls + "    def move(self):\n        robot.right(self.n)\n\ntiny = Frog(1)\ntiny.move()\n", [ok]),
    outside: P._judge(MM, cls + "\ndef move(self):\n    robot.right()\n\nmove(1)\n", [ok]),
    noSelf: P._judge(MM, cls + "    def move():\n        robot.right()\nFrog(1).move()\n", [ok]),
    otherClass: P._judge(MM, cls + "class Toad:\n    def move(self):\n        robot.right()\nToad().move()\n", [ok]),
    uncalled: P._judge(MM, cls + "    def move(self):\n        robot.right(self.n)\n", [ok])
  };
  out.jmmBad = [];
  for (const t of ["lang: js\ndefine: Frog.move\nR G", "define: Frog.\nR G"]) {
    try { P._parse(t); out.jmmBad.push(null); } catch (e) { out.jmmBad.push(e.message); }
  }
} catch (e) { out.movesParse = e.message; }
// says: and input: on a robot puzzle.
try {
  const Sy = P._parse("input: pizza\nsays: Right 2, down 3\nR . F");
  out.saysParse = { inputs: Sy.inputs, says: Sy.says };
  const tr = (said) => ({ error: "", trace: { events: [{ at: [0, 2] }].concat(said.map(x => ({ at: [0, 2], say: x }))), left: 0, dark: 0, end: [0, 2] } });
  out.js2 = { ok: P._judge(Sy, "", [tr(["hi", "Right 2, down 3"])]), wrong: P._judge(Sy, "", [tr(["Right ${a}, down ${b}"])]), none: P._judge(Sy, "", [tr([])]) };
} catch (e) { out.saysParse = e.message; }
out.saysBad = [];
for (const t of ["lang: js\ninput: x\nR G", "ask: Go?\nsays: hi\nR G", "match: data\nsays: x\ntarget:\nx = 1", "chart: bar\ninput: 3\ntarget: a 1, b 2"]) {
  try { P._parse(t); out.saysBad.push(null); } catch (e) { out.saysBad.push(e.message); }
}
out.askLimits = [];
for (const t of ["ask: Which way?\nR G G", "ask: Which way?\nR G\n\nR G", "ask:\nR G"]) {
  try { P._parse(t); out.askLimits.push(null); } catch (e) { out.askLimits.push(e.message); }
}
console.log(JSON.stringify(out));
"""
run = subprocess.run(["node", "-e", NODE, os.path.join(ROOT, "static", "puzzle.js")],
                     capture_output=True, text=True, timeout=60)
try:
    n = json.loads(run.stdout.strip().splitlines()[-1])
except (ValueError, IndexError):
    n = {"error": run.stdout[-300:] + run.stderr[-300:]}

print("The board's rules (node)")
check("the block reads: question, starting code, board, robot and gem",
      n.get("parsed") == {"ask": "Which way?", "start": ["print('hi')"], "rows": 2, "cols": 3,
                          "robot": [0, 0], "gem": [0, 2]}, n.get("parsed") or n.get("error"))
check("an answer moves one square, capitals and spaces aside; r/l/u/d too",
      n.get("right") == [1, 1] and n.get("short") is not None, (n.get("right"), n.get("short")))
w, e = n.get("wall") or {}, n.get("edge") or {}
check("a wall and the edge leave it where it was, saying so",
      w.get("at") == [0, 0] and "wall" in w.get("say", "") and e.get("at") == [0, 0] and "edge" in e.get("say", ""), (w, e))
wd = n.get("word") or {}
check("a word it doesn't know: no move, and the words it does", wd.get("at") == [0, 0] and "right, left, up and down" in wd.get("say", ""), wd)
o = n.get("other") or {}
check("a question that isn't the puzzle's: not heard, and told which one it listens to",
      o.get("heard") is False and o.get("at") == [0, 0] and "Which way?" in o.get("say", ""), o)
check("the distance goes round the wall", n.get("dist") == 4, n.get("dist"))
check("ended on the gem: solved", (n.get("solved") or {}).get("solved") is True, n.get("solved"))
lf = n.get("left") or {}
check("ended short: how many steps are left, and to add an input( ) line",
      lf.get("solved") is False and "1 step from" in lf.get("say", "") and "input( )" in lf.get("say", ""), lf)
check("never asked: how to ask", "input(\"Which way? \")" in (n.get("never") or {}).get("say", ""), n.get("never"))
check("an error is never solved, even on the gem", (n.get("error") or {}).get("solved") is False, n.get("error"))
check("a board that can't be read says why (rows, robots, gem, squares, empty)",
      n.get("bad") and all(n["bad"]), n.get("bad"))
check("commands (no ask:): boards split by a blank line, a line limit, several gems",
      n.get("cmd") == {"ask": None, "max": 2, "boards": 2, "gems": [2, 1], "size": [3, 1]}, n.get("cmd"))
check("  blank lines and # comments don't count against the limit", n.get("lines") == 2, n.get("lines"))
check("  every gem on every board, in the limit: solved", (n.get("judgeSolved") or {}).get("solved") is True, n.get("judgeSolved"))
jl = n.get("judgeLong") or {}
check("  over the limit: not solved, though every gem was got, and a loop suggested",
      jl.get("solved") is False and "allows 2" in jl.get("say", "") and "loop" in jl.get("say", ""), jl)
jo = n.get("judgeOneBoard") or {}
check("  right on one board, not the other: which board, and that one program must do both",
      jo.get("solved") is False and "Board 2" in jo.get("say", "") and "every board" in jo.get("say", ""), jo)
check("the robot's key: the four moves, a count, is_wall, and a gem board's two questions; no lamp, door, key or coin",
      n.get("keyPlain") == ["robot.right()", "robot.left()", "robot.up()", "robot.down()", "robot.right(3)",
                            'robot.is_wall("right")', 'robot.sees_gem("down")', "robot.gems_left()"], n.get("keyPlain"))
check("  a lamp, a door, a key, a locked door and a coin each bring their commands",
      all(c in (n.get("keyThings") or []) for c in ["robot.light_on()", "robot.on_lamp()", 'robot.open("right")', 'robot.is_door("right")',
                                                    "robot.pick_up()", "robot.has_key()", "robot.coins()"]), n.get("keyThings"))
check("  commands: follow lists only follow", n.get("keyOnly") == ["robot.follow(order)"], n.get("keyOnly"))
check("  lang: js in JavaScript's names, with semicolons", 'robot.isWall("right");' in (n.get("keyJs") or []) and "robot.gemsLeft();" in (n.get("keyJs") or []), n.get("keyJs"))
check("  the move form: robot.move, never robot.right()", (n.get("keyMove") or [""])[0] == 'robot.move("right")'
      and not any(c.startswith("robot.right") for c in n.get("keyMove") or []), n.get("keyMove"))
check("  the form is the lesson's: nothing is robot.right(), more moves than rights is move, the notes over the puzzle, the puzzle when the notes say nothing",
      n.get("formNotes") == ["dirs", "move", "dirs", "move"], n.get("formNotes"))
check("  a still robot in a robot.move lesson is told robot.move(\"right\")", 'robot.move("right")' in (n.get("stillMove") or ""), n.get("stillMove"))
check("  a robot that never moved is told how to move it", "robot.right()" in (n.get("judgeStill") or {}).get("say", ""), n.get("judgeStill"))
check("  an error is never solved", (n.get("judgeError") or {}).get("solved") is False, n.get("judgeError"))
check("  a _____ left in it: fill in the blank, said once for both boards",
      (n.get("judgeBlank") or {}).get("solved") is False and (n.get("judgeBlank") or {}).get("say", "").count("Fill in every _____ first") == 1
      and "Board" not in (n.get("judgeBlank") or {}).get("say", ""), n.get("judgeBlank"))
check("an ask: puzzle keeps to one gem, one board, and a question", n.get("askLimits") and all(n["askLimits"]), n.get("askLimits"))
check("lang: js — a web lesson's puzzle, its commands in JavaScript's names (isWall)",
      n.get("js") == {"lang": "js", "only": ["isWall", "right"]}, n.get("js"))
check("  Python's names on a js puzzle, a language it doesn't know, and ask: on js, are refused",
      n.get("jsBad") and all(n["jsBad"]), n.get("jsBad"))
check("  the page's JavaScript is what's inside its <script> tags, in order, any case; never the page's text",
      n.get("scripts") == ["let a = 1;", "\nrobot.right(a);\n"], n.get("scripts"))
check("  a <script> inside an HTML comment is no script, as in a browser (a starter's <!-- Your <script> goes here -->)",
      n.get("commentScript") == ["robot.right();"], n.get("commentScript"))
c = n.get("chart") or {}
check("chart: bar with target: — no board; a label may have spaces; code: starts the box",
      c == {"chart": "bar", "target": [{"label": "Ice cream", "height": 12}, {"label": "Nachos", "height": 7}], "start": ["import pandas as pd"]}, c)
check("  a chart that's not bar or line, a board, no target, a target without numbers, target: without chart:, a two-word across value: each refused",
      n.get("chartBad") and all(n["chartBad"]), n.get("chartBad"))
jc = n.get("jc") or {}
say = lambda k: (jc.get(k) or {}).get("say", "")
check("the chart is judged: a matching line is solved", (jc.get("lineOk") or {}).get("solved") is True, jc.get("lineOk"))
check("  across and up swapped: told the first thing goes across", "FIRST thing goes across" in say("swapped"), say("swapped"))
check("  one point off: which, and where the target has it", "At 2012, your line is at 100" in say("lineOff"), say("lineOff"))
check("  a line where bars are wanted: told to use plt.bar( )", "plt.bar( )" in say("barsAsLine"), say("barsAsLine"))
check("  matching bars (labels any case, 7.0 for 7) solved", (jc.get("barOk") or {}).get("solved") is True, jc.get("barOk"))
check("  a bar off: which and how tall the target's is", "Nachos bar is 8 tall" in say("barOff"), say("barOff"))
check("  bars in the wrong order: which label", "Bar 1 is labeled “Nachos”" in say("barLabel"), say("barLabel"))
check("  too few bars, nothing drawn, an error: none solved, each saying why",
      "1 bar" in say("barCount") and "didn't draw" in say("none") and "error" in say("error")
      and not any((jc.get(k) or {}).get("solved") for k in ("barCount", "none", "error")), (say("barCount"), say("none"), say("error")))
check("match: page|php|sql — a kind it doesn't know, an empty target, SQL without setup:, a ragged target table, setup: on a page: refused",
      n.get("matchBad") and all(n["matchBad"]), n.get("matchBad"))
check("  setup:/target: sections take every line after them as it is (a code: line inside is the target's)",
      n.get("matchPage") == {"target": "<h1>Hi</h1>\ncode: <p>not a code line here</p>", "start": ["<h1>"]}, n.get("matchPage"))
jp = n.get("jp") or {}
sp = lambda k: (jp.get(k) or {}).get("say", "")
check("pages are judged element by element: the same is solved", (jp.get("same") or {}).get("solved") is True, jp.get("same"))
check("  a style: which element, which property, both values (colours as #hex)", "color: #000000" in sp("color") and "#b22222" in sp("color"), sp("color"))
check("  text, the tag, one too few, one too many, the title: each said",
      "says “Menus”" in sp("text") and "is <h2>" in sp("tag") and "more after that" in sp("fewer")
      and "more than the target" in sp("more") and "title" in sp("title"), [sp(k) for k in ("text", "tag", "fewer", "more", "title")])
jt = n.get("jt") or {}
st = lambda k: (jt.get(k) or {}).get("say", "")
check("query results: names any case, 1.5 for a target's 1.50 — solved", (jt.get("ok") or {}).get("solved") is True, jt.get("ok"))
check("  the right rows in another order: ORDER BY", "ORDER BY" in st("order"), st("order"))
check("  a wrong cell, a wrong column name, no SELECT, an error: each said",
      "Row 2 is B | 3" in st("cell") and "“title”" in st("col") and "didn't SELECT" in st("none") and "no such column" in st("error"),
      [st(k) for k in ("cell", "col", "none", "error")])
check("objects: the target written as Python writes objects — strings (commas inside too), ints, floats, True, None; a # comment skipped",
      n.get("objTarget") == [{"name": "rex", "cls": "Pet", "attrs": [{"name": "name", "value": "Rex, Jr"}, {"name": "energy", "value": {"int": 6}},
        {"name": "w", "value": 2.5}, {"name": "good", "value": True}, {"name": "owner", "value": None}]}, {"name": "mia", "cls": "Cat", "attrs": []}], n.get("objTarget"))
check("  a line that isn't name = Class(…), an attribute without =value, a value it can't hold, no objects: each refused",
      n.get("objBad") and all(n["objBad"]), n.get("objBad"))
jo = n.get("jo") or {}
so = lambda k: (jo.get(k) or {}).get("say", "")
check("  every object, its class and exactly its attributes: solved (6.0 is 6, as Python says)",
      (jo.get("ok") or {}).get("solved") is True and (jo.get("floatSix") or {}).get("solved") is True, (jo.get("ok"), jo.get("floatSix")))
check("  a missing object, a wrong class, a missing attribute, a wrong value, the string \"True\" for True, an extra attribute, an error: each said",
      "no object called mia" in so("missing") and "is a Dog object" in so("cls") and "rex has no energy" in so("noAttr")
      and "rex.energy is 10. In the target it's 6." in so("value") and 'rex.good is "True". In the target it\'s True.' in so("str")
      and "rex has hunger" in so("extra") and "NameError" in so("error"),
      [so(k) for k in ("missing", "cls", "noAttr", "value", "str", "extra", "error")])
check("data: the target — a table under name =, a list (a comma inside a string), a dictionary, a number",
      n.get("dataTarget") == [{"name": "snacks", "value": {"frame": {"cols": ["snack", "sold"], "rows": [["Popcorn", {"int": 12}], ["Nachos", 7.5]]}}},
        {"name": "scores", "value": {"list": [{"int": 3}, "a, b", True, None]}}, {"name": "prices", "value": {"dict": [["tea", {"int": 2}]]}}, {"name": "avg", "value": {"int": 106}}], n.get("dataTarget"))
check("  no =, an unclosed list, a table with no rows, a short row, junk after a value: each refused", n.get("dataBad") and all(n["dataBad"]), n.get("dataBad"))
check("  the program's imports are lifted out of the string, so the worker fetches pandas (and not words in a string)",
      [l.split("import ")[1].split("\n")[0] for l in (n.get("lift") or [])] == ["pandas", "numpy", "os", "matplotlib"], n.get("lift"))
jd = n.get("jd") or {}
sd = lambda k: (jd.get(k) or {}).get("say", "")
check("  every variable as the target (pandas' 106.0 is the target's 106): solved", (jd.get("ok") or {}).get("solved") is True, jd.get("ok"))
check("  a missing variable, a list where a table goes, the columns, a column's name, the rows, a cell: each said",
      "no variable called snacks" in sd("missing") and "a table (a DataFrame)" in sd("kind") and "3 columns" in sd("cols")
      and "Column 2 of snacks is “Sold”" in sd("colName") and "snacks has 1 row" in sd("rows") and "In row 2 of snacks, sold is 8" in sd("cell"),
      [sd(k) for k in ("missing", "kind", "cols", "colName", "rows", "cell")])
check("  an item, a list's length, a missing key, a key's value, an extra key, a number, an error: each said",
      'scores[1] is "a,b"' in sd("item") and "scores has 1 item" in sd("len") and 'prices has no key "tea"' in sd("key")
      and 'prices["tea"] is 3' in sd("val") and 'the key "pie"' in sd("extraKey") and "avg is 105.5" in sd("scalar") and "NameError" in sd("error"),
      [sd(k) for k in ("item", "len", "key", "val", "extraKey", "scalar", "error")])
check("output: the target printout, leading spaces kept, trailing spaces and the last blank lines dropped; input: its answers",
      n.get("outTarget") == {"lines": ["Name? Ava", "Hello, Ava!", "  Total:  $6"], "inputs": ["Ava", "3"]}, n.get("outTarget"))
check("  an empty target, input: on another kind, setup: on output: each refused", n.get("outBad") and all(n["outBad"]), n.get("outBad"))
jo2 = n.get("jout") or {}
su = lambda k: (jo2.get(k) or {}).get("say", "")
check("  the same printout (trailing spaces and blank lines aside): solved", (jo2.get("ok") or {}).get("solved") is True, jo2.get("ok"))
check("  the first different line and character, a space said as a space",
      'differ at character 6: the target has “,”, yours has a space' in su("comma") and 'differ at character 2: the target has a space, yours has “T”' in su("space")
      and (jo2.get("comma") or {}).get("line") == 1 and (jo2.get("comma") or {}).get("col") == 5, [su("comma"), su("space")])
check("  a missing line, an extra line, an error before the end, an error after it all matched: each said, none solved",
      "your output stops after line 2" in su("short") and "didn't print anything yet" in su("none") and "line 0" not in su("none") and "a line 4, “Bye”" in su("long") and "error before line 2" in su("errBefore")
      and "matches, but then the program stopped" in su("errAfter") and not any((jo2.get(k) or {}).get("solved") for k in ("short", "long", "errBefore", "errAfter")),
      [su(k) for k in ("short", "long", "errBefore", "errAfter")])
check("cases: a row a case — a call's value, a call's printing, a whole program with input() answered (INPUT any case); a # comment skipped",
      n.get("casesTarget") == [{"kind": "call", "call": "grade(95)", "want": '"A"'}, {"kind": "callprint", "call": 'greet("Ava")', "prints": "Hello, Ava!", "only": False},
        {"kind": "program", "inputs": ["95", "yes"], "prints": "You passed!", "only": False}], n.get("casesTarget"))
check("  prints only: read as its own kind of row, for a program and for a call",
      n.get("onlyRows") == [{"kind": "program", "inputs": ["3"], "prints": "Hi", "only": True}, {"kind": "callprint", "call": "f()", "prints": "Yo", "only": True}], n.get("onlyRows"))
q = n.get("quoted") or {}
check("  an answer in quotes keeps its spaces (a comma inside too), for cases and output puzzles; shown in quotes when it has spaces",
      q.get("cases") == ["  YES ", "no", "a, b"] and q.get("output") == [" Ava ", "3"] and 'With input "  YES ", your program printed nothing' in (q.get("said") or ""), q)
check("  a row that isn't a case, no rows, input: (a row gives its own): refused", n.get("casesBad") and all(n["casesBad"]), n.get("casesBad"))
jc2 = n.get("jc2") or {}
sc = lambda k: (jc2.get(k) or {}).get("say", "")
check("  every case right: solved, counted", (jc2.get("all") or {}).get("solved") is True and "3 of 3" in sc("all"), jc2.get("all"))
check("  the first wrong case said for its kind, with how many are right",
      "grade(95) gave 'B'. It should give \"A\". (2 of 3" in sc("wrong") and "There's no function grade yet" in sc("nofn")
      and 'greet("Ava") printed “Hi Ava”. It should print “Hello, Ava!”' in sc("printed")
      and "With input 95, yes, your program printed “Try again”. It should print “You passed!”" in sc("prog")
      and "your program stopped with an error: Line 2: ValueError" in sc("progErr") and "SyntaxError" in sc("whole"),
      [sc(k) for k in ("wrong", "nofn", "printed", "prog", "progErr", "whole")])
check("order: the program's lines with their indents, extra: lines, input:",
      n.get("orderParse") == {"target": [{"text": 'name = input("Name? ")', "indent": 0}, {"text": 'if name == "Ava":', "indent": 0},
        {"text": 'print("Hi, Ava!")', "indent": 1}, {"text": 'print("Hi, Ava!")', "indent": 0}], "extra": [{"text": 'if name = "Ava":', "indent": 0}], "inputs": ["Ava"]}, n.get("orderParse"))
check("  one line, or extra: on another kind: refused", n.get("orderBad") and all(n["orderBad"]), n.get("orderBad"))
check("  the shuffle is the same every time, and never hands it over in order", (n.get("shuffle") or {}) == {"same": True, "never": True}, n.get("shuffle"))
jr = n.get("jor") or {}
so2 = lambda k: (jr.get(k) or {}).get("say", "")
check("  in order: solved; with indent: yes, set right: solved", (jr.get("ok") or {}).get("solved") is True and (jr.get("indentOk") or {}).get("solved") is True, (jr.get("ok"), jr.get("indentOk")))
check("  nothing yet, a line out of place, the same words at the wrong depth, an extra line, too few, more/less indent: each said, never the answer",
      "Click the lines" in so2("empty") and "Line 2, “print(\"Hi, Ava!\")”, is in the wrong place" in so2("place")
      and "Line 3" in so2("sameWords") and "wrong place" in so2("sameWords") and "isn't part of this program" in so2("extra")
      and "needs 2 more lines" in so2("short") and "Line 2 needs more indent" in so2("more") and "Line 1 needs less indent" in so2("less"),
      [so2(k) for k in ("empty", "place", "sameWords", "extra", "short", "more", "less")])
check("grid: the picture in letters, any case, a # comment skipped", n.get("gridTarget") == [["R", "R", "R"], [".", "B", "."]], n.get("gridTarget"))
check("  a letter that isn't a colour, a short row, no rows: refused", n.get("gridBad") and all(n["gridBad"]), n.get("gridBad"))
jg = n.get("jg") or {}
sg = lambda k: (jg.get(k) or {}).get("say", "")
check("  the same picture: solved", (jg.get("ok") or {}).get("solved") is True, jg.get("ok"))
check("  the first different square said by row and col, with how many differ; a picture too small; an error",
      "Row 1, col 1 should be blue. Yours is empty." in sg("one") and "(1" not in sg("one") and "Row 0, col 1 should be red. Yours is green. (2 squares are different.)" in sg("many")
      and "Your grid is 1 row by 3 cols. The target is 2 rows by 3 cols." in sg("small") and "off the grid" in sg("error"), [sg(k) for k in ("one", "many", "small", "error")])
check("trace: watch:, after:, and the program", n.get("traceParse") == {"watch": ["n", "total"], "after": 3, "lines": 4}, n.get("traceParse"))
check("  after: a block's line, no watch:, after: past the end, a watch that isn't a name, watch: on another kind: refused",
      n.get("traceBad") and all(n["traceBad"]), n.get("traceBad"))
_tp = subprocess.run([sys.executable, "-c", n.get("traceProg") or "print('none')"], capture_output=True, text=True, timeout=60).stdout
check("  the snapshot is taken right AFTER the line (real Python: n and total each time line 3 has run)",
      '@@PUZZLE-TRACE@@{"rows": [[2, 2], [5, 7], [3, 10]], "error": ""}' in _tp, _tp[-200:])
check("  typed values: quotes optional, True any case, 7.0 is 7 — but capitals in words count, and empty is never 0",
      n.get("typed") == [True, True, True, True, False, False, True], n.get("typed"))
jt3 = n.get("jt2") or {}
st3 = lambda k: (jt3.get(k) or {}).get("say", "")
check("  the table right: solved; a wrong box said by row and name, never its value; empties counted",
      (jt3.get("ok") or {}).get("solved") is True and st3("wrong").startswith("Row 2: total isn't right yet") and "(2 boxes to fix.)" in st3("wrong")
      and "7" not in st3("wrong") and "by the time line 3 has run" in st3("first") and "1 box is still empty" in st3("blank"),
      [st3(k) for k in ("wrong", "first", "blank")])
check("moves: lamps (L), doors (D), the flag (F) and define: are read from the board",
      n.get("movesParse") == {"lamps": [[0, 2]], "doors": [[1, 1]], "flag": [1, 2], "define": ["stair"]}, n.get("movesParse"))
mb = n.get("movesBad") or []
check("  refused, saying why: lamps on an ask: puzzle, nothing to do, two flags, a define: that isn't a name, define: on a match puzzle, a square it doesn't know",
      len(mb) == 6 and all(mb) and "nothing to do" in mb[1] and "two flags" in mb[2] and "L (a lamp)" in mb[5], mb)
jm = n.get("jm") or {}
sm = lambda k: (jm.get(k) or {}).get("say", "")
check("  define: solved only when the function is made AND used (Python def; JavaScript function or arrow)",
      (jm.get("ok") or {}).get("solved") is True and (jm.get("jsDef") or {}).get("solved") is True and (jm.get("jsArrow") or {}).get("solved") is True
      and "teach the robot stair() with def stair():" in sm("noDef") and "never used it" in sm("unused") and "teach the robot" in sm("inComment"),
      [sm(k) for k in ("ok", "noDef", "unused", "inComment", "jsDef", "jsArrow")])
jmm = n.get("jmm") or {}
smm = lambda k: (jmm.get(k) or {}).get("say", "")
check("  define: Frog.move: solved only for def move(self) INSIDE class Frog, called on an object; a function outside, no self, another class or never called are said",
      (jmm.get("ok") or {}).get("solved") is True
      and all("write def move(self): inside class Frog" in smm(k) for k in ("outside", "noSelf", "otherClass"))
      and "never called it" in smm("uncalled") and "name.move()" in smm("uncalled"),
      [smm(k) for k in ("ok", "outside", "noSelf", "otherClass", "uncalled")])
jb = n.get("jmmBad") or []
check("  define: Class.method refused on a JavaScript puzzle, and a half-written one",
      len(jb) == 2 and jb[0] and "Python robot puzzle" in jb[0] and jb[1] and "isn't a name" in jb[1], jb)
check("  a lamp left off is said, with the command that switches it on; solved says what was done",
      "1 lamp still off (stand on it: robot.light_on())" in sm("dark") and sm("ok") == "🏁 Solved! The robot finished on the flag." or "lamp" in sm("ok"),
      [sm("dark"), sm("ok")])
check("says: and input: on a robot puzzle", n.get("saysParse") == {"inputs": ["pizza"], "says": "Right 2, down 3"}, n.get("saysParse"))
j2 = n.get("js2") or {}
check("  said it (any time in the run): solved, the words in the sentence whole, comma and all; said the wrong thing or nothing: said",
      (j2.get("ok") or {}).get("say") == "🏁 Solved! The robot finished on the flag and said “Right 2, down 3”."
      and "It should say “Right 2, down 3”" in (j2.get("wrong") or {}).get("say", "") and "didn't say anything" in (j2.get("none") or {}).get("say", ""),
      [(j2.get(k) or {}).get("say") for k in ("ok", "wrong", "none")])
check("  input: on a JavaScript or chart puzzle, says: on an ask: or match puzzle: refused", n.get("saysBad") and all(n["saysBad"]), n.get("saysBad"))
check("commands: names the only commands allowed (robot. and () optional)", n.get("only") == ["follow", "gems_left"], n.get("only"))
check("  a command that doesn't exist, or commands: on an ask: puzzle, is refused saying why",
      n.get("badOnly") and all(n["badOnly"]) and "jump" in n["badOnly"][0], n.get("badOnly"))

# ---------------------------------------------------------------- Chrome
import app as P                                              # noqa: E402
import accounts                                              # noqa: E402
from werkzeug.serving import make_server                     # noqa: E402


# The help page's examples (app.py NOTES_EXTRAS) are read as the page reads them.
HELP = [b for k, t, a_, b in P.NOTES_EXTRAS if k.startswith("puzzle")]
hr = subprocess.run(["node", "-e", """
global.window = {}; global.location = { pathname: "/x" };
require(process.argv[1]);
const out = JSON.parse(process.argv[2]).map(b => { try { window.IDEPuzzle._parse(b.replace(/^```puzzle\\n|```$/g, "")); return null; } catch (e) { return e.message; } });
console.log(JSON.stringify(out));
""", os.path.join(ROOT, "static", "puzzle.js"), json.dumps(HELP)], capture_output=True, text=True, timeout=60)
try:
    help_bad = json.loads(hr.stdout.strip())
except ValueError:
    help_bad = [hr.stderr[-300:]]
check("the help page's puzzle examples (thirty-six) can all be drawn", len(HELP) == 36 and not any(help_bad), (len(HELP), help_bad))


def find_chrome():
    for p in ("/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
              "/Applications/Chromium.app/Contents/MacOS/Chromium"):
        if os.path.exists(p):
            return p
    for name in ("google-chrome", "google-chrome-stable", "chromium", "chromium-browser"):
        if shutil.which(name):
            return shutil.which(name)
    return None


NOTES = """locked: yes
# The puzzle

```puzzle
ask: Which way?
R # G
. . .
```

---

# After it

You got here.
"""

chrome = find_chrome()
if not chrome:
    print("Chrome is needed.")
    sys.exit(1)

db = P.SessionLocal()
t = accounts.User(google_sub="t", email="teacher@example.org", name="Teach")
s = accounts.User(google_sub="s", email="kid@example.org", name="Kid Student")
db.add_all([t, s])
db.commit()
sid = s.id
ROBOT_NOTES = """# Robot

```puzzle
max lines: 2
R . . . G
```

```puzzle
R G

R
G
```

```puzzle
lang: js
max lines: 3
R . . . G
```

```puzzle
chart: bar
target: Popcorn 12, Nachos 7, Pretzels 9
```

```puzzle
chart: line
target: 2011 103, 2012 101, 2013 99
```
"""
# Match puzzles: a page, a query's result, and PHP — which runs only where PHP is (a PHP lesson's editor).
PAGE_T = '<h1 style="color: firebrick; text-align: center">Menu</h1>\n<ul><li>Tea</li><li>Cake</li></ul>'
SQL_SETUP = "CREATE TABLE snacks (name TEXT, price INTEGER);\nINSERT INTO snacks VALUES ('Popcorn', 3), ('Nachos', 5), ('Pretzel', 2);"
MATCH_NOTES = """# Match

```puzzle
match: page
target:
%s
```

```puzzle
match: sql
code: SELECT
setup:
%s
target:
| name | price |
|---|---|
| Nachos | 5 |
| Popcorn | 3 |
```

```puzzle
match: sql
order: any
setup:
%s
target:
name | price
Popcorn | 3
Pretzel | 2
```

```puzzle
match: php
target:
<h1>Menu</h1>
```

```puzzle
match: objects
code: class Pet:
code:     def __init__(self, name):
code:         self.name = name
code:         self.energy = 10
target:
rex = Pet(name="Rex", energy=6)
tom = Pet(name="Tom", energy=10)
```

```puzzle
match: data
code: import pandas as pd
target:
snacks =
| snack | sold |
| Popcorn | 12 |
| Nachos | 7 |

scores = [3, 5, 2]
prices = {"tea": 2, "cake": 4}
```

```puzzle
match: output
input: Ava, 3
target:
Name? Ava
Tickets? 3
Hello, Ava!
  Total:  $6
```

```puzzle
match: cases
target:
grade(95) -> "A"
grade(72) -> "C"
greet("Ava") -> prints Hello, Ava!
input 95 -> prints You passed!
input 40 -> prints Try again
tenth(3) -> 0.3
input 70 -> prints only You passed!
input 100 -> prints only Perfect 100
input " 95  " -> prints You passed!
```

```puzzle
match: order
input: Ava
target:
name = input("Name? ")
if name == "Ava":
    print("Hi, Ava!")
else:
    print("Who are you?")
extra:
if name = "Ava":
```

```puzzle
match: order
indent: yes
target:
for i in range(2):
    print("Hi")
print("Bye")
```

```puzzle
match: grid
target:
R R R R
. B . B
```

```puzzle
match: trace
watch: n, total
after: 3
target:
total = 0
for n in [2, 5, 3]:
    total = total + n
print(total)
```

```puzzle
match: train
start: red, blue
target: red, green, blue, yellow
```

```puzzle
match: lights
target:
Y . .

. Y .

. . Y
```

```puzzle
match: conveyor
fields: color, weight
target:
red, 3 -> left
blue, 7 -> right
red, 12 -> trash
```

```puzzle
match: launch
wall: 5, 4
target: 12
```
""" % (PAGE_T, SQL_SETUP, SQL_SETUP)
db.add(accounts.Assignment(slug="match", app="pyide", teacher_id=t.id, title="Match", code="",
                           files=json.dumps({"notes.md": MATCH_NOTES})))
db.add(accounts.Assignment(slug="phpmatch", app="flaskide", teacher_id=t.id, title="PHP match", code="",
                           files=json.dumps({"index.php": "<?php echo 'site'; ?>\n",
                                             "notes.md": "# PHP\n\n```puzzle\nmatch: php\ntarget:\n<h1>Menu</h1>\n<p>2 items</p>\n```\n"})))
MOVES_NOTES = """# Moves

```puzzle
R . L
# D #
. . F
```

```puzzle
define: stair
max lines: 6
R . # # #
# . . # #
# # . . #
# # # . G
```

```puzzle
lang: js
R L . L L
```

```puzzle
input: pizza
says: pizza
code: snack = input("Snack? ")
R . . F
```
"""
KEYMOVE_NOTES = """# Moves the 100 Days way

`robot.move("right")` takes the robot one square right.

```puzzle
R . . G
```

---

## Next
"""
db.add(accounts.Assignment(slug="keymove", app="pyide", teacher_id=t.id, title="Key", code="",
                           files=json.dumps({"notes.md": KEYMOVE_NOTES})))
db.add(accounts.Assignment(slug="moves", app="pyide", teacher_id=t.id, title="Moves", code="",
                           files=json.dumps({"notes.md": MOVES_NOTES})))
db.add(accounts.Assignment(slug="robot", app="pyide", teacher_id=t.id, title="Robot", code="",
                           files=json.dumps({"notes.md": ROBOT_NOTES})))
db.add(accounts.Assignment(slug="puzzle", app="pyide", teacher_id=t.id, title="Puzzle", code="",
                           files=json.dumps({"notes.md": NOTES})))
db.commit()
db.close()

server = make_server("127.0.0.1", 0, P.app, threaded=True)
threading.Thread(target=server.serve_forever, daemon=True).start()
sign = P.app.session_interface.get_signing_serializer(P.app)
setup = os.path.join(TMP, "setup.json")
with open(setup, "w") as f:
    json.dump({"base": "http://127.0.0.1:%d" % server.server_port, "page": "/a/puzzle", "robot": "/a/robot", "moves": "/a/moves", "keymove": "/a/keymove", "match": "/a/match", "phpmatch": "/a/phpmatch",
               "student": sign.dumps({"uid": sid})}, f)
run = subprocess.run(["node", os.path.join(HERE, "puzzle_browser.mjs"), setup, chrome],
                     cwd=ROOT, capture_output=True, text=True, timeout=600)
try:
    r = json.loads(run.stdout.strip().splitlines()[-1])
except (ValueError, IndexError):
    r = {"error": run.stdout[-300:] + run.stderr[-300:]}

print("A puzzle on the slide (Chrome, real Python)")
check("the browser run finished", not r.get("error"), r.get("error", ""))
check("the block is a board (6 squares, a wall, the gem, the robot) and a box to type in",
      r.get("board") == {"cells": 6, "walls": 1, "gems": 1, "robots": 1, "box": True}, r.get("board"))
check("an unsolved puzzle holds a locked slide", r.get("heldBefore") is True, r.get("heldBefore"))
# The teacher (Nov 2026): "lets allow copy and paste in the puzzle input boxes".
pt = r.get("ptyped") or {}
check("the puzzle box has the editor's code colors (a CodeMirror)", r.get("pcm") is True and "for" in (pt.get("keyword") or []), (r.get("pcm"), pt))
check("  Enter after a colon indents the next line by itself (typed key by key)", pt.get("value") == "for n in range(2):\n    print(n)", pt.get("value"))
check("  a paste into it goes in (puzzles allow paste)", pt.get("pasted") is True, pt.get("pasted"))
check("  an empty box shows the puzzle's own placeholder", pt.get("placeholder") not in (None, "none", '"Type it here"'), pt.get("placeholder"))
check("  a value set on the textarea shows in the colored box", pt.get("cleared") == "", pt.get("cleared"))
check("  paste and drop into the box are allowed (not a Try It box)", r.get("pasteRefused") is False and r.get("dropRefused") is False,
      (r.get("pasteRefused"), r.get("dropRefused")))
check("the run stops at the first question: what was printed, then the question and a box to answer",
      r.get("firstAsk") == {"text": "Robot ready!", "prompt": "Which way? "}, r.get("firstAsk"))
check("  an answer moves the robot, and the program goes on to the next question",
      r.get("afterDown") == {"r": "1", "c": "0", "asks": 1, "echo": True}, r.get("afterDown"))
check("too few questions: not solved, saying how many steps are left",
      (r.get("short") or {}).get("solved") is False and "2 steps from the gem" in (r.get("short") or {}).get("say", ""), r.get("short"))
check("  and the slide is still held", r.get("heldShort") is True)
check("a wall: the robot bumps and stays", r.get("bump") == {"r": "0", "c": "0", "say": True}, r.get("bump"))
check("a question it doesn't listen to: it stays, and says which it does",
      r.get("deaf") == {"r": "0", "c": "0", "say": True}, r.get("deaf"))
check("a prompt with no space: a tip that the answer is squashed", r.get("squash") is True, r.get("squash"))
check("an error in the program: shown, and not solved", r.get("error1") == {"err": True, "solved": False}, r.get("error1"))
check("enough questions, answered right: solved", r.get("solved") is True, r.get("solved"))
check("  which opens the locked slide", r.get("heldAfter") is False, r.get("heldAfter"))
check("a reload keeps what was typed, and that it was solved",
      r.get("kept") == {"code": True, "solved": True, "held": False}, r.get("kept"))
rb = r.get("robot") or {}
print("A robot puzzle: commands (Chrome, real Python)")
check("a loop in the line limit: the robot walks, the gem is taken, solved",
      rb.get("loop") == {"solved": True, "c": "4", "gotGem": True}, rb.get("loop"))
check("  the limit is said above the box", rb.get("limitShown") is True, rb.get("limitShown"))
check("the same steps written out, over the limit: not solved, though the gem was got",
      (rb.get("long") or {}).get("solved") is False and "allows 2" in (rb.get("long") or {}).get("say", ""), rb.get("long"))
k = rb.get("key") or {}
check("the robot's key: under the box in a narrow notes pane, in robot.right() for a class that learned it, only what the board has",
      k.get("under") is True and "robot.right()" in k.get("text", "") and "robot.move(" not in k.get("text", "")
      and "light_on" not in k.get("text", ""), k)
check("  a JavaScript puzzle's key in JavaScript's names; a chart puzzle has none",
      'robot.isWall("right");' in k.get("jsText", "") and k.get("chartKey") is False, k)
km = r.get("keyMove") or {}
check("on a full-screen reading slide the key sits to the right of the box", km.get("wide") is True and km.get("right") is True, km)
check("a lesson that teaches robot.move(\"right\"): its key and empty box say robot.move, never robot.right()",
      'robot.move("right")' in km.get("key", "") and "robot.right(" not in km.get("key", "") and km.get("ph") == 'robot.move("right")', km)
q = rb.get("query") or {}
check("the robot answers about the board: a wall next to it, the edge, no gem past a wall, gems left",
      q.get("text") == "False True False 1\n", q)
b = rb.get("bump") or {}
check("a bump is a step that goes nowhere, and the program goes on",
      b.get("first") == {"at": [0, 0], "bump": "edge"} and b.get("n") == 5 and b.get("left") == 0, b)
e = rb.get("error") or {}
check("an error mid-way: said in a sentence, the steps before it kept",
      "AttributeError" in e.get("error", "") and e.get("n") == 1, e)
w = rb.get("badWay") or {}
check("a way it doesn't know is an error that says which ways it knows", "'right', 'left', 'up' and 'down'" in w.get("error", ""), w)
f = rb.get("forever") or {}
check("a loop that never ends is stopped at 500 steps, saying so, well inside the time limit",
      "500 steps" in f.get("error", "") and f.get("ms", 99999) < 4000, f)
fo = rb.get("follow") or {}
check("robot.follow(order) walks an object's .way and .steps", fo.get("ok") == {"left": 0, "error": ""}, fo.get("ok"))
check("  with commands: follow, a plain robot.right() is refused, saying what's allowed",
      "only does robot.follow()" in fo.get("refused", ""), fo.get("refused"))
check("  an object without .way and .steps is an error that says what follow needs",
      ".way and a .steps" in fo.get("noAttr", ""), fo.get("noAttr"))
j = rb.get("js") or {}
check("JavaScript: a page whose <script> drives the robot solves it; the page's HTML lines don't count against the limit",
      (j.get("solved") or {}).get("solved") is True, j.get("solved"))
check("  console.log goes under the box as the console", "Console:" in (j.get("solved") or {}).get("screen", "") and "got it" in (j.get("solved") or {}).get("screen", ""), j.get("solved"))
check("  the same code with no <script>: nothing ran, and why", (j.get("noScript") or {}).get("solved") is False
      and "inside <script>" in (j.get("noScript") or {}).get("say", ""), j.get("noScript"))
check("  the robot answers in JavaScript (isWall, seesGem, gemsLeft), and alert() shows as 🔔",
      "true false 1" in (j.get("ask") or {}).get("screen", "") and "🔔 Hi" in (j.get("ask") or {}).get("screen", ""), j.get("ask"))
check("  a loop that never ends is stopped, saying so", "still running" in (j.get("forever") or {}).get("screen", "")
      and (j.get("forever") or {}).get("solved") is False, j.get("forever"))
check("  a typo is an error shown under the box, not solved", "SyntaxError" in (j.get("typo") or {}).get("screen", "")
      and (j.get("typo") or {}).get("solved") is False, j.get("typo"))
ch = rb.get("chart") or {}
check("a chart puzzle: pandas and plt.bar matching the target: solved, its chart shown beside the target",
      (ch.get("bar") or {}).get("solved") is True and (ch.get("bar") or {}).get("img") is True, ch.get("bar"))
pl = rb.get("preload") or {}
try:
    took = float((pl.get("text") or "").strip())
except ValueError:
    took = None
check("pandas and pyplot are imported before the program's clock starts: its own import is instant",
      took is not None and took < 0.3, pl)
# The FIRST chart run in the worker: Python shows a warning once per line, so a later run would hide it.
check("  plt.show() says nothing about being non-interactive (the first chart run)",
      "screen" in (ch.get("barOff") or {}) and "interactive" not in ch["barOff"]["screen"],
      ch.get("barOff"))
check("  a wrong height: not solved, saying which", "Nachos bar is 8 tall" in (ch.get("barOff") or {}).get("say", ""), ch.get("barOff"))
check("  a run that draws nothing isn't given the last run's chart", "didn't draw" in (ch.get("none") or {}).get("say", ""), ch.get("none"))
check("  pandas' own .plot(kind=\"bar\") is read the same as plt.bar", (ch.get("dfPlot") or {}).get("solved") is True, ch.get("dfPlot"))
check("a line puzzle: plt.plot(years, minutes) solved; swapped is told so",
      (ch.get("line") or {}).get("solved") is True and "FIRST thing goes across" in (ch.get("swapped") or {}).get("say", ""),
      (ch.get("line"), ch.get("swapped")))
check("two boards, one program with an if: solved", rb.get("ifSolved") is True, rb.get("ifSolved"))
m = rb.get("memorised") or {}
check("  a path learned by heart: board 2 fails, and one program must work on every board",
      m.get("solved") is False and "Board 2" in m.get("say", "") and "every board" in m.get("say", ""), m)

mt = r.get("match") or {}
pg = mt.get("page") or {}
check("a page puzzle: the target's styles from a <style> block in theirs: solved (computed, not written the same)",
      (pg.get("css") or {}).get("solved") is True, pg.get("css"))
check("  a missing colour: which, as #hex", "color" in (pg.get("noColor") or {}).get("say", "") and "#b22222" in (pg.get("noColor") or {}).get("say", ""), pg.get("noColor"))
check("  a missing item: the next the target has", "<li> that says “Cake”" in (pg.get("missing") or {}).get("say", ""), pg.get("missing"))
check("  their page's scripts never run (the frame is sandboxed): a page a script would write isn't solved",
      (pg.get("script") or {}).get("solved") is False, pg.get("script"))
sq = mt.get("sql") or {}
check("a SQL puzzle: The tables shows the setup's rows", sq.get("tables") == ["snacks", 3], (sq.get("tables"), sq.get("panel")))
check("  the right query, ORDER BY and all, after a SELECT that isn't (the LAST is the result): solved, its result shown", (sq.get("right") or {}).get("solved") is True and sq.get("shown") is True, sq.get("right"))
check("  no ORDER BY: the right rows, in the wrong order, said", "ORDER BY" in (sq.get("unordered") or {}).get("say", ""), sq.get("unordered"))
check("  a typo: SQLite's words", "no such column" in (sq.get("typo") or {}).get("say", ""), sq.get("typo"))
check("  order: any — any order is right", (sq.get("anyOrder") or {}).get("solved") is True, sq.get("anyOrder"))
ob = mt.get("objects") or {}
check("an objects puzzle: the target drawn as cards (variable : Class, an attribute a row)",
      ob.get("targetCards") == ["rex : Pet", "tom : Pet"], ob.get("targetCards"))
check("  rex made, its energy not changed yet (tom not made): the first difference said, in the target's order; the row marked",
      "rex.energy is 10. In the target it's 6." in (ob.get("short") or {}).get("say", "")
      and (ob.get("short") or {}).get("diffRows") == ["energy"], ob.get("short"))
check("  both made, one attribute changed: solved, what the program printed shown too",
      (ob.get("right") or {}).get("solved") is True and "made two" in (ob.get("right") or {}).get("screen", ""), ob.get("right"))
check("  an error: its line and Python's words", "Line 6: NameError" in (ob.get("error") or {}).get("say", ""), ob.get("error"))
da = mt.get("data") or {}
check("a data puzzle: the target drawn — a table, a list as numbered boxes, a dictionary", da.get("drawn") == {"tables": 1, "cells": 3, "dictRows": 2}, da.get("drawn"))
check("  whole numbers in the target show as whole numbers on its cards (3, not 3.0)", (da.get("drawnText") or "").find("3.0") < 0 and "12" in (da.get("drawnText") or ""), da.get("drawnText"))
check("  real pandas: a table one row short said, the list's wrong box marked",
      "snacks has 1 row" in (da.get("short") or {}).get("say", "") and da.get("shortDiff") == ["1"], (da.get("short"), da.get("shortDiff")))
check("  code run with a _____ still in it: told to fill in the blanks, not Python's NameError",
      (da.get("blank") or {}).get("say", "").startswith("Fill in every _____ first") and "NameError" not in (da.get("blank") or {}).get("say", ""), da.get("blank"))
check("  all three right, pandas and all: solved", (da.get("right") or {}).get("solved") is True, da.get("right"))
op = mt.get("output") or {}
check("an output puzzle: the target printout drawn a line a row, numbered; says what input() is answered",
      op.get("target") == ["1Name? Ava", "2Tickets? 3", "3Hello, Ava!", "4  Total:  $6"] and "answering Ava, 3" in (op.get("cap") or ""), op)
check("  real Python, input() answered from input:, one space missing: the line and its character marked",
      "differ at character" in (op.get("off") or {}).get("say", "") and op.get("offMark") == {"line": "4", "char": "T"}, (op.get("off"), op.get("offMark")))
check("  one question too many: said in the puzzle's words", "more questions than this puzzle answers (it answers 2: Ava, 3)" in (op.get("tooMany") or {}).get("say", ""), op.get("tooMany"))
check("  the right program: solved", (op.get("right") or {}).get("solved") is True, op.get("right"))
cs = mt.get("cases") or {}
check("a cases puzzle: the table drawn (Case, Should give, Yours), every row ○", cs.get("table") == {"head": ["Case", "Should give", "Yours", ""], "marks": "○○○○○○○○○"}, cs.get("table"))
check("  real Python: grade only gets A, no greet, the program passes everyone — each row its own ✓/✗, the first wrong said",
      cs.get("half", {}).get("marks") == "✓✗✗✓✗✗✓✗✓" and 'grade(72) gave "A". It should give "C".' in (cs.get("half") or {}).get("say", ""), cs.get("half"))
check("  a whole-program row with its answer, and the function rows, in one program that asks input() at the top: all right, solved (3 * 0.1 is the target's 0.3)",
      (cs.get("right") or {}).get("solved") is True and cs.get("right", {}).get("marks") == "✓✓✓✓✓✓✓✓✓", cs.get("right"))
check("  prints only: a line that ENDS with the answer (Perfect 100, answering 100) is printed output, not the question", cs.get("right", {}).get("marks", "").endswith("✓"), cs.get("right"))
check("  prints only: the other branch printing too is ✗, and said", cs.get("both", {}).get("marks", "")[6:7] == "✗"
      and "With input 70, your program printed “You passed! / Try again”. It should print only “You passed!”." in (cs.get("both") or {}).get("say", ""), cs.get("both"))
od = mt.get("order") or {}
check("an order puzzle: every line, extra included, to use; nothing built; no box to type in",
      od.get("start") == {"pool": 6, "built": 0, "typing": False}, od.get("start"))
check("  built with the extra line: said; built in order: solved, and what it built is run (input: answering)",
      "isn't part of this program" in (od.get("withExtra") or {}).get("say", "") and (od.get("right") or {}).get("solved") is True
      and "Hi, Ava!" in (od.get("ran") or ""), (od.get("withExtra"), od.get("right"), od.get("ran")))
check("  what's built is kept over a reload; ↺ Start over puts every line back", od.get("kept") == 5 and od.get("over") == {"pool": 6, "built": 0}, (od.get("kept"), od.get("over")))
check("  indent: yes — lines come flat, ◀ ▶ set them, and it's solved once they're right",
      (od.get("indent") or {}).get("flat") is True and (od.get("indent") or {}).get("solved") is True, od.get("indent"))
gr = mt.get("grid") or {}
check("a grid puzzle: the target drawn as 8 squares, 6 coloured", gr.get("target") == {"squares": 8, "coloured": 6}, gr.get("target"))
check("  a loop that paints the top row only: the first missing square said, and outlined on theirs",
      "Row 1, col 1 should be blue. Yours is empty. (2 squares are different.)" in (gr.get("top") or {}).get("say", "") and gr.get("topDiff") == 2, (gr.get("top"), gr.get("topDiff")))
check("  painting off the grid: said in a sentence", "off the grid: rows go from 0 to 1" in (gr.get("off") or {}).get("say", ""), gr.get("off"))
check("  two loops (or a 2D list called grid): solved", (gr.get("loops") or {}).get("solved") is True and (gr.get("list") or {}).get("solved") is True, (gr.get("loops"), gr.get("list")))
tc = mt.get("trace") or {}
check("a trace puzzle: the program numbered with line 3 marked, and a table of 3 rows (the program was run for them), no box to type in",
      tc.get("drawn") == {"lines": 4, "marked": "3", "rows": 3, "cols": ["Time", "n", "total"], "typing": False}, tc.get("drawn"))
check("  a wrong box marked and said; then right: solved; what was typed is kept over a reload",
      "Row 2: total isn't right yet" in (tc.get("wrong") or {}).get("say", "") and tc.get("marked") == 1
      and (tc.get("right") or {}).get("solved") is True and tc.get("kept") == ["2", "2", "5", "7", "3", "10"], tc)
check("  the trace table never makes the notes scroll sideways", tc.get("fits") is True, tc.get("fits"))
mv = r.get("moves") or {}
check("the robot's key on a lamp-and-door board lists turning on the lamp and opening the door",
      "robot.light_on()" in mv.get("key", "") and 'robot.open("right")' in mv.get("key", ""), mv.get("key"))
check("lamps, a door and the flag drawn: 💡 off, 🚪 shut, 🏁", mv.get("drawn") == {"lamps": 1, "doors": 1, "flags": 1, "on": 0, "open": 0}, mv.get("drawn"))
check("  the robot walks into a shut door: a bump; a lamp it never switched on, and off the flag: said",
      "lamp still off" in (mv.get("dark") or {}).get("say", "") and "not on the flag" in (mv.get("dark") or {}).get("say", "") and (mv.get("dark") or {}).get("solved") is False,
      mv.get("dark"))
check("  switch on, open, walk through, finish on the flag: solved — the lamp drawn lit, the door drawn open",
      (mv.get("solved") or {}).get("solved") is True and mv.get("after") == {"on": 1, "open": 1}, (mv.get("solved"), mv.get("after")))
check("  robot.say() shows its words in a bubble over the robot", mv.get("bubble") == {"text": "Lights on!", "shown": True}, mv.get("bubble"))
check("  a long say() in a small board's top corner shows whole, above the robot, its tail at the robot, outside the board's clipping",
      mv.get("whole") == {"seen": True, "inBoard": False, "above": True, "near": True, "tail": True}, mv.get("whole"))
check("  real Python: is_door, is_wall (a door isn't a wall), on_lamp, and a second light_on is a bump",
      mv.get("query") == "True False True False\n" and mv.get("twice") == "nolamp", (mv.get("query"), mv.get("twice")))
check("define: stair — moves written out, no function: told to teach the robot stair() (and over the line limit)",
      "teach the robot stair()" in (mv.get("noDef") or {}).get("say", "") and (mv.get("noDef") or {}).get("solved") is False, mv.get("noDef"))
check("  the slide says the new move it wants before any run", mv.get("asked") is True, mv.get("asked"))
check("  with def stair(): and a loop: solved", (mv.get("withDef") or {}).get("solved") is True, mv.get("withDef"))
check("a robot puzzle's input() answered from input:, and says: checks what the variable holds — robot.say(\"snack\") is the label",
      (mv.get("sayRight") or {}).get("solved") is True and "It should say “pizza”" in (mv.get("sayLabel") or {}).get("say", ""), (mv.get("sayRight"), mv.get("sayLabel")))
check("JavaScript: robot.onLamp() and robot.lightOn() in a loop light every lamp", (mv.get("js") or {}).get("solved") is True, mv.get("js"))
tn = mt.get("train") or {}
check("a train puzzle: the target's cars drawn with their indexes under them, the start train under it",
      tn.get("drawn") == {"target": ["red0", "green1", "blue2", "yellow3"], "mine": ["red0", "blue1"]}, tn.get("drawn"))
check("  only appended: train[1] said by its index, the wrong cars outlined; the last change shown as code",
      'train[1] should be "green". Yours is "blue".' in (tn.get("short") or {}).get("say", "") and tn.get("diff", 0) >= 2
      and tn.get("op") == "train.append('yellow')", (tn.get("short"), tn.get("diff"), tn.get("op")))
check("  a new list (train = [...]) isn't the exercise: said; insert and append: solved",
      "instead of making a new list" in (tn.get("replaced") or {}).get("say", "") and (tn.get("right") or {}).get("solved") is True, (tn.get("replaced"), tn.get("right")))
check("  their train is on the screen after a run (a run hides every figure first)", tn.get("shownAfter") is True, tn.get("shownAfter"))
lt = mt.get("lights") or {}
check("a light show: the target plays on a loop (its frame changes by itself)", lt.get("looped") is True, lt.get("looped"))
check("  lights left on (no clear()): frame 2 said, row and col", "Frame 2: row 0, col 0 should be off. Yours is yellow." in (lt.get("noClear") or {}).get("say", ""), lt.get("noClear"))
check("  clear, light, show in a loop: solved, three frames", (lt.get("right") or {}).get("solved") is True and lt.get("frames") == "3", (lt.get("right"), lt.get("frames")))
cv = mt.get("conveyor") or {}
check("a conveyor: three crates on the belt, three bins", cv.get("drawn") == {"crates": 3, "bins": ["left", "right", "trash"]}, cv.get("drawn"))
check("  no rule for heavy crates: the heavy red crate lands in left, marked ✗, and said (2 of 3)",
      "went to left. It belongs in trash. (2 of 3 right.)" in (cv.get("wrong") or {}).get("say", "") and cv.get("marks") == ["ok", "ok", "no"], (cv.get("wrong"), cv.get("marks")))
check("  if / elif / else: solved, each crate in its bin", (cv.get("right") or {}).get("solved") is True and cv.get("binned") == {"left": 1, "right": 1, "trash": 1}, (cv.get("right"), cv.get("binned")))
ln = mt.get("launch") or {}
check("a launch: the field drawn with its target pad and the wall", ln.get("drawn") == {"pads": 1, "walls": 1}, ln.get("drawn"))
check("  too low: hits the wall, said; too short: how far short", "hit the wall" in (ln.get("wall") or {}).get("say", "") and "short" in (ln.get("short") or {}).get("say", ""), (ln.get("wall"), ln.get("short")))
check("  the right angle and power: solved, its arc drawn landing on the target", (ln.get("right") or {}).get("solved") is True and abs(float(ln.get("land") or 0) - 12) <= 0.6, (ln.get("right"), ln.get("land")))
check("a PHP puzzle where there's no PHP: says where it runs", "PHP lesson" in (mt.get("phpHere") or ""), mt.get("phpHere"))
ph = r.get("php") or {}
check("a PHP puzzle in a PHP lesson's editor: its PHP runs, and the page it makes is matched: solved",
      (ph.get("right") or {}).get("solved") is True, ph)
check("  a PHP error is said in PHP's own sentence with its line, not the runtime's dump; not solved",
      (ph.get("broken") or {}).get("solved") is False and "Parse error on line 3: syntax error" in (ph.get("broken") or {}).get("say", "")
      and "exit code" not in (ph.get("broken") or {}).get("say", "") and "<b>" not in (ph.get("broken") or {}).get("say", ""), ph.get("broken"))

db = P.SessionLocal()
kept = db.query(accounts.TestResult).count()
db.close()
check("practice: nothing posted", kept == 0, kept)

server.shutdown()
shutil.rmtree(TMP, ignore_errors=True)
failed = results.count(False)
print("\n%s (%d checks, %d failed)" % ("ALL PASSED" if not failed else "SOME FAILED", len(results), failed))
sys.exit(1 if failed else 0)
