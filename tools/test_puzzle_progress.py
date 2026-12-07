#!/usr/bin/env python3
"""Puzzle progress (app.py "Puzzle progress", puzzle.js report, snippets.js
puzzleProgress, templates/puzzle_progress.html).

    python3 tools/test_puzzle_progress.py

The teacher (Dec 2026) picked it from a list of ways to help learning:
puzzles kept their state in each student's browser only, so the teacher
walking the room couldn't see who was stuck on which. A student's page now
posts each Run and each solve; the teacher's 🧩 Puzzle progress page shows a
row per student, a column per puzzle. Practice only: no grade, no XP.

The page and the server must name a puzzle alike — the hash of its text,
worked out by puzzle.js from what marked hands it, and by app.py from the
notes — or every post is refused and the teacher's page stays empty with no
sign why. So the real lessons in ~/markdownNotes are drawn in Chrome and
their keys compared with the server's, when that folder is here.
"""
import glob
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
os.environ["DATABASE_URL"] = "sqlite:///" + os.path.join(TMP, "pz.db")
os.environ["TEACHER_EMAILS"] = "teacher@example.org,other@example.org"
os.environ["SECRET_KEY"] = "k" * 32
os.environ.pop("ALLOWED_EMAIL_DOMAINS", None)
sys.path.insert(0, ROOT)
import app as P                                              # noqa: E402
import accounts                                              # noqa: E402
import quiz                                                  # noqa: E402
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


SORT = "match: sort\nbins: Input, Output\nhint: Which ones do you use to tell the computer something?\nhint: The keyboard and the mouse are both Input\ntarget:\nkeyboard -> Input\nmouse -> Input\nmonitor -> Output"
NOTES = """# Parts

## 🧩 Puzzle 1 — Sort the parts

```puzzle
%s
```

---

## Robot practice

- Try this one:

  ```puzzle
  R . G
  . # .
  ```

```puzzle
match: output
target:
Café ✓ <b>&amp;</b>
code: print("Café ✓ <b>&amp;</b>")
```
""" % SORT

db = P.SessionLocal()
add = lambda o: (db.add(o), db.commit(), o)[2].id        # noqa: E731
TEACHER = add(accounts.User(google_sub="t", email="teacher@example.org", name="Teach"))
OTHER = add(accounts.User(google_sub="o", email="other@example.org", name="Other Teacher"))
AMY = add(accounts.User(google_sub="a", email="amy@school.org", name="Amy Signed"))
ZED = add(accounts.User(google_sub="z", email="zed@school.org", name="Zed Visitor"))
CY = add(accounts.User(google_sub="c", email="cy@school.org", name="Cy Chrome"))
CLASS = add(accounts.Course(app=P.APP_NAME, teacher_id=TEACHER, name="P4"))
add(accounts.Enrollment(class_id=CLASS, email="amy@school.org", name="Amy Roster"))
add(accounts.Enrollment(class_id=CLASS, email="bo@school.org", name="Bo Never"))
A = add(accounts.Assignment(slug="pzles", app="pyide", teacher_id=TEACHER, title="Parts", code="",
                            files=json.dumps({"notes.md": NOTES})))
add(accounts.ClassItem(class_id=CLASS, assignment_id=A))
add(accounts.Assignment(slug="nopz", app="pyide", teacher_id=TEACHER, title="No puzzles", code="",
                        files=json.dumps({"notes.md": "# Nothing\n\nJust words.\n"})))
item = db.query(accounts.Assignment).get(A)
PUZZLES = P._puzzles_in(item)
db.close()


def client(uid=None):
    c = P.app.test_client()
    if uid is not None:
        with c.session_transaction() as s:
            s["uid"] = uid
    return c


def post(uid, key, event):
    return client(uid).post("/api/puzzle/progress", json={"assignment": "pzles", "key": key, "event": event})


print("Puzzle progress")
# ---------------------------------------------------------------- the key, both sides
hashed = subprocess.run(["node", "-e", """
global.window = {}; global.document = {}; require(process.argv[1]);
const words = JSON.parse(process.argv[2]);
console.log(JSON.stringify(words.map(w => window.IDEPuzzle._hash(w))));
""", os.path.join(ROOT, "static", "puzzle.js"),
    json.dumps(["", "R . G", "Café ✓ 🧩 <b>&amp;</b>", SORT, "x" * 5000])], capture_output=True, text=True)
