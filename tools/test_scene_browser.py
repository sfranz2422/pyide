#!/usr/bin/env python3
"""Scenes (notes.js ```scene), in Chrome.

    python3 tools/test_scene_browser.py
    SCENE_SHOT=/some/dir python3 tools/test_scene_browser.py   # and screenshots

The teacher (Dec 2026), for self-paced lessons: "i just want cloud boxes and
talk boxes above the characters heads, with animation code being typed to
explain a concept" — no voice, no story. A ```scene is a stage: the robot
and a student, a talk box or a thought cloud over whoever speaks, and a
board where code types itself and its output appears. Played through once
(or skipped to the end), a `locked: yes` slide lets the student on.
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
os.environ["DATABASE_URL"] = "sqlite:///" + os.path.join(TMP, "scene.db")
os.environ["TEACHER_EMAILS"] = "teacher@example.org"
os.environ["SECRET_KEY"] = "k" * 32
os.environ.pop("ALLOWED_EMAIL_DOMAINS", None)
sys.path.insert(0, ROOT)
import app as P                                              # noqa: E402
import accounts                                              # noqa: E402
from werkzeug.serving import make_server                     # noqa: E402

results = []


def check(label, ok, detail=""):
    results.append(bool(ok))
    print("  %-4s %-80s %s" % ("ok" if ok else "FAIL", label, "" if ok else str(detail)[:400]))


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
# Scenes

---

## Watch

```scene
Robo: Every answer goes in a box called `rider`.
Ava thinks: Can I open it twice?
code: rider = input("Rider name: ")
code: print("Go,", rider)
guess: What will this print?
- [ ] Go,rider
- [x] Go, Jett
hint: `rider` holds the answer
output: Go, Jett
board: One box, many uses
guess: How many boxes are on the board?
answer: 1
answer: one
Robo: `Jett` came from `rider`, and `nope` isn't on the board.
Ava (happy): As many times as you like!
oops this line
```

---

## After

Done.

---

## Files

```scene
Robo: Watch what goes where.
code: name = input("Name? ")
output: Name?
input: Rex
code: with open("team.txt", "w") as fo:
code:     fo.write(f"{name}\\n")
wipe team.txt
file team.txt: Rex
file team.txt: Mo
code: with open("team.txt", "r") as fo:
code:     print(fo.readline())
read team.txt: Rex
output: Rex
output: TypeError: oops
```

---

## Film

```scene
card: Two hours earlier…
Robo: This is our classroom.
enter: Sam
Sam (shocked): My game won't save!
code: save_the_game_for_every_single_player_in_the_whole_class_now()
zoom: board
output: NameError: save
wide
room: arcade
zoom: Sam
exit: Sam
clear
code: total = 2 + 3
code: print(total)
zoom: board
guess: Is the code still on the board, right where it was before the question came up?
- [x] yes, both lines of it are still there to read while you answer
- [ ] no, the board was wiped clean the moment the question came up
- [ ] only the first line is left on the board, and the second is gone
zoom: nobody
room: moon
```

---

## SQL

```scene
Lily: Which pets are cats?
code: SELECT name FROM pets
code: WHERE kind = 'cat'; -- only cats
output: Tom
```

---

## PHP

```scene
Kai: Who's on the page?
code: <?php
code: $customer = 'Sam'; // the shopper
code: ?>
code: <h2>Hi, <?= $customer ?>!</h2>
output: Hi, Sam!
```
"""

chrome = find_chrome()
if not chrome or not shutil.which("node"):
    print("Chrome and node are needed.")
    sys.exit(1)

db = P.SessionLocal()
t = accounts.User(google_sub="t", email="teacher@example.org", name="Teach")
s = accounts.User(google_sub="s", email="kid@example.org", name="Kid Student")
db.add_all([t, s])
db.commit()
db.add(accounts.Assignment(slug="scenenotes", app="pyide", teacher_id=t.id, title="Scene", code="print('start')\n",
                           files=json.dumps({"notes.md": NOTES})))
db.commit()
sid, tid = s.id, t.id
db.close()

