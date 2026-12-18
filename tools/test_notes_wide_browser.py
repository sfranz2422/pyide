#!/usr/bin/env python3
"""Reading slides fill the screen until the warm-up (notes.js `wide`, app.js), in Chrome.

    python3 tools/test_notes_wide_browser.py
    WIDE_SHOT=/some/dir python3 tools/test_notes_wide_browser.py   # and screenshots

The teacher (Nov 2026): "make the notes take up the whole screen until the
warmup slide is reached? Just hide all the other panes and expand the slide
pane to the max. this will allow us to increase font sizes". A slide before
the first one with work in main.py (a graded tests card, or a `:::pop
editor` step) is a reading slide: the editor and output go, the notes fill
the window, bigger. A Try It typed on the slide (```tests try) is still
reading. Notes with no work slide are reading to the end (Dec 2026: a
review whose exercise and challenge were cut, then a quiz of questions
only, lost full screen altogether) when the slides hold work of their own (a
question, a Try It, a puzzle, a prediction); slides of instructions only,
for main.py with no tests, keep the editor, and so does a README.
After the work begins, a slide with work or teaching of its own and none in
main.py (a Try It, a puzzle, a question, a scene) is wide again (Dec 2026,
v23: Coding Exercise 1 comes halfway, and Step 3 after it stayed split); a
slide of plain words there keeps the editor.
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
os.environ["DATABASE_URL"] = "sqlite:///" + os.path.join(TMP, "wide.db")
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
    print("  %-4s %-76s %s" % ("ok" if ok else "FAIL", label, "" if ok else str(detail)[:400]))


def find_chrome():
    for p in ("/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
              "/Applications/Chromium.app/Contents/MacOS/Chromium"):
        if os.path.exists(p):
            return p
    for name in ("google-chrome", "google-chrome-stable", "chromium", "chromium-browser"):
        if shutil.which(name):
            return shutil.which(name)
    return None


NOTES = """# Joining strings

Read this first.

---

## Try It

:::pop
Type `print("hi")`.
:::

```tests try
prints hi
```

---

## Warm-Up

Print yo.

```tests
prints yo
```

---

## After

More reading, after the work began.

---

## Step 3

Teaching again, after Coding Exercise 1 (v23 puts it halfway).

:::pop
Type `print("hey")`.
:::

```tests try
prints hey
```

---

## Challenge

First, predict this one (a slide with work in main.py keeps the editor, even
with work of its own on it too):

```python predict
print(1)
```

Print wow.

```tests bonus
prints wow
```
"""

PLAIN = ("quiz: yes\n\n# Quiz\n\nOne.\n\n```quiz\nWhich is a tag?\n- [x] <p>\n- [ ] p\n```\n\n"
         "---\n\nTwo.\n")
# An assignment of instructions for main.py, no tests, nothing to answer.
INSTRUCTIONS = "# Make a menu\n\nPrint three snacks.\n\n---\n\n## Then\n\nAsk which one they want.\n"
README = "# My game\n\nArrow keys move.\n"

# A review with Try Its and nothing graded in main.py: reading to the end.
TRYONLY = """# Review

Reading.

---

## Try It

:::pop
Type `print("hi")`.
:::

```tests try
prints hi
```

---

## Exit Ticket

The last slide.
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
tid, sid = t.id, s.id
for slug, notes in (("widenotes", NOTES), ("plainnotes", PLAIN), ("trynotes", TRYONLY), ("readmenotes", README), ("donotes", INSTRUCTIONS)):
    db.add(accounts.Assignment(slug=slug, app="pyide", teacher_id=tid, title=slug, code="print('start')\n",
                               files=json.dumps({"notes.md": notes})))
db.commit()
wide_id = db.query(accounts.Assignment).filter_by(slug="widenotes").first().id
# The same notes on the air: the class's live page follows the teacher's slide.
db.add(accounts.LiveSession(code="wide01", app="pyide", host_id=tid, title="Wide", assignment_id=wide_id,
                            version=1, slide="1/4", notes=NOTES))
