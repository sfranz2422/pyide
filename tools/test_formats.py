#!/usr/bin/env python3
"""Lesson formats (lesson_formats.py, /teacher/formats, ClassFormat).

    python3 tools/test_formats.py

WHY THIS FILE EXISTS

One version number shared by every class stopped meaning anything (Dec 2026,
the teacher: "all these version numbers which have seemed to lost meaning"):
Intro's v21 and Hardware's v21 were different lessons. So each class is set
to a named format, and the page lists which of its tutorials are on it. A
wrong tag reading silently files a lesson under the wrong pile — v23 read as
v23ADV's, or the other way round — and the teacher converts the wrong
lessons or skips ones left behind. So this pins:

  * a title's tag: " v23" and " v23ADV" are different, only at the very end;
  * a class's format is guessed from its name until picked, and a pick sticks;
  * the page: a class's tutorials counted on its format / older / no tag,
    in its page's order with their unit, archived and tutorial-less rows out,
    another teacher's classes never;
  * only the class's own teacher can pick, and only a real format.
"""
import os
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
PYIDE = os.path.dirname(HERE)
DB = os.path.join(tempfile.mkdtemp(), "fmt.db")
os.environ["DATABASE_URL"] = "sqlite:///" + DB
os.environ["TEACHER_EMAILS"] = "teacher@school.org, other@school.org"
os.environ["SECRET_KEY"] = "k" * 32
os.environ.pop("ALLOWED_EMAIL_DOMAINS", None)
sys.path.insert(0, PYIDE)
import app as P                                              # noqa: E402
import accounts                                              # noqa: E402
import lesson_formats as F                                   # noqa: E402

results = []


def check(label, condition, detail=""):
    results.append(bool(condition))
    print("  %-4s %-78s %s" % ("ok" if condition else "FAIL", label, "" if condition else detail))


def client(uid=None):
    c = P.app.test_client()
    if uid is not None:
        with c.session_transaction() as s:
            s["uid"] = uid
    return c


print("the tag on a title")
check("' v23' at the end is v23", F.tag_of("Day 4B — A Click Counter v23") == "v23")
check("' v23ADV' is v23ADV, not v23", F.tag_of("Day 1 — Input v23ADV") == "v23ADV")
check("a v-number inside the title isn't a tag", F.tag_of("v23 notes for Day 1") == "")
check("no space before it, no tag", F.tag_of("Gamev23") == "")
check("no tag at all", F.tag_of("Quiz — How Scripts Load") == "")
check("on the format: current; another tag: older; none: untagged",
      [F.status("advanced", t) for t in ("A v23ADV", "A v23", "A v14", "Quiz")] == ["current", "older", "older", "untagged"])
check("a class on Intro: v23 is current, v23ADV is not", F.status("intro", "A v23") == "current" and F.status("intro", "A v23ADV") == "older")
check("a class not tracked has nothing current", F.status("none", "A v23") == "older")

print("guessing a class's format from its name")
check("Programming 1, Web Design 2, Web 2 - PHP: Advanced",
      [F.guess(n) for n in ("Programming 1", "Web Design 2 - Flask", "Web 2 - PHP")] == ["advanced"] * 3)
check("Intro to Programming, 100 Days, Web Design 1: Intro",
      [F.guess(n) for n in ("Intro to Programming Period 4 V2", "100 Days Challenge", "Web Design 1")] == ["intro"] * 3)
check("Handheld Hardware: Hardware; Intro to Inf Sys Python and Web: Intro (since 12-31); a Template: not tracked",
      [F.guess(n) for n in ("Handheld Hardware", "Intro to Inf Sys Python", "Intro to Inf Sys Web", "Template CHS PROGRAMMING 1")]
      == ["hardware", "intro", "intro", "none"])
check("every format has a name, and every tracked one a tag and a recipe",
      all(F.FORMATS[k]["name"] and (k == "none" or (F.FORMATS[k]["tag"] and F.FORMATS[k]["recipe"])) for k in F.ORDER)
      and set(F.ORDER) == set(F.FORMATS))

# ---- a teacher with two classes, another teacher with one
db = P.SessionLocal()
t = accounts.User(google_sub="t", email="teacher@school.org", name="T")
o = accounts.User(google_sub="o", email="other@school.org", name="O")
db.add_all([t, o]); db.commit()
prog = accounts.Course(app="pyide", teacher_id=t.id, name="Programming 1")
intro = accounts.Course(app="pyide", teacher_id=t.id, name="Intro to Programming P4")
theirs = accounts.Course(app="pyide", teacher_id=o.id, name="Programming 1 (theirs)")
db.add_all([prog, intro, theirs]); db.commit()
n = [0]


def lesson(course, title, archived=0, tutorial=True, owner=t):
    n[0] += 1
    tid = None
    if tutorial:
        tut = accounts.LibraryItem(slug="tut%d" % n[0], app="pyide", teacher_id=owner.id, title=title, body="# " + title)
        db.add(tut); db.commit(); tid = tut.id
    a = accounts.Assignment(slug="a%d" % n[0], app="pyide", teacher_id=owner.id, title=title, archived=archived, tutorial_id=tid)
    db.add(a); db.commit()
    db.add(accounts.ClassItem(class_id=course.id, assignment_id=a.id, position=n[0])); db.commit()


