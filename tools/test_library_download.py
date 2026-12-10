#!/usr/bin/env python3
"""The library's two downloads ("Downloading the library" in app.py).

    python3 tools/test_library_download.py        (needs node and Chrome, and
                                                   the internet for Python)

WHY THIS FILE EXISTS

Dec 2026, the teacher: a ⬇ Download all for the end-of-year backup, "zipped
separated into folders by unit", and an offline form of the lessons for
other teachers who "don't want to use the whole ide". He chose: Python runs
when there's internet, every answer key a separate page beside its lesson
(so the slides can go to students), and the classes picked each time. So
this pins:

  * the backup: every tutorial as written and its deck, in Class / Unit
    folders numbered in the class page's order, names made safe ("Day 1:
    Loops"), a tutorial shared by two classes once, the archived and other
    teachers' left out, the ones in no class under "Not in a class", and
    the pictures; teachers only;
  * the offline zip: only the classes ticked; each lesson a page whose notes
    have NO answers (the leak checks look for NARWHAL and the quiz key) and
    point at the zip's own pictures, assets and other files only — never
    this site; its key a separate page with the answers; the deck; a
    contents page;
  * opened FROM DISK in Chrome: the slides draw, a question says where its
    answer is, a slide whose card can't pass here doesn't hold the lesson,
    the scene's cast loads, and Python runs (a prediction, a Try It box's
    ✔ Check, the key's ▶ Show the output) — the worker from a data:
    address, as Chrome won't start one from a file.
"""
import io
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import zipfile
from urllib.parse import unquote

HERE = os.path.dirname(os.path.abspath(__file__))
PYIDE = os.path.dirname(HERE)

DB = os.path.join(tempfile.mkdtemp(), "libdl.db")
os.environ["DATABASE_URL"] = "sqlite:///" + DB
os.environ["TEACHER_EMAILS"] = "teacher@school.org, other@school.org"
os.environ["SECRET_KEY"] = "k" * 32
os.environ.pop("ALLOWED_EMAIL_DOMAINS", None)

sys.path.insert(0, PYIDE)
import app as P                                              # noqa: E402
import accounts                                              # noqa: E402

results = []


def check(label, condition, detail=""):
    results.append(bool(condition))
    print("  %-4s %-72s %s" % ("ok" if condition else "FAIL", label, "" if condition else str(detail)[:300]))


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


T_ID = add_user("t", "teacher@school.org", "Steve Teach")
teacher = client(T_ID)
other = client(add_user("o", "other@school.org", "Other Teacher"))
kid = client(add_user("k", "kid@school.org", "A Student"))

# A picture, as /api/image would have kept it.
PNG = bytes.fromhex("89504e470d0a1a0a0000000d4948445200000001000000010806000000"
                    "1f15c4890000000d49444154789c6360000002000154a24f5d0000000049454e44ae426082")
db = P.SessionLocal()
db.add(accounts.Image(slug="pic1", owner_id=T_ID, content_type="image/png", data=PNG))
db.commit()
db.close()

DAY1 = """animate: type
locked: yes
# Day 1

Read this. ![chart](/img/pic1)

---

## Predict

```python predict
print(2 + 3)
```

---

## Try it

:::pop
Type `print("hi")`
:::

```tests try
prints hi
hint: Use print.
code: print("hi")
```

---

## Scene

```scene
Robo: Say `x = 1`
code: x = 1
```

---

## Question

```quiz
What is 2 + 2?
- [ ] 3
- [x] 4
```

---

## Exercise

```tests exercise
prints 4
```

```solution
print(4)  # NARWHAL
```
"""


def new(course, title, kind=None):
    body = {"title": title}
    if kind:
        body["kind"] = kind
    return teacher.post("/api/class/%d/new" % course, json=body).get_json()["slug"]


def tutorial(slug, body):
    r = teacher.post("/api/library", json={"kind": "tutorial", "body": body, "linkTo": slug}).get_json()
    return r.get("slug") or (r.get("item") or {}).get("slug")


