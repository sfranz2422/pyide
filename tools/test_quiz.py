"""Questions in the notes: the format, the key kept off the wire, and the marks.

    python3 tools/test_quiz.py

A teacher writes a ```quiz block in an assignment's notes; students answer it
once, on the page, and are told at once whether they were right; the points
go on top of the teacher's score and Sync sends the two together.

WHAT IS ACTUALLY BEING GUARDED

  The answer key never reaches a student.
      The notes are copied into every student's draft and ride on every live
      push, so a key left in them is a key anyone can read in the page
      source. It is taken out at each exit, and a missed exit leaks it with
      no sign at all — the page looks exactly the same. So every exit is
      opened here as a student and searched for the key. A new route that
      hands an assignment's files out needs a check in that section.

  One try.
      The second answer to a question is refused, and the reply is the first
      one's result. Two quick clicks across two workers cannot both count.

  The browser reads a block exactly as the server does.
      quiz.parse and notes.js's parseQuiz are two copies of one reader. If
      they disagree, the question shown is not the question marked. node runs
      the browser's copy on the same blocks.

  The grade is the score plus the questions.
      On the dashboard, in what Sync sends, and on the student's My work page.
"""
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
PYIDE = os.path.dirname(HERE)

DB = os.path.join(tempfile.mkdtemp(), "quiz.db")
os.environ["DATABASE_URL"] = "sqlite:///" + DB
os.environ["TEACHER_EMAILS"] = "teacher@example.org"
os.environ["SECRET_KEY"] = "k" * 32
os.environ.pop("ALLOWED_EMAIL_DOMAINS", None)

sys.path.insert(0, PYIDE)
import app as P                                              # noqa: E402
import accounts                                              # noqa: E402
import quiz                                                  # noqa: E402

results = []


def check(label, condition, detail=""):
    results.append(bool(condition))
    print("  %-4s %-58s %s" % ("ok" if condition else "FAIL", label, detail))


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
    """An assignment's notes, written where they are written now: its
    tutorial in the library (library.py), saved — and linked first, if it
    has none."""
    items = c.get("/api/library").get_json()["items"]
    mine = next((i for i in items if any(u["url"].rstrip("/").endswith("/" + slug) for u in i["uses"])), None)
    if mine is None:
        return c.post("/api/library", json={"body": text, "linkTo": slug})
    return c.post("/api/library/" + mine["slug"], json={"body": text})


def leaks(text):
    """What would give the key away: an [x], an answer: line, or the words
    that only appear in the key."""
    text = text if isinstance(text, str) else json.dumps(text)
    # OKAPI: the word in a test's hint and code (hints.py), which students
    # pay for, so they mustn't be in any copy they're given either.
    # WALRUS: the word in a `draws` check's program (hints.hide_drawings).
    # NARWHAL: the word in the teacher's ```solution block (answer_key.py),
    # the exercise done, so it mustn't be in any copy they're given either.
    found = [w for w in ("[x]", "[X]", "answer:", "ZEBRA", "OKAPI", "NARWHAL", "WALRUS") if w in text]
    return found


# The notes every check below uses. The short answer's key is a word found
# nowhere else, so finding it anywhere is finding the key.
NOTES = """# Loops

Read this first.

```quiz
What does len("hello") return?
- [ ] "hello"
- [x] 5
- [ ] 4
points: 2
```

Then this.

```quiz
Which animal is the secret?
answer: zebra
answer: ZEBRA crossing
```

```tests
prints hello
hint: think of an OKAPI
code: print("OKAPI")
draws a line
draw: import turtle
draw: turtle.write("WALRUS")
```

```solution
print("NARWHAL")
```
"""

# ------------------------------------------------------------ the format
print("\nThe format")

keys = quiz.keys(NOTES)
check("two questions are found", len(keys) == 2, len(keys))
mc = keys[0] if keys else {}
sa = keys[1] if len(keys) > 1 else {}
check("  the first is multiple choice, 5 marked right, 2 points",
      mc.get("kind") == "choice" and mc.get("correct") == ["5"]
      and mc.get("choices") == ['"hello"', "5", "4"] and mc.get("points") == 2,
      repr(mc))
check("  the second is short answer, two answers, 1 point",
      sa.get("kind") == "text" and sa.get("answers") == ["zebra", "ZEBRA crossing"]
      and sa.get("points") == 1, repr(sa))

red = quiz.redact(NOTES)
check("redacting takes every key out", not leaks(red), leaks(red))
check("  and puts each question's id in",
      ("id: " + mc.get("qid", "?")) in red and ("id: " + sa.get("qid", "?")) in red)
check("  and keeps the question, its choices and its points",
      'What does len("hello") return?' in red and '- [ ] 5' in red
      and "points: 2" in red)
check("  and leaves the rest of the notes alone",
      red.startswith("# Loops\n\nRead this first.\n") and "Then this." in red)
check("redacting twice is redacting once",
      quiz.redact(red) == red, "a second pass would drop the ids")
# A data file is the program's input, byte for byte, even when it happens to
# hold something shaped like a question.
DATA = "```quiz\nQ?\n- [x] a\n- [ ] b\n```\n"
check("files: only notes are redacted",
      quiz.redact_files({"notes.md": NOTES, "data.txt": DATA})
      == {"notes.md": red, "data.txt": DATA})

inner = quiz.parse("What prints?\n~~~python\n- [x] not a choice\nanswer: nor this\n"
                   "~~~\n- [x] 1\n- [ ] 2")
check("inside a ~~~ fence nothing is a choice or an answer",
      inner["choices"] == ["1", "2"] and inner["answers"] == []
      and "- [x] not a choice" in inner["prompt"], repr(inner))

example = "```markdown\n```quiz\nQ?\n- [x] a\n- [ ] b\n```\n```\n"
check("a ```quiz shown inside another code fence is an example, not a question",
      quiz.keys(example) == [] and quiz.redact(example) == example)

broken = quiz.parse("Pick one\n- [x] only")
check("one choice is not a question, so it gets no id", broken["qid"] == "")
check("  and redacting it still takes the [x] out",
      "[x]" not in quiz.redact("```quiz\nPick one\n- [x] only\n```"))

a = quiz.parse("Q?\n- [x] a\n- [ ] b")
b = quiz.parse("Q?\n- [ ] a\n- [x] b\npoints: 3")
c = quiz.parse("Q, reworded?\n- [x] a\n- [ ] b")
check("moving the [x] or the points keeps the question's id",
      a["qid"] and a["qid"] == b["qid"])
check("  rewording it gives a new one", c["qid"] and c["qid"] != a["qid"])

check("short answers ignore case, spacing and a full stop",
      quiz.is_correct("text", [], ["while"], "  While. "))
check("  and nothing else", not quiz.is_correct("text", [], ["print()"], "print"))
check("a choice is right only if it is a marked one",
      quiz.is_correct("choice", ["5"], [], "5")
      and not quiz.is_correct("choice", ["5"], [], "4"))

# --------------------------------------------- the browser reads it the same
print("\nThe browser's reader")

