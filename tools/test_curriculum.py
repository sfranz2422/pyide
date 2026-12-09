#!/usr/bin/env python3
"""The curriculum link, for observers (curriculum in app.py).

    python3 tools/test_curriculum.py

WHY THIS FILE EXISTS

People from the teacher's CHS classes come to watch him teach, and should
see the whole curriculum — every class, the assignments students haven't
been given yet too, and his slides — without an account. (Dec 2026, the
teacher: one link for all classes, no answer keys, no expiry.) The link is
the view-only link's way of looking, so the same dangers hold: an observer
signed in here must leave no draft, answer or attendance, and nothing
students shouldn't see (answers, names, grades) may come out. So this pins:

  * the dashboard shows one link, the same each time; New link replaces it;
  * the page lists every class of that teacher, hidden assignments too
    (marked Not assigned yet), never archived ones or another teacher's;
  * each opens as a visitor's page in its own IDE, hidden ones included,
    with a way back and its teacher slides when it has some;
  * the answer key is out: quiz answers and ```solution blocks;
  * the slides come sandboxed, storage in memory; none, a 404;
  * looking signed in as a student leaves no trace; idle, not sent to sign in.
"""
import base64
import os
import re
import sys
import tempfile
import time

HERE = os.path.dirname(os.path.abspath(__file__))
PYIDE = os.path.dirname(HERE)

DB = os.path.join(tempfile.mkdtemp(), "cur.db")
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
    print("  %-4s %-70s %s" % ("ok" if condition else "FAIL", label, "" if condition else detail))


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


def set_notes(c, slug, text):
    items = c.get("/api/library").get_json()["items"]
    mine = next((i for i in items if any(u["url"].rstrip("/").endswith("/" + slug) for u in i["uses"])), None)
    if mine is None:
        return c.post("/api/library", json={"body": text, "linkTo": slug})
    return c.post("/api/library/" + mine["slug"], json={"body": text})


def count(model, **by):
    db = P.SessionLocal()
    try:
        return db.query(model).filter_by(**by).count()
    finally:
        db.close()


def row_of(slug):
    db = P.SessionLocal()
    try:
        a = db.query(accounts.Assignment).filter_by(slug=slug).first()
        return db.query(accounts.ClassItem).filter_by(assignment_id=a.id).first()
    finally:
        db.close()


teacher = client(add_user("t", "teacher@school.org", "Steve Teach"))
other = client(add_user("o", "other@school.org", "Other Teacher"))
kid_id = add_user("k", "kid@school.org", "A Student")
kid = client(kid_id)                       # signed in, and not a teacher
anyone = client()

C = teacher.post("/api/class", json={"name": "Intro — P4"}).get_json()["id"]
C2 = teacher.post("/api/class", json={"name": "Web Design — P6"}).get_json()["id"]
CO = other.post("/api/class", json={"name": "Someone else's class"}).get_json()["id"]
NOTES = ("# Loops\n\nRead this.\n\n```quiz\nWhat is 2 + 2?\n- [ ] 3\n- [x] 4\n```\n\n"
         "```tests exercise\nprints 4\n```\n\n```solution\nprint(4)  # NARWHAL\n```\n")
HELLO = teacher.post("/api/class/%d/new" % C, json={"title": "Hello World"}).get_json()["slug"]
teacher.post("/api/assignment/%s" % HELLO, json={"code": "print('starter')\n", "title": "Hello World", "files": {}})
set_notes(teacher, HELLO, NOTES)
SECRET = teacher.post("/api/class/%d/new" % C, json={"title": "Not yet given"}).get_json()["slug"]
set_notes(teacher, SECRET, NOTES)
OLD = teacher.post("/api/class/%d/new" % C, json={"title": "Old archived one"}).get_json()["slug"]
LESSON = teacher.post("/api/class/%d/new" % C2, json={"title": "Forms lesson", "kind": "lesson"}).get_json()["slug"]
set_notes(teacher, LESSON, NOTES)
WEB = teacher.post("/api/class/%d/new" % C2, json={"title": "My first page", "kind": "web"}).get_json()["slug"]
THEIRS = other.post("/api/class/%d/new" % CO, json={"title": "Their own one"}).get_json()["slug"]
teacher.post("/api/class/%d/item/%d" % (C, row_of(SECRET).id), json={"hidden": True})
teacher.post("/api/assignment/%s/archive" % OLD)
DECK = "<!doctype html><html><head><title>D</title></head><body><h1>Loops deck</h1><script>localStorage.setItem('x','1')</script></body></html>"
r = teacher.post("/api/assignment/%s/slides" % SECRET,
                 json={"name": "loops.html", "data": base64.b64encode(DECK.encode()).decode()})
