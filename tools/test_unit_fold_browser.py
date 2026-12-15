"""Units that fold on a class's page (static/unit_fold.js), the teacher's and the students'.

Run: python3 tools/test_unit_fold_browser.py      (needs node and Chrome)

Dec 2026, the teacher: "can we have the headings collapsible? with some text
next to the heading title that says how many items are in the unit." Each
heading gets a ▾ and "N items" (what's under it up to the next heading: the
teacher counts every row, a student what they can see); pressing it hides
those rows, and the page remembers it in that browser. On the teacher's page
a row that moves into a folded unit (dragging) is folded and counted too.
"""
import json, logging, os, shutil, subprocess, sys, tempfile, threading

HERE = os.path.dirname(os.path.abspath(__file__))
PYIDE = os.path.dirname(HERE)
TMP = tempfile.mkdtemp()
os.environ.update(DATABASE_URL="sqlite:///" + os.path.join(TMP, "fold.db"), TEACHER_EMAILS="teacher@example.org", SECRET_KEY="k" * 32)
os.environ.pop("ALLOWED_EMAIL_DOMAINS", None)
sys.path.insert(0, PYIDE)
import app as P                                              # noqa: E402
import accounts                                              # noqa: E402
from werkzeug.serving import make_server                     # noqa: E402

results = []


def check(label, condition, detail=""):
    results.append(bool(condition))
    print("  %-4s %-76s %s" % ("ok" if condition else "FAIL", label, "" if condition else str(detail)[:300]))


chrome = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
if not shutil.which("node") or not os.path.exists(chrome):
    print("skipped: needs node and Chrome")
    sys.exit(0)

db = P.SessionLocal()
t = accounts.User(google_sub="t", email="teacher@example.org", name="Teach Er")
s = accounts.User(google_sub="s", email="kid@example.org", name="Kid Do")
db.add_all([t, s]); db.commit()
c = accounts.Course(teacher_id=t.id, name="Intro P4", app="pyide"); db.add(c); db.commit()
db.add(accounts.Enrollment(class_id=c.id, email="kid@example.org", name="Kid Do"))
pos = [0]


def row(**kw):
    pos[0] += 1
    db.add(accounts.ClassItem(class_id=c.id, position=pos[0], **kw))


def work(title, hidden=0):
    a = accounts.Assignment(slug="s%d" % pos[0], app="pyide", teacher_id=t.id, title=title, code="", files="{}")
    db.add(a); db.commit()
    # Unassigned, with its live link and lecture hidden: not on the students' page at all.
    row(assignment_id=a.id, hidden=hidden, show_live=0 if hidden else 1, show_deck=0 if hidden else 1)


row(title="Unit 2 · Loops")
work("Day 4")
work("Day 5")
row(title="Unit 1 · Printing")
work("Day 1")
work("Day 2")
work("Day 3 (not assigned)", hidden=1)
row(kind="material", title="Reading")
db.commit()
cfg = {"class": c.id}
sign = P.app.session_interface.get_signing_serializer(P.app)
cfg.update(teacher=sign.dumps({"uid": t.id}), student=sign.dumps({"uid": s.id}))
db.close()
logging.getLogger("werkzeug").setLevel(logging.ERROR)
sv = make_server("127.0.0.1", 0, P.app, threaded=True)
threading.Thread(target=sv.serve_forever, daemon=True).start()
cfg["base"] = "http://127.0.0.1:%d" % sv.server_port
cfg_path = os.path.join(TMP, "cfg.json")
json.dump(cfg, open(cfg_path, "w"))
r = subprocess.run(["node", os.path.join(HERE, "unit_fold_browser.mjs"), cfg_path, chrome], capture_output=True, text=True, timeout=300)
try:
    out = json.loads(r.stdout.strip().splitlines()[-1])
except (ValueError, IndexError):
    print(r.stdout[-1500:], r.stderr[-1500:])
    sys.exit(1)
T, S = out.get("teacher", {}), out.get("student", {})

print("The teacher's class page")
check("each heading says how many rows are under it, to the next heading (hidden ones too)",
      T.get("counts") == ["2 items", "4 items"], T.get("counts"))
check("  nothing folded to begin with", T.get("shownBefore") == 8, T.get("shownBefore"))
check("pressing ▾ on Unit 2 hides its two rows and nothing else", T.get("shownFolded") == 6 and T.get("unit2Hidden") is True, T)
check("  the heading stays, saying it's folded (aria-expanded false)", T.get("expanded") == "false", T.get("expanded"))
check("folded still after a reload", T.get("shownReload") == 6, T.get("shownReload"))
check("a row moved under a folded heading is folded and counted with it",
      T.get("movedHidden") is True and T.get("countsMoved") == ["3 items", "3 items"], T)
check("pressing it again shows them", T.get("shownOpen") == 8, T.get("shownOpen"))

print("\nThe students' class page")
check("each heading's count is what the student can see (the unassigned day isn't there)",
      S.get("counts") == ["2 items", "3 items"], S.get("counts"))
check("pressing ▾ on Unit 1 hides its cards, Unit 2's stay", S.get("folded") == [False, False, True, True, True], S.get("folded"))
check("  folded still after a reload", S.get("reload") == [False, False, True, True, True], S.get("reload"))
check("no errors on either page", not out.get("errors"), out.get("errors"))

print("\n%d checks, %s" % (len(results), "all ok" if all(results) else "%d FAILED" % results.count(False)))
sys.exit(0 if all(results) else 1)