notes_js = open(os.path.join(PYIDE, "static", "notes.js")).read()
samples = [
    "What?\n- [ ] a\n- [x] b\npoints: 2",
    "Which keyword?\nanswer: while\nanswer: While loop",
    "What prints?\n~~~python\n- [x] not a choice\n~~~\n* [X] 1\n+ [ ] 2",
    "\r\nCRLF?\r\n- [x] yes\r\n- [ ] no\r\npoint: 1.5\r\n",
    "id: 0123456789ab\npoints: 2\nRedacted?\n- [ ] a\n- [ ] b",
    "Answer: is not an answer line when it is the question?\nanswer:   \n",
    "Explain why.\nType: Long\npoints: 4\n- [x] ignored\nanswer: ignored too",
    "id: 0123456789ab\npoints: 4\ntype: essay\nRedacted long?",
    "type: blank\nA [[while]] loop, [[ True | true ]].\n~~~\nfor i in [[range]](3):\n~~~",
    "id: 0123456789ab\npoints: 2\ntype: blank\nRedacted [[]] and [[]].",
    "type: match\nMatch.\n- for -> each\n- while -> condition\n- [x] not a pair\noption: stop",
    "id: 0123456789ab\npoints: 2\ntype: match\nMatch.\nmatch: for\nmatch: while\n"
    "option: condition\noption: each\noption: stop",
    "type: order\nPut them in order.\n- for i in range(1, 4):\n-     print(i)\n- print(\"Done\")\n- [1, 2]",
    "id: 0123456789ab\npoints: 1\ntype: order\nOrder?\nline:     print(i)\nline: for i in x:",
    "type: bug\nWhich?\n~~~python\nfor n in range(3)\n    print(n)\n~~~\nbug: 01, 2",
    "type: sort\nSort.\ngroup: Number\n- 5\n- 3.14\ngroup: Text\n- \"hello\"\n- \"5\"\n- é",
    "id: 0123456789ab\npoints: 1\ntype: sort\nSort.\ngroup: A\ngroup: B\nitem: x\nitem: y",
    "Type: Parsons\nAlso order.\n- b\n- a",
    "type: predict\nWhat prints?\n~~~python\nprint(1)\nprint(2)\n~~~\nanswer: 1 2\n- [x] not a choice here",
    "id: 0123456789ab\npoints: 2\ntype: predict\nWhat prints?\n~~~python\nprint(1)\n~~~",
]
if shutil.which("node"):
    harness = "var window = {};\n" + notes_js + """
var N = window.PyIDENotes;
console.log(JSON.stringify(%s.map(function (s) { return N.parseQuiz(s); })));
""" % json.dumps(samples)
    res = subprocess.run(["node", "-e", harness], capture_output=True, text=True)
    try:
        got = json.loads(res.stdout)
    except ValueError:
        got = []
    check("node ran parseQuiz", len(got) == len(samples), res.stderr[-200:])
    for i, (s, js) in enumerate(zip(samples, got)):
        py = quiz.parse(s)
        same = (js["prompt"] == py["prompt"] and js["choices"] == py["choices"]
                and js["correct"] == py["correct"] and js["answers"] == py["answers"]
                and js["points"] == py["points"] and js["kind"] == py["kind"]
                and js["id"] == py["given_id"] and js["hasKey"] == py["has_key"]
                and js["options"] == py["options"])
        check("  block %d reads the same in both" % (i + 1), same,
              "" if same else "js=%r py=%r" % (js, py))
else:
    check("node is available to run parseQuiz", False, "brew install node")

# ---------------------------------------------------------- the key stays home
print("\nThe key never reaches a student")

TEACHER = add_user("t1", "teacher@example.org", "Mr Franz")
KID = add_user("s1", "kid@example.org", "A Student")
KID2 = add_user("s2", "kid2@example.org", "B Student")
KID3 = add_user("s3", "kid3@example.org", "C Student")
teacher, kid, kid2, kid3 = client(TEACHER), client(KID), client(KID2), client(KID3)
stranger = client()

r = teacher.post("/api/assignment", json={
    "title": "Loops", "code": "print('hi')\n", "files": {"notes.md": NOTES}})
SLUG = r.get_json()["slug"]

page = teacher.get("/teacher/%s/edit" % SLUG).get_data(as_text=True)
check("the teacher's own edit page has the key (so these checks can fail)",
      "ZEBRA" in page and "[x]" in page)

page = stranger.get("/a/" + SLUG).get_data(as_text=True)
check("the assignment link, signed out", not leaks(page), leaks(page))

r = kid.get("/a/" + SLUG)
page = kid.get(r.headers["Location"]).get_data(as_text=True)
check("the assignment link, signed in", not leaks(page), leaks(page))
check("  and the question is there, with its id",
      ("id: " + mc["qid"]) in page)
check("  and the copy still counts as untouched, for the rescue",
      "draftFresh: true" in page,
      "every sign-in would ask about restoring work")


def draft_of(uid):
    db = P.SessionLocal()
    try:
        d = db.query(accounts.Draft).filter_by(owner_id=uid).first()
        return d.files if d else ""
    finally:
        db.close()


check("  the saved copy itself", not leaks(draft_of(KID)) and draft_of(KID),
      leaks(draft_of(KID)))

r = teacher.post("/api/live/start", json={
    "body": NOTES, "filename": "notes.md", "title": "Loops", "assignment": SLUG})
CODE = r.get_json()["code"]
poll = stranger.get("/api/live/" + CODE).get_json()
check("a live lesson that starts on the notes tab", not leaks(poll), leaks(poll))

teacher.post("/api/live/%s/push" % CODE, json={
    "body": NOTES, "filename": "notes.md", "notes": NOTES, "seq": 10})
poll = stranger.get("/api/live/" + CODE).get_json()
check("a live push, notes and open file", not leaks(poll), leaks(poll))
check("  and the class still gets the questions",
      ("id: " + sa["qid"]) in poll.get("notes", "")
      and ("id: " + sa["qid"]) in poll.get("body", ""))

page = kid2.get("/live/" + CODE).get_data(as_text=True)
check("the live page's starter, for a student with no copy yet",
      not leaks(page), leaks(page))
page = stranger.get("/live/" + CODE).get_data(as_text=True)
check("  and signed out", not leaks(page), leaks(page))

kid3.post("/api/live/%s/keep" % CODE, json={"code": "print(1)", "files": {}})
check("saving from the live page with no copy yet",
      not leaks(draft_of(KID3)), leaks(draft_of(KID3)))
check("  and that copy really has the notes, questions and all",
      ("id: " + mc["qid"]) in draft_of(KID3),
      "without them the check above passes on an empty copy")

# A class's view-only link (class_view): an assignment's preview and a
# lesson's, as an administrator opens them.
_vc = teacher.post("/api/class", json={"name": "Viewed"}).get_json()["id"]
_va = teacher.post("/api/class/%d/new" % _vc, json={"title": "Viewed code"}).get_json()["slug"]
set_notes(teacher, _va, NOTES)
_vl = teacher.post("/api/class/%d/new" % _vc, json={"title": "Viewed lesson",
                                                    "kind": "lesson"}).get_json()["slug"]
set_notes(teacher, _vl, NOTES)
_vt = re.search(r'/view/([A-Za-z0-9_-]+)"',
                teacher.get("/teacher/class/%d" % _vc).get_data(as_text=True)).group(1)
# An A+ lab's notes (its tutorial), on its page beside the lab (_lab_notes).
_vb = teacher.post("/api/class/%d/new" % _vc, json={"kind": "lab", "scenario": "overheat"}).get_json()["slug"]
set_notes(teacher, _vb, NOTES)
# A discussion's post (its notes) is on its page, to everyone it's shown to.
_vd = teacher.post("/api/class/%d/new" % _vc, json={"kind": "discussion", "title": "Viewed talk"}).get_json()["slug"]
set_notes(teacher, _vd, NOTES)
for _what, _slug in (("an assignment", _va), ("a lesson", _vl), ("an A+ lab", _vb), ("a discussion", _vd)):
    page = stranger.get("/view/%s/a/%s" % (_vt, _slug)).get_data(as_text=True)
    check("a class's view-only link, %s" % _what, not leaks(page) and "len(" in page,
          leaks(page) or ("" if "len(" in page else "the question is not there at all"))
# The curriculum link (curriculum): every one of those again, hidden ones
# included, as an observer opens them.
_cu = re.search(r'/curriculum/([A-Za-z0-9_-]+)"', teacher.get("/teacher").get_data(as_text=True)).group(1)
for _what, _slug in (("an assignment", _va), ("a lesson", _vl), ("an A+ lab", _vb), ("a discussion", _vd)):
    page = stranger.get("/curriculum/%s/a/%s" % (_cu, _slug)).get_data(as_text=True)
    check("the curriculum link, %s" % _what, not leaks(page) and "len(" in page,
          leaks(page) or ("" if "len(" in page else "the question is not there at all"))