db.add(accounts.ClassItem(class_id=prog.id, title="Unit 1 — Input", position=0)); db.commit()
lesson(prog, "Day 1 — Input v23ADV")
lesson(prog, "Day 2 — Math v14")
lesson(prog, "Day 3 — Strings v23")
lesson(prog, "Quiz — Days 1 and 2")
lesson(prog, "Day 0 — Old v11", archived=1)
lesson(prog, "A project with no tutorial v14", tutorial=False)
lesson(intro, "if and == v23")
lesson(theirs, "Their lesson v14", owner=o)
db.close()

c = client(t.id)
page = c.get("/teacher/formats")
html = page.get_data(as_text=True)
check("the page opens for the teacher", page.status_code == 200, page.status_code)
check("it lists both of their classes, never another teacher's",
      "Programming 1" in html and "Intro to Programming P4" in html and "theirs" not in html and "Their lesson" not in html)
with P.app.app_context():
    db = P.SessionLocal()
    got = {c_.name: (fmt, picked, rows) for c_, fmt, picked, rows in P._class_formats(db, db.get(accounts.User, t.id))}
    db.close()
fmt, picked, rows = got["Programming 1"]
check("Programming 1 is guessed Advanced, and marked guessed", fmt == "advanced" and not picked)
check("its rows: the page's order, archived and tutorial-less ones out",
      [r["title"] for r in rows] == ["Day 1 — Input v23ADV", "Day 2 — Math v14", "Day 3 — Strings v23", "Quiz — Days 1 and 2"],
      [r["title"] for r in rows])
check("each row knows its unit (the heading above it)", all(r["unit"] == "Unit 1 — Input" for r in rows))
check("v23ADV is current there; v14 and plain v23 are older; the quiz has no tag",
      [r["status"] for r in rows] == ["current", "older", "older", "untagged"], [r["status"] for r in rows])
check("the page says 1 on v23ADV, 2 older, 1 no tag",
      "✓ 1 on v23ADV" in html and "⟳ 2 older" in html and "– 1 no tag" in html)
check("an older one is listed with what it's on, linked to its tutorial's editor",
      "/teacher/tutorials/tut2/edit" in html and ">v14<" in html)
check("Intro's v23 lesson is current there", got["Intro to Programming P4"][2][0]["status"] == "current")

# A class picked into a format that's since been taken away (Inf Sys was
# one until 2026-12-31) is on its guess again, not dropped from tracking.
with P.app.app_context():
    db = P.SessionLocal()
    infsys = accounts.Course(app="pyide", teacher_id=t.id, name="Intro to Inf Sys Python")
    db.add(infsys); db.commit()
    db.add(P.ClassFormat(class_id=infsys.id, format="infsys")); db.commit()
    got = {c_.name: (fmt, picked) for c_, fmt, picked, rows in P._class_formats(db, db.get(accounts.User, t.id))}
    db.close()
check("a class picked into a format no longer offered falls back to its guess, marked guessed",
      got["Intro to Inf Sys Python"] == ("intro", False), got.get("Intro to Inf Sys Python"))

print("picking a class's format")
r = c.post("/api/formats/class/%d" % intro.id, json={"format": "advanced"})
check("the teacher picks Advanced for the Intro class", r.status_code == 200 and r.get_json().get("format") == "advanced", r.get_data(as_text=True))
with P.app.app_context():
    db = P.SessionLocal()
    got = {c_.name: (fmt, picked, rows) for c_, fmt, picked, rows in P._class_formats(db, db.get(accounts.User, t.id))}
    db.close()
check("it sticks, no longer guessed, and its v23 lesson is now older",
      got["Intro to Programming P4"][0] == "advanced" and got["Intro to Programming P4"][1]
      and got["Intro to Programming P4"][2][0]["status"] == "older")
r = c.post("/api/formats/class/%d" % intro.id, json={"format": "intro"})
check("picked again, it changes back", r.status_code == 200 and "intro" == r.get_json().get("format"))
check("a format that isn't one is refused", c.post("/api/formats/class/%d" % intro.id, json={"format": "v99"}).status_code == 400)
check("another teacher can't pick for this class", client(o.id).post("/api/formats/class/%d" % intro.id, json={"format": "none"}).status_code == 404)
check("signed out: refused, and the page sends to sign in",
      client().post("/api/formats/class/%d" % intro.id, json={"format": "none"}).status_code == 403
      and client().get("/teacher/formats").status_code in (302, 303))
check("the teacher's bar links to the page", 'href="/teacher/formats"' in c.get("/teacher/puzzles").get_data(as_text=True))

failed = results.count(False)
print("\n%d checks, %s" % (len(results), "all ok" if not failed else "%d FAILED" % failed))
sys.exit(1 if failed else 0)