try:
    js = json.loads(hashed.stdout.strip())
except ValueError:
    js = hashed.stderr[-300:]
py = [P.puzzle_key(w) for w in ["", "R . G", "Café ✓ 🧩 <b>&amp;</b>", SORT, "x" * 5000]]
check("app.py's puzzle_key is puzzle.js's hash, letter for letter (accents, an emoji, long text)", js == py, (js, py))
check("the notes' three puzzles, in order, each under its heading; one inside a list item is found too",
      [p["label"] for p in PUZZLES] == ["🧩 Puzzle 1 — Sort the parts", "Puzzle 2 · Robot practice", "Puzzle 3 · Robot practice"]
      and PUZZLES[0]["key"] == P.puzzle_key(SORT) and PUZZLES[1]["key"] == P.puzzle_key("R . G\n. # ."), PUZZLES)
K1, K2 = PUZZLES[0]["key"], PUZZLES[1]["key"]

# ---------------------------------------------------------------- posting
r = client().post("/api/puzzle/progress", json={"assignment": "pzles", "key": K1, "event": "run"})
check("signed out: nothing kept (401)", r.status_code == 401, r.status_code)
r = post(AMY, "zzzz", "run")
check("a puzzle that isn't in the notes is refused", r.status_code == 400, r.status_code)
r = post(AMY, K1, "peek")
check("  and so is anything but run or solved", r.status_code == 400, r.status_code)
r = post(TEACHER, K1, "run")
check("the teacher's own runs are kept nowhere", r.status_code == 200 and r.get_json().get("kept") is False, r.get_json())
for _ in range(3):
    post(AMY, K1, "run")
post(AMY, K1, "solved")
post(AMY, K1, "run")
post(AMY, K1, "solved")
for _ in range(6):
    post(ZED, K2, "run")
post(AMY, K2, "run")
post(AMY, K2, "hint")

t = client(TEACHER).get("/api/teacher/pzles/puzzles").get_json()
people = {p["name"]: p for p in t["students"]}
amy = people.get("Amy Roster", {}).get("cells", {})
check("runs count up; a solve keeps how many runs it took, and a later solve doesn't move it",
      amy.get(K1, {}).get("runs") == 4 and amy.get(K1, {}).get("took") == 3 and amy.get(K1, {}).get("solved") is True, amy)
check("  a puzzle tried and not solved is runs only; a hint opened is counted", amy.get(K2) and amy[K2]["runs"] == 1 and amy[K2]["solved"] is False
      and amy[K2]["hints"] == 1 and amy[K1]["hints"] == 0, amy)
check("the roster's students are all listed, by their roster name; one never signed in says so",
      "Amy Roster" in people and people.get("Bo Never", {}).get("signedIn") is False and people["Bo Never"]["cells"] == {}, list(people))
check("  someone off the roster who tried a puzzle is listed too", people.get("Zed Visitor", {}).get("cells", {}).get(K2, {}).get("runs") == 6,
      people.get("Zed Visitor"))
check("  and the teacher isn't a row", not any("Teach" in n for n in people), list(people))
check("another teacher can't read it", client(OTHER).get("/api/teacher/pzles/puzzles").status_code in (403, 404))
check("  nor a student", client(AMY).get("/api/teacher/pzles/puzzles").status_code in (403, 404))
page = client(TEACHER).get("/teacher/pzles/puzzles")
html = page.get_data(as_text=True)
check("the teacher's page: Puzzle progress, the class's nav, and the table's data", page.status_code == 200 and "🧩 Puzzle progress" in html
      and "tnav-bar" in html and K1 in html, page.status_code)
check("  another teacher gets no page", client(OTHER).get("/teacher/pzles/puzzles").status_code == 404)
ap = client(TEACHER).get("/teacher/pzles").get_data(as_text=True)
np = client(TEACHER).get("/teacher/nopz").get_data(as_text=True)
check("the assignment's page has 🧩 Puzzle progress when its notes have puzzles, and not when they don't",
      'id="puzzle-progress"' in ap and 'id="puzzle-progress"' not in np)

# ---------------------------------------------------------------- in Chrome
chrome = find_chrome()
if not chrome or not shutil.which("node"):
    print("Chrome and node are needed.")
    sys.exit(1)