server = make_server("127.0.0.1", 0, P.app, threaded=True)
threading.Thread(target=server.serve_forever, daemon=True).start()
sign = P.app.session_interface.get_signing_serializer(P.app)
setup = os.path.join(TMP, "setup.json")
with open(setup, "w") as f:
    json.dump({"base": "http://127.0.0.1:%d" % server.server_port, "student": sign.dumps({"uid": sid}), "page": "/a/scenenotes",
               "teacher": sign.dumps({"uid": tid}), "edit": "/teacher/scenenotes"}, f)
run = subprocess.run(["node", os.path.join(HERE, "scene_browser.mjs"), setup, chrome],
                     cwd=ROOT, capture_output=True, text=True, timeout=300)
try:
    r = json.loads(run.stdout.strip().splitlines()[-1])
except (ValueError, IndexError):
    r = {"error": run.stdout[-300:] + run.stderr[-300:]}

print("Scenes")
order = subprocess.run(["node", "-e", "global.window={};global.document={};require(process.argv[1]);"
                        "const P=window.PyIDENotes;console.log(JSON.stringify([P.parseScene('Ava: hi\\nRobo: yo').names, P.parseScene('Ava: hi\\nBen: yo').names,"
                        "P.parseScene('Sam thinks: hm\\nAva (confused): huh\\nMs Lee: hi').beats.map(b => [b.kind, b.who, b.pose])]))",
                        os.path.join(ROOT, "static", "notes.js")], capture_output=True, text=True).stdout.strip()
check("the robot stands on the left whoever speaks first; two students in the order they speak",
      order.startswith('[["Robo","Ava"],["Ava","Ben"]'), order)
check("  Sam thinks: is Sam's thought (never a character called \"Sam thinks\"); (confused) asks for a pose; two-word names work",
      order.endswith('[["think","Sam",null],["talk","Ava","confused"],["talk","Ms Lee",null]]]'), order)
guessParse = subprocess.run(["node", "-e", "global.window={};global.document={};require(process.argv[1]);"
                        "const P=window.PyIDENotes;const k=t=>P.parseScene(t).beats.map(b=>b.kind+(b.why?'!':'')+(b.who?':'+b.who:''));"
                        "console.log(JSON.stringify([k('guess: x\\n- [ ] a\\n- [ ] b'), k('guess: x'), k('answer: hi'), k('guess: x\\nanswer: 1\\nhint: h\\nRobo: yo'),"
                        "P.parseScene('guess: q\\n- [ ] a\\n- [x] b\\nhint: h1\\nhint: h2').beats[0]]))",
                        os.path.join(ROOT, "static", "notes.js")], capture_output=True, text=True).stdout.strip()
try:
    gp = json.loads(guessParse)
except ValueError:
    gp = [None] * 5
check("guess: reads its choices, the right one and its hints; the lines under it belong to it",
      gp[4] == {"kind": "guess", "text": "q", "choices": [{"text": "a", "right": False}, {"text": "b", "right": True}], "answers": [], "hints": ["h1", "h2"]}
      and gp[3] == ["guess", "talk:Robo"], guessParse)
check("  a guess nobody can get right (no - [x], or nothing under it) is said under the stage, never a scene that holds for good",
      gp[0] == ["bad!"] and gp[1] == ["bad!"], guessParse)
check("  away from a guess, answer: is still a character speaking, as it always was", gp[2] == ["talk:answer"], guessParse)
check("the browser run finished", not r.get("error"), r.get("error", ""))
d = r.get("drawn") or {}
check("a stage: the robot on the left, the student on the right, an empty board, Play",
      d.get("names") == ["Robo", "Ava"] and d.get("robot") is True and d.get("kid") is True and d.get("board") == ""
      and d.get("play") == "▶ Play", d)
check("  a line it can't read is said under the stage", d.get("bad") == 1, d)
check("  with locked: yes, the slide is held until the scene is watched", r.get("heldBefore") is True, r.get("heldBefore"))
m = r.get("mid") or {}
check("playing: a talk box over Robo first, then a thought cloud over Ava (the talk box gone)",
      (m.get("first") or {}).get("who") == "Robo" and (m.get("first") or {}).get("kind") == "is-talk"
      and (m.get("second") or {}).get("who") == "Ava" and (m.get("second") or {}).get("kind") == "is-think"
      and (m.get("second") or {}).get("bubbles") == 1, m)
