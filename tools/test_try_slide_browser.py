#!/usr/bin/env python3
"""A Try It step typed on the slide (```tests try), in Chrome, real Python.

    python3 tools/test_try_slide_browser.py
    TRY_SHOT=/some/dir python3 tools/test_try_slide_browser.py   # and screenshots

The teacher (Nov 2026): "the editor popups are just not working but i like
the teaching that the try it slides do". A ```tests try block is a box to
type into under the step, with its own card checking THAT box (not
main.py), the hint card, the step's output under the box, the next box
starting from the code so far, paste refused, and nothing graded. The
server side (never graded, hints free) is in test_hints.py and
test_autograde.py.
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
os.environ["DATABASE_URL"] = "sqlite:///" + os.path.join(TMP, "tryslide.db")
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


# No slides, so every card is in the page at once: the plain card's own
# "Uses +" must not be marked by a Try It check.
NOTES = """# Try it

:::pop
`+` glues two strings together.

`print("hay" + "ride")`

It should print `hayride`.
:::

```tests try
prints hayride
hint: Type it exactly as it is in the box.
hint: Both words need their own quotes, with + between them.
code: print("hay" + "ride")
uses +
hint: Put a + between "hay" and "ride".
```

:::pop
`crop = "pump" + "kin"`, then `print(crop)`.
:::

```tests try
prints pumpkin
crop is made with +
```

```tests try
prints pumpkinseed
```

The exercise.

```tests
uses +
prints soup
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
a = accounts.Assignment(slug="tryslide", app="pyide", teacher_id=tid, title="Try slide",
                        code="", files=json.dumps({"notes.md": NOTES}))
db.add(a)
db.commit()
aid = a.id
# v14: each Try It step on a slide of its own.
V14 = """# Try It (1 of 3)

```tests try
prints hayride
```

---

# Try It (2 of 3)

```tests try
prints pumpkin
```

---

# Try It (3 of 3)

```tests try
prints pumpkinseed
```
"""
# Dec 2026, the teacher: the directions beside the box, and a guess about the
# step before's code, which the held box now shows (read only).
PAIR = """# Pair

Two steps.

---

# Step one

:::pop
✏ **Type this:** `print("a")`
:::

```tests try
prints a
```

---

# Step two

:::pop
✏ **Type this** under it: `print("b")`

```guess
What will the new line print?
- [ ] `a`
- [x] `b`
hint: Look at the quotes.
hint: It's the letter in them.
```

It should also print `b`.
:::

```tests try
prints b
```
"""
db.add(accounts.Assignment(slug="trypair", app="pyide", teacher_id=tid, title="Pair", code="",
                           files=json.dumps({"notes.md": PAIR})))
db.add(accounts.Assignment(slug="tryv14", app="pyide", teacher_id=tid, title="v14", code="",
                           files=json.dumps({"notes.md": V14})))
# v21: a guess before each step, locked and played a part at a time as the lessons are.
GUESS = """animate: type
locked: yes
# Guess (1 of 2)

:::pop
✏ **Type this:**

`print(3 == 3)`

```guess
What will it print?
- [ ] `False`
- [x] `True`
- [ ] `3`
hint: Are the two numbers the **same**?
hint: == answers True or False.
```

It should print `True`.
:::

^

```tests try
prints True
```

...

:::pop
Afterwards.
:::

---

# Guess (2 of 2)

:::pop
`print(3 == 4)`

```guess
What will it print?
- [ ] `False`
- [x] `True`
- [ ] `3`
hint: Are the two numbers the **same**?
hint: == answers True or False.
```

It should print it.
:::

...

```tests try
prints False
```

---

# No right choice

```guess
Which?
- [ ] a
- [ ] b
```

```tests try
prints 1
```
"""
db.add(accounts.Assignment(slug="tryguess", app="pyide", teacher_id=tid, title="guess", code="",
                           files=json.dumps({"notes.md": GUESS})))
# Its last two slides with no lock: there, nothing but the guess keeps the box back.
db.add(accounts.Assignment(slug="tryguess2", app="pyide", teacher_id=tid, title="guess 2", code="",
                           files=json.dumps({"notes.md": "animate: type\n" + GUESS.split("\n---\n")[1]
                                             + "\n---\n" + GUESS.split("\n---\n")[1].replace("3 == 4", "5 == 6")
                                             + "\n---\n" + GUESS.split("\n---\n")[2]})))
# Turtle (Dec 2026): what a box draws is shown under it, in a Try It, a code box and a puzzle.
TURTLE = """# Draw

```tests try
uses forward
draws a corner
draw: import turtle
draw: t = turtle.Turtle()
draw: t.forward(80)
draw: t.left(90)
draw: t.forward(50)
```

```python run
import turtle
turtle.circle(40)
```

```puzzle
match: turtle
target:
import turtle
t = turtle.Turtle()
for i in range(4):
    t.forward(100)
    t.left(90)
