"""The teacher's puzzle samples (/teacher/puzzles, puzzle_demos.py).

Every sample is a puzzle puzzle.js can draw, and every "✓ Fill in an
answer" really solves its puzzle: puzzle_demos_browser.mjs presses each
one in Chrome (real Python in the snippet worker, real PHP, the JS robot)
and reads the verdict. An answer that stopped solving its sample — a
sample edited, a kind's rules changed — would show a class a "solved"
puzzle failing, so it fails here instead. Also: the page is teachers'
only (it is a page of answers), it lists every kind puzzle.js has, and
the site bar links to it.
"""
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import threading

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
TMP = tempfile.mkdtemp()
os.environ["DATABASE_URL"] = "sqlite:///" + os.path.join(TMP, "demos.db")
os.environ["TEACHER_EMAILS"] = "teacher@example.org"
os.environ["SECRET_KEY"] = "k" * 32
os.environ.pop("ALLOWED_EMAIL_DOMAINS", None)
sys.path.insert(0, ROOT)

results = []


def check(label, ok, detail=""):
    results.append(bool(ok))
    print(("  ok     " if ok else "  FAIL   ") + label + ("" if ok else "  " + str(detail)[:400]))


import app as P                                              # noqa: E402
import accounts                                              # noqa: E402
import puzzle_demos                                          # noqa: E402
from werkzeug.serving import make_server                     # noqa: E402

D = puzzle_demos.DEMOS
print("The samples")
# Every kind puzzle.js draws: its MATCHES, plus the robot's own forms.
src = open(os.path.join(ROOT, "static", "puzzle.js")).read()
matches = json.loads(re.search(r"var MATCHES = (\[[^\]]*\]);", src).group(1).replace("'", '"'))
have = set()
for d in D:
    b = d["block"]
    m = re.search(r"^match: (\w+)$", b, re.M)
    have.add(m.group(1) if m else "chart" if "\nchart:" in b else "js" if "\nlang: js" in b else "ask" if "\nask:" in b
             else "boards" if "\n\n" in b else "robot")
want = set(matches) | {"chart", "js", "ask", "boards", "robot"}
check("one sample of every kind (every match: puzzle.js has, the chart, the robot's commands, boards, ask and JavaScript)",
      want <= have, sorted(want - have))
check("every sample is in a group the page shows, and has an answer of some kind",
      all(d["group"] in puzzle_demos.GROUPS and (d.get("answer") or d.get("order") or d.get("cells")) for d in D),
      [d["id"] for d in D if d["group"] not in puzzle_demos.GROUPS])
pr = subprocess.run(["node", "-e", """
global.window = {}; global.location = { pathname: "/x" };
require(process.argv[1]);
console.log(JSON.stringify(JSON.parse(process.argv[2]).map(b => { try { window.IDEPuzzle._parse(b.replace(/^```puzzle\\n|```\\s*$/g, "")); return null; } catch (e) { return e.message; } })));
""", os.path.join(ROOT, "static", "puzzle.js"), json.dumps([d["block"] for d in D])], capture_output=True, text=True, timeout=60)
try:
    bad = json.loads(pr.stdout.strip())
except ValueError:
    bad = [pr.stderr[-300:]]
check("every sample can be drawn", not any(bad), bad)

db = P.SessionLocal()
t = accounts.User(google_sub="t", email="teacher@example.org", name="Teach")
s = accounts.User(google_sub="s", email="kid@example.org", name="Kid")
db.add_all([t, s])
db.commit()
tid, sid = t.id, s.id
db.close()

sign = P.app.session_interface.get_signing_serializer(P.app)
c = P.app.test_client()
print("Who gets the page")
r = c.get("/teacher/puzzles")
check("signed out: not the page", r.status_code != 200 or b"Puzzle samples" not in r.data, r.status_code)
c.set_cookie("session", sign.dumps({"uid": sid}))
r = c.get("/teacher/puzzles")
check("a student: not the page (it is a page of answers)", r.status_code != 200 or b"Puzzle samples" not in r.data, r.status_code)
c.set_cookie("session", sign.dumps({"uid": tid}))
r = c.get("/teacher/puzzles")
page = r.get_data(as_text=True)
check("the teacher: the page, a card for every sample", r.status_code == 200 and page.count('class="pd-card"') == len(D), (r.status_code, page.count('class="pd-card"')))
dash = c.get("/teacher/shop").get_data(as_text=True)
check("the site bar links to it, marked current on the page itself",
      'href="/teacher/puzzles"' in dash and re.search(r'href="/teacher/puzzles"\s+aria-current="page"', page), "")


def find_chrome():
    for p in ("/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
              "/Applications/Chromium.app/Contents/MacOS/Chromium"):
        if os.path.exists(p):
            return p
    for name in ("google-chrome", "google-chrome-stable", "chromium", "chromium-browser"):
        if shutil.which(name):
            return shutil.which(name)
    return None


chrome = find_chrome()
if not chrome:
    print("Chrome is needed.")
    sys.exit(1)
server = make_server("127.0.0.1", 0, P.app, threaded=True)
threading.Thread(target=server.serve_forever, daemon=True).start()
setup = os.path.join(TMP, "setup.json")
with open(setup, "w") as f:
    json.dump({"base": "http://127.0.0.1:%d" % server.server_port, "teacher": sign.dumps({"uid": tid}),
               "ids": [d["id"] for d in D]}, f)
run = subprocess.run(["node", os.path.join(HERE, "puzzle_demos_browser.mjs"), setup, chrome],
                     cwd=ROOT, capture_output=True, text=True, timeout=900)
try:
    out = json.loads(run.stdout.strip().splitlines()[-1])
except (ValueError, IndexError):
    out = {"error": run.stdout[-300:] + run.stderr[-300:]}
print("Every answer, in Chrome")
check("the browser run finished", not out.get("error"), out.get("error"))
check("every sample drawn as a puzzle", out.get("drawn") == len(D), out.get("drawn"))
for d in D:
    v = (out.get("solved") or {}).get(d["id"]) or {}
    check("%s: ✓ Fill in an answer solves it" % d["title"], v.get("solved") is True, v.get("say"))
check("↺ Start every puzzle over forgets what was solved", out.get("afterReset") == 0, out.get("afterReset"))

server.shutdown()
failed = results.count(False)
print("%s (%d checks, %d failed)" % ("ALL PASSED" if not failed else "SOME FAILED", len(results), failed))
sys.exit(1 if failed else 0)