check("  whoever talks bobs (is-talking), and ⏸ Pause stops it where it is (mid-line here: ▶ finishes the line, never leaves it cut off)",
      (m.get("first") or {}).get("talking") is True and m.get("pausedStill") is True, m)
e = r.get("end") or {}
hd = (r.get("mid") or {}).get("held") or {}
check("a talk box waits for a click: the scene doesn't go on by itself, and Play says Next ▶ and pulses (the teacher's request)",
      hd.get("same") is True and hd.get("still") is True and hd.get("button") == "Next ▶" and hd.get("pulses") is True, hd)
check("  a click on the stage is Next too", (r.get("mid") or {}).get("stageNext") is True, r.get("mid"))
lk = r.get("look") or {}
# The cast and the rooms are files: a name in SCENE_POSES or a url in style.css with no picture behind it
# shows nothing (a broken image falls back to the drawn figure; a missing room, to the drawn room) — silently.
import re as _re
_js = open(os.path.join(ROOT, "static", "notes.js")).read()
_poses = dict(_re.findall(r'(\w+): (STUDENT_POSES|\[[^\]]*\])', _js[_js.index("var SCENE_POSES"):_js.index("var SCENE_NEAR")]))
_need = []
for who, p in _poses.items():
    for pose in (["talk", "think", "confused", "happy"] if p == "STUDENT_POSES" else _re.findall(r'"(\w+)"', p)):
        _need.append("%s-%s.webp" % (who, pose))
_css = open(os.path.join(ROOT, "static", "style.css")).read()
_need += _re.findall(r'url\("scene/([\w-]+\.webp)"\)', _css)
_missing = [n for n in _need if not os.path.exists(os.path.join(ROOT, "static", "scene", n))]
check("every cast member has all four pictures (Robo, Ava, Sam, Maya, Leo, Priya, Kai, Lily) and every room its file",
      len(_poses) == 8 and len(_need) >= 38 and not _missing, (sorted(_poses), len(_need), _missing))
check("the board's code is colored as the editor colors it (a name, =, input, its string), and a board: line isn't",
      lk.get("first") == ["hi-operator:=", "hi-builtin:input", 'hi-string:"Rider name: "'] and lk.get("words") == 0, lk)
check("  the student stands taller than the robot (the teacher: their proportion was off)",
      lk.get("student", 0) > lk.get("robo", 0) * 1.15 > 0, lk)
check("  and they stand in a room (a wall and a floor), not on a flat color", lk.get("stage") is True, lk)
check("played through: the code typed line by line, its output under it, a board: line in words, the last talk box up",
      e.get("code") == ['rider = input("Rider name: ")', 'print("Go,", rider)', "One box, many uses"] and e.get("out") == ["Go, Jett"]
      and e.get("words") == ["One box, many uses"]
      and e.get("bubble") == "As many times as you like!", e)
check("  watched: the slide lets them on, and ↺ Replay is offered", e.get("seen") is True and r.get("heldAfter") is False and e.get("replay") is True,
      (e, r.get("heldAfter")))
ti = r.get("tied") or {}
check("a `backticked` word in a bubble that is on the board lights up in both places at once (the teacher: toDenver in the code and in the bubble together)",
      ti.get("board") == ["rider", "rider", "Jett"] and ti.get("bubble") == ["Jett", "rider"] and ti.get("pop") is True, ti)
check("  across the colored code's spans, without changing what the line says", ti.get("lines") == ['rider = input("Rider name: ")', 'print("Go,", rider)'], ti)
check("  a backticked word that isn't on the board does nothing, nor one said before it's written",
      ti.get("loose") == ["nope"] and (m.get("first") or {}).get("tied") == 0, (ti, m.get("first")))
check("  and the next bubble puts the board back as it was", (r.get("end") or {}).get("ties") == 0, r.get("end"))
g = r.get("guesses") or [{}, {}]
g1, g2 = (g + [{}, {}])[:2]
check("a guess stops the scene: the question under the stage, no Play, the stage click does nothing, the output not shown yet, everyone thinking",
      g1.get("q") == "What will this print?" and g1.get("playHidden") is True and g1.get("held") is True and g1.get("outBefore") == 0
      and g1.get("poses") == ["Robo:think:robo-think.webp", "Ava:think:ava-think.webp"], g1)
