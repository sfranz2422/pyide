# PyIDE

A browser-based Python IDE for intro programming classes. **It is called
"Online IDE" on every page** (Nov 2026, the teacher's choice: it runs web
pages, Flask, SQL and PHP as well as Python), with a `</>` mark,
`static/logo.svg`, where the 🐍 was. "PyIDE" stays the repo's, the code's
(`window.PyIDENotes`, `ns: "PyIDE"`) and the address's name; `test_wiring.py`
fails on a page titled or branded PyIDE, or showing the snake. Student code runs
entirely in the browser via Pyodide, so the server never executes anything a
student wrote — it stores and serves code, and nothing more.

Three kinds of program run here: ordinary console Python, kaypy games
(`from kaypy import *`), and block-world programs (`from mcpi.minecraft
import Minecraft`, the Raspberry Pi's Minecraft API). Which one is decided by
the code itself, not by a setting — `game.js`'s `looksLikeGame()`, then
`world_model.js`'s `looksLikeWorld()`, is the whole rule — except that the
block world also needs the project to have a `world.mcpi` (below).

## Running it

```
pip install -r requirements.txt
python3 app.py                 # http://localhost:5000
```

Google sign-in is off unless `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`
are set, and the app is fully usable without it — anonymous students open a
link, write code, press Run and share a snapshot. **Signing in only ever adds
abilities.** Never make it required for anything a student already had.

`TEACHER_EMAILS` (comma separated) decides who gets the dashboard. It is an
environment variable and not a column on purpose: nobody can promote
themselves by finding a hole in the app.

## Tests

Every suite is a plain script under `tools/`. There is no pytest.

```
for t in tools/test_*.py; do
  printf "%-26s " "$(basename "$t")"
  python3 "$t" >/tmp/out.$$ 2>&1 && tail -1 /tmp/out.$$ \
    || { echo "FAILED"; tail -20 /tmp/out.$$; }
done
```

Each suite prints `ok`/`FAIL` per check and exits non-zero on failure. The
loop above keeps the last line of a passing run and shows the tail of a
failing one, so a red suite cannot scroll past unnoticed — a bare
`for ... do python3 "$t"; done` will let it.

**`node` is required**, by forty-four of these: `test_deck_show.py`, `test_ide_web.py`, `test_quiz_browser.py` (Chrome too), `test_turtle.py`, `test_pi_circuit.py`, `test_pi_python.py`, `test_pi_editor.py`, `test_attendance.py`, `test_calendar.py`, `test_lab_machine.py`, `test_lab_cmd.py`, `test_lab_checks.py`, `test_lab.py`, `test_charts.py`, `test_dungeon.py`,
`test_world_model.py`, `test_world_python.py`,
`test_export_runs.py`, `test_game_runtime.py`, `test_packages.py`, `test_pictures.py`,
`test_quiz.py`, `test_requests.py`, `test_rescue.py`,
`test_same_as_kaypy.py`, `test_sighint.py`, `test_syntax.py`,
`test_tabstops.py`, `test_themes.py`, `test_xp.py`, `test_keep_place.py`, `test_predict.py`, `test_autograde.py`, `test_picker.py` (Chrome too), `test_editor_tips_browser.py` (Chrome too), `test_presmaker_insert.py` (Chrome too) `test_live_class_browser.py` (Chrome too), `test_quiz_mode.py`, `test_levels.py` and `test_levels_browser.py` (Chrome too), and `test_gradebook_browser.py` (Chrome too), `test_deck_laser.py` (Chrome too), `test_discussion.py` and `test_discussion_browser.py` (Chrome too), `test_hints.py` and `test_hints_browser.py` (Chrome too), `test_preview_browser.py` (Chrome too), `test_try_slide_browser.py` (Chrome too), `test_notes_wide_browser.py` (Chrome too), `test_try_slide_ides_browser.py` (Chrome too), `test_teacher_nav.py` (Chrome too), `test_puzzle.py` (Chrome too), `test_puzzle_more.py`, `test_puzzle_live_browser.py` (Chrome too), `test_puzzle_demos_browser.py` (Chrome too), `test_lecture_browser.py` (Chrome too), `test_scene_browser.py` (Chrome too), `test_scene_zoom_browser.py` (Chrome too), `test_puzzle_progress.py` (Chrome too), `test_answer_key.py` (Chrome too), `test_library_download.py` (Chrome too), `test_unit_fold_browser.py` (Chrome too); `test_gradebook.py` needs no node. They run
this repo's own JavaScript — the sprite panel's inserts, the rescue's
branches, the export — rather than describing it, which is the only way
those get checked at all. `brew install node` if it is missing.

A `.mjs` test is never picked up by the loop above on its own: it needs a
`test_*.py` to run it. `tools/test_run_stop_cycle.mjs` (Run/Stop and the
keyboard) went unrun until `test_game_runtime.py` took it on.

`test_same_as_kaypy.py` compares the vendored engine against `~/kaypy`, and
**skips only when that folder is absent**. If you have the kaypy repo checked
out — and on this machine you do — it runs, and then it needs node like the
rest.

**The house rule for tests: every check must have been watched to fail.**
Break the thing it guards, confirm it fails, put it back. A check written and
never falsified is how a whole feature quietly stops being tested — it has
happened repeatedly here, most often because the same line appears in several
branches and the sabotage hit the wrong copy.

## Things that are invisible from the code

**WebIDE and FlaskIDE are suspended on Render** (since 7 Nov 2026; to be
deleted if the week goes well). Their projects and classes open here. So
wherever this file says a file is "the same in all three" or is to be copied
to WebIDE and FlaskIDE, **that copy is no longer needed**: change it here, and
copy only what GameIDE shares too (`accounts.py`, `xp.py`, `library.py` into
its `backend/`). The `~/webide` and `~/flaskide` repos are kept as they are in
case a service has to come back; if one does, its shared files must be
brought up to date first.

**`accounts.py` is one file living in several repos** — PyIDE and GameIDE
(and WebIDE and FlaskIDE while they ran) — byte-identical in each. Change it
here and copy it, or the shared tables drift. The five tables (`users`,
`assignments`, `drafts`, `submissions`, `live_sessions`) are shared across
the apps, which is why rows carry an `app` column.

**`gunicorn --workers 2`.** Two processes, no shared memory, nothing routing
a person to a given one. Any per-session state in a module-level dict is
visible to one worker and invisible to the other, and which one a request
reaches changes every time. This is why live sessions are a table and not a
dict, and why there are no WebSockets: a socket lives in one worker, so
broadcasting across both would need a broker, which is another paid service.

**`render.yaml` says `plan: free` but the dashboard is on paid plans.** The
dashboard wins. Do not "fix" the file into force without asking.

**New columns need a `LATER_COLUMNS` entry in `accounts.py`.**
`create_all()` makes missing tables but never missing columns, so a database
from an earlier deploy needs the explicit `ALTER TABLE`. Every default has to
leave existing rows *correct*, not merely valid.

**WebIDE and FlaskIDE moved in** (Nov 2026; both services suspended
after). A project's IDE is the `app` column the shared rows already carry —
`_ide_of`, `IDES` in `app.py` — and `snippets.ide` for share snapshots;
called `ide` because `Assignment.kind` already means code/lesson/lab. Each
IDE keeps its own limits (`validate_files(files, ide)`): a web project's
files go into every live poll, so they stay at WebIDE's 200 KB. A web
project's `code` is always "", everything in `files`. **`EDITOR_IDES` is the
switch**: a row whose IDE isn't in it is not found by any editor route, which
is right until the page has that IDE's runner. A request that leaves `ide`
out means Python. The tests grammar is picked by IDE too (`_grader`;
`autograde_web.py` is WebIDE's, unchanged). `test_ide_web.py`.
On the page, `app.js` is the shell (tabs, notes, theme, saving, sharing,
live) and **what Run means is the runner's**: `static/runners/python.js`
(`window.IDERunners.pyide`) holds the console, game, world, Pi, runtime,
Stop, sprites, completion, the syntax card and Download — moved there
verbatim, reaching the shell through `ctx`. Its definition answers at once
(entry file, a tab's mode, hidden files, which names are refused); `attach`
gives the rest. **A test that reads the editor's code as text must read the
runner too**: a check that skips a file without the thing it looks for
(test_wiring's "every page that runs a game") would otherwise drop the
editor without a sound.
**A web project opens here now** (`EDITOR_IDES` has `webide`): its page is
`index.html` with `{% if web %}` — WebIDE's preview and console in the right
pane, its scripts (`static/web/`: runner, autograde, complete, demo, copied
unchanged, globals kept) and none of Python's — and `runners/web.js` is
WebIDE's app.js run code. `/new?ide=webide` starts from `WEB_STARTER`;
`/play?ide=webide` and a web `/d/` are `demo_web.html`. Web styles are all
under `.ide-webide` (`#preview` is also the avatar page's). Not yet for a web
project: Go live (the live page has no web runner), and the teacher's pages
(dashboard, Check all, class pages still filter `app=APP_NAME`).
`test_web_browser.py` drives it in Chrome; `test_autograde_web.py` is
WebIDE's test of its tests. A script the browser can't read (a SyntaxError) fails every `uses`/`defines`/`avoids` check, saying it can't run (web/autograde.js `syntaxError`, compiled with `new Function`, never run): those checks read the code's text, so Day 3A's `document.querySelector(".game` passed `uses firstGame` (Nov 2026).
**So does a FlaskIDE project** (`flaskide`): a Flask app, a SQL project or
a PHP site, the kind read off the files (`flask_kind`, and the same rule in
`runners/flask.js`), never stored. Its files may sit in `templates/`,
`static/` or `includes/` (`FOLDER_FILE_NAME`), up to 40; the entry is
whichever of app.py / query.sql / index.php decides the kind (`entry_of`,
also a template global). `/new?ide=flaskide&kind=sql|php` start from
`examples/flaskide/`. FlaskIDE's runtime is `static/flask/` (flask.js,
php.js and its worker, preview.js, syntax.js, complete.js, autograde.js —
whose global is `PyIDETests`, never on a page with Python's — play.js,
pack.js), unchanged but for play.js now playing a hide-code link
(`play_flask.html`). **pack.js** encodes every save from a Flask page past
Render's firewall, and `PackedRequest` unwraps it on every route; other
pages still send plain. The shell takes from a runner, when it has them:
`entry(files)`, `tabOrder`, `nameOk`, `newFile(names)`,
`starterFor(name, names)`, `onFiles`. Not yet: Go live, the teacher's pages,
and the library's links (step 5). Tests: `test_flask_browser.py` (Chrome),
`test_autograde_flask.py`, and FlaskIDE's own as `test_flask_*.py`;
`test_flask_php.py` needs `npm install` in `tools/php_node/` once (~460 MB,
ignored — the repo's own node_modules is committed).
**Live lessons too.** A lesson's `app` is its IDE: its assignment's, or the
editor's (`ide` on `/api/live/start`, and on the Go live chooser's list).
Going live from another kind of project ends the one on the air. The class
gets the lesson's IDE's own page — `live.html` (Python), `live_web.html` /
`static/web/live.js` or `live_flask.html` / `static/flask/live.js`, which
are WebIDE's and FlaskIDE's moved in with only the shared modules renamed
(so **a fix to the class's page belongs in all three** until they are
merged). A push carries the teacher's page (`runner.livePage()`: what Run
built, or FlaskIDE's `{path|sql, html}`), dropped when too big; a poll
sends it only when the student's `pg` differs (`_page_id`). `live_keep`
folds a web or Flask project's entry back into its files. Their styles are
every rule of WebIDE's and FlaskIDE's stylesheets this one lacked, under
`.ide-webide` / `.ide-flaskide`. `test_live_ides_browser.py`.
**And the class pages.** Every lookup of a class, an assignment, a draft, a
live lesson, a class event or a waiting photo takes any IDE in
`EDITOR_IDES` (`app.in_(EDITOR_IDES)`), so WebIDE's and FlaskIDE's classes
and work are PyIDE's — a class's `app` no longer means anything but where
it was made. The Classroom link stays per app (`app=APP_NAME`): it is the
teacher's sign-in to Google for this app. Add to class has HTML / CSS / JS,
Flask app, SQL and PHP site (`NEW_PROJECT_KINDS`, the same starters as
`/new`); Copy and Duplicate class keep each assignment's own IDE.
"New project ▾" (`_new_project.html`) offers every kind on the front door,
a student's classes, My work and the dashboard. The assignment page's
Check all picks its checker by the assignment's IDE (WebIDE's, FlaskIDE's,
PHP for a PHP site), loaded when pressed; `/tests/work` adds main.py for
Python only. `test_check_all_ides_browser.py`.
**One library for every IDE.** `library.py` (still the same file in all
four repos) takes an optional `app_names` hook; PyIDE passes `EDITOR_IDES`.
A tutorial's `app` is the IDE it is for: what you pick (the library's Show,
or asked), its assignment's when made from one, and import groups notes by
IDE as well as text. It links only to that IDE's assignments (`_same_ide`;
a deck, the teacher's slides, links to any), an upload replaces only within
its IDE, and an assignment's Use another offers its IDE's. `page_for` lets
PresMaker edit a web or Flask tutorial with that IDE's tests (lines, its
own autograde.js as `pm_autograde`, saves packed) — the generated
presmaker.html takes both from the page (`tools/sync_presmaker.py`, synced
to all three). The page's IDE filter appears only with more than one IDE,
so WebIDE's and FlaskIDE's library pages are unchanged.
The help covers every kind: `/help/questions#tests` has Python's, a web
page's (`#tests-web`) and a Flask / SQL / PHP project's (`#tests-flask`,
`#tests-php`) lines, each checked by `test_ide_web.py` against its own
grammar; `/help/php` is FlaskIDE's PHP page. My work tags each project Web,
Flask, SQL or PHP (`_kind_label`; Python untagged).

## Features worth knowing about

**Teaching live** (`/live`, `static/live.js`, the `live_*` routes). A teacher
presses Go live in the ordinary editor and keeps working; the class watches
whatever file is open and types their own copy underneath. Students poll a
row once a second and are answered `304` almost every time. Pushes carry a
clock stamp and the server refuses a lower one, because two pushes overtaking
each other would otherwise leave older text on screen with a newer version.

The student's own editor is never written to from the network — `live.js`
calls `setValue` on the mirror only, and there is deliberately **no** button
that copies the teacher's code down. Typing it is the exercise, and the
teacher's pane is `user-select: none` for the same reason. That is a speed
bump, not a lock: the page is sent the file in order to show it.

**The class, live** (`static/live_class.js`; "The class, live" in `app.py`; Nov 2026, the teacher's request: make live mode "more interesting for the kids"). On the class's live page (Python and web) a student's page says when they pass a step's tests card ("🥇 You were the first…" / "#5"), and their FIRST prediction (snippets.js `configure({onGuess})`) — rows in `live_signals` (PyIDE's own table, unique per lesson, student, kind and key, so nobody counts twice). The teacher's editor asks `/api/live/<code>/class` every 3 s and paints it on its notes and its pop-out: "17 / 22 finished" on each card, a chart of the class's first guesses under each prediction (automatically, anonymous). **No 🙋 I'm stuck / ✅ I'm done** (Nov 2026, the teacher's request: taken off the students' pages, and the count off the teacher's bar and pop-out); the server still accepts a `hand` signal, but no page sends one. **Counts only, never names** (the teacher's choice), and only of the students HERE (`_live_here`: the class's attendance, so signed-in students in a lesson that's in a class; a lesson in no class has no "here" and no celebration). A card and a prediction are matched between the teacher's copy and the class's by a key of their content (a card's check labels, a prediction's code), never their place. ⏱ Timer (1/3/5/10 min) and the celebration go through `/api/live/<code>/extra` with the teacher's `seq`, moving the lesson's version so the class hears on the poll they already make (`live_extras`, PyIDE's own table); the party is checked on the server (every student here has passed, at least two) and pays `LIVE_PARTY_XP` (5) once each. A student page asks where the parties stood when it loads: its first full poll answer can BE the party (the editor pushes only on a change), and taking that as the start once meant nobody saw the confetti. The pop-out loads the editor's checker (`?ide=`), or its tests blocks aren't cards and can't carry a count. `test_live_class.py` (server), `test_live_class_browser.py` (two students and the teacher in Chrome).

**Play it here** (`playTeacherGame` in `live.js`) is the teacher's game on
the student's own canvas. A game can't come down a once-a-second poll, but
its code already does, so the button runs the mirror's `main.py` in the
student's Python. It never pulls files into their project: whatever it
writes into `/project` is deleted when it stops (`forgetTeacherFiles`), or
a `scores.txt` from the teacher's game turns up as a tab in theirs.

**The class's page has handles between its panes** (`static/split.js`).
Each one sizes the pane before it, and the notes are always what's left.
Sizes are kept per student in localStorage. Nothing in the right-hand
column may depend on `body.is-game`: that class comes off when a game
stops while its last frame stays on screen, and that is how a stopped game
once pushed the output over the notes.

**A lesson for an assignment starts the student's editor** where
`/a/<slug>` would: their own draft of it if they have one, else its
starter. It is rendered into the page (`starter`), never sent on the poll,
and anything already typed in that browser for the lesson wins. The draft
matters more than it looks — saving from the live page overwrites that
draft, so starting from the bare starter would erase earlier work on the
first Save.

**The project's notes** (its first `.md` file, the one the assignment link
opens first) go out with every push whichever file is open, and show in a
pane under the output on the student's page. A push that sends no `notes`
key leaves them alone, so an old editor tab cannot wipe them.

**Sending a snippet** is the one exception, and it is narrow on purpose.
The teacher highlights code in their editor, right-clicks, and picks *Send
to students* (`/api/live/<code>/send`). Students get a card above their
editor with an Insert button for that code only; it goes in at their cursor,
on their click, and `insertSnippet` is the only function in `live.js` that
writes into their editor from the network. Sending "" takes it back, which
removes the card. A send moves `version` like a push does, so a push and a
send can overtake each other — the loser is answered `stale` and `app.js`
retries it. `test_live.py` pins all of this.

**Turning work in from a live lesson** only works because the lesson carries
an `assignment_id` and `/api/live/<code>/keep` writes into *that assignment's
own draft* — the same row `/a/<slug>` would have made. Saving through
`/api/draft` instead makes a draft with no assignment, which can never be
turned in, and the button simply cannot appear.

**Work is turned in for the student** (`_auto_turn_in`), because students
answered questions and typed all lesson without pressing Turn in. Answering
a question turns in at once; the editor and the live page send
`turn_in: true` on an autosave every 2 minutes while the work changes, and
as the page closes. It never counts an attempt (`times_submitted` starts at
0 on a row it makes), never snapshots unchanged work, and never moves
`submitted_at` when nothing changed — a moved time shows "turned in again
since your feedback" about nothing. Turn in is still there, and still an
attempt. Its snapshot is rewritten in place by the next automatic one
(`Submission.auto_snap`) instead of a new copy every time — data files are
copied into every snapshot, and a project with books in it made a few MB per
student per period. A copy made by pressing Turn in is never rewritten.

**Data files** may be 4 MB each and 10 MB together in PyIDE (a teacher's
project reads three novels; a 1.7 MB Netflix CSV was refused at 1.5 MB). WebIDE and FlaskIDE keep 200 KB / 600 KB on
purpose: there the same constants cap what a live lesson sends, and WebIDE
inlines every file into the page each student polls.

**A reload is the same tab** (`TAB`, `TAB_KEY` in `account.js` and `live.js`). A write to a draft is refused when another tab has saved since (`_stale`, `test_two_tabs.py`). A browser asks for the new page first and runs the old page's `pagehide` only after the answer is in, so the old page's last save always lands after the new page was told its version. With a new id per page load, that looked like another tab: a class told to refresh for a changed tutorial had their next save refused, and what they typed was lost at the next refresh. So the id is handed to the next page in this tab through sessionStorage, written at `pagehide` and removed when read, because Duplicate tab copies sessionStorage and must stay a different writer. A page the Back button brings back whole is reloaded. Text typed in the last moments before a refresh can still go missing in the editor: it reaches the server in the last save, but the new page was already sent, and its next save overwrites it.

**The rescue** (`static/rescue.js`, identical in all three apps). A signed-out
student's work is kept in their browser and put back after they sign in.
Silently when the server draft is still the untouched starter; with a prompt
when they already had real work saved, which is the only case where restoring
could destroy something. `draftFresh`, sent by the server, is what decides.

**Slides, and links made ahead.** Notes with `---` are always shown as
slides (`notes.js`, `slideView`), in the editor and on the class's page. A
live push sends the whole notes file and the teacher's slide (`"3/5"`);
while the lesson is on the air, each student is **pinned to the teacher's
slide** (`slideView`'s `pin`, Nov 2026, the teacher's choice: arrows off,
`go`/`reach` held, on all four live pages — Python, web, Flask and a
lesson's live link) and let go when it ends. It used to be free reading,
snapped back only when the teacher moved; the teacher wants the class kept
on their slide. Only a *move* re-draws: typing on the same slide must not
re-render a half-typed answer. `locked: yes` never applies live — the pin
is the lock there. The assignment page makes the lesson's
link ahead of time (`_lesson_for`) so it can be posted in Classroom the day
before: an ended lesson with `version` 0 is "not started yet" (`_waiting`),
which is why a lesson started normally begins at `version` 1.

**What goes in the brackets** (`static/sighint.js`). **Off since Nov 2026** (`ON = false`; the teacher: "redundant in our current setup" — the step bubble and the hint card say what to type); the pages still attach it and its tables are still tested. While the cursor is inside
a call it knows, a small hint above the line shows the slots, the one being
typed in bold. It inserts nothing and takes no clicks. Sources, in the order
they win: the student's own `def`s (a scanner, held to `ast` by
`test_sighint.py`), kaypy's (`static/py/kaypy_sigs.json`, rebuilt from the bundled engine by `tools/kaypy_signatures.py` on every `vendor_kaypy.py`; only in a program that imports kaypy), then a hand-written table of Python's built-ins and
methods in beginner words. `test_sighint.py` checks every table entry
against Python itself, so a hint can never show a call Python would refuse.

**Charts** (`_pyide_charts` in `runtime.js`'s bootstrap). `plt.show()` puts
each open figure in the output pane as a PNG, between the lines printed
before and after it, on all three pages (`attachConsole` owns the pane).
`MPLBACKEND` points matplotlib at a backend made in memory, because Pyodide's
own draws into a box at the bottom of the page, outside the pane. Drawing is
not counted against the time limit, figures are closed by `show()` and at the
start of every run, and a program that draws without `show()` is told to add
it — desktop Python says nothing there, which a student cannot act on.
`test_charts.py` runs it all in the real Pyodide with real matplotlib, so the
first run fetches about 15 MB of wheels into `node_modules/pyodide/`.

**The syntax card** (`static/syntax.js`). Before Run does anything, the page
asks Python to *compile* every `.py` file (`_pyide_check` in `runtime.js`); if one can't be read, a card
covering the output pane says what is wrong in plain words, with Python's own message
under it, and nothing runs. **Syntax only, by construction**: it compiles and
never runs, so a program that reads fine never gets a card, however wrong it
is. Keep every sentence about how a line is *written*; a hint about logic
would be answering the exercise. The words are a table keyed on Python's
message, and `test_syntax.py` runs each one against the real Pyodide, so a
Python upgrade that rewords a message fails there.

**Lessons** (`kind = "lesson"` on an assignment; `lesson.html`, `lesson.js`,
`lesson_teacher.html`, `lesson_teacher.js`; "Lessons" in `app.py`). Notes
with questions and no code, for non-programming classes, made with Create
lesson on the dashboard. The notes are `lesson.md` in the assignment's
`files`, so answer keys, marking, Classroom and the live link work unchanged.
Students get the slides full screen: at their own pace from the assignment
link, following the teacher's slide from the live link — the only
difference. No draft; Turn in makes a Submission with an empty
`snippet_slug`, and the results page lists answers where code would have an
Open link. Anything that builds a `view_shared` link from a submission must
allow for that empty slug.

**New in a class, an assignment's live link and its Watch Teacher Lecture
start hidden from students** (`_place`, Nov 2026, the teacher's choice), and
the class page's Show live link / Show lecture make them visible. Rows from
before keep what they had (`show_live`, `show_deck` default to shown). The
student's buttons are **Watch Teacher Lecture, Open Live View, Open
Assignment** (Open Lesson / Open Lab), and **the three are independent**
(Nov 2026, the teacher's request): the class page's old Show / Hide is
**Assign / Unassign** ("that is what it does, puts it in the gradebook"),
and an unassigned row still reaches signed-in students when its lecture or
live link is shown — that button only, no Open Assignment, grade or title
link (`_class_rows`' `assigned`). Not on the view-only link. On the air no
longer shows an unassigned row's live link by itself. Every hidden row's two
switches were turned off once when this shipped, so nothing appeared. The assignment page's **Edit teacher
slides** opens its deck in the library's PresMaker.

**Questions in the notes** (`quiz.py`, `notes.js`'s `parseQuiz`/`buildQuiz`,
`/api/quiz/*`). A ```` ```quiz ```` block in an assignment's notes is a
question: `- [x]` choices, or `answer:` lines for short answer, `points:`
(default 1). One try, marked at once; the points are added to the teacher's
score and Sync sends the total. **The notes go to students whole, so the key
is taken out at every exit** — `quiz.redact_files` wherever an assignment's
files reach a student, `quiz.redact` on every live push — and kept in
`quiz_questions`. A new route that hands out an assignment's files must
redact too, and needs a line in `test_quiz.py`'s leak section: a missed exit
leaks the answers with no visible sign.

**A question works the moment it appears**, before the student's earlier
answers (`/api/quiz/<slug>/mine`) come back, and is locked with its result
when they do. It used to wait for them, disabled, and on a busy server every
click in those seconds did nothing at all ("kids are clicking and the click
doesn't work"); a second answer in the gap changes nothing, as the server
keeps the first. `test_quiz_browser.py` clicks in Chrome with that request held.

`type: long` in a quiz block makes a **long response**: a box with a small
formatting toolbar, no key, marked by hand on the assignment's page
(`/api/quiz/grade`, stored in `QuizAnswer.score`). It is the one place a
student's text is drawn as markup on the teacher's screen, so it goes through
`quiz.clean_html` (a few tags, no attributes) when saved **and** whenever it
is shown. Unmarked ones from students who turned in are the "to grade" tags
on the dashboard, class page and assignment page (`_ungraded`).

`type: blank` (`[[answer|other]]` blanks, code included) and `type: match`
(`- left -> right` pairs, `option:` distractors) give **partial credit**
(`quiz.fraction`). Their responses are JSON lists, one string per blank or
left. Redaction empties the blanks and splits the pairs into `match:` lefts
and sorted `option:` rights; the qid is taken with the answers removed, so
fixing a key regrades rather than making a new question. All formats are
shown at `/help/questions`, whose examples `test_quiz.py` parses.

**Pictures in a teacher's markdown** (`static/pictures.js`). Class
descriptions, a lesson's notes and an assignment's notes in the editor all
upload through `/api/image` (teachers only) and write `![name](/img/...)`
where the cursor was — Add picture, paste, or drop. The markdown holds an
address, never the picture, because notes go out whole on every live push.
In the editor paste/drop act only while the `.md` source is open; the same
CodeMirror holds `main.py`.

**The sprite panel writes the load line only** — no `add([...])`. Deciding
what to make and where to put it is the exercise. Pinned by a check in
`test_dungeon.py`, because it is the kind of convenience that creeps back.
(The kaypy-site playground keeps a diverging copy of `sprites.js` that still
writes the `add`. That is deliberate.)

**XP** (`xp.py`; "XP" in `app.py`; `static/xp.js`, `static/avatar.js`).
Students earn XP for questions the notes mark themselves (`XP_PER_POINT` a
point, part for part right), for answering every question in the notes, for
full marks on an assignment with an `xp_bonus`, from the teacher by hand
(`/teacher/class/<id>/xp`, negative takes it back), and for a program that
ran without an error. It makes levels, badges and tokens (one per `TOKEN_EVERY`, 1000 XP),
all worked out from the total and never stored; `users.tokens_used` is the
only token state, lowered by Use with a conditional UPDATE. **Nothing here
touches a grade** — the teacher trades tokens for points by hand.

One total per *person*, across every class and all four apps, so **`xp.py`
and `avatar.js` are shared like `accounts.py`**: change them here and copy
them to WebIDE and FlaskIDE — and `xp.py` to GameIDE's `backend/` too
(GameIDE is React, so it has its own avatar component, not avatar.js). XP is rows in `xp_awards`, never updated, and
the unique `(user_id, source)` is what stops anything paying twice — a
double click, two workers, a page sent twice. `xp.award` commits on its own
and is called *after* the thing it pays for is committed.

**The server cannot see a run.** The page posts a hash of its `.py` files
(never the code), and the server pays `RUN_XP` only after
`RUN_EVERY_SECONDS` of *working* time since the last paid run, never twice in
that much clock time, and only when the hash changed. Working time is
`session["busy"]`, counted in `_sign_out_idle_student` as `act` moves — one
`BUSY_STEP_SECONDS` at most per gap, and never for a GET to `/api/`, or an
open tab would earn by polling. A faked claim earns what a real one would,
which is the whole defence. A game reports when its setup has run, before
`_pyide_drive_game()`, because that await can stay pending after Stop.

A class's leaderboard (`_board`) shows its roster's signed-in students by
their whole XP, **first name and last initial only** (`xp.board_name`),
never an email, and not on the view-only link. Students can hide and still
earn. Their home page (`/classes`) shows all of it. Their classes are a column on the left of it (`.home-classes`), first on a phone: under the XP card and the shop, the one button they came for was at the very bottom. An avatar is one
picture from `xp.AVATARS` — `static/avatars/<id>.webp`, painted portraits
the teacher made with Gemini, cropped square and shrunk to 400px — never an
upload or text, checked by `xp.clean_avatar` against the level that unlocks
it. Adding one is a file and a line in `AVATARS`, in all three repos;
`test_xp.py` fails on a picture without its file or a file without its
line. (A parts builder drawn in SVG came first and was replaced: it could
not reach the look the teacher wanted.)

**Rewards, penalties and random events** (`xp.BEHAVIORS`, `xp.EVENTS`; the
XP & tokens page). The teacher ticks students and picks a programming-themed
reason, or types one; a random event (Classcraft's, renamed for code) is
applied the moment it is drawn and shown big for the projector. **XP never
goes below 0** (`xp.penalty_for`): a penalty takes only what a student has.
An event's XP is `XpAward` rows sourced `event:<ClassEvent id>:<user id>`,
which is how Undo removes exactly those — the one place award rows are
deleted. The class page shows the last event for a day, a hidden student as
"A classmate"; `/me/xp` is a student's every award and its reason. Events
move XP only, never tokens, because tokens become real points.

**Every student in the class sees an event**, in the green popup on whatever
page they're on (`_event_news`, in `/api/me/xp/news` when the page sends
`events_after`; `eventText` in xp.js): "⭐ Glowing code review · Ana +10 XP",
"You" for themselves. It once reached only the students it gave XP to, so
for the rest an event set off in front of them never appeared. Students see
first names only (`xp.first_name`), there and on the class page; the
teacher's XP page keeps the initial, to tell two Anas apart. An event pops
up for `EVENT_NEWS_MINUTES` (30) — later than that, the class page has it.

**Quests** are assignments with an `xp_bonus` ("Quest reward" on the
assignment page), paid once on full marks. "Complete" is not stored: it is
that student having the `bonus:<assignment id>` award (`_quests_done`). The
class page marks quests, and a student's home page lists their open ones
(`_open_quests`: not hidden, archived or closed).

**Leaderboards** come in two sizes: a class's own, and — when its teacher
has more than one class here — all of that teacher's classes together
(`_all_classes_board`), so Programming 1 sees both Intro periods. A
student's home page shows the top five of each, plus their own row.

**Students' own photos need the teacher's approval first**
(`accounts.StudentPhoto`, `/photo/<slug>`). A waiting photo is served only
to its student and the teachers of their classes, never cached, and is on
no board; approving makes it their avatar (`"photo:<slug>"`), rejecting
deletes it. They are not `images`, because `/img/<slug>` serves anyone with
the address. The page crops and shrinks a photo to 400px before sending.
**An approved photo is served by every editor**, whichever one it was sent
in: an avatar is one per person across all four, and serving only this
app's photos made a photo approved elsewhere a broken picture on this app's
class pages. A waiting one, only by the app it was sent in.

**Tests: Check my work and Check all** (`autograde.py`,
`static/autograde.js`, "Tests" in `app.py`, `/help/questions#tests`). A
```` ```tests ```` block in an assignment's notes is checked against the
student's code, one test per line: output (`input 3, 4 -> prints 12`), a
function call (`area(3, 4) == 12`), or the code's shape (`uses for`,
`avoids sum`, `defines area`). **They run in a browser, never on the
server.** A student's Check my work runs in theirs — feedback, which could
be faked, so it is kept (`TestResult`, kind "self") for the teacher to see
and counts toward no grade. Each test it finds passing for the first time pays `SELF_TEST_XP` (2), once per test ever (`_self_tests_xp`, source `selftest:<assignment>:<label hash>`), and only for a label the notes really have, so a faked check takes at most that times the tests there are. The teacher's Check all runs every turned-in
snapshot in the TEACHER's browser and posts kind "verified", which is added
to the grade through `_earned` — every total goes through it, so Classroom,
Skyward, My work, the class page and quests all include it. Points are
summed from the lines posted, never a total a page claims. A verified result
older than the last turn-in is shown stale (⟳). autograde.js reads a block
exactly as autograde.py; `test_autograde.py` holds them together and runs
the tests in the real Pyodide. Each test the teacher's check finds passing also pays
`XP_PER_POINT` XP a point, once per test (`_tests_xp`, source
`test:<assignment>:<label hash>`), so checking again never pays twice and
fixed code is paid only for what now passes. That is on top of the small
amount a student's own check pays.

**Hints under a test** (`hints.py`, `static/hints.js`, "Hints" in `app.py`, `HintTaken` — PyIDE's own table; Nov 2026, the teacher's request: students ignored the small grey reason under a failed test). In a ```` ```tests ```` block, `hint:` and `code:` lines under a test belong to it (`code:` once per line of code, indentation kept after "code: "), in every grammar — Python's, the web's, Flask's — and every parser, three in Python and three in JS, skips them (`test_hints.py` runs all six; a hint like `2 + 2 == 4` would otherwise be a call test). A failed check brings up a big card **in the middle of the screen, the page dimmed behind it** (it was at the bottom of the editor, under the fold on a Chromebook; the teacher, Nov 2026) on pages with the student's own editor (app.js; live.js, web/live.js, flask/live.js), saying it in **a student's words** (hints.js `goal`/`why`: "It should print hayride", not the checker's "With input apple, sun, flower, prints hayride"; a NameError says the word needs quotes; a syntax error gets syntax.js's own words): **💡 Hint (free)**, a second hint, **👀 Show me the code**, and, when there's nothing left, a line saying so (it looked stuck). The editor's step bubble says only "Not yet." while the card is up (`IDEHints.active`): the reasons in both places were twice the reading. **Predictions use the same card** (`predictCard`, snippets.js; a right guess or pick brings it up as ✓ Right!): a wrong guess shows the newest `# hint:` line (one more each wrong guess, free; only the newest on the card, as a test's), and once they're out and it's still wrong, 👀 Show me the answer (the output, or the right pick; still to be typed or picked). Where hints.js isn't loaded (a lesson's slides) the hints stay under the box. The teacher's choices: **points, not XP** ("hints cost points not XP"); failing a check never costs (charging for it would teach students to stop checking). **A test written at several levels** (`uses prompt` at Easy, Medium and Master) keeps each level's hints and code apart (`hints.collect` `by_level`); the server hands a student their own level's (`_hint_level`: the teacher's setting, or a Student preview's `?level=`/`viewLevel`), never all three levels' code joined. A `#` line in a tests block is a comment only where the grammar doesn't read it as a test (`#title contains …` is a web test; its hints went to the test above). `HINT_COSTS`: the second hint a quarter of that test's points, the code half more (shares, not the "−1 point" first planned, because most tests are worth 1). **A Try It step's hints are free** (`free` in hints.collect: every block holding that test comes right after a `:::pop editor` box; `_free_keys`, `_hint_cost`; the gradebook's 💡n leaves them out; Nov 2026, the teacher: "we are basically telling the kids what to type ... it seems silly to penalize them"); the warm-up and the exercises, directions on the slide, keep the costs. One press opens one, paid or not (pressing twice to spend looked broken to the teacher). **The buttons say only 💡 Hint / 💡 Another hint / 👀 Show me the code**, never a cost or "(free)" (the teacher: "just say hint"), and **the card shows only the newest opened step** — the code alone once it's out ("remove the other hints above"). **The card talks about the card whose ✔ was pressed** (`IDENotesChecks.pressed()`), its first failing test or **✓ Great Job!** — every time a card passes, hint or not (the teacher liked it) — never step 2's ✗ when step 1 was checked. A program that asks for `input()` runs after the check and **a failure's card waits for it** (`IDEHints.wait`, app.js / live.js): it came up over the console before a student could type their answer. **A pass doesn't wait** (Nov 2026): the program can sit waiting for input for good, and a student who passed first time never saw Great Job. The card answers only a tests card's `ide-checks` (`onChecks` checks the event's target): a right prediction and a turned word card send the same event to open a locked slide, and answering one closed the prediction's ✓ card the instant it came up. **The lines are out of every copy a student gets** (`quiz.redact` calls `hints.strip`; test_quiz.py's leak checks look for OKAPI, a hint's word): the server hands them out in order (`/api/hints/<slug>`) and records each (`HintTaken`, unique per level, so nothing charges twice), and opened ones open again free after a reload. The cost comes off wherever a check is scored (`_scored`'s `kept`), so Check all, the gradebook (💡n on a cell) and every total include it, and taking one rescores what's kept. The teacher and a signed-out visitor are recorded nowhere. None in a quiz. `/help/questions#tests-hints` (its example parsed by `test_hints.py`). **👀 Show me the code waits for the scene** (Dec 2026, the teacher: "don't present them the final hint (show code) until they rewatch the scene"): where a lecture slide with a ```` ```scene ```` comes at or before the step, the card offers **📺 Rewatch the scene** in its place (hints.js; notes.js `rewatch`, `canRewatch`, on the student's own slide view only — never live, where the slides aren't theirs, so there the code is offered as before). It goes to that slide with a bar on top whose **↩ Back to my step** stays greyed until the scene is played to its end (the scene's `scene-done` event, every time it ends; `seen()` is the first time only), then brings them back with the card up offering the code. Once per test, kept in localStorage (`pyide-rewatched:`). A nudge back to the teaching, not a lock: the browser could get round it. Finding it fixed a scene bug: ⏸ while the LAST line typed (or in the pause after) hid ▶ Play for good, so the scene never ended and `locked:` held the slide (`over`, paint's `paused`). `test_hints.py`, `test_hints_browser.py`.