```
"""
db.add(accounts.Assignment(slug="tryturtle", app="pyide", teacher_id=tid, title="turtle", code="",
                           files=json.dumps({"notes.md": TURTLE})))
# The Netflix unit's shape: the box starts with the starter's loading lines
# (```try-start), and the project's data file is read by the check AND by
# the run whose output shows under the box (the snippet worker).
DATA = """# Data

```try-start
rows = open("data.csv").read().splitlines()

```

```tests try
prints 3
```
"""
db.add(accounts.Assignment(slug="trydata", app="pyide", teacher_id=tid, title="data", code="",
                           files=json.dumps({"notes.md": DATA, "data.csv": "a\nb\nc\n"})))
db.commit()
db.close()

server = make_server("127.0.0.1", 0, P.app, threaded=True)
threading.Thread(target=server.serve_forever, daemon=True).start()
sign = P.app.session_interface.get_signing_serializer(P.app)
setup = os.path.join(TMP, "setup.json")
with open(setup, "w") as f:
    json.dump({"base": "http://127.0.0.1:%d" % server.server_port, "page": "/a/tryslide", "v14": "/a/tryv14", "data": "/a/trydata", "guess": "/a/tryguess", "pair": "/a/trypair", "guess2": "/a/tryguess2", "turtle": "/a/tryturtle",
               "student": sign.dumps({"uid": sid})}, f)
run = subprocess.run(["node", os.path.join(HERE, "try_slide_browser.mjs"), setup, chrome],
                     cwd=ROOT, capture_output=True, text=True, timeout=600)
try:
    r = json.loads(run.stdout.strip().splitlines()[-1])
except (ValueError, IndexError):
    r = {"error": run.stdout[-300:] + run.stderr[-300:]}

pr = r.get("pair") or {}
print("A step's directions beside its box")
check("the step's :::pop and its box are side by side on a wide slide, the directions on the left",
      pr.get("paired") is True and pr.get("side") is True, pr)
check("  the directions stay in sight while the page scrolls (sticky)", pr.get("sticky") == "sticky", pr)
check("a box held for its guess shows the code so far, read only",
      pr.get("heldValue") == 'print("a")\n' and pr.get("heldShown") is True and pr.get("heldReadOnly") is True, pr)
check("  but not its check, ▶ Run or output, which would give the answer away",
      pr.get("heldCard") is False and pr.get("heldRun") is False, pr)
check("  the right guess opens it to type in, its check there",
      pr.get("openReadOnly") is False and pr.get("openCard") is True and pr.get("openRun") is True, pr)
print()
print("Try It on the slide")
check("the browser run finished", not r.get("error"), r.get("error", ""))
check("each ```tests try is a box to type in, with its own Check my work",
      r.get("boxes") == 3 and r.get("cards") == 3, (r.get("boxes"), r.get("cards")))
check("  and no pop-up in the editor", r.get("noBubble") is True)
check("  'It should print' in the step's box stands out (bigger)", r.get("expectBig") is True)
# The teacher (Nov 2026): "students can't see the result of the code which is silly".
check("  an output box under it from the start, saying ▶ Run fills it", "Press ▶ Run" in (r.get("empty") or ""), r.get("empty"))
check("  ▶ Run shows what the box prints, and checks nothing", "Output" in ((r.get("ran") or {}).get("shown") or "")
      and "hayride" in ((r.get("ran") or {}).get("shown") or "") and set((r.get("ran") or {}).get("marks") or ["x"]) == {"○"}, r.get("ran"))