page = kid.get("/a/" + _vb).get_data(as_text=True)
check("an A+ lab's page, its notes beside it", not leaks(page) and "len(" in page,
      leaks(page) or ("" if "len(" in page else "the question is not there at all"))
for _who, _c in (("a student's", kid), ("its teacher's", teacher)):
    page = _c.get("/a/" + _vd).get_data(as_text=True)
    check("a discussion's page, %s, the post on it" % _who, not leaks(page) and "len(" in page,
          leaks(page) or ("" if "len(" in page else "the question is not there at all"))

# ---------------------------------------------------------------- answering
print("\nAnswering")

def answer(c, qid, response, slug=None):
    r = c.post("/api/quiz/answer", json={"assignment": slug or SLUG,
                                         "question": qid, "response": response})
    return r.status_code, r.get_json()

st, d = answer(stranger, mc["qid"], "5")
check("signed out cannot answer", st == 401, st)

st, d = answer(kid, mc["qid"], "4")
check("a wrong answer is marked wrong, at once",
      st == 200 and d["correct"] is False and d["earned"] == 0 and d["points"] == 2,
      repr(d))
# Not the points (2.0) and not the time: "turned in at 03:55 PM" has a 5 in
# it, and this check failed whenever the clock did.
check("  and the reply does not say what was right",
      "5" not in json.dumps({k: v for k, v in d.items()
                             if k not in ("points", "turned_in_at")}),
      repr(d))
st, d = answer(kid, mc["qid"], "5")
check("a second try is not taken", st == 200 and d["correct"] is False
      and d["response"] == "4" and d.get("already"), repr(d))

st, d = answer(kid, sa["qid"], "  Zebra. ")
check("a short answer is marked kindly", d.get("correct") is True
      and d.get("earned") == 1, repr(d))

st, d = answer(kid, "ffffffffffff", "5")
check("a question that isn't there is refused", st == 404, st)

st, d = answer(teacher, mc["qid"], "5")
check("the teacher trying their own question is marked",
      st == 200 and d.get("correct") is True and d.get("practice"), repr(d))

mine = kid.get("/api/quiz/%s/mine" % SLUG).get_json()["answers"]
check("the page is told what was already answered",
      set(mine) == {mc["qid"], sa["qid"]} and mine[mc["qid"]]["response"] == "4"
      and mine[sa["qid"]]["correct"] is True, repr(mine))
mine_t = teacher.get("/api/quiz/%s/mine" % SLUG).get_json()["answers"]
check("  and the teacher's try was not recorded", mine_t == {}, repr(mine_t))

# A question the teacher adds mid-lesson, never saved to the assignment.
LIVE_ONLY = "```quiz\nAdded during class?\n- [x] yes\n- [ ] no\n```"
teacher.post("/api/live/%s/push" % CODE, json={
    "body": "print(1)", "filename": "main.py", "notes": LIVE_ONLY, "seq": 20})
live_q = quiz.parse("Added during class?\n- [x] yes\n- [ ] no")["qid"]
st, d = answer(kid2, live_q, "yes")
check("a question pushed live and never saved can be answered",
      st == 200 and d.get("correct") is True, repr(d))

# ------------------------------------------------------------------ grades
print("\nThe grade")

teacher.post("/api/assignment/%s/out-of" % SLUG, json={"out_of": 10})
r = kid.post("/api/submit", json={"draft": json.loads(json.dumps(
    P.SessionLocal().query(accounts.Draft).filter_by(owner_id=KID).first().slug)),
    "code": "print('done')", "files": json.loads(draft_of(KID))})
check("the student turns in", r.status_code == 200, r.status_code)


def sub_id(uid):
    db = P.SessionLocal()
    try:
        return db.query(accounts.Submission).filter_by(student_id=uid).first().id
    finally:
        db.close()


r = teacher.post("/api/assignment/%s/feedback" % SLUG,
                 json={"submission": sub_id(KID), "feedback": "", "score": "5"})
d = r.get_json()
check("score 5, plus 1 from the questions, is 6", d.get("score") == "5"
      and d.get("total") == "6", repr(d))

page = teacher.get("/teacher/" + SLUG).get_data(as_text=True)
check("the dashboard shows the questions' points beside the score",
      "Questions 1/3" in page and '<span class="fb-total">6</span>' in page,
      re.findall(r"Questions [^<]*", page))
check("  and how many questions the notes have",
      "2 questions: 3 pts" in page)
turned = page.split("Turned in <span")[1].split("</section>")[0]
check("  a student who only answered live is turned in by answering, with their points",
      "B Student" in turned and re.search(r"B Student.*?Questions 1/3", turned, re.S),
      re.findall(r"Questions [^<]*", turned))

my = kid.get("/my").get_data(as_text=True)
check("My work shows the total and where it came from",
      "6 / 10" in my and "1 from the questions" in my)

# Sync, with Classroom stood in for.
sent = []
db = P.SessionLocal()
db.add(accounts.ClassroomPost(assignment_id=db.query(accounts.Assignment)
                              .filter_by(slug=SLUG).first().id,
                              course_id="c1", course_name="P4", work_id="w1"))
db.commit()
db.close()
P._classroom_token = lambda db, user: ("token", "")


def fake_lists(db, item, access):
    post = P._posts(db, item)[0]
    return [(post, {"kid@example.org": "cs1"})], [], set(), ""


P._class_lists = fake_lists


def fake_api(method, url, access, body=None, params=None):
    sent.append(body)
    return 200, {}


P._google_api = fake_api
d = teacher.post("/api/assignment/%s/classroom/sync" % SLUG).get_json()
check("Sync sends the score plus the questions", sent == [{"draftGrade": 6.0}],
      repr(sent))
check("  and calls it synced", d.get("synced") == [sub_id(KID)], repr(d))

# Fixing a wrong key fixes everyone's marks.
FIXED = NOTES.replace("- [x] 5\n- [ ] 4", "- [ ] 5\n- [x] 4")
set_notes(teacher, SLUG, FIXED)
r = teacher.post("/api/assignment/%s/feedback" % SLUG,
                 json={"submission": sub_id(KID), "feedback": ""})
d = r.get_json()
check("moving the [x] remarks answers already given (4 is now right: 5+1+2)",
      d.get("total") == "8", repr(d))
check("  and the grade in Classroom is now out of date", d.get("synced") is False)

# One try holds when the assignment is closed, too — and no new answers.
db = P.SessionLocal()
db.query(accounts.Assignment).filter_by(slug=SLUG).update({"closed": 1})
db.commit()
db.close()
st, d = answer(kid3, mc["qid"], "4")
check("a closed assignment takes no new answers", st == 403, st)

# Deleting.
r = teacher.post("/api/assignment", json={
    "title": "Spare", "code": "x = 1\n", "files": {"notes.md": LIVE_ONLY}})
SPARE = r.get_json()["slug"]
answer(kid, live_q, "no", slug=SPARE)
r = teacher.delete("/api/assignment/" + SPARE)
check("an assignment whose questions were answered cannot be deleted",
      r.status_code == 409, r.status_code)
r = teacher.post("/api/assignment", json={
    "title": "Unused", "code": "x = 1\n", "files": {"notes.md": LIVE_ONLY}})
db = P.SessionLocal()
unused_id = db.query(accounts.Assignment).filter_by(
    slug=r.get_json()["slug"]).first().id
had_keys = db.query(accounts.QuizQuestion).filter_by(
    assignment_id=unused_id).count()
db.close()
r = teacher.delete("/api/assignment/" + r.get_json()["slug"])
db = P.SessionLocal()
left = db.query(accounts.QuizQuestion).filter_by(assignment_id=unused_id).count()
db.close()
# SQLite does not enforce foreign keys, so the delete succeeds here either
# way; on Postgres a key left behind makes it fail. Hence counting the rows.
check("  one nobody answered can, keys and all",
      r.status_code == 200 and had_keys == 1 and left == 0,
      "status %s, keys %s before and %s after" % (r.status_code, had_keys, left))

