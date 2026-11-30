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
check("the help page's puzzle examples (three) can all be drawn", len(HELP) == 3 and not any(help_bad), (len(HELP), help_bad))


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
