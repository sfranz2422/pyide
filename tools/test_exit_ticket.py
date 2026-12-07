#!/usr/bin/env python3
"""The exit ticket: the questions on a slide headed "Exit ticket", picked
out for the teacher (quiz.exit_ticket, "The exit ticket" in app.py,
templates/exit_ticket.html).

    python3 tools/test_exit_ticket.py

WHAT IS BEING GUARDED

  Which questions are the ticket: every ```quiz under the nearest heading
      that says Exit ticket, any capitals, "(1 of 2)" too — never one under
      an earlier or a later heading (the challenge's), and never because of
      a `# Exit ticket` comment inside a ```python block, which is not a
      heading.

  The table: a row per roster student (never signed in too) and anyone
      else who answered; ✓, ✗ or part right per question, marked against
      the key as it is now; each question's right / answered and the wrong
      answers given most, most first.

  Who sees it: the assignment's teacher. Another teacher gets 404, a
      student is turned away, and the assignment page shows 🎟 Exit ticket
      only when the notes have one.
"""
import json
import os
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
TMP = tempfile.mkdtemp()
os.environ["DATABASE_URL"] = "sqlite:///" + os.path.join(TMP, "ex.db")
os.environ["TEACHER_EMAILS"] = "teacher@example.org,other@example.org"
os.environ["SECRET_KEY"] = "k" * 32
os.environ.pop("ALLOWED_EMAIL_DOMAINS", None)
sys.path.insert(0, ROOT)
import app as P                                              # noqa: E402
import accounts                                              # noqa: E402
import quiz                                                  # noqa: E402

results = []


def check(label, ok, detail=""):
    results.append(bool(ok))
    print("  %-4s %-80s %s" % ("ok" if ok else "FAIL", label, "" if ok else str(detail)[:400]))


NOTES = """locked: yes
# Joining strings

```python
# Exit ticket
word = "a" + "b"
```

```quiz
A practice question, not the ticket.
- [x] yes
- [ ] no
```

---

## Exercise

Write it.

---

## Exit Ticket (1 of 2)

```quiz
What does + do to two strings?
- [ ] adds a space between them
- [x] joins them
- [ ] adds their lengths
```

```quiz
What does print("sun" + "set") show?
answer: sunset
```

---

## exit ticket (2 of 2)

```quiz
Fill in: `full = first ___ last`
type: blank
`full = first [[+]] last`
```

---

## ★ Challenge

```quiz
Not on the ticket either.
answer: x
```
"""

db = P.SessionLocal()
add = lambda o: (db.add(o), db.commit(), o)[2].id        # noqa: E731
TEACHER = add(accounts.User(google_sub="t", email="teacher@example.org", name="Teach"))
OTHER = add(accounts.User(google_sub="o", email="other@example.org", name="Other Teacher"))
AMY = add(accounts.User(google_sub="a", email="amy@school.org", name="Amy Signed"))
CAL = add(accounts.User(google_sub="c", email="cal@school.org", name="Cal Signed"))
DEE = add(accounts.User(google_sub="d", email="dee@school.org", name="Dee Signed"))
ZED = add(accounts.User(google_sub="z", email="zed@school.org", name="Zed Visitor"))
CLASS = add(accounts.Course(app=P.APP_NAME, teacher_id=TEACHER, name="P4"))
for email, name in (("amy@school.org", "Amy Roster"), ("cal@school.org", "Cal Roster"),
                    ("dee@school.org", "Dee Roster"), ("bo@school.org", "Bo Never")):
    add(accounts.Enrollment(class_id=CLASS, email=email, name=name))
A = add(accounts.Assignment(slug="exitt", app="pyide", teacher_id=TEACHER, title="Joining", code="",
                            files=json.dumps({"notes.md": NOTES})))
add(accounts.ClassItem(class_id=CLASS, assignment_id=A))
add(accounts.Assignment(slug="noexit", app="pyide", teacher_id=TEACHER, title="No ticket", code="",
                        files=json.dumps({"notes.md": "# Words\n\n```quiz\nQ?\nanswer: a\n```\n"})))
P._store_quiz_keys(db, A, [NOTES])
db.commit()
db.close()

print("Which questions are the exit ticket")
qs = quiz.exit_ticket(NOTES)
check("the three under Exit ticket headings, in order (any capitals, (1 of 2) too)",
      [q["prompt"].split("\n")[0][:20] for q in qs]
      == ["What does + do to tw", 'What does print("sun', "Fill in: `full = fir"], [q["prompt"] for q in qs])
