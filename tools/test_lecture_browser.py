#!/usr/bin/env python3
"""Lecture slides and read-aloud captions (notes.js `:::lecture`, `:::say`), in Chrome.

    python3 tools/test_lecture_browser.py
    LECTURE_SHOT=/some/dir python3 tools/test_lecture_browser.py   # and screenshots

The teacher (Dec 2026): students should "progress on their own … a modified
teacher lecture … that teaches them the content" before each tutorial page,
so the teacher can go round and help. A slide whose first line is
`:::lecture` is that lecture (its own look); `:::say` … `:::` is what the
teacher would say: a caption with a 🔊, read aloud by the browser's voice,
and with 🔊 Read to me on, read as its part arrives. Only on a student's own
reading (the editor, a lesson's link): live, the teacher is the voice, and
the slides stay the same for everyone (live pins by number). Speech is
replaced in the page by a recorder (speechSynthesis), so what WOULD be said
is what's checked.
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
os.environ["DATABASE_URL"] = "sqlite:///" + os.path.join(TMP, "lecture.db")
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


NOTES = """# Answers

Read on.

---

:::lecture
## 📺 Ask Once

A variable keeps the answer.

:::say
The answer goes in a box called name, and every line can open it.
:::

---

## Step 1

Not a lecture.

```tests
prints hi
```
"""
# The same, played a part at a time (animate:): a caption is read as its part plays.
PLAYED = "animate: words\n" + NOTES.replace("A variable keeps the answer.\n", "A variable keeps the answer.\n\n...\n")
LESSON = """animate: words
# Form factors

---

:::lecture
## 📺 Sizes

ATX is the full size.

:::say
There are three sizes to know.
:::

---

## Check

```quiz
Which is biggest?
- [x] ATX
- [ ] Mini-ITX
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
tid, sid = t.id, s.id
db.add(accounts.Assignment(slug="lecnotes", app="pyide", teacher_id=tid, title="Lecture", code="print('start')\n",
                           files=json.dumps({"notes.md": NOTES})))
db.add(accounts.Assignment(slug="lecplay", app="pyide", teacher_id=tid, title="Played", code="print('start')\n",
                           files=json.dumps({"notes.md": PLAYED})))
db.add(accounts.Assignment(slug="leclesson", app="pyide", teacher_id=tid, title="Lesson", code="", kind="lesson",
                           files=json.dumps({"lesson.md": LESSON})))
db.commit()
aid = db.query(accounts.Assignment).filter_by(slug="lecnotes").first().id
db.add(accounts.LiveSession(code="lec01", app="pyide", host_id=tid, title="Lecture", assignment_id=aid,
                            version=1, slide="2/3", notes=NOTES))
db.commit()
db.close()

server = make_server("127.0.0.1", 0, P.app, threaded=True)
threading.Thread(target=server.serve_forever, daemon=True).start()
sign = P.app.session_interface.get_signing_serializer(P.app)
setup = os.path.join(TMP, "setup.json")
with open(setup, "w") as f:
    json.dump({"base": "http://127.0.0.1:%d" % server.server_port, "student": sign.dumps({"uid": sid}), "teacher": sign.dumps({"uid": tid}),
               "page": "/a/lecnotes", "played": "/a/lecplay", "lesson": "/a/leclesson", "live": "/live/lec01"}, f)
run = subprocess.run(["node", os.path.join(HERE, "lecture_browser.mjs"), setup, chrome],
                     cwd=ROOT, capture_output=True, text=True, timeout=300)
try:
    r = json.loads(run.stdout.strip().splitlines()[-1])
except (ValueError, IndexError):
    r = {"error": run.stdout[-300:] + run.stderr[-300:]}

print("Lecture slides and captions")
check("the browser run finished", not r.get("error"), r.get("error", ""))
e = r.get("editor") or {}
lec, plain = e.get("lecture") or {}, e.get("plain") or {}
check("a :::lecture slide has the lecture look; its marker and the caption's ::: never show as text",
      lec.get("lecture") is True and lec.get("marks") is False, lec)
check("  its :::say is a caption with a 🔊", lec.get("say") == 1 and lec.get("btn") == 1, lec)
check("  the slide after it is an ordinary slide", plain.get("lecture") is False, plain)
check("the 🔊 reads that caption aloud (the browser's voice)",
      e.get("saidBtn") == ["The answer goes in a box called name, and every line can open it."], e.get("saidBtn"))
check("🔊 Read to me is offered on a student's own reading, and starts off",
      lec.get("readShown") is True and lec.get("readOn") is False, lec)
check("  turned on: kept, and a caption is read as its slide is come to (not on a slide without one)",
      e.get("kept") == "1" and e.get("saidAuto") == ["The answer goes in a box called name, and every line can open it."], (e.get("kept"), e.get("saidAuto")))
check("  turning a slide stops what was being read", (e.get("cancels") or 0) >= 1, e.get("cancels"))
p = r.get("played") or {}
check("played a part at a time (animate:): the caption is read when its part plays, not before",
      p.get("before") == [] and p.get("after") == ["The answer goes in a box called name, and every line can open it."], p)
le = r.get("lesson") or {}
check("a lesson's page (Hardware, Inf Sys; the teacher's student preview): the lecture look, the caption and Read to me",
      le.get("lecture") is True and le.get("say") == 1 and le.get("readShown") is True, le)
al = r.get("lessonAlign") or {}
check("a lesson's ▶ Play and its Press-Play line sit in the slide's centered column, not at the screen's left edge (Hardware, Dec 2026)",
      al.get("more") is not None and al.get("part") is not None and abs(al["more"] - al["part"]) <= 2
      and al.get("start") is not None and abs(al["start"] - al["part"]) <= 2 and al["part"] > 100, al)
j = r.get("jump") or {}
check("the lesson's Student preview has Go to slide: every slide by its heading; picking one goes there, locks off, slide whole",
      j.get("menu") is True and j.get("opts") == ["slide…", "1. Form factors", "2. 📺 Sizes", "3. Check"]
      and j.get("pos") == "3 / 3" and j.get("free") is True and j.get("whole") is True, j)
lv = r.get("live") or {}
check("on a lesson, a student's → plays the slide's next part, as the slide bar's ▶ does, not turning it unplayed",
      (r.get("arrowStart") or "").startswith("1 /") and (r.get("arrowAfter") or {}).get("pos", "").startswith("1 /")
      and (r.get("arrowAfter") or {}).get("played") is True, (r.get("arrowStart"), r.get("arrowAfter")))
check("the class's live page: the lecture slide is there, the same for everyone, and no Read to me (the teacher is the voice)",
      lv.get("lecture") is True and lv.get("readShown") is False, lv)

server.shutdown()
shutil.rmtree(TMP, ignore_errors=True)
failed = results.count(False)
print("\n%s (%d checks, %d failed)" % ("ALL PASSED" if not failed else "SOME FAILED", len(results), failed))
sys.exit(1 if failed else 0)