# ------------------------------------------------------- long responses
print("\nLong responses")

LONG_Q = "Explain why a loop stops.\ntype: long\npoints: 4\n- [x] not a key\nanswer: nor this"
lq = quiz.parse(LONG_Q)
check("type: long is a long response, answerable with no key",
      lq["kind"] == "long" and lq["qid"] and lq["points"] == 4
      and lq["correct"] == [] and lq["answers"] == [] and lq["choices"] == [], repr(lq))
LONG_NOTES = ("# Essay\n\n```quiz\n" + LONG_Q + "\n```\n\n```quiz\nPick b\n"
              "- [ ] a\n- [x] b\n```\n")
red = quiz.redact(LONG_NOTES)
check("  redacted, it keeps type: long and gets its id",
      "type: long" in red and ("id: " + lq["qid"]) in red, red[:80])
check("  and nothing it was written with leaks as a key",
      "not a key" not in red and "nor this" not in red)
check("  a second pass changes nothing", quiz.redact(red) == red)
again = quiz.parse(red.split("```quiz\n")[1].split("```")[0])
check("  the student's copy reads as the same long question",
      again["kind"] == "long" and again["given_id"] == lq["qid"]
      and again["qid"] == lq["qid"], repr(again))

dirty = ('<p onclick="x()">Hi <b style="color:red">there</b></p><script>alert(1)</script>'
         '<a href="javascript:alert(2)">link</a><img src=x onerror=alert(3)>'
         '<ul><li>one</li></ul><iframe src="//evil"></iframe>&lt;b&gt;')
cleaned = quiz.clean_html(dirty)
check("clean_html keeps the toolbar's tags and nothing else",
      cleaned == "<p>Hi <b>there</b></p>link<ul><li>one</li></ul>&lt;b&gt;", cleaned)
check("  plain_text sees through it", quiz.plain_text("<p>a &amp; b</p><p><br></p>") == "a & b")

r = teacher.post("/api/assignment", json={
    "title": "Essay", "code": "x = 1\n", "files": {"notes.md": LONG_NOTES}})
ESSAY = r.get_json()["slug"]
CLASS = teacher.post("/api/class", json={"name": "P4 Intro"}).get_json()["id"]
teacher.post("/api/assignment/%s/class" % ESSAY, json={"class": CLASS})

st, d = answer(kid, lq["qid"], "<p><br></p>", slug=ESSAY)
check("an empty long response is refused", st == 400, st)
st, d = answer(kid, lq["qid"], dirty, slug=ESSAY)
check("a long response is taken, and not marked right or wrong",
      st == 200 and d.get("kind") == "long" and d.get("graded") is False
      and d.get("correct") is None and d.get("points") == 4, repr(d))
db = P.SessionLocal()
kept = db.query(accounts.QuizAnswer).filter_by(student_id=KID, qid=lq["qid"]).first()
kept = kept.response if kept else ""
db.close()
check("  it is cleaned before it is kept", kept == cleaned, kept)
st, d = answer(kid, lq["qid"], "<p>A better answer</p>", slug=ESSAY)
check("  and one try holds for it too",
      d.get("response") == cleaned and d.get("already"), repr(d))
st, d = answer(teacher, lq["qid"], "<p>Mine</p>", slug=ESSAY)
check("the teacher's own try is not recorded",
      st == 200 and d.get("practice") and d.get("graded") is False, repr(d))
mine = kid.get("/api/quiz/%s/mine" % ESSAY).get_json()["answers"]
check("the page is told it is waiting for the teacher",
      mine.get(lq["qid"], {}).get("graded") is False, repr(mine))

page = teacher.get("/teacher/class/%d" % CLASS).get_data(as_text=True)
check("answering turned it in, so it needs grading straight away",
      "Needs grading · 1" in page)
# An answer from before answering turned work in, never turned in: not the
# teacher's to mark yet, and not counted.
db = P.SessionLocal()
essay_id = db.query(accounts.Assignment).filter_by(slug=ESSAY).first().id
db.query(accounts.Submission).filter_by(assignment_id=essay_id, student_id=KID).delete()
db.commit()
db.close()
page = teacher.get("/teacher/class/%d" % CLASS).get_data(as_text=True)
check("  but an answer never turned in (from before) doesn't count",
      "Needs grading" not in page)

kid.get("/a/" + ESSAY)
db = P.SessionLocal()
essay_id = db.query(accounts.Assignment).filter_by(slug=ESSAY).first().id
essay_draft = db.query(accounts.Draft).filter_by(owner_id=KID, assignment_id=essay_id).first()
db.close()
r = kid.post("/api/submit", json={"draft": essay_draft.slug, "code": "x = 1",
                                   "files": json.loads(essay_draft.files)})
check("the student turns it in", r.status_code == 200, r.status_code)

# As if it had been stored by a route that forgot to clean it: the page
# must clean it again on the way out, or this check could never fail.
db = P.SessionLocal()
db.query(accounts.QuizAnswer).filter_by(assignment_id=essay_id, student_id=KID).update(
    {"response": dirty})
db.commit()
db.close()

page = teacher.get("/teacher/class/%d" % CLASS).get_data(as_text=True)
check("the class page says it needs grading", "Needs grading · 1" in page)
dash = teacher.get("/teacher").get_data(as_text=True)
check("  so does the class's card on the dashboard", "1 to grade" in dash)
page = teacher.get("/teacher/" + ESSAY).get_data(as_text=True)
check("the assignment's page lists the answer to mark",
      'class="long-answer is-waiting"' in page and "<b>there</b>" in page
      and 'data-qid="%s"' % lq["qid"] in page)
check("  cleaned on the way out as well", not re.search(
    r"<script|onerror|onclick|javascript:|<iframe|<img", page.split("lesson-answers")[1]
    .split("</ol>")[0]))
check("  and its header says how many wait", re.search(
    r'id="needs-grading"[^>]*>1 to grade<', page) is not None)
# Marked walking round the room and typed into the gradebook as a total:
# nothing is left to grade (the teacher, Nov 2026: 12 "to grade" stayed on
# the Quarter 2 Question after every score was in). Emptied, it's back.
r = teacher.post("/api/class/%d/gradebook/score" % CLASS, json={"assignment": ESSAY, "student": KID, "score": "4"})
check("a grade typed into the gradebook for it", r.status_code == 200, r.get_json())
check("  clears its to grade", "to grade" not in teacher.get("/teacher").get_data(as_text=True)
      and "Needs grading" not in teacher.get("/teacher/class/%d" % CLASS).get_data(as_text=True))
teacher.post("/api/class/%d/gradebook/score" % CLASS, json={"assignment": ESSAY, "student": KID, "score": ""})
check("  and emptying that grade brings it back", "1 to grade" in teacher.get("/teacher").get_data(as_text=True))

GRADE = {"assignment": ESSAY, "student": KID, "question": lq["qid"], "score": "3"}
r = kid.post("/api/quiz/grade", json=GRADE)
check("a student cannot mark", r.status_code == 403, r.status_code)
r = client(add_user("t2", "other@example.org", "Not Teacher")).post("/api/quiz/grade", json=GRADE)
check("  nor anyone who isn't a teacher", r.status_code == 403, r.status_code)
# Answered, so the only thing refusing it is that it has a key.
pick_b = quiz.keys(LONG_NOTES)[1]["qid"]
answer(kid, pick_b, "b", slug=ESSAY)
r = teacher.post("/api/quiz/grade", json=dict(GRADE, question=pick_b))
check("a question marked by its key cannot be marked by hand", r.status_code == 404, r.status_code)
r = teacher.post("/api/quiz/grade", json=dict(GRADE, score="lots"))
check("a score that isn't a number is refused", r.status_code == 400, r.status_code)