check("(setup) a deck on the hidden assignment", r.status_code == 200, r.status_code)

# --------------------------------------------------------------- the link
print("The link, on the dashboard")
page = teacher.get("/teacher").get_data(as_text=True)
m = re.search(r'id="curriculum-url"[^>]*value="([^"]+)"', page)
URL = m.group(1) if m else ""
TOKEN = URL.rsplit("/curriculum/", 1)[-1] if "/curriculum/" in URL else ""
check("the dashboard shows a curriculum link", bool(TOKEN), URL)
check("  the same one every time", ('value="%s"' % URL) in teacher.get("/teacher").get_data(as_text=True))
check("  long enough not to be guessed", len(TOKEN) >= 16, len(TOKEN))
OTOKEN = re.search(r'id="curriculum-url"[^>]*value="[^"]+/curriculum/([^"]+)"',
                   other.get("/teacher").get_data(as_text=True)).group(1)
check("  and another teacher has their own", OTOKEN != TOKEN)
CUR = "/curriculum/" + TOKEN

# --------------------------------------------------------------- the page
print("What it shows")
for who, c in (("someone signed out", anyone), ("a student signed in", kid)):
    r = c.get(CUR)
    body = r.get_data(as_text=True)
    check("%s sees every class" % who, r.status_code == 200 and "Intro — P4" in body
          and "Web Design — P6" in body, r.status_code)
    check("  and every assignment, the hidden one too",
          all(t in body for t in ("Hello World", "Not yet given", "Forms lesson", "My first page")))
    check("  the hidden one marked Not assigned yet",
          re.search(r"Not yet given</a></span>\s*(<span[^>]*>[^<]*</span>\s*)*<span class=\"cur-tag is-hidden\"", body) is not None
          and body.count("Not assigned yet") == 1, "")
    check("  never an archived one, nor another teacher's",
          "Old archived one" not in body and "Their own one" not in body and "Someone else" not in body)
    check("  the deck's slides offered where there is one",
          ("/curriculum/%s/slides/%s" % (TOKEN, SECRET)) in body
          and ("/curriculum/%s/slides/%s" % (TOKEN, HELLO)) not in body)
    check("  only its own links: no live link, no real assignment link, no answer key",
          "/live/" not in body and ('href="/a/' not in body) and "/key" not in body)

# --------------------------------------------------------------- an assignment
print("An assignment through it")
for label, slug in (("a given one", HELLO), ("a hidden one", SECRET)):
    r = kid.get("%s/a/%s" % (CUR, slug))
    body = r.get_data(as_text=True)
    # As the teacher's Student preview (Dec 2026, the teacher): slides full
    # screen, locks, the editor from the warm-up — so not the read-only page.
    check("%s opens as the Student preview opens" % label, r.status_code == 200 and "readonly: false" in body
          and "is-student-preview" in body and "Exit preview" in body, r.status_code)
    check("  with storage in memory, and no Level menu", 'defineProperty(window, "localStorage"' in body
          and 'id="preview-level"' not in body)
    check("  as nobody signed in, with no assignment named, so nothing is posted under the cookie",
          "signedIn: false" in body and 'assignmentSlug: ""' in body and "isTeacher: false" in body)
    check("  view only, its questions too, with a way back", "View only" in body and "viewOnly: true" in body
          and ('href="%s"' % CUR) in body)
    check("  THE ANSWER KEY IS NOT IN IT", "[x] 4" not in body and "NARWHAL" not in body
          and "What is 2 + 2?" in body)
body = kid.get("%s/a/%s" % (CUR, SECRET)).get_data(as_text=True)
check("its teacher slides are a button there", ("/curriculum/%s/slides/%s" % (TOKEN, SECRET)) in body
      and 'id="visitor-deck"' in body)