# A web lesson's and a Flask lesson's live pages (web/live.js, flask/live.js), the same notes.
for code, ide, starter in (("wide02", "webide", P.WEB_STARTER), ("wide03", "flaskide", P.FLASK_STARTER)):
    a2 = accounts.Assignment(slug="wide" + ide, app=ide, teacher_id=tid, title=ide, code="",
                             files=json.dumps(dict(starter, **{"notes.md": NOTES})))
    db.add(a2)
    db.commit()
    db.add(accounts.LiveSession(code=code, app=ide, host_id=tid, title="Wide " + ide, assignment_id=a2.id,
                                version=1, slide="1/4", notes=NOTES, filename="index.html" if ide == "webide" else "app.py"))
db.commit()
db.close()


def teacher_moves(code, slide, version):
    d = P.SessionLocal()
    row = d.query(accounts.LiveSession).filter_by(code=code).first()
    row.slide, row.version = slide, version
    d.commit()
    d.close()


server = make_server("127.0.0.1", 0, P.app, threaded=True)
threading.Thread(target=server.serve_forever, daemon=True).start()
sign = P.app.session_interface.get_signing_serializer(P.app)
setup = os.path.join(TMP, "setup.json")
with open(setup, "w") as f:
    json.dump({"base": "http://127.0.0.1:%d" % server.server_port, "page": "/a/widenotes", "plain": "/a/plainnotes", "tryonly": "/a/trynotes", "readme": "/a/readmenotes", "instructions": "/a/donotes",
               "student": sign.dumps({"uid": sid})}, f)