tt = r.get("typeThis") or {}
check("the code to type in a step's box is in the editor's colors, its text unchanged",
      tt.get("text") == 'print("hay" + "ride")' and tt.get("builtin") == "print" and tt.get("colored") is True, tt)
check("  code in a sentence is colored too (`crop = …`, then `print(crop)`)", tt.get("inSentence") is True, tt)
check("  what it should print is left as it is (not code to type)", tt.get("expect") is False, tt)
check("  paste into the box is refused", r.get("pasteRefused") is True)
tr = r.get("typedReal") or {}
check("the box has the editor's code colors (a CodeMirror in the page editor's theme)",
      r.get("cm") is True and tr.get("theme") is True and "for" in (tr.get("keyword") or []) and "in" in (tr.get("keyword") or []), (r.get("cm"), tr))
check("  Enter after a colon indents the next line by itself (typed key by key)",
      tr.get("value") == "for n in range(3):\n    print(n)", tr.get("value"))
check("  an empty box says Type it here", r.get("placeholder") == '"Type it here"', r.get("placeholder"))
check("  a paste into it is refused there too", tr.get("pasted") is False, tr.get("pasted"))
own = r.get("own") or {}
check("  copy and paste within the box: what was copied from it goes back in", own.get("back") is True
      and (own.get("value") or "").count("print(n)") == 2 and (own.get("value") or "").count("for") == 2, own)
check("  a paste of anything but the last copy from the box is refused", own.get("other") is False, own)
check("  copied again from the box, it goes back in again", own.get("again") is True, own)
check("  copying the slide's code afterwards: the box's copy is forgotten", own.get("afterSlide") is False, own)
check("  copied in one box, pasted into another: refused", own.get("otherBox") is False, own)
check("  a value set on the box's textarea shows in the colored box", tr.get("cleared") == "", tr.get("cleared"))
check("wrong (glued without +): the step's own card fails on Uses +, passes the output",
      r.get("wrongMarks") == ["✓", "✗"], r.get("wrongMarks"))
wc = r.get("wrongCard") or {}
check("  the hint card comes up, saying just Hint", (wc.get("title") or "").startswith("✗ Not yet")
      and wc.get("button") == "💡 Hint", wc)
check("  and the box's program ran: its output under the box",
      "hayride" in (r.get("wrongOutput") or "") and "Output" in (r.get("wrongOutput") or ""), r.get("wrongOutput"))
h1 = r.get("hint1") or {}
check("  a hint opens, and nothing on the card can be selected or copied",
      h1.get("hints") == ['💡 Put a + between "hay" and "ride".'] and h1.get("select") == "none"
      and r.get("copyRefused") is True, (h1, r.get("copyRefused")))
check("  the exercise's own Uses + (another card) isn't marked by it", r.get("mainCardUntouched") is True)
check("right: every line passes and the card is passed (it holds a locked slide till then)",
      r.get("rightMarks") == ["✓", "✓"] and r.get("passed") is True, (r.get("rightMarks"), r.get("passed")))
rc = r.get("rightCard") or {}
check("  ✓ Great Job!", rc.get("pass") is True and rc.get("title") == "✓ Great Job!", rc)
check("  its output under the box", "hayride" in (r.get("rightOutput") or ""), r.get("rightOutput"))
check("the next box starts with the code so far, to type under",
      r.get("prefill") == 'print("hay" + "ride")\n', r.get("prefill"))
check("  and is checked on its own code: crop made with +",
      r.get("secondMarks") == ["✓", "✓"], r.get("secondMarks"))
check("  its output: the whole box's program", "hayride\npumpkin" in (r.get("secondOutput") or ""), r.get("secondOutput"))
check("  the exercise's card still untouched", r.get("mainStillUntouched") is True)
check("a reload keeps what was typed", "crop = " in (r.get("kept") or ""), r.get("kept"))
check("a box first on its slide starts from the box last typed in (a Try It split over slides)",
      (r.get("nextSlide") or "").endswith('print(crop)\n') and "hay" in (r.get("nextSlide") or ""), r.get("nextSlide"))

v = r.get("v14") or {}
check("v14, a step on its own slide: its box starts with the step before's code, from the slide before",
      v.get("second") == 'print("hay" + "ride")\n', v.get("second"))