def row_id(slug):
    db = P.SessionLocal()
    try:
        a = db.query(accounts.Assignment).filter_by(slug=slug).first()
        return db.query(accounts.ClassItem).filter_by(assignment_id=a.id).first().id
    finally:
        db.close()


P4 = teacher.post("/api/class", json={"name": "Intro — P4"}).get_json()["id"]
P7 = teacher.post("/api/class", json={"name": "Intro — P7"}).get_json()["id"]
WD = teacher.post("/api/class", json={"name": "Web Design"}).get_json()["id"]
OC = other.post("/api/class", json={"name": "Their class"}).get_json()["id"]

WELCOME = new(P4, "Welcome")
tutorial(WELCOME, "# Welcome\n\nHello class.\n")
U1 = teacher.post("/api/class/%d/group" % P4, json={"title": "Unit 1: Loops"}).get_json()["id"]
D1 = new(P4, "Day 1: For loops")
T1 = tutorial(D1, DAY1)
D2 = new(P4, "Day 2")
tutorial(D2, "# Day 2\n\nMore.\n")
U2 = teacher.post("/api/class/%d/group" % P4, json={"title": "Unit 2"}).get_json()["id"]
D3 = new(P4, "Day 3")
tutorial(D3, "# Day 3\n\nEven more.\n")
OLD = new(P4, "Old one")
tutorial(OLD, "# Old one\n\nGone.\n")
teacher.post("/api/assignment/%s/archive" % OLD)
teacher.post("/api/class/%d/order" % P4, json={"items": [row_id(WELCOME), U1, row_id(D1), row_id(D2), U2,
                                                         row_id(D3), row_id(OLD)]})
# Period 7's copy of Day 1: the same tutorial.
D1B = new(P7, "Day 1: For loops")
teacher.post("/api/library/%s/link" % T1, json={"link": [D1B]})
WEBL = new(WD, "Forms", "web")
tutorial(WEBL, "# Forms\n\nA form.\n")
LONE = teacher.post("/api/library", json={"kind": "tutorial", "title": "Spare notes", "body": "# Spare notes\n\nUnused.\n"}).get_json()
THEIRS = other.post("/api/class/%d/new" % OC, json={"title": "Their lesson"}).get_json()["slug"]
other.post("/api/library", json={"kind": "tutorial", "body": "# Their lesson\n\nSECRETOTHER\n", "linkTo": THEIRS})
DECK = "<!doctype html><html><body><h1>Loops deck</h1></body></html>"
import base64                                                # noqa: E402
r = teacher.post("/api/assignment/%s/slides" % D1, json={"name": "loops.html", "data": base64.b64encode(DECK.encode()).decode()})
check("(setup) a deck on Day 1", r.status_code == 200, r.status_code)
teacher.get("/teacher/tutorials")          # the library's import takes the deck in


def unzip(resp):
    return zipfile.ZipFile(io.BytesIO(resp.data))


# --------------------------------------------------------------- the page
print("The library page")
page = teacher.get("/teacher/tutorials").get_data(as_text=True)
check("has ⬇ Download all and ⬇ Offline lessons", 'id="lib-backup"' in page and 'id="lib-offline"' in page)
check("  the offline one lists the teacher's classes to tick, not another's",
      all(('value="%d"' % c) in page for c in (P4, P7, WD)) and ('value="%d"' % OC) not in page)

