#!/usr/bin/env python3
"""A zoom: board on a scene never lets the code type past the frame, in Chrome.

    python3 tools/test_scene_zoom_browser.py

The teacher (Dec 2026): "sometimes the zoom feature in the scripts is cutting
off the code" (Web Design 1's review). The camera framed the code typed SO
FAR, so a zoom: right after a short line (`<body>`) pushed in tight and the
long line typed next ran off the right of the frame until its beat ended.
notes.js aim() now makes room for what is still to come on the board this
shot. This plays such a scene at a Chromebook's size and measures every
code line against the stage while the camera is on the board.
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
os.environ["DATABASE_URL"] = "sqlite:///" + os.path.join(TMP, "zoom.db")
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


# A short line, then a long one, under one zoom: board — the review's shape.
# Then a clear and a zoom: board with NOTHING typed yet (the empty board was
# framed on its tab alone), and an output so the board is the editor split.
# The Try It after it keeps the notes full screen (reading slides, as the
# review was seen); a scene squeezed beside the editor is the other case.
NOTES = """# Zoom

```scene
Robo: Watch the board.
zoom: board
code: <body>
code:   <script>document.getElementById("score").textContent = "Home 3";</script>
code: </body>
output: Home 3
Robo: That one ran.
clear
zoom: board
code: <h2 id="menu">Menu coming soon</h2>
code: <script>document.getElementById("menu").textContent = "Tacos today!";</script>
output: Tacos today!
Robo: There.
```

---

## Try It

```tests try
prints hi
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
db.add(accounts.Assignment(slug="zoomnotes", app="pyide", teacher_id=t.id, title="Zoom", code="print('start')\n",
                           files=json.dumps({"notes.md": NOTES})))
db.commit()
sid = s.id
db.close()

server = make_server("127.0.0.1", 0, P.app, threaded=True)
threading.Thread(target=server.serve_forever, daemon=True).start()
sign = P.app.session_interface.get_signing_serializer(P.app)
setup = os.path.join(TMP, "setup.json")
with open(setup, "w") as f:
    json.dump({"base": "http://127.0.0.1:%d" % server.server_port, "student": sign.dumps({"uid": sid}),
               "page": "/a/zoomnotes"}, f)
run = subprocess.run(["node", os.path.join(HERE, "scene_zoom_browser.mjs"), setup, chrome],
                     cwd=ROOT, capture_output=True, text=True, timeout=240)
try:
    r = json.loads(run.stdout.strip().splitlines()[-1])
except (ValueError, IndexError):
    r = {"error": run.stdout[-300:] + run.stderr[-300:]}

print("A zoom on the board, and the code still to come")
check("the browser run finished", not r.get("error"), r.get("error", ""))
check("the scene's slide is a full-screen reading slide", r.get("wide") is True, r)
check("the camera pushed in on the board", r.get("zoomedSamples", 0) >= 5, r)
check("both long lines were typed while the camera was on the board", r.get("longSeen", 0) >= 2, r)
check("no code typed past the frame while it was on the board (settled camera)",
      r.get("worst", 99) <= 2, r.get("worstAt"))

server.shutdown()
shutil.rmtree(TMP, ignore_errors=True)
failed = results.count(False)
print("\n%s (%d checks, %d failed)" % ("ALL PASSED" if not failed else "SOME FAILED", len(results), failed))
sys.exit(1 if failed else 0)