# Real lessons: what a student's page is handed (redacted), drawn by notes.js and puzzle.js.
real = []
for path in sorted(glob.glob(os.path.expanduser("~/markdownNotes/**/*.md"), recursive=True)):
    text = open(path, encoding="utf-8").read()
    if "```puzzle" not in text:
        continue
    fake = accounts.Assignment(files=json.dumps({"notes.md": text}))
    real.append({"name": os.path.relpath(path, os.path.expanduser("~/markdownNotes")),
                 "notes": quiz.redact(text), "keys": [p["key"] for p in P._puzzles_in(fake)]})
server = make_server("127.0.0.1", 0, P.app, threaded=True)
threading.Thread(target=server.serve_forever, daemon=True).start()
sign = P.app.session_interface.get_signing_serializer(P.app)
setup = os.path.join(TMP, "setup.json")
with open(setup, "w") as f:
    json.dump({"base": "http://127.0.0.1:%d" % server.server_port, "student": sign.dumps({"uid": CY}),
               "page": "/a/pzles", "real": real, "teacher": sign.dumps({"uid": TEACHER}), "progress": "/teacher/pzles/puzzles"}, f)
run = subprocess.run(["node", os.path.join(HERE, "puzzle_progress_browser.mjs"), setup, chrome],
                     cwd=ROOT, capture_output=True, text=True, timeout=300)
try:
    r = json.loads(run.stdout.strip().splitlines()[-1])
except (ValueError, IndexError):
    r = {"error": run.stdout[-300:] + run.stderr[-300:]}
check("the browser run finished", not r.get("error"), r.get("error", ""))
check("each puzzle on the page carries the key the server works out (data-puzzle-key)",
      r.get("pageKeys") == [p["key"] for p in PUZZLES], (r.get("pageKeys"), [p["key"] for p in PUZZLES]))
bad = [(x["name"], x["keys"], got) for x, got in zip(real, r.get("realKeys") or []) if x["keys"] != got]
check("every real lesson's puzzles (%d lessons) get the same keys on a student's page as on the server" % len(real),
      len(r.get("realKeys") or []) == len(real) and not bad, bad[:3])
db = P.SessionLocal()
row = db.query(P.PuzzleProgress).filter_by(assignment_id=A, student_id=CY, puzzle_key=K1).first()
db.close()
check("a student's ▶ Check in Chrome is posted: a wrong sort is a run, the right one a run and a solve",
      r.get("wrong") is False and r.get("wrong2") is False and r.get("right") is True, r)
h = r.get("hint") or {}
check("💡 Hint isn't offered after one run that didn't solve it (thinking first)", h.get("after1") is True, h)
check("  after two it is, and each press shows the next hint, only the newest, then it goes",
      h.get("after2") is False and h.get("another") == "💡 Another hint" and h.get("first") == "💡 Hint 1 of 2: Which ones do you use to tell the computer something?"
      and h.get("second") == "💡 Hint 2 of 2: The keyboard and the mouse are both Input" and h.get("gone") is True, h)
check("  the hint opened is still there after a reload", h.get("reloaded") == h.get("first") and h.get("first"), h)
check("  and once it's solved there's no button, with a hint still unopened", h.get("solvedBtn") is True, h)
check("  and it reaches the teacher's table: 5 runs, solved on the third, 2 hints", row is not None and row.runs == 5 and row.runs_to_solve == 3
      and row.hints == 2, row and (row.runs, row.runs_to_solve, row.hints))
pp = subprocess.run(["node", "-e", "global.window={};global.document={};require(process.argv[1]);const P=window.IDEPuzzle;"
                     "console.log(JSON.stringify([P._parse('hint: go right\\nhint: twice\\nR . G').hints, "
                     "P._parse('match: output\\ntarget:\\nhint: hi').target]))", os.path.join(ROOT, "static", "puzzle.js")],
                    capture_output=True, text=True).stdout.strip()
check("hint: lines are the puzzle's hints; under target: a line that says hint: is the target's", pp.startswith('[["go right","twice"]')
      and "hint: hi" in pp, pp)

server.shutdown()
shutil.rmtree(TMP, ignore_errors=True)
failed = results.count(False)
print("\n%s (%d checks, %d failed)" % ("ALL PASSED" if not failed else "SOME FAILED", len(results), failed))
sys.exit(1 if failed else 0)