# --------------------------------------------------------------- backup
print("⬇ Download all (the backup)")
r = teacher.get("/teacher/tutorials/download/backup")
check("a zip", r.status_code == 200 and r.mimetype == "application/zip", (r.status_code, r.mimetype))
z = unzip(r)
names = z.namelist()
top = names[0].split("/")[0] + "/"
rel = sorted(n[len(top):] for n in names)
check("one top folder, dated", re.fullmatch(r"Online IDE library \d{4}-\d{2}-\d{2}/", top) is not None, top)
check("a lesson above any heading is in the class's folder", "Intro — P4/01 Welcome.md" in rel, rel)
check("lessons in Class / Unit folders, numbered in the page's order, names made safe",
      "Intro — P4/Unit 1- Loops/01 Day 1- For loops.md" in rel and "Intro — P4/Unit 1- Loops/02 Day 2.md" in rel
      and "Intro — P4/Unit 2/01 Day 3.md" in rel, rel)
check("  each tutorial exactly as written, answers and all", z.read(top + "Intro — P4/Unit 1- Loops/01 Day 1- For loops.md").decode() == DAY1)
check("  its deck beside it", z.read(top + "Intro — P4/Unit 1- Loops/01 Day 1- For loops - teacher slides.html").decode() == DECK)
check("a tutorial two classes share is there once", not any(n.startswith("Intro — P7/") for n in rel), rel)
check("archived lessons are kept under Not in a class, never in a class's folder",
      "Not in a class/Old one.md" in rel and not any("Old one" in n and not n.startswith("Not in a class/") for n in rel), rel)
check("other teachers' lessons are not there",
      not any("Their" in n for n in rel)
      and all(b"SECRETOTHER" not in z.read(n) for n in names if not n.endswith("/")),
      [n for n in rel if "Their" in n or b"SECRETOTHER" in z.read(top + n)])
check("the library's tutorials no class uses are under Not in a class", "Not in a class/Spare notes.md" in rel, rel)
check("the pictures, under images", "images/pic1.png" in rel and z.read(top + "images/pic1.png") == PNG, rel)
check("a README", "README.txt" in rel)
check("teachers only", kid.get("/teacher/tutorials/download/backup").status_code in (302, 403, 404)
      and client().get("/teacher/tutorials/download/backup").status_code in (302, 403, 404),
      (kid.get("/teacher/tutorials/download/backup").status_code, client().get("/teacher/tutorials/download/backup").status_code))

# --------------------------------------------------------------- offline
print("⬇ Offline lessons")
check("no class ticked is refused", teacher.get("/teacher/tutorials/download/offline").status_code == 400)
check("teachers only", kid.get("/teacher/tutorials/download/offline?class=%d" % P4).status_code in (302, 403, 404))
r = teacher.get("/teacher/tutorials/download/offline?class=%d&class=%d" % (P4, OC))
check("a zip", r.status_code == 200 and r.mimetype == "application/zip", (r.status_code, r.mimetype))
z = unzip(r)
names = z.namelist()
top = names[0].split("/")[0] + "/"
rel = sorted(n[len(top):] for n in names)
check("only the class ticked: not Period 7's, Web Design's or another teacher's",
      not any(n.startswith(("Intro — P7/", "Web Design/", "Their")) for n in rel), [n for n in rel if not n.startswith("assets/")])
L1 = "Intro — P4/Unit 1- Loops/01 Day 1- For loops"
check("each lesson a page, its key a page beside it, its deck",
      all(L1 + s in rel for s in (".html", " - answer key.html", " - teacher slides.html")), rel)
check("  no key page for a lesson with nothing to answer", "Intro — P4/01 Welcome - answer key.html" not in rel)
lesson = z.read(top + L1 + ".html").decode()
key = z.read(top + L1 + " - answer key.html").decode()
check("THE LESSON HAS NO ANSWERS: no solution, no quiz key", "NARWHAL" not in lesson and "[x] 4" not in lesson
      and "What is 2 + 2?" in lesson, re.findall(r".{20}NARWHAL.{20}|\[x\] 4", lesson))
