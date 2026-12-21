"""PresMaker's Insert ▾ → Try It step, in the library's editor, in Chrome.

Run: python3 tools/test_presmaker_insert.py      (needs node and Chrome)

v10 lessons write each single-step typing direction as `:::pop editor`
(shown in a pop-up in the student's editor, editor_tip.js). The library's
editor (PresMaker, made by tools/sync_presmaker.py from ~/presMaker/web)
has an Insert item for it (Nov 2026, the teacher's request): with nothing
selected it inserts a whole step — and with a real check in its tests
block, because an empty block has nothing to pass and would hold a locked
slide for good; with a selection it wraps it, as Pop box does.

v13 (Nov 2026, the teacher: "the editor popups are just not working"): for a
Python tutorial the item is a Try It step — a plain pop box and a ```tests
try block (two hints and the code), typed on the slide — and the preview
checks a Try It box with a Python of its own (try_preview.js). A web or
Flask tutorial gets the step in its own form (Nov 2026, the teacher: "I'd
rather have everything in the slides"); a web tutorial's preview checks its
box as a page; a Flask one's has no runtime on that page to check with.
"""
import json
import logging
import os
import shutil
import subprocess
import sys
import tempfile
import threading

HERE = os.path.dirname(os.path.abspath(__file__))
PYIDE = os.path.dirname(HERE)
TMP = tempfile.mkdtemp()

os.environ["DATABASE_URL"] = "sqlite:///" + os.path.join(TMP, "pm.db")
os.environ["TEACHER_EMAILS"] = "teacher@example.org"
os.environ["SECRET_KEY"] = "k" * 32
os.environ.pop("ALLOWED_EMAIL_DOMAINS", None)

sys.path.insert(0, PYIDE)
import app as P                                              # noqa: E402
import accounts                                              # noqa: E402

results = []


def check(label, condition, detail=""):
    results.append(bool(condition))
    print("  %-4s %-66s %s" % ("ok" if condition else "FAIL", label, detail))


def find_chrome():
    for path in ("/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
                 "/Applications/Chromium.app/Contents/MacOS/Chromium"):
        if os.path.exists(path):
            return path
    for name in ("google-chrome", "google-chrome-stable", "chromium", "chromium-browser"):
        if shutil.which(name):
            return shutil.which(name)
    return None


print("PresMaker's Insert → Try It step, in a real browser")
chrome = find_chrome()
if chrome is None or shutil.which("node") is None:
    print("  skip  no Chrome (or no node) here")