**The exit ticket** (`quiz.exit_ticket`, "The exit ticket" in `app.py`, `exit_ticket.html`, 🎟 Exit ticket on the assignment's page when the notes have one; Dec 2026, the teacher picked it from a list). Ordinary ```` ```quiz ```` questions on a slide whose heading says **Exit ticket** (any capitals, "(1 of 2)" too; headings inside code fences don't count — a `# Exit ticket` comment is not one), put **after the exercise and before the challenge** (the teacher: not everyone attempts the challenge). Marked, redacted and counted like any question; the teacher's page (`/teacher/<slug>/exit`) only picks them out: each question's right / answered, ⚠ under 70%, and the wrong answers given most; a row per roster student with ✓ / ✗ / part right and what they said, Missed first, refreshed every 10 s. `test_exit_ticket.py`.

**`X is made with +`** (a Python test line; `autograde.py` MADE, the same in autograde.js; Nov 2026, the teacher's catch): passes only when a line that MAKES that variable (`=`, `+=`, `x: int =`) uses the word — any word `uses` takes (an operator, a name, a method: `clean is made with strip`), read from the tree so a `+` in quotes isn't one. Why: `crop = "pump" "kin"` prints pumpkin (Python glues strings written side by side), so the output test passed, and `uses +` was already true from the line before. A Try It step that joins two plain strings needs it (`uses +` works only while it's the program's first `+`). `test_autograde.py`.

**Try It on the slide** (```` ```tests try ````; `checks_in_notes.js` `tryStep`; Nov 2026, the teacher: "the editor popups are just not working but i like the teaching that the try it slides do just not the execution"; v13 lessons). The block is drawn as a box to type the step into, right under its `:::pop` on the slide, with its own card whose ✔ checks THAT box: run as main.py would be, data files beside it, in the page's Python (`setTryRunner`: app.js → `runner.checksOn`, live.js its own), then run again in the snippet worker for the output under the box (`IDESnippets.run(code, inputs, files)`; the worker answers `input()` with the tests' inputs, echoed, and gets the project's data files, written to its own `/try` — `setTryRunner`'s third argument; the Netflix unit's `pd.read_csv("netflix_data.csv")` passed its check but showed FileNotFoundError under the box). **▶ Run and an output box under every box** (checks_in_notes.js `runTry`/`showResult`; Nov 2026, the teacher: "students can't see the result of the code which is silly" — an editor change, not a lesson version): the box's result used to show only after ✔ Check this step, and only when the check could run; now the output box is there from the start ("Press ▶ Run to see what your code does."), ▶ Run fills it without checking (the page's `tryShow` — a web page, a Flask page, a query's rows — else the box run as Python), and a check fills it too. Shown wherever the box's Check is. **Practice only, the teacher's choice**: `autograde.parse` (both) leaves `try` blocks out, so Check all, `possible`, the gradebook and Check my work on main.py never see them, and nothing is posted; a typo in one is still an error. Its results are the card's own (`resultsFor(box)`), never `latest`: "Uses +" on a step and on the exercise are different checks; hints.js reads the pressed card's. Hints free (`hints.collect` `try_next`); a `---` now ends a `:::pop editor` step too (a closing editor box with no card made the warm-up, slides later, free). An empty box starts with the code of the Try It step BEFORE it in the notes when clicked — on whatever slide (v14 puts each step on a slide of its own; notes.js `tryBefore`, from the order `slideView.show` saw), never another kind of box (the teacher: "it just applies to the try it slides bc those are all related code") — as typing under the last line in main.py did; what's typed is kept per page in localStorage. A ```` ```try-start ```` block before a step is what that step's box starts with instead (notes.js `tryStart`; never drawn, enhanceQuizzes removes it): the JavaScript unit's first box is the lesson's starter page, cursor on the empty line just above its last `</script>` (under anything the script already has), where the step's JavaScript goes (the teacher's choice, Nov 2026). **A step's directions sit beside its box** (notes.js `tryColumns`, `.try-pair`; Dec 2026, the teacher: a long box took "Type this" off the screen while typing at its end): its `:::pop` on the left, sticky, and the box, Run and output on the right, the box at most 60% of the screen high; only when the box comes straight after its pop (on the slide or first in the next played part), and only with room (a container query at 720px: a narrow pane stacks them); on a wide reading slide the pair leaves the 76ch column, up to 1300px. Drop into it is refused, and so is paste, except **what was copied or cut from that same box** (`code_box.js` `ownCopy`, a capture listener that sees every copy on the page; Dec 2026, the teacher: "copy and paste WITHIN their own box … they still shouldn't be able to copy and paste from the type this box"): copying the slide's code, or another box's, forgets it; the hint card can't be selected or copied (`ensurePanel`). **The box has the editor's code colors and automatic indenting** (`static/code_box.js`, `IDECodeBox.color`, shared with the puzzle boxes; Dec 2026, the teacher): a CodeMirror over the box's textarea, in the page editor's theme, its mode from what's typed (a page, PHP, SQL, else Python). The textarea stays the truth — this file, hints.js and the tests read and set `.try-code`'s value, caret and focus — so the two are kept in step both ways (a value set on the textarea and sent as `input` goes into CodeMirror; the caret is taken BEFORE setValue, which moves it to the start). Where a page has no CodeMirror (PresMaker's preview), the plain textarea. **The code to type in a step's box is colored too** (notes.js `.hi-code`, the scene board's `hiLine`; Dec 2026, the teacher): code in a `:::pop` box's words and its code blocks, never its "It should print" line or a ```text output; spans only, so its text (what Copy to editor and the bubble read) is unchanged; `light-dark()` colors follow the slide's light or dark. "It should print …" in any `:::pop` box is big and purple (`says-expect`, autograde.js renderBlocks). **Every IDE** (Nov 2026, the teacher: "I'd rather have everything in the slides" for HTML, Flask and PHP too): `autograde_web.py`/`web/autograde.js` and `autograde_flask.py`/`flask/autograde.js` leave `try` out of grading the same way. The page's runner says how to check a box and what to show under it (`checksOn`, `tryShow`; `setTryRunner(fn, show)`): a web lesson's box is ONE WHOLE PAGE (the teacher's choice), checked as index.html with the project's stylesheets beside it (`boxFiles`: a starter page's `<link href="style.css">` finds the student's own, or "should turn gold" showed nothing) and shown built as WebIDE's preview builds a page (`try_show.js` `webPage`, `WebIDERun.assemble`), with what it logs listed under it ("Console:"; steps say "It should log …"); a Flask, SQL or PHP lesson's box is the project's entry (`entry(files)`), the rest of the project beside it, checked by FlaskIDE's checker, then run and its page or its query's rows shown (`IDETryShow.served`: the page the box's first `GET` test asks for, `?query` too, else `/` — Dec 2026, a step adding `/about` showed the unchanged `/`); **a SQL box with no `SELECT`** (CREATE TABLE / INSERT steps, once typed in schema.sql) runs after `schema.sql` and the lesson's own `query.sql` shows the result (`boxProject`; alone as query.sql it returned no rows) — in the page's runtime, in place of whatever the student last ran there (their own Run puts their project back). The class's live pages do the same (web/live.js, flask/live.js). `test_try_slide_ides_browser.py`. Old `:::pop editor` lessons are unchanged. **PresMaker** (the library's editor): Insert ▾ → **Try It step** writes a v13 step (a `:::pop` with Type this / It should print, then ```` ```tests try ```` with two hints and the code) in the tutorial's IDE's own form (`TRY_FORMS` by `PM_SERVER.ide`, which library.py now sends: a Python program, an html block, a Flask route; GameIDE's ```check tutorials keep the editor pop-up); its preview checks a Python tutorial's box with a Python of its own, loaded on the first check, and a web tutorial's as a page (`static/try_preview.js`, with `try_show.js` and, for web, `web/runner.js`, put on the page by `tools/sync_presmaker.py` when `has_try_preview`); a Flask/SQL/PHP tutorial's has no runtime there, so no Check. `test_presmaker_insert.py`. `test_try_slide_browser.py` (Chrome, real Python), `test_hints.py`.

**Puzzles on the slide** (```` ```puzzle ````, `static/puzzle.js`; Nov 2026, the teacher's CodeCombat-style box: piloted in the 100 Days "Asking Questions with input()" lesson, then given commands so every Python lesson can have them — v16 lessons have at least two). The block is a board — `R` the robot, `G` a gem, `#` a wall, `.` floor, one row a line — and a box for a program; `code:` lines are what the box starts with. **Two kinds.** **Answers** (an `ask: Which way?` line; one board, one gem): ▶ Run runs the box in the snippet worker and **each time it reaches `input()` the student types the answer** — `right`/`left`/`up`/`down` (or r/l/u/d) moves the robot a square; solved when the program ENDS on the gem, so the number of `input()` lines is the puzzle. A question that isn't the `ask:` (trimmed, ignoring capitals) doesn't move it; a prompt with no space gets a "squashed" tip; ending short says how many steps are left. The worker can't pause Python, so every answer re-runs the program from the top with the answers so far, and the first question past them ends that run with its prompt (snippet_worker.js `ASKING`, `_PyIDEAsk`, a BaseException; snippets.js `ask`); the waiting prompt is NOT printed in Python — a line with no newline would come out at the start of the next run. **Commands** (no `ask:`): the program drives `robot` — `robot.right()`, `robot.left(3)`, `robot.move("up")` — and asks it `robot.is_wall("right")` (a wall or the edge next to it), `robot.sees_gem("down")` (a gem straight that way, before a wall), `robot.gems_left()`. The robot is simulated IN PYTHON as the program runs (snippet_worker.js `ROBOT`, snippets.js `drive`), because an `if` needs its answer before the next line; every step is recorded and the page plays them back. A bump (wall, edge) is a step that goes nowhere and the program goes on; a gem is collected by stepping on it; solved when the program ends with every gem collected **on every board**. `max lines: N` allows N lines of code (blank and `#` lines don't count) so a loop is the only way; **more boards, separated by a blank line**, must all be solved by the SAME program, so a memorised path fails and an `if` is needed (it says so). A loop that never ends is stopped at 500 steps with a sentence (`MAX_STEPS`), before the worker's time limit would end it saying nothing; the steps before an error are kept (`_pyide_robot`, a second name). **Lamps, doors, the flag and new moves** (Dec 2026, the teacher: "add other moves to the robot … turn light on, open door etc. along with the custom functions"): `L` a lamp, switched on by `robot.light_on()` standing on it (`robot.on_lamp()` asks; a second switch-on, or none there, is a bump); `D` a door, a wall until `robot.open("right")` from beside it (`robot.is_door(way)`; `is_wall` is False for a door, so the two questions differ); `F` the flag, where the program must END; `robot.say("…")` a speech bubble over the robot (on a stage AROUND the board, `.puzzle-stage`, never in it: the board clips, and the bubble was cut off, mostly hidden — the teacher, Dec 2026; `fitBubble` slides it to stay inside the puzzle, its tail at the robot). Solved is every gem, every lamp on and, with a flag, ending on it; a board needs one of the three. In both robots (snippet_worker.js `ROBOT`, puzzle.js `jsRobotWorker`, JavaScript's `lightOn`/`isDoor`/`onLamp`). **`define: stair`** asks for a function: solved only when it's MADE (`def stair(`, `function stair(`, `stair = () =>`) and CALLED (`defines`, read from the text, comments out), said on the slide before a run; with `max lines:` and a board whose path repeats, a function is the way through. **`define: Frog.move`** asks for a METHOD instead (Dec 2026, the teacher: "an OOP lesson should make that method"): `def move(self` indented inside `class Frog`, called on an object (`tiny.move()`); Python robot puzzles only. **`says: pizza`** (Dec 2026, for Variables Hold Answers): solved only when the robot SAID exactly that at some point (`robot.say(snack)` against `robot.say("snack")`, the label); **`input: pizza`** answers a robot program's `input()` (`IDESnippets.drive(code, board, inputs)`; Python only, refused on a JavaScript, chart or ask: puzzle). The solved sentence joins what was done as a list, never by rewriting text: "Right 2, down 3" came out "Right 2 and down 3". **Keys, locked doors, switches, gates and coins** (Dec 2026, the teacher: "lean into the robot puzzles as they are most similar to ozaria"): `K` a key (`robot.pick_up()` on it, `robot.has_key()`), `X` a locked door (a door to `is_door`, opened by `robot.open(way)` only with a key, which is used up), `S` a switch that opens every gate `=` once stepped on (a shut gate is a wall to `is_wall`), `C` a coin collected by stepping (`robot.coins()` counts; every coin is needed, or `coins: N` at least N). JavaScript's `pickUp`/`hasKey`/`coins`. A run that walked into a lock or a shut gate, or picked up nothing, is told why (`bumpTip`); a gate with no switch or more locks than keys is refused. An `ask:` puzzle has one gem and none of these. **`commands: follow`** (any of the commands, comma-separated) is the only commands a puzzle allows; `robot.follow(order)` walks an object's `.way` and `.steps` (Programming 1's Classes and Objects), so a plain `robot.right()` is refused there. **`lang: js`** (Web Design's JavaScript lessons): the box is a PAGE and only what's inside its `<script>` tags runs — a page with none runs nothing and says why — on the same robot written in JavaScript (puzzle.js `jsRobotWorker`, JavaScript's names `isWall`/`seesGem`/`gemsLeft`), in a Worker made for each run and ended after `JS_LIMIT_MS`; `console.log` shows under the box as Console, `alert()` as 🔔; `max lines:` counts the scripts' lines only. **Charts** (`chart: bar|line`, `target: Mon 3, Tue 5` or `target: 2011 103, 2012 101`; pandas lessons): no board; the target is drawn on the slide with its numbers, the program draws with matplotlib or pandas `.plot`, and the worker reads the last figure back (snippet_worker.js `CHART_SETUP`/`CHART_READ`: Agg, figures from an earlier run closed, Agg's "non-interactive" warning on `plt.show()` hushed — Python shows a warning once per line, so only the FIRST chart run in a worker shows it; bars' heights and labels, lines' x and y, a PNG shown beside the target); solved when they match, bar for bar or point for point; across and up swapped is told so. **Matches** (`match: page|php|sql`; HTML/CSS, PHP and SQL lessons): the block's last lines are sections — `setup:` or `target:` alone on a line, then every line after it as it is (so they come after the `code:` lines). **page**: the target page and the student's are drawn in frames the same size, sandboxed WITHOUT allow-scripts (same-origin only, to read them), and compared element by element — first what's on the page (tags, each element's own text, `type`/`placeholder`/`src`/`href`/`alt`/`value`, one too few or too many), then how it looks (COMPUTED `PAGE_STYLES`, so a colour in a `<style>`, inline or by class counts the same; colours said as #hex). Structure before style because a missing `<li>` also makes its `<ul>` shorter, and that was said instead. **php**: the student's code goes through `PhpRuntime.snippet("<?php ?>" + code)` (only on a PHP lesson's editor and Flask live page, where php.js is; elsewhere it says so) and the page it prints is matched the same way. **sql**: `setup:` (CREATE TABLE / INSERT) and a `target:` table (`name | price`, Markdown bars allowed; `order: any` for any row order) — run as Python's sqlite3 in the snippet worker (`sqlProgram`): the setup, then the student's statements one at a time, the LAST SELECT being the result as query.sql shows it; "The tables" above the box shows the setup's rows; the right rows in the wrong order are told to use ORDER BY. **objects** (`match: objects`; Programming 1's OOP lessons, Dec 2026, the teacher: the robot puzzle "seems a little strange" for objects): the target is written as Python writes an object, a line each — `rex = Pet(name="Rex", energy=6)` (strings, ints, floats, True/False/None) — and drawn as cards ("rex : Pet", an attribute a row); the program runs in the snippet worker (`objectsProgram`: exec'd as `__main__`, every variable holding an object of a class it defined read back with `vars()`, ints marked so `6` and `"6"` and True differ) and its objects are drawn beside the target, the rows that differ marked; solved when each target object exists, of that class, with exactly those attributes and values (an extra attribute is said). The final state is compared, so methods that change an object work unchanged. **data** (`match: data`; the pandas lessons, then lists and dictionaries, Dec 2026): the target is the variables the program must leave, written as Python writes them — `scores = [3, 5, 2]`, `prices = {"tea": 2}`, a number or string — or, for a pandas table, `snacks =` and a table under it (`| snack | sold |`, a row a line); drawn as they are (a list as numbered boxes, a dictionary as key : value rows, a table as a table) and the program's variables of those names beside them, the parts that differ marked (`dataProgram`, `judgeData`: every item, key, column name and cell; numbers as numbers, so pandas' 106.0 is the target's 106; whole numbers in the target stay whole, 3 not 3.0). The program runs from inside a string (exec), so its imports are lifted out as real lines first (`liftImports`) — on the help page a hidden `import pandas` failed to load it (it loaded anyway on the editor page; why wasn't found). A program run with `_____` still in it is told to fill in the blanks, not Python's NameError (`blankSay`, every kind). **output** (`match: output`; any lesson that prints, Dec 2026): the target is the printout exactly as the console shows it, leading spaces kept (f-string and alignment lessons), with `input: Ava, 3` for what `input()` is answered (shown after its question, as typed); the program runs with those answers in the snippet worker and its printout is drawn beside the target, a line a row, numbered; the first line that differs is marked, and in it the first different character, and said ("They differ at character 6: the target has “,”, yours has a space" — a space said as a space). Spaces at the end of a line and blank lines at the very end don't count (`outLines`). A question more than `input:` answers is said in the puzzle's words. **cases** (`match: cases`; functions and if statements, Dec 2026): a table of cases, a row a line — `grade(95) -> "A"` (the call returns it, Python's ==, floats with isclose so 3 * 0.1 is 0.3), `greet("Ava") -> prints Hello, Ava!` (the call prints that line) or `input 95 -> prints You passed!` (the WHOLE program run with those answers to input(), for if statements in classes that haven't met functions); drawn as one table (Case, Should give, Yours, ✓/✗) whose rows turn green as the code gets them; the first wrong row is said for its kind, with how many are right; a function not defined yet is said so. `casesProgram`: the program run once for its functions (its own input() at the top only ends that run), each call caught on its own so one crash is one row's ✗; a string given back is shown in double quotes, as the target writes it. `-> prints only X`: X and nothing else (the question lines it asked aside, matched exactly as asked — dropping every line that merely ENDED with an answer dropped "Move up" for the answer `up`). An answer in quotes keeps its spaces (`input "  YES " -> …`, also in an output puzzle's `input:`), so a case can check `.strip()`. **order** (`match: order`, a Parsons puzzle, Dec 2026): `target:` is a working program, `extra:` lines that don't belong; the lines come shuffled the same for everyone (`seededShuffle`, seeded by the puzzle's text, never already in order) and students click them into "Your program" (▲▼✕; ◀ ▶ with `indent: yes`, when the lines come flat) — no typing; ▶ Check says the first problem in words, never the answer (an extra line used, a line in the wrong place — the same words at the wrong depth count —, more/less indent, lines still missing) and runs what they built (`input:` answering). What's built is kept in localStorage; ↺ Start over puts every line back. The typing box is hidden (`.puzzle-code[hidden]`: `.try-code`'s display: block showed it anyway). **grid** (`match: grid`; loops, nested loops, 2D lists): the target is a picture in colour letters (R O Y G B P K W N I, `.` empty); the program paints with `paint(row, col, colour)` (from 0, `ROWS`/`COLS` given; a name or letter) or builds a 2D list `grid`; its picture is drawn beside the target, the squares that differ outlined, the first said by row and col (a grid of the wrong size said first; off the grid or an unknown colour an error in a sentence). Empty squares are dashed, never filled: on a dark theme they looked black. **trace** (`match: trace`; variables and loops): `watch: n, total`, `after: 3` and the program as `target:`; the program is shown read-only with that line marked, and the puzzle RUNS it (`traceProgram`: `_snap()` inserted right after that line, which must not end with `:`) for a table of what the variables hold each time; students fill it in, ▶ Check marks wrong boxes and says the first by row and name, never its value; typed values are forgiving (quotes optional, True any case, 7.0 is 7) except capitals in words. Kept in localStorage. **Graphical kinds** (Dec 2026, the teacher: the robot puzzles are liked for being "graphical and fun"; more "with the same feel"). **train** (`match: train`, `start: red, blue`, `target: red, green, blue, yellow`; lists): `train` is a list that records each change (`trainProgram`'s `_Train`: append, insert, pop, remove, extend, sort, reverse, clear, `train[i] =`, `del`, `+=`), played back car by car with each car's index under it and the change as code (`train.pop()  →  'blue'`); the first wrong car said by index (`train[1] should be "green"`); `train = [...]` is told to use list methods. **lights** (`match: lights`, frames in color letters, a blank line between; nested loops): `light(row, col, color)`, `off`, `clear`, `show()` a frame (lights stay on between frames); the target loops beside it (stopped when the puzzle leaves the page), theirs plays to its first wrong frame. **conveyor** (`match: conveyor`, `fields: color, weight`, crates `red, 3 -> left`; if/elif/else): the program runs once per crate with the fields set and calls `send(bin)`; crates are played down the belt into the bins they were sent to, a wrong bin flashing; sent nowhere, twice, or to a bin that doesn't exist is said. **launch** (`match: launch`, `target: 12` or several, `wall: 5, 4`; variables, no formulas): `launch(angle, power)` (0–90, 0–40) flies on a real arc (g 9.8), a hit within `HIT_M` (0.6 m); short/too far by how much, or the wall (go higher). **The notepad** (`match: file`, puzzle.js `FILE`, a plug; Dec 2026, the teacher: the robot puzzles didn't fit the file-writing lessons): `file: team.txt`, then sections `start:` (the file before the run; none means no file yet), `target:` (what it must hold after) and/or `prints:` (what the program must print, for reading), and `input:` answers. The file is drawn as a notepad page and the run is played onto it: "w" wipes the page, "a" adds under it, each `fo.write()` types (a `\n` drawn as ↵, so a missing one shows two lines glued), and `readline()`/`read()`/`readlines()` light up what they take, ↵ and all. **The program gets its own `open()`, on files in memory for that run only** (`FILE_PY`): the snippet worker is shared, and a real file there would still be there on the next Run. Python's own errors are raised (a missing file, write(5), writing after the with block, writing a file opened with "r") and each gets a sentence (`fileTip`); "w" where "a" belonged (the old lines gone), "a" where "w" belonged, a glued line and a print with the ↵ still on (use .strip()) are each said. Its helpers must not reuse a name already in puzzle.js: a second `pyText` (function declarations hoist, the later wins) turned every objects/data card's number into `[object Object]`. `test_puzzle_more.py`. **Six more, and boss levels** (Dec 2026, the teacher, shown other sites' game levels: "all of them"). These are **plugs** (puzzle.js `PLUGS`): each kind gives `parse`, `cases(p)`, its Python (`py`, run by `plugProgram`: errors with their line, a 100,000-line guard by `sys.settrace` that stops a loop that never ends with a sentence before the worker's 10 s limit says nothing, printing caught per case), `judge` and `draw` ({show, play}), so `build()` has one path for them (`matchPlug`). **scale** (`match: scale`; comparisons): `weigh(a < b)` is rewritten by an `ast` pass into `weigh(_cmp(a, "<", b))` before it runs — otherwise weigh only ever sees True — and drawn as a balance (pans, sign, True/False, tipping to the bigger number); `fields: age` rows `15 -> True` run it once a row, or `target: True, False` for a row of weigh() calls; the edge (13 for `>=`) and capitals are said. **letters** (`match: letters`, `word: OCEAN` or `word: secret = OCEAN`, `target: CEA`): `word` is a str subclass noting every `[i]`, slice and loop (renamed `str`, or "'_Word' object does not support item assignment" was the error), the tiles read light up, the last line printed is the screen. **street** (`match: street`, `given: houses = 8, 55`, `target: 8, 14`) and **stream** (`match: stream`, `given:`, `watch: biggest`, `target: biggest = 48`): the `given:` list is a list subclass noting each item as the loop reaches it (its own `__iter__` by index, so removing while looping skips as a real list does); `deliver(house)`; a stream's signs are the watched variables at each item, compared at the end in Python with `==` (60.0 is 60; True isn't 1). **tank** (`match: tank`, `size: 41` or `20-50`, `bucket: 3`, `count: yes`): `carry()`, `is_full()`, `level()`; full and nothing spilled. **kitchen** (`match: kitchen`, orders a line, layers bottom first): `add(food)`, `serve()`, `orders`; `define:` and `max lines:` allowed. **Boss levels** (`random: N`, 1–8): N cases drawn afresh every Run (`drawRandom`: `{1-99}`, `{a|b}`, `{1-99}*6`; `rand()`, which tests seed through `IDEPuzzle._rand`), all of which must pass. A robot board's `?` is a gem or floor (`robotBoards`, at least one gem when ? was its only job; the boards redrawn each Run, `drawViews`); a conveyor's crate lines drawn (needs `bins:`). Where the answer depends on the draw — conveyor, scale, letters, street, stream — `solution:` (alone on a line, last; any puzzle's section) is the teacher's program, run on the same cases in the same worker run for the target (a conveyor runs it first, separately); a failing solution is said as the puzzle's fault. It is never drawn, but it is in the notes the page has. Not on launch (a new target every Run needs a formula) or the other match kinds. `test_puzzle_more.py` (node and this machine's Python: every kind's wrong answers and what they say, the refusals, the draws). **Turtle** (`match: turtle`, `target:` the program that draws the picture; a plug; Dec 2026, the teacher: "there is a lot there with drawing"): the student's program and the target's both run in the snippet worker and are drawn side by side on a grid ("Each square is 20 steps"), the student's played over a faint copy of the target. It is the editor's own `static/py/pi/turtle.py` there, with a stand-in `_pyide_pi` that writes its drawing down (`static/py/turtle_record.py`), so a puzzle's drawing can't differ from main.py's; `tools/build_pi.py` puts both in `static/turtle_src.js`, which snippets.js loads only for code that says turtle (a script, not a fetch: offline lessons are opened from disk) — **rebuild after changing turtle.py**, a test compares them. `judgeTurtle` compares the picture, never how it was made (order, direction, a side in two halves, pen width don't count; colors, fills, dots, words and background do), and names the usual slip: flipped, turned, moved, too big or small, a side too long, a line off after a wrong turn (marked red), part missing. `max lines:` and `define:` work; `random:` doesn't. The target is kept in localStorage once drawn. A Try It box or a ```` ```python run ```` box whose code draws shows its drawing too (`IDEPuzzle.turtleDrawing`). **Checks that grade a drawing** (a `tests` line, `draws 3 stairs`, or `input 5 -> draws a square`, with the program that draws it under it, `draw:` in front of each line; Python's grammar only; the same day): the card shows the picture to match (`turtleTarget`), Check my work and Check all run both programs on the recorder in the checker's Python (`_ag_drawn`, the editor's own turtle put back after) and `judgeDrawing` compares them in JavaScript; a page without puzzle.js or turtle_src.js (Check all's) loads them. main.py holds the exercise's turtle and the challenge's, so any one turtle's drawing, or a few made one after another, can be the match: **a challenge must make its own turtle**. Pressed before the challenge is written, it says the drawing isn't there yet. The program is the answer but the student's browser needs it to check, so `quiz.redact` can't drop it: `hints.hide_drawings` scrambles it into one `drawing:` line (base64: not readable by looking, not secret). Results go by label, so two levels' drawings need different names (`parse` says so). **Click kinds, no code** (Dec 2026, the teacher: for Computer Hardware and Intro to Inf Sys's HCI, Basic Technologies and IoT units — "lets build all of them"; and any class). Nothing runs: puzzle.js `CLICKS` (`parse`, `make(p, ctx)` → {el, check, reset, live}); ▶ Check says how it stands, never the answer, and the live ones (spot, bits) answer every click with Check hidden. What's placed is kept in localStorage. **steps** (`match: steps`, steps a line, `extra:`): the order puzzle with sentences for lines — nothing run, its own wording, full-width columns in the page's font. **label** (`image:` and spots `x, y -> label` in percent, or `text: a | b | c` and `piece -> label`; `extra:` labels): click a label, then its spot. **sort** (`bins:`, cards `card -> bin`): click a card, then a bin; wrong ones marked, counted. A card in `backticks` is code, in the code font without them (Dec 2026: `'It's open'` and `"It's open"` looked alike in the page's font). **spot** (a page whose problems carry `data-flaw="why"`, drawn in a shadow root with scripts, `on…` attributes and `javascript:` links taken out and a light color-scheme; or `image:` and `x, y[, r] -> why`): finds listed with their reasons, misses shown ✗. **bits** (`target: 13, "A"`, `bits: 4`, `{1-255}` with `random:`): switches with place values, the sum live, a round made moves on. **home** (events `7:00 motion = yes -> lights on` / `-> nothing`, `actions:`, `rules:`): WHEN sensor is / is above / is below value THEN action, the day played as a table and the house's devices (`judgeHome`). **blanks** (`match: blanks`; Dec 2026, the teacher: drag and drop in place of typing a blank, "good towards the beginning of the lessons when learning syntax"): `target:` is the code as it should end, each blank `[[==]]` (`[[==|is]]` either counts, the first is its tile), `extra:` tiles that belong nowhere (one that's also a right answer is refused); drawn in the editor's colors (notes.js `hiLine`, `.hi-code`) with a slot per blank, tiles shuffled under it. A tile is DRAGGED into a slot (pointer events, so a finger on a Chromebook's touch screen works — HTML drag and drop never fires for touch) or clicked, then the slot; dropped on a full slot it swaps; dragged out or clicked, it goes back. A drop within `NEAR` (32px) of a blank is in it, and a drag is heard on the window and called off if its puzzle leaves the page: its moving copy sits on `<body>`, and once stayed over every slide until a refresh (a second finger, or the slide changing mid-drag; Dec 2026). The slot is a span with role=button, never a `<button>`: the tile in it is one, and a button inside a button is invalid HTML. ▶ Check marks wrong slots ✗ and counts, never which tile goes where. A Python list of lists written `[[1, 2]]` reads as a blank: write `[ [1, 2] ]`. **The robot's key** (puzzle.js "THE ROBOT'S KEY"; Dec 2026, the teacher: "a key on the right of the page with all the robot commands"): every robot puzzle but an arrow-card one has a 🤖 Robot commands list to the right of its box (under it where the pane is too narrow), in the puzzle's language, cut to what it uses — `commands:` when it has one, a lamp's, door's, key's or coin's commands only where a board has one. **Moves are written as the class learned them**: notes.js hands puzzle.js the whole notes (`IDEPuzzle.notes`) and `robot.move("right")` wins when the lesson says it at least as often as `robot.right(`, else the puzzle's own text, else `robot.right()` — 100 Days learned only robot.move, and robot.right() read to them as wrong directions. The empty box's placeholder and "the robot didn't move" follow the same form. **Arrow cards** (`cards: yes` on a robot board): the program is a row of cards (⬆⬇⬅➡, and 🔑 💡 🚪 when the board has them), written into the box as JavaScript for the JS robot, so nothing has to load; `max lines:` counts cards. PresMaker offers the click kinds in every IDE. The samples page fills each in as a student would (`puzzle_demos.html` fill); `test_puzzle_demos_browser.py` also answers each wrong. Messages to students are in American spelling (meters, color). The snippet worker now runs ONE JOB AT A TIME (snippets.js `queue`): it sends printed lines to the job it started last, so two SQL puzzles reading their tables at once swapped their output. The snippet worker's time limit now starts when the code itself starts (a `started` message after its imports are fetched; `LOAD_LIMIT` 60 s for the fetch): pandas and matplotlib took seconds to fetch the first time, and that counted against the program. Numpy, pandas and matplotlib.pyplot are also IMPORTED in that phase when the code imports them (`PRELOAD`): on the live site `import pandas` took 6.7 s and pyplot 3+ s, so a chart puzzle ran out of its 10 s before reaching the student's first line. Paste and drop are allowed in its box (the teacher's choice; a Try It box refuses them). **Its box has the editor's colors and automatic indenting too** (code_box.js, as a Try It box's; Dec 2026, the teacher), in the puzzle's mode (a JavaScript puzzle or page match is a page, PHP and SQL theirs, else Python), its own placeholder kept; only a typed-in box (cards, order, click and trace kinds hide it). The samples page loads CodeMirror for it. `test_puzzle.py` types into one key by key. Practice only: nothing posted or graded. With `locked: yes` an unsolved puzzle holds its slide and ▶ Play (notes.js `UNSOLVED`, `PUZZLE_FENCE`); solving sends `ide-checks`. What's typed and that it was solved are kept in localStorage. Loaded beside snippets.js on the editor, all three live pages (Python, web, Flask: puzzles run in the student's own browser, nothing comes down the poll), a lesson's pages, notes_present, the help page and PresMaker (its preview runs them). `test_puzzle.py` (node and Chrome), `test_puzzle_live_browser.py` (every kind on the live page its IDE's class gets). **The teacher's samples page** (`/teacher/puzzles`, Puzzles in the site bar; `puzzle_demos.py`, `puzzle_demos.html`; Dec 2026, the teacher: "make a page where i can demo a sample all of the puzzles. just a teacher page"): one working puzzle of every kind, grouped by topic, each with what it's for, its markdown (Copy) and **✓ Fill in an answer**, which answers it as a student would — typed and run, lines clicked in order, a trace's table filled, input() questions answered slowly enough to watch — to show it solved in class. Teachers only (a page of answers); it loads php.js so the PHP sample runs. `test_puzzle_demos_browser.py` (Chrome) presses every answer and fails on one that doesn't solve its puzzle, and on a kind in puzzle.js's `MATCHES` with no sample. **Puzzle progress** (`/teacher/<slug>/puzzles`, 🧩 Puzzle progress on the assignment's page when its notes have puzzles; `PuzzleProgress`, PyIDE's own table; Dec 2026, the teacher picked it from a list: puzzles kept their state in each browser only, so walking the room nobody could tell who was stuck): every Run and every solve on a signed-in student's assignment, lesson or live page is posted (puzzle.js `report` → snippets.js `puzzleProgress`, which knows the assignment from `configure`; nowhere else posts), ONE AFTER ANOTHER — sent together, a solve landed before its own run and was kept as one run fewer; the server counts runs and keeps the first solve and how many runs it took, each one UPDATE so two workers can't lose a count. The teacher's page has a row per roster student (never-signed-in ones too, and anyone else who tried) and a column per puzzle, headed by the heading it sits under: ✓ and the runs it took, runs so far, red at 5+ unsolved (stuck), Stuck first, refreshed every 10 s. Practice only: no grade, no XP; teachers are recorded nowhere. **A puzzle is named by puzzle.js's `hash` of its text, worked out on the server from the notes (`puzzle_key`, `_puzzles_in`: the fence's indent taken off as marked does)** — the two must agree to the character or every post is refused as a puzzle that isn't there and the page stays empty, silently; `test_puzzle_progress.py` (Chrome) draws every real lesson in ~/markdownNotes as a student's page gets it and compares the keys (`data-puzzle-key`). **Puzzle hints** (`hint:` lines in a ```` ```puzzle ````, above its `code:`/`target:` lines — under a section a line is that section's; puzzle.js `hintOffer`; Dec 2026, from the same list): 💡 Hint appears only after `HINT_AFTER` (2) runs that didn't solve it (at the start it would be read instead of thinking), one hint a press, only the newest shown ("Hint 1 of 2: …"), gone once solved this visit or all are open; what's opened is kept in localStorage and each is posted (💡n on the teacher's cell). Free: puzzles are practice. No lesson had `hint:` in a puzzle before, so nothing changed for an existing one. PresMaker's robot puzzle starts with two. `test_puzzle_progress.py`.

**Lesson formats** (`lesson_formats.py`, `/teacher/formats`, Formats in the teacher's bar, `ClassFormat` — PyIDE's own table; Dec 2026, the teacher: one version number for every class "seemed to lost meaning"). Each family of classes has one NAMED format (Intro v23 — Intro to Programming, Web Design 1 and, since 2026-12-31, Intro to Inf Sys with its easy mode; Advanced v23ADV; Hardware v21; Not tracked). A class picked into a format since taken away is on its guess again, its recipe in ~/markdownNotes/CLAUDE.md §3 "Formats by class"; each class is set to one (guessed from its name until picked, `lesson_formats.guess`). The page lists a class's tutorials in its page's order, with their unit: on its format (the title ends with the format's tag, `tag_of`: ` v23ADV` is not ` v23`), older (another tag), or no tag (quizzes, projects, lessons from before tags); archived and tutorial-less rows are left out. It reads titles only. Changing a format is FORMATS here and the recipe there, together. `test_formats.py`.

**The answer key** (`answer_key.py`, `/teacher/<slug>/key`, 🔑 Answer key on the assignment's page; Dec 2026, the teacher: answers to the puzzles and exercises of the classes he knows least — Web Design 2 PHP and Flask, Intro to Inf Sys Python, Hardware). Slide by slide, everything in the notes that has an answer: a question with its right choice or `answer:` lines, a prediction (a pick's `# answer:`, else ▶ Show the output, run in the teacher's browser by snippets.js — the server runs nothing), a Try It step's code (its hints' `code:` lines), a click puzzle as written (its answer is in it), and **a ```` ```solution ```` block**: the teacher's own working answer to whatever block is right above it — an exercise or challenge level's tests, or a code puzzle. Where none is written, the page lists it at the top and shows the level's hint code instead. A solution block is **never drawn on a slide** (notes.js removes it, the teacher's own too) and **is out of every copy a student gets** (`quiz.redact` calls `answer_key.strip`, which also takes the blank line before it, so a student's copy is byte for byte what it was; test_quiz.py's leak checks look for NARWHAL). It is not a puzzle's `solution:` SECTION (puzzle.js's, for a `random:` puzzle's cases, inside the puzzle fence), which is unrelated. The assignment's own teacher only (a page of every answer). Write each solution as the lines a student adds (an exercise's goes after the starter's code) and run it against its block's tests before saving. `test_answer_key.py` (Chrome too).

**Lecture slides, for self-paced work** (notes.js `:::lecture`, `:::say`; Dec 2026, the teacher: students should "progress on their own … a modified teacher lecture … that teaches them the content" before each tutorial page, "that way i can just go around and help them"). A slide whose first line is `:::lecture` is the teacher's lecture for what comes next (`.is-lecture` on the slide body: a 📺 Lecture band and bigger words); `:::say` … `:::` is what the teacher would say, drawn as a caption with a 🔊 that reads it aloud with the browser's own voice (`speechSynthesis`; silent where there is none). **🔊 Read to me** in the slide bar (kept in localStorage `pyide-read-aloud`) reads each caption as its slide is come to, or, with `animate:`, as its part plays; turning a slide stops the reading (`hush`). Only on a student's own reading (`slideView` `opts.animate`: the editor, a lesson's link) — never live or on the teacher's screen, where the teacher is the voice. **Lecture slides are never hidden**: the class and the teacher count the same slides (live pins by number), so live, the teacher presents them or moves past. Lessons put a lecture slide (from the lesson's teacher deck, or a concept slide made into one) before the practice it teaches. `test_lecture_browser.py` (Chrome; speech replaced by a recorder). **Scenes** (```` ```scene ````, notes.js `enhanceScenes`; the same day, the teacher: "i don't care about the story aspect and I don't even want speaking i just want cloud boxes and talk boxes above the characters heads, with animation code being typed to explain a concept") are what lecture slides use now, in place of `:::say`: a stage with a board on top and the cast on a floor under it (the robot always on the left; a student on the right, drawn in SVG by `actorSvg`, art to be swapped for the teacher's later). Beats, one a line: `Name: words` (a talk box over them; they bob), `Name thinks: words` (a thought cloud), `code: …` (typed onto the board), `board: …` (words written the same way, for classes that don't program), `output: …` (under the code), `clear`. ▶ Play / ⏸ Pause, ↺ Replay, ⏭ Skip to the end; played through or skipped, `locked: yes` lets them on (`data-seen`, slideView `UNWATCHED`). A line it can't read is said under the stage. No sound. **The cast is the teacher's Gemini art** (`static/scene/<who>-<pose>.webp`: robo talk/point/think/happy, ava talk/think/confused/happy, sam talk/think/confused/happy; cut out of Gemini's white or painted-checkerboard background by `tools/build_scene_art.py`, which names each source file): a talk box is the talking pose, a thought cloud the thinking one (the nearest a character has: `SCENE_NEAR`), Robo points while the board is written on, everyone is happy at the end; `Ava (confused): …` asks for a pose; a name with no pictures (or where they can't load, PresMaker's copy) is drawn by `actorSvg`. **Every talk box and thought cloud waits for a click** (Dec 2026, the teacher: "a mandatory click before saying the next line"): ▶ Play becomes a pulsing **Next ▶**, and a click on the stage does the same; code types and output appears on their own between. **⏭ Skip is the teacher's only** (the slide viewer marks a skippable reading `data-skippable`; the teacher: "kids can skip the movie now, we don't want to allow that"); ⏸ mid-line and ▶ finish that line (`pendingType`; it was left cut off). **The board's `code:` lines are colored as the editor colors them** (notes.js `hiLine`/`sceneLang`: a small tokenizer, Python, JavaScript with `${…}` as code, HTML, and SQL — its pane is query.sql; SQL is tried before JavaScript, whose `;` rule had made a SELECT script.js; material-darker's colors; colored as it types; Dec 2026, the teacher). **A Python scene on a Flask page calls its board `app.py`** (`ide-flaskide` on the body: the Flask editor and live page; Dec 2026), and `from flask import …` is Python, never SQL's FROM (it made the board query.sql). **A PHP scene's board is `index.php`** (Dec 2026, Web Design 2's v21 PHP lessons; `sceneLang` "php": `<?php`, `<?=`, a `$variable` or `echo`, read before JavaScript, whose `;` rule had made it script.js): a line with its tags on it is colored in pieces (`hiPhpMixed`: the HTML around the tags as HTML, the code between them as PHP, a `$variable` as a property), so `<?= $name ?>` isn't one odd tag. **Students stand taller than Robo** (`.is-student`, 205px to his 160). **The stage is a room** (a wall, a baseboard, a floor: `--scene-wall`, `--scene-ground` on `.scene-stage`, a room per slide theme, space and arcade drawn whole); the teacher's Gemini rooms cover it (`--scene-art`, `static/scene/bg-<theme>.webp`: classroom for notes with no theme, arcade, space, fall, winter, christmas; a theme without one keeps its drawn room). **The cast is eight**: Robo, Ava, Sam, and since Dec 2026 Maya, Leo, Priya, Kai and Lily (`SCENE_POSES`; their Gemini art came as 2×2 grids of the four poses, cut by `build_scene_art.py`'s `GRIDS`, which keeps only the figure's band so a sliver of the next pose can't shrink it); `test_scene_browser.py` fails on a cast member or room without its file. **Tied words** (notes.js `tie`; Dec 2026, the teacher: "make both toDenver in the code and toDenver in the speech/thinking bubble pop at the same time"): text in `backticks` in a talk box or thought cloud that is also on the board (a code:, output: or board: line, exact, capitals included) is lit in both places, popping at the same moment, while that bubble is up; across the colored code's spans; backticked text not on the board does nothing. **The editor split** (notes.js `split`; Dec 2026, the teacher: a typed answer looked like output, and what went into a file wasn't shown): a scene with code AND output, `input:`, or a file is laid out like the editor — the code on the left as main.py, on the right a terminal (printed lines light, an error red) and each file a sheet of plain paper. `input: Rex` is what the student types, on the end of the last output line (the prompt) in green with ⏎; `file team.txt: Rex` writes a line on that file's sheet (made the first time), `wipe team.txt` is "w" starting it over, `read team.txt` (or `read team.txt: Rex`) lights what a read takes; parsed before a character's line, or `file team.txt: …` would be someone talking. Code in the split never wraps (the teacher: kids won't like a line running onto the next): the code pane is its longest line wide, the words shrink with the stage (`cqi`) and only a scene too narrow even then scrolls sideways; stacked under 520px; on full-screen reading slides (`body.notes-wide`) a split scene leaves the 76ch column, up to 1150px. A scene of code alone or `board:` words keeps the one board. **Guesses** (`guess: What will this print?`, then `- [ ]`/`- [x]` choices or `answer:` lines, and `hint:` lines; notes.js `ask`; Dec 2026, the teacher picked "students answer during the scene" from a list of ways to make learning stick): the scene stops with the question in a panel under the stage (over it would hide the board), everyone thinking, no Play; a wrong pick is crossed out and the next hint shown, never the answer; right, it says ✓ Right! and plays on by itself, usually to the `output:` that shows it. Typed answers: ends and runs of spaces don't count, capitals do. It holds until right, so `locked:`'s "watched" still means watched; ⏭ Skip passes guesses by. Lines under a guess are its own only there (elsewhere `answer:` is still a character talking); a guess with no right choice or answer is said under the stage, never a scene that holds for good. **Film lines** (Dec 2026, the teacher, shown a NINJIO episode: "can we make our scripts more movie like?"): `zoom: board` (the code pane in a split), `zoom: output` or `zoom: Ava` pushes the camera in (`.scene-cam`, one transform; the code or output is framed on its TEXT, never cropped: the board is the stage's whole width, so framing the box left no zoom at all, and a first version that let close-ups crop the sides cut Day 3A's AttributeError off mid-word), `wide` pulls back, and a line by someone the camera isn't on pulls back by itself so no bubble is off the frame; the camera follows the board as it grows and the scene always ends wide. **It frames what is still to come too** (notes.js `aim`, hidden probe lines for the code and output up to the next clear, zoom: or wide; Dec 2026, the teacher: "the zoom feature … is cutting off the code", Web Design 1's review): framed on what was typed so far, a zoom: after a clear or a short `<body>` pushed in tight and the long line typed next ran off the frame. A scene squeezed beside the editor can still be narrower than a long line at its smallest font; that pane scrolls sideways, as before. `test_scene_zoom_browser.py`. `card: Two hours earlier…` is a black title card (held long enough to read; with reduced motion it waits for Next ▶ as a line does). `room: arcade` cuts (a black flash) to one of the rooms with a picture (`SCENE_ROOMS`). `enter: Leo` / `exit: Leo` walks someone on or off; whoever's first beat is enter: starts off the stage, and someone who talks while off walks on. `Ava (shocked): …` jolts the figure (the confused picture). Black letterbox bars while it rolls. A zoom on no one in the scene or an unknown room is said under the stage. All parsed before a character's line (`zoom: board` was a character named Zoom). Skip shows the end wide, no cards. **A guess sits ON the stage** (Dec 2026, the teacher: with zoom, "the kids have to scroll to see the question"): over the floor, the board in sight above it; the camera frames the code in what's left above the panel; and the page scrolls just enough (`nearest`) to show it, since on a Chromebook the stage alone is taller than what's under the heading. **The code pane is its full width from the start** (the teacher: it grew as the text was typed): a hidden `.scene-code-sizer` holds the scene's longest code: line (drawn from `data-w` by ::before, so the board's text is only what's typed), put back whenever the code is cleared. `test_scene_browser.py` (Chrome; the student at 1366×650).

**A lesson's Student preview** (lesson.html `teacher_preview`, lesson.js; Dec 2026, the teacher: a Hardware lesson couldn't "skip to a specific slide like i do in the programming lessons") has Go to slide, 🔓 Locks off and Exit preview, as a coding lesson's preview does: picking a slide turns `animate` and `locked` off (`free`) and goes there. The assignment page's 👁 Student preview is there for lessons too. On a wide screen a lesson's parts are a centered column (`.lesson-body > *`); ▶ Play more and its line are put in it too (they sat at the far left). `test_preview_browser.py`, `test_lecture_browser.py`.

**A guess before a Try It step** (```` ```guess ````, v21 lessons; notes.js `enhanceGuesses`, `gateGuesses`; Dec 2026, the teacher: "have the students guess the output like we do in the scripts, no penalty for missing"). In the step's `:::pop`, after the code and before "It should print …", written as a scene's guess is (a question, `- [ ]`/`- [x]` choices or `answer:`, `hint:`) and drawn by the same `guessPanel`. Until it's right the rest of the pop is hidden (`.guess-wait`), and so are the next Try It box's check, ▶ Run and output (the card lists "prints True", and Run would show it) — **but the box itself shows the code so far, read only** (`holdStep`, `.guess-hold`; Dec 2026, the teacher: Web 1's guess asked about an `#id` from the step before, and with the box hidden nobody could see it). A box with nothing before it is hidden whole. Worked out over the whole page in order, because a slide played a part at a time draws the two in separate renders. `locked:` holds for it (`UNGUESSED`). Nothing is posted or graded; that it was right is kept in localStorage, keyed by the step's words too, as two steps can ask the same True or False. No right choice: said on the slide, and holds nobody. It's on the answer key as "Guess". `test_try_slide_browser.py`.

**Reading slides fill the screen** (notes.js slideView `wide`, app.js `ide-notes-wide`, `body.notes-wide`; Nov 2026, the teacher: "make the notes take up the whole screen until the warmup slide is reached ... this will allow us to increase font sizes"). A slide before the first slide with work in main.py — a tests card that grades it (plain, `exercise`, `bonus`; not `try`, which is typed on the slide) or a `:::pop editor` step — hides the editor and output and shows the notes alone at 21px, centred; from that slide on, the usual three panes — except a later slide with work or teaching of its own and none in main.py (a Try It, puzzle, prediction, question, lecture or scene: `ownWork`), which is wide again (Dec 2026, the teacher: v23's Coding Exercise 1 comes halfway, and Step 3 after it stayed split); a slide of plain words there keeps the editor, as it may be an exercise's directions going on. Notes with no such slide — no warm-up, exercise or challenge — are reading to the end, every slide wide, when the slides hold work of their own: a ```` ```quiz ````, a Try It, a puzzle or a prediction (`ON_SLIDE`; Dec 2026: a review with only Try Its, then an Inf Sys quiz of questions only, lost full screen). Slides of instructions only keep the editor: the teacher gives assignments for main.py with no tests, and wide would hide it for good. Notes with no `---` aren't slides, so a project's README never hides the editor; nor is a first slide that is work wide. In the student's own editor (never authoring or teaching live) and on the class's live page (live.js, Nov 2026: the class sees only the teacher's slide, their editor and the teacher's code coming back with the warm-up; both editors refreshed). And on a web or Flask lesson's live page (web/live.js, flask/live.js). The editor is refreshed when it comes back: CodeMirror draws nothing while hidden. `test_notes_wide_browser.py`.

**Student preview** (`/teacher/<slug>/preview`, `student_preview` in app.py; 👁 Student preview beside Edit project on the assignment's page; Nov 2026, the teacher's request). The page a student gets, from the start, every time: starter, notes redacted (keys and hints out), not authoring, not the teacher (no Save, Share, Go live, Publish; a Turn in that does nothing), lock, pop-ups and hint panel on. Saves nothing: no draft is made, and the server already records nothing a teacher does (answers, checks, hints, XP). **Its localStorage is in memory** (a shim before any other script in index.html), so slides, predictions and typing start fresh and the teacher's own storage is never read or written. A bar on top: Level (a v11 lesson's boxes, `?level=`, through `setQuizContext`'s `previewLevel`; changing it keeps the place — the in-memory storage and the slide go over the reload in sessionStorage, once, `PyIDEPreviewCarry`; it went back to the start, Nov 2026), ↺ Start over, Exit preview (back to the assignment). **Go to slide ▾** (app.js `previewJump`; Nov 2026, the teacher: "i need a way to just preview the game as a student without completing the whole lesson") lists every slide by its heading; picking one turns the locks off and shows every slide whole (`previewFree`: `locked:` and `animate:` both off, "🔓 Locks off" in the bar) and goes there — the notes are shown again so the viewer drops its lock and its Play. It's carried over a Level change with the rest; ↺ Start over puts the locks back. A lesson, lab or discussion goes to its own `?preview=1` view. `test_preview_browser.py`.

**Check my work happens in the notes** (`static/checks_in_notes.js`, the
same file in all three). A ```` ```tests ```` block is a card: each test a
line, ✓ or ✗ with why, and its own ✔ Check my work wherever the page has
registered a runner (`IDENotesChecks.setRunner` — the editor and the live
page; a lesson or class page has none, so its card is the plain list). The
card's button is the only Check my work: the one at the top of the editor
and the live page was taken out (Oct 2026) so students check beside the
step, and `test_checks_in_notes.py` fails if a page grows one back. Every
test runs
each time, never one card's, so the result kept for the teacher stays the
whole check. With **`locked: yes`** as a header line of the notes (beside
`theme:`/`animate:`, notes.js `takeHeader`), a slide with a card holds the
next slide until every check on it passes, and a slide with a ```` ```python predict ```` example holds it until the prediction is RIGHT (`data-predicted`, set by snippets.js; predicting was skipped otherwise, straight to the typing). A ```` ```cards ```` slide (Words to Know) holds it until every card has been turned over once (`data-seen`; students skipped the words unread). With `animate:`, ▶ Play more sits at the BOTTOM of what's played (`placeMore`), the next-slide arrow plays the next part too while there is one, and whichever is next to press pulses (`.is-ready`; still for reduced motion): students missed Play in the bar above the slide and pressed the greyed arrow. A played part holding a card or prediction holds ▶ Play the same way (students pressed Play past every "Type this"), and a card passed halfway doesn't open the slide while parts are still to play — in the student's own editor
and a lesson's assignment link (slideView's `locked` option), never the teacher's editor preview, live or a view-only link. A
slide once passed stays open in that browser (`pyide-unlocked:<key>`).
`test_checks_in_notes.py` (the same in all three) runs the card and the
lock in node on a small fake DOM.

**A quiz** (`quiz: yes` as a header line, beside `theme:`/`animate:`/`locked:`; Nov 2026, the teacher's request: "i don't want them to know if they pass the code tests or get the questions correct"). Everything is kept and marked as before; a student is told only that it was. The reply to an answer is all their page knows, so the SERVER leaves right/wrong out (`_answer_reply(..., hidden)`, on `/api/quiz/answer` and `/mine`, long responses' marks too) — `_is_quiz(item)` reads the notes file's header with `quiz.is_quiz`, which must read it exactly as notes.js's `takeHeader` (`test_quiz_mode.py` runs both on the same headers). Tests cards are the browser's: notes.js tells checks_in_notes.js (`setQuiz`) and the card shows no ✓/✗, no reasons, no count, and never `data-passed` — so the lock, the bubble and the live step count can't say it either — only "Checked" (`data-checked`, set on the card whose button was pressed; the bubble moves on by that, and says "✓ Checked"). The teacher's own editor (authoring or live) sees the marks (`IDENotesChecks.reveal`). No XP that would tell: none for a right answer, a passing self-check or full marks at the answer (`_quiz_xp(quiet)`, `/api/tests/self`); the all-answered bonus still pays. My work and the class page leave a quiz's earned points out of the student's grade. `locked: yes` is off in a quiz. Predictions are untouched. `test_quiz_mode.py` (server), `test_checks_in_notes.py` (card, lock, bubble), `test_editor_tips_browser.py` (Chrome).

**Levels (v11 lessons)** (`notes.js` "levels", `checks_in_notes.js`, `autograde.js` `forLevels`, "Levels" in `app.py`; Nov 2026, the teacher's request). An exercise and its ★ Challenge are written three times — Easy (the v10wb blanks), Medium (fewer hints, bigger blanks), Master (write it yourself) — in `:::level easy` … `:::end` boxes (`:::level challenge easy` for the challenge), **each with its own variables, values and tests** (```` ```tests exercise easy ````, ```` ```tests bonus master ````; the teacher: "or they will just copy from a neighbor"). **The teacher sets each student's level behind the scenes** in the class's gradebook (or Level details): one level for the exercise and the challenge, Easy until set (`LevelSuggestion.level` by roster row; the teacher: "i shouldn't show or allow students to pick their level ... let me just do this behind the scenes and I'll judge based on their scores in the gradebook whether to increase their level"). Students see only their level's boxes and nothing about levels — no choice slide, no suggestion; the page asks `/api/level/<slug>` and keeps the boxes hidden until it answers; signed out is Easy. A lesson's old ```` ```level ```` block draws nothing. The challenge never uses the exercise's variables. Check my work runs only the shown level's tests (`forLevels`), and another level's hidden card never holds a slide. The exercise counts at the student's level, **in full at every level** (2026-11-20, the teacher: "all levels count as 100% ... I'm just differentiating instruction"; the old Easy 80% / Medium 88% scaling is gone, and results kept from it were scored again once, `_rescore_levels`), out of one level's worth (`autograde.possible`); ```` ```tests bonus ```` adds points on top, never part of what it's out of, never holds a slide, shows no ✗ until something on it passes, and passing it pays `CHALLENGE_XP` once (25/40/60 by level). Kept results are rescored when the teacher changes a level (`_rescore`); which test is which part and level comes from the notes on the server. Where the teacher is looking (no assignment on the page: their editor, the library, PresMaker) a small "Teacher view" bar over each group of boxes switches levels; nothing is saved. A `^` pause next to a level box once glued itself to the box's marker and left `%%LEVELEND%%` on the slide (`pauseLines` skips `%%LEVEL` as it does `%%POP`). `LevelPick`, `LevelSetting` and `LevelSuggestion.locked` are left from the first version (students choosing) and unused. Python's grammar, the web's (`autograde_web.py`, `web/autograde.js`, `runners/web.js`, `web/live.js`) and FlaskIDE's for Flask, SQL and PHP (`autograde_flask.py`, `flask/autograde.js`, `runners/flask.js`, `flask/live.js`; Nov 2026, the teacher: "make sure we can use difficulty levels for the sql, flask and php lessons" — before, `tests exercise easy` wasn't a tests block there at all). A SQL check (`returns N rows`, `result contains X`) passes on ANY query's result in query.sql, not only the last: a lesson's Try It, warm-up and exercise each add a query with their own values, and last-only failed every earlier step at Check all. `test_levels.py` (server), `test_levels_browser.py` (Chrome).

**The gradebook** ("Gradebook" in `app.py`; `gradebook.html`, `grades_student.html`; Nov 2026, the teacher's request). Gradebook on the class page (`/teacher/class/<id>/gradebook`): the roster down the side (and anyone else with work in the class), every assignment students can see across the top, oldest first, each column's Skyward category (`SKYWARD_CATEGORIES`) and due date set in its header (`AssignmentGrade`, PyIDE's own table — the assignment page's Download for Skyward reads and saves the same), and each row's average; students' v11 levels are on the separate **Levels** page (the teacher: the gradebook "looks too cluttered" with them). **Hide** on a column (`GradebookHidden`, its own table because a column can't be added to a deployed one by create_all) takes an assignment the teacher won't grade out of the gradebook, the averages, the Skyward file and the students' own grades; it's listed in a closed pane (`<details>`) at the bottom of the page, with Show. **A due date** is the one set in the column, else the day the assignment was shown to the class (`_due_from_today`, when the class page's Show un-hides it — the teacher: "the assignment due date should be the date i show it in the classroom"), else, for one shown before that was kept, the day it was made. **Each cell is a box**: the number typed is the TOTAL (the cell's own number), so the teacher's score is set to it minus what the questions and checked tests earned (`class_gradebook_score`); empty takes the teacher's score back; a student with nothing turned in gets a submission with no snapshot, so missing work can be given a 0. **Tests not checked yet**: a cell whose turned-in code the teacher's Check all hasn't run (or ran before the last turn-in) shows ⟳ with the points pending (students see "tests not graded yet") — the teacher took 6 of 26 for a wrong score when the 20 test points were simply unchecked; a column with tests has **Check all**, which opens the assignment page in a small window with `?checkall=1`: it runs its own Check all, posts `pyide-checked` to the gradebook and closes, and the gradebook reloads. `test_gradebook_browser.py` (Chrome; Python from the CDN). The teacher's choices: **weighted categories** (`CategoryWeight`, percent; no weights yet = total points), **missing work counts 0**, hidden assignments don't count until shown, and one with no category is shown but not counted (marked). A score is `_total(score, _earned)` like every other total; Out of empty = its questions' and tests' points (`_auto_out_of`). Students get their own row only (`/class/<id>/grades`, "My grades" on their class page). **Export new to Skyward** makes one file (skyward_file's seven columns; missing as 0 unless unticked) of the counted assignments with a category and a due date that were **never sent before**: Skyward's "Import Scores and Create Assignments" makes a NEW assignment every time, so exporting everything again duplicated the teacher's whole Skyward gradebook. What was sent, and its scores, is `SkywardSent` (the assignment page's Download for Skyward records there too); a column says "✓ In Skyward" with Send again, and a score changed since is marked △ with what was sent, for the teacher to type in (the teacher's choice over update files); clicking the △ once it's typed in clears it (`updated: true` on `/skyward/mark`, that student's or the column's "△ All typed into Skyward"), recording today's score — worked out on the server — as what Skyward has. Mark all as already in Skyward counts every column as sent, for what was imported before this. `test_gradebook.py`.

**The editor's guide bubble** (`:::pop editor`, Nov 2026, the teacher's request for v10 lessons). A `:::pop editor` box shows on the slide as any pop does, and its words also show in a bubble in the student's editor, under their last line with code, while it's the step they're on: the first such box on the slide whose next tests card hasn't passed (notes.js `editorTip`, sent as an `ide-editor-tip` event; `static/editor_tip.js` draws it as a CodeMirror widget). Where the bubble is drawn the step is said ONLY there (the teacher: students were looking in two places): the slide hides `.to-editor` boxes and the tests card after each (`.for-editor`; `.editor-tips-on`) and keeps the explanations — the card stays in the page, as the lock and the bubble's check read it, and a held slide says "Finish the step in your editor"; the bubble has the code on a line of its own, never wrapped, and its own ✔ Check my work (the card's check; "Not yet." with each failing line's reason when it fails). It turns ✓ and goes when that check passes. A paragraph saying "should print" (and a ```text block right after it) is drawn big, bold and purple (`markExpect`; the teacher: students weren't paying attention to it). Clicks go through it, except its button. It sits one line lower than the last code line (`defaultTextHeight`), so the line to type on stays in sight. A new step's bubble is scrolled into sight whole (the editor, then the window), and the editor gets room below its last line for it (padding on `.CodeMirror-lines`): a widget isn't in CodeMirror's height, so a bubble under the last line was cut off until a student pressed Enter a few times (Nov 2026). The code to type (`code` alone in a paragraph, or a ```python block) is drawn as a little read-only CodeMirror in the student's own mode and theme (`codeBlocks`); it sits inside their editor, so `.editor-wrap .CodeMirror`'s fill-the-pane rule has to be undone for it (a one-line block came out 88px tall). Boxes checked by the SAME card are one step, said together (a coding exercise's directions); a box with no card after it (a challenge) has no button. **Copy to editor** (notes.js `copyButtons`, `PyIDEEditorTip.insertCode`; Nov 2026, the teacher's request, "especially in the web design class"): under code with `_____` blanks in an EASY or MEDIUM level box (Medium added at the teacher's request), a button puts that code, blanks and all, into the file the step names before it (`index.html`, else the open file), under the last line with code (inside `<body>`, indented, for a page), cursor on the first blank; pressed twice, it isn't put in twice. PHP code into a page with a `<main>` goes at the END of `<main>` (`insertCode`'s `php`, Dec 2026): the Level Up Games pages have a `<footer>` after it, and above `</body>` put the exercise's box under the footer; a page whose `</main>` is in an included footer (Day 7 on) gets it above its `<?php include 'includes/footer.php'; ?>` line. A piece that goes INSIDE code already there (a variable in the PHP at the top, a badge inside a loop) is fenced ```` ```php inside ```` (any language: `runFences` makes it `php-inside`) and gets no button: at the end of the page it would print as text. A step that names a page or a folder's file the project doesn't have yet ("Make a new file, `includes/footer.php`") says "Make includes/footer.php first" (app.js) instead of putting it in the open file. Never Master, who writes it from the jobs in words. Code with blanks OUTSIDE any box gets the button too, in any notes (notes.js `COPY_BLANK`): a quiz's coding question (Nov 2026, exam questions with blanks had to be retyped) and a lesson's warm-up (Nov 2026, the teacher expected it on Inf Sys Day 6's); only a Master box never has one, and a question in words has no blanks and so no button. A blank is three or more underscores — warm-ups were written `___`, and only `_____` used to count; the copier selects the whole blank. Only where the page registered a copier (`setCopier`: the student's own editor — app.js, never while authoring or teaching live — and the class's live page, `live.js` and `web/live.js`, into `mine`, never the mirror), so nowhere it would do nothing. On the live page it's a third writer into the student's editor beside `insertSnippet` and the sprites, and still not the teacher's code: it copies the notes' own exercise. **Check my work also runs the program** (app.js `runAfterCheck`, live.js `runLiveChecks`), as Run would, after the checks: students passed without ever seeing their code run (the teacher, Nov 2026). The teacher's preview and projector still show the step on the slide. In the student's own editor (app.js, `editorTips`, never while authoring or live-teaching) and on the class's live page in their own editor, never the teacher's mirror (live.js, and a web lesson's `static/web/live.js`, Nov 2026, for Web Design 1's v10 lessons; Flask's live page not yet). In a web page the bubble goes under the last line INSIDE `<body>` (the starter's comment, then what they type under it), not under `</html>`. PresMaker's teacher view reads `:::pop editor` as a plain pop (`~/presMaker/web/teacher.js`, synced), and its Insert ▾ has **Editor pop-up** (a whole step with a real check, or the selection wrapped; `test_presmaker_insert.py`). `test_editor_tips_browser.py` (node and Chrome) drives both pages; `test_reveal.py` the marker.

**Predictions** (```` ```python predict ````, `buildPredict` in `snippets.js`, the same file in all three). The student types every line the code will print and must get it right (Nov 2026: any guess used to run it, and Enter ran a two-line guess after one line). A wrong guess never shows the output, which would be copied: each line is marked ✓/✗ and the next `# hint:` comment comes out (hints are taken out of the code shown and run). The code is read only until it's right, or a student edits it to `print("x")` and predicts `x`. **The code is in the editor's colors** (snippets.js `colorCode`, code_box.js's CodeMirror, as a Try It box; a pick's html too; Dec 2026, the teacher): the textarea stays the truth, `lock` sets read only on both; where code_box.js or CodeMirror isn't loaded, the plain textarea. Capitals count; extra spaces and blank lines don't. An example that stops with an error holds nobody. Teacher pages (`configure({teacher: true})`, or PresMaker's `window.PM`) get Show the output. Right on the first try posts `/api/predict/xp`: `xp.PREDICT_XP` once per block per student, only for a block in that assignment's notes (`xp.predict_keys`; `xp.predict_code` must read a block as `splitHints` does). Tries are kept in localStorage so a reload doesn't make a later try the first; a faked claim takes the small XP once per block. An ```` ```html predict ```` block with `# choice:` and `# answer:` lines is a **pick** (`buildPick`, Nov 2026, for WebIDE's lessons): the student picks what the page will show, the same rules (wrong is ✗ plus a hint, the answer never shown, the page appears once right, `data-predicted`); without choices it's the plain html run box it always was. With **`# show: page`** (Nov 2026, Intro to Information Systems, the teacher's choice) the page is shown from the start in a little browser window and the code never is: those lessons ask about a screen (useful or usable?), not tags. The box asks "Which one is this?", Check my answer; the line is taken out like the others (`xp._PICK_LINE` too), so the block's key is unchanged. The frame sizes itself from a line added to the page (`FIT_SCRIPT`). **`# ask:`** sets the box's question in place of "Which one is this?" (Nov 2026, the teacher's catch: once the page was shown, picks written to be predicted from the tags — "two buttons that both say OK" — were answered by looking, and the real question, what's wrong with it or is it UI or UX, was never asked); taken out like the other lines (`xp._PICK_LINE` too). `xp.pick_code` must read it as `splitPick` does. `test_predict.py`.

**The token shop** ("The token shop" in `app.py`; `accounts.ShopItem`,
`ShopRequest`; `/teacher/shop`). What tokens buy: one shop per teacher,
shared by their classes and all three editors (tokens are), stocked from
`xp.SHOP_STARTER` the first time it's opened — only then, so a teacher who
empties the shelf isn't restocked; items are taken off the shelf, never
deleted. A student asks from their home page; the request HOLDS its tokens
(`_tokens_free` = earned − used − held), so they can't ask for more than
they have. The teacher answers on the class's XP & tokens page: Approve
spends the tokens in one UPDATE conditional on them still being there,
Decline spends nothing. `test_shop.py` is the same file in all three.

**Editor themes** (`xp.EDITOR_THEMES`; the end of `style.css`). Looks
beyond light/dark: some free from a level (high contrast from level 1, for
whoever needs it), the rest sold in the teacher's shop as items with a
`theme` — bought at once, no request, since they only change the buyer's
own screen; owned for good (`users.themes_owned`). The chosen one
(`users.editor_theme`) is checked by `_user_theme` on every page and put on
`<html>` by each page's head script before the first paint, so a theme that
stops being theirs stops showing. Each theme is a `[data-theme]` block, a
`.cm-s-pyide-<id>` CodeMirror theme and a shop swatch, generated from one
palette; `test_editor_themes.py` (the same in all three) fails on a theme
missing any of them, since a missing block sells a theme that does nothing.

**The tutorial library is the ONLY place notes are edited** (`library.py`,
`templates/library.html`, `library_edit.html`, `static/library.js`,
`library.css` — the same files in all three; `library.py` and `accounts.py`
in GameIDE too). A tutorial (`accounts.LibraryItem`, table `library_items`)
is kept once and linked to any number of assignments
(`Assignment.tutorial_id`), so Period 2's and Period 5's copies can't drift
apart. **Write-through, not read-through:** saving a tutorial writes its text
into every linked assignment's notes file (`_write_notes`: `_notes_name`,
then `_store_quiz_keys`), so every exit to a student still reads
`Assignment.files` and redacts as it always did. Nothing else writes notes,
by the teacher's choice, to avoid collisions: the assignment page has a
read-only Tutorial box (Edit in library / Use another / Unlink), the lesson
page's notes are read only (`LESSON_T.readOnly`; `save_lesson` saves the
title only), and `update_assignment` keeps the stored notes whatever the
editor sends. `tutorial_id` NULL means the import (`library.import_existing`,
run when the library or an assignment page opens) hasn't taken it yet —
identical notes become ONE tutorial linked to all of them; 0 means unlinked
on purpose, its notes its own copy. New lessons and published projects get
their own tutorial at once (`library.adopt`), or every untouched lesson
starter would merge into one. **One name** (PyIDE's `same_titles` hook; Nov 2026, the teacher: "since every lesson is tied to a tutorial can we just make it so the names are always one and the same"): renaming a tutorial renames every assignment linked to it (`library.same_titles`, from `save`, a rename alone and `link`, so linking takes the tutorial's name), and renaming an assignment (its page, the editor's title box, a lesson's) renames its tutorial and so every other period's copy (`_same_name`). A tutorial made FOR an assignment with no name given takes the assignment's, not its heading's. Names that already differed (169 when this shipped) were left as they were, the teacher's choice; the import never renames. GameIDE's copy of library.py doesn't pass the hook, so its names stay each assignment's own. Copies (`copy_assignment`, `duplicate_class`)
keep `tutorial_id` and `deck_id`. Bulk upload replaces a tutorial of the same
title (links kept, so the change reaches every assignment), base64 in JSON
for Render's firewall. `test_library.py` is the same in all three. The library's editor is PresMaker,
made web-based (`templates/presmaker.html` and `static/presmaker/`, both MADE
by `tools/sync_presmaker.py` from `~/presMaker/web` — change PresMaker, then
sync all three; never edit them here). It draws with this editor's own
notes.js, style.css and autograde.js. Teacher decks are library items too
(`Assignment.deck_id`): the old `teacher_decks` rows are taken in by the
import (`old_decks` hook) and only read after that; Upload / Replace teacher
lesson writes to the library (`library.set_deck`).

**Downloading the library** (app.py "Downloading the library"; the library page's ⬇ Download all and ⬇ Offline lessons…; Dec 2026, the teacher). Both zips are in folders Class / Unit (a unit is a heading on the class page), lessons numbered in the class page's order, names made safe for every computer (`_zip_name`: "Day 1: Loops" was a folder in a folder). A tutorial two classes share (Period 4's and 7's) is in once, under the first class. **Download all** is the BACKUP: every tutorial's .md exactly as written (answers and all) and its deck's .html, the pictures under `images/`, and whatever no class uses (unlinked, or only on archived assignments) under "Not in a class". **Offline lessons** is for OTHER TEACHERS who won't use the IDE (the teacher's choices: classes ticked each time, Python when there's internet, each key a separate page so the slides can go to students): each lesson `offline_lesson.html` with `static/offline_lesson.js`, a FILE OPENED FROM DISK — every address relative (`root`), notes redacted (`quiz.redact`), pictures rewritten to the zip's own; its key `offline_key.html` (the 🔑 page's `_answer_key_body.html`, shared, and `_answer_key_style.html`); its deck; `index.html` the contents; the scripts, scene cast and PresMaker's vendored CodeMirror under `assets/`. Offline, nothing is locked (a card grading main.py can't pass with no editor), questions say their answer is in the key (`setQuizContext`'s `viewOnlyNote`), → is the slide bar's ▶ (slideView `step`, which plays the next part and respects locks), as on a lesson's own page since the same day (lesson.js's → called `go`, which turned the slide unplayed, past a lock, its next ▶ Play hidden; `test_lecture_browser.py`). **Chrome won't start a worker from a file, nor a module worker from a blob, on a page opened from disk**; from a `data:` address it will, so the zip has `assets/snippet_worker_data.js` setting `IDE_SNIPPET_WORKER` (snippets.js), and Try It boxes are checked by try_preview.js as in PresMaker. A Flask/SQL/PHP lesson's runtime isn't in it (no Check on its boxes). **Each class page has ⬇ Offline lessons… too** (`class_download_offline`; the teacher: "in each class with the option to just download individual units"): that class only, a box per unit (a heading row's id; 0 is what sits above the first heading), all ticked, the zip named for the class. Built in a SpooledTemporaryFile, never whole in memory. `test_library_download.py` (Chrome too: opens the pages from disk and runs Python from the CDN).

**The teacher's own slides** (`TeacherDeck` in `app.py`, table
`teacher_decks`; `teacher_deck`, `upload_teacher_deck`). One HTML file per
assignment that the teacher made elsewhere and presents from: Upload / Replace
teacher lesson at the top of the assignment's page, and a link that opens it
in a new tab at `/teacher/<slug>/slides`, and Download beside it for the
file as it is now (`?download=1`, under the name it was uploaded with). PyIDE's own table, not
`accounts.py`'s, so nothing has to be copied to the other repos. It is served
as uploaded, scripts and all, with the viewer's sign-in, so **only the teacher
who set the assignment can open it**. It is not sandboxed like `/img`,
because the decks keep their class list in localStorage and a sandboxed page
has none. The page sends it base64 in JSON, because Render's firewall blocks a
body full of `<script>` before the app sees it. `test_teacher_deck.py`.

**Showing those slides on the class's screens** (`static/deck_show.js`,
`deck_view.js`, `DeckShow` in `app.py`; Show to class on the assignment's page).
Everyone on the lesson's live link gets the slide over their page, whatever it
is, and gets the page back untouched when the teacher stops, closes the tab, or
goes silent for `DECK_SHOW_STALE_SECONDS`. **A student is sent a picture of the
slide, never the deck**, which is what keeps the rule above: the page written
out as HTML in the teacher's browser, with no scripts, other slides, unrevealed
answers (masked, not just hidden) or class list, and shown in a frame sandboxed
`allow-same-origin` without `allow-scripts`, so nothing in it can run whatever
arrives. Any deck works, a late student needs no catching up, and there is nothing
for a student to press. It needs no Go live and leaves the lesson's `version` alone,
because slides usually come first. Its own table and poll, because a slide
can be megabytes and the class loads the `live_sessions` row every second. A
picture drawn on a `<canvas>` or a value typed into a slide's box doesn't go.
Students also get **Watch Teacher Lecture** on the class page, on an assignment
with a deck whose row shows it (`ClassItem.show_deck`, Show/Hide lecture on the
teacher's class page), apart from the live button. While the slides are up it covers the
class page; otherwise pressing it does nothing, by the teacher's choice. It asks by
slug (`/api/assignment/<slug>/showing`), so a hidden live link's code isn't in the
page.
**The laser pointer works on them too** (Nov 2026, the teacher's request): hold Alt over the deck, as in a live lesson, and the red dot lands on the same word on every student's slide. The written-out slide leaves an empty comment (`GAP`) wherever it takes something out, so every node it keeps is at the same place among its parent's children, and laser.js's path of child numbers leads to the same letter in the student's frame (`slideSpot` stops at a comment). Its "slide number" is a hash of the written-out slide, so a screen still a poll behind shows no dot rather than one on the wrong word; `pointAtSlide` takes the window as its bounds there (a deck's body can be 0 tall) and skips the deck's own controls. Pointing goes to `/api/live/<code>/deck/point` (`DeckPointer`, its own table) and comes back on the slide's poll with `p`, a quarter-second while lit. The dot is above everything (`z-index` max), the cover one below it. `test_deck_laser.py` (server, and Chrome: a 1400 deck, a 900 student).
PyIDE only so far. `test_deck_show.py`.

**An assignment's notes follow the teacher's edits** (`_current_notes`,
`_keep_notes` in `app.py`). A draft copies the assignment's files, notes
included, but every page that shows a student their draft swaps in the
assignment's notes as they are now. Saving never writes notes into a draft:
the automatic turn-in compares the draft with what was handed in, so new notes
there would turn everyone's work in again over a typo. Every `.md` counts as
notes. `test_notes_follow.py` pins it.

**The curriculum link** (`/curriculum/<token>`, `CurriculumLink` — PyIDE's own table, one per teacher; "The curriculum link" in `app.py`; on the dashboard with Copy and New link; Dec 2026, the teacher: observers from his CHS classes should see all the curriculum, not only what's live, without an account — the teacher chose a link over a username and password). Every class of the teacher, every assignment in it but archived ones, hidden ones marked "Not assigned yet"; each opens as a class's view-only link opens it (`_visitor_page`, now shared: nothing saved, answered, turned in or recorded, whoever is signed in; in its own IDE's page — `_visitor_page` passes `ide`, which the view-only link had left out, so a web project opened as Python). **A project opens as the teacher's 👁 Student preview does** (`_visitor_page`'s `preview`; Dec 2026, the teacher: the read-only page "still displays the editor"): reading slides full screen, locks, Go to slide, storage in memory, no Level menu (view only shows each level with the Teacher view bar); still view only and signed out to the page, with no assignment slug sent, so no hint, check or puzzle posts under a visitor's own cookie. The assignment's teacher slides open from it, **sandboxed** (CSP `sandbox allow-scripts`, no `allow-same-origin`, with an in-memory localStorage put ahead of the deck's scripts, `_DECK_STORAGE_SHIM`), because the teacher's own `/teacher/<slug>/slides` runs with the viewer's sign-in. **No answer keys** (the teacher's choice): notes redacted as everywhere, and no link to the key page; no names, grades or leaderboards; no expiry (New link ends it). `test_curriculum.py`, and test_quiz.py's leak checks.

**Signed out after two idle hours** (`_sign_out_idle_student` in `app.py`,
`templates/_idle.html`). Students only: signing a teacher out would end their
live lesson. Polls (any GET to `/api/`) must never count as activity, or an
open tab keeps itself signed in forever, which is the bug this exists for.
The page sends a beat to `/api/alive` at most every 5 minutes while it is
used, and gives up 2 minutes before the server does, so it always notices
first. A new page a student works on needs `{% include "_idle.html" %}`.
Time up, it goes straight to Google's sign-in and back to the page — no card.
Chrome reopens yesterday's tabs from its cache without asking the server, so
signed-in pages are `no-store`, the page GETs `/api/alive` (not activity) as
it opens and on focus, and an idle student opening a page is redirected to
`/login?next=` rather than shown it signed out.

**Attendance** (`accounts.Visit`, table `class_visits`;
`/teacher/class/<id>/attendance`). One row per sitting: made when a
signed-in student opens the class's page, one of its assignments or its live
lesson (`_attend`), kept open by the beat, and split by a 20-minute gap.
Times are UTC, and the page groups them into days in the teacher's browser.

**Slide themes** (`notes.js` `takeTheme`, `.slide-theme-*` in `style.css`).
`theme: <name>` as the notes' first line. Only a name from `THEMES`
becomes a class; style is never read from notes. The line is taken out
inside `slides()`, so no slide count can differ between teacher and student.

**The teacher's navigation** (`templates/_teacher_nav.html`, `static/teacher_nav.css`; Nov 2026, the teacher: the bar was "cluttered", and an assignment's page had no visible way back to its class). One macro on every teacher page — the dashboard, a class and its Gradebook / Levels / XP & tokens / Attendance, an assignment, a material, the library, the token shop — in three layers: the **site bar** (Classes, Tutorials, Token shop; the email and Sign out in an account menu), the **breadcrumb** (Classes › the class ▾ › the page; not on the dashboard or library, where it would say only "Classes"), and the **class's tabs** (Assignments, Gradebook, Levels, XP & tokens, Attendance, then Student view and Name picker ↗) on every page that belongs to one class. A page's own buttons go in the `{% call %}` block, a row under them. The ▾ is the same page in another of the teacher's classes: an assignment's copy there (`_twins`: the same library tutorial, else the same title), else that class's same tab. The assignment page's five teacher-slide buttons are one **Teacher slides ▾** menu, ids unchanged. **An assignment's page also has its class row's buttons** (Dec 2026, the teacher: no clicking back and forth to the list): Go live, Edit, Describe, Assign/Unassign, Show/Hide live link, Show/Hide lecture, Archive, Delete (`#class-row`, teacher_assignment.html; the class page's routes, each reloading the page; Delete goes back to the class), with the row's tags (not assigned, live link hidden…). Menus are `<details>`, closed by a click outside or Escape. A page with the nav is a flex column (`body:has(> .tnav-bar)`): the sheet was sized as the window less ONE bar and the body doesn't scroll, so without it the bottom of every page was out of reach. Its own CSS file because site_look.css is still compared with WebIDE's. Not on the editor, a lesson's page (its own Write/Present bar), the discussion board or the name picker (a projector page). `test_teacher_nav.py` (Chrome too).

**Units fold on a class's page** (`static/unit_fold.js`; Dec 2026, the teacher: "can we have the headings collapsible? with some text next to the heading title that says how many items are in the unit"). On the teacher's class page and the students' (and the view-only link) every heading gets a ▾ and "N items" — what's under it up to the next heading: every row for the teacher, what the student can see for a student. The arrow or the heading's words fold it; folded is kept in that browser (localStorage, by page and heading name, read before the arrow and count go into the heading — read after, the name held the count and a fold was never found again). Rows are only given a class, never moved, so drag-to-reorder sends the same order; a row moved into a folded unit is folded and counted (a MutationObserver on the list). `test_unit_fold_browser.py` (Chrome).

**The class pages look like GameIDE's** (`static/site_look.css`, the same
in all three). The teacher's and students' pages — dashboard, class,
assignment, XP & tokens, shop, attendance, material, a student's classes,
My work, their XP and avatar — load it after `style.css`; the editors never
do. It sets colours only for the default looks (no `data-theme`, or
`dark`/`light`), so **a student's bought theme still wins** there: a colour
written outright anywhere else in it would quietly paint over every theme
sold. `test_site_look.py` (the same in all three) fails on that, on a page
that stops loading it, and on an editor that starts.

**The block world** (`static/world_model.js`, `static/world.js`,
`static/py/mcpi/`, `_pyide_run_world` in `runtime.js`; `/help/world`). A
program that imports `mcpi` builds in a 3D world of blocks, the Pi's
Minecraft lessons unchanged. **Only in a teacher's block-world assignment**
(the teacher's choice): Add to class → Block world (Minecraft) makes one with a
`world.mcpi`, and the world shows only where that file is (`hasWorld` in
`app.js`, the same in `demo.js`), so every copy of it — drafts, turn-ins,
shares, the new tab — is a world project and a student's own project never
is. mcpi there gets a sentence saying so instead of running; a student can't
make the file by hand. `world_model.js` is the world and answers the
Pi's own text protocol (`command("world.setBlock(1,2,3,4)")`), so floats and
ints come back where a Pi gives them; `static/py/mcpi` is OUR package, written
from the API reference (no Mojang code or textures), bundled by
`tools/build_mcpi.py` — rebuild after any change, the tests load the bundle.
The one file that isn't ours is `mcpi/minecraftstuff.py`, Martin O'Hanlon's
MIT-licensed drawing and shape helpers that Adventures in Minecraft uses,
unchanged and credited in the file.
The program runs on the page's own thread, so it **takes turns with the page**
(`mcpi/_pyide.py`): every call, a patched `time.sleep`, and the trace guard in
a loop that does neither, `run_sync` a frame's promise (JSPI, as `input()`).
That's also when Stop is heard — as a `KeyboardInterrupt`, Ctrl+C on a Pi. A
loop with no turn at all is stopped after 10 s, saying to add
`time.sleep(0.1)`; without JSPI (Safari) a run gets the console's limit and a
sentence saying why. A fresh `mcpi` every run, or one program's changes to it
outlive it. **The world is saved with the project** as `world.mcpi`: a hidden
doc (no tab, never written to Python's files, left out of the rescue when
big), only the cells that differ from a **seeded, integer-only terrain** —
`GEN_VERSION` and a golden checksum pin it, because changing the terrain would
shift every saved building; a new terrain is a new version beside the old.
The changes are canonical, so a run that changed nothing saves nothing and
turns nothing in. Escape that releases the world's mouse never stops the
program (`holdsEscape`). The new tab and hide-my-code links play it, saving
nothing back. Not on the live page, by the teacher's choice. Tests:
`test_world_model.py`, `test_world_python.py` (real Pyodide, with and
without JSPI), `test_world_editor.py`.

**The Raspberry Pi** (`static/pi.js`, `pi_circuit.js`, `pi_board.js`,
`static/py/pi/`, `_pyide_run_pi` in `runtime.js`). A program that imports
`gpiozero` (later `sense_hat`, `picamera`) drives a simulated Pi 3 B+ in the
stage, for the Hardware class's Pi lessons, which follow the Beginner's
Guide (1st ed.). **Same calls as on a real Pi**, so code written here runs on
the classroom's Pis — and those run Raspbian Jessie, **Python 3.4: lesson code
has no f-strings.** Students **wire the breadboard themselves** (the
teacher's choice): `pi_circuit.js` is the model (strips of five, the centre
gap, rails; an LED lights only the right way round and is flagged with no
resistor; a pulled-up button reads pressed only when it joins its pin to
GND), saved with the project as `circuit.pi` — hidden like `world.mcpi`
(`hidden()` in app.js), but no marker: any project can use the Pi. It takes
turns with the page exactly as the block world does — `_pyide_run_world` and
`_pyide_run_pi` are both `_pyide_run_turns` — and two things a Pi program
needs that a world one doesn't: callbacks (`when_pressed`) run at the
program's turns, and a program whose last line set one **keeps running until
Stop** (`_pyide_pi.linger`), as it does in Thonny, or the book's Quick
Reaction Game does nothing; and `os._exit` ends the run instead of Python.
Rebuild `static/py/pi_bundle.json` with `tools/build_pi.py` after any change
there. Add to class → Raspberry Pi starts one with an empty breadboard.

The stage shows only the boards the program imports (`usesOf`): the
breadboard, the **Sense HAT** (`pi_sense.js`: the 8×8 LEDs, sliders for the
sensors as the official emulator has them, a joystick on the arrow keys;
`sense_emu` is the same package), the **camera** (`pi_camera.js`: the
webcam, asked for only when a program starts the preview or takes a picture
and let go after every run, else a drawn test scene; photos are real JPEGs in
Python's files but not project files — a project holds text — so the panel
keeps them with Downloads and a flipbook), and **turtle** (`turtle.js`,
`static/py/pi/turtle.py`: Pyodide has no turtle, it needs Tk, so `import
turtle` is in the mode rule and any program can draw). Each copies the real
library's behaviour a program can see, errors included — a Sense HAT colour
reads back in 5-6-5 bits, its LEDs stay lit after a run, a joystick callback
fires for press *and* release, picamera rounds a rotation down to 90s. A
callback's own error goes to the student: the loop guard once ate it, and
`while True: pass` froze for 10 s saying nothing. Threads can't run in a
browser page, so `Thread.start` says so in a sentence (Adventures in
Minecraft's last program uses one). Tests: `test_pi_circuit.py`,
`test_pi_python.py` (real Pyodide, with and without JSPI), `test_turtle.py`,
`test_pi_editor.py`.

**Checks on a Pi or block-world program run headless** (`turnsFor` in
autograde.js): on a Pi of their own (`PyIDEPi.headless(circuit.pi)` — pi.js
is a factory, so the student's panels are never touched) or a world built
from the project's `world.mcpi` (built once per check, put back as it was, player at the spawn, before every run of the program — a run that moved the player made the next test fail), with no turns, `time.sleep` counted on a
clock of its own, and a `while True:` stopped after 30 of its seconds as
Stop would stop it — so a lesson's loop is checked on what it printed and
did. Before, every such check failed with "No module named gpiozero". The
teacher's page and the live page load pi.js and world_model.js for this
only. `test_autograde.py` runs them.

**The name picker** ("The name picker" in `app.py`, `ClassPicker` — PyIDE's
own table, one row per class; `class_picker.html`, `static/picker.js`; Name
picker on the teacher's class page, Nov 2026). Pick cycles the class's
first names on the TEACHER's screen only and lands on one; only that one
goes to the server, **by roster id** (`Enrollment`), never a name the page
sends, and it flashes big in the middle of every signed-in student's page
in that class (`xp.js`, `pickFlash`; "That's you!" for the one picked) for
`PICK_SHOW_SECONDS`, once per browser. Once it lands, **⭐ Right answer
+10 XP** under the name gives that student `PICK_XP` — only when pressed,
never automatic (the teacher's choice); the source is a token made for that
landing, so a double click pays once, and it's greyed out for a student who
never signed in. Names come from the Classroom roster:
the student's Google first name if they've signed in, else the roster's
first word, with last initials for two of one name (`_picker_names`). No
repeats, left-out names and "Only who's here today" (attendance) are kept
in the teacher's browser per class. Students' pages learn of a pick from the
XP news they already ask every 20 s; while a picker page beats
(`PICKER_OPEN_SECONDS`) the news says `picking` and xp.js asks `/api/me/pick`
every 2.5 s, stopping when it closes — so the tool costs nothing the rest
of the time. Not the name wheel in the teacher's own slide decks.
`test_picker.py` (node and Chrome).

**The week's calendar** (`static/calendar.js`, the same file in all three;
`Course.calendar`; `/api/class/<id>/calendar`). The teacher pastes one block
of text — `Monday:`, its to-do, `Tuesday:`, … — under Edit calendar on the
class page, and it shows as day cards under the banner on the students'
page. The text is stored as typed and parsed in the browser, so the format
can grow without touching a row. A line is a day only when the day's name
is followed by a colon, a spaced dash or nothing ("Friday quiz" is a to-do);
lines above the first day are the title. A dated day is "Today" only on its
date, so last week's calendar left up points at nothing. *Also post to*
saves the same week to the teacher's other classes in this editor, and one
that isn't theirs refuses the whole save. The calendar is not copied by
Duplicate class: a week is out of date by next semester. `test_calendar.py`
(the same in all three) runs calendar.js in node.

**Discussions** (`kind = "discussion"`; "Discussions" in `app.py`, `DiscussionPost` — PyIDE's own table; `discussion.html`, `static/discussion.js`, `discussion.css`; Nov 2026, the teacher's request: Blackboard's discussion boards). Add to class → Discussion. The teacher's post is the assignment's notes (`discussion.md`, a library tutorial, edited only there); what's required is `discussion.json` (posts to the question, replies to classmates, fewest words) and Out of, set on the discussion's own page, which the teacher opens too (no redirect) with each student's count. **The teacher's choices**: a student sees NO posts, not even names, until they've posted to the question (the API sends only how many); names are first name + last initial (`xp.board_name`); posts are never edited or deleted (no route), only added to; a post under the minimum is refused (the teacher's own aren't held to it); each post is marked green (substantial) or yellow (meets the minimum) for its author and the teacher, Blackboard's indicator done as a plain rule over the measures its discussion analytics names (`_post_measure`, the teacher sent them): **length** (40 words, and half again the minimum), **word variety** (15 different non-stopwords, and MTLD 30+, so "bad bad bad…" or "I agree" over and over isn't), **a position or a question** (because, I think, for example, but, should, ", so"… or a ?) and **more than one sentence**. No libraries: spaCy's models and NLTK's data are big for a server that has hit its memory limit, and the meter must run in the page. discussion.js's `measure()` is the same rule line for line, the stopword list handed to it by the page (`DISCUSSION_STOPWORDS`), and the meter says what's missing ("To make it substantial: give a reason…"); `test_discussion.py` runs both on realistic posts and on posts built to sit on every line (14/15 words, MTLD either side of 20 and 30, each marker), at three minimums, and compares MTLD itself. No "critical thinking level": that takes a model. **The grade** is a TestResult "verified", one line per required post, each its share of Out of, as a lab's is, so every total and the gradebook count it; worked out again from the posts on each post and when the rules change (a raised minimum counts short posts out). A reply counts only when it answers ANOTHER student — not their own post, not the teacher's. Posting turns it in (`_auto_turn_in`). Never live (`_own_page`, as a lab: no live link made, not in the chooser, Go live opens its page). Read by polling every 5 s, drawn again only when the answer changes, so a half-written reply survives; drafts kept in localStorage. Markup cleaned both ends (`quiz.clean_html`), the post redacted (test_quiz.py's leak checks). `test_discussion.py`, `test_discussion_browser.py`.

**The A+ lab** (`static/lab/`; "A+ labs in a class" in `app.py`;
`lab_checks.py`). A simulated PC for CompTIA A+ practice: a bench of real
parts photos (`bench.js`, Wikimedia Commons, credited at `/lab/credits` and
on each spec card — `test_lab_machine.py` fails on a photo without its
credit), a faked Windows (`desktop.js`, `apps.js`) and Command Prompt
(`cmd.js`), all driving one plain-JSON machine (`machine.js`, pure, no DOM).
**Faked, never emulated, and nothing of Microsoft's.** `/lab/sandbox` is open
to anyone (`?start=windows` skips the building). The tickets
(`static/lab/scenarios/*.json`) are **teachers only** — their tasks and
hints are the answers — at `/lab/scenarios`, where Assign makes a
`kind = "lab"` assignment (`lab.json` names the ticket, Out of its points;
class page Add to class → Lab (A+) goes there). A student's machine is
saved to `lab_states` (PyIDE's own table, like `teacher_decks`) and marked
**on the server** by `lab_checks.py`; `lab_checks.js` is only the instant
✓, and `test_lab_checks.py` holds the two together. A save is never
believed about what a part is (`sanitize` puts the ticket's own parts
back) and every placement is checked again, so a forged save that passes
is a correct machine. Marks are a TestResult "verified", so `_earned` and
every total already count them; the same machine saved again does nothing,
so a turn-in time never moves by itself. **Labs are never live**: no live
link made, not in the chooser, `_assignment_for` refuses them. A lab's
notes (`lab.md`) are a library tutorial like any assignment's, started from
`static/lab/scenarios/<id>.md`; a second lab of the same ticket links the
teacher's EXISTING tutorial for it (`_lab_starter_notes`), so one rewrite
reaches every period. They show in a pane beside the lab, keys out
(`_lab_notes`, in `test_quiz.py`'s leak checks); a ```` ```lab ```` block
names ticket tasks and is drawn as a card ticked from the machine
(`lab_notes.js`, one hook in `notes.js`), which `locked: yes` holds a slide on.

## Style

Comments explain *why*, especially where the reason is a bug that has already
happened once. Prefer a paragraph that saves the next person an afternoon
over a line that restates the code. When something fails silently, say so in
the comment — silent failure is the recurring theme of this codebase and
naming it is most of the defence.