d = teacher.post("/api/quiz/grade", json=GRADE).get_json()
check("the teacher marks it 3 (plus 1 for picking b)", d.get("score") == "3" and d.get("quiz") == "4"
      and d.get("waiting") == 0, repr(d))
check("  and it is in the grade", P._quiz_earned(P.SessionLocal(), essay_id).get(KID) == 4)
mine = kid.get("/api/quiz/%s/mine" % ESSAY).get_json()["answers"][lq["qid"]]
check("  the student is told their mark", mine.get("graded") is True
      and mine.get("earned") == 3, repr(mine))
check("  and what they wrote comes back cleaned", mine.get("response") == cleaned,
      mine.get("response"))
page = teacher.get("/teacher/class/%d" % CLASS).get_data(as_text=True)
check("  and 'needs grading' is gone", "Needs grading" not in page)
d = teacher.post("/api/quiz/grade", json=dict(GRADE, score="")).get_json()
check("emptying the mark puts it back to waiting",
      d.get("score") == "" and d.get("waiting") == 1, repr(d))

# ------------------------------------------- fill in the blank, and matching
print("\nFill in the blank, and matching")

# The answers are words found nowhere else, so finding one is finding the key.
BLANK_Q = ("type: blank\nThe animal is a [[OCELOT|ocelot cat]] and it eats\n"
           "~~~python\nfood = [[MANGOFRUIT]]\n~~~\npoints: 2")
MATCH_Q = ("type: match\nMatch each to its home.\n- penguin -> ICEFLOEHOME\n"
           "- camel -> DUNEHOME\n- otter -> RIVERHOME\noption: SKYHOME\npoints: 3")
bq, mq = quiz.parse(BLANK_Q), quiz.parse(MATCH_Q)
check("type: blank makes a blank per [[ ]], code included",
      bq["kind"] == "blank" and bq["qid"]
      and bq["answers"] == [["OCELOT", "ocelot cat"], ["MANGOFRUIT"]], repr(bq["answers"]))
check("type: match reads its pairs, and options sorted",
      mq["kind"] == "match" and mq["qid"] and mq["choices"] == ["penguin", "camel", "otter"]
      and mq["correct"] == ["ICEFLOEHOME", "DUNEHOME", "RIVERHOME"]
      and mq["options"] == ["DUNEHOME", "ICEFLOEHOME", "RIVERHOME", "SKYHOME"], repr(mq))
check("  fixing a blank's answer is the same question, so it regrades",
      quiz.parse(BLANK_Q.replace("MANGOFRUIT", "MANGO"))["qid"] == bq["qid"])
check("  and fixing a pair is too",
      quiz.parse(MATCH_Q.replace("camel -> DUNEHOME", "camel -> RIVERHOME")
                 .replace("otter -> RIVERHOME", "otter -> DUNEHOME"))["qid"] == mq["qid"])
TWO = "```quiz\n%s\n```\n\n```quiz\n%s\n```\n" % (BLANK_Q, MATCH_Q)
red = quiz.redact(TWO)
check("  redacted, the blanks are empty", "OCELOT" not in red and "MANGOFRUIT" not in red
      and "food = [[]]" in red)
check("  and the pairs are taken apart: lefts, then every right sorted",
      "->" not in red and "match: penguin\nmatch: camel\nmatch: otter\n"
      "option: DUNEHOME\noption: ICEFLOEHOME\noption: RIVERHOME\noption: SKYHOME" in red)
check("  each keeps its id", ("id: " + bq["qid"]) in red and ("id: " + mq["qid"]) in red)
check("  a second pass changes nothing", quiz.redact(red) == red)
for blk, want in zip(red.split("```quiz\n")[1:], (bq, mq)):
    back = quiz.parse(blk.split("```")[0])
    check("  the student's %s reads back as the same question" % want["kind"],
          back["kind"] == want["kind"] and back["given_id"] == want["qid"]
          and not back["has_key"] and back["options"] == want["options"], repr(back)[:120])

r = teacher.post("/api/assignment", json={
    "title": "Animals", "code": "x = 1\n", "files": {"notes.md": TWO}})
ANIMALS = r.get_json()["slug"]
r = kid2.get("/a/" + ANIMALS)
page = kid2.get(r.headers["Location"]).get_data(as_text=True)
check("the assignment link gives a student neither key",
      not any(w in page for w in ("OCELOT", "MANGOFRUIT", "-> ICEFLOE", "penguin -> ")),
      [w for w in ("OCELOT", "MANGOFRUIT", "penguin -> ") if w in page])
check("  (the options are there to pick from, as they should be)", "ICEFLOEHOME" in page)

st, d = answer(kid2, bq["qid"], json.dumps(["ocelot cat", "papaya"]), slug=ANIMALS)
check("one blank of two right is half the points",
      st == 200 and d.get("correct") is False and d.get("earned") == 1 and d.get("points") == 2,
      repr(d))
st, d = answer(kid3, bq["qid"], json.dumps(["  Ocelot. ", "mangofruit"]), slug=ANIMALS)
check("  blanks are compared as kindly as a short answer", d.get("correct") is True
      and d.get("earned") == 2, repr(d))
st, d = answer(kid, bq["qid"], json.dumps(["ocelot"]), slug=ANIMALS)
check("  the wrong number of blanks is refused, not marked", st == 400, (st, d))
st, d = answer(kid, bq["qid"], "ocelot", slug=ANIMALS)
check("  so is something that isn't a list", st == 400, (st, d))
st, d = answer(kid, bq["qid"], json.dumps(["", " "]), slug=ANIMALS)
check("  and nothing filled in at all", st == 400, (st, d))

st, d = answer(kid2, mq["qid"], json.dumps(["ICEFLOEHOME", "SKYHOME", "RIVERHOME"]), slug=ANIMALS)
check("two pairs of three is two thirds of the points",
      st == 200 and d.get("earned") == 2 and d.get("correct") is False, repr(d))
st, d = answer(kid2, mq["qid"], json.dumps(["ICEFLOEHOME", "DUNEHOME", "RIVERHOME"]), slug=ANIMALS)
check("  one try holds", d.get("already") and d.get("earned") == 2, repr(d))
st, d = answer(kid3, mq["qid"], json.dumps(["ICEFLOEHOME", "DUNEHOME", "RIVERHOME"]), slug=ANIMALS)
check("  all three is all of them", d.get("correct") is True and d.get("earned") == 3, repr(d))
mine = kid2.get("/api/quiz/%s/mine" % ANIMALS).get_json()["answers"]
check("the page is told the part marks",
      mine[bq["qid"]]["earned"] == 1 and mine[mq["qid"]]["earned"] == 2, repr(mine))
db = P.SessionLocal()
animals_id = db.query(accounts.Assignment).filter_by(slug=ANIMALS).first().id
db.close()
check("  and the grade adds them up: 1 + 2",
      P._quiz_earned(P.SessionLocal(), animals_id).get(KID2) == 3)

_d = P.SessionLocal().query(accounts.Draft).filter_by(
    owner_id=KID2, assignment_id=animals_id).first()
r = kid2.post("/api/submit", json={"draft": _d.slug, "code": "x = 1", "files": json.loads(_d.files)})
check("  the student turns it in", r.status_code == 200, (r.status_code, r.get_json()))
db = P.SessionLocal()
db.query(accounts.Assignment).filter_by(id=animals_id).update({"kind": "lesson"})
db.commit()
db.close()
page = teacher.get("/teacher/" + ANIMALS).get_data(as_text=True)
listed = page.split("lesson-answers")[1].split("</ol>")[0] if "lesson-answers" in page else ""
check("the teacher's list shows a part-right answer as part-right, readably",
      'class="is-partial"' in listed and "ocelot cat · papaya" in listed
      and "penguin → ICEFLOEHOME; camel → SKYHOME; otter → RIVERHOME" in listed)

# ------------------------------------- put in order, find the bug, sort into groups
print("\nPut in order, find the bug, sort into groups")