check("  and in the notes' order: the step before's, not the box last typed in (they went back to step 1)",
      (v.get("third") or "").startswith('print("hay" + "ride")\ncrop = "pump"') and "BACK" not in (v.get("third") or ""), v.get("third"))

d = r.get("data") or {}
check("a box that reads the project's data file: its check passes, and its output (the worker's run) shows what it read",
      d.get("marks") == "✓" and "3" in (d.get("out") or "") and "Error" not in (d.get("out") or ""), d)

db = P.SessionLocal()
kept = db.query(accounts.TestResult).filter_by(assignment_id=aid).count()
db.close()
check("practice: nothing posted for the teacher or the grade", kept == 0, kept)

server.shutdown()
tu = r.get("turtle") or {}
check("import turtle in a Try It box: its drawing under the box, two lines and no error",
      tu.get("lines") == 2 and "Your drawing:" in tu.get("out", "") and "Error" not in tu.get("out", "Error"), tu)
check("  its check passes (uses forward)", tu.get("passed") is True, tu)
check("  draws a corner: its picture on the card, two lines on a grid, and it passes", tu.get("card") == 2 and tu.get("passed") is True, tu)
check("  the program behind the picture isn't in the page to read", tu.get("leak") is False, tu)
check("  a wrong drawing: what's off, on the card", "flipped over" in tu.get("why", ""), tu)
check("  printing as well: the drawing and the output", "Output:" in tu.get("both", "") and "done" in tu.get("both", "") and tu.get("bothLines") == 1, tu)
check("  a program with no turtle shows no drawing", tu.get("plain") == 0, tu)
check("a ```python run box draws too, again and not twice on a second Run", tu.get("runLines", 0) > 10 and tu.get("runPages") == 1, tu)
check("a turtle puzzle: its target drawn on a grid, its step size said", tu.get("target") == 4 and "Each square is 10 steps" in tu.get("note", ""), tu)
check("  a side turned wrong: which, and that line marked on the drawing", "The 2nd thing you drew, a line, leaves the target" in tu.get("wrong", "") and tu.get("bad") == 1, tu)
check("  right: solved", "Solved" in tu.get("right", ""), tu)
check("  a reload draws the target from this browser, before Python loads", tu.get("again") == 4, tu)
g = r.get("guess") or {}
st, wr, rt, kp, bad = [g.get(k) or {} for k in ("start", "wrong", "right", "kept", "bad")]
check("a ```guess before the step: its question and choices show, in the step's pop",
      st.get("q") == "What will it print?" and st.get("choices") == ["False", "True", "3"], st)
check("  what it should print, the box and its check (which names the answer) wait for it",
      st.get("expect") is False and st.get("step") is False and "should print" not in st.get("seen", "should print"), st)
check("  the way on is held, and says to make the guess", g.get("held") == "Make your guess above to go on", g.get("held"))
check("  a wrong pick: crossed out, a hint, still waiting", wr.get("struck") == ["False"]
      and wr.get("said") == "Not quite. Are the two numbers the same?" and wr.get("step") is False, wr)
check("  right: what it should print and the box appear", rt.get("said") == "✓ Right!"
      and rt.get("expect") is True and rt.get("step") is True, rt)
check("  it doesn't pass the step: its check still holds the way on", g.get("heldAfter") == "Pass the check above to go on", g.get("heldAfter"))
check("  a reload keeps the guess made, its right choice marked", kp.get("step") is True and kp.get("marked") == ["True"], kp)
t2, t3 = g.get("two") or {}, g.get("three") or {}
check("  no lock, the box in the slide's next part: it waits too", t2.get("guessed") is False and t2.get("step") is False, t2)
check("    and comes once the guess is right", t3.get("step") is True, t3)
check("  the same question on another step is asked again", (g.get("again") or {}).get("guessed") is False, g.get("again"))
check("  a guess with no right choice says so and holds nothing", "needs one choice marked right" in bad.get("seen", "")
      and bad.get("step") is True, bad)

shutil.rmtree(TMP, ignore_errors=True)
failed = results.count(False)
print("\n%s (%d checks, %d failed)" % ("ALL PASSED" if not failed else "SOME FAILED", len(results), failed))
sys.exit(1 if failed else 0)
