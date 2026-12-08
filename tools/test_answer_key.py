"""
The teacher's answer key (answer_key.py, /teacher/<slug>/key; Dec 2026).

  A ```solution block is the teacher's answer to what's right above it.
      answer_key.build puts it with that exercise level, challenge level or
      puzzle; a question shows its key, a prediction its answer, a Try It
      step the code from its hints, a click puzzle the puzzle itself.

  Students never get it.
      quiz.redact takes it out, and the blank line before it, so a student's
      copy is byte for byte what it was before the key was written.
      (test_quiz.py checks every route a student's notes leave by: NARWHAL.)

  Only the assignment's own teacher sees the page.
      A student and a signed-out visitor are sent away; another teacher
      gets a 404, as on the exit ticket's page.
"""
import os
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
PYIDE = os.path.dirname(HERE)

DB = os.path.join(tempfile.mkdtemp(), "key.db")
os.environ["DATABASE_URL"] = "sqlite:///" + DB
os.environ["TEACHER_EMAILS"] = "teacher@example.org,other@example.org"
os.environ["SECRET_KEY"] = "k" * 32
os.environ.pop("ALLOWED_EMAIL_DOMAINS", None)

sys.path.insert(0, PYIDE)
import app as P                                              # noqa: E402
import accounts                                              # noqa: E402
import answer_key                                            # noqa: E402
import quiz                                                  # noqa: E402

results = []


def check(label, condition, detail=""):
    results.append(bool(condition))
    print("  %-4s %-58s %s" % ("ok" if condition else "FAIL", label, detail))


NOTES = """# Counting

## Words

```python predict
print(2 + 3)
# hint: add them
```

---

## ✏ Try It

```tests try
prints 5
hint: add
code: print(2 + 3)
```

---

## 🤖 Puzzle

```puzzle
hint: count them
code: for d in [1, 9]:
code:     if d _____:
code:         robot.right()
R F .
```

```solution
for d in [1, 9]:
    if d < 5:
        robot.right()
```

```puzzle
match: sort
bins: Odd, Even
1 -> Odd
2 -> Even
```

---

## ✏ Exercise

:::level easy
```tests exercise easy
total == 5
code: total = 2 + 3
```

```solution
total = 2 + 3  # SECRETEASY
```
:::end

:::level master
```tests exercise master
total == 7
```
:::end

---

## 🎟 Exit Ticket

```quiz
What is 2 + 2?
- [ ] 3
- [x] 4
points: 1
```

```quiz
Name the loop word.
answer: for
```

```quiz
type: blank
~~~python
print([[len]](names))
~~~
```
"""

print("Reading the notes")
key = answer_key.build(NOTES)
items = [(s["heading"], it) for s in key for it in s["items"]]
kinds = [it["kind"] for _, it in items]
check("every answerable block is in the key, in order",
      kinds == ["predict", "tests", "puzzle", "puzzle", "tests", "tests", "quiz", "quiz", "quiz"], kinds)
pz = [it for _, it in items if it["kind"] == "puzzle"]
check("a solution goes with the puzzle right above it",
      pz[0]["solution"] and "d < 5" in pz[0]["solution"], pz[0]["solution"])
check("a click puzzle needs none, and shows itself", pz[1]["click"] and "1 -> Odd" in pz[1]["text"])
ex = [it for _, it in items if it["kind"] == "tests" and it["part"] == "exercise"]
check("a level's solution goes with that level's tests",
      ex[0]["level"] == "easy" and "SECRETEASY" in (ex[0]["solution"] or ""), ex[0])
check("a level with no solution is listed as missing",
      answer_key.missing(NOTES) == [("✏ Exercise", "exercise master")], answer_key.missing(NOTES))
tr = [it for _, it in items if it["part" if it["kind"] == "tests" else "kind"] == "try"]
check("a Try It step shows the code from its hints", tr and tr[0]["code"] == "print(2 + 3)", tr)
check("each item sits under its own slide's heading",
      [h for h, _ in items][:3] == ["Words", "✏ Try It", "🤖 Puzzle"], [h for h, _ in items])

print("\nStudents never get it")
red = quiz.redact(NOTES)
check("redact takes every solution out", "SECRETEASY" not in red and "d < 5" not in red)
check("and leaves the puzzle and tests", "robot.right()" in red and "total == 5" in red)
without = NOTES.replace("\n```solution\nfor d in [1, 9]:\n    if d < 5:\n        robot.right()\n```\n", "") \
               .replace("\n```solution\ntotal = 2 + 3  # SECRETEASY\n```\n", "")
check("a student's copy is exactly what it was without the key",
      red == quiz.redact(without))
check("a ```solutions or other fence is left alone",
      answer_key.strip("```python\nsolution = 1\n```\n") == "```python\nsolution = 1\n```\n")

print("\nOnly the assignment's own teacher sees the page")


def add_user(sub, email, name):
    db = P.SessionLocal()
    try:
        user = accounts.User(google_sub=sub, email=email, name=name)
        db.add(user)
        db.commit()
        return user.id
    finally:
        db.close()