ORDER_Q = ("type: order\nPut the lines in order.\n- for i in range(QQONE):\n"
           "-     total += i\n- print(total)\npoints: 3")
BUG_Q = ("type: bug\nWhich line is wrong?\n~~~python\nx = 1\nprint(x\ny = 2\n~~~\nbug: 2\npoints: 2")
SORT_Q = ("type: sort\nSort them.\ngroup: GRPNUMBER\n- 5\n- 3.14\ngroup: GRPTEXT\n"
          "- \"hi\"\n- \"5\"\npoints: 4")
oq, uq, sq = quiz.parse(ORDER_Q), quiz.parse(BUG_Q), quiz.parse(SORT_Q)
check("type: order keeps the lines in order, with their indentation, and shuffles them",
      oq["kind"] == "order" and oq["qid"]
      and oq["correct"] == ["for i in range(QQONE):", "    total += i", "print(total)"]
      and sorted(oq["choices"]) == sorted(oq["correct"]) and oq["choices"] != oq["correct"], repr(oq))
check("  the shuffle is the same every time", quiz.parse(ORDER_Q)["choices"] == oq["choices"])
check("  two lines that are both right in either order still get shuffled apart",
      quiz.scramble(["a", "b"]) == ["b", "a"] or quiz.scramble(["a", "b"]) != ["a", "b"])
check("type: bug reads which line is wrong", uq["kind"] == "bug" and uq["qid"] and uq["correct"] == ["2"], repr(uq))
check("  a bug: past the code's last line isn't answerable",
      quiz.parse(BUG_Q.replace("bug: 2", "bug: 9"))["qid"] == "")
check("type: sort reads each item's group, and the groups in order",
      sq["kind"] == "sort" and sq["qid"] and sq["answers"] == ["GRPNUMBER", "GRPTEXT"]
      and sorted(zip(sq["choices"], sq["correct"])) == sorted(
          [("5", "GRPNUMBER"), ("3.14", "GRPNUMBER"), ('"hi"', "GRPTEXT"), ('"5"', "GRPTEXT")]), repr(sq))
check("  moving an item to the other group is the same question, so it regrades",
      quiz.parse(SORT_Q.replace('- 3.14\ngroup: GRPTEXT\n', 'group: GRPTEXT\n- 3.14\n'))["qid"] == sq["qid"])
THREE = "```quiz\n%s\n```\n\n```quiz\n%s\n```\n\n```quiz\n%s\n```\n" % (ORDER_Q, BUG_Q, SORT_Q)
red = quiz.redact(THREE)
check("  redacted, the lines are shuffled, the bug's line is gone, and no item says its group",
      "line: " in red and "- for i in range(QQONE):\n-     total" not in red and "bug:" not in red
      and "\n- 5" not in red and "group: GRPNUMBER\ngroup: GRPTEXT\nitem: " in red, red)
check("  a second pass changes nothing", quiz.redact(red) == red)
for blk, want in zip(red.split("```quiz\n")[1:], (oq, uq, sq)):
    back = quiz.parse(blk.split("```")[0])
    check("  the student's %s reads back as the same question" % want["kind"],
          back["kind"] == want["kind"] and back["given_id"] == want["qid"] and not back["has_key"]
          and back["choices"] == want["choices"], repr(back)[:160])
check("order marks the longest run kept in order: one line moved costs one line",
      quiz.fraction("order", ["a", "b", "c", "d"], [], json.dumps(["d", "a", "b", "c"])) == 0.75
      and quiz.fraction("order", ["a", "b", "c"], [], json.dumps(["a", "b", "c"])) == 1.0)

r = teacher.post("/api/assignment", json={"title": "Puzzles", "code": "x = 1\n", "files": {"notes.md": THREE}})
PUZZLES = r.get_json()["slug"]
r = kid2.get("/a/" + PUZZLES)
page = kid2.get(r.headers["Location"]).get_data(as_text=True)
check("the assignment link gives a student none of the three keys",
      "bug: 2" not in page and "GRPNUMBER\\n- 5" not in page and "range(QQONE):\\n-     total" not in page
      and "- 5\\n- 3.14" not in page, [w for w in ("bug: 2", "- 5\\n- 3.14") if w in page])

st, d = answer(kid2, oq["qid"], json.dumps(["print(total)", "for i in range(QQONE):", "    total += i"]), slug=PUZZLES)
check("two of three lines in order is two thirds", st == 200 and d.get("earned") == 2 and not d.get("correct"), (st, d))
st, d = answer(kid3, oq["qid"], json.dumps(oq["correct"]), slug=PUZZLES)
check("  all in order is all of it", st == 200 and d.get("correct") is True and d.get("earned") == 3, (st, d))
st, d = answer(kid, oq["qid"], json.dumps(["print(total)", "x", "y"]), slug=PUZZLES)
check("  lines that aren't the question's are refused, not marked", st == 400, (st, d))
st, d = answer(kid2, uq["qid"], "3", slug=PUZZLES)
check("the wrong line is wrong", st == 200 and d.get("correct") is False and d.get("earned") == 0, (st, d))
st, d = answer(kid3, uq["qid"], "2", slug=PUZZLES)
check("  the right line is right", st == 200 and d.get("correct") is True, (st, d))
st, d = answer(kid, uq["qid"], "the second", slug=PUZZLES)
check("  something that isn't a line number is refused", st == 400, (st, d))
right = [dict(zip(sq["choices"], sq["correct"]))[c] for c in sq["choices"]]
half = [g if i % 2 == 0 else ("GRPTEXT" if g == "GRPNUMBER" else "GRPNUMBER") for i, g in enumerate(right)]
st, d = answer(kid2, sq["qid"], json.dumps(half), slug=PUZZLES)
check("two items of four in the right group is half", st == 200 and d.get("earned") == 2, (st, d))
st, d = answer(kid, sq["qid"], json.dumps(right[:-1] + [""]), slug=PUZZLES)
check("  an item left unsorted is refused, not marked", st == 400, (st, d))
st, d = answer(kid3, sq["qid"], json.dumps(right), slug=PUZZLES)
check("  every one right is all of it", d.get("correct") is True and d.get("earned") == 4, (st, d))

db = P.SessionLocal()
puzzles_id = db.query(accounts.Assignment).filter_by(slug=PUZZLES).first().id
_d = db.query(accounts.Draft).filter_by(owner_id=KID2, assignment_id=puzzles_id).first()
db.close()
kid2.post("/api/submit", json={"draft": _d.slug, "code": "x = 1", "files": json.loads(_d.files)})
db = P.SessionLocal()
db.query(accounts.Assignment).filter_by(id=puzzles_id).update({"kind": "lesson"})
db.commit()
db.close()
page = teacher.get("/teacher/" + PUZZLES).get_data(as_text=True)
listed = page.split("lesson-answers")[1].split("</ol>")[0] if "lesson-answers" in page else ""
check("the teacher's list shows each readably",
      "print(total) / for i in range(QQONE): / total += i" in listed and "line 3" in listed
      and "3.14 → GRPTEXT" in listed, listed)

# Predict the output: a short answer about the question's code.
PREDICT_Q = ("type: predict\nWhat will this print?\n~~~python\nfor i in range(3):\n    print(i * 2)\n~~~\n"
             "answer: 0 2 PREDICTKEY\npoints: 2")
pq = quiz.parse(PREDICT_Q)
check("type: predict keeps what the code prints as its answer", pq["kind"] == "predict" and pq["qid"]
      and pq["answers"] == ["0 2 PREDICTKEY"], repr(pq))
check("  with no code in it, it can't be answered", quiz.parse("type: predict\nWhat prints?\nanswer: 1")["qid"] == "")
red = quiz.redact("```quiz\n%s\n```" % PREDICT_Q)
check("  redacted, the output is gone and the code is kept", "PREDICTKEY" not in red and "answer:" not in red
      and "print(i * 2)" in red and "type: predict" in red, red)
