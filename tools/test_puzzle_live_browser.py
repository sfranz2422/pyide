#!/usr/bin/env python3
"""Puzzles on the class's LIVE pages, as a student, in Chrome.

    python3 tools/test_puzzle_live_browser.py

The teacher (Nov 2026): "are the games going to work in live mode?" A
```puzzle runs in the student's own browser (puzzle.js, the snippet worker,
PHP's worker), so nothing comes down the poll: the live pages need only load
puzzle.js beside snippets.js. Each kind is solved, and failed, on the page a
class gets for its lesson's IDE: live.html (Python: a robot, a chart, SQL, a
page, an input() puzzle), live_web.html (JavaScript) and live_flask.html (PHP).
"""
import json, os, sys, tempfile, threading, subprocess
HERE = os.path.dirname(os.path.abspath(__file__)); ROOT = os.path.dirname(HERE); TMP = tempfile.mkdtemp()
os.environ.update(DATABASE_URL="sqlite:///" + TMP + "/l.db", TEACHER_EMAILS="t@example.org", SECRET_KEY="k" * 32)
sys.path.insert(0, ROOT); os.chdir(ROOT)
import app as P, accounts
from werkzeug.serving import make_server
F = "```"
LESSONS = {
 "pyide": ("pyl1", "# Live\n\n%spuzzle\nmax lines: 2\nR . . G\n%s\n\n%spuzzle\nchart: bar\ntarget: Mon 3, Tue 5\n%s\n\n%spuzzle\nmatch: sql\nsetup:\nCREATE TABLE s (n TEXT);\nINSERT INTO s VALUES ('a'), ('b');\ntarget:\nn\nb\n%s\n\n%spuzzle\nmatch: page\ntarget:\n<h1>Hi</h1>\n%s\n\n%spuzzle\nask: Which way?\nR G\n%s\n" % ((F,) * 10),
   [{"n": 0, "code": "for i in range(3):\n    robot.right()\n", "want": True},
    {"n": 0, "code": "robot.right()\nrobot.right()\nrobot.right()\n", "want": False},
    {"n": 1, "code": "import matplotlib.pyplot as plt\nplt.bar(['Mon', 'Tue'], [3, 5])\nplt.show()\n", "want": True},
    {"n": 2, "code": "SELECT n FROM s WHERE n = 'b';", "want": True},
    {"n": 3, "code": "<h1>Hi</h1>", "want": True},
    {"n": 3, "code": "<h2>Hi</h2>", "want": False}]),
 "webide": ("webl1", "# Live\n\n%spuzzle\nlang: js\nR . G\n%s\n" % (F, F),
   [{"n": 0, "code": "<script>robot.right(2);</script>", "want": True},
    {"n": 0, "code": "robot.right(2);", "want": False}]),
 "flaskide": ("phpl1", "# Live\n\n%spuzzle\nmatch: php\ntarget:\n<p>3 items</p>\n%s\n" % (F, F),
   [{"n": 0, "code": "<p><?php echo 1 + 2; ?> items</p>", "want": True},
    {"n": 0, "code": "<p><?php echo 1 + 1; ?> items</p>", "want": False}]),
}
db = P.SessionLocal(); t = accounts.User(google_sub="t", email="t@example.org", name="T"); s = accounts.User(google_sub="s", email="s@example.org", name="Kid S")
db.add_all([t, s]); db.commit(); sid = s.id
for ide, (code, notes, _) in LESSONS.items():
    db.add(accounts.LiveSession(code=code, app=ide, host_id=t.id, host_name="T", title="Live " + ide, version=1, notes=notes,
                                body="" if ide != "pyide" else "print(1)\n", filename={"pyide": "main.py", "webide": "index.html", "flaskide": "index.php"}[ide]))
db.commit(); db.close()
srv = make_server("127.0.0.1", 0, P.app, threaded=True); threading.Thread(target=srv.serve_forever, daemon=True).start()
student = P.app.session_interface.get_signing_serializer(P.app).dumps({"uid": sid})
bad = 0
for ide, (code, notes, cases) in LESSONS.items():
    cfg = {"base": "http://127.0.0.1:%d" % srv.server_port, "page": "/live/" + code, "student": student, "cases": cases,
           "shots": sys.argv[1] if len(sys.argv) > 1 else "", "count": notes.count("```puzzle")}
    open(TMP + "/c.json", "w").write(json.dumps(cfg))
    r = subprocess.run(["node", os.path.join(HERE, "puzzle_live_browser.mjs"), TMP + "/c.json", "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"], capture_output=True, text=True, timeout=600)
    try: res = json.loads(r.stdout.strip().splitlines()[-1])
    except Exception: print(ide, "NO RESULT", r.stdout[-800:], r.stderr[-800:]); bad += 1; continue
    print("%s live page: puzzles drawn %s of %d %s" % (ide, res.get("drawn"), cfg["count"], res.get("error") or ""))
    if res.get("drawn") != cfg["count"]: print("   ", res.get("where"), "|", res.get("hasPuzzleJs"), "| blocks", res.get("codeBlocks"), "|", (res.get("notesText") or "")[:400]); bad += 1; continue
    for c, got in zip(cases, res.get("cases", [])):
        ok = got.get("solved") == c["want"]; bad += not ok
        print("  %-4s puzzle %d want %-5s got %-5s %s" % ("ok" if ok else "BAD", c["n"] + 1, c["want"], got.get("solved"), got.get("say", "")[:110].replace("\n", " ")))
print("\n%s" % ("ALL PASSED" if not bad else "SOME FAILED (%d)" % bad))
sys.exit(1 if bad else 0)