check("  the answer key has them", "NARWHAL" in key and "4" in key and "What is 2 + 2?" in key)
check("  the lesson's picture is the zip's own", "../../images/pic1.png" in lesson and "/img/pic1" not in lesson)
ext = re.findall(r'(?:src|href)="(/[^"]*|https?://[^"]*)"', lesson + key)
check("  nothing on the page comes from this site: every address relative", ext == [], ext)
check("  and the key and deck are linked from it", 'href="01%20Day%201-%20For%20loops%20-%20answer%20key.html"' in lesson
      and "teacher%20slides.html" in lesson, re.findall(r'href="[^"]*"', lesson))
check("the assets: the scripts, CodeMirror, the scene's cast, the worker as a data: address",
      all("assets/" + a in rel for a in ("notes.js", "snippets.js", "puzzle.js", "offline_lesson.js",
                                          "codemirror.min.js", "scene/robo-talk.webp", "snippet_worker_data.js"))
      and "data:text/javascript" in z.read(top + "assets/snippet_worker_data.js").decode(), [n for n in rel if n.startswith("assets/")][:12])
index = z.read(top + "index.html").decode()
check("a contents page with every lesson, its key and deck",
      all(s in index for s in ("Intro — P4", "Unit 1: Loops", "Day 1: For loops", "Day 3",
                               "01%20Day%201-%20For%20loops.html", "answer%20key.html", "teacher%20slides.html")))

# --------------------------------------------------------------- one class, by unit
print("⬇ Offline lessons from a class's page, by unit")
cp = teacher.get("/teacher/class/%d" % P4).get_data(as_text=True)
check("the class page has ⬇ Offline lessons, a box for each unit, all ticked",
      'id="offline-open"' in cp and all(('name="unit" value="%d" checked' % u) in cp for u in (0, U1, U2))
      and "Lessons above the first heading" in cp and "Unit 1: Loops" in cp, re.findall(r'name="unit" value="\d+"[^>]*', cp))
r = teacher.get("/teacher/class/%d/offline?unit=%d" % (P4, U1))
z1 = unzip(r) if r.status_code == 200 else None
n1 = z1.namelist() if z1 else []
top1 = n1[0].split("/")[0] + "/" if n1 else ""
rel1 = sorted(n[len(top1):] for n in n1 if not n[len(top1):].startswith("assets/"))
check("one unit ticked: only its lessons, in a zip named for the class",
      r.status_code == 200 and top1.startswith("Intro — P4 lessons ")
      and "Intro — P4/Unit 1- Loops/01 Day 1- For loops.html" in rel1 and "Intro — P4/Unit 1- Loops/02 Day 2.html" in rel1
      and not any("Day 3" in n or "Welcome" in n for n in rel1), (r.status_code, top1, rel1))
r = teacher.get("/teacher/class/%d/offline?unit=0&unit=%d" % (P4, U2))
rel2 = sorted(unzip(r).namelist()) if r.status_code == 200 else []
check("  the lessons above the first heading are unit 0",
      any(n.endswith("Intro — P4/01 Welcome.html") for n in rel2) and any("Unit 2/01 Day 3.html" in n for n in rel2)
      and not any("Day 1" in n for n in rel2), [n for n in rel2 if "/assets/" not in n])
check("  no unit ticked is refused", teacher.get("/teacher/class/%d/offline" % P4).status_code == 400)
check("  only the class's own teacher", other.get("/teacher/class/%d/offline?unit=%d" % (P4, U1)).status_code in (403, 404)
      and kid.get("/teacher/class/%d/offline?unit=%d" % (P4, U1)).status_code in (302, 403, 404))
r = teacher.get("/teacher/class/%d/offline?unit=%d" % (P7, U1))
check("  a unit of another class isn't this class's", r.status_code == 200
      and not any(n.endswith(".html") and "/assets/" not in n and not n.endswith("index.html") for n in unzip(r).namelist()),
      [n for n in unzip(r).namelist() if "/assets/" not in n] if r.status_code == 200 else r.status_code)

# --------------------------------------------------------------- in Chrome
print("Opened from disk, in Chrome")