else:
    from werkzeug.serving import make_server
    logging.getLogger("werkzeug").setLevel(logging.ERROR)
    db = P.SessionLocal()
    t = accounts.User(google_sub="t", email="teacher@example.org", name="Teach")
    db.add(t)
    db.commit()
    tid = t.id
    db.close()
    c = P.app.test_client()
    with c.session_transaction() as s:
        s["uid"] = tid
    made = c.post("/api/library", json={"kind": "tutorial", "title": "Notes", "body": "# Notes\n", "ide": "pyide"})
    slug = made.get_json()["slug"]
    flask_slug = c.post("/api/library", json={"kind": "tutorial", "title": "Flask notes", "body": "# Flask\n", "ide": "flaskide"}).get_json()["slug"]
    web_slug = c.post("/api/library", json={"kind": "tutorial", "title": "Web notes", "body": "# Web\n", "ide": "webide"}).get_json()["slug"]
    server = make_server("127.0.0.1", 0, P.app, threaded=True)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    base = "http://127.0.0.1:%d" % server.server_port
    setup = os.path.join(TMP, "setup.json")
    with open(setup, "w") as f:
        json.dump({"base": base, "page": "/teacher/tutorials/%s/edit" % slug, "web": "/teacher/tutorials/%s/edit" % web_slug, "flask": "/teacher/tutorials/%s/edit" % flask_slug,
                   "cookie": P.app.session_interface.get_signing_serializer(P.app).dumps({"uid": tid})}, f)
    out = subprocess.run(["node", os.path.join(HERE, "presmaker_insert_browser.mjs"), setup, chrome],
                         cwd=PYIDE, capture_output=True, text=True, timeout=400)
    try:
        r = json.loads(out.stdout.strip().splitlines()[-1])
    except (ValueError, IndexError):
        r = {"error": out.stdout[-300:] + out.stderr[-300:]}
    check("the browser run finished", not r.get("error"), r.get("error", ""))
    check("Insert ▾ has Try It step", r.get("menuItem") == "Try It step", r.get("menuItem"))
    ins = r.get("inserted") or ""
    check("a Python tutorial, nothing selected: a whole step in a plain pop box — Type this, the code, a guess, what it prints",
          ':::pop\nA sentence on what it means.\n\n✏ **Type this:**\n\n`print("hello")`\n\n```guess\nWhat will it print?\n- [ ] `print`\n- [x] `hello`\n- [ ] `"hello"`\nhint: The quotes mark the text. They are not printed.\n```\n\nIt should print `hello`.\n:::' in ins
          and ":::pop editor" not in ins, repr(ins))
    check("  then a ```tests try block with a real check, two hints and the code",
          ins.rstrip().endswith('```tests try\nprints hello\nhint: What to look at in the box above.\n'
                                'hint: Closer, but not the whole line.\ncode: print("hello")\n```'), repr(ins[-140:]))
    check("  after what was there, the explanation selected to type over",
          ins.startswith("# Notes\n\nSome words.\n\n:::pop\n") and r.get("selected") == "A sentence on what it means.",
          (repr(ins[:40]), r.get("selected")))
    check("  with a selection: the selection in a pop box, a ```tests try block after it",
          (r.get("wrapped") or "").startswith("# Notes\n\n:::pop\nType x = 1 now.\n:::\n\n```tests try\nprints hello"),
          repr(r.get("wrapped")))
    check("the preview checks a Try It box, with a Python of its own", r.get("previewButton") is True
          and r.get("previewMarks") == "✓✓", (r.get("previewButton"), r.get("previewMarks")))
    check("  and shows what it printed under the box", "hello" in (r.get("previewOut") or ""), r.get("previewOut"))
    check("a ```puzzle is drawn in the preview as its board, and runs: solved there",
          r.get("puzzleDrawn") is True and "Solved" in (r.get("puzzleSolved") or ""), (r.get("puzzleDrawn"), r.get("puzzleSolved")))
    check("Insert's puzzles in a Python tutorial: robot, robot by input(), chart, objects, data, output, cases, order, grid, the robot's moves, train, lights, conveyor, launch, trace — never SQL, PHP or a page",
          r.get("puzzleMenu") == ["puzzle-robot", "puzzle-ask", "puzzle-chart", "puzzle-objects", "puzzle-data", "puzzle-output", "puzzle-cases", "puzzle-order", "puzzle-grid", "puzzle-moves", "puzzle-keys", "puzzle-define", "puzzle-train", "puzzle-lights", "puzzle-conveyor", "puzzle-launch", "puzzle-scale", "puzzle-letters", "puzzle-street", "puzzle-stream", "puzzle-tank", "puzzle-kitchen", "puzzle-file", "puzzle-turtle", "puzzle-boss", "puzzle-trace", "puzzle-blanks", "puzzle-steps", "puzzle-label", "puzzle-sort", "puzzle-spot", "puzzle-bits", "puzzle-cards", "puzzle-home"], r.get("puzzleMenu"))
    m = r.get("menuFits") or {}
    check("Insert's long list stops at the window's bottom and scrolls to its last item",
          0 < m.get("bottom", 9999) <= m.get("win", 0) and m.get("scrolls") and m.get("lastSeen") and m.get("itemH", 0) >= 20, m)
    se = r.get("snippetErrors") or {}
    check("  every puzzle Insert can write (every IDE's, drag-the-pieces included) is read by puzzle.js",
          se.get("n", 0) > 30 and se.get("bad") == {}, se)
    pi = r.get("puzzleInserted") or {}
    check("  one inserted is a whole v16 puzzle slide, and the preview draws it",
          "## 🤖 Puzzle" in (pi.get("text") or "") and "```puzzle" in (pi.get("text") or "") and pi.get("drawn") is True, pi)
    check("  in a web tutorial: the JavaScript robot, a page to match, and the click kinds (nothing runs, so any IDE)",
          r.get("webPuzzleMenu") == ["puzzle-blanks-web", "puzzle-steps", "puzzle-label", "puzzle-sort", "puzzle-spot", "puzzle-bits", "puzzle-cards", "puzzle-home", "puzzle-js", "puzzle-page"], r.get("webPuzzleMenu"))
    w = r.get("web") or {}
    wi = w.get("inserted") or ""
    check("a web tutorial: a Try It step as a web page (an html block, has h1, its hints and code)",
          "```html\n<h1>Hello</h1>\n```" in wi and ":::pop editor" not in wi
          and wi.rstrip().endswith("```tests try\nhas h1\nh1 contains Hello\nhint: A heading tag goes around the word.\n"
                                   "hint: <h1>, the word, then </h1>.\ncode: <h1>Hello</h1>\n```"), repr(wi[-200:]))
    check("  its preview checks a box as a page, and shows it under the box",
          r.get("webMarks") == "✓" and "Hi web" in (r.get("webShown") or ""), (r.get("webMarks"), (r.get("webShown") or "")[:80]))
    f = r.get("flask") or {}
    fi = f.get("inserted") or ""
    check("a Flask tutorial: a Try It step as a route, GET / contains Hello",
          '@app.route("/")' in fi and "```tests try\nGET / contains Hello\n" in fi and ":::pop editor" not in fi, repr(fi[-220:]))
    check("  and its preview loads nothing to run one (Flask's runtime isn't on that page)", r.get("flaskPreview") is False, r.get("flaskPreview"))
    server.shutdown()

print()
failed = results.count(False)
if failed:
    print("FAILED: %d of %d checks" % (failed, len(results)))
    sys.exit(1)
print("ALL PASSED (%d checks, 0 failed)" % len(results))