check("  the question is ON the stage, over the floor, the board whole above it (the teacher: kids had to scroll to see it)",
      g1.get("docked") is True, g1.get("docked"))
check("  on a Chromebook-sized window the question is on the screen when it comes up, no scrolling", g1.get("inView") is True and g2.get("inView") is True, (g1.get("inView"), g2.get("inView")))
check("the code pane is its full width before a line is typed, and stays that width (the teacher: it grew as the text came)",
      r.get("paneBefore") and r.get("paneBefore") == r.get("paneAfter"), (r.get("paneBefore"), r.get("paneAfter")))
check("  a wrong pick is marked and gives the hint, never the answer", g1.get("wrongDisabled") is True
      and g1.get("said") == "Not quite. rider holds the answer" and "Go, Jett" not in (g1.get("said") or ""), g1)
check("  the right pick: ✓ Right!, and the scene goes on by itself to the output", g1.get("right") == "✓ Right!" and g1.get("outAfter") == 1
      and g1.get("askingAfter") is False, g1)
check("a typed guess: wrong says so (no hint written, so look at the board); right with extra spaces is right",
      g2.get("q") == "How many boxes are on the board?" and g2.get("said") == "Not quite. Look at the board again."
      and g2.get("right") == "✓ Right!" and g2.get("askingAfter") is False, g2)
k = r.get("skip") or {}
check("the cast is the teacher's pictures: Robo and Ava drawn from static/scene, each in its talking pose to start",
      (m.get("first") or {}).get("who") == "Robo" and m.get("posesThink") and m["posesThink"][0].startswith("Robo:talk:robo-talk.webp"), m.get("posesThink"))
check("  a thought cloud puts Ava in her thinking pose", m.get("posesThink") and m["posesThink"][1] == "Ava:think:ava-think.webp", m.get("posesThink"))
check("  Robo points while code is typed onto the board", m.get("posesCode") and m["posesCode"][0] == "Robo:point:robo-point.webp", m.get("posesCode"))
check("  at the end, everyone happy", r.get("posesEnd") == ["Robo:happy:robo-happy.webp", "Ava:happy:ava-happy.webp"], r.get("posesEnd"))
check("a student never gets ⏭ Skip, before or while it plays (the teacher: \"kids can skip the movie now, we don't want to allow that\")",
      d.get("skip") is False and m.get("skipShown") is False, (d.get("skip"), m.get("skipShown")))
check("a guess's choices can be clicked: nothing lies over them (a gone card did, and no click got through)",
      (r.get("film") or {}).get("choiceOnTop") is True, (r.get("film") or {}).get("choiceOnTop"))
sq = r.get("sql") or {}
check("a SQL scene's board is query.sql, colored as SQL (it said script.js and colored it as JavaScript)",
      sq.get("tabs") == ["query.sql", "Output"] and sq.get("first") == ["hi-keyword:SELECT", "hi-keyword:FROM"]
      and sq.get("second") == ["hi-keyword:WHERE", "hi-operator:=", "hi-string:'cat'", "hi-comment:-- only cats"], sq)
check("a Python scene on a Flask page calls its code pane app.py (it said main.py, a file a Flask project doesn't have); `from flask import` is Python, not SQL's FROM",
      r.get("flaskTab") == ["app.py", "Output"], r.get("flaskTab"))
ph = r.get("php") or {}
check("a PHP scene's board is index.php, its $variables and the HTML around its tags each colored (it said script.js)",
      ph.get("tabs") == ["index.php", "Output"]
      and ph.get("second") == ["hi-property:$customer", "hi-operator:=", "hi-string:'Sam'", "hi-comment:// the shopper"]
      and ph.get("fourth") == ["hi-bracket:<", "hi-tag:h2", "hi-bracket:>", "hi-bracket:<?=", "hi-property:$customer",
                               "hi-bracket:?>", "hi-bracket:</", "hi-tag:h2", "hi-bracket:>"], ph)
check("the teacher's preview on the assignment's page has ⏭ Skip", r.get("teacherSkip") is True, r.get("teacherSkip"))
check("  ⏭ Skip to the end shows it all at once, with no guess left up", k.get("code") == 3 and k.get("out") == 1 and k.get("seen") is True
      and k.get("guess") is True, k)