# The node side asks for the teacher's moves by writing a file; this side makes them.
moves = os.path.join(TMP, "moves")
cfg = json.load(open(setup))
cfg.update(live="/live/wide01", lives={"python": "wide01", "web": "wide02", "flask": "wide03"}, moves=moves)
json.dump(cfg, open(setup, "w"))
proc = subprocess.Popen(["node", os.path.join(HERE, "notes_wide_browser.mjs"), setup, chrome],
                        cwd=ROOT, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
done = set()
import time                                                  # noqa: E402
while proc.poll() is None:
    if os.path.exists(moves):
        for line in open(moves).read().split():
            if line not in done:
                done.add(line)
                code, rest = line.split(":", 1)
                slide, version = rest.split("@")
                teacher_moves(code, slide, int(version))
    time.sleep(0.2)
out_, err_ = proc.communicate()
run = subprocess.CompletedProcess(proc.args, proc.returncode, out_, err_)
try:
    r = json.loads(run.stdout.strip().splitlines()[-1])
except (ValueError, IndexError):
    r = {"error": run.stdout[-300:] + run.stderr[-300:]}

print("Reading slides, full screen")
check("the browser run finished", not r.get("error"), r.get("error", ""))
a, b, c, d, back = (r.get(k) or {} for k in ("s1", "s2", "s3", "s4", "back"))
check("the first slide: the notes fill the window, no editor, no output",
      a.get("wide") is True and a.get("editor") is False and a.get("output") is False and a.get("notesW", 0) >= 1250, a)
check("  bigger text", a.get("font", 0) >= 20, a.get("font"))
check("  and no Hide (it would leave nothing on screen)", a.get("hide") is False, a)
check("a Try It typed on the slide is still reading: wide", b.get("wide") is True, b)
check("the warm-up: editor and output back, the notes beside them",
      c.get("wide") is False and c.get("editor") is True and c.get("output") is True and c.get("notesW", 9999) < 900, c)
check("  the editor redrawn: code changed while it was hidden is drawn, every line", c.get("lines", 0) >= 12, c.get("lines"))
check("  the normal size again", 0 < c.get("font", 0) < 18, c.get("font"))
check("a slide after the work began stays beside the editor", d.get("wide") is False, d)
e, f = r.get("s5") or {}, r.get("s6") or {}
check("a Try It after the work began (v23's Step 3, after Exercise 1): wide again, no editor",
      e.get("wide") is True and e.get("editor") is False, e)
check("  and the challenge after it (work in main.py): the editor back", f.get("wide") is False and f.get("editor") is True, f)
check("back to the first slide: wide again", back.get("wide") is True, back)
la, lc, lb = (r.get(k) or {} for k in ("live1", "live3", "live1again"))
check("the class's live page, on the teacher's first slide: the slide alone, wide",
      la.get("wide") is True and la.get("mine") is False and la.get("mirror") is False and la.get("notesW", 0) >= 1250, la)
check("  the teacher moves to the warm-up: their editor and the teacher's code come back, drawn (code changed while hidden, every line)",
      lc.get("wide") is False and lc.get("mine") is True and lc.get("mirror") is True and lc.get("lines", 0) >= 20, lc)
check("  and back to the first slide: wide again", lb.get("wide") is True, lb)
# (Taking flask/live.js's own refresh out doesn't fail this: something else
# on that page redraws its editor when it's shown. The refresh is kept as a
# backstop; web/live.js's is needed, and is held here.)
for kind in ("web", "flask"):
    k = r.get("live_" + kind) or {}
    check("a %s lesson's live page: wide on the first slide, editors back (drawn) at the warm-up" % kind,
          (k.get("one") or {}).get("wide") is True and (k.get("one") or {}).get("mine") is False
          and (k.get("three") or {}).get("wide") is False and (k.get("three") or {}).get("mine") is True
          and (k.get("three") or {}).get("lines", 0) >= 20, k)
p1, p2 = r.get("plain") or {}, r.get("plain2") or {}
check("notes with no work in main.py (a quiz of questions): wide on the first slide and on the last",
      p1.get("wide") is True and p1.get("editor") is False and p2.get("wide") is True
      and p2.get("editor") is False and p2.get("slide") == "2 / 2", [p1, p2])
i1, i2 = r.get("instr1") or {}, r.get("instr2") or {}
check("slides of instructions for main.py, no tests, nothing to answer: the editor on both slides",
      i1.get("wide") is False and i1.get("editor") is True and i2.get("wide") is False
      and i2.get("editor") is True and i2.get("slide") == "2 / 2", [i1, i2])
check("one slide of notes (a README) is never wide: the editor would never show",
      (r.get("readme") or {}).get("wide") is False and (r.get("readme") or {}).get("editor") is True, r.get("readme"))
t1, t3 = r.get("try1") or {}, r.get("try3") or {}
check("notes with Try Its and no work in main.py: wide on the first slide and still on the last",
      t1.get("wide") is True and t1.get("editor") is False and t3.get("wide") is True
      and t3.get("editor") is False and t3.get("slide") == "3 / 3", [t1, t3])

# What counts as work on the slide, read from notes.js itself (JavaScript's
# syntax here is Python's too): each kind of block, and what isn't one.
import re                                                    # noqa: E402
src = open(os.path.join(ROOT, "static", "notes.js")).read()
m = re.search(r"var ON_SLIDE = /(.+?)/im;", src)
on = re.compile(m.group(1), re.I | re.M) if m else None
ok = on is not None
for block, want in (("```quiz", True), ("```puzzle", True), ("```tests try", True), ("```python predict", True),
                    ("```html predict", True), ("```python", False), ("```text", False), ("```tests", False)):
    ok = ok and bool(on.search("Slide.\n\n" + block + "\nx\n```\n")) is want
check("work on the slide: quiz, puzzle, tests try, predict — not a plain code block or a graded tests card", ok, m and m.group(1))

server.shutdown()
shutil.rmtree(TMP, ignore_errors=True)
failed = results.count(False)
print("\n%s (%d checks, %d failed)" % ("ALL PASSED" if not failed else "SOME FAILED", len(results), failed))
sys.exit(1 if failed else 0)