check("  and not on one without slides", 'id="visitor-deck"' not in kid.get("%s/a/%s" % (CUR, HELLO)).get_data(as_text=True))
body = kid.get("%s/a/%s" % (CUR, LESSON)).get_data(as_text=True)
check("a lesson opens, view only, no answer key", "Forms lesson" in body and "viewOnly: true" in body
      and "[x] 4" not in body and "NARWHAL" not in body and ('href="%s"' % CUR) in body)
body = kid.get("%s/a/%s" % (CUR, WEB)).get_data(as_text=True)
check("a web project opens as a web page, not as Python", 'class="ide-webide' in body, re.findall(r'<body class="[^"]*"', body))
for label, slug in (("an archived", OLD), ("another teacher's", THEIRS), ("a made-up", "nothing")):
    check("%s assignment is not there" % label, anyone.get("%s/a/%s" % (CUR, slug)).status_code == 404)
check("another teacher's link doesn't reach this teacher's",
      anyone.get("/curriculum/%s/a/%s" % (OTOKEN, HELLO)).status_code == 404)

# --------------------------------------------------------------- slides
print("The teacher slides")
r = anyone.get("%s/slides/%s" % (CUR, SECRET))
body = r.get_data(as_text=True)
csp = r.headers.get("Content-Security-Policy", "")
check("the deck comes", r.status_code == 200 and "Loops deck" in body, r.status_code)
check("  SANDBOXED: scripts, but no origin (never this site's cookies)",
      "sandbox allow-scripts" in csp and "allow-same-origin" not in csp, csp)
check("  its storage in memory, ahead of the deck's own scripts",
      body.find("defineProperty(window,'localStorage'") >= 0
      and body.find("defineProperty(window,'localStorage'") < body.find("Loops deck"))
check("none on an assignment without one", anyone.get("%s/slides/%s" % (CUR, HELLO)).status_code == 404)
check("the teacher's own slides page is still the teacher's only",
      anyone.get("/teacher/%s/slides" % SECRET).status_code in (302, 403, 404)
      and kid.get("/teacher/%s/slides" % SECRET).status_code in (302, 403, 404))

# --------------------------------------------------------------- nothing kept
print("Looking leaves no trace")
check("no draft for the student who looked", count(accounts.Draft, owner_id=kid_id) == 0)
check("  no submission, answer or attendance", count(accounts.Submission, student_id=kid_id) == 0
      and count(accounts.QuizAnswer, student_id=kid_id) == 0 and count(accounts.Visit, user_id=kid_id) == 0)
with kid.session_transaction() as s:
    s["act"] = int(time.time()) - P.STUDENT_IDLE_SECONDS - 60
r = kid.get(CUR, headers={"Accept": "text/html", "Sec-Fetch-Dest": "document"})
check("idle two hours, shown it, not sent to sign in", r.status_code == 200, r.status_code)

# --------------------------------------------------------------- new link
print("A new link")
check("only a teacher can make one", kid.post("/api/curriculum-link").status_code in (403, 404)
      and anyone.post("/api/curriculum-link").status_code in (302, 403))
r = teacher.post("/api/curriculum-link")
NEWURL = (r.get_json() or {}).get("url", "")
NEWTOKEN = NEWURL.rsplit("/curriculum/", 1)[-1]
check("the teacher gets one", r.status_code == 200 and NEWTOKEN and NEWTOKEN != TOKEN, NEWURL)
check("  which works", anyone.get("/curriculum/" + NEWTOKEN).status_code == 200)
check("  and the old one goes nowhere: page, assignments and slides",
      anyone.get(CUR).status_code == 404 and anyone.get("%s/a/%s" % (CUR, HELLO)).status_code == 404
      and anyone.get("%s/slides/%s" % (CUR, SECRET)).status_code == 404)
check("  the dashboard shows the new one", ('value="%s"' % NEWURL) in teacher.get("/teacher").get_data(as_text=True))
check("  and the other teacher's is untouched", anyone.get("/curriculum/" + OTOKEN).status_code == 200)
check("a token that is no token is refused", anyone.get("/curriculum/x").status_code == 404)

failed = results.count(False)
print("%s (%d checks, %d failed)" % ("ALL PASSED" if not failed else "SOME FAILED", len(results), failed))
sys.exit(1 if failed else 0)