def client(uid=None):
    c = P.app.test_client()
    if uid is not None:
        with c.session_transaction() as s:
            s["uid"] = uid
    return c


teacher = client(add_user("t1", "teacher@example.org", "Mr Franz"))
other = client(add_user("t2", "other@example.org", "Ms Other"))
kid = client(add_user("s1", "kid@example.org", "A Student"))
SLUG = teacher.post("/api/assignment", json={
    "title": "Counting", "code": "print(1)\n", "files": {"notes.md": NOTES}}).get_json()["slug"]
r = teacher.get("/teacher/%s/key" % SLUG)
page = r.get_data(as_text=True)
check("the teacher gets the key", r.status_code == 200 and "SECRETEASY" in page and "d &lt; 5" in page, r.status_code)
check("  with the master level listed as missing", "No solution written yet" in page and "exercise master" in page)
check("  and a question's right answer marked", 'key-right">4<' in page, "")
check("  and a blank's answer shown as the answer, the markup gone",
      '<b class="key-blank">len</b>(names)' in page and "[[" not in page and "type: blank" not in page and "~~~" not in page)
check("the assignment page links to it", "/teacher/%s/key" % SLUG in teacher.get("/teacher/%s" % SLUG).get_data(as_text=True))
r = other.get("/teacher/%s/key" % SLUG)
check("another teacher gets a 404", r.status_code == 404, r.status_code)
r = kid.get("/teacher/%s/key" % SLUG)
check("a student is sent away", r.status_code in (302, 403, 404) and "SECRETEASY" not in r.get_data(as_text=True), r.status_code)
r = client().get("/teacher/%s/key" % SLUG)
check("a signed-out visitor is sent away", r.status_code in (302, 403) and "SECRETEASY" not in r.get_data(as_text=True), r.status_code)
r = kid.get("/a/%s" % SLUG)
page = kid.get(r.headers["Location"]).get_data(as_text=True)
check("the student's own copy has no solution (but has the puzzle)", "SECRETEASY" not in page and "robot.right()" in page)

print("\nIn Chrome")
import json, shutil, subprocess, threading           # noqa: E402
from wsgiref.simple_server import make_server        # noqa: E402

SLIDE = """# One slide

```python predict
print(6 * 7)
```

```puzzle
code: robot.right()
R G
```

```solution
robot.right()  # SECRETSLIDE
```
"""


def find_chrome():
    for p in ("/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
              "/Applications/Chromium.app/Contents/MacOS/Chromium"):
        if os.path.exists(p):
            return p
    for name in ("google-chrome", "google-chrome-stable", "chromium", "chromium-browser"):
        if shutil.which(name):
            return shutil.which(name)
    return None


chrome, node = find_chrome(), shutil.which("node")
if not (chrome and node):
    check("node and Chrome are here", False, "brew install node; install Chrome")
else:
    SLUG2 = teacher.post("/api/assignment", json={
        "title": "One slide", "code": "print(1)\n", "files": {"notes.md": SLIDE}}).get_json()["slug"]
    db = P.SessionLocal()
    tid = db.query(accounts.User).filter_by(email="teacher@example.org").first().id
    db.close()
    server = make_server("127.0.0.1", 0, P.app)
    server.daemon_threads = True
    threading.Thread(target=server.serve_forever, daemon=True).start()
    sign = P.app.session_interface.get_signing_serializer(P.app)
    setup = os.path.join(tempfile.mkdtemp(), "setup.json")
    with open(setup, "w") as f:
        json.dump({"base": "http://127.0.0.1:%d" % server.server_port, "edit": "/teacher/%s/edit" % SLUG2,
                   "key": "/teacher/%s/key" % SLUG2, "teacher": sign.dumps({"uid": tid})}, f)
    run = subprocess.run([node, os.path.join(HERE, "answer_key_browser.mjs"), setup, chrome],
                         cwd=PYIDE, capture_output=True, text=True, timeout=300)
    try:
        r = json.loads(run.stdout.strip().splitlines()[-1])
    except (ValueError, IndexError):
        r = {"error": run.stdout[-300:] + run.stderr[-300:]}
    check("the browser run finished", not r.get("error"), r.get("error", ""))
    check("the teacher's own slide shows the puzzle", r.get("puzzleShown") is True, r.get("puzzleShown"))
    check("  and never the solution under it", r.get("solutionPre") == 0
          and "SECRETSLIDE" not in (r.get("slideText") or "x SECRETSLIDE"), (r.get("solutionPre"), (r.get("slideText") or "")[:200]))
    check("the key page has it", r.get("keyHasSolution") is True, r.get("keyHasSolution"))
    check("  and ▶ Show the output runs the prediction in the browser", (r.get("output") or "").strip() == "42", r.get("output"))

failed = results.count(False)
print("\n%s (%d checks, %d failed)" % ("ALL PASSED" if not failed else "FAILED", len(results), failed))
sys.exit(1 if failed else 0)