f = r.get("files") or {}
parsed = subprocess.run(["node", "-e", "global.window={};global.document={};require(process.argv[1]);"
                         "console.log(JSON.stringify(window.PyIDENotes.parseScene('input: Rex\\nfile team.txt: Rex\\nwipe team.txt\\nread team.txt\\nread team.txt: Rex').beats))",
                         os.path.join(ROOT, "static", "notes.js")], capture_output=True, text=True).stdout.strip()
check("input:, file NAME:, wipe NAME and read NAME[: line] are beats, never a character named \"file team.txt\"",
      parsed == '[{"kind":"input","text":"Rex"},{"kind":"file","name":"team.txt","text":"Rex"},{"kind":"wipe","name":"team.txt"},'
                '{"kind":"read","name":"team.txt","text":null},{"kind":"read","name":"team.txt","text":"Rex"}]', parsed)
check("a scene with code and output is laid out like the editor (Dec 2026, the teacher: typed answers looked like output): code left, output right",
      r.get("firstSplit") is True and f.get("split") is True and f.get("side") is True and f.get("tabs") == ["main.py", "Output"], (r.get("firstSplit"), f))
check("  what the student typed sits on the prompt's line, in green, apart from the printed lines",
      f.get("out") == ["Name? Rex", "Rex", "TypeError: oops"] and f.get("typed") == ["Rex"]
      and f.get("typedColor") == "rgb(126, 231, 135)" and f.get("outColor") != f.get("typedColor"), f)
check("  an error line is red", f.get("error") == ["TypeError: oops"], f.get("error"))
check("  a file is a sheet of paper under the output, its lines written by file:, emptied by wipe, lit by read",
      f.get("sheets") == ["📄 team.txt"] and f.get("lines") == ["Rex", "Mo"] and f.get("read") == ["Rex"]
      and f.get("paper") == "rgb(255, 253, 247)", f)

fm = r.get("film") or {}
check("scenes as film (Dec 2026, the teacher: \"more movie like\"): a title card first, black, with its words, then gone",
      fm.get("cardFirst") == "Two hours earlier…" and fm.get("cardGone") is True, fm)
check("  black bars top and bottom while it rolls, and none once it's over", fm.get("rolling") is True and fm.get("rollingEnd") is False, fm)
check("  enter: — Sam starts off the stage and walks on; exit: walks him off", fm.get("offAtStart") is True and fm.get("onAfterEnter") is True and fm.get("offAtEnd") is True, fm)
check("  (shocked) jolts the figure", fm.get("shocked") is True, fm)
check("  zoom: board pushes the camera in (scaled up), wide pulls it back, and the scene ends wide",
      (fm.get("zoomBoard") or 0) > 1.05 and fm.get("wideAfter") is True and fm.get("zoomEnd") is False, fm)
check("  a close-up never cuts its code off: the longest line still fits inside the frame (an error was cut off mid-word)",
      fm.get("zoomFits") is True and (fm.get("zoomBoard") or 0) > 1.05, fm)
check("  zoomed on the code with a guess up, every code line is in the frame, above the question",
      fm.get("guessDocked") is True, fm.get("guessDocked"))
check("  zoom: Sam pushes in on him", (fm.get("zoomSam") or 0) > 1.05, fm)
check("  room: arcade cuts to the arcade", "bg-arcade" in (fm.get("room") or ""), fm)
check("  a zoom on nobody in the scene and a room with no picture are said under the stage",
      len(fm.get("bad") or []) == 2 and all("zoom:" in b or "room:" in b for b in fm.get("bad") or []), fm.get("bad"))
wd = r.get("wide") or {}
check("code in the split never wraps (the teacher: \"kids are not going to like a line overflowing\"), and on full-screen slides the scene is up to 1150px wide",
      f.get("codeOneLine") is True and wd.get("inBody") is True and wd.get("wide") == 1150 and wd.get("narrow", 9999) < 820
      and wd.get("fits") is True and wd.get("oneLine") is True, (f.get("codeOneLine"), wd))

server.shutdown()
shutil.rmtree(TMP, ignore_errors=True)
failed = results.count(False)
print("\n%s (%d checks, %d failed)" % ("ALL PASSED" if not failed else "SOME FAILED", len(results), failed))
sys.exit(1 if failed else 0)
