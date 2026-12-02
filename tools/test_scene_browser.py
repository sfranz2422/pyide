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
output: Go, Jett
board: One box, many uses
Robo: As many times as you like!
oops this line
```

---

## After

Done.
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
sid = s.id
db.close()

server = make_server("127.0.0.1", 0, P.app, threaded=True)
threading.Thread(target=server.serve_forever, daemon=True).start()
sign = P.app.session_interface.get_signing_serializer(P.app)
setup = os.path.join(TMP, "setup.json")
with open(setup, "w") as f:
    json.dump({"base": "http://127.0.0.1:%d" % server.server_port, "student": sign.dumps({"uid": sid}), "page": "/a/scenenotes"}, f)
run = subprocess.run(["node", os.path.join(HERE, "scene_browser.mjs"), setup, chrome],
                     cwd=ROOT, capture_output=True, text=True, timeout=300)
try:
    r = json.loads(run.stdout.strip().splitlines()[-1])
except (ValueError, IndexError):
    r = {"error": run.stdout[-300:] + run.stderr[-300:]}

print("Scenes")
order = subprocess.run(["node", "-e", "global.window={};global.document={};require(process.argv[1]);"
                        "const P=window.PyIDENotes;console.log(JSON.stringify([P.parseScene('Ava: hi\\nRobo: yo').names, P.parseScene('Ava: hi\\nBen: yo').names]))",
                        os.path.join(ROOT, "static", "notes.js")], capture_output=True, text=True).stdout.strip()
check("the robot stands on the left whoever speaks first; two students in the order they speak",
      order == '[["Robo","Ava"],["Ava","Ben"]]', order)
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
check("  whoever talks bobs (is-talking), and ⏸ Pause stops it where it is",
      (m.get("first") or {}).get("talking") is True and m.get("pausedStill") is True, m)
e = r.get("end") or {}
check("played through: the code typed line by line, its output under it, a board: line in words, the last talk box up",
      e.get("code") == ['rider = input("Rider name: ")', 'print("Go,", rider)', "One box, many uses"] and e.get("out") == ["Go, Jett"]
      and e.get("words") == ["One box, many uses"]
      and e.get("bubble") == "As many times as you like!", e)
check("  watched: the slide lets them on, and ↺ Replay is offered", e.get("seen") is True and r.get("heldAfter") is False and e.get("replay") is True,
      (e, r.get("heldAfter")))
k = r.get("skip") or {}
check("⏭ Skip to the end shows it all at once", k.get("code") == 3 and k.get("out") == 1 and k.get("seen") is True, k)

server.shutdown()
shutil.rmtree(TMP, ignore_errors=True)
failed = results.count(False)
print("\n%s (%d checks, %d failed)" % ("ALL PASSED" if not failed else "SOME FAILED", len(results), failed))
sys.exit(1 if failed else 0)