def find_chrome():
    for path in ("/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
                 "/Applications/Chromium.app/Contents/MacOS/Chromium"):
        if os.path.exists(path):
            return path
    for name in ("google-chrome", "google-chrome-stable", "chromium", "chromium-browser"):
        if shutil.which(name):
            return shutil.which(name)
    return None


chrome = find_chrome()
if not chrome or not shutil.which("node"):
    check("Chrome and node are here", False, "needs both")
else:
    out_dir = tempfile.mkdtemp()
    z.extractall(out_dir)
    base = "file://" + os.path.join(out_dir, top)
    lesson_url = base + "/".join(p.replace(" ", "%20") for p in (L1 + ".html").split("/"))
    heading = "(document.querySelector('#lesson-body h1, #lesson-body h2') || {}).textContent || ''"
    go = lambda n: ("(() => { const j = document.getElementById('offline-jump'); j.value = '%d';"
                    " j.dispatchEvent(new Event('change')); return true; })()" % n)
    on = lambda text: "(" + heading + ").includes(%s)" % json.dumps(text)
    # ▶ Play until the slide is whole, then →: a student's way through.
    play = ("for (let k = 0; k < 30; k++) { const b = document.querySelector('#lesson-body .reveal-play');"
            " if (!b) break; b.click(); await new Promise(r => setTimeout(r, 150)); }")
    step_on = ("(async () => { " + play +
               " document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight' }));"
               " await new Promise(r => setTimeout(r, 300)); " + play + " return " + heading + "; })()")
    cfg = {"pages": [
        {"name": "index", "url": base + "index.html", "steps": [
            {"name": "links", "js": "document.querySelectorAll('.off-row a').length"}]},
        # A student's way through, from the start: no slide is held, though the
        # Try It slide's card is never passed (locked: yes is in the notes).
        {"name": "walk", "url": lesson_url, "steps": [
            {"name": "start", "until": "!!document.querySelector('#lesson-body .reveal-play, #lesson-body h1')",
             "js": "!!document.querySelector('#lesson-body .reveal-play')"},
            {"name": "s1", "js": step_on},
            {"name": "s2", "js": step_on},
            {"name": "s3", "js": step_on}]},
        {"name": "lesson", "url": lesson_url, "steps": [
            {"name": "jumps", "until": "document.querySelectorAll('#offline-jump option').length > 1",
             "js": "document.querySelectorAll('#offline-jump option').length"},
            {"name": "go0", "js": go(0)},
            {"name": "first", "until": on("Day 1"), "ms": 5000, "js": heading},
            {"name": "picture", "until": "(document.querySelector('#lesson-body img') || {}).naturalWidth > 0", "ms": 5000,
             "js": "(document.querySelector('#lesson-body img') || {}).naturalWidth || 0"},
            {"name": "go3", "js": go(3)},
            {"name": "sceneCast", "until": "[...document.querySelectorAll('#lesson-body .scene-stage img')].some(i => i.naturalWidth > 0)",
             "ms": 8000, "js": "[...document.querySelectorAll('#lesson-body .scene-stage img')].some(i => i.naturalWidth > 0)"},
            {"name": "go4", "js": go(4)},
            {"name": "questionNote", "until": on("Question"), "ms": 5000,
             "js": "(document.querySelector('#lesson-body .quiz') || document.body).textContent.includes('answer key')"},
            # Python, from the CDN: a prediction right, then the Try It box's ✔ Check.
            {"name": "go1", "js": go(1)},
            {"name": "predictGo", "until": "!!document.querySelector('#lesson-body .snippet-guess')", "ms": 5000,
             "js": "(() => { const g = document.querySelector('#lesson-body .snippet-guess'); g.value = '5';"
                   " g.dispatchEvent(new Event('input', { bubbles: true }));"
                   " document.querySelector('#lesson-body .snippet-predict .snippet-run').click(); return 1; })()"},
            {"name": "predicted", "until": "!!document.querySelector('.snippet-predict[data-predicted]')", "ms": 90000,
             "js": "!!document.querySelector('.snippet-predict[data-predicted]')"},
            {"name": "go2", "js": go(2)},
            {"name": "tryCheck", "until": "!!document.querySelector('#lesson-body .try-code')", "ms": 5000,
             "js": "(() => { const t = document.querySelector('#lesson-body .try-code');"
                   " t.value = 'print(\"hi\")'; t.dispatchEvent(new Event('input', { bubbles: true }));"
                   " document.querySelector('#lesson-body .tests-card .tests-run').click(); return 1; })()"},
            {"name": "tryPassed", "until": "!!document.querySelector('#lesson-body .tests-card[data-passed]')", "ms": 90000,
             "js": "!!document.querySelector('#lesson-body .tests-card[data-passed]')"}]},
        {"name": "key", "url": lesson_url.replace(".html", "%20-%20answer%20key.html"), "steps": [
            {"name": "run", "until": "!!document.querySelector('.key-run')",
             "js": "(() => { document.querySelector('.key-run').click(); return 1; })()"},
            {"name": "output", "until": "/Output:\\s*5/.test(document.body.innerText)", "ms": 90000,
             "js": "/Output:\\s*5/.test(document.body.innerText)"}]},
    ]}
    cfgf = os.path.join(out_dir, "cfg.json")
    with open(cfgf, "w") as fh:
        json.dump(cfg, fh)
    p = subprocess.run(["node", os.path.join(HERE, "library_download_browser.mjs"), cfgf, chrome],
                       capture_output=True, text=True, timeout=600, cwd=PYIDE)
    try:
        o = json.loads(p.stdout.strip().splitlines()[-1])
    except Exception:
        o = {"error": (p.stdout + p.stderr)[-1500:]}
    check("the browser run finished", not o.get("error"), o.get("error"))
    check("the contents page links every lesson, key and deck", (o.get("index.links") or 0) >= 6, o.get("index.links"))
    check("the lesson's slides draw from disk", "Day 1" in (o.get("lesson.first") or ""), o.get("lesson.first"))
    check("  Go to slide lists them", (o.get("lesson.jumps") or 0) >= 7, o.get("lesson.jumps"))
    check("  its picture shows, from the zip", (o.get("lesson.picture") or 0) > 0, o.get("lesson.picture"))
    check("  it starts as a student's does, at ▶ Play", o.get("walk.start") is True, o.get("walk.start"))
    check("  a card that can't pass here doesn't hold the lesson (no locks offline)",
          [o.get("walk.s%d" % i) for i in (1, 2, 3)] == ["Predict", "Try it", "Scene"],
          [o.get("walk.s%d" % i) for i in (1, 2, 3)])
    check("  the scene's cast loads from assets", o.get("lesson.sceneCast") is True, o.get("lesson.sceneCast"))
    check("  a question says its answer is in the answer key", o.get("lesson.questionNote") is True, o.get("lesson.questionNote"))
    check("  Python runs: a prediction is checked", o.get("lesson.predicted") is True, o.get("lesson.predicted"))
    check("  and a Try It box's ✔ Check passes", o.get("lesson.tryPassed") is True, o.get("lesson.tryPassed"))
    check("the key's ▶ Show the output runs", o.get("key.output") is True, o.get("key.output"))
    errs = [e for k, v in o.items() if k.endswith(".errors") for e in (v or [])
            if "fonts.g" not in e and "favicon" not in e]
    check("no errors on the pages", not errs, errs[:5])
    if os.environ.get("LIBDL_KEEP"):
        print("  (kept: %s)" % os.path.join(out_dir, top))
    else:
        shutil.rmtree(out_dir, ignore_errors=True)

failed = results.count(False)
print("\n" + ("ALL PASSED" if not failed else "SOME FAILED") + " (%d checks, %d failed)" % (len(results), failed))
sys.exit(1 if failed else 0)