check("  a prediction is compared kindly: line breaks, spacing and capitals don't count",
      quiz.is_correct("predict", [], ["0 2 PREDICTKEY"], "0\n2\npredictkey\n")
      and not quiz.is_correct("predict", [], ["0 2 PREDICTKEY"], "0 2 4"))
r = teacher.post("/api/assignment", json={"title": "Predict", "code": "x = 1\n", "files": {"notes.md": "```quiz\n%s\n```" % PREDICT_Q}})
PREDICT = r.get_json()["slug"]
r = kid2.get("/a/" + PREDICT)
page = kid2.get(r.headers["Location"]).get_data(as_text=True)
check("the assignment link doesn't give a student the output", "PREDICTKEY" not in page and "print(i * 2)" in page)
st, d = answer(kid2, pq["qid"], "0\n2\nPredictKey", slug=PREDICT)
check("a right prediction over several lines is right", st == 200 and d.get("correct") is True and d.get("earned") == 2, (st, d))
st, d = answer(kid3, pq["qid"], "0 1 2", slug=PREDICT)
check("  a wrong one is wrong", st == 200 and d.get("correct") is False, (st, d))
snip_js = open(os.path.join(PYIDE, "static", "snippets.js")).read()
check("Run it shows only once the question is answered, or in the teacher's preview",
      "if (runIt) runIt.show(false);" in notes_js.split("box.paint = function () {", 1)[1].split("send.addEventListener", 1)[0]
      and "if (runIt) runIt.show(true);" in notes_js and "run: run," in snip_js
      # display: flex on the row showed it while hidden — the answer, before answering.
      and ".quiz-predict-run[hidden] { display: none; }" in open(os.path.join(PYIDE, "static", "style.css")).read())

# Checklists, flip cards and code that runs: drawn by notes.js, so node checks the parts it can
# without a page — the fences joined for the runner, and the cards read.
if shutil.which("node"):
    harness = "var window = {};\n" + notes_js + """
var N = window.PyIDENotes;
console.log(JSON.stringify([
  N.runFences("```python run\\nprint(1)\\n```\\n```python\\nx\\n```\\n```html predict\\n<p>\\n```\\n"
              + "~~~\\n```python run\\n~~~\\n```sql predict\\nSELECT 1;\\n```\\n```sql run\\nx\\n```\\n```php predict\\necho 1;\\n```"),
  N.parseCards("- a -> b\\nno arrow here\\n`len` -> how many"),
  N.scramble(["for i in range(QQONE):", "    total += i", "print(total)"])
]));
"""
    res = subprocess.run(["node", "-e", harness], capture_output=True, text=True)
    try:
        fences, cards, js_scramble = json.loads(res.stdout)
    except ValueError:
        fences, cards, js_scramble = "", [], []
    check("python run fences become python-run (sql predict too, not sql run), and nothing inside another fence changes",
          fences == "```python-run\nprint(1)\n```\n```python\nx\n```\n```html-predict\n<p>\n```\n~~~\n```python run\n~~~\n```sql-predict\nSELECT 1;\n```\n```sql run\nx\n```\n```php-predict\necho 1;\n```",
          repr(fences) + res.stderr[-200:])
    check("a cards block is read a card a line, skipping lines without ->",
          cards == [{"front": "a", "back": "b"}, {"front": "`len`", "back": "how many"}], repr(cards))
    check("the browser shuffles exactly as the server does", js_scramble == oq["choices"], repr(js_scramble))
check("the help page shows the extras: code that runs, checklists, flip cards",
      all(t in stranger.get("/help/questions").get_data(as_text=True)
          for t in ("Code that runs", "Checklists", "Flip cards", "Put in order", "Find the bug", "Sort into groups",
                    "Predict the output", "Robot puzzles", "A puzzle with more than one board",
                    "A puzzle answered with input()", "A puzzle in JavaScript", "A chart to match", "A page to match", "A query result to match", "Objects to match", "Data to match", "Output to match", "A table of cases", "Put the lines in order", "Paint the grid", "Trace it", "Lamps, doors, the flag — and new moves",
                      "Train cars (lists)", "A light show", "A sorting line", "Hit the target")))

# ------------------------------------------------------- turned in for them
print("\nTurned in for them")
KID5 = add_user("s5", "kid5@example.org", "E Student")
kid5 = client(KID5)
r = teacher.post("/api/assignment", json={
    "title": "Auto", "code": "print('start')\n",
    "files": {"notes.md": "```quiz\nPick b\n- [ ] a\n- [x] b\n```\n"}})
AUTO = r.get_json()["slug"]
pick = quiz.keys("```quiz\nPick b\n- [ ] a\n- [x] b\n```\n")[0]["qid"]
kid5.get("/a/" + AUTO)


def auto_state():
    db = P.SessionLocal()
    try:
        a = db.query(accounts.Assignment).filter_by(slug=AUTO).first()
        d = db.query(accounts.Draft).filter_by(owner_id=KID5, assignment_id=a.id).first()
        sub = db.query(accounts.Submission).filter_by(assignment_id=a.id, student_id=KID5).first()
        snap = (db.query(P.Snippet).filter_by(slug=sub.snippet_slug).first()
                if sub and sub.snippet_slug else None)
        return d, sub, snap
    finally:
        db.close()


d, sub, _ = auto_state()
check("opening the assignment turns nothing in", d is not None and sub is None)
st, got = answer(kid5, pick, "b", slug=AUTO)
d, sub, snap = auto_state()
check("answering a question turns the work in", st == 200 and sub is not None
      and got.get("turned_in_at"))
check("  with their code as it stands", snap is not None and snap.code == d.code)
check("  and no attempt counted", sub is not None and sub.times_submitted == 0)


def save(code, **more):
    body = {"code": code, "files": json.loads(d.files)}
    body.update(more)
    return kid5.post("/api/draft/" + d.slug, json=body)


first = sub.snippet_slug
r = save("print('more')\n")
_, sub, _ = auto_state()
check("an ordinary autosave turns nothing in", r.status_code == 200
      and sub.snippet_slug == first and not r.get_json().get("turned_in_at"))
def snapshots():
    db = P.SessionLocal()
    try:
        return db.query(P.Snippet).count()
    finally:
        db.close()


copies = snapshots()
r = save("print('more')\n", turn_in=True)
_, sub, snap = auto_state()
check("the page's two-minute save turns the changed work in",
      r.get_json().get("turned_in_at") and snap.code == "print('more')\n")
check("  rewriting its own last copy, not adding another",
      sub.snippet_slug == first and snapshots() == copies,
      "books in a project made a full copy every two minutes")
check("  still no attempt counted", sub.times_submitted == 0)
second, second_at = sub.snippet_slug, sub.submitted_at
r = save("print('more')\n", turn_in=True)
_, sub, _ = auto_state()
check("  nothing changed: no new snapshot, and the time doesn't move",
      sub.snippet_slug == second and sub.submitted_at == second_at,
      "a moved time says 'turned in again since your feedback' about nothing")
d, _, _ = auto_state()
r = kid5.post("/api/submit", json={"draft": d.slug, "code": d.code, "files": json.loads(d.files)})
check("pressing Turn in afterwards is their first attempt",
      r.status_code == 200 and r.get_json().get("again") is False, r.get_json())
_, sub, pressed = auto_state()
pressed_slug = pressed.slug
r = save("print('after pressing')\n", turn_in=True)
_, sub, snap = auto_state()
db = P.SessionLocal()
kept = db.query(P.Snippet).filter_by(slug=pressed_slug).first().code
db.close()
check("the copy they pressed Turn in for is never rewritten",
      sub.snippet_slug != pressed_slug and kept == "print('more')\n"
      and snap.code == "print('after pressing')\n", kept)
auto_slug = sub.snippet_slug
r = save("print('and again')\n", turn_in=True)
_, sub, snap = auto_state()
check("  the automatic one after it is rewritten in place again",
      sub.snippet_slug == auto_slug and snap.code == "print('and again')\n")