check("  not the one after a `# Exit ticket` comment in a ```python block, nor the challenge's",
      not any("practice" in q["prompt"] or "Not on the ticket" in q["prompt"] for q in qs), [q["prompt"] for q in qs])
check("  notes with no Exit ticket slide have none", quiz.exit_ticket("# Day\n\n```quiz\nQ?\nanswer: a\n```\n") == [])
Q1, Q2, Q3 = [q["qid"] for q in qs]


def client(uid=None):
    c = P.app.test_client()
    if uid is not None:
        with c.session_transaction() as s:
            s["uid"] = uid
    return c


def answer(uid, qid, response):
    r = client(uid).post("/api/quiz/answer", json={"assignment": "exitt", "question": qid, "response": response})
    return r.status_code


codes = [answer(AMY, Q1, "joins them"), answer(AMY, Q2, "sunset"), answer(AMY, Q3, json.dumps(["+"])),
         answer(CAL, Q1, "adds a space between them"), answer(CAL, Q2, "sun set"),
         answer(DEE, Q1, "adds a space between them"), answer(DEE, Q2, "Sunset"),
         answer(ZED, Q1, "adds their lengths")]
check("students' answers are taken as any question's are", all(c == 200 for c in codes), codes)

print("The teacher's table")
d = client(TEACHER).get("/api/teacher/exitt/exit").get_json() or {}
q = {x["label"]: x for x in d.get("questions", [])}
check("each question: right / answered", (q["Q1"]["right"], q["Q1"]["answered"], q["Q2"]["right"], q["Q2"]["answered"],
                                         q["Q3"]["right"], q["Q3"]["answered"]) == (1, 4, 2, 3, 1, 1), q)
check("  the wrong answers given most, most first",
      q["Q1"]["wrong"] == [{"said": "adds a space between them", "n": 2}, {"said": "adds their lengths", "n": 1}]
      and q["Q2"]["wrong"] == [{"said": "sun set", "n": 1}], (q["Q1"]["wrong"], q["Q2"]["wrong"]))
check("  a blank's prompt reads as the student saw it: no key, no fence marks",
      q["Q3"]["prompt"] == "Fill in: `full = first ___ last` `full = first ___ last`", q["Q3"]["prompt"])
rows = {s["name"]: s for s in d.get("students", [])}
check("a row per roster student, the one never signed in too, and the visitor who answered",
      sorted(rows) == ["Amy Roster", "Bo Never", "Cal Roster", "Dee Roster", "Zed Visitor"]
      and rows["Bo Never"]["signedIn"] is False and rows["Bo Never"]["cells"] == {}, sorted(rows))
amy, cal = rows["Amy Roster"]["cells"], rows["Cal Roster"]["cells"]
check("  ✓ / ✗ per question with what they said; a blank's answer read as its parts",
      amy[Q1]["mark"] == "right" and amy[Q3] == {"mark": "right", "said": "+", "part": 1.0}
      and cal[Q1] == {"mark": "wrong", "said": "adds a space between them", "part": 0.0} and Q3 not in cal, (amy, cal))

print("Who sees it")
page = client(TEACHER).get("/teacher/exitt/exit")
check("the teacher's page draws", page.status_code == 200 and b"Exit ticket" in page.data, page.status_code)
check("  another teacher: 404", client(OTHER).get("/teacher/exitt/exit").status_code == 404
      and client(OTHER).get("/api/teacher/exitt/exit").status_code in (403, 404))
st = client(AMY).get("/teacher/exitt/exit").status_code
sj = client(AMY).get("/api/teacher/exitt/exit").status_code
check("  a student: turned away", st in (302, 403, 404) and sj in (401, 403, 404), (st, sj))
ap = client(TEACHER).get("/teacher/exitt").data.decode()
ap2 = client(TEACHER).get("/teacher/noexit").data.decode()
check("the assignment page has 🎟 Exit ticket only when the notes have one",
      'id="exit-ticket"' in ap and 'id="exit-ticket"' not in ap2, ('id="exit-ticket"' in ap, 'id="exit-ticket"' in ap2))

print()
print("ALL PASSED (%d checks)" % len(results) if all(results) else
      "SOME FAILED (%d checks, %d failed)" % (len(results), results.count(False)))
sys.exit(0 if all(results) else 1)
