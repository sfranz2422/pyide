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
out.judgeError = P._judge(q, "a", [ok, { error: "Line 1: NameError", trace: { events: [{ at: [0, 1] }], left: 0 } }]);
try { out.only = P._parse("commands: robot.follow(), gems_left\nR G").only; } catch (e) { out.only = e.message; }
out.badOnly = []; for (const t of ["commands: jump\nR G", "ask: Which way?\ncommands: follow\nR G"]) {
  try { P._parse(t); out.badOnly.push(null); } catch (e) { out.badOnly.push(e.message); }
}
out.js = (() => { try { const j = P._parse("lang: js\ncommands: isWall, right\nR G"); return { lang: j.lang, only: j.only }; } catch (e) { return e.message; } })();
out.jsBad = []; for (const t of ["lang: js\ncommands: is_wall\nR G", "lang: ruby\nR G", "lang: js\nask: Which way?\nR G"]) {
  try { P._parse(t); out.jsBad.push(null); } catch (e) { out.jsBad.push(e.message); }
}
out.scripts = P._scriptsOf('<h1>x</h1>\n<script>let a = 1;</script>\n<p>robot.right()</p>\n<SCRIPT type="text/javascript">\nrobot.right(a);\n</SCRIPT>');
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
check("  a robot that never moved is told how to move it", "robot.right()" in (n.get("judgeStill") or {}).get("say", ""), n.get("judgeStill"))
check("  an error is never solved", (n.get("judgeError") or {}).get("solved") is False, n.get("judgeError"))
check("an ask: puzzle keeps to one gem, one board, and a question", n.get("askLimits") and all(n["askLimits"]), n.get("askLimits"))
check("lang: js — a web lesson's puzzle, its commands in JavaScript's names (isWall)",
      n.get("js") == {"lang": "js", "only": ["isWall", "right"]}, n.get("js"))
check("  Python's names on a js puzzle, a language it doesn't know, and ask: on js, are refused",
      n.get("jsBad") and all(n["jsBad"]), n.get("jsBad"))
check("  the page's JavaScript is what's inside its <script> tags, in order, any case; never the page's text",
      n.get("scripts") == ["let a = 1;", "\nrobot.right(a);\n"], n.get("scripts"))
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
check("the help page's puzzle examples (five) can all be drawn", len(HELP) == 5 and not any(help_bad), (len(HELP), help_bad))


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
    json.dump({"base": "http://127.0.0.1:%d" % server.server_port, "page": "/a/puzzle", "robot": "/a/robot",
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

db = P.SessionLocal()
kept = db.query(accounts.TestResult).count()
db.close()
check("practice: nothing posted", kept == 0, kept)

server.shutdown()
shutil.rmtree(TMP, ignore_errors=True)
failed = results.count(False)
print("\n%s (%d checks, %d failed)" % ("ALL PASSED" if not failed else "SOME FAILED", len(results), failed))
sys.exit(1 if failed else 0)