# Three books' worth of data files: a teacher's project with three
# 8,000-line texts was refused as too large to save.
d, _, _ = auto_state()
book = "".join("Line %d of a long novel, about as long as a line of prose.\n" % i
               for i in range(8000))
books = dict(json.loads(d.files), **{"book%d.txt" % i: book for i in (1, 2, 3)})
r = kid5.post("/api/draft/" + d.slug, json={"code": "print(1)\n", "files": books})
check("three book-length text files save (%d KB each)" % (len(book) // 1024),
      r.status_code == 200, r.get_json())
r = kid5.post("/api/draft/" + d.slug, json={"code": "print(1)\n",
              "files": {"huge.txt": "x" * (P.MAX_FILE_BYTES + 1)}})
check("  one file over the limit is still refused, by name",
      r.status_code == 400 and "huge.txt" in r.get_json().get("error", ""), r.get_json())

r = teacher.post("/api/assignment", json={
    "title": "Mine", "code": "x = 1\n", "files": {"notes.md": "```quiz\nPick b\n- [ ] a\n- [x] b\n```\n"}})
MINE = r.get_json()["slug"]
answer(teacher, pick, "b", slug=MINE)
# Their own preview copy, autosaving with turn_in as a student's page would.
teacher.get("/a/%s?preview=1" % MINE)
db = P.SessionLocal()
_tdraft = db.query(accounts.Draft).filter_by(owner_id=TEACHER).join(
    accounts.Assignment, accounts.Assignment.id == accounts.Draft.assignment_id).filter(
    accounts.Assignment.slug == MINE).first()
db.close()
r = teacher.post("/api/draft/" + _tdraft.slug, json={"code": "x = 2\n", "files": {}, "turn_in": True})
check("  (their preview copy saved, as a student's would)", r.status_code == 200, r.status_code)
db = P.SessionLocal()
_mine = db.query(accounts.Submission).join(
    accounts.Assignment, accounts.Assignment.id == accounts.Submission.assignment_id).filter(
    accounts.Assignment.slug == MINE).count()
db.close()
check("a teacher trying their own assignment turns nothing in", _mine == 0)

db = P.SessionLocal()
db.query(accounts.Assignment).filter_by(slug=AUTO).update({"closed": 1})
db.commit()
db.close()
d, sub, _ = auto_state()
before = (sub.snippet_slug, sub.submitted_at)
r = save("print('after closing')\n", turn_in=True)
_, sub, _ = auto_state()
check("closed: the work still saves, and nothing is turned in",
      r.status_code == 200 and not r.get_json().get("turned_in_at")
      and (sub.snippet_slug, sub.submitted_at) == before)

account_js = open(os.path.join(PYIDE, "static", "account.js")).read()
lesson_js = open(os.path.join(PYIDE, "static", "lesson.js")).read()
live_js = open(os.path.join(PYIDE, "static", "live.js")).read()
check("the editor asks every two minutes, on an assignment, when the work changed",
      re.search(r"if \(onAssignment\) \{\s*setInterval\(function \(\) \{\s*"
                r"if \(stale \|\| !changedSinceTurnIn\) return;\s*wantTurnIn = true;", account_js)
      and "var AUTO_TURN_IN = 120000;" in account_js)
check("  and as the page closes", re.search(
    r'addEventListener\("pagehide"[\s\S]{0,400}if \(turn\) payload\.turn_in = true;', account_js))
check("the live page does both too",
      re.search(r"setInterval\(function \(\) \{\s*if \(changedSinceTurnIn && canTurnIn", live_js)
      and re.search(r'addEventListener\("pagehide"[\s\S]{0,800}autosaveBody\(true\)', live_js))
check("an answer tells the page it was turned in, and every page listens",
      notes_js.count("announceTurnIn(out.d);") == 2
      and re.search(r"function announceTurnIn\(reply\) \{\s*if \(!reply \|\| !reply\.turned_in_at\) return;"
                    r"\s*try \{\s*document\.dispatchEvent\(new CustomEvent\(\"pyide:turnedin\"", notes_js)
      and all('addEventListener("pyide:turnedin"' in js for js in (account_js, lesson_js, live_js)))

# ------------------------------------------------------------- the help
print("\nThe help page")
for kind, title, _, block in P.QUESTION_EXAMPLES:
    got = quiz.parse(block)
    check("  its %s example is one, and answerable" % title,
          got["kind"] == kind and got["qid"], repr(got)[:120])
page = stranger.get("/help/questions").get_data(as_text=True)
check("it opens, signed out, with every example",
      all(t in page for _, t, _, _ in P.QUESTION_EXAMPLES) and "type: long" in page)
# The examples are drawn by notes.js, under the name it gives itself, which
# is different in each of the three editors. Called by another editor's name
# they draw nothing at all, with no error a page visitor would ever see.
_global = re.search(r"window\.(\w+) = \(function", notes_js).group(1)
check("  and draws its examples with this editor's notes.js",
      "window.%s.render(el, el.dataset.md)" % _global in page, _global)
# The tutorial editor (the library's, PresMaker) covers the formats now, so
# the code editor and the lesson page lost their links (the teacher's call);
# the library page links to them.
check("the library links to it",
      'href="/help/questions"' in teacher.get("/teacher/tutorials").get_data(as_text=True))
check("  and the code editor's notes no longer do",
      'href="/help/questions"' not in teacher.get("/teacher/%s/edit" % SLUG).get_data(as_text=True))
r = teacher.post("/api/lesson", json={"title": "Help"})
LESSON = r.get_json()["slug"]
check("  nor the lesson page",
      'href="/help/questions"' not in teacher.get("/teacher/%s/lesson" % LESSON).get_data(as_text=True))
db = P.SessionLocal()
starter = quiz.file_keys(db.query(accounts.Assignment).filter_by(slug=LESSON).first().file_map())
db.close()
check("a new lesson starts with a long response to copy",
      [q["kind"] for q in starter] == ["choice", "long"], [q["kind"] for q in starter])

# ------------------------------------------------------------ the wiring
print("\nThe wiring")

app_js = open(os.path.join(PYIDE, "static", "app.js")).read()
live_js = open(os.path.join(PYIDE, "static", "live.js")).read()
css = open(os.path.join(PYIDE, "static", "style.css")).read()
check("the editor says which assignment answers go to",
      "setQuizContext({ assignment: window.PYIDE.assignmentSlug," in app_js)
check("so does the live page",
      "setQuizContext({ assignment: L.assignment," in live_js)
check("one question that fails to build does not take the notes with it",
      re.search(r"try \{\s*code\.parentNode\.replaceWith\(buildQuiz\(parseQuiz\(",
                notes_js) is not None,
      "the whole pane said 'could not be displayed' instead")
check("rendered notes turn quiz blocks into questions",
      re.search(r"hardenLinks\(target\);\s*enhanceQuizzes\(target\);", notes_js)
      is not None)
check("the answer box can be typed in under the no-select rule",
      re.search(r"body:not\(\.is-authoring\) \.notes-body \.quiz-text,[^{]*\{\s*"
                r"user-select: text;\s*-webkit-user-select: text;", css) is not None,
      "Safari will not type into it otherwise")
check("  nor can the long response's box",
      re.search(r"body:not\(\.is-authoring\) \.notes-body \.quiz-long-box,[^{]*\{\s*"
                r"user-select: text;", css) is not None)
lesson_js = open(os.path.join(PYIDE, "static", "lesson.js")).read()
check("the slide keys leave a long response's box alone",
      "isContentEditable" in lesson_js and lesson_js.count("if (typing(e)) return;") == 2,
      "← and → turned the slide mid-sentence")
check("what a student writes is cleaned in the browser before it is sent",
      re.search(r"var value = area\.textContent\.trim\(\) \? cleanLong\(", notes_js)
      is not None)

failed = results.count(False)
print("\n%s (%d checks, %d failed)" % (
    "ALL PASSED" if not failed else "SOME FAILED", len(results), failed))
sys.exit(1 if failed else 0)
