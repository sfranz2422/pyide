"""
PyIDE — a browser-based Python IDE for intro programming classes.

Student code runs entirely in the browser via Pyodide (Python compiled to
WebAssembly). The server only stores and serves shared code snapshots, so
there is no sandboxing or CPU cost per student run.
"""

import base64
import hashlib
import math
import io
import json
import os
import random
import re
import secrets
import time
from datetime import datetime, timedelta, timezone
from zoneinfo import ZoneInfo

from werkzeug.exceptions import BadRequest
from flask import (
    Flask,
    Response,
    abort,
    jsonify,
    redirect,
    render_template,
    request,
    send_file,
    session,
    url_for,
)
from sqlalchemy import BigInteger, Column, DateTime, Float, Integer, String, Text, UniqueConstraint, and_, create_engine, false, func, or_
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import declarative_base, defer, sessionmaker

import accounts
import autograde
import autograde_web
import autograde_flask
import lab_checks
import hints
import answer_key
import quiz
import puzzle_demos
import lesson_formats
import library
import xp

APP_NAME = "pyide"          # this editor, in the shared account tables

# --------------------------------------------------------------------------
# Config
# --------------------------------------------------------------------------

MAX_CODE_BYTES = 200_000          # ~200 KB, generous for a class assignment
LIVE_OUTPUT_BYTES = 20_000        # the tail of a Run, sent to the class
# A web lesson's page as the teacher's Run built it: every file inlined into
# one document, so a little over a web project's whole 600 KB (WebIDE's).
LIVE_PAGE_BYTES = 600_000 + 100_000
MAX_FILES = 12
# A book is the large case: a novel's 8,000 lines is 400-600 KB, and a
# teacher had a project with three of them refused as "too large to save"
# under the old 100 KB / 400 KB. A dataset is the next case: a 1.7 MB
# Netflix CSV was refused at 1.5 MB. Kept finite because every autosave
# sends the whole project, and so does every turn-in.
MAX_FILE_BYTES = 4_000_000        # per attached data file
MAX_FILES_TOTAL = 10_000_000      # all attached files together
ID_ALPHABET = "abcdefghjkmnpqrstuvwxyz23456789"  # no look-alike characters
ID_LENGTH = 7

# Files students can attach: data for the program to read, notes to display,
# and other .py modules for it to import. main.py is the one thing that runs,
# so it is the one name that can't be attached — it arrives as `code`.
FILE_NAME = re.compile(r"^[A-Za-z0-9][A-Za-z0-9 _-]{0,50}\.[A-Za-z0-9]{1,8}$")
# A FlaskIDE project's: the same name, optionally in one of its folders
# (IDES["flaskide"]["folders"]).
FOLDER_FILE_NAME = re.compile(
    r"^(?:(?:templates|static|includes)/)?[A-Za-z0-9][A-Za-z0-9 _-]{0,50}\.[A-Za-z0-9]{1,8}$")

# --------------------------------------------------------------------------
# One editor, several IDEs
# --------------------------------------------------------------------------
#
# WebIDE and FlaskIDE are being folded into this app (Nov 2026), so one class
# page can hold a Python project beside an HTML one. Which IDE a project
# belongs to was already written on every row: the shared tables carry an
# `app` column ("pyide", "webide", "flaskide") that each app used to keep the
# others' rows out of its lists. That column IS the project's IDE now — read
# through _ide_of — and nothing new is stored on drafts or assignments.
#
# Called `ide`, never `kind`: Assignment.kind already means code / lesson /
# lab, and a second "kind" meaning something else would be read wrong.
#
# The limits stay different on purpose. A Python project reads books and
# datasets (MAX_FILE_BYTES above); a web project's files are inlined into the
# page every student in a live lesson polls, which is why WebIDE kept them
# small, and why they stay small here.
IDES = {
    "pyide": {
        "max_files": MAX_FILES,
        "max_file_bytes": MAX_FILE_BYTES,
        "max_total": MAX_FILES_TOTAL,
        # main.py arrives as `code`, apart from the files; every route,
        # draft and snapshot of a Python project has always been that shape
        "entry": "main.py",
        "entry_in_code": True,
        "name_example": ".txt or .csv",
    },
    "flaskide": {
        # Web 2's Game Vault reaches 22 files by the logins unit (a template
        # a page, a stylesheet, scripts, pictures, schema.sql), and at 16 a
        # save was refused halfway through the course. The total bounds it.
        "max_files": 40,
        "max_file_bytes": 200_000,
        "max_total": 600_000,
        # Three kinds, read off the files (flask_kind): app.py, query.sql or
        # index.php is the file that runs, and one of them must be there.
        "entry": "app.py",
        "entries": ("app.py", "query.sql", "index.php"),
        "entry_in_code": False,
        "name_example": ".py, .html or .css",
        # One folder deep, and only the ones Flask (templates/, static/) or
        # a PHP site (includes/) looks in. A whitelist, not a check for
        # "..": nothing matching it can leave the project or name a hidden
        # file.
        "folders": ("templates", "static", "includes"),
    },
    "webide": {
        "max_files": 16,
        "max_file_bytes": 200_000,
        "max_total": 600_000,
        # everything is a file, index.html among them, and `code` is ""
        "entry": "index.html",
        "entry_in_code": False,
        "name_example": ".html, .css or .js",
    },
}

# The IDEs whose projects this editor page can open, run and save: those it
# has a runner for (static/runners/). A row of any other IDE reached here by
# its address — a FlaskIDE draft's /p/<slug> — is not found, rather than
# opened in a runner that isn't its own; before this list existed, /p/ took
# any app's draft and showed an HTML project as a Python program.
EDITOR_IDES = ("pyide", "webide", "flaskide")


def flask_kind(files):
    """Which kind of FlaskIDE project this is, read off the files: "sql" with
    a query.sql, "php" with an index.php and no app.py, else "flask". Not
    stored, as FlaskIDE never stored it; runners/flask.js reads the same rule
    off the same files. Change one, change both."""
    if "query.sql" in files:
        return "sql"
    if "index.php" in files and "app.py" not in files:
        return "php"
    return "flask"


def entry_of(ide, files):
    """The file that runs, which the editor opens on: main.py, index.html,
    or a FlaskIDE project's app.py, query.sql or index.php."""
    if ide == "flaskide":
        return {"sql": "query.sql", "php": "index.php"}.get(flask_kind(files or {}), "app.py")
    return IDES.get(ide, IDES["pyide"])["entry"]


def _ide_of(row):
    """The IDE a draft, assignment or share snapshot belongs to.

    Drafts and assignments say so in `app`; a snapshot in `ide` (a column of
    its own, since `snippets` is this app's table and had no `app`). A row
    from before either existed is a Python one: that is what every such row
    is."""
    return (getattr(row, "ide", None) or getattr(row, "app", None)
            or APP_NAME)


# Each IDE's tests block has its own grammar — a Python test is "input 3 ->
# prints 9", a web one "has 3 li" — and the server only ever parses them, to
# count points and to know which labels are real. Parsing an HTML project's
# tests with Python's grammar fails every line as unreadable, silently: the
# assignment just looks like it has no tests.
GRADERS = {"pyide": autograde, "webide": autograde_web, "flaskide": autograde_flask}


def _grader(item):
    """The tests grammar for this assignment's IDE."""
    return GRADERS.get(_ide_of(item), autograde)


def _ide_asked(data):
    """The IDE a request for a NEW project asks for, or None if this editor
    can't make one of those. Leaving it out means Python, so every page and
    test written before IDEs existed keeps working unchanged."""
    ide = (data.get("ide") if isinstance(data, dict) else None) or APP_NAME
    return ide if ide in EDITOR_IDES else None


# A web project starts as these three, already wired together, so nobody
# spends week one wondering why their stylesheet isn't loading. WebIDE's
# STARTER, moved here with it.
WEB_STARTER = {
    "index.html": """<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <title>My Page</title>
  <link rel="stylesheet" href="style.css">
</head>
<body>

  <h1>Hello!</h1>
  <p>Edit this page, then press Run.</p>
  <button id="cheer">Click me</button>

  <script src="script.js"></script>
</body>
</html>
""",
    "style.css": """body {
  font-family: system-ui, sans-serif;
  margin: 40px;
  background: #f4f6fa;
  color: #1b2130;
}

h1 {
  color: #1d4ed8;
}

button {
  font-size: 16px;
  padding: 10px 18px;
  border: 0;
  border-radius: 8px;
  background: #1d4ed8;
  color: white;
  cursor: pointer;
}
""",
    "script.js": """const button = document.getElementById("cheer");

button.addEventListener("click", function () {
  console.log("The button was clicked!");
  button.textContent = "You clicked me!";
});
""",
}


FLASK_STARTER = {
    "app.py": """from flask import Flask, render_template, request, redirect, url_for

app = Flask(__name__)

# A list to play with. It lives in memory, so it resets when you press Run.
pets = ["cat", "dog"]


@app.route("/")
def home():
    return render_template("index.html", pets=pets)


@app.route("/pet/<name>")
def pet(name):
    return render_template("pet.html", name=name)


@app.route("/add", methods=["POST"])
def add():
    name = request.form["name"].strip()
    if name:
        pets.append(name)
    return redirect(url_for("home"))


# ---------------------------------------------------------------------------
# USING A DATABASE INSTEAD OF A LIST
#
# Add a file called schema.sql to this project, put CREATE TABLE and INSERT
# statements in it, and press Run. It is built into a real database called
# data.db sitting next to this file, from scratch, every single time you Run
# -- so you cannot break it, and anything you INSERT while the app is running
# is gone on the next Run.
#
# Then delete the # from the lines below.
#
# import sqlite3
#
# def query(sql, args=()):
#     con = sqlite3.connect("data.db")
#
#     # SQLite IGNORES FOREIGN KEYS UNLESS YOU ASK, ON EVERY CONNECTION.
#     # Without this line it will happily store a row pointing at a teacher
#     # who does not exist and tell you it worked. The REFERENCES in your
#     # schema is remembered and not enforced.
#     con.execute("PRAGMA foreign_keys = ON")
#
#     # Rows come back as tuples by default, so you write row[0]. This makes
#     # them behave like dicts too, so a template can say {{ row["name"] }}.
#     con.row_factory = sqlite3.Row
#
#     rows = con.execute(sql, args).fetchall()
#     con.close()
#     return rows
#
# @app.route("/teachers")
# def teachers():
#     rows = query("SELECT name, department FROM teachers ORDER BY name")
#     return "<br>".join(r["name"] + " - " + r["department"] for r in rows)
#
# That returns a rough list so you can see it working straight away. Once it
# does, add a template of your own under templates/ and hand the rows to it
# with render_template, exactly the way the pet list above does.
#
# The + SQL button at the top opens a separate project for practising queries
# against that same kind of database, with one already written for you.
""",

    "templates/base.html": """<!doctype html>
<html>
<head>
  <title>{% block title %}My Site{% endblock %}</title>
  <link rel="stylesheet" href="{{ url_for('static', filename='style.css') }}">
</head>
<body>
  <h1>My Pet List</h1>
  {% block body %}{% endblock %}
</body>
</html>
""",

    "templates/index.html": """{% extends "base.html" %}

{% block body %}
  <ul>
    {% for p in pets %}
      <li><a href="{{ url_for('pet', name=p) }}">{{ p }}</a></li>
    {% endfor %}
  </ul>

  <form method="post" action="{{ url_for('add') }}">
    <input name="name" placeholder="a new pet">
    <button>Add</button>
  </form>
{% endblock %}
""",

    "templates/pet.html": """{% extends "base.html" %}
{% block title %}{{ name }}{% endblock %}

{% block body %}
  <p>This one is called <strong>{{ name }}</strong>.</p>
  <p><a href="{{ url_for('home') }}">back to the list</a></p>
{% endblock %}
""",

    "static/style.css": """body {
  font-family: system-ui, sans-serif;
  margin: 40px;
  color: #1b2130;
}

h1 { color: #1d4ed8; }

li { margin: 4px 0; }

form { margin-top: 24px; }

input, button { font-size: 16px; padding: 6px 10px; }
""",
}


# A SQL project and a PHP site start from real files in examples/flaskide/,
# as they did in FlaskIDE: they can be opened, run and checked like anything
# else. Read once at startup, and a missing one stops the process — a deploy
# that boots and hands every student an empty editor is worse than one that
# fails and leaves the last good one serving.
_FLASK_EXAMPLES = os.path.join(os.path.dirname(os.path.abspath(__file__)), "examples", "flaskide")


def _flask_examples(sub=""):
    root = os.path.join(_FLASK_EXAMPLES, sub)
    found = {}
    for here, _dirs, names in os.walk(root):
        for n in names:
            path = os.path.join(here, n)
            found[os.path.relpath(path, root).replace(os.sep, "/")] = open(path).read()
    if not found:
        raise RuntimeError("examples/flaskide/%s is missing; a starter needs it" % sub)
    return found


SQL_STARTER = {k: v for k, v in _flask_examples().items() if "/" not in k}
PHP_STARTER = _flask_examples("php")
# What /new?ide=flaskide&kind= starts from, and the title it has.
FLASK_STARTERS = {"flask": (FLASK_STARTER, "Untitled"),
                  "sql": (SQL_STARTER, "Untitled query"),
                  "php": (PHP_STARTER, "Untitled site")}


# Add to class's kinds of project beyond Python's ("code", "world", "pi"):
# (its IDE, its starter files). The same starters /new starts from.
NEW_PROJECT_KINDS = {
    "web": ("webide", WEB_STARTER),
    "flask": ("flaskide", FLASK_STARTER),
    "sql": ("flaskide", SQL_STARTER),
    "php": ("flaskide", PHP_STARTER),
}


DEFAULT_CODE = '''# Welcome to Python!
# Write your code here, then press Run (or Ctrl+Enter).

name = input("What is your name? ")
print("Hello, " + name + "!")

for i in range(1, 6):
    print(i, "squared is", i * i)
'''


def _database_url() -> str:
    """Render supplies DATABASE_URL; fall back to a local SQLite file."""
    url = os.environ.get("DATABASE_URL", "")
    if not url:
        return "sqlite:///" + os.path.join(os.path.dirname(__file__), "pyide.db")
    # SQLAlchemy 2.x wants the postgresql:// scheme, Render hands out postgres://
    if url.startswith("postgres://"):
        url = url.replace("postgres://", "postgresql://", 1)
    return url


# --------------------------------------------------------------------------
# Database
# --------------------------------------------------------------------------

Base = declarative_base()


class Snippet(Base):
    __tablename__ = "snippets"

    id = Column(Integer, primary_key=True)
    slug = Column(String(16), unique=True, index=True, nullable=False)
    title = Column(String(120), nullable=False, default="Untitled")
    author = Column(String(80), nullable=False, default="")
    code = Column(Text, nullable=False)
    # attached data files, as a JSON object of {filename: contents}
    files = Column(Text, nullable=False, default="{}")
    # A demo snapshot: reachable only at /d/<slug>, which shows the output and
    # never the program. One flag decides everything — a hidden snapshot is
    # refused by /s, /fork and /raw alike, so there is no second door to forget
    # about and nothing to gain by editing the letter in the URL.
    hidden = Column(Integer, nullable=False, default=0)
    # Which IDE opens it ("pyide", "webide"): a share link or a turned-in
    # copy has no draft or assignment beside it to say so. See IDES.
    ide = Column(String(16), nullable=False, default="pyide")
    created_at = Column(DateTime, nullable=False,
                        default=lambda: datetime.now(timezone.utc))

    def file_map(self) -> dict:
        try:
            data = json.loads(self.files or "{}")
            return data if isinstance(data, dict) else {}
        except (ValueError, TypeError):
            return {}

    @property
    def is_hidden(self) -> bool:
        # rows written before this column existed come back as NULL
        return bool(self.hidden)


class TeacherDeck(Base):
    """The teacher's own slides for an assignment: one HTML file they made
    elsewhere and present from, opened from the top of the assignment's page
    (teacher_deck). One per assignment; uploading again replaces it.

    In this file's tables, not accounts.py's, on purpose: it is PyIDE's
    alone, and a table in accounts.py would have to be copied into the other
    three repos to keep that file identical. No foreign key to assignments
    for the same reason — the two live in different metadata, and
    create_all() on this one knows nothing of that table. In the database
    and not on disk because Render's disk is wiped on every deploy.
    """
    __tablename__ = "teacher_decks"

    id = Column(Integer, primary_key=True)
    assignment_id = Column(Integer, unique=True, index=True, nullable=False)
    name = Column(String(200), nullable=False, default="")
    html = Column(Text, nullable=False)
    size = Column(Integer, nullable=False, default=0)
    updated_at = Column(DateTime, nullable=False,
                        default=lambda: datetime.now(timezone.utc))


class DeckShow(Base):
    """The slide the teacher is showing on their class's screens, for one
    live lesson (`code`). One row, rewritten in place, like the lesson itself.

    A table of its own and not columns on LiveSession, because the class
    polls that row every second and each poll loads all of it: a slide with
    pictures in it can be megabytes. It lives in this file's tables for the
    reason TeacherDeck does. `beat` is plain seconds so that SQLite's and
    Postgres's different views of a timezone can't make a live show look old.
    """
    __tablename__ = "deck_shows"

    id = Column(Integer, primary_key=True)
    code = Column(String(16), unique=True, index=True, nullable=False)
    showing = Column(Integer, nullable=False, default=0)
    seq = Column(BigInteger, nullable=False, default=0)
    beat = Column(BigInteger, nullable=False, default=0)
    frame = Column(Text, nullable=False, default="")


class DeckPointer(Base):
    """The teacher's laser pointer over the slides they are showing (DeckShow),
    for one live lesson. A table of its own, as DeckShow is not LiveSession:
    a column can't be added to a deployed table by create_all, and the pointer
    moves several times a second while the slide row can be megabytes.
    `pointer` / `path` are laser.js's slide places, as on LiveSession."""
    __tablename__ = "deck_pointers"

    id = Column(Integer, primary_key=True)
    code = Column(String(16), unique=True, index=True, nullable=False)
    pointer = Column(String(80), nullable=False, default="")
    path = Column(Text, nullable=False, default="")
    seq = Column(BigInteger, nullable=False, default=0)


class LiveSignal(Base):
    """What one student did in a live lesson that the class's screen counts
    ("The class, live" below): a step passed, a first prediction, a hand up.
    One row per (lesson, student, kind, key), so a double click, a reload or
    two workers can't count anyone twice — the unique key is the guard.

    kind "step": key is the tests card (PyIDELiveClass.cardKey), value "1";
    the row's id order is the order the class finished it in.
    kind "guess": key is the predict block (its code's key), value is "1|"
    or "0|" (right or not) and the first guess as typed — only the first is
    kept, as only a first guess says what the class thought.
    kind "hand": key "stuck", or "done:<slide>" so a done counts only on
    the slide it was said on (the teacher moving on clears it by itself).

    Students' user ids only: "here" is the class's attendance, which only a
    signed-in student is in. PyIDE's own table, like deck_shows."""
    __tablename__ = "live_signals"
    __table_args__ = (UniqueConstraint("live_id", "user_id", "kind", "key"),)

    id = Column(Integer, primary_key=True)
    live_id = Column(Integer, index=True, nullable=False)
    user_id = Column(Integer, nullable=False)
    kind = Column(String(8), nullable=False)
    key = Column(String(40), nullable=False)
    value = Column(String(320), nullable=False, default="")


class LiveExtra(Base):
    """A live lesson's countdown and its last whole-class celebration: what
    the teacher's editor sets and every student's page shows. Its own row,
    not columns on LiveSession, because that row is accounts.py's (shared
    with GameIDE) and polled every second; this one is read only when the
    lesson's version moves. Times in plain milliseconds, as DeckShow's."""
    __tablename__ = "live_extras"

    live_id = Column(Integer, primary_key=True, autoincrement=False)
    timer_end = Column(BigInteger, nullable=False, default=0)
    timer_total = Column(Integer, nullable=False, default=0)
    party_key = Column(String(40), nullable=False, default="")
    party_seq = Column(Integer, nullable=False, default=0)


class ClassPicker(Base):
    """The name picker for one class (class_picker; "Name picker" on the
    teacher's class page): one row per class, rewritten in place.

    `beat` is when the picker page last said it's open, so the class's pages
    ask quickly only while it is (xp.js; PICKER_OPEN_SECONDS). `seq`, `name`,
    `email` and `picked` are the last name picked: the first name the class
    is shown, and whose it is, so that student's page can say "It's you".
    The names cycle on the teacher's screen only; the server is told just
    the one it landed on. PyIDE's own table, like deck_shows, so accounts.py
    is untouched; times in plain milliseconds for the reason DeckShow says.
    """
    __tablename__ = "class_pickers"

    class_id = Column(Integer, primary_key=True, autoincrement=False)
    beat = Column(BigInteger, nullable=False, default=0)
    seq = Column(Integer, nullable=False, default=0)
    name = Column(String(120), nullable=False, default="")
    email = Column(String(320), nullable=False, default="")
    picked = Column(BigInteger, nullable=False, default=0)


engine = create_engine(
    _database_url(),
    pool_pre_ping=True,
    connect_args={"check_same_thread": False}
    if _database_url().startswith("sqlite")
    else {},
)
SessionLocal = sessionmaker(bind=engine, expire_on_commit=False)
class LabState(Base):
    """A student's machine in an A+ lab assignment: the simulated PC as
    plain JSON (static/lab/machine.js), saved as they work and marked by
    lab_checks.py on the way in. One row per student per lab.

    PyIDE's own table, like teacher_decks, so accounts.py is untouched; no
    foreign keys for the same reason (different metadata). The marking is
    stored where every other check's is (TestResult, kind "verified"), so
    grades, Classroom and Skyward need nothing new."""
    __tablename__ = "lab_states"

    id = Column(Integer, primary_key=True)
    assignment_id = Column(Integer, index=True, nullable=False)
    student_id = Column(Integer, index=True, nullable=False)
    state = Column(Text, nullable=False, default="{}")
    updated_at = Column(DateTime, nullable=False,
                        default=lambda: datetime.now(timezone.utc))
    __table_args__ = (UniqueConstraint("assignment_id", "student_id"),)


class HintTaken(Base):
    """A hint a student opened for one test ("Hints" below): its level (1
    the free hint, 2 the second, 3 the code), one row each, never removed —
    a hint once seen can't be unseen, and the unique row is what stops a
    double click or two workers charging twice. The test is the sha1 of its
    label, as XP sources name tests. PyIDE's own table, no foreign keys."""
    __tablename__ = "hints_taken"

    id = Column(Integer, primary_key=True)
    assignment_id = Column(Integer, index=True, nullable=False)
    student_id = Column(Integer, index=True, nullable=False)
    test_key = Column(String(12), nullable=False)
    level = Column(Integer, nullable=False)
    taken_at = Column(DateTime, nullable=False,
                      default=lambda: datetime.now(timezone.utc))
    __table_args__ = (UniqueConstraint("assignment_id", "student_id", "test_key", "level"),)


class PuzzleProgress(Base):
    """How one student is getting on with one ```puzzle in one assignment's
    notes ("Puzzle progress" below): how many times they've pressed Run,
    and when they first solved it and how many runs that took. Practice
    only — it touches no grade and pays no XP; it's for the teacher to see
    who is stuck while the class works on its own. The puzzle is the same
    short hash of its text that puzzle.js keeps its localStorage under, so
    the page and the server name it alike. PyIDE's own table."""
    __tablename__ = "puzzle_progress"

    id = Column(Integer, primary_key=True)
    assignment_id = Column(Integer, index=True, nullable=False)
    student_id = Column(Integer, index=True, nullable=False)
    puzzle_key = Column(String(12), nullable=False)
    runs = Column(Integer, nullable=False, default=0)
    hints = Column(Integer, nullable=False, default=0)   # the puzzle's hint: lines opened (💡 Hint)
    runs_to_solve = Column(Integer)
    solved_at = Column(DateTime)
    last_at = Column(DateTime, nullable=False,
                     default=lambda: datetime.now(timezone.utc))
    __table_args__ = (UniqueConstraint("assignment_id", "student_id", "puzzle_key"),)


class DiscussionPost(Base):
    """One post in a discussion assignment ("Discussions" below): a reply to
    the teacher's prompt (parent_id NULL) or to another post. Never edited
    and never deleted, by the teacher's choice — a student who wants to say
    more adds a post — so a reply never ends up answering nothing.

    PyIDE's own table, like lab_states, no foreign keys for the same reason.
    `words` is kept so the grade and the green/yellow mark don't re-read
    every body on every poll."""
    __tablename__ = "discussion_posts"

    id = Column(Integer, primary_key=True)
    assignment_id = Column(Integer, index=True, nullable=False)
    author_id = Column(Integer, index=True, nullable=False)
    parent_id = Column(Integer, nullable=True)
    body = Column(Text, nullable=False, default="")
    words = Column(Integer, nullable=False, default=0)
    created_at = Column(DateTime, nullable=False,
                        default=lambda: datetime.now(timezone.utc))


class LevelPick(Base):
    """The level a student chose for an assignment's coding exercise or its
    challenge (v11, "Levels" below): easy, medium or master. One row per
    (assignment, student, key). PyIDE's own table,
    like lab_states, no foreign keys for the same reason."""
    __tablename__ = "level_picks"
    __table_args__ = (UniqueConstraint("assignment_id", "student_id", "key"),)

    id = Column(Integer, primary_key=True)
    assignment_id = Column(Integer, index=True, nullable=False)
    student_id = Column(Integer, index=True, nullable=False)
    key = Column(String(16), nullable=False)
    level = Column(String(8), nullable=False)
    #: 1 once the student has changed level for this part: it earns no
    #: points from then on (the teacher's rule), even if they change back —
    #: or anyone could look at the easy blanks and return.
    changed = Column(Integer, nullable=False, default=0)
    picked_at = Column(DateTime, nullable=False,
                       default=lambda: datetime.now(timezone.utc))


class LevelSuggestion(Base):
    """The teacher's suggested level for one student on a class's roster
    (the class's Levels page), and whether it's locked. By roster row
    (Enrollment), so it can be set before the student has ever signed in,
    as the name picker's names are."""
    __tablename__ = "level_suggestions"
    __table_args__ = (UniqueConstraint("class_id", "enrollment_id"),)

    id = Column(Integer, primary_key=True)
    class_id = Column(Integer, index=True, nullable=False)
    enrollment_id = Column(Integer, nullable=False)
    level = Column(String(8), nullable=False, default="")
    locked = Column(Integer, nullable=False, default=0)


class LevelSetting(Base):
    """A class's Levels page settings: how its students see the teacher's
    name on a suggestion ("Mr. Franz suggests Medium")."""
    __tablename__ = "level_settings"

    class_id = Column(Integer, primary_key=True, autoincrement=False)
    teacher_name = Column(String(80), nullable=False, default="")


class AssignmentGrade(Base):
    """An assignment's place in the class's gradebook ("Gradebook" below):
    its Skyward category (a code from SKYWARD_CATEGORIES) and its due date
    ("YYYY-MM-DD"), which the Skyward file needs. Set in the gradebook's
    column headers or by the assignment page's Download for Skyward.
    PyIDE's own table, like lab_states."""
    __tablename__ = "assignment_grades"

    assignment_id = Column(Integer, primary_key=True, autoincrement=False)
    category = Column(String(8), nullable=False, default="")
    due = Column(String(10), nullable=False, default="")


class GradebookHidden(Base):
    """An assignment the teacher isn't going to grade, hidden from the
    class's gradebook (the teacher's request): not in the gradebook, the
    averages, the Skyward file or the students' own grades. Its own table
    rather than a column on assignment_grades, which is already deployed —
    create_all makes tables, never columns."""
    __tablename__ = "gradebook_hidden"

    assignment_id = Column(Integer, primary_key=True, autoincrement=False)


class CurriculumLink(Base):
    """A teacher's curriculum link (/curriculum/<token>; Dec 2026, the
    teacher: observers from his CHS classes should "see all the curriculum
    and not just the stuff that is live"). One per teacher, for all their
    classes; New link on the dashboard replaces the token. PyIDE's own
    table, so accounts.py is untouched."""
    __tablename__ = "curriculum_links"

    teacher_id = Column(Integer, primary_key=True, autoincrement=False)
    token = Column(String(40), nullable=False, unique=True, index=True)


class ClassFormat(Base):
    """The lesson format a class is taught in (lesson_formats.py, the
    /teacher/formats page; Dec 2026). A class with no row is on the format
    its name suggests (lesson_formats.guess) until the teacher picks one.
    PyIDE's own table: create_all makes it, and accounts.py is untouched."""
    __tablename__ = "class_formats"

    class_id = Column(Integer, primary_key=True, autoincrement=False)
    format = Column(String(16), nullable=False, default="none")


class SkywardSent(Base):
    """An assignment already sent to Skyward for a class, and the scores that
    went: Skyward's "Import Scores and Create Assignments" always makes a NEW
    assignment, so sending one twice made duplicates in the teacher's
    gradebook. Export to Skyward sends only assignments with no row here; a
    score that changes after is marked in the gradebook for the teacher to
    type into Skyward (the teacher's choice). `scores` is JSON {student key:
    score text}, a key being the user id, or "e<roster id>" for a student who
    never signed in."""
    __tablename__ = "skyward_sent"
    __table_args__ = (UniqueConstraint("class_id", "assignment_id"),)

    id = Column(Integer, primary_key=True)
    class_id = Column(Integer, index=True, nullable=False)
    assignment_id = Column(Integer, nullable=False)
    sent_at = Column(DateTime, nullable=False, default=lambda: datetime.now(timezone.utc))
    scores = Column(Text, nullable=False, default="{}")


class CategoryWeight(Base):
    """How much one Skyward category counts in a class's average (the
    gradebook's weights, Skyward's weighted categories), in percent."""
    __tablename__ = "category_weights"
    __table_args__ = (UniqueConstraint("class_id", "category"),)

    id = Column(Integer, primary_key=True)
    class_id = Column(Integer, index=True, nullable=False)
    category = Column(String(8), nullable=False)
    weight = Column(Float, nullable=False, default=0.0)


class OnceDone(Base):
    """A change to existing rows that must happen exactly once (`_once`).
    Run on every boot instead, it would undo what teachers chose after it:
    hiding every lecture again each deploy would hide the ones they showed."""
    __tablename__ = "pyide_once_done"

    name = Column(String(64), primary_key=True)
    done_at = Column(DateTime, nullable=False,
                     default=lambda: datetime.now(timezone.utc))


Base.metadata.create_all(engine)

# Signing in, saved work, assignments and turning in. Its own metadata, so it
# creates only its own tables and never touches snippets or WebIDE's.
accounts.create_all(engine)


def _once(name, sql, eng=None):
    """Run `sql` once ever, remembered in the database rather than a flag file
    (Render wipes the disk on deploy). The mark goes in the same transaction
    as the change, so two workers booting together can't both run it: the
    second's insert hits the primary key and its whole transaction rolls back."""
    from sqlalchemy import text
    eng = eng or engine
    try:
        with eng.begin() as conn:
            if conn.execute(text("SELECT 1 FROM pyide_once_done WHERE name = :n"),
                            {"n": name}).first():
                return False
            conn.execute(text("INSERT INTO pyide_once_done (name, done_at) VALUES (:n, :t)"),
                         {"n": name, "t": datetime.now(timezone.utc)})
            conn.execute(text(sql))
        return True
    except Exception:
        return False


# The teacher's ask (2026-11-10): Watch Teacher Lecture and the live link
# hidden on every assignment already in a class, not only on new ones (_place
# already starts those hidden). Show lecture / Show live link on the class page
# brings one back, and it stays shown: this runs once ever, not every boot.
HIDE_OLD_LECTURES = ("UPDATE class_items SET show_deck = 0, show_live = 0 "
                     "WHERE assignment_id IS NOT NULL")
_once("hide-lectures-and-live-2026-11-10", HIDE_OLD_LECTURES)

# Since 2026-11-18 a lecture or live link shown on an assignment that isn't
# assigned (hidden) reaches students on its own (_class_rows). Before, both
# switches did nothing on a hidden row, so one flipped on there would suddenly
# show a future lesson to the class. Off on every hidden row, once: what
# students see is unchanged, and the teacher turns them on from here.
HIDDEN_ROWS_SWITCHES_OFF = ("UPDATE class_items SET show_deck = 0, show_live = 0 "
                            "WHERE assignment_id IS NOT NULL AND hidden = 1")
_once("hidden-rows-switches-off-2026-11-18", HIDDEN_ROWS_SWITCHES_OFF)


# Columns added after the table first shipped, with the DDL to add each one.
# Every default has to make an existing row correct: an old snapshot has no
# attached files and is not a demo.
LATER_COLUMNS = [
    ("files", "ALTER TABLE snippets ADD COLUMN files TEXT NOT NULL DEFAULT '{}'"),
    ("hidden", "ALTER TABLE snippets ADD COLUMN hidden INTEGER NOT NULL DEFAULT 0"),
    # every snapshot made before WebIDE moved in is a Python one
    ("ide", "ALTER TABLE snippets ADD COLUMN ide VARCHAR(16) NOT NULL DEFAULT 'pyide'"),
]


def _add_missing_columns() -> None:
    """Bring an older deployment's table up to date.

    create_all() only creates missing tables, never missing columns, so a
    database written before a column existed would break on the first query.
    Each ALTER runs only when its column is absent, so this is safe to run on
    every boot — which it does, because Render restarts a service on deploy
    and there is no migration step to remember.
    """
    from sqlalchemy import inspect, text

    try:
        existing = {c["name"] for c in inspect(engine).get_columns("snippets")}
    except Exception:
        return
    for name, ddl in LATER_COLUMNS:
        if name in existing:
            continue
        with engine.begin() as conn:
            try:
                conn.execute(text(ddl))
            except Exception:
                pass


_add_missing_columns()


def new_slug(db) -> str:
    """Random short id, retried on the (very unlikely) collision."""
    for _ in range(12):
        slug = "".join(secrets.choice(ID_ALPHABET) for _ in range(ID_LENGTH))
        if not db.query(Snippet.id).filter_by(slug=slug).first():
            return slug
    raise RuntimeError("could not allocate a share id")


def clean(value, limit) -> str:
    value = re.sub(r"\s+", " ", str(value or "")).strip()
    return value[:limit]


def validate_files(raw, ide="pyide"):
    """Check an incoming {name: contents} map for a project of this IDE.
    Returns (files, error).

    A Python project's files are what it attaches beside main.py, so none at
    all is fine and main.py is refused. A web project is nothing but files,
    so it needs its index.html — without one there is no page to open."""
    spec = IDES[ide]
    if raw in (None, ""):
        raw = {}
    if not isinstance(raw, dict):
        return None, "Those attached files could not be read."
    if len(raw) > spec["max_files"]:
        return None, "A project can hold at most %d files." % spec["max_files"]

    files, total = {}, 0
    folders = spec.get("folders")
    for name, body in raw.items():
        name = str(name).strip()
        if folders:
            # A backslash is never legal, and saying so before the pattern
            # runs means a Windows-shaped path gets a sentence about slashes
            # rather than one about extensions.
            if "\\" in name:
                return None, ("'%s' uses backslashes. Folders here are written "
                              "with a forward slash: templates/index.html" % name)
            if not FOLDER_FILE_NAME.match(name):
                return None, ("'%s' is not a valid file name. Use letters, "
                              "digits, dashes and underscores, end with an "
                              "extension like %s, and put it either at the "
                              "top level or in one of %s."
                              % (name, spec["name_example"], " or ".join(folders)))
        # no directories, no traversal — these are plain names in one folder
        elif "/" in name or "\\" in name or name in (".", ".."):
            return None, "'%s' is not a valid file name." % name
        elif not FILE_NAME.match(name):
            return None, ("'%s' is not a valid file name. Use letters, digits, "
                          "dashes and underscores, and end with an extension "
                          "like %s." % (name, spec["name_example"]))
        if spec["entry_in_code"] and name.lower() == spec["entry"]:
            return None, ("main.py is the program itself and is saved with the "
                          "project, so it can't also be attached as a file.")
        if not isinstance(body, str):
            return None, "'%s' could not be read as text." % name
        size = len(body.encode("utf-8"))
        if size > spec["max_file_bytes"]:
            return None, "'%s' is too large to save." % name
        total += size
        if total > spec["max_total"]:
            return None, "Those files are too large to save together."
        files[name] = body

    entries = spec.get("entries")
    if entries:
        # Any one will do: which one decides the kind (flask_kind).
        if not any(e in files for e in entries):
            return None, ("A project needs an %s (a Flask app), a %s (a SQL "
                          "project) or an %s (a PHP site) — that is the file "
                          "that runs." % entries)
    elif not spec["entry_in_code"] and spec["entry"] not in files:
        return None, "A project needs an %s to open." % spec["entry"]
    return files, None


def read_project(data, ide, *, empty, too_big, code=None, allow_empty=False):
    """The code and files a request sends for a project of this IDE.

    Returns (code, files, None), or (None, None, (reply, status)) to send
    back as it is. `empty` and `too_big` are the route's own words for an
    empty or oversized program, so a Python project's answers are exactly
    what they were before IDEs existed. `code` overrides what the request
    sent (a turn-in falls back to the draft's).

    A web project's `code` is always "", whatever was sent: everything it
    has is in its files, as WebIDE always stored it, and a stray `code`
    kept on the row would be compared by the automatic turn-in forever."""
    if IDES[ide]["entry_in_code"]:
        code = data.get("code", "") if code is None else code
        if not isinstance(code, str) or (not allow_empty and not code.strip()):
            return None, None, (jsonify(error=empty), 400)
        if len(code.encode("utf-8")) > MAX_CODE_BYTES:
            return None, None, (jsonify(error=too_big), 413)
    else:
        code = ""
    files, file_error = validate_files(data.get("files"), ide)
    if file_error:
        return None, None, (jsonify(error=file_error), 400)
    return code, files, None


# --------------------------------------------------------------------------
# App
# --------------------------------------------------------------------------



class PackedRequest(Flask.request_class):
    """Read a JSON body that static/flask/pack.js sent as base64 — FlaskIDE's,
    moved here with it (Nov 2026). A Flask project's editor encodes every
    save; a body sent plain is read as it always was.

    Render puts a firewall in front of the app, and it refuses requests whose
    body *looks* like an attack. For a web programming class that is the
    lesson itself: a teacher's notes full of HTML, Flask and f-strings were
    turned away before they reached us, so nothing showed in our logs, and
    the editor, handed the firewall's page instead of JSON, said "Couldn't
    reach the server." The assignment silently never saved. No single line
    was to blame — each pasted alone saved fine — so leaving out a pattern
    is not a fix. pack.js sends every JSON body as
    {"_packed": base64(utf-8 JSON)}, and this unwraps it before any route
    sees it.

    Every check still happens after this: sign-in, teacher, file names,
    sizes. Only the shape on the wire changes. A plain JSON body is still
    read as before, so an editor tab opened before a deploy keeps saving.
    """

    def get_json(self, force=False, silent=False, cache=True):
        data = super().get_json(force=force, silent=silent, cache=cache)
        if isinstance(data, dict) and set(data) == {"_packed"}:
            try:
                data = json.loads(base64.b64decode(data["_packed"],
                                                   validate=True).decode("utf-8"))
            except (ValueError, TypeError):
                # binascii.Error and UnicodeDecodeError are both ValueErrors.
                if not silent:
                    raise BadRequest("That request could not be read.")
                data = None
        return data



app = Flask(__name__)
app.request_class = PackedRequest
# The editor's template asks which file a project opens on (entry_of).
app.jinja_env.globals["entry_of"] = entry_of
# A web lesson's page renders the id of the teacher's page it starts with.
app.jinja_env.globals["live_page_id"] = lambda page: _page_id(page)

#: The school's clock, for every time the server writes out as words. Times
#: are stored in UTC (accounts.now), and for a long while they were also
#: *shown* in UTC, so a student who saved at 2:15 PM in Pennsylvania read
#: "Saved 06:15 PM" — and nothing failed, it was just wrong. One school, one
#: zone, so it is a setting rather than a guess from each browser. Times
#: drawn by the page itself (attendance, a Classroom due date) use the
#: browser's clock instead and need nothing from here.
SCHOOL_TZ = ZoneInfo(os.environ.get("SCHOOL_TIMEZONE") or "America/New_York")


@app.template_filter("local")
def _local(t, fmt):
    """A stored time as words on the school's clock. SQLite hands back
    naive datetimes; every one stored here is UTC, so naive means UTC."""
    if t.tzinfo is None:
        t = t.replace(tzinfo=timezone.utc)
    return t.astimezone(SCHOOL_TZ).strftime(fmt)

# Signed session cookies. Generated if unset so the app still boots locally,
# but then every restart logs everyone out — set it properly on the server.
app.secret_key = os.environ.get("SECRET_KEY") or secrets.token_hex(32)
app.config.update(
    SESSION_COOKIE_HTTPONLY=True,
    SESSION_COOKIE_SAMESITE="Lax",       # Lax, not Strict: the OAuth redirect
                                        # arrives from Google and must carry
                                        # the cookie or login silently fails
    SESSION_COOKIE_SECURE=bool(os.environ.get("DATABASE_URL")),
)

# --------------------------------------------------------------------------
# Signing in
# --------------------------------------------------------------------------
# Entirely optional. With no Google credentials set, `oauth` stays None, the
# sign-in button never renders, and every route below behaves as it did before
# any of this existed.

def _announce_login_settings():
    """One line in the logs on boot, so a wrong setting is visible without
    anyone having to fail a sign-in to discover it."""
    if not accounts.login_configured():
        print("[pyide] Google sign-in: OFF "
              "(set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET to enable)")
        return
    domains = accounts.allowed_domains()
    print("[pyide] Google sign-in: ON — %s" % (
        ("only " + ", ".join("@" + d for d in domains)) if domains
        else "any Google account (ALLOWED_EMAIL_DOMAINS is empty)"))
    teachers = accounts.teacher_emails()
    print("[pyide] teachers: %s" % (", ".join(teachers) if teachers
                                    else "NONE SET — nobody can publish"))


_announce_login_settings()

oauth = None
if accounts.login_configured():
    from authlib.integrations.flask_client import OAuth

    oauth = OAuth(app)
    oauth.register(
        name="google",
        client_id=os.environ["GOOGLE_CLIENT_ID"],
        client_secret=os.environ["GOOGLE_CLIENT_SECRET"],
        server_metadata_url=(
            "https://accounts.google.com/.well-known/openid-configuration"
        ),
        client_kwargs={"scope": "openid email profile"},
    )


def current_user(db):
    """The signed-in user, or None. Never raises."""
    uid = session.get("uid")
    if not uid:
        return None
    return db.query(accounts.User).filter_by(id=uid).first()


def user_context(db):
    """What every template needs to know about who is looking."""
    user = current_user(db)
    return {
        "login_enabled": accounts.login_configured(),
        "user": user,
        "user_name": user.display_name() if user else "",
        "user_email": user.email if user else "",
        "is_teacher": bool(user and accounts.is_teacher(user.email)),
        # The name menu's classes: a teacher's own, a student's from the
        # rosters (see Classes). One query, on every page that has a menu.
        "my_classes": [{"id": c.id, "name": c.name, "url": url_for(
            "teacher_class" if user and c.teacher_id == user.id else "student_class",
            class_id=c.id)} for c in _my_classes(db, user)],
        # _idle.html: whether this page signs its student out when idle,
        # after how long, and which class's sitting its beat keeps open.
        "idle_seconds": (STUDENT_IDLE_SECONDS if user and not accounts.is_teacher(user.email)
                         else 0),
        "attend_class": None,
        # The editor theme they chose, when it's still theirs to use
        # (xp.theme_allowed). Every page's head script puts it on <html>
        # before the first paint; "" leaves the ordinary light/dark.
        "user_theme": _user_theme(db, user),
    }


def _user_theme(db, user):
    if user is None or not user.editor_theme:
        return ""
    level = xp.level_of(xp.total(db, user.id))
    return user.editor_theme if xp.theme_allowed(user, user.editor_theme, level) else ""


@app.context_processor
def inject_user():
    """Available to every template, so no page can forget who is looking."""
    db = SessionLocal()
    try:
        return user_context(db)
    finally:
        db.close()


_redirect_logged = [False]


@app.get("/login")
def login():
    if not oauth:
        abort(404)
    # Where to go afterwards, so a student who signs in from an assignment
    # link lands back on that assignment rather than on a blank editor.
    nxt = request.args.get("next", "")
    session["after_login"] = nxt if nxt.startswith("/") else ""
    target = url_for("auth_callback", _external=True, _scheme=_scheme())
    # Printed once per worker. Google's redirect_uri_mismatch page never says
    # which URI it objected to, so the exact string to paste into the Cloud
    # Console's "Authorized redirect URIs" is in the logs after a sign-in try.
    if not _redirect_logged[0]:
        _redirect_logged[0] = True
        print(f"[{APP_NAME}] redirect URI sent to Google: {target}", flush=True)
    try:
        # select_account: always show Google's account chooser. Without it
        # Google signs in with whichever account the browser has as its
        # default — on a teacher's laptop that is usually a personal Gmail,
        # and the only way round it was an incognito window. One extra click
        # for a student with one account; the right account for everyone.
        return oauth.google.authorize_redirect(target, prompt="select_account")
    except Exception:
        # Authlib fetches Google's discovery document on the first sign-in of
        # each worker, so a network blip or a blocked outbound request lands
        # here. A student should see a sentence and a way onwards, not a
        # stack trace — and the editor still works without signing in.
        return render_template(
            "signin_problem.html",
            reason="Couldn't reach Google just now. Try again in a moment."), 503


def _scheme():
    """Render terminates TLS in front of us, so url_for sees plain http."""
    return "https" if os.environ.get("DATABASE_URL") else "http"


@app.get("/auth/callback")
def auth_callback():
    if not oauth:
        abort(404)
    try:
        token = oauth.google.authorize_access_token()
    except Exception:
        return render_template("signin_problem.html",
                               reason="That sign-in didn't complete."), 400

    info = token.get("userinfo") or {}
    sub = info.get("sub")
    email = (info.get("email") or "").strip()

    # Checked here, on the server, from the verified token — never from
    # anything the browser handed us.
    if not sub or not email or not info.get("email_verified"):
        return render_template("signin_problem.html",
                               reason="Google didn't confirm that address."), 400
    if not accounts.email_allowed(email):
        # Name the addresses that WOULD work. Without this the page can only
        # say "not allowed", which is useless to a student picking the wrong
        # account and worse for whoever set the variable to a placeholder.
        allowed = accounts.allowed_domains()
        wanted = " or ".join("@" + d for d in allowed)
        return render_template(
            "signin_problem.html",
            reason="You signed in as %s, but this site only accepts %s "
                   "addresses." % (email, wanted),
            allowed=allowed,
            tried=email), 403

    db = SessionLocal()
    try:
        user = db.query(accounts.User).filter_by(google_sub=sub).first()
        if user is None:
            user = accounts.User(google_sub=sub, email=email,
                                 name=info.get("name") or "")
            db.add(user)
        else:
            user.email = email                     # a school can rename a mailbox
            user.name = info.get("name") or user.name
            user.last_seen = accounts.now()
        # Kept apart for Skyward, which matches on exactly these. A token
        # without them keeps what was there rather than blanking it.
        user.first_name = (info.get("given_name") or user.first_name or "")[:80]
        user.last_name = (info.get("family_name") or user.last_name or "")[:80]
        db.commit()
        session["uid"] = user.id
        # Fresh for this sign-in (_sign_out_idle_student): the idle clock,
        # and whether they teach, which TEACHER_EMAILS may have changed.
        session["teacher"] = accounts.is_teacher(user.email)
        session["act"] = int(time.time())
    finally:
        db.close()

    # Nowhere asked for: the front door, which sends each on to their page.
    return redirect(session.pop("after_login", "") or url_for("home"))


@app.get("/logout")
def logout():
    """Signing out ends any lesson this teacher is broadcasting here.

    The browser remembers a lesson so a reload resumes it, and nothing here
    can reach into localStorage to forget it. Ending the lesson is what makes
    that memory harmless: the next sign-in finds nothing open to resume. It
    is also what signing out means — nobody is at the keyboard any more, and
    the class should be told the lesson ended rather than watch a mirror that
    has quietly stopped.
    """
    uid = session.get("uid")
    if uid:
        db = SessionLocal()
        try:
            (db.query(accounts.LiveSession)
               .filter(accounts.LiveSession.host_id == uid, accounts.LiveSession.app.in_(EDITOR_IDES), accounts.LiveSession.ended == 0)
               .update({"ended": 1, "updated_at": _live_now()},
                       synchronize_session=False))
            db.commit()
        except Exception:
            db.rollback()      # signing out must work even if this does not
        finally:
            db.close()
    session.clear()
    return redirect(request.args.get("next") or url_for("home"))


# --------------------------------------------------------------------------
# Signing a student out after two idle hours
# --------------------------------------------------------------------------
# Students left tabs open for days and came back to a project in a page from
# last week, with last week's JavaScript, while the app changed under them.
# So a signed-in student who has done nothing for STUDENT_IDLE_SECONDS is
# signed out, and must sign in again — which also reloads the page.
#
# TWO HALVES, AND THEY HAVE TO AGREE.
#
# The server: the session holds `act`, when this student last did anything,
# and a request that finds it too old empties the session. "Did anything"
# is any request except a GET to /api/: the live page polls once a second
# and the editor fetches in the background, and if those counted, an open
# tab would keep itself signed in forever, which is the whole problem.
#
# The page (templates/_idle.html): it watches the keyboard and the mouse and
# POSTs /api/alive at most every five minutes while they are used. That is
# what makes reading the notes or typing count as being here, since neither
# reaches the server on its own. After the idle time it sends the student to
# sign in, and swallows keys until it has, so nothing typed after the server
# let go can be lost to a save that silently fails.
#
# CHROME REOPENS YESTERDAY'S TABS FROM ITS CACHE, without asking the server,
# and the page's clock starts again as if it had just loaded. So: a signed-in
# page is never cached (_no_store_signed_in), the page GETs /api/alive the
# moment it is opened or looked at, and an idle student who opens a page is
# sent to sign in rather than shown it signed out (below). Each one alone
# left the tab in use the next morning, which is what this is for.
#
# The page gives up two minutes before the server does. `act` is only
# rewritten once a minute, and the beat is sent at most every five, so the
# server's clock can be slightly behind the page's. Were it the other way
# round, a student could come back in that gap, type, and have the save
# refused with nothing on screen to say why.
#
# Teachers are never signed out: signing out ends a live lesson (logout),
# and a teacher presenting for two hours from one tab is not a stale tab.
# Signed-out students have nothing to sign out of.

STUDENT_IDLE_SECONDS = 2 * 60 * 60
BUSY_STEP_SECONDS = 6 * 60


def _counts_as_activity():
    if request.endpoint in ("static", "healthz", "serve_image"):
        return False
    return request.method != "GET" or not request.path.startswith("/api/")


@app.before_request
def _sign_out_idle_student():
    uid = session.get("uid")
    if not uid:
        return
    # Whether they teach, kept in the session so this is not a database
    # query on every poll. Sessions from before this existed look it up once.
    if "teacher" not in session:
        db = SessionLocal()
        try:
            user = db.query(accounts.User).filter_by(id=uid).first()
            session["teacher"] = bool(user and accounts.is_teacher(user.email))
        finally:
            db.close()
    if session["teacher"]:
        return
    t = int(time.time())
    last = session.get("act")
    if last is not None and t - last > STUDENT_IDLE_SECONDS:
        session.clear()
        # Opening a page: they were signed in, so sign in again, and back
        # here. Shown the page signed out instead, a student carried on in it
        # without noticing, saving into this browser and not their account.
        # Only the page itself — a fetch or a frame gets its usual answer.
        if (request.method == "GET" and not request.path.startswith("/api/")
                and request.headers.get("Sec-Fetch-Dest", "document") == "document"
                and "text/html" in request.headers.get("Accept", "")
                # A view-only link asks no one to sign in: an administrator
                # signed in here as a student, two hours idle, is shown the
                # page signed out, which is all it ever shows anyone.
                and not request.path.startswith(("/view/", "/curriculum/"))):
            return redirect(url_for("login", next=request.full_path.rstrip("?")))
        return
    # A session from before this existed starts its clock now, rather than
    # signing out every student in the room on the deploy. Once a minute at
    # most, so a busy student is not sent a new cookie on every request.
    if last is None or (_counts_as_activity() and t - last >= 60):
        # Time spent working, toward a Run's XP (xp_run). Each step counts
        # for at most BUSY_STEP_SECONDS, a little over the page's 5-minute
        # beat: a student who is typing beats that often, so their time all
        # counts, and one who went to lunch comes back with one step's worth
        # rather than the hour they were away.
        if last is not None:
            session["busy"] = session.get("busy", 0) + min(t - last, BUSY_STEP_SECONDS)
        session["act"] = t


@app.after_request
def _no_store_signed_in(response):
    """A signed-in page is never kept in the browser's cache. Chrome
    reopening last night's tabs would show them from there, and nothing
    would ask the server whether this student is still signed in."""
    if (session.get("uid") and response.mimetype == "text/html"
            and "Cache-Control" not in response.headers):
        response.headers["Cache-Control"] = "no-store"
    return response


@app.get("/api/alive")
def alive_check():
    """Whether this page is still signed in, asked as it is opened or looked
    at (_idle.html). A GET, so asking is not activity: a tab that is only
    looked at must not keep itself signed in."""
    db = SessionLocal()
    try:
        return jsonify(signed_in=current_user(db) is not None)
    finally:
        db.close()


@app.post("/api/alive")
def alive():
    """The page's "still here", sent while a student is using it. Being a
    POST, it has already moved the idle clock by the time it gets here;
    what is left is telling the page whether it is still signed in, and
    keeping the student's sitting in the class open (attendance)."""
    db = SessionLocal()
    try:
        user = current_user(db)
        if user is None:
            return jsonify(signed_in=False)
        data = request.get_json(silent=True) or {}
        try:
            class_id = int(data.get("class") or 0)
        except (TypeError, ValueError):
            class_id = 0
        # Only a class they have already come into by opening one of its
        # pages. The number comes from the page, and a beat must not be a way
        # to put yourself on another class's register.
        if class_id and db.query(accounts.Visit.id).filter_by(
                class_id=class_id, user_id=user.id).first():
            course = db.query(accounts.Course).filter_by(id=class_id).first()
            _attend(db, user, course, "")
        return jsonify(signed_in=True)
    finally:
        db.close()


# The front door. Signed out: open the editor, or sign in. Signed in, it
# goes on by itself — a teacher to their dashboard (classes on top), a
# student to their classes — so it is never a page anyone stops at twice.
@app.get("/")
def home():
    # "/" was the editor for most of this app's life, and links were made
    # to it with something after the "?" — Teach this lesson again's
    # /?teach=, shared bookmarks. Those were always meant for the editor.
    if request.query_string:
        return redirect(url_for("index") + "?" + request.query_string.decode("latin-1"))
    db = SessionLocal()
    try:
        user = current_user(db)
        if user is not None:
            if accounts.is_teacher(user.email):
                return redirect(url_for("teacher_home"))
            return redirect(url_for("my_classes"))
        return render_template("home.html", **user_context(db))
    finally:
        db.close()


@app.get("/classes")
def my_classes():
    """A student's classes, where signing in lands them. A teacher's are on
    their dashboard. None yet is said plainly, with the way round it."""
    db = SessionLocal()
    try:
        user = current_user(db)
        if user is None:
            return redirect(url_for("login", next=request.path))
        if accounts.is_teacher(user.email):
            return redirect(url_for("teacher_home"))
        # Each with its teacher's name, so two periods of the same course —
        # or two teachers' classes called "Programming 1" — can be told apart.
        courses = _my_classes(db, user)
        teachers = {u.id: u.display_name() for u in db.query(accounts.User).filter(
            accounts.User.id.in_([c.teacher_id for c in courses] or [0]))}
        enrolled = [{"name": c.name, "teacher": teachers.get(c.teacher_id, ""),
                     "url": url_for("student_class", class_id=c.id)}
                    for c in courses]
        return render_template("classes.html", enrolled=enrolled,
                               game=_game_card(db, user), **user_context(db))
    finally:
        db.close()


# The editor. It was "/" until the front door took that (home), and every
# link to it is url_for("index"), so they all moved with it.
@app.get("/new")
def index():
    ide = _ide_asked(request.args)
    if ide is None:
        abort(404)
    # A FlaskIDE project's kind is its starter's files (kind=sql, kind=php;
    # FlaskIDE's /sql and /php). Nothing else says which kind it is.
    title = "Untitled"
    if ide == "flaskide":
        files, title = FLASK_STARTERS.get(request.args.get("kind"), FLASK_STARTERS["flask"])
        files = dict(files)
    else:
        files = dict(WEB_STARTER) if ide == "webide" else {}
    return render_template(
        "index.html",
        ide=ide,
        code=DEFAULT_CODE if ide == "pyide" else "",
        files=files,
        title=title,
        author="",
        readonly=False,
        # only here can notes be written; shared snapshots and forks show them
        # rendered and never expose the markdown source
        authoring=True,
        slug=None,
        shared_at=None,
    )


def load_visible(db, slug):
    """A snapshot the /s routes are allowed to serve.

    A demo snapshot is not one of them. Changing /d/abc to /s/abc is the first
    thing anyone tries, so the refusal lives here rather than in the template:
    the code never leaves the database for a hidden row, whatever the URL says.
    """
    snip = db.query(Snippet).filter_by(slug=slug).first()
    if snip is None or snip.is_hidden or _ide_of(snip) not in EDITOR_IDES:
        abort(404)
    return snip


@app.get("/s/<slug>")
def view_shared(slug):
    db = SessionLocal()
    try:
        snip = load_visible(db, slug)
        return render_template(
            "index.html",
            ide=_ide_of(snip),
            code=snip.code,
            files=snip.file_map(),
            title=snip.title,
            author=snip.author,
            readonly=True,
            authoring=False,
            slug=snip.slug,
            shared_at=_local(snip.created_at, "%b %d, %Y at %I:%M %p"),
        )
    finally:
        db.close()


@app.get("/s/<slug>/fork")
def fork_shared(slug):
    """Open a shared snapshot as an editable copy."""
    db = SessionLocal()
    try:
        snip = load_visible(db, slug)
        return render_template(
            "index.html",
            ide=_ide_of(snip),
            code=snip.code,
            files=snip.file_map(),
            title=f"Copy of {snip.title}",
            author="",
            readonly=False,
            authoring=False,
            slug=None,
            shared_at=None,
        )
    finally:
        db.close()


@app.get("/s/<slug>/raw")
@app.get("/s/<slug>/raw/<path:name>")
def raw_shared(slug, name=None):
    db = SessionLocal()
    try:
        snip = load_visible(db, slug)
        # The program as text: main.py for Python, the page for the web
        ide = _ide_of(snip)
        if name is not None:
            # One file by name (WebIDE's and FlaskIDE's /raw/<name>), for
            # diffing or feeding to a checker; main.py is a Python share's code.
            files = snip.file_map()
            if IDES[ide]["entry_in_code"] and name == "main.py":
                return snip.code, 200, {"Content-Type": "text/plain; charset=utf-8"}
            if name not in files:
                abort(404)
            return files[name], 200, {"Content-Type": "text/plain; charset=utf-8"}
        body = (snip.code if IDES[ide]["entry_in_code"]
                else snip.file_map().get(entry_of(ide, snip.file_map()), ""))
        return body, 200, {"Content-Type": "text/plain; charset=utf-8"}
    finally:
        db.close()


# --------------------------------------------------------------------------
# Demo links — output only, no code on display
# --------------------------------------------------------------------------
#
# The program still has to reach the browser: Pyodide runs it there, which is
# what makes the whole IDE free to run and impossible to abuse. So this is not
# encryption and it is not sold as such. What it does is remove every ordinary
# way of reading the code — there is no editor on the page, no markup holding
# the source, no /raw, no fork, and no Download. Recovering it means opening
# the network panel on purpose, which is a different kind of student from the
# one who presses Ctrl+U out of curiosity.


def load_demo(db, slug):
    snip = db.query(Snippet).filter_by(slug=slug).first()
    if snip is None or not snip.is_hidden or _ide_of(snip) not in EDITOR_IDES:
        abort(404)
    return snip


@app.get("/d/<slug>")
def view_demo(slug):
    db = SessionLocal()
    try:
        snip = load_demo(db, slug)
        # Deliberately no code and no file contents in this render: the page
        # asks for them separately, and only once Run is pressed. A web
        # project's is WebIDE's page, which shows the finished page.
        page = {"webide": "demo_web.html",
                "flaskide": "play_flask.html"}.get(_ide_of(snip), "demo.html")
        return render_template(page, title=snip.title, slug=snip.slug)
    finally:
        db.close()


@app.get("/play")
def play():
    """A kaypy game from the editor, in a tab of its own.

    The demo page's player, with nothing behind it on the server: the editor
    puts the project in this browser's storage and opens this page, which
    reads it from there (see runInNewTab in app.js). So there is no slug, no
    row, and nothing here for anyone else to open.
    """
    # A web project's New tab (runners/web.js opens /play?ide=webide) is
    # WebIDE's player, reading its own key from storage.
    if request.args.get("ide") == "webide":
        return render_template("demo_web.html", title="Page", slug=None, play=True)
    if request.args.get("ide") == "flaskide":
        return render_template("play_flask.html", title="App", slug=None)
    return render_template("demo.html", title="Game", slug=None, play=True)


@app.get("/d/<slug>/source")
def demo_source(slug):
    """What the demo page fetches when Run is pressed."""
    db = SessionLocal()
    try:
        snip = load_demo(db, slug)
        response = jsonify(code=snip.code, files=snip.file_map())
        # Nothing here should sit in a shared cache or turn up in a search
        # result, and a stale copy would be a stale demo.
        response.headers["Cache-Control"] = "no-store"
        response.headers["X-Robots-Tag"] = "noindex, nofollow"
        return response
    finally:
        db.close()


@app.post("/api/share")
def create_share():
    data = request.get_json(silent=True) or {}
    ide = _ide_asked(data)
    if ide is None:
        return jsonify(error="This editor can't share that kind of project."), 400
    author = clean(data.get("author"), 80)

    code, files, refused = read_project(
        data, ide, empty="There's no code to share yet.",
        too_big="That program is too large to share.")
    if refused:
        return refused
    # a submission nobody can be identified from is no use to a teacher
    if not author:
        return jsonify(error="Put your name in before sharing.",
                       field="author"), 400

    hidden = bool(data.get("hidden"))

    db = SessionLocal()
    try:
        snip = Snippet(
            slug=new_slug(db),
            title=clean(data.get("title"), 120) or "Untitled",
            author=author,
            code=code,
            files=json.dumps(files),
            hidden=1 if hidden else 0,
            ide=ide,
        )
        db.add(snip)
        db.commit()
        route = "view_demo" if hidden else "view_shared"
        return jsonify(
            slug=snip.slug,
            hidden=hidden,
            url=url_for(route, slug=snip.slug, _external=True),
        )
    finally:
        db.close()


# --------------------------------------------------------------------------
# Saved work
# --------------------------------------------------------------------------
# A draft is a student's living copy: it autosaves as they type and is found
# again by who they are, not by a link they have to keep. There is exactly one
# per student per assignment, so opening the assignment link a week later
# returns them to their own work rather than to a fresh starter.
#
# THE NOTES ARE THE ASSIGNMENT'S, NOT THE DRAFT'S. A draft is made by copying
# the assignment's files, notes included, and for a long time the student was
# shown that copy forever after: a teacher who fixed a typo or added a slide
# reached only students who had not opened the link yet, with nothing on
# either screen to say so. Now every page that shows a student their draft
# swaps the assignment's notes in as they are now (_current_notes).
#
# The copy in the draft is kept exactly as it was, whatever the browser
# sends back (_keep_notes). The automatic turn-in compares the draft with
# what was last handed in, so if saving wrote the new notes into it,
# fixing a typo in the notes would hand in every student's work again, and
# "turned in again since your feedback" would appear about nothing.
#
# Every .md file counts as notes. A student can make one, but on an
# assignment it opens read-only, so it never holds anything they wrote.


def _is_notes(name):
    return name.lower().endswith((".md", ".markdown"))


def _current_notes(item, files):
    """A draft's `files` as its student should see them: the assignment's
    notes as they are now, answer keys out, in place of the draft's copy."""
    if item is None:
        return files
    out = {k: v for k, v in files.items() if not _is_notes(k)}
    out.update({k: v for k, v in quiz.redact_files(item.file_map()).items()
                if _is_notes(k)})
    return out


def _keep_notes(draft, files):
    """`files` as sent by the browser, with the draft's stored notes kept in
    place of any it sent (see above)."""
    if not draft.assignment_id:
        return files
    out = {k: v for k, v in files.items() if not _is_notes(k)}
    out.update({k: v for k, v in draft.file_map().items() if _is_notes(k)})
    return out


def _draft_payload(db, draft, extra=None):
    ctx = user_context(db)
    # Authoring means "these notes are yours to edit", and it also decides
    # whether the notes pane can be selected at all. You own the notes in your
    # own project; on an assignment they belong to whoever set it, so a student
    # gets them read-only and uncopyable — but the teacher must not be locked
    # out of their own material.
    owns_notes = ctx["is_teacher"] or draft.assignment_id is None
    item = (db.query(accounts.Assignment).filter_by(id=draft.assignment_id).first()
            if draft.assignment_id else None)
    ctx.update(
        ide=_ide_of(draft),
        code=draft.code,
        files=_current_notes(item, draft.file_map()),
        title=draft.title,
        author=ctx["user_name"],
        readonly=False,
        authoring=owns_notes,
        slug=None,
        shared_at=None,
        draft_slug=draft.slug,
        # Where this tab starts: every save says it, and the server refuses
        # one from a tab another tab has overtaken.
        draft_version=draft.version or 0,
    )
    # HAS THIS COPY BEEN WORKED ON YET?
    #
    # Used by the rescue in the editor: a student who typed while signed out
    # and then signed in gets that work put back, and this decides whether it
    # can happen silently. A draft still identical to the starter has nothing
    # to lose, which is the ordinary case — the draft was made moments ago by
    # the very click that signed them in. Anything else gets asked about,
    # because restoring would destroy real work.
    ctx["draft_fresh"] = True
    if draft.assignment_id:
        starter = db.query(accounts.Assignment).filter_by(
            id=draft.assignment_id).first()
        if starter is not None:
            # Against the starter AS THE STUDENT WAS GIVEN IT, with the
            # answer keys taken out of its notes. Compared with the teacher's
            # copy, no draft of an assignment with questions would ever look
            # untouched, and every sign-in would ask about restoring work.
            # The notes as shown, so a teacher editing them does not make
            # every untouched draft look worked on.
            ctx["draft_fresh"] = (
                draft.code == starter.code
                and _current_notes(starter, draft.file_map())
                == quiz.redact_files(starter.file_map()))
    ctx.update(extra or {})
    return ctx


@app.get("/p/<slug>")
def open_draft(slug):
    """A student's own saved project."""
    db = SessionLocal()
    try:
        user = current_user(db)
        if user is None:
            return redirect(url_for("login", next=request.path))
        draft = db.query(accounts.Draft).filter_by(slug=slug).first()
        if draft is None:
            abort(404)
        # Somebody else's work is simply not found, rather than forbidden —
        # there is no reason to confirm that a given link belongs to anyone.
        # Nor is a project this editor can't open (EDITOR_IDES).
        if draft.owner_id != user.id or _ide_of(draft) not in EDITOR_IDES:
            abort(404)

        assignment = None
        if draft.assignment_id:
            assignment = db.query(accounts.Assignment).filter_by(
                id=draft.assignment_id).first()

        submitted = None
        if assignment:
            submitted = db.query(accounts.Submission).filter_by(
                assignment_id=assignment.id, student_id=user.id).first()

        return render_template("index.html", **_draft_payload(db, draft, {
            "attend_class": _attend_item(db, user, assignment),
            "assignment_title": assignment.title if assignment else "",
            "assignment_slug": assignment.slug if assignment else "",
            "submitted_at": _local(submitted.submitted_at, "%b %d at %I:%M %p")
                            if submitted else "",
        }))
    finally:
        db.close()


STALE_TAB = ("This was changed in another tab or window, so this one has "
             "stopped saving to keep that work safe. Reload this page to carry "
             "on from the latest version.")


def _stale(draft, data):
    """A 409 if this write comes from a tab that has fallen behind, else None.

    Behind means: the draft has been written since the version this tab last
    saw, and not by this tab. See Draft.version in accounts.py for why.

    A request with no `base` or `tab` is from a page loaded before this guard
    existed — an open tab during the deploy — and is let through as before,
    rather than stranding a student mid-sentence on the day it ships.

    Read then written, not one conditional UPDATE: the race it leaves is two
    tabs saving within the same few milliseconds, which a person with two
    tabs cannot do. The race it closes is minutes wide.
    """
    base, tab = data.get("base"), data.get("tab")
    if base is None or not isinstance(tab, str) or not tab:
        return None
    try:
        base = int(base)
    except (TypeError, ValueError):
        return None
    if base != (draft.version or 0) and draft.writer != tab[:24]:
        return jsonify(error=STALE_TAB, stale=True), 409
    return None


def _written(draft, data):
    """Stamp a write: the next version, and which tab made it."""
    draft.version = (draft.version or 0) + 1
    tab = data.get("tab")
    draft.writer = tab[:24] if isinstance(tab, str) else ""


#: How often a student's changed work is turned in for them while they
#: work. The page asks (account.js, live.js); the server only checks that
#: something changed. Two minutes: often enough that a forgotten Turn in
#: loses little, rarely enough not to fill the snapshots table.
AUTO_TURN_IN_SECONDS = 120


def _auto_turn_in(db, item, user, draft=None):
    """Turn a student's work in for them: after they answer a question, or
    while they work (the page asks every AUTO_TURN_IN_SECONDS, and once more
    as it closes). The teacher asked for this because students answered
    questions and never pressed Turn in — and an answer only reaches the
    teacher's Turned in list, and Classroom, with a Submission.

    Unlike pressing Turn in it never counts an attempt (times_submitted),
    and it never makes a snapshot of work that hasn't changed since the last
    one, so a student who sits still makes nothing. A lesson has no snapshot
    at all; neither does a coding assignment answered in a live lesson
    before any code was saved — the teacher's list then simply has no Open
    link until there is code to open.

    Returns the Submission, or None when nothing was done (closed, or a
    teacher trying their own assignment). Commits."""
    if item is None or item.closed or user.id == item.teacher_id:
        return None
    row = db.query(accounts.Submission).filter_by(
        assignment_id=item.id, student_id=user.id).first()
    snap = None
    if draft is not None and not _is_lesson(item):
        had = (db.query(Snippet).filter_by(slug=row.snippet_slug).first()
               if row is not None and row.snippet_slug else None)
        if had is not None and had.code == draft.code and had.file_map() == draft.file_map():
            return row                        # nothing new to hand in
        if had is not None and row.auto_snap:
            # Its own last copy: rewritten, not added to (Submission.auto_snap).
            had.code, had.files = draft.code, draft.files
            had.title = draft.title or item.title
        else:
            snap = Snippet(slug=new_slug(db), title=draft.title or item.title,
                           author=user.display_name(), code=draft.code,
                           files=draft.files, ide=_ide_of(draft))
            db.add(snap)
            db.flush()
    if row is None:
        # 0 attempts: pressing Turn in is an attempt, and this wasn't one.
        # The student's first press then counts 1, not "turned in 2 times".
        row = accounts.Submission(assignment_id=item.id, student_id=user.id,
                                  snippet_slug=snap.slug if snap else "",
                                  times_submitted=0, auto_snap=1 if snap else 0)
        db.add(row)
    else:
        if snap is not None:
            row.snippet_slug, row.auto_snap = snap.slug, 1
        row.submitted_at = accounts.now()
    try:
        db.commit()
    except Exception:
        # The other worker made the row a moment ago (two quick answers).
        # Theirs stands; this one's work will be in the next turn-in.
        db.rollback()
        row = db.query(accounts.Submission).filter_by(
            assignment_id=item.id, student_id=user.id).first()
    return row


def _when(row):
    return _local(row.submitted_at, "%b %d at %I:%M %p") if row is not None else ""


@app.post("/api/draft/<slug>")
def save_draft(slug):
    """Autosave. Called a moment after the student stops typing.

    With `turn_in` (sent by the page every couple of minutes while the work
    changes, and as it closes) the saved work is also turned in for them —
    see _auto_turn_in."""
    db = SessionLocal()
    try:
        user = current_user(db)
        if user is None:
            return jsonify(error="not signed in"), 401
        draft = db.query(accounts.Draft).filter_by(slug=slug).first()
        if (draft is None or draft.owner_id != user.id
                or _ide_of(draft) not in EDITOR_IDES):
            return jsonify(error="no such project"), 404

        data = request.get_json(silent=True) or {}
        # An autosave of a program typed down to nothing is still a save.
        code, files, refused = read_project(
            data, _ide_of(draft), empty="bad code",
            too_big="That program is too large to save.", allow_empty=True)
        if refused:
            return refused

        stale = _stale(draft, data)
        if stale:
            return stale

        draft.code = code
        draft.files = json.dumps(_keep_notes(draft, files))
        draft.title = clean(data.get("title"), 200) or draft.title
        draft.updated_at = accounts.now()
        _written(draft, data)
        db.commit()
        turned = None
        if data.get("turn_in") and draft.assignment_id:
            item = db.query(accounts.Assignment).filter_by(id=draft.assignment_id).first()
            turned = _auto_turn_in(db, item, user, draft)
        return jsonify(saved_at=_local(draft.updated_at, "%I:%M %p"),
                       version=draft.version, turned_in_at=_when(turned))
    finally:
        db.close()


@app.post("/api/draft")
def start_draft():
    """Keep a project the student started themselves.

    Assignments make a draft automatically, so this covers the other two ways
    into the editor: a new project, or a fork of somebody's share link. Press
    Save once and it becomes theirs, autosaving from then on exactly like an
    assignment does — nothing about the editor behaves differently afterwards.
    """
    db = SessionLocal()
    try:
        user = current_user(db)
        if user is None:
            return jsonify(error="Sign in first, then you can save projects."), 401

        data = request.get_json(silent=True) or {}
        ide = _ide_asked(data)
        if ide is None:
            return jsonify(error="This editor can't save that kind of project."), 400
        code, files, refused = read_project(
            data, ide, empty="There's nothing to save yet.",
            too_big="That program is too large to save.")
        if refused:
            return refused

        draft = accounts.Draft(
            slug=accounts.new_id(db, accounts.Draft),
            owner_id=user.id,
            assignment_id=None,           # not part of an assignment
            app=ide,
            title=clean(data.get("title"), 200) or "Untitled",
            code=code,
            files=json.dumps(files),
        )
        db.add(draft)
        db.commit()
        return jsonify(slug=draft.slug, url=url_for("open_draft", slug=draft.slug))
    finally:
        db.close()


@app.delete("/api/draft/<slug>")
def delete_draft(slug):
    """Throw away one of your own saved projects.

    Only ever your own, and only ever the working copy. Anything already
    turned in stays with the teacher untouched — a submission points at its
    own frozen snapshot, not at this. Deleting an assignment copy is also how
    a student starts that assignment over: open the link again and they get a
    clean one from the starter.
    """
    db = SessionLocal()
    try:
        user = current_user(db)
        if user is None:
            return jsonify(error="not signed in"), 401
        draft = db.query(accounts.Draft).filter_by(slug=slug).first()
        if (draft is None or draft.owner_id != user.id
                or _ide_of(draft) not in EDITOR_IDES):
            return jsonify(error="no such project"), 404
        db.delete(draft)
        db.commit()
        return jsonify(ok=True)
    finally:
        db.close()


@app.get("/api/my/projects")
def my_projects():
    """Everything this student has saved, newest first."""
    db = SessionLocal()
    try:
        user = current_user(db)
        if user is None:
            return jsonify(error="not signed in"), 401
        rows = (db.query(accounts.Draft)
                  .filter(accounts.Draft.owner_id == user.id, accounts.Draft.app.in_(EDITOR_IDES))
                  .order_by(accounts.Draft.updated_at.desc())
                  .limit(60).all())
        titles = {a.id: a.title for a in db.query(accounts.Assignment).all()}
        # which of these have been handed in, so deleting one can say so
        turned_in = {s.assignment_id for s in db.query(accounts.Submission)
                     .filter_by(student_id=user.id).all()}
        return jsonify(projects=[{
            "slug": d.slug,
            "title": d.title,
            "assignment": titles.get(d.assignment_id, ""),
            "submitted": bool(d.assignment_id and d.assignment_id in turned_in),
            "updated": _local(d.updated_at, "%b %d, %I:%M %p"),
            "url": url_for("open_draft", slug=d.slug),
        } for d in rows])
    finally:
        db.close()


@app.get("/my")
def my_work():
    """A student's own page: their assignments, then their projects.

    Assignments and projects are both drafts underneath, and the window this
    replaced listed them together — so an assignment a student had saved
    from a live lesson and then turned in looked like two things, a project
    and a submission. Here an assignment is one row that says where it
    stands, and the projects are only what is NOT for an assignment.

    There is no class roster, so the only assignments listed are ones this
    student has opened (that made a draft) or turned in. One they have never
    clicked the link for cannot be known about, and is not shown.
    """
    db = SessionLocal()
    try:
        user = current_user(db)
        if user is None:
            return redirect(url_for("login", next=request.path))

        drafts = (db.query(accounts.Draft)
                    .filter(accounts.Draft.owner_id == user.id, accounts.Draft.app.in_(EDITOR_IDES))
                    .order_by(accounts.Draft.updated_at.desc()).all())
        subs = {s.assignment_id: s for s in db.query(accounts.Submission)
                .filter_by(student_id=user.id).all()}
        wanted = {d.assignment_id for d in drafts if d.assignment_id} | set(subs)
        items = {a.id: a for a in db.query(accounts.Assignment)
                 .filter(accounts.Assignment.id.in_(wanted),
                         accounts.Assignment.app.in_(EDITOR_IDES)).all()} if wanted else {}

        def when(t):
            return _local(t, "%b %d at %I:%M %p")

        earned = {}
        for aid in items:
            # A quiz's points (`quiz: yes`) are the teacher's to tell: shown
            # here, they'd move with each answer and say whether it was right.
            if _is_quiz(items[aid]):
                continue
            got = _earned(db, aid).get(user.id)
            if got is not None:
                earned[aid] = got

        assignments, projects, seen = [], [], set()
        for d in drafts:
            item = items.get(d.assignment_id)
            if item is None:
                # No assignment, or one deleted since: an ordinary project.
                # (Deleting an assignment is refused once anyone has turned
                # in, so nothing handed in is lost by listing it this way.)
                projects.append({"slug": d.slug, "title": d.title or "Untitled",
                                 "kind_label": _kind_label(d),
                                 "updated": when(d.updated_at),
                                 "url": url_for("open_draft", slug=d.slug)})
                continue
            seen.add(item.id)
            assignments.append(_my_assignment(item, d, subs.get(item.id), when,
                                              earned.get(item.id)))
        # Turned in, and then the working copy deleted. What was handed in is
        # still the teacher's, so it still belongs on this list.
        for aid, sub in subs.items():
            item = items.get(aid)
            if item is not None and aid not in seen:
                assignments.append(_my_assignment(item, None, sub, when,
                                                  earned.get(aid)))

        # Seen, now that it is on their screen. After the rows are built, so
        # this visit still shows New and the next one does not.
        fresh = [s for s in subs.values()
                 if (s.feedback or s.score is not None) and not s.feedback_seen]
        for s in fresh:
            s.feedback_seen = 1
        if fresh:
            db.commit()

        return render_template("my.html", assignments=assignments,
                               projects=projects)
    finally:
        db.close()


def _kind_label(row):
    """What kind of project a draft or assignment is, for a list holding
    every kind (My work): "" for Python, as it always was, else Web, Flask,
    SQL or PHP — FlaskIDE's My work said SQL and PHP the same way."""
    ide = _ide_of(row)
    if ide == "webide":
        return "Web"
    if ide == "flaskide":
        return {"sql": "SQL", "php": "PHP"}.get(flask_kind(row.file_map()), "Flask")
    return ""


def _my_assignment(item, draft, sub, when, earned=None):
    return {
        "title": item.title,
        "kind_label": _kind_label(item),
        "closed": bool(item.closed),
        "draft_slug": draft.slug if draft else "",
        # Their copy if they still have one, else the handout link, which
        # makes a fresh copy from the starter.
        "url": (url_for("open_draft", slug=draft.slug) if draft
                else url_for("open_assignment", slug=item.slug)),
        "updated": when(draft.updated_at) if draft else "",
        "submitted": when(sub.submitted_at) if sub else "",
        "times": (sub.times_submitted or 1) if sub else 0,
        # A lesson's turn-in has no snapshot; the lesson itself is the link.
        "turned_in_url": (url_for("view_shared", slug=sub.snippet_slug)
                          if sub and sub.snippet_slug else ""),
        "feedback": (sub.feedback or "") if sub else "",
        "feedback_when": (_local(sub.feedback_at, "%b %d at %I:%M %p")
                          if sub and sub.feedback_at else ""),
        "score": _score_text(sub.score) if sub else "",
        # Points from the questions in the notes, and what the grade comes
        # to with them. The questions count as soon as they are answered,
        # turned in or not, so this is shown with no submission too.
        "quiz": _score_text(earned),
        "total": _score_text(_total(sub.score if sub else None, earned)),
        "out_of": item.out_of or "",
        "feedback_new": bool(sub and (sub.feedback or sub.score is not None)
                             and not sub.feedback_seen),
        # Turned in again after the comment was written: it may be about
        # something they have since fixed, and they should know which.
        "feedback_older": bool(sub and sub.feedback_at
                               and sub.submitted_at > sub.feedback_at),
    }


# --------------------------------------------------------------------------
# Assignments
# --------------------------------------------------------------------------

@app.post("/api/assignment")
def publish_assignment():
    """Turn whatever the teacher is looking at into an assignment link."""
    db = SessionLocal()
    try:
        user = current_user(db)
        if user is None or not accounts.is_teacher(user.email):
            return jsonify(error="Only a teacher can publish an assignment."), 403

        data = request.get_json(silent=True) or {}
        ide = _ide_asked(data)
        if ide is None:
            return jsonify(error="This editor can't hand out that kind of project."), 400
        code, files, refused = read_project(
            data, ide, empty="There's no code to hand out yet.",
            too_big="That program is too large.")
        if refused:
            return refused

        item = accounts.Assignment(
            slug=accounts.new_id(db, accounts.Assignment),
            app=ide,
            teacher_id=user.id,
            title=clean(data.get("title"), 200) or "Untitled assignment",
            code=code,
            files=json.dumps(files),
        )
        db.add(item)
        db.commit()
        _store_quiz_keys(db, item.id, files.values())
        library.adopt(db, item)
        return jsonify(slug=item.slug,
                       url=url_for("open_assignment", slug=item.slug,
                                   _external=True, _scheme=_scheme()))
    finally:
        db.close()


@app.get("/a/<slug>")
def open_assignment(slug):
    """The link a teacher hands out.

    Signed in, this finds the student's own copy — or makes one the first
    time — and sends them to it. Signed out, it behaves exactly like a fork
    of a shared project always has: an editable copy that saves nothing. A
    student with no account, or whose sign-in is being awkward, can still do
    the work and share a link the old way.
    """
    db = SessionLocal()
    try:
        item = db.query(accounts.Assignment).filter(
            accounts.Assignment.slug == slug,
            accounts.Assignment.app.in_(EDITOR_IDES)).first()
        if item is None:
            abort(404)

        user = current_user(db)

        # A discussion is the same page for everyone, its author included (who
        # gets the requirements and the counts on it).
        if _is_discussion(item):
            return _discussion_page(db, item, user)

        # The author clicking their own handout link. Without this they get a
        # student's copy of their own assignment: it sits in their project list
        # looking like a duplicate, it counts them among the students who have
        # started, and — worst — editing it changes nothing for the class,
        # because a draft is a copy. So the author lands on the editable
        # assignment instead, which is what they almost always wanted.
        # `?preview=1` still gives the student's view, on purpose.
        if (user is not None and user.id == item.teacher_id
                and request.args.get("preview") != "1"):
            return redirect(url_for("edit_lesson" if _is_lesson(item)
                                    else "teacher_assignment" if _is_lab(item)
                                    else "edit_assignment", slug=item.slug))

        # A lesson has no code to copy, so no draft: the page is the lesson.
        if _is_lesson(item):
            return _lesson_page(db, item, user)
        # Nor a lab: the page is the lab, and the machine is saved apart.
        if _is_lab(item):
            return _lab_page(db, item, user)

        if user is None:
            ctx = user_context(db)
            ctx.update(
                ide=_ide_of(item),
                code=item.code,
                files=quiz.redact_files(item.file_map()),
                title=item.title,
                author="",
                readonly=False,
                authoring=False,
                slug=None,
                shared_at=None,
                draft_slug=None,
                assignment_title=item.title,
                assignment_slug=item.slug,
                submitted_at="",
                sign_in_hint=True,
            )
            return render_template("index.html", **ctx)

        draft = db.query(accounts.Draft).filter_by(
            owner_id=user.id, assignment_id=item.id).first()
        if draft is None:
            draft = accounts.Draft(
                slug=accounts.new_id(db, accounts.Draft),
                owner_id=user.id,
                assignment_id=item.id,
                app=_ide_of(item),       # the assignment's IDE is its draft's
                title=item.title,
                code=item.code,
                files=json.dumps(quiz.redact_files(item.file_map())),
            )
            db.add(draft)
            db.commit()
        return redirect(url_for("open_draft", slug=draft.slug))
    finally:
        db.close()


# --------------------------------------------------------------------------
# Turning it in
# --------------------------------------------------------------------------

@app.get("/teacher/<slug>/preview")
def student_preview(slug):
    """Student preview (Nov 2026, the teacher's request: "see a lesson from
    the start ... behaves exactly like a student ... no edit privileges").

    The page a student gets, from the very start, every time: the starter
    and the notes as students have them (keys and hints out), the lock, the
    editor's pop-ups and the hint panel on, the teacher's controls off. It
    saves nothing: there's no draft (so no save and no Turn in), the server
    records nothing a teacher does here (answers, checks, hints, XP), and
    the page keeps its browser storage in memory (index.html), so the
    slides, predictions and typing start fresh and the teacher's own
    storage isn't touched. `?level=` previews a v11 level's boxes; a
    student's comes from the gradebook. Exit goes back to the assignment."""
    db = SessionLocal()
    try:
        user, bounce = _require_teacher(db)
        if bounce:
            return bounce
        item = db.query(accounts.Assignment).filter(
            accounts.Assignment.slug == slug, accounts.Assignment.app.in_(EDITOR_IDES)).first()
        if item is None or item.teacher_id != user.id:
            abort(404)
        if _is_lesson(item) or _own_page(item):
            # No editor: their own pages already have a student's view.
            return redirect(url_for("open_assignment", slug=item.slug, preview=1))
        level = request.args.get("level", "easy")
        level = level if level in LEVELS else "easy"
        ctx = user_context(db)
        ctx.update(
            ide=_ide_of(item), code=item.code, files=quiz.redact_files(item.file_map()),
            title=item.title, author="", readonly=False, authoring=False, slug=None,
            shared_at=None, draft_slug=None, assignment_title=item.title,
            assignment_slug=item.slug, submitted_at="", sign_in_hint=False,
            is_teacher=False,
            student_preview={"exit": url_for("teacher_assignment", slug=item.slug), "level": level,
                             "levels": bool(_level_keys(item)), "url": url_for("student_preview", slug=item.slug)})
        return render_template("index.html", **ctx)
    finally:
        db.close()


@app.post("/api/submit")
def turn_in():
    """Freeze the student's work and record it against the assignment.

    The frozen copy is an ordinary share snapshot, so what was handed in
    cannot change afterwards however much the student keeps tinkering.
    Turning in again replaces the row and points it at a newer snapshot.
    """
    db = SessionLocal()
    try:
        user = current_user(db)
        if user is None:
            return jsonify(error="Sign in first, then you can turn work in."), 401

        data = request.get_json(silent=True) or {}
        draft = db.query(accounts.Draft).filter_by(
            slug=str(data.get("draft", ""))).first()
        if (draft is None or draft.owner_id != user.id
                or _ide_of(draft) not in EDITOR_IDES):
            return jsonify(error="no such project"), 404
        if not draft.assignment_id:
            return jsonify(error="This project isn't part of an assignment."), 400

        item = db.query(accounts.Assignment).filter_by(id=draft.assignment_id).first()
        if item is None:
            return jsonify(error="That assignment is gone."), 404
        if item.closed:
            return jsonify(error="That assignment is closed."), 403

        code, files, refused = read_project(
            data, _ide_of(draft), code=data.get("code", draft.code),
            empty="There's nothing to turn in yet.",
            too_big="That program is too large to turn in.")
        if refused:
            return refused

        # A tab that has fallen behind must not hand in its stale copy — nor
        # write it over the newer one, which is what the line after this did.
        stale = _stale(draft, data)
        if stale:
            return stale

        # keep the draft in step, so the saved copy matches what was submitted
        files = _keep_notes(draft, files)
        draft.code = code
        draft.files = json.dumps(files)
        draft.updated_at = accounts.now()
        _written(draft, data)

        snap = Snippet(
            slug=new_slug(db),
            title=draft.title or item.title,
            author=user.display_name(),
            code=code,
            files=json.dumps(files),
            ide=_ide_of(draft),
        )
        db.add(snap)
        db.flush()

        row = db.query(accounts.Submission).filter_by(
            assignment_id=item.id, student_id=user.id).first()
        if row is None:
            row = accounts.Submission(assignment_id=item.id, student_id=user.id,
                                      snippet_slug=snap.slug)
            db.add(row)
        else:
            row.snippet_slug = snap.slug
            row.submitted_at = accounts.now()
            row.times_submitted = (row.times_submitted or 0) + 1
        # Pressed, so this copy is theirs: the automatic turn-in will make a
        # new one beside it rather than rewrite it (Submission.auto_snap).
        row.auto_snap = 0
        db.commit()
        return jsonify(ok=True,
                       submitted_at=_local(row.submitted_at, "%b %d at %I:%M %p"),
                       again=row.times_submitted > 1, version=draft.version)
    finally:
        db.close()


# --------------------------------------------------------------------------
# Questions in the notes
#
# A ```quiz block in an assignment's notes is a question the student answers
# on the page, once, and is told straight away whether they were right. The
# points go on top of the teacher's score for the work, and Sync sends the
# two together. quiz.py has the format and why the key never reaches a
# student's browser; this is where it is kept and where answers are marked.
# --------------------------------------------------------------------------

def _store_quiz_keys(db, assignment_id, texts):
    """Keep the answer key of every question in these notes.

    Called with every save of the assignment and every live push, so it
    writes only what is new or changed. Two workers saving the same new
    question at once collide on the unique constraint; the loser's rollback
    leaves the winner's row, which is the same key.
    """
    found = {}
    for text in texts:
        if isinstance(text, str):
            for q in quiz.keys(text):
                found[q["qid"]] = q
    if not found:
        return
    have = {row.qid: row for row in db.query(accounts.QuizQuestion).filter(
        accounts.QuizQuestion.assignment_id == assignment_id,
        accounts.QuizQuestion.qid.in_(list(found))).all()}
    for qid, q in found.items():
        fields = {"kind": q["kind"], "prompt": q["prompt"],
                  "choices": json.dumps(q["choices"]),
                  "correct": json.dumps(q["correct"]),
                  "answers": json.dumps(q["answers"]),
                  "points": q["points"]}
        row = have.get(qid)
        if row is None:
            db.add(accounts.QuizQuestion(assignment_id=assignment_id, qid=qid,
                                         **fields))
        elif any(getattr(row, k) != v for k, v in fields.items()):
            for k, v in fields.items():
                setattr(row, k, v)
            row.updated_at = accounts.now()
    try:
        db.commit()
    except Exception:
        db.rollback()


def _quiz_possible(item):
    """The questions in the assignment's notes as saved, for the dashboard's
    "N questions worth P points". Only an aid to choosing Out of: a question
    added in a live lesson and never saved is answerable but not counted
    here."""
    seen = {}
    for q in quiz.file_keys(item.file_map()):
        seen.setdefault(q["qid"], q)
    return list(seen.values())


def _mark(key, response):
    """How much of the answer is right, 0 to 1 (quiz.fraction): whole or
    nothing for most kinds, per blank or per pair for blank and match."""
    return quiz.fraction(key.kind, json.loads(key.correct or "[]"),
                         json.loads(key.answers or "[]"), response)


def _quiz_earned(db, assignment_id):
    """{student id: points from questions} for everyone who answered any.

    Marked here, every time, against the key as it is now — never stored —
    so a teacher who fixes a wrong `[x]` fixes everyone's marks with it. A
    student who answered and got all of them wrong is 0, not missing: they
    have a grade."""
    keys = {k.qid: k for k in db.query(accounts.QuizQuestion)
            .filter_by(assignment_id=assignment_id).all()}
    earned = {}
    for a in db.query(accounts.QuizAnswer).filter_by(
            assignment_id=assignment_id).all():
        earned[a.student_id] = round(earned.get(a.student_id, 0.0)
                                     + _earned_one(keys.get(a.qid), a), 2)
    return earned


def _earned_one(key, answer):
    """One answer's points. A long response's are what the teacher gave it —
    0 until they have, and not capped at the question's points, the same as
    a score (extra credit is a thing)."""
    if key is None:
        return 0.0
    if key.kind == "long":
        return answer.score or 0.0
    return round(key.points * _mark(key, answer.response), 2)


def _is_quiz(item):
    """The assignment's notes say `quiz: yes` (quiz.is_quiz): its students
    are never told how an answer or a check went, only that it was kept."""
    return quiz.is_quiz(item.file_map().get(_notes_name(item), ""))


def _answer_reply(key, answer, hidden=False, **more):
    """What the student's page is told about one of their answers. In a
    quiz (`hidden`), that it was kept and nothing more: no right or wrong,
    no points earned, no mark on a long response — the reply is all the
    page knows, so leaving it out here is what keeps it from the student."""
    if hidden:
        out = {"response": (quiz.clean_html(answer.response)
                            if key is not None and key.kind == "long" else answer.response),
               "hidden": True, "points": key.points if key is not None else 0}
        if key is not None and key.kind == "long":
            out["kind"] = "long"
        out.update(more)
        return out
    if key is not None and key.kind == "long":
        out = {"kind": "long", "response": quiz.clean_html(answer.response),
               "graded": answer.score is not None, "correct": None,
               "points": key.points, "earned": answer.score or 0}
    else:
        part = _mark(key, answer.response) if key is not None else 0.0
        points = key.points if key is not None else 0
        out = {"response": answer.response, "correct": part == 1.0,
               "points": points, "earned": round(points * part, 2)}
    out.update(more)
    return out


#: A long response is a few paragraphs of HTML; a short answer is a word.
LONG_RESPONSE_MAX = 20000


def _ungraded(db, assignment_ids):
    """{assignment id: long responses waiting to be marked}, for the class
    page's "needs grading". Only from students who have turned the work in:
    a half-done lesson is not yet the teacher's to mark, and the page where
    answers are marked lists turned-in work only — counting the others
    would show a tag the teacher could never clear.

    Nor from a turn-in the teacher has scored by hand (a grade typed into
    the gradebook): they marked it walking round the room, and the 12 "to
    grade" left on the Quarter 2 Question (Nov 2026) could never be cleared
    short of marking each answer again. Emptying that score brings it back."""
    if not assignment_ids:
        return {}
    Q, A, S = accounts.QuizQuestion, accounts.QuizAnswer, accounts.Submission
    rows = (db.query(A.assignment_id, func.count(A.id))
              .join(Q, (Q.assignment_id == A.assignment_id) & (Q.qid == A.qid))
              .join(S, (S.assignment_id == A.assignment_id)
                    & (S.student_id == A.student_id))
              .filter(A.assignment_id.in_(list(assignment_ids)),
                      Q.kind == "long", A.score.is_(None), S.score.is_(None))
              .group_by(A.assignment_id))
    return dict(rows)


def _total(score, earned):
    """The grade: the teacher's score plus the questions' points. None only
    when there is neither — "not graded", which Sync skips."""
    if score is None and earned is None:
        return None
    return round((score or 0) + (earned or 0), 2)


def _quiz_assignment(db, slug):
    """The assignment a student's answer, check or prediction is for: one of
    any IDE this editor opens. Python's alone, a web assignment's Check my
    work was refused here without a word — the card showed its ticks and
    the teacher never saw the result."""
    return db.query(accounts.Assignment).filter(
        accounts.Assignment.slug == clean(slug, 16),
        accounts.Assignment.app.in_(EDITOR_IDES)).first()


@app.post("/api/quiz/answer")
def quiz_answer():
    """A student's answer to one question. One try, and they are told at once.

    The reply says right or wrong and never what the right answer was: the
    student beside them has not answered yet.

    The teacher who set it is marked but not recorded, so they can try their
    own questions from the student's view (?preview=1) without appearing on
    their own dashboard.
    """
    db = SessionLocal()
    try:
        user = current_user(db)
        if user is None:
            return jsonify(error="Sign in to answer questions."), 401
        data = request.get_json(silent=True) or {}
        item = _quiz_assignment(db, data.get("assignment"))
        if item is None:
            return jsonify(error="No such assignment."), 404
        qid = str(data.get("question", ""))[:16]
        response = data.get("response")
        if not isinstance(response, str) or not response.strip():
            return jsonify(error="Answer the question first."), 400

        def find():
            return db.query(accounts.QuizQuestion).filter_by(
                assignment_id=item.id, qid=qid).first()
        key = find()
        if key is None:
            # Saved before this existed, or a race with the save that keeps
            # it: the assignment's own notes are the key's last word.
            _store_quiz_keys(db, item.id, item.file_map().values())
            key = find()
        if key is None:
            return jsonify(error="This question has changed since the page "
                                 "loaded. Reload to get the new one."), 404

        if key.kind in ("blank", "match"):
            # One string per blank, or per left: anything else is a page
            # that doesn't match the question, and is refused rather than
            # marked as a row of wrong answers.
            got = quiz.items(response)
            want = len(json.loads((key.answers if key.kind == "blank" else key.correct) or "[]"))
            if (not response.lstrip().startswith("[") or len(got) != want
                    or any(len(g) > 300 for g in got)):
                return jsonify(error="This question has changed since the page "
                                     "loaded. Reload to get the new one."), 400
            got = [g.strip() for g in got]
            if not any(got):
                return jsonify(error="Answer the question first."), 400
            response = json.dumps(got)
        elif key.kind in ("order", "sort"):
            # The lines in the student's order, or each item's group, one
            # per line or item as the question showed them (quiz.py). An
            # order that isn't those same lines is a page out of step with
            # the question, refused like a wrong number of blanks.
            got = quiz.items(response)
            shown = json.loads(key.choices or "[]")
            if (not response.lstrip().startswith("[") or len(got) != len(shown)
                    or any(len(g) > 300 for g in got)
                    or (key.kind == "order" and sorted(got) != sorted(shown))):
                return jsonify(error="This question has changed since the page "
                                     "loaded. Reload to get the new one."), 400
            if key.kind == "sort" and not all(g in json.loads(key.answers or "[]") for g in got):
                return jsonify(error="Put every item in a group first."), 400
            response = json.dumps(got)
        elif key.kind == "bug":
            response = response.strip()
            if not response.isdigit() or len(response) > 4:
                return jsonify(error="Click the line with the bug first."), 400
        elif key.kind == "long":
            # Cleaned here whatever the page did: it is drawn as markup on
            # the teacher's screen (quiz.clean_html says why).
            if len(response) > LONG_RESPONSE_MAX * 2:
                return jsonify(error="That answer is too long to turn in."), 413
            response = quiz.clean_html(response)
            if not quiz.plain_text(response):
                return jsonify(error="Answer the question first."), 400
            if len(response) > LONG_RESPONSE_MAX:
                return jsonify(error="That answer is too long to turn in."), 413
        else:
            response = response.strip()[:2000]

        if user.id == item.teacher_id:
            return jsonify(_answer_reply(
                key, accounts.QuizAnswer(response=response), practice=True))
        hidden = _is_quiz(item)

        had = db.query(accounts.QuizAnswer).filter_by(
            assignment_id=item.id, student_id=user.id, qid=qid).first()
        if had is None:
            if item.closed:
                return jsonify(error="That assignment is closed."), 403
            had = accounts.QuizAnswer(assignment_id=item.id, student_id=user.id,
                                      qid=qid, response=response)
            db.add(had)
            try:
                db.commit()
            except Exception:
                # Their other tab, or a double click on the other worker,
                # got there first. That answer is the one that counts.
                db.rollback()
                had = db.query(accounts.QuizAnswer).filter_by(
                    assignment_id=item.id, student_id=user.id, qid=qid).first()
                if had is None:
                    return jsonify(error="That answer wasn't saved. Try again."), 500
            # Answering is turning in: the work as it stands goes to the
            # teacher with the answer (_auto_turn_in says why).
            draft = db.query(accounts.Draft).filter_by(
                owner_id=user.id, assignment_id=item.id).first()
            turned = _auto_turn_in(db, item, user, draft)
            # Only for an answer this request recorded: a second click that
            # found the first one's answer is not a second chance at XP.
            gained = (_quiz_xp(db, item, user, key, had, quiet=hidden)
                      if had.response == response else 0)
            return jsonify(_answer_reply(key, had, hidden, already=had.response != response,
                                         turned_in_at=_when(turned), xp=gained))
        return jsonify(_answer_reply(key, had, hidden, already=had.response != response))
    finally:
        db.close()


@app.get("/api/quiz/<slug>/mine")
def quiz_mine(slug):
    """What this student has already answered, so the page shows those
    questions locked with their result rather than open for a second try."""
    db = SessionLocal()
    try:
        user = current_user(db)
        if user is None:
            return jsonify(error="not signed in"), 401
        item = _quiz_assignment(db, slug)
        if item is None:
            return jsonify(error="No such assignment."), 404
        keys = {k.qid: k for k in db.query(accounts.QuizQuestion)
                .filter_by(assignment_id=item.id).all()}
        hidden = _is_quiz(item) and user.id != item.teacher_id
        out = {a.qid: _answer_reply(keys.get(a.qid), a, hidden)
               for a in db.query(accounts.QuizAnswer).filter_by(
                   assignment_id=item.id, student_id=user.id).all()}
        return jsonify(answers=out, closed=bool(item.closed))
    finally:
        db.close()


@app.post("/api/quiz/grade")
def quiz_grade():
    """The teacher's points for one student's long response. Empty takes the
    mark back to "not marked yet". Answers the student's new total, which is
    what the assignment's page shows and Sync sends."""
    db = SessionLocal()
    try:
        data = request.get_json(silent=True) or {}
        user, item, bounce = _own_assignment(db, clean(data.get("assignment"), 16))
        if bounce:
            return bounce
        try:
            student_id = int(data.get("student"))
        except (TypeError, ValueError):
            return jsonify(error="No such answer."), 404
        qid = str(data.get("question", ""))[:16]
        key = db.query(accounts.QuizQuestion).filter_by(
            assignment_id=item.id, qid=qid).first()
        row = db.query(accounts.QuizAnswer).filter_by(
            assignment_id=item.id, student_id=student_id, qid=qid).first()
        if key is None or row is None or key.kind != "long":
            return jsonify(error="No such answer."), 404
        score, why = _parse_score(data.get("score"))
        if why:
            return jsonify(error=why), 400
        row.score = score
        db.commit()
        _full_marks_xp(db, item, student_id)
        earned = _quiz_earned(db, item.id).get(student_id)
        sub = db.query(accounts.Submission).filter_by(
            assignment_id=item.id, student_id=student_id).first()
        total = _total(sub.score if sub else None, _earned(db, item.id).get(student_id))
        return jsonify(ok=True, score=_score_text(score), quiz=_score_text(earned),
                       total=_score_text(total),
                       synced=bool(sub and _is_synced(sub, total)),
                       waiting=_ungraded(db, [item.id]).get(item.id, 0))
    finally:
        db.close()


# --------------------------------------------------------------------------
# Tests: Check my work, and the teacher's Check all
# --------------------------------------------------------------------------
# An assignment's notes can carry a ```tests block (autograde.py has the
# format). The tests run in a browser, never here. A student's Check my work
# runs them in theirs — feedback, which a determined student could fake, so
# it is only kept for the teacher to see. The teacher's Check all runs them
# in the teacher's browser on what each student turned in, and THAT result
# is the one that counts toward the grade: added to the questions' points in
# _earned, which every total goes through (results, My work, Sync, Skyward,
# the class page, quests).

def _result_text(row):
    """"7 / 10" for a result row, "" for none."""
    if row is None:
        return ""
    return "%s / %s" % (_score_text(row.earned), _score_text(row.possible))


def _when_naive(t):
    """A stored time comparable with another: SQLite hands back naive ones,
    Postgres aware ones, and the two can't be compared."""
    return t.replace(tzinfo=None) if t is not None and t.tzinfo is not None else t


def _tests_earned(db, assignment_id):
    """{student id: points from the teacher's checked tests}."""
    return {r.student_id: r.earned for r in db.query(accounts.TestResult).filter_by(
        assignment_id=assignment_id, kind="verified")}


def _earned(db, assignment_id):
    """{student id: the points the notes give} — questions answered plus
    tests the teacher checked. What a grade adds to the teacher's score."""
    out = dict(_quiz_earned(db, assignment_id))
    for sid, pts in _tests_earned(db, assignment_id).items():
        out[sid] = round(out.get(sid, 0.0) + pts, 2)
    return out


def _clean_results(raw):
    """A results list from a page, cut down to what it should be: a few
    hundred short labelled lines at most."""
    out = []
    for r in (raw if isinstance(raw, list) else [])[:200]:
        if not isinstance(r, dict):
            continue
        try:
            points = float(r.get("points") or 0)
        except (TypeError, ValueError):
            points = 0.0
        out.append({"label": str(r.get("label", ""))[:200], "ok": bool(r.get("ok")),
                    "detail": str(r.get("detail", ""))[:400],
                    "points": max(0.0, min(points, 1000.0))})
    return out


def _keep_result(db, item, student_id, kind, data):
    results = _clean_results(data.get("results"))
    earned, possible = _scored(db, item, student_id, results)
    row = db.query(accounts.TestResult).filter_by(
        assignment_id=item.id, student_id=student_id, kind=kind).first()
    if row is None:
        row = accounts.TestResult(assignment_id=item.id, student_id=student_id, kind=kind)
        db.add(row)
    # Worked out from the lines, not taken from the page's own sum, so a
    # page can't claim more points than the lines it sent.
    row.earned, row.possible = earned, possible
    row.details = json.dumps(results)
    row.checked_at = accounts.now()
    try:
        db.commit()
    except Exception:
        # The same student checked from two tabs at once: the other's row
        # is the result, which is the same tests on the same work.
        db.rollback()
    return row


def _tests_xp(db, item, student_id, row):
    """XP for every test the TEACHER's check found passing: XP_PER_POINT for
    each of its points, the same as a question. Once per test — its source
    is the test's label — so checking again pays nothing twice, and a
    student who fixes their code is paid for the tests that now pass, and
    only those. Never from a student's own check, which could be faked."""
    student = db.query(accounts.User).filter_by(id=student_id).first()
    if not _earns_xp(student):
        return 0
    got = 0
    for r in json.loads(row.details or "[]"):
        if r.get("ok") and r.get("points"):
            key = hashlib.sha1(r["label"].encode("utf-8")).hexdigest()[:12]
            got += xp.award(db, student_id, "test:%d:%s" % (item.id, key),
                            r["points"] * xp.XP_PER_POINT,
                            ("Test passed in %s: %s" % (item.title, r["label"]))[:200], APP_NAME)
    return got


def _self_tests_xp(db, item, student_id, row):
    """XP for each test the student's OWN Check my work found passing:
    xp.SELF_TEST_XP, once per test ever (its source is the label), and only
    for a test that is really in the assignment's notes now. A page can say
    anything, so a label the notes don't have pays nothing, and the most a
    faked check can take is the small amount times the tests there are.
    Separate from _tests_xp: the teacher's check pays a test's points on
    top of this, from its own source."""
    student = db.query(accounts.User).filter_by(id=student_id).first()
    if not _earns_xp(student):
        return 0
    real = {t["label"] for t in _grader(item).file_tests(item.file_map())[0]}
    got = 0
    for r in json.loads(row.details or "[]"):
        if r.get("ok") and r.get("label") in real:
            key = hashlib.sha1(r["label"].encode("utf-8")).hexdigest()[:12]
            got += xp.award(db, student_id, "selftest:%d:%s" % (item.id, key),
                            xp.SELF_TEST_XP,
                            ("Passed a test in %s: %s" % (item.title, r["label"]))[:200], APP_NAME)
    return got + _challenge_xp(db, item, student_id, row)


@app.post("/api/predict/xp")
def predict_xp():
    """A ```python predict block in the notes, predicted right on the first
    try (snippets.js): xp.PREDICT_XP, once per block per student, ever, and
    only for a block that is really in this assignment's notes. The server
    never sees the guess, so this is believed like Check my work's own XP:
    a faked claim takes the small amount once per block there is."""
    db = SessionLocal()
    try:
        user = current_user(db)
        if user is None:
            return jsonify(error="Sign in to earn XP."), 401
        data = request.get_json(silent=True) or {}
        item = _quiz_assignment(db, data.get("assignment"))
        if item is None:
            return jsonify(error="No such assignment."), 404
        if user.id == item.teacher_id or accounts.is_teacher(user.email) or not _earns_xp(user):
            return jsonify(ok=True, xp=0)
        code = str(data.get("code") or "")[:20000]
        key = xp.predict_key(code)
        if key not in xp.predict_keys(item.file_map()):
            return jsonify(ok=True, xp=0)
        gained = xp.award(db, user.id, "predict:%d:%s" % (item.id, key), xp.PREDICT_XP,
                          ("Predicted the output first try in %s" % item.title)[:200], APP_NAME)
        return jsonify(ok=True, xp=gained)
    finally:
        db.close()


# --------------------------------------------------------------------------
# Puzzle progress (Dec 2026, the teacher picked it from a list: puzzles kept
# their state in each student's browser only, so the teacher walking the
# room couldn't tell who was stuck on which). puzzle.js posts each Run and
# each solve (through snippets.js, which knows the assignment); the
# teacher's page reads it every few seconds. Practice only: no grade, no XP,
# and a claim can only be about a puzzle really in the notes.
# --------------------------------------------------------------------------

_PUZZLE_FENCE = re.compile(r"^([ \t]*)```puzzle[ \t]*\n(.*?)^[ \t]*```[ \t]*$", re.M | re.S)
_HEADING = re.compile(r"^#{1,6}[ \t]+(.+?)[ \t#]*$", re.M)


def puzzle_key(text):
    """puzzle.js's hash() of the block's text: h * 31 + each UTF-16 unit,
    kept to 32 bits, in base 36. Both sides must agree to the character, or
    every post is refused as a puzzle that isn't there."""
    h = 0
    data = text.encode("utf-16-le")
    for i in range(0, len(data), 2):
        h = (h * 31 + (data[i] | data[i + 1] << 8)) & 0xFFFFFFFF
    digits, out = "0123456789abcdefghijklmnopqrstuvwxyz", ""
    while True:
        h, r = divmod(h, 36)
        out = digits[r] + out
        if not h:
            return out


def _puzzles_in(item):
    """[{key, label}] for every ```puzzle in an assignment's notes, in order.
    The text is what the page hashes: the block's lines, each with the
    fence's own indent taken off (as marked does), then trimmed. The label
    is the heading the puzzle sits under, so the teacher's columns read as
    the lesson does ("🧩 Puzzle 2 — …")."""
    out, seen = [], set()
    files = item.file_map()
    for name in sorted(n for n in files if n.lower().endswith(".md")):
        text = (files[name] or "").replace("\r\n", "\n")
        for m in _PUZZLE_FENCE.finditer(text):
            indent = len(m.group(1))
            body = "\n".join(ln[indent:] if ln[:indent].strip() == "" else ln.lstrip()
                             for ln in m.group(2).split("\n"))
            key = puzzle_key(body.strip())
            if key in seen:
                continue
            seen.add(key)
            heads = _HEADING.findall(text[:m.start()])
            out.append({"key": key, "label": heads[-1].strip() if heads else ""})
    for i, p in enumerate(out):
        if "puzzle" not in p["label"].lower():
            p["label"] = ("Puzzle %d" % (i + 1)) + (" · " + p["label"] if p["label"] else "")
    return out


@app.post("/api/puzzle/progress")
def puzzle_progress_post():
    """{assignment, key, event: "run" | "solved" | "hint"} from a signed-in
    student's page. A run counts one more; a solve is kept the first time,
    with how many runs it took; a hint opened counts one more. The teacher who set it, and other teachers, are
    recorded nowhere (as for answers and hints)."""
    db = SessionLocal()
    try:
        user = current_user(db)
        if user is None:
            return jsonify(error="Sign in to keep your progress."), 401
        data = request.get_json(silent=True) or {}
        item = _quiz_assignment(db, data.get("assignment"))
        if item is None:
            return jsonify(error="No such assignment."), 404
        if user.id == item.teacher_id or accounts.is_teacher(user.email):
            return jsonify(ok=True, kept=False)
        key, event = str(data.get("key") or "")[:12], data.get("event")
        if event not in ("run", "solved", "hint") or key not in {p["key"] for p in _puzzles_in(item)}:
            return jsonify(error="No such puzzle."), 400
        when = datetime.now(timezone.utc)
        find = lambda: db.query(PuzzleProgress).filter_by(  # noqa: E731
            assignment_id=item.id, student_id=user.id, puzzle_key=key)
        if find().first() is None:
            try:
                db.add(PuzzleProgress(assignment_id=item.id, student_id=user.id, puzzle_key=key,
                                      runs=0, hints=0, last_at=when))
                db.commit()
            except IntegrityError:      # the other worker made it just now
                db.rollback()
        # One UPDATE each, so two posts at once both count (a read-then-write would lose one).
        if event == "run":
            find().update({PuzzleProgress.runs: PuzzleProgress.runs + 1, PuzzleProgress.last_at: when},
                          synchronize_session=False)
        elif event == "hint":
            find().update({PuzzleProgress.hints: PuzzleProgress.hints + 1}, synchronize_session=False)
        else:
            find().filter(PuzzleProgress.solved_at.is_(None)).update(
                {PuzzleProgress.solved_at: when, PuzzleProgress.runs_to_solve: PuzzleProgress.runs,
                 PuzzleProgress.last_at: when}, synchronize_session=False)
        db.commit()
        return jsonify(ok=True, kept=True)
    finally:
        db.close()


def _puzzle_table(db, item):
    """What the teacher's page shows: the puzzles, and a row per student —
    the class's roster (those never signed in too, so an empty row stands
    out) and anyone else with progress — each puzzle's runs and solve."""
    puzzles = _puzzles_in(item)
    keys = {p["key"] for p in puzzles}
    rows = db.query(PuzzleProgress).filter_by(assignment_id=item.id).all()
    by_student = {}
    for r in rows:
        if r.puzzle_key in keys:
            by_student.setdefault(r.student_id, {})[r.puzzle_key] = {
                "runs": r.runs, "hints": r.hints or 0, "solved": r.solved_at is not None, "took": r.runs_to_solve,
                "last": _utc_iso(r.last_at)}
    people, listed = [], set()
    _, course = _class_of(db, item)
    if course is not None:
        for e, u in _class_students(db, course):
            name = e.name or (u.name if u is not None else "") or e.email
            cells = by_student.get(u.id, {}) if u is not None else {}
            people.append({"name": name, "signedIn": u is not None, "cells": cells})
            if u is not None:
                listed.add(u.id)
    others = [sid for sid in by_student if sid not in listed]
    if others:
        for u in db.query(accounts.User).filter(accounts.User.id.in_(others)):
            people.append({"name": u.name or u.email, "signedIn": True, "cells": by_student[u.id]})
    for p in people:
        lasts = [c["last"] for c in p["cells"].values() if c.get("last")]
        p["last"] = max(lasts) if lasts else None
    people.sort(key=lambda p: p["name"].lower())
    return {"puzzles": puzzles, "students": people}


@app.get("/teacher/<slug>/puzzles")
def puzzle_progress_page(slug):
    db = SessionLocal()
    try:
        user, bounce = _require_teacher(db)
        if bounce:
            return bounce
        item = db.query(accounts.Assignment).filter(
            accounts.Assignment.slug == slug, accounts.Assignment.app.in_(EDITOR_IDES)).first()
        if item is None or item.teacher_id != user.id:
            abort(404)
        _, course = _class_of(db, item)
        ctx = user_context(db)
        ctx.update(assignment=item, in_class=course, table=_puzzle_table(db, item))
        return render_template("puzzle_progress.html", **ctx)
    finally:
        db.close()


@app.get("/api/teacher/<slug>/puzzles")
def puzzle_progress_json(slug):
    db = SessionLocal()
    try:
        user, item, bad = _own_assignment(db, slug)
        if bad:
            return bad
        return jsonify(_puzzle_table(db, item))
    finally:
        db.close()


# ---------------------------------------------------------------------------
# The exit ticket (Dec 2026, the teacher picked it from a list: "who got the
# day's main idea", not only who finished). It is ordinary ```quiz questions
# on a slide headed "Exit ticket" (quiz.exit_ticket), after the exercise and
# before the challenge, so a student who never tries the challenge still
# meets it. They are marked and counted as any question is; this page only
# picks them out, a row per student and the class's wrong answers per
# question, so the teacher can see what to go over again.
# ---------------------------------------------------------------------------

def _exit_questions(item):
    seen, out = set(), []
    files = item.file_map()
    for name in sorted(n for n in files if quiz.is_notes(n)):
        for q in quiz.exit_ticket(files[name] or ""):
            if q["qid"] not in seen:
                seen.add(q["qid"])
                out.append(q)
    return out


def _said(kind, response):
    """A response as the teacher reads it: a list's parts joined, long text cut."""
    if kind in ("blank", "match", "order", "sort"):
        return " · ".join(quiz.items(response))
    text = " ".join(str(response or "").split())
    return text if len(text) <= 80 else text[:77] + "…"


def _exit_table(db, item):
    """The exit ticket's questions — each with how many got it right and the
    wrong answers given most — and a row per student (the roster, never
    signed in too, then anyone else who answered): ✓, ✗ with what they
    said, part right, or not answered."""
    questions = _exit_questions(item)
    qids = [q["qid"] for q in questions]
    keys = {k.qid: k for k in db.query(accounts.QuizQuestion).filter(
        accounts.QuizQuestion.assignment_id == item.id, accounts.QuizQuestion.qid.in_(qids or [""]))}
    by_student, tally = {}, {qid: {"right": 0, "answered": 0, "wrong": {}} for qid in qids}
    for a in db.query(accounts.QuizAnswer).filter(
            accounts.QuizAnswer.assignment_id == item.id, accounts.QuizAnswer.qid.in_(qids or [""])):
        key = keys.get(a.qid)
        if key is None:
            continue
        said = _said(key.kind, a.response)
        if key.kind == "long":
            cell = {"mark": "long", "said": said}
        else:
            got = _mark(key, a.response)
            cell = {"mark": "right" if got >= 1 else "part" if got > 0 else "wrong", "said": said,
                    "part": round(got, 2)}
        by_student.setdefault(a.student_id, {})[a.qid] = cell
        t = tally[a.qid]
        t["answered"] += 1
        if cell["mark"] == "right":
            t["right"] += 1
        elif cell["mark"] in ("wrong", "part"):
            t["wrong"][said] = t["wrong"].get(said, 0) + 1
    out_q = []
    for i, q in enumerate(questions):
        t = tally[q["qid"]]
        wrong = sorted(t["wrong"].items(), key=lambda kv: (-kv[1], kv[0]))[:3]
        # Fences' marks out and a blank's key shown as a blank, as the student read it.
        prompt = re.sub(r"\[\[.*?\]\]", "___", re.sub(r"(?m)^[ \t]*(`{3,}|~{3,})\w*[ \t]*$", "", q["prompt"]))
        prompt = " ".join(prompt.split())
        out_q.append({"qid": q["qid"], "label": "Q%d" % (i + 1), "kind": q["kind"],
                      "prompt": prompt if len(prompt) <= 140 else prompt[:137] + "…",
                      "right": t["right"], "answered": t["answered"],
                      "wrong": [{"said": w, "n": n} for w, n in wrong]})
    people, listed = [], set()
    _, course = _class_of(db, item)
    if course is not None:
        for e, u in _class_students(db, course):
            name = e.name or (u.name if u is not None else "") or e.email
            people.append({"name": name, "signedIn": u is not None,
                           "cells": by_student.get(u.id, {}) if u is not None else {}})
            if u is not None:
                listed.add(u.id)
    others = [sid for sid in by_student if sid not in listed]
    if others:
        for u in db.query(accounts.User).filter(accounts.User.id.in_(others)):
            people.append({"name": u.name or u.email, "signedIn": True, "cells": by_student[u.id]})
    people.sort(key=lambda p: p["name"].lower())
    return {"questions": out_q, "students": people}


@app.get("/teacher/<slug>/exit")
def exit_ticket_page(slug):
    db = SessionLocal()
    try:
        user, bounce = _require_teacher(db)
        if bounce:
            return bounce
        item = db.query(accounts.Assignment).filter(
            accounts.Assignment.slug == slug, accounts.Assignment.app.in_(EDITOR_IDES)).first()
        if item is None or item.teacher_id != user.id:
            abort(404)
        _, course = _class_of(db, item)
        ctx = user_context(db)
        ctx.update(assignment=item, in_class=course, table=_exit_table(db, item))
        return render_template("exit_ticket.html", **ctx)
    finally:
        db.close()


# ---------------------------------------------------------------------------
# The answer key (answer_key.py; Dec 2026, the teacher: answers to the
# puzzles and exercises of the classes he knows least). Slide by slide, every
# question's key, prediction, Try It step, puzzle and level's solution, from
# the notes as the teacher has them. The assignment's own teacher only: it is
# every answer in the lesson.
# ---------------------------------------------------------------------------

@app.get("/teacher/<slug>/key")
def answer_key_page(slug):
    db = SessionLocal()
    try:
        user, bounce = _require_teacher(db)
        if bounce:
            return bounce
        item = db.query(accounts.Assignment).filter(
            accounts.Assignment.slug == slug, accounts.Assignment.app.in_(EDITOR_IDES)).first()
        if item is None or item.teacher_id != user.id:
            abort(404)
        _, course = _class_of(db, item)
        notes = item.file_map().get(_notes_name(item)) or ""
        ctx = user_context(db)
        ctx.update(assignment=item, in_class=course, key=answer_key.build(notes),
                   missing=answer_key.missing(notes), key_ide=_ide_of(item))
        return render_template("answer_key.html", **ctx)
    finally:
        db.close()


@app.get("/api/teacher/<slug>/exit")
def exit_ticket_json(slug):
    db = SessionLocal()
    try:
        user, item, bad = _own_assignment(db, slug)
        if bad:
            return bad
        return jsonify(_exit_table(db, item))
    finally:
        db.close()


@app.post("/api/tests/self")
def tests_self():
    """A student's own Check my work, kept for the teacher to see. It counts
    toward no grade; each test it finds passing pays a little XP, once
    (_self_tests_xp), which the page pops up."""
    db = SessionLocal()
    try:
        user = current_user(db)
        if user is None:
            return jsonify(error="Sign in to keep your result."), 401
        data = request.get_json(silent=True) or {}
        item = _quiz_assignment(db, data.get("assignment"))
        if item is None:
            return jsonify(error="No such assignment."), 404
        if user.id == item.teacher_id or accounts.is_teacher(user.email):
            return jsonify(ok=True, practice=True)
        row = _keep_result(db, item, user.id, "self", data)
        if _is_quiz(item):
            # Kept for the teacher as always; the XP for a passing test would
            # say it passed (`quiz: yes`), and so would the points.
            return jsonify(ok=True, xp=0, hidden=True)
        gained = _self_tests_xp(db, item, user.id, row)
        return jsonify(ok=True, earned=row.earned, possible=row.possible, xp=gained)
    finally:
        db.close()


@app.get("/api/assignment/<slug>/tests/work")
def tests_work(slug):
    """Every turned-in project's files, for the teacher's Check all — the
    snapshot each student turned in, notes left out (the tests come from
    the assignment's notes as they are now)."""
    db = SessionLocal()
    try:
        user, item, bounce = _own_assignment(db, slug)
        if bounce:
            return bounce
        rows = (db.query(accounts.Submission, accounts.User)
                  .join(accounts.User, accounts.Submission.student_id == accounts.User.id)
                  .filter(accounts.Submission.assignment_id == item.id,
                          accounts.Submission.snippet_slug != "")
                  .order_by(accounts.User.name).all())
        snaps = {sn.slug: sn for sn in db.query(Snippet).filter(
            Snippet.slug.in_([sub.snippet_slug for sub, _ in rows] or [""]))}
        work = []
        for sub, student in rows:
            snap = snaps.get(sub.snippet_slug)
            if snap is None:
                continue
            files = {n: t for n, t in _as_files(snap.files).items()
                     if not n.lower().endswith(".md")}
            # main.py is a Python project's `code`; a web or Flask project
            # is all files already, and an empty main.py among a web page's
            # files would be a file the student never made.
            if IDES[_ide_of(snap)]["entry_in_code"]:
                files["main.py"] = snap.code
            work.append({"student": student.id, "name": student.display_name(), "files": files})
        return jsonify(work=work)
    finally:
        db.close()


def _as_files(raw):
    try:
        data = json.loads(raw or "{}")
    except (TypeError, ValueError):
        return {}
    return {str(k): v for k, v in data.items() if isinstance(v, str)} if isinstance(data, dict) else {}


@app.post("/api/assignment/<slug>/tests/verify")
def tests_verify(slug):
    """One student's result from the teacher's Check all. Counts toward
    their grade, and can complete the assignment's quest."""
    db = SessionLocal()
    try:
        user, item, bounce = _own_assignment(db, slug)
        if bounce:
            return bounce
        data = request.get_json(silent=True) or {}
        try:
            student_id = int(data.get("student"))
        except (TypeError, ValueError):
            return jsonify(error="No such student."), 404
        sub = db.query(accounts.Submission).filter_by(
            assignment_id=item.id, student_id=student_id).first()
        if sub is None:
            return jsonify(error="They haven't turned anything in."), 404
        row = _keep_result(db, item, student_id, "verified", data)
        gained = _tests_xp(db, item, student_id, row)
        gained += _full_marks_xp(db, item, student_id)
        total = _total(sub.score, _earned(db, item.id).get(student_id))
        level = _student_level(db, item, student_id) if _level_keys(item) else ""
        return jsonify(ok=True, earned=row.earned, possible=row.possible, xp=gained,
                       total=_score_text(total), synced=_is_synced(sub, total), level=level,
                       others=sorted(_other_levels(item, level)))
    finally:
        db.close()


# --------------------------------------------------------------------------
# Levels (v11 lessons, Nov 2026, the teacher's request)
#
# An exercise and its ★ Challenge are written three times in the notes —
# Easy (the v10wb blanks), Medium (fewer hints), Master (write it yourself)
# — in `:::level` boxes, each with its own variables, values and tests
# (```tests exercise easy …, ```tests bonus master …: "or they will just copy
# from a neighbor"). notes.js shows each student only their level's boxes.
#
# THE TEACHER SETS EACH STUDENT'S LEVEL, behind the scenes, in the class's
# gradebook ("i shouldn't show or allow students to pick their level ... let
# me just do this behind the scenes and I'll judge based on their scores in
# the gradebook whether to increase their level"): one level for the
# exercise and the challenge, Easy until set (LevelSuggestion.level, by
# roster row; its old `locked` column and LevelPick are no longer used).
# Students are told nothing about levels. The exercise's tests count at
# their level, in FULL at every level (2026-11-20, the teacher: "all levels
# count as 100% ... I'm not penalizing any points based on levels, I'm just
# differentiating instruction" — Easy and Medium were scaled to 80% and 88%
# when students chose their own level; scores kept from then are worked
# out again once, RESCORE_LEVELS below); the challenge's are a bonus — points on top,
# never part of what the work is out of — and passing it pays CHALLENGE_XP
# once, more for a harder level. Kept results are scored again when the
# teacher changes a level. Which test is which part and level comes from the
# notes, never the page.
# --------------------------------------------------------------------------

LEVELS = ("easy", "medium", "master")
CHALLENGE_XP = {"easy": 25, "medium": 40, "master": 60}
LEVEL_BOX = re.compile(r"^ {0,3}:::\s*level(?:\s+(exercise|challenge))?\s+(easy|medium|master)\s*$", re.M | re.I)


def _notes_md(item):
    return "\n".join(t for n, t in sorted(item.file_map().items())
                     if n.lower().endswith(".md") and isinstance(t, str))


def _level_keys(item):
    """The parts of the notes written per level: "exercise", "challenge"."""
    keys = set()
    for m in LEVEL_BOX.finditer(_notes_md(item)):
        keys.add((m.group(1) or "exercise").lower())
    for t in _grader(item).file_tests(item.file_map())[0]:
        if t.get("level"):
            keys.add("challenge" if t.get("part") == "bonus" else "exercise")
    return keys


def _one_level(tests):
    """The tests one student is given: every test written once, and of those
    written per level, one level's (the most points, if they differ) — for
    the exercise and the bonus each. What an assignment is WORTH counts these:
    adding up all three levels' made an Easy/Medium/Master lesson worth three
    times what any student could earn (the teacher, Dec 2026: Out of 26 for a
    lesson worth 10, every student's total far too low)."""
    plain = [t for t in tests if not t.get("level")]
    for part in ("exercise", "bonus"):
        by = {}
        for t in tests:
            if t.get("level") and t.get("part") == part:
                by.setdefault(t["level"], []).append(t)
        if by:
            plain += max(by.values(), key=lambda ts: sum(t["points"] for t in ts))
    return plain


def _other_levels(item, level):
    """Labels of the notes' tests written for a level other than `level` —
    a student is never given them, so the teacher's page doesn't list them
    under that student. Check all runs every level's tests (the server keeps
    the right ones, _scored), and listing the rest showed a Master student's
    work failing every Easy and Medium line, as if it cost them."""
    if not level:
        return set()
    tests = _grader(item).file_tests(item.file_map())[0]
    mine = {t["label"] for t in tests if not t.get("level") or t.get("level") == level}
    return {t["label"] for t in tests if t.get("level") and t.get("level") != level} - mine


def _test_parts(item):
    """{label: part} for the notes' tests: "", "exercise" or "bonus"."""
    return {t["label"]: t.get("part", "") for t in _grader(item).file_tests(item.file_map())[0]}


def _enrollment_for(db, item, user):
    """(class id, the student's roster row) for the class the assignment is
    in, or (None, None)."""
    row = db.query(accounts.ClassItem).filter_by(assignment_id=item.id).first()
    if row is None or user is None or not user.email:
        return None, None
    enr = (db.query(accounts.Enrollment)
             .filter(accounts.Enrollment.class_id == row.class_id,
                     func.lower(accounts.Enrollment.email) == user.email.lower()).first())
    return row.class_id, enr


def _student_level(db, item, student_id, user=None):
    """The level the teacher set for this student in the assignment's class;
    Easy until they set one (or for a student on no roster)."""
    if user is None:
        user = db.query(accounts.User).filter_by(id=student_id).first()
    class_id, enr = _enrollment_for(db, item, user)
    if enr is None:
        return "easy"
    row = db.query(LevelSuggestion).filter_by(class_id=class_id, enrollment_id=enr.id).first()
    return row.level if row is not None and row.level in LEVELS else "easy"


def _split_tests(item):
    """The notes' tests sorted out: {label: points} for plain ones, and for
    each part ("exercise", "bonus") {level ("" for one written once): {label: points}}."""
    plain, parts = {}, {"exercise": {}, "bonus": {}}
    for t in _grader(item).file_tests(item.file_map())[0]:
        part, level = t.get("part", ""), t.get("level", "")
        if part in parts:
            parts[part].setdefault(level, {})[t["label"]] = t["points"]
        else:
            plain[t["label"]] = t["points"]
    return plain, parts


def _scored(db, item, student_id, results):
    """(earned, possible) for a check's lines. Plain tests as always. The
    exercise's: those of the student's level (written once: all of them),
    scaled by it, out of one level's worth. The bonus's: those of their
    level, added only when all pass, never part of what it's out of. Notes
    with nothing written per level count every line whole, as before."""
    keys = _level_keys(item)
    cost = _hint_costs(db, item, student_id)

    def kept(label, points):
        """A passing test's points, less what its hints cost (_hint_costs)."""
        return points * (1 - cost.get(_hint_key(label), 0.0))
    if not keys:
        parts = _test_parts(item)
        earned = possible = 0.0
        for r in results:
            if parts.get(r["label"], "") != "bonus":
                possible += r["points"]
            if r["ok"]:
                earned += kept(r["label"], r["points"])
        return round(earned, 2), round(possible, 2)
    level = _student_level(db, item, student_id)
    plain, parts = _split_tests(item)
    ok = {}
    for r in results:
        ok[r["label"]] = ok.get(r["label"], False) or bool(r["ok"])
    earned = sum(kept(lab, p) for lab, p in plain.items() if ok.get(lab))
    possible = sum(plain.values())
    ex = parts["exercise"]
    if ex:
        lines = dict(ex.get("", {}))
        lines.update(ex.get(level, {}))
        possible += sum(ex.get("", {}).values()) + max([sum(ex.get(lv, {}).values()) for lv in LEVELS] or [0])
        earned += sum(kept(lab, p) for lab, p in lines.items() if ok.get(lab))
    bonus = parts["bonus"]
    if bonus:
        lines = dict(bonus.get("", {}))
        lines.update(bonus.get(level, {}))
        if lines and all(ok.get(lab) for lab in lines):
            earned += sum(kept(lab, p) for lab, p in lines.items())
    return round(earned, 2), round(possible, 2)


# --------------------------------------------------------------------------
# Hints
#
# Under a test in a ```tests block, `hint:` lines and `code:` lines (hints.py
# has the format). The teacher's request (Nov 2026): students ignored the
# small grey reason under a failed test, so a failed check now brings up a
# big hint panel in the editor (static/hints.js) — the first hint free, the
# second for part of that test's points, then the code for more. The
# teacher's choice, from the plan they agreed: points, not XP. Failing a
# check costs nothing — charging for that would teach students to stop
# checking, and a check runs in their browser anyway.
#
# The hints are taken out of the notes at every exit (quiz.redact), handed
# out here one at a time in order, and each one recorded (HintTaken), so a
# hint can't be had without its cost. The cost comes off the test's points
# wherever a check is scored (_scored), so the teacher's Check all, the
# gradebook and every total see it; taking one rescores what's kept.
# None in a quiz (`quiz: yes`), where students aren't told what failed.
# Signed out there's no grade to take points from: the hints are given and
# nothing is recorded.
# --------------------------------------------------------------------------

#: What each hint costs, as a share of that test's points: the second hint
#: and the code. The first is free. Cumulative — both cost 75%. Shares, not
#: whole points (the plan said -1 point), because most tests are worth 1:
#: a point would cost the whole test for the second hint, more than the code.
HINT_COSTS = {1: 0.0, 2: 0.25, 3: 0.5}


def _hint_key(label):
    return hashlib.sha1(str(label).encode("utf-8")).hexdigest()[:12]


def _hints_of(item, level=None):
    """{label: {"hints": [...], "code": "..."}} from the assignment's notes.
    With `level` (the student's), a test written at several levels gives that
    level's own hints and code (hints.collect's by_level), not all of them
    joined."""
    grader = _grader(item)
    out = {}
    for name, text in sorted(item.file_map().items()):
        if _is_notes(name) and isinstance(text, str):
            out.update(hints.collect(text, grader.parse_block))
    if level:
        for label, e in out.items():
            own = (e.get("by_level") or {}).get(level)
            if own and (own["hints"] or own["code"]):
                out[label] = dict(e, hints=own["hints"], code=own["code"])
    return out


def _hint_level(db, item, user):
    """Whose hints: the student's level (the teacher sets it), or the level a
    Student preview asks for (?level=); Easy otherwise."""
    asked = request.args.get("level") or (request.get_json(silent=True) or {}).get("viewLevel") if request else None
    if user is not None and not accounts.is_teacher(user.email) and user.id != item.teacher_id:
        return _student_level(db, item, user.id, user)
    return asked if asked in LEVELS else "easy"


def _hint_steps(entry):
    """The levels a test has, in order: 1 and 2 for its hints, 3 for code."""
    steps = [1, 2][:len(entry["hints"])]
    return steps + ([3] if entry["code"] else [])


def _free_keys(item):
    """The keys of tests whose hints cost nothing: a Try It step's, under a
    `:::pop editor` box that says what to type (hints.collect, `free`)."""
    return {_hint_key(label) for label, e in _hints_of(item).items() if e.get("free")}


def _hint_cost(entry, level):
    """What opening `level` of this test's hints costs: nothing on a Try It
    step (the teacher, Nov 2026), HINT_COSTS everywhere else."""
    return 0.0 if entry.get("free") else HINT_COSTS.get(level, 0.0)


def _hint_costs(db, item, student_id):
    """{test key: share of its points lost to hints} for one student."""
    out, free = {}, None
    for key, level in db.query(HintTaken.test_key, HintTaken.level).filter_by(
            assignment_id=item.id, student_id=student_id):
        if not HINT_COSTS.get(level):
            continue
        if free is None:
            free = _free_keys(item)
        if key in free:
            continue
        out[key] = min(1.0, out.get(key, 0.0) + HINT_COSTS.get(level, 0.0))
    return out


def _hint_text(entry, level):
    return entry["code"] if level == 3 else entry["hints"][level - 1]


@app.get("/api/hints/<slug>")
def hints_list(slug):
    """Which tests have hints (how many, and whether there's code — never
    the text), what this student has opened, and what each costs."""
    db = SessionLocal()
    try:
        item = _quiz_assignment(db, slug)
        if item is None:
            return jsonify(error="No such assignment."), 404
        if _is_quiz(item):
            return jsonify(tests={}, taken={}, costs=HINT_COSTS, quiz=True)
        user = current_user(db)
        tests = {label: {"steps": _hint_steps(e), "free": bool(e.get("free"))}
                 for label, e in _hints_of(item, _hint_level(db, item, user)).items()}
        taken = {}
        if user is not None:
            keys = {_hint_key(label): label for label in tests}
            for key, level in db.query(HintTaken.test_key, HintTaken.level).filter_by(
                    assignment_id=item.id, student_id=user.id):
                if key in keys:
                    taken.setdefault(keys[key], []).append(level)
        return jsonify(tests=tests, taken={k: sorted(v) for k, v in taken.items()},
                       costs=HINT_COSTS, quiz=False, signed_in=user is not None)
    finally:
        db.close()


@app.post("/api/hints/<slug>")
def hints_take(slug):
    """Open a hint: {label, level}. In order — a level only after every one
    before it that this test has — and once paid for, open again for free.
    Recorded for a signed-in student (not the teacher), and what's kept is
    scored again at once with its cost."""
    db = SessionLocal()
    try:
        item = _quiz_assignment(db, slug)
        if item is None:
            return jsonify(error="No such assignment."), 404
        if _is_quiz(item):
            return jsonify(error="There are no hints in a quiz."), 403
        data = request.get_json(silent=True) or {}
        label = str(data.get("label") or "")[:200]
        entry = _hints_of(item, _hint_level(db, item, current_user(db))).get(label)
        try:
            level = int(data.get("level"))
        except (TypeError, ValueError):
            level = 0
        if entry is None or level not in _hint_steps(entry):
            return jsonify(error="No such hint."), 404
        user = current_user(db)
        record = user is not None and user.id != item.teacher_id and not accounts.is_teacher(user.email)
        if record:
            key = _hint_key(label)
            have = {lv for (lv,) in db.query(HintTaken.level).filter_by(
                assignment_id=item.id, student_id=user.id, test_key=key)}
            earlier = [lv for lv in _hint_steps(entry) if lv < level]
            if any(lv not in have for lv in earlier):
                return jsonify(error="Open the hints before this one first."), 409
            if level not in have:
                db.add(HintTaken(assignment_id=item.id, student_id=user.id, test_key=key, level=level))
                try:
                    db.commit()
                except Exception:
                    db.rollback()                 # the same click from another tab
                if _hint_cost(entry, level):
                    _rescore(db, item, user.id)
        return jsonify(ok=True, level=level, kind="code" if level == 3 else "hint",
                       text=_hint_text(entry, level), cost=_hint_cost(entry, level),
                       recorded=record)
    finally:
        db.close()


def _rescore(db, item, student_id):
    """Every result kept for this student, scored again (their level moved)."""
    for row in db.query(accounts.TestResult).filter_by(assignment_id=item.id, student_id=student_id):
        row.earned, row.possible = _scored(db, item, student_id, json.loads(row.details or "[]"))
    db.commit()


def _challenge_xp(db, item, student_id, row):
    """CHALLENGE_XP once, when a check finds the challenge done: every bonus
    test of the student's level passing — more for a harder level. A
    student's own check pays it, as it pays each test's little XP: faked, it
    takes this once."""
    _, parts = _split_tests(item)
    bonus = parts["bonus"]
    if not bonus:
        return 0
    level = _student_level(db, item, student_id)
    lines = set(bonus.get("", {})) | set(bonus.get(level, {}))
    ok = {r.get("label") for r in json.loads(row.details or "[]") if r.get("ok")}
    if not lines or not all(lab in ok for lab in lines):
        return 0
    return xp.award(db, student_id, "challenge:%d" % item.id, CHALLENGE_XP.get(level, CHALLENGE_XP["easy"]),
                    ("Challenge passed in %s (%s)" % (item.title, level.capitalize()))[:200], APP_NAME)


def _exercise_full(db, item, student_id):
    """Did this student's latest check (the teacher's, else their own) pass
    every exercise test of their level? None when there's no result."""
    rows = {r.kind: r for r in db.query(accounts.TestResult).filter_by(
        assignment_id=item.id, student_id=student_id)}
    row = rows.get("verified") or rows.get("self")
    if row is None:
        return None
    _, parts = _split_tests(item)
    ex = parts["exercise"]
    labels = set(ex.get("", {})) | set(ex.get(_student_level(db, item, student_id), {}))
    lines = [r for r in json.loads(row.details or "[]") if r.get("label") in labels]
    if not lines:
        return None
    return all(r.get("ok") for r in lines)


def _recent_exercises(db, class_id, student_id, many=5):
    """[{title, full}] for this student's latest levelled exercises in the
    class (newest first), for the teacher's Level details."""
    ids = [r.assignment_id for r in db.query(accounts.ClassItem).filter(
        accounts.ClassItem.class_id == class_id, accounts.ClassItem.assignment_id.isnot(None))
        .order_by(accounts.ClassItem.position)]
    items = {a.id: a for a in db.query(accounts.Assignment).filter(accounts.Assignment.id.in_(ids or [0]))}
    out = []
    for i in ids:
        a = items.get(i)
        if a is None or not _level_keys(a):
            continue
        full = _exercise_full(db, a, student_id)
        if full is not None:
            out.append({"title": a.title, "full": full})
        if len(out) >= many:
            break
    return out


def _step_level(level, by):
    i = max(0, min(len(LEVELS) - 1, LEVELS.index(level) + by))
    return LEVELS[i]


def _level_hint(level, recent):
    """For the teacher only: the last two exercises passed in full say try
    a harder level; the last one not passed says an easier one."""
    if len(recent) >= 2 and recent[0]["full"] and recent[1]["full"] and level != "master":
        return "Try %s? (passed the last 2 exercises in full)" % _step_level(level, 1).capitalize()
    if recent and recent[0]["full"] is False and level != "easy":
        return "Try %s? (the last exercise didn't pass every check)" % _step_level(level, -1).capitalize()
    return ""


@app.get("/api/level/<slug>")
def level_state(slug):
    """The level the teacher set for this student: which boxes their page shows."""
    db = SessionLocal()
    try:
        user = current_user(db)
        if user is None:
            return jsonify(error="Sign in."), 401
        item = _quiz_assignment(db, slug)
        if item is None:
            return jsonify(error="No such assignment."), 404
        return jsonify(level=_student_level(db, item, user.id, user))
    finally:
        db.close()


@app.get("/teacher/class/<int:class_id>/levels")
def class_levels(class_id):
    """Level details: each student's level, their last exercises and a hint."""
    db = SessionLocal()
    try:
        user = current_user(db)
        if user is None or not accounts.is_teacher(user.email):
            abort(404)
        course = db.query(accounts.Course).filter(accounts.Course.id == class_id,
                                                  accounts.Course.app.in_(EDITOR_IDES)).first()
        if course is None or course.teacher_id != user.id:
            abort(404)
        sugs = {r.enrollment_id: r for r in db.query(LevelSuggestion).filter_by(class_id=course.id)}
        enr = {e.id: e for e in db.query(accounts.Enrollment).filter_by(class_id=course.id)}
        users = {}
        emails = [e.email.lower() for e in enr.values()]
        if emails:
            for u in db.query(accounts.User).filter(func.lower(accounts.User.email).in_(emails)):
                users[(u.email or "").lower()] = u
        rows = []
        for p in _picker_names(db, course):
            e = enr[p["id"]]
            u = users.get(e.email.lower())
            s_ = sugs.get(p["id"])
            level = s_.level if s_ is not None and s_.level in LEVELS else ""
            recent = _recent_exercises(db, course.id, u.id) if u is not None else []
            rows.append({"id": p["id"], "name": p["name"], "level": level, "recent": recent,
                         "hint": _level_hint(level or "easy", recent)})
        ctx = user_context(db)
        ctx.update(course=course, rows=rows, levels=LEVELS)
        return render_template("class_levels.html", **ctx)
    finally:
        db.close()


@app.post("/api/class/<int:class_id>/levels")
def class_levels_save(class_id):
    """{enrollment, level}: a student's level ("" puts them back on Easy)."""
    db = SessionLocal()
    try:
        user, course, bounce = _own_class(db, class_id)
        if bounce:
            return bounce
        data = request.get_json(silent=True) or {}
        try:
            eid = int(data.get("enrollment"))
        except (TypeError, ValueError):
            return jsonify(error="No such student."), 404
        enr = db.query(accounts.Enrollment).filter_by(id=eid, class_id=course.id).first()
        if enr is None:
            return jsonify(error="No such student."), 404
        level = str(data.get("level") or "")
        if level and level not in LEVELS:
            return jsonify(error="Not a level."), 400
        row = db.query(LevelSuggestion).filter_by(class_id=course.id, enrollment_id=eid).first()
        if row is None:
            row = LevelSuggestion(class_id=course.id, enrollment_id=eid)
            db.add(row)
        row.level = level
        row.locked = 0
        db.commit()
        # Their scores follow their level: results already kept in this
        # class's levelled lessons are scored again.
        student = db.query(accounts.User).filter(func.lower(accounts.User.email) == enr.email.lower()).first()
        if student is not None:
            for ci in db.query(accounts.ClassItem).filter(accounts.ClassItem.class_id == course.id,
                                                          accounts.ClassItem.assignment_id.isnot(None)):
                a = db.query(accounts.Assignment).filter_by(id=ci.assignment_id).first()
                if a is not None and _level_keys(a):
                    _rescore(db, a, student.id)
        return jsonify(ok=True, level=row.level)
    finally:
        db.close()


# --------------------------------------------------------------------------
# Lessons
#
# An assignment with no code: notes, cut into slides, with questions in
# them, shown to students full screen (lesson.html, lesson.js). For classes
# that are not programming. It is an ordinary Assignment with kind "lesson"
# and its notes in `files` as lesson.md, so everything built for notes in an
# assignment — answer keys kept off the wire, marking, the dashboard, Google
# Classroom, the live link — works on it without knowing it is a lesson.
#
# Opened from the assignment link a student moves through it at their own
# pace. Opened from the live link it follows the teacher's slide, the way the
# notes pane does in a coding lesson. That is the only difference.
#
# There is no draft: nothing is typed but answers, and those are kept as
# they are given (quiz_answers). Turn in records a Submission with no
# snapshot, so its points go to Classroom the way a coding assignment's do.
# --------------------------------------------------------------------------

LESSON_FILE = "lesson.md"

# A new assignment made on a class page, before the teacher writes its
# starter in the editor: a line naming it, because an assignment with no
# code at all is refused everywhere else (publish_assignment).
NEW_ASSIGNMENT_CODE = "# %s\n"

# A block-world assignment (Add to class → Block world): a Pi Minecraft
# starter, and the world file. The world is only for projects a teacher
# started this way — a program that imports mcpi gets it only where there is
# a world.mcpi (app.js hasWorld) — and the file is how every copy (a
# student's draft, a turn-in, a share, the new tab) knows it is one. Empty is
# the standard world, the same for everyone.
WORLD_FILE = "world.mcpi"
NEW_WORLD_CODE = """# %s
from mcpi.minecraft import Minecraft
from mcpi import block

mc = Minecraft.create()
mc.postToChat("Hello, world!")

x, y, z = mc.player.getTilePos()
mc.setBlock(x + 2, y, z, block.STONE.id)
"""

# A Raspberry Pi assignment (Add to class → Raspberry Pi): the book's first
# physical-computing program, and an empty breadboard for the student to
# wire. Unlike the world, the simulated Pi needs no file to run — any
# program that imports gpiozero gets it — so circuit.pi here only starts the
# project with its breadboard, and every copy keeps the student's wiring.
# No f-strings: the classroom's Pis run Raspbian Jessie, which is Python 3.4.
CIRCUIT_FILE = "circuit.pi"
NEW_PI_CODE = """# %s
from gpiozero import LED
from time import sleep

led = LED(25)

while True:
    led.on()
    sleep(1)
    led.off()
    sleep(1)
"""

LESSON_STARTER = """# {title}

Write your notes here. A line with only `---` on it starts a new slide.

---

## A question

Students answer it on the slide, once, and see straight away whether they
were right. The points count when they press Turn in.

```quiz
What does a line with only --- on it do in these notes?
- [ ] Draws a line across the slide
- [x] Starts a new slide
points: 1
```

---

## A longer answer

`type: long` gives students a box to write a paragraph in. You give it
points yourself, on the lesson's page.

```quiz
In a few sentences, what would you put on the first slide of a lesson, and why?
type: long
points: 3
```
"""


def _is_lesson(item):
    return item is not None and (item.kind or "code") == "lesson"


#: A lab's own file: which built-in scenario it is ({"scenario": id}).
LAB_FILE = "lab.json"
#: Its notes: a tutorial in the library, like any assignment's.
LAB_NOTES = "lab.md"


def _lab_starter_notes(db, user, sc):
    """(notes, tutorial id) for a new lab of this ticket: the teacher's own
    tutorial for it if another of their labs of the same ticket has one —
    so the notes they rewrote once for this ticket reach every period that
    has it, the library's whole point — else the ticket's starter notes
    (static/lab/scenarios/<id>.md), to be adopted as a new tutorial."""
    for other in (db.query(accounts.Assignment)
                    .filter(accounts.Assignment.teacher_id == user.id, accounts.Assignment.app.in_(EDITOR_IDES), accounts.Assignment.kind == "lab")
                    .order_by(accounts.Assignment.id.desc()).all()):
        if other.tutorial_id and (_lab_of(other) or {}).get("id") == sc["id"]:
            tut = db.query(accounts.LibraryItem).filter_by(id=other.tutorial_id).first()
            if tut is not None:
                return tut.body, tut.id
    path = os.path.join(app.static_folder, "lab", "scenarios", sc["id"] + ".md")
    try:
        with open(path, encoding="utf-8") as f:
            return f.read(), None
    except OSError:
        return "", None


def _is_lab(item):
    return item is not None and (item.kind or "code") == "lab"


def _lab_of(item):
    """The scenario an A+ lab assignment is, or None."""
    try:
        sid = json.loads(item.file_map().get(LAB_FILE) or "{}").get("scenario")
    except (ValueError, AttributeError):
        return None
    return lab_checks.scenario(sid) if isinstance(sid, str) else None


def _lesson_notes(item):
    return item.file_map().get(LESSON_FILE, "")


@app.post("/api/lesson")
def create_lesson():
    """A new lesson, from the dashboard's Create lesson. Starts with a page of
    example notes showing a slide and a question, which the teacher writes
    over, rather than a blank file that explains nothing."""
    db = SessionLocal()
    try:
        user = current_user(db)
        if user is None or not accounts.is_teacher(user.email):
            return jsonify(error="Only a teacher can make a lesson."), 403
        data = request.get_json(silent=True) or {}
        title = clean(data.get("title"), 200) or "Untitled lesson"
        item = accounts.Assignment(
            slug=accounts.new_id(db, accounts.Assignment),
            app=APP_NAME, teacher_id=user.id, title=title, kind="lesson",
            code="", files=json.dumps({LESSON_FILE: LESSON_STARTER.format(title=title)}))
        db.add(item)
        db.commit()
        _store_quiz_keys(db, item.id, item.file_map().values())
        library.adopt(db, item, title)
        return jsonify(slug=item.slug, url=url_for("edit_lesson", slug=item.slug))
    finally:
        db.close()


@app.get("/teacher/<slug>/lesson")
def edit_lesson(slug):
    """The teacher's lesson page: Write (the markdown, with the slides beside
    it as students will see them) and Present (the slides full screen, and
    Go live). `?go=live` arrives from the dashboard's Go live and starts
    presenting live at once."""
    db = SessionLocal()
    try:
        user, bounce = _require_teacher(db)
        if bounce:
            return bounce
        item = db.query(accounts.Assignment).filter(accounts.Assignment.slug == slug, accounts.Assignment.app.in_(EDITOR_IDES)).first()
        if item is None or item.teacher_id != user.id or not _is_lesson(item):
            abort(404)
        lesson = _lesson_for(db, user, item)
        ctx = user_context(db)
        ctx.update(item=item, notes=_lesson_notes(item), live_code=lesson.code,
                   live_on=not lesson.ended,
                   live_url=url_for("live_page", code=lesson.code, _external=True,
                                    _scheme=_scheme()),
                   go_live=request.args.get("go") == "live")
        # Its notes are a library tutorial, edited there (library.py).
        library.import_existing(db, user)
        db.refresh(item)
        ctx.update(library.tutorial_box(db, user, item))
        return render_template("lesson_teacher.html", **ctx)
    finally:
        db.close()


@app.post("/api/lesson/<slug>")
def save_lesson(slug):
    """Save the lesson's title and notes. Like editing an assignment, this is
    what students get from now on; answers already given stay, and are
    marked against the keys as they are now (see _quiz_earned)."""
    db = SessionLocal()
    try:
        user, item, bounce = _own_assignment(db, slug)
        if bounce:
            return bounce
        if not _is_lesson(item):
            return jsonify(error="That isn't a lesson."), 400
        # Its title. Its notes are a library tutorial (library.py), edited
        # there and nowhere else; any sent here are left alone.
        data = request.get_json(silent=True) or {}
        before = item.title
        item.title = clean(data.get("title"), 200) or item.title
        item.updated_at = accounts.now()
        db.commit()
        _same_name(db, item, before)
        return jsonify(ok=True, title=item.title)
    finally:
        db.close()


# --------------------------------------------------------------------------
# An assignment's notes, from its page
# --------------------------------------------------------------------------
# Nine times out of ten a teacher opening an assignment wants its notes, not
# its code: the instructions, a slide, a question. So the assignment's page
# has the notes editor (assignment_notes.js, the same in all three editors),
# and this saves them ALONE — the starter code and data files are never sent
# from that page, so nothing else can be changed by it. Like any edit to an
# assignment it is what students see from now on: students already working
# see the new notes too (_current_notes), with the answer keys taken out.

def _notes_name(item):
    """Which file an assignment's notes are: a lesson's lesson.md, else its
    first .md file (the one its link opens first) — or notes.md, for one
    that has none yet."""
    if _is_lesson(item):
        return LESSON_FILE
    return next((n for n in item.file_map() if _is_notes(n)), "notes.md")


# The tutorial library (library.py, the same file in all four editors):
# where an assignment's notes are written, and the only place. Saving a
# tutorial writes it into every assignment linked to it, here.

def _write_notes(db, item, text):
    """An assignment's notes become `text`: its notes file, and its answer
    keys kept. A lesson's notes file stays even emptied (it's all the lesson
    is); an assignment's goes, as before it had any."""
    files = item.file_map()
    name = _notes_name(item)
    if text.strip() or _is_lesson(item):
        files[name] = text
    else:
        files.pop(name, None)
    item.files = json.dumps(files)
    item.updated_at = accounts.now()
    db.commit()
    _store_quiz_keys(db, item.id, [text])


class _Deck:
    """A deck as the routes use it: its file name and HTML."""
    def __init__(self, name, html):
        self.name, self.html = name, html


def _deck_of(db, item):
    """An assignment's teacher deck: the library's (library.py), else one
    still only in teacher_decks from before the library took it in."""
    d = library.deck_of(db, item)
    if d is not None:
        return _Deck(d.title if re.search(r"\.html?$", d.title, re.I) else d.title + ".html", d.body)
    return db.query(TeacherDeck).filter_by(assignment_id=item.id).first()


# The IDEs a tutorial can be for, as the library page names them.
LIBRARY_IDES = [("pyide", "Python"), ("webide", "HTML / CSS / JS"), ("flaskide", "Flask, SQL, PHP")]

# How PresMaker writes and reads a tutorial's tests, by the IDE it is for:
# Python's have a form; WebIDE's and FlaskIDE's are typed as lines, read by
# their own autograde.js, with their examples (as their own library pages
# had them). A Flask or web tutorial's save goes packed past Render's
# firewall (pack.js), which turned away notes full of HTML and routes.
LIBRARY_TESTS = {
    "webide": {"pm_tests": "lines", "pm_autograde": "web/autograde.js", "pack_js": "flask/pack.js",
               "pm_test_examples": ['has h1', 'has exactly 2 img', 'h1 contains Welcome', 'img has alt',
                                    'links to about.html', 'h1 color is red', 'click #btn -> #out contains 1',
                                    'logs Hello', 'uses addEventListener', 'defines greet',
                                    'about.html: has h2  (2 points)']},
    "flaskide": {"pm_tests": "lines", "pm_autograde": "flask/autograde.js", "pack_js": "flask/pack.js",
                 "pm_test_examples": ['GET / -> 200', 'GET /nope -> 404', 'GET / contains Welcome',
                                      'POST /login name=sam&pw=1 -> contains Hello, sam', 'uses render_template',
                                      'avoids eval', 'defines home  (2 points)', 'returns 3 rows',
                                      'result contains Alice']},
}


def _library_page(item=None, db=None, user=None):
    """The library's pages: PyIDE's look, the IDEs a tutorial can be for, and
    — editing one — how its IDE writes its tests (LIBRARY_TESTS). The shelf
    itself also gets the two downloads ("Downloading the library") and the
    teacher's classes to pick from for the offline one."""
    page = {"brand": "Online IDE", "logo": "/static/logo.svg", "ns": "PyIDE", "theme_key": "pyide-theme",
            "home_url": url_for("teacher_home"), "help_url": url_for("help_questions"),
            "max_tutorial": library.MAX_TUTORIAL, "ides": LIBRARY_IDES,
            # A Python tutorial's Try It boxes are checked in PresMaker's preview (try_preview.js).
            "has_try_preview": True}
    if item is not None and item.kind == "tutorial":
        page.update(LIBRARY_TESTS.get(item.app, {}))
    if item is None and db is not None and user is not None:
        classes = (db.query(accounts.Course.id, accounts.Course.name)
                     .filter(accounts.Course.teacher_id == user.id, accounts.Course.app.in_(EDITOR_IDES))
                     .order_by(accounts.Course.name, accounts.Course.id).all())
        page["downloads"] = {"backup": url_for("library_download_backup"),
                             "offline": url_for("library_download_offline"),
                             "classes": [{"id": c.id, "name": c.name} for c in classes]}
    return page


def _old_decks(db, user):
    """This teacher's decks still only in teacher_decks, for the library's import."""
    rows = (db.query(TeacherDeck, accounts.Assignment)
            .join(accounts.Assignment, accounts.Assignment.id == TeacherDeck.assignment_id)
            .filter(accounts.Assignment.teacher_id == user.id, accounts.Assignment.app.in_(EDITOR_IDES),
                    accounts.Assignment.deck_id.is_(None)).all())
    return [(a, d.name, d.html) for d, a in rows]


library.init(
    app,
    old_decks=_old_decks,
    app_name=APP_NAME,
    session=lambda: SessionLocal(),
    current_user=lambda db: current_user(db),
    is_teacher=lambda user: accounts.is_teacher(user.email),
    notes_of=lambda item: item.file_map().get(_notes_name(item), ""),
    write_notes=_write_notes,
    assignment_url=lambda item: url_for("teacher_assignment", slug=item.slug),
    page=lambda db, user: _library_page(db=db, user=user),
    # One shelf for every IDE the editor has: a tutorial is for one of them
    # (its `app`), and links only to that IDE's assignments (library.py).
    app_names=EDITOR_IDES,
    page_for=lambda db, user, item: _library_page(item),
    # An assignment and its tutorial have one name (_same_name).
    same_titles=True,
)


def _same_name(db, item, before):
    """An assignment renamed (the assignment page, the editor's title box, a
    lesson's): its tutorial takes the name, and so does every other
    assignment linked to it — Period 4's and Period 7's copies included.
    The teacher (Nov 2026): "since every lesson is tied to a tutorial can we
    just make it so the names are always one and the same". The library's
    side is library.same_titles. Unlinked (tutorial_id 0 or NULL): its own."""
    if not item.tutorial_id or item.title == before:
        return
    tut = db.get(accounts.LibraryItem, item.tutorial_id)
    if tut is None or tut.kind != "tutorial" or tut.teacher_id != item.teacher_id:
        return
    if tut.title != item.title:
        tut.title = item.title
        tut.updated_at = accounts.now()
        db.commit()
    library.same_titles(db, tut)


@app.post("/api/lesson/<slug>/turnin")
def turn_in_lesson(slug):
    """A student saying they are done. Nothing is copied — the work IS the
    answers, already kept as given — so the Submission has no snapshot, and
    exists so the teacher sees who finished and Sync sends their points, as
    for any assignment. Pressing it again just moves the time."""
    db = SessionLocal()
    try:
        user = current_user(db)
        if user is None:
            return jsonify(error="Sign in first, then you can turn it in."), 401
        item = db.query(accounts.Assignment).filter(accounts.Assignment.slug == slug, accounts.Assignment.app.in_(EDITOR_IDES)).first()
        if not _is_lesson(item):
            return jsonify(error="No such lesson."), 404
        if item.closed:
            return jsonify(error="That lesson is closed."), 403
        row = db.query(accounts.Submission).filter_by(
            assignment_id=item.id, student_id=user.id).first()
        if row is None:
            row = accounts.Submission(assignment_id=item.id, student_id=user.id,
                                      snippet_slug="")
            db.add(row)
        else:
            row.submitted_at = accounts.now()
            row.times_submitted = (row.times_submitted or 0) + 1
        db.commit()
        return jsonify(ok=True, again=row.times_submitted > 1,
                       submitted_at=_local(row.submitted_at, "%b %d at %I:%M %p"))
    finally:
        db.close()


def _lesson_page(db, item, user, live=None):
    """The student's lesson page, from the assignment link or (with `live`)
    the live link. The notes go with the answer keys taken out, as every
    copy a student is given does."""
    submitted_at = ""
    if user is not None:
        done = db.query(accounts.Submission).filter_by(
            assignment_id=item.id, student_id=user.id).first()
        if done is not None:
            submitted_at = _local(done.submitted_at, "%b %d at %I:%M %p")
    ctx = user_context(db)
    ctx.update(item=item, notes=quiz.redact(_lesson_notes(item)),
               submitted_at=submitted_at, live=live,
               waiting=_waiting(live) if live is not None else False,
               is_host=bool(live is not None and user is not None
                            and user.id == live.host_id),
               # The teacher's own ?preview=1 (Student preview): Go to slide, as a coding lesson's preview has.
               teacher_preview=bool(live is None and user is not None and user.id == item.teacher_id
                                    and request.args.get("preview") == "1"),
               attend_class=_attend_item(db, user, item, live=live is not None))
    return render_template("lesson.html", **ctx)


def _answers_for_teacher(db, item):
    """{student id: [answer, ...]} in the order given, for the teacher's page.

    A lesson lists every answer, where a coding assignment has an Open link
    to the code. Any assignment lists its long responses, because those are
    marked there. Each is a dict: `prompt` (its first line), `response`,
    `kind`, `right`, and for a long one its `points`, `score` and `html` —
    the answer cleaned again on the way out, so a row stored before the
    cleaning existed, or by some route that forgot it, still cannot put
    markup of its own on the teacher's screen."""
    keys = {k.qid: k for k in db.query(accounts.QuizQuestion)
            .filter_by(assignment_id=item.id).all()}
    out = {}
    for a in (db.query(accounts.QuizAnswer).filter_by(assignment_id=item.id)
                .order_by(accounts.QuizAnswer.answered_at).all()):
        key = keys.get(a.qid)
        prompt = (key.prompt if key is not None else "A question since changed")
        kind = key.kind if key is not None else ""
        one = {"qid": a.qid, "kind": kind,
               "prompt": " ".join(prompt.split("\n")[0].split())[:120]}
        if kind == "long":
            one.update(html=quiz.clean_html(a.response), points=_score_text(key.points),
                       score=_score_text(a.score), right=False,
                       response=quiz.plain_text(a.response))
        else:
            part = _mark(key, a.response) if key is not None else 0.0
            shown = a.response
            if kind in ("blank", "match", "order", "sort", "bug"):
                shown = quiz.response_text(kind, a.response, json.loads(key.choices or "[]"))
            one.update(response=shown, right=part == 1.0, partial=0 < part < 1)
        out.setdefault(a.student_id, []).append(one)
    return out


# --------------------------------------------------------------------------
# The teacher's view
# --------------------------------------------------------------------------

def _require_teacher(db):
    user = current_user(db)
    if user is None:
        return None, redirect(url_for("login", next=request.path))
    if not accounts.is_teacher(user.email):
        abort(404)                      # don't advertise that it exists
    return user, None


# ---------------------------------------------------------------- kaypy
# The game engine is vendored, not installed at runtime, because a class
# arrives all at once: micropip.install("kaypy") would be 1.36 MB per student
# per session, of which 92 KB is engine and 2.4 MB is a sound file the browser
# never opens. See tools/vendor_kaypy.py.
#
# The cost of that choice is that a new release does not arrive on its own, so
# this is the thing that notices. Once a day, from the server, and only while
# the dashboard is actually being looked at: students never touch PyPI, and a
# day when nobody opens the dashboard costs nothing at all.

KAYPY_STAMP = os.path.join(os.path.dirname(os.path.abspath(__file__)),
                           "static", "py", "kaypy.json")
PYPI_KAYPY = "https://pypi.org/pypi/kaypy/json"
PYPI_CHECK_SECONDS = 24 * 60 * 60

# (checked_at, latest_version_or_None). Module-level rather than a table: it is
# a cache, it costs nothing to lose, and a restart simply asks again. Two
# gunicorn workers means at most two requests a day, which is nobody's problem.
_kaypy_pypi = [0.0, None]


def _vendored_kaypy():
    try:
        with open(KAYPY_STAMP) as f:
            return json.load(f)
    except (OSError, ValueError):
        return {}


def _version_tuple(text):
    """Enough version parsing for '0.1.1' against '0.2.0'.

    Deliberately not `packaging`: this compares two versions of one package,
    both written by the same person in the same shape. Anything it cannot read
    falls back to "different means newer", which errs toward telling you.
    """
    parts = []
    for chunk in str(text).split("."):
        digits = re.match(r"\d+", chunk)
        if digits is None:
            break
        parts.append(int(digits.group()))
    return tuple(parts)


def _latest_kaypy():
    """What PyPI says, at most once a day, and never at the cost of the page."""
    import time

    now = time.time()
    if now - _kaypy_pypi[0] < PYPI_CHECK_SECONDS:
        return _kaypy_pypi[1]

    # Stamp the time before the request, not after: a PyPI that is down or slow
    # must not mean trying again on every single dashboard load.
    _kaypy_pypi[0] = now
    try:
        import requests
        res = requests.get(PYPI_KAYPY, timeout=4)
        if res.ok:
            _kaypy_pypi[1] = res.json()["info"]["version"]
    except Exception:
        pass                       # no network, no PyPI, no matter
    return _kaypy_pypi[1]


def kaypy_status():
    """What the dashboard shows about the engine PyIDE is serving."""
    stamp = _vendored_kaypy()
    here = stamp.get("version")
    if not here:
        return {"vendored": None,
                "note": "No engine vendored yet — run tools/vendor_kaypy.py"}

    latest = _latest_kaypy()
    newer = bool(latest and latest != here and
                 (_version_tuple(latest) > _version_tuple(here)
                  or not _version_tuple(latest)))
    return {
        "vendored": here,
        "commit": stamp.get("commit"),
        "vendored_at": stamp.get("vendored_at", "")[:10],
        "latest": latest,
        "newer": newer,
        "ahead": bool(latest and not newer and latest != here),
    }


@app.get("/teacher")
def teacher_home():
    db = SessionLocal()
    try:
        user, bounce = _require_teacher(db)
        if bounce:
            return bounce
        show_archived = request.args.get("archived") == "1"
        # Without files and code, as on a class page (_class_rows): the
        # dashboard lists titles, and loading every assignment's data files
        # on each visit helped push PyIDE over its memory limit (Nov 2026).
        items = (db.query(accounts.Assignment)
                   .options(defer(accounts.Assignment.files), defer(accounts.Assignment.code))
                   .filter(accounts.Assignment.teacher_id == user.id, accounts.Assignment.app.in_(EDITOR_IDES))
                   .all())
        # Most recently changed first (Assignment.changed): what the teacher
        # is working on now is at the top, not whatever was made last.
        items.sort(key=lambda a: a.changed, reverse=True)
        # An assignment in a class is listed on the class's page, not here.
        in_class = {r.assignment_id for r in db.query(accounts.ClassItem.assignment_id)
                    .filter(accounts.ClassItem.assignment_id.isnot(None))}
        # "To grade", on a class's card and on the rows below: long
        # responses turned in and waiting for points, archived ones too —
        # archiving hides an assignment, it doesn't mark it.
        waiting = _ungraded(db, [a.id for a in items])
        items = [a for a in items if a.id not in in_class]
        live = [a for a in items if not a.archived]
        filed = [a for a in items if a.archived]

        counts = {}
        for item in items:
            counts[item.id] = db.query(accounts.Submission).filter_by(
                assignment_id=item.id).count()

        link = _classroom_link(db, user) if classroom_configured() else None
        ctx = user_context(db)
        classes = _my_classes(db, user)
        sizes = dict(db.query(accounts.ClassItem.class_id, func.count())
                       .filter(accounts.ClassItem.assignment_id.isnot(None),
                               accounts.ClassItem.class_id.in_([c.id for c in classes] or [0]))
                       .group_by(accounts.ClassItem.class_id).all())
        class_waiting = {}
        for cid, aid in (db.query(accounts.ClassItem.class_id, accounts.ClassItem.assignment_id)
                           .filter(accounts.ClassItem.assignment_id.in_(list(waiting) or [0]))):
            class_waiting[cid] = class_waiting.get(cid, 0) + waiting[aid]
        ctx.update(waiting=waiting, class_waiting=class_waiting)
        ctx.update(assignments=live, archived=filed, counts=counts,
                   classes=classes, class_sizes=sizes,
                   show_archived=show_archived, kaypy=kaypy_status(),
                   classroom_on=classroom_configured(),
                   classroom_email=link.google_email if link else "",
                   classroom_connected=link is not None,
                   classroom_just=request.args.get("classroom") == "connected",
                   curriculum_url=url_for("curriculum", token=_curriculum_token(db, user),
                                          _external=True, _scheme=_scheme()))
        return render_template("teacher.html", **ctx)
    finally:
        db.close()


@app.get("/teacher/<slug>/edit")
def edit_assignment(slug):
    """Open a published assignment to change it.

    The notes are yours here, so the markdown opens for editing the same way
    it does in a new project. Handing work out is not supposed to be the last
    time you can touch it.
    """
    db = SessionLocal()
    try:
        user, bounce = _require_teacher(db)
        if bounce:
            return bounce
        item = db.query(accounts.Assignment).filter(
            accounts.Assignment.slug == slug,
            accounts.Assignment.app.in_(EDITOR_IDES)).first()
        if item is None or item.teacher_id != user.id:
            abort(404)
        if _is_lesson(item):
            return redirect(url_for("edit_lesson", slug=item.slug))
        if _own_page(item):                # nothing to edit: its page is its results
            return redirect(url_for("teacher_assignment", slug=item.slug))

        # Not the author's own draft, if one is lying about from before the
        # redirect in open_assignment existed — that is not a student who
        # started.
        started = (db.query(accounts.Draft)
                     .filter(accounts.Draft.assignment_id == item.id,
                             accounts.Draft.owner_id != item.teacher_id)
                     .count())
        ctx = user_context(db)
        ctx.update(
            ide=_ide_of(item),
            code=item.code,
            files=item.file_map(),
            title=item.title,
            author=ctx["user_name"],
            readonly=False,
            authoring=True,          # your notes, your assignment
            slug=None,
            shared_at=None,
            draft_slug=None,
            assignment_title=item.title,
            assignment_slug="",      # no Turn in — you are not a student here
            submitted_at="",
            editing_assignment=item.slug,
            editing_started=started,
        )
        library.import_existing(db, user)
        db.refresh(item)
        ctx.update(library.tutorial_box(db, user, item))
        return render_template("index.html", **ctx)
    finally:
        db.close()


@app.post("/api/assignment/<slug>")
def update_assignment(slug):
    """Save changes to a published assignment.

    This changes what students get when they open the link *from now on*.
    Anyone already working keeps their copy exactly as it is — their code is
    theirs, and an edit to the starter must never reach in and overwrite it.
    """
    db = SessionLocal()
    try:
        user = current_user(db)
        if user is None or not accounts.is_teacher(user.email):
            return jsonify(error="not allowed"), 403
        item = db.query(accounts.Assignment).filter(
            accounts.Assignment.slug == slug,
            accounts.Assignment.app.in_(EDITOR_IDES)).first()
        if item is None or item.teacher_id != user.id:
            return jsonify(error="no such assignment"), 404

        data = request.get_json(silent=True) or {}
        code, files, refused = read_project(
            data, _ide_of(item), empty="There's no code to hand out.",
            too_big="That program is too large.")
        if refused:
            return refused
        # The notes are the library's (library.py): edited there and nowhere
        # else, so the editor can never overwrite a tutorial — the stored
        # notes stay whatever the editor sent, as a draft's do (_keep_notes).
        files = {k: v for k, v in files.items() if not _is_notes(k)}
        files.update({k: v for k, v in item.file_map().items() if _is_notes(k)})

        before = item.title
        item.title = clean(data.get("title"), 200) or item.title
        item.code = code
        item.files = json.dumps(files)
        item.updated_at = accounts.now()
        db.commit()
        _same_name(db, item, before)
        _store_quiz_keys(db, item.id, files.values())

        # Not the author's own draft, if one is lying about from before the
        # redirect in open_assignment existed — that is not a student who
        # started.
        started = (db.query(accounts.Draft)
                     .filter(accounts.Draft.assignment_id == item.id,
                             accounts.Draft.owner_id != item.teacher_id)
                     .count())
        return jsonify(ok=True, title=item.title, already_started=started)
    finally:
        db.close()


@app.post("/api/assignment/<slug>/title")
def rename_assignment(slug):
    """A new name, and nothing else. update_assignment saves a whole project
    (code and files) and can't rename a lab or a lesson without trampling
    what they are — a lab's lab.json would go with the files it replaces."""
    db = SessionLocal()
    try:
        user = current_user(db)
        if user is None or not accounts.is_teacher(user.email):
            return jsonify(error="not allowed"), 403
        item = db.query(accounts.Assignment).filter(accounts.Assignment.slug == slug, accounts.Assignment.app.in_(EDITOR_IDES)).first()
        if item is None or item.teacher_id != user.id:
            return jsonify(error="no such assignment"), 404
        title = clean((request.get_json(silent=True) or {}).get("title"), 200)
        if not title:
            return jsonify(error="Give it a name."), 400
        before = item.title
        item.title = title
        item.updated_at = accounts.now()
        db.commit()
        _same_name(db, item, before)
        return jsonify(ok=True, title=item.title)
    finally:
        db.close()


@app.post("/api/assignment/<slug>/archive")
def archive_assignment(slug):
    """Tidy an assignment away, or bring it back.

    Nothing is destroyed: every submission and every student's copy stays
    exactly as it was. It only stops crowding the dashboard.
    """
    db = SessionLocal()
    try:
        user = current_user(db)
        if user is None or not accounts.is_teacher(user.email):
            return jsonify(error="not allowed"), 403
        item = db.query(accounts.Assignment).filter(accounts.Assignment.slug == slug, accounts.Assignment.app.in_(EDITOR_IDES)).first()
        if item is None or item.teacher_id != user.id:
            return jsonify(error="no such assignment"), 404
        item.archived = 0 if item.archived else 1
        db.commit()
        return jsonify(ok=True, archived=bool(item.archived))
    finally:
        db.close()


@app.delete("/api/assignment/<slug>")
def delete_assignment(slug):
    """Delete an assignment outright — only if nobody has turned anything in.

    The refusal is the point. Submissions are the closest thing this app has
    to a record of a student's work for a teacher, and no single click should
    be able to wipe them. An assignment with submissions can be archived
    instead, which hides it and keeps everything.

    Students who started but never submitted keep their code: their copy is
    detached from the assignment and becomes an ordinary saved project, so a
    tidy-up on your side never deletes work on theirs.
    """
    db = SessionLocal()
    try:
        user = current_user(db)
        if user is None or not accounts.is_teacher(user.email):
            return jsonify(error="not allowed"), 403
        item = db.query(accounts.Assignment).filter(accounts.Assignment.slug == slug, accounts.Assignment.app.in_(EDITOR_IDES)).first()
        if item is None or item.teacher_id != user.id:
            return jsonify(error="no such assignment"), 404

        handed_in = db.query(accounts.Submission).filter_by(
            assignment_id=item.id).count()
        if handed_in:
            return jsonify(
                error="%d student%s turned work in to this. Archive it instead "
                      "— that hides it and keeps everything."
                      % (handed_in, "" if handed_in == 1 else "s"),
                submissions=handed_in), 409
        # Answers to its questions are marked work too, even from a student
        # who never pressed Turn in.
        answered = (db.query(accounts.QuizAnswer.student_id)
                      .filter_by(assignment_id=item.id).distinct().count())
        if answered:
            return jsonify(
                error="%d student%s answered its questions. Archive it instead "
                      "— that hides it and keeps everything."
                      % (answered, "" if answered == 1 else "s"),
                submissions=answered), 409

        detached = (db.query(accounts.Draft)
                      .filter_by(assignment_id=item.id).all())
        for draft in detached:
            draft.assignment_id = None       # their work becomes their own
        # Its answer keys go with it. Left behind they point at a deleted
        # assignment, which Postgres refuses outright — the delete would fail.
        (db.query(accounts.QuizQuestion).filter_by(assignment_id=item.id)
           .delete(synchronize_session=False))
        # And its checked results (a student's own Check my work makes one
        # without turning anything in), and a lab's saved machines: the
        # same Postgres refusal otherwise.
        (db.query(accounts.TestResult).filter_by(assignment_id=item.id)
           .delete(synchronize_session=False))
        (db.query(LabState).filter_by(assignment_id=item.id)
           .delete(synchronize_session=False))
        (db.query(DiscussionPost).filter_by(assignment_id=item.id)
           .delete(synchronize_session=False))
        # Off its class's page too, for the same reason — and the same for
        # its live lesson and its Classroom posts. Every assignment whose
        # page has been opened has a lesson (_lesson_for makes it), so
        # without this Delete failed on Postgres for nearly all of them.
        # The lesson is let go rather than deleted: its link is out there,
        # and an ended lesson with no assignment is simply over.
        (db.query(accounts.ClassItem).filter_by(assignment_id=item.id)
           .delete(synchronize_session=False))
        (db.query(accounts.LiveSession).filter_by(assignment_id=item.id)
           .update({"assignment_id": None, "ended": 1}, synchronize_session=False))
        (db.query(accounts.ClassroomPost).filter_by(assignment_id=item.id)
           .delete(synchronize_session=False))
        db.delete(item)
        db.commit()
        return jsonify(ok=True, kept_projects=len(detached))
    finally:
        db.close()


#: Long enough for a paragraph or two of real comment; short enough that a
#: paste of a whole program into the box is refused rather than stored.
MAX_FEEDBACK = 5000


def _parse_score(raw):
    """(score or None, error or ""). Empty is "not scored", never 0."""
    if raw is None or (isinstance(raw, str) and not raw.strip()):
        return None, ""
    try:
        value = float(raw)
    except (TypeError, ValueError):
        return None, "A score has to be a number."
    if value != value or value < 0 or value > 1000:     # NaN, or silly
        return None, "A score has to be between 0 and 1000."
    return round(value, 2), ""


def _score_text(score):
    """8.0 → "8", 7.5 → "7.5", None → "". For pages and the score box."""
    if score is None:
        return ""
    return ("%g" % score)


def _is_synced(sub, total):
    """Whether Classroom has this grade. `total` is the score plus the
    points from the notes' questions (_total), which is what Sync sends."""
    return total is not None and sub.score_synced == total


@app.post("/api/assignment/<slug>/out-of")
def set_out_of(slug):
    """What the assignment is marked out of. Empty means not graded.

    Once posted to Classroom the points there are changed to match, in every
    class it went to, so the grades that go across mean the same thing on
    both sides. Clearing it is refused then: Classroom cannot take grades on
    work with no points, and the next Sync would fail in a way that never
    mentions why.
    """
    db = SessionLocal()
    try:
        user, item, bounce = _own_assignment(db, slug)
        if bounce:
            return bounce
        posts = _posts(db, item)
        raw = (request.get_json(silent=True) or {}).get("out_of")
        if raw is None or (isinstance(raw, str) and not raw.strip()):
            if posts:
                return jsonify(error="It's posted to Google Classroom, so it "
                                     "needs points."), 400
            item.out_of = None
            item.updated_at = accounts.now()
            db.commit()
            return jsonify(ok=True, out_of="")
        try:
            value = int(str(raw).strip())
        except ValueError:
            return jsonify(error="Points have to be a whole number."), 400
        if value < 1 or value > 1000:
            return jsonify(error="Points have to be between 1 and 1000."), 400

        stuck = []
        if posts and value != item.out_of:
            access, why = _classroom_token(db, user)
            for post in posts:
                status = 0
                if access:
                    status, _ = _google_api(
                        "PATCH", "%s/courses/%s/courseWork/%s" % (
                            CLASSROOM_API, post.course_id, post.work_id),
                        access, body={"maxPoints": value},
                        params={"updateMask": "maxPoints"})
                if status != 200:
                    stuck.append(post.course_name or "a class")
        note = ""
        if stuck:
            # Saved here anyway: the teacher's number is the truth, and saying
            # plainly which classes still have the old one is more use than
            # refusing to save it.
            note = ("Saved here, but Google Classroom still says %s points in %s. "
                    "Change it there too." % (item.out_of, ", ".join(stuck)))
        item.out_of = value
        item.updated_at = accounts.now()
        db.commit()
        return jsonify(ok=True, out_of=value, note=note)
    finally:
        db.close()


def _posts(db, item):
    """The Classroom classes this assignment was posted to, oldest first.

    Moves a post the first version wrote into the assignment's own columns
    into classroom_posts, once. Two workers may both try on the same
    request burst; the unique constraint lets one win, and the other's
    rollback leaves exactly the row the winner wrote.
    """
    if item.classroom_work_id:
        have = db.query(accounts.ClassroomPost).filter_by(
            assignment_id=item.id, course_id=item.classroom_course_id).first()
        if have is None:
            db.add(accounts.ClassroomPost(
                assignment_id=item.id, course_id=item.classroom_course_id,
                course_name=item.classroom_course_name,
                work_id=item.classroom_work_id, url=item.classroom_url))
        item.classroom_course_id = item.classroom_course_name = ""
        item.classroom_work_id = item.classroom_url = ""
        try:
            db.commit()
        except Exception:
            db.rollback()
    return (db.query(accounts.ClassroomPost)
              .filter_by(assignment_id=item.id)
              .order_by(accounts.ClassroomPost.posted_at,
                        accounts.ClassroomPost.id).all())


def _own_assignment(db, slug):
    """(user, assignment, None) for the teacher who set it, else a JSON
    error as the third item. Everything that changes an assignment's grading
    goes through here, so none of it can be reached by another teacher."""
    user = current_user(db)
    if user is None or not accounts.is_teacher(user.email):
        return None, None, (jsonify(error="Only the teacher can do that."), 403)
    item = db.query(accounts.Assignment).filter(accounts.Assignment.slug == slug, accounts.Assignment.app.in_(EDITOR_IDES)).first()
    if item is None or item.teacher_id != user.id:
        return None, None, (jsonify(error="No such assignment."), 404)
    return user, item, None


@app.post("/api/assignment/<slug>/feedback")
def give_feedback(slug):
    """The teacher's comment on one student's turned-in work.

    Only the teacher who set the assignment, and only on a submission to it —
    the submission id comes from the page, so it is checked against the
    assignment rather than trusted. Saving an empty box takes the feedback
    back. Either way the student's "seen" is cleared, so changed feedback
    shows as New on their My work page again.
    """
    db = SessionLocal()
    try:
        user = current_user(db)
        if user is None or not accounts.is_teacher(user.email):
            return jsonify(error="Only the teacher can do that."), 403
        item = db.query(accounts.Assignment).filter(accounts.Assignment.slug == slug, accounts.Assignment.app.in_(EDITOR_IDES)).first()
        if item is None or item.teacher_id != user.id:
            return jsonify(error="No such assignment."), 404

        data = request.get_json(silent=True) or {}
        try:
            sub_id = int(data.get("submission"))
        except (TypeError, ValueError):
            return jsonify(error="No such submission."), 404
        sub = db.query(accounts.Submission).filter_by(
            id=sub_id, assignment_id=item.id).first()
        if sub is None:
            return jsonify(error="No such submission."), 404

        # NOT clean(): that folds every run of whitespace to one space, which
        # would flatten a comment's paragraphs and any code quoted in it.
        text = data.get("feedback", "")
        if not isinstance(text, str):
            return jsonify(error="That feedback could not be read."), 400
        text = text.strip()
        if len(text) > MAX_FEEDBACK:
            return jsonify(error="That's too long — keep it under %d characters."
                           % MAX_FEEDBACK), 413

        # The score rides along with the comment. Absent means leave it
        # alone, so a page from before scores cannot wipe one; empty means
        # take it back. NOT capped at out_of: extra credit is a thing, and
        # Classroom takes a grade above the points too.
        if "score" in data:
            score, why = _parse_score(data.get("score"))
            if why:
                return jsonify(error=why), 400
            sub.score = score

        sub.feedback = text
        # Stamped when there is anything for the student to read, a comment or
        # a score — it is what "turned in again since your feedback" compares
        # against, and a score alone is feedback too.
        has_any = bool(text) or sub.score is not None
        sub.feedback_at = accounts.now() if has_any else None
        sub.feedback_seen = 0
        db.commit()
        _full_marks_xp(db, item, sub.student_id)
        earned = _earned(db, item.id).get(sub.student_id)
        total = _total(sub.score, earned)
        return jsonify(ok=True, feedback=text, score=_score_text(sub.score),
                       total=_score_text(total),
                       synced=_is_synced(sub, total),
                       when=(_local(sub.feedback_at, "%b %d at %I:%M %p")
                             if sub.feedback_at else ""))
    finally:
        db.close()


@app.get("/teacher/<slug>")
def teacher_assignment(slug):
    db = SessionLocal()
    try:
        user, bounce = _require_teacher(db)
        if bounce:
            return bounce
        item = db.query(accounts.Assignment).filter(accounts.Assignment.slug == slug, accounts.Assignment.app.in_(EDITOR_IDES)).first()
        if item is None or item.teacher_id != user.id:
            abort(404)

        rows = (db.query(accounts.Submission, accounts.User)
                  .join(accounts.User, accounts.Submission.student_id == accounts.User.id)
                  .filter(accounts.Submission.assignment_id == item.id)
                  .order_by(accounts.User.name).all())
        earned = _quiz_earned(db, item.id)
        points = _earned(db, item.id)
        possible = _quiz_possible(item)
        answers = _answers_for_teacher(db, item)
        tests, test_errors = _grader(item).file_tests(item.file_map())
        # An A+ lab's tasks are marked on the server as the student works
        # (lab_state_save); its page shows them where tests would be.
        lab = _lab_of(item) if _is_lab(item) else None
        results = {}
        for r in db.query(accounts.TestResult).filter_by(assignment_id=item.id):
            results.setdefault(r.student_id, {})[r.kind] = r
        level_keys = _level_keys(item)
        # Each student's lines from Check all, less other levels' (_other_levels).
        hide_for = ({student.id: _other_levels(item, _student_level(db, item, student.id, student))
                     for _sub, student in rows} if level_keys else {})
        handed_in = [{
            "name": student.display_name(),
            "email": student.email,
            "when": _local(sub.submitted_at, "%b %d at %I:%M %p"),
            "times": sub.times_submitted,
            # A lesson's turn-in has no snapshot to open; its answers are
            # listed instead.
            "url": (url_for("view_shared", slug=sub.snippet_slug)
                    if sub.snippet_slug else ""),
            "answers": [a for a in answers.get(student.id, [])
                        if _is_lesson(item) or a["kind"] == "long"],
            "student_id": student.id,
            "id": sub.id,
            "feedback": sub.feedback or "",
            "feedback_when": (_local(sub.feedback_at, "%b %d at %I:%M %p")
                              if sub.feedback_at else ""),
            "seen": bool(sub.feedback_seen),
            # Turning in again keeps the feedback (it is on this row, which a
            # re-submit updates in place), so the teacher needs telling that
            # what they commented on is no longer what is there.
            "again_since": bool(sub.feedback_at
                                and sub.submitted_at > sub.feedback_at),
            "score": _score_text(sub.score),
            "quiz": _score_text(earned.get(student.id)),
            "total": _score_text(_total(sub.score, points.get(student.id))),
            "synced": _is_synced(sub, _total(sub.score, points.get(student.id))),
            "tests": _result_text(results.get(student.id, {}).get("verified")),
            # Checked before they last turned in: the work has changed since.
            "tests_stale": bool(results.get(student.id, {}).get("verified") is not None
                                and _when_naive(results[student.id]["verified"].checked_at)
                                < _when_naive(sub.submitted_at)),
            "tests_self": _result_text(results.get(student.id, {}).get("self")),
            # v11: the level they chose for the exercise (it scales those
            # tests' points) and the challenge, so a score is never a mystery.
            "level": _student_level(db, item, student.id, student) if level_keys else "",
            "test_lines": [t for t in (json.loads(results.get(student.id, {}).get("verified").details)
                                       if results.get(student.id, {}).get("verified") is not None else [])
                           if t.get("label") not in hide_for.get(student.id, ())],
        } for sub, student in rows]

        # Anyone who opened the assignment but never pressed Turn in.
        started = (db.query(accounts.User)
                     .join(accounts.Draft, accounts.Draft.owner_id == accounts.User.id)
                     .filter(accounts.Draft.assignment_id == item.id,
                             accounts.Draft.owner_id != item.teacher_id).all())
        # And anyone who answered questions without ever saving a copy — in
        # a live lesson, say. Their points are real and would otherwise be on
        # no list at all.
        answerers = (db.query(accounts.User)
                       .filter(accounts.User.id.in_(list(earned)))
                       .all()) if earned else []
        done = {s["email"] for s in handed_in}
        not_yet = sorted(
            ({"name": u.display_name(), "quiz": _score_text(earned.get(u.id))}
             for u in {u.email: u for u in started + answerers
                       if u.email not in done and u.id != item.teacher_id
                       }.values()),
            key=lambda n: n["name"])

        ctx = user_context(db)
        grade = db.query(AssignmentGrade).filter_by(assignment_id=item.id).first()
        ctx.update(posts=_posts(db, item), skyward_categories=SKYWARD_CATEGORIES,
                   grade_category=grade.category if grade else "", grade_due=grade.due if grade else "")
        # Which class it is in, for the way back, Move and Copy, and so
        # Post to Classroom can start on that class's Classroom course.
        class_row, in_class = _class_of(db, item)
        classes = _my_classes(db, user)
        # Its row on the class page, so the row's own buttons (Assign, Show
        # live link, Describe, Archive…) are here too and the teacher needn't
        # go back to the list for them (Dec 2026, the teacher's request).
        ctx.update(class_row=class_row, turned_in_count=len(rows))
        ctx.update(in_class=in_class, classes=classes,
                   nav_twins=_twins(db, item, [c.id for c in classes if not in_class or c.id != in_class.id]))
        ctx.update(classroom_on=classroom_configured(),
                   classroom_connected=(classroom_configured()
                                        and _classroom_link(db, user) is not None))
        # The lesson's link, under the handout link, for posting ahead —
        # except a lab's: labs are never taught live.
        if not _own_page(item):
            lesson = _lesson_for(db, user, item)
            ctx.update(live_url=url_for("live_page", code=lesson.code,
                                        _external=True, _scheme=_scheme()),
                       live_on=not lesson.ended,
                       live_waiting=_waiting(lesson))
        lab_points = sum(t["points"] for t in lab["tasks"]) if lab else 0
        ctx.update(lab=lab, lab_points=lab_points, discussion=_is_discussion(item))
        ctx.update(puzzle_count=len(_puzzles_in(item)))   # 🧩 Puzzle progress, when the notes have any
        ctx.update(exit_count=len(_exit_questions(item)))   # 🎟 Exit ticket, when the notes have one
        ctx.update(quiz_count=len(possible),
                   quiz_points=_score_text(sum(q["points"] for q in possible)))
        ctx.update(waiting=_ungraded(db, [item.id]).get(item.id, 0))
        # One level's worth (_one_level): a student is given one level's tests.
        given = _one_level(tests)
        # `tests` stays EVERY test: Check all runs it (the page's `tests`), and
        # the server keeps each student's own level's. Handing the page one
        # level's here (Dec 2026) ran only Easy's on everyone, and every
        # Medium and Master student's Check all came back 0.
        ctx.update(tests=tests, given_count=len(given), test_errors=test_errors,
                   tests_points=_score_text(sum(t["points"] for t in given if t.get("part") != "bonus")),
                   bonus_points=_score_text(sum(t["points"] for t in given if t.get("part") == "bonus")))
        # What the questions and tests are worth together: Out of is filled
        # with it while it is empty, because both are added to the score the
        # teacher gives, so Out of has to count them — and adding them up by
        # hand was a step teachers missed. Rounded up: Out of is whole.
        ctx.update(points_auto=math.ceil(sum(q["points"] for q in possible)
                                         + sum(t["points"] for t in given if t.get("part") != "bonus")
                                         + lab_points))
        ctx.update(assignment=item, handed_in=handed_in, not_yet=not_yet,
                   share_url=url_for("open_assignment", slug=item.slug,
                                     _external=True, _scheme=_scheme()))
        # The notes, to edit right here (save_assignment_notes): the whole
        # file, answer keys and all — this page is the teacher's.
        ctx.update(notes=item.file_map().get(_notes_name(item), ""), notes_name=_notes_name(item))
        # Its tutorial, from the library — the only place notes are edited.
        # Notes from before the library are taken into it first, so every
        # assignment that has notes shows the tutorial they are.
        library.import_existing(db, user)
        db.refresh(item)
        ctx.update(library.tutorial_box(db, user, item))
        lib_deck = library.deck_of(db, item)
        ctx.update(deck=_deck_of(db, item),
                   # Edit teacher slides: the library's PresMaker, for a deck
                   # the library holds (one only in teacher_decks has none).
                   deck_edit=url_for("library.library_edit_page", slug=lib_deck.slug) if lib_deck else "")
        return render_template("teacher_assignment.html", **ctx)
    finally:
        db.close()


# --------------------------------------------------------------------------
# The teacher's own slides
#
# A teacher presents from HTML decks they make elsewhere — slides, a name
# picker, a scoreboard, all in one file. Uploaded on the assignment's page,
# kept in teacher_decks, opened from a link at its top in a new tab.
#
# ONLY THE TEACHER WHO SET THE ASSIGNMENT CAN OPEN IT. The file is served
# from this site as it was uploaded, scripts and all, so it runs with that
# teacher's sign-in — which is why it is never shown to anyone else: a
# deck reaching a student's browser would be a teacher's script running as
# the student. It is not sandboxed the way /img is, because a sandboxed page
# has no localStorage, and the decks keep their class list and scores
# there: sandboxed, the roster would quietly be empty on every opening.
# Show to class doesn't change this: students get a slide written out from the
# teacher's screen, never this file (live_deck_push, deck_show.js).
# --------------------------------------------------------------------------

#: A deck with pictures inlined in it can be a few MB; the one this was
#: built for is 36 KB.
DECK_MAX_BYTES = 8_000_000


@app.get("/teacher/<slug>/slides")
def teacher_deck(slug):
    db = SessionLocal()
    try:
        user, bounce = _require_teacher(db)
        if bounce:
            return bounce
        item = db.query(accounts.Assignment).filter(accounts.Assignment.slug == slug, accounts.Assignment.app.in_(EDITOR_IDES)).first()
        if item is None or item.teacher_id != user.id:
            abort(404)
        library.import_existing(db, user)
        db.refresh(item)
        deck = _deck_of(db, item)
        if deck is None:
            abort(404)
        if request.args.get("download"):
            # The file back, to keep or change and upload again. Named as it
            # was uploaded; a name without .html would open as nothing.
            name = deck.name if re.search(r"\.html?$", deck.name, re.I) else deck.name + ".html"
            return send_file(io.BytesIO(deck.html.encode("utf-8")), mimetype="text/html",
                             as_attachment=True, download_name=name, max_age=0)
        # The same address serves whatever was uploaded last; a replaced deck
        # not coming back from the cache is _no_store_signed_in's doing.
        page = deck.html
        # Labs are never live (_assignment_for), so they have no class to show.
        if request.args.get("show") and not _own_page(item):
            page = _with_deck_show(page, _lesson_for(db, user, item))
        resp = Response(page, mimetype="text/html")
        resp.headers["X-Content-Type-Options"] = "nosniff"
        # Opened in its own tab, never framed by another site.
        resp.headers["Content-Security-Policy"] = "frame-ancestors 'self'"
        return resp
    finally:
        db.close()


@app.post("/api/assignment/<slug>/slides")
def upload_teacher_deck(slug):
    """Upload the teacher's slides, replacing any already there.

    The file comes base64 in JSON, never as a plain form upload. Render's
    firewall answers a request body full of <script> with its own 403 page,
    the app never sees the request, and the page can only say it couldn't
    reach the server (it happened to FlaskIDE's saves). Every deck is full
    of <script>, so a plain upload would be the one most likely blocked.
    """
    db = SessionLocal()
    try:
        user, item, bounce = _own_assignment(db, slug)
        if bounce:
            return bounce
        body = request.get_json(silent=True) or {}
        name = clean(body.get("name") or "", 200) or "slides.html"
        try:
            data = base64.b64decode(body.get("data") or "", validate=True)
        except (ValueError, TypeError):
            return jsonify(error="That file didn't arrive whole. Try again."), 400
        if not data:
            return jsonify(error="That file is empty."), 400
        if len(data) > DECK_MAX_BYTES:
            return jsonify(error="That file is too big (8 MB at most)."), 413
        try:
            html = data.decode("utf-8-sig")
        except UnicodeDecodeError:
            return jsonify(error="That isn't an HTML file."), 400
        # A PDF or a .pptx picked by mistake would otherwise be saved and
        # open as a page of nonsense. Anything that starts like HTML is
        # taken as the teacher made it.
        if not re.match(r"\s*(<!--.*?-->\s*)*<(!doctype\s+html|html|head|body)\b",
                        html[:20000], re.I | re.S):
            return jsonify(error="That isn't an HTML file."), 400
        # Into the library (library.py): its deck replaced, or a new one
        # made and linked. teacher_decks is only read, for decks from before.
        library.import_existing(db, user)
        db.refresh(item)
        deck = library.set_deck(db, item, name, html)
        return jsonify(ok=True, name=deck.title,
                       url=url_for("teacher_deck", slug=item.slug),
                       edit=url_for("library.library_edit_page", slug=deck.slug))
    finally:
        db.close()


# --------------------------------------------------------------------------
# Google Classroom
#
# A teacher connects their Classroom once, from the dashboard, so PyIDE can
# later post an assignment there and send grades back. Teachers only:
# students never see a Classroom permission, and their sign-in stays the
# plain openid/email/profile it has always been.
#
# THIS IS ITS OWN OAUTH FLOW, NOT AUTHLIB'S. Sign-in asks for three harmless
# scopes from everyone; this asks for Classroom ones, from one person, with
# offline access so grades can be sent later without them present. Folding
# it into /auth/callback would put the Classroom consent screen in front of
# every student who signed in, or need a flag in the session to tell the two
# apart — and a stale flag would be a student account wired to Classroom.
#
# THE APP IS NOT VERIFIED BY GOOGLE, deliberately: verification needs a
# domain of our own, and this one is Render's. The teacher sees "Google
# hasn't verified this app" once, and clicks Advanced → Go to PyIDE. The
# scopes are "sensitive", not "restricted", so that is all it costs. If a
# school's admin blocks unverified apps, Google says so on its own page and
# sends the teacher back here with error=admin_policy_enforced, which
# /classroom/callback turns into a sentence about whom to ask.
#
# Every call to Google goes through _google_post or _google_get, so the tests
# replace those two and never touch the network.
# --------------------------------------------------------------------------

GOOGLE_AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth"
GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token"
GOOGLE_REVOKE_URL = "https://oauth2.googleapis.com/revoke"
GOOGLE_USERINFO_URL = "https://openidconnect.googleapis.com/v1/userinfo"
CLASSROOM_API = "https://classroom.googleapis.com/v1"

#: Asked for all at once, though listing classes needs only the first, so
#: the teacher sees one consent screen and not another each time a feature
#: arrives. Posting work and grading it needs coursework.students; matching a
#: PyIDE student to a Classroom one by email needs rosters and profile.emails.
#: openid and email are there to learn WHICH Google account granted it.
CLASSROOM_SCOPES = [
    "openid",
    "email",
    "https://www.googleapis.com/auth/classroom.courses.readonly",
    "https://www.googleapis.com/auth/classroom.coursework.students",
    "https://www.googleapis.com/auth/classroom.rosters.readonly",
    "https://www.googleapis.com/auth/classroom.profile.emails",
]

#: Asked for, but not required. Topics only fill the dropdown when posting;
#: without them an assignment posts with no topic, exactly as it did before
#: topics existed here. So a teacher who unticks this one on Google's screen
#: still connects, and a connection made before it was asked for still
#: posts and syncs — the dropdown just says how to turn topics on.
CLASSROOM_OPTIONAL_SCOPES = [
    "https://www.googleapis.com/auth/classroom.topics.readonly",
]


def classroom_configured():
    """Read at request time, not import, like nothing else here needs to be:
    the tests switch it on after app.py has loaded without authlib."""
    return bool(os.environ.get("GOOGLE_CLIENT_ID")
                and os.environ.get("GOOGLE_CLIENT_SECRET"))


def _google_post(url, data):
    """POST a form to Google. Returns (status, json). Never raises."""
    import requests
    try:
        r = requests.post(url, data=data, timeout=15)
        try:
            return r.status_code, r.json()
        except ValueError:
            return r.status_code, {}
    except Exception:
        return 0, {}


def _google_get(url, access_token, params=None):
    """GET from a Google API as the teacher. Returns (status, json)."""
    import requests
    try:
        r = requests.get(url, params=params or {}, timeout=15,
                         headers={"Authorization": "Bearer " + access_token})
        try:
            return r.status_code, r.json()
        except ValueError:
            return r.status_code, {}
    except Exception:
        return 0, {}


def _google_api(method, url, access_token, body=None, params=None):
    """Any other call to a Google API as the teacher: JSON in, (status, json)
    out. Never raises. The third and last door to Google, replaced in tests
    with the other two."""
    import requests
    try:
        r = requests.request(method, url, json=body, params=params or {},
                             timeout=20,
                             headers={"Authorization": "Bearer " + access_token})
        try:
            return r.status_code, r.json()
        except ValueError:
            return r.status_code, {}
    except Exception:
        return 0, {}


def _google_message(data, fallback):
    """Google's own explanation from an error reply, for the teacher only."""
    err = data.get("error") if isinstance(data, dict) else None
    if isinstance(err, dict) and err.get("message"):
        return err["message"]
    return fallback


def _google_list(url, access_token, key, params=None):
    """Every page of a Classroom list. (items, status): status is that of the
    first page that failed, or 200. A class is rarely over a hundred, but a
    second page silently dropped would be students silently left ungraded."""
    items, token, params = [], None, dict(params or {}, pageSize=100)
    for _ in range(50):
        if token:
            params["pageToken"] = token
        status, data = _google_get(url, access_token, params)
        if status != 200:
            return items, status
        items.extend(data.get(key, []))
        token = data.get("nextPageToken")
        if not token:
            break
    return items, 200


def _token_box():
    """Encrypts stored refresh tokens. The key is derived from SECRET_KEY,
    which is in Render's environment and not the database — see
    ClassroomLink in accounts.py for what that buys and what it costs."""
    import base64
    import hashlib
    from cryptography.fernet import Fernet
    digest = hashlib.sha256(("classroom-token:" + app.secret_key).encode()).digest()
    return Fernet(base64.urlsafe_b64encode(digest))


def _classroom_link(db, user):
    return db.query(accounts.ClassroomLink).filter_by(
        user_id=user.id, app=APP_NAME).first()


def _classroom_token(db, user):
    """A fresh access token for this teacher, or (None, why).

    A refresh token Google no longer honours — the teacher revoked it in
    their Google account, or an admin did — is DELETED here, so the dashboard
    goes back to offering Connect instead of failing the same way forever.
    One that can no longer be decrypted (SECRET_KEY changed) goes the same
    way, for the same reason.
    """
    link = _classroom_link(db, user)
    if link is None:
        return None, "not connected"
    try:
        refresh = _token_box().decrypt(link.refresh_token.encode()).decode()
    except Exception:
        db.delete(link)
        db.commit()
        return None, "Your Classroom connection needs renewing. Connect it again."
    status, data = _google_post(GOOGLE_TOKEN_URL, {
        "client_id": os.environ.get("GOOGLE_CLIENT_ID", ""),
        "client_secret": os.environ.get("GOOGLE_CLIENT_SECRET", ""),
        "refresh_token": refresh,
        "grant_type": "refresh_token",
    })
    if status == 200 and data.get("access_token"):
        return data["access_token"], ""
    if data.get("error") == "invalid_grant":
        db.delete(link)
        db.commit()
        return None, ("Google no longer accepts the Online IDE's connection to your "
                      "Classroom. Connect it again.")
    return None, "Couldn't reach Google just now. Try again in a moment."


def _require_classroom_teacher(db):
    """(user, None) for a teacher on a site with Google configured, else
    (None, response)."""
    if not classroom_configured():
        abort(404)
    user = current_user(db)
    if user is None:
        return None, redirect(url_for("login", next=url_for("teacher_home")))
    if not accounts.is_teacher(user.email):
        abort(404)
    return user, None


@app.get("/classroom/connect")
def classroom_connect():
    db = SessionLocal()
    try:
        user, bounce = _require_classroom_teacher(db)
        if bounce:
            return bounce
        # Ties Google's reply to this browser's request. Without it, a link
        # crafted by anyone could finish a connect flow in a teacher's
        # session with the attacker's own Google account.
        state = secrets.token_urlsafe(24)
        session["classroom_state"] = state
        from urllib.parse import urlencode
        return redirect(GOOGLE_AUTH_URL + "?" + urlencode({
            "client_id": os.environ.get("GOOGLE_CLIENT_ID", ""),
            "redirect_uri": url_for("classroom_callback", _external=True,
                                    _scheme=_scheme()),
            "response_type": "code",
            "scope": " ".join(CLASSROOM_SCOPES + CLASSROOM_OPTIONAL_SCOPES),
            # offline: a refresh token, so grades can go later. consent: ask
            # every time, because Google only hands out a refresh token on a
            # consent screen, and a reconnect without one would store nothing.
            "access_type": "offline",
            "prompt": "consent",
            "include_granted_scopes": "true",
            # The account picker opens on the school address they signed in
            # with, not whichever Google account the browser last used.
            "login_hint": user.email,
            "state": state,
        }))
    finally:
        db.close()


#: What Google's ?error= means, in words a teacher can act on.
CLASSROOM_ERRORS = {
    "access_denied": "You didn't allow the Online IDE to use your Classroom, so "
                     "nothing was connected.",
    "admin_policy_enforced": "Your school's Google admin doesn't allow this "
                             "app to use Google Classroom. Ask your IT "
                             "department to allow it.",
}


def _classroom_problem(reason, status=400):
    return render_template("signin_problem.html", reason=reason,
                           classroom=True), status


@app.get("/classroom/callback")
def classroom_callback():
    db = SessionLocal()
    try:
        user, bounce = _require_classroom_teacher(db)
        if bounce:
            return bounce
        expected = session.pop("classroom_state", None)
        if not expected or request.args.get("state") != expected:
            return _classroom_problem("That Classroom connection didn't come "
                                      "from this page. Start it again from "
                                      "your dashboard.")
        error = request.args.get("error")
        if error:
            return _classroom_problem(CLASSROOM_ERRORS.get(
                error, "Google didn't connect your Classroom (%s)." % error))

        status, data = _google_post(GOOGLE_TOKEN_URL, {
            "code": request.args.get("code", ""),
            "client_id": os.environ.get("GOOGLE_CLIENT_ID", ""),
            "client_secret": os.environ.get("GOOGLE_CLIENT_SECRET", ""),
            "redirect_uri": url_for("classroom_callback", _external=True,
                                    _scheme=_scheme()),
            "grant_type": "authorization_code",
        })
        access, refresh = data.get("access_token"), data.get("refresh_token")
        if status != 200 or not access or not refresh:
            return _classroom_problem("Google didn't finish connecting your "
                                      "Classroom. Try again.")

        def give_back():
            _google_post(GOOGLE_REVOKE_URL, {"token": refresh})

        # Google's consent screen has a tick box per permission, and a
        # teacher can untick some. Storing a half-granted token would fail
        # later, at the moment grades are sent, with an error nobody could
        # trace back to this screen. So it is refused now, and said why.
        granted = set((data.get("scope") or "").split())
        missing = [s for s in CLASSROOM_SCOPES if s.startswith("https://")
                   and s not in granted]
        if missing:
            give_back()
            return _classroom_problem(
                "The Online IDE needs every Classroom permission on that screen to "
                "post assignments and send grades. Connect again and leave "
                "all the boxes ticked.")

        # The school account, not a personal one picked by mistake from the
        # account chooser: grades must go to the classes this teacher signed
        # in to PyIDE as the teacher of.
        status, info = _google_get(GOOGLE_USERINFO_URL, access)
        google_email = (info.get("email") or "").strip()
        if status != 200 or google_email.lower() != user.email.lower():
            give_back()
            return _classroom_problem(
                "You connected %s, but you're signed in to the Online IDE as %s. "
                "Connect again and choose %s."
                % (google_email or "a different Google account", user.email,
                   user.email))

        link = _classroom_link(db, user)
        if link is None:
            link = accounts.ClassroomLink(user_id=user.id, app=APP_NAME,
                                          refresh_token="")
            db.add(link)
        link.refresh_token = _token_box().encrypt(refresh.encode()).decode()
        link.google_email = google_email
        link.connected_at = accounts.now()
        db.commit()
        return redirect(url_for("teacher_home", classroom="connected"))
    finally:
        db.close()


@app.post("/classroom/disconnect")
def classroom_disconnect():
    db = SessionLocal()
    try:
        user, bounce = _require_classroom_teacher(db)
        if bounce:
            return bounce
        link = _classroom_link(db, user)
        if link is not None:
            # Revoked at Google as well as forgotten here, so disconnecting
            # really does withdraw the permission rather than just hiding it.
            try:
                refresh = _token_box().decrypt(link.refresh_token.encode()).decode()
                _google_post(GOOGLE_REVOKE_URL, {"token": refresh})
            except Exception:
                pass
            db.delete(link)
            db.commit()
        return redirect(url_for("teacher_home"))
    finally:
        db.close()


@app.get("/api/classroom/courses")
def classroom_courses():
    """The teacher's active classes. Fetched by the dashboard after it has
    loaded, so a slow or unreachable Google never holds the page up."""
    db = SessionLocal()
    try:
        if not classroom_configured():
            abort(404)
        user = current_user(db)
        if user is None or not accounts.is_teacher(user.email):
            return jsonify(error="Only a teacher can do that."), 403
        access, why = _classroom_token(db, user)
        if access is None:
            return jsonify(error=why, connected=_classroom_link(db, user) is not None), 409
        status, data = _google_get(CLASSROOM_API + "/courses", access, {
            "teacherId": "me", "courseStates": "ACTIVE", "pageSize": 100})
        if status != 200:
            # Google's own words, shown to the teacher only. The likeliest
            # one is "Classroom API has not been used in project … or it is
            # disabled", which is a switch in the Cloud console — and saying
            # so beats any paraphrase of it.
            message = ((data.get("error") or {}).get("message")
                       if isinstance(data.get("error"), dict) else "")
            return jsonify(error=message or "Google wouldn't list your classes."), 502
        return jsonify(courses=[{
            "id": c.get("id", ""),
            "name": c.get("name", ""),
            "section": c.get("section", ""),
            "url": c.get("alternateLink", ""),
        } for c in data.get("courses", [])])
    finally:
        db.close()


@app.get("/api/classroom/courses/<course_id>/topics")
def classroom_topics(course_id):
    """One class's topics, for the dropdown that appears once a class is
    chosen. `reconnect` when Google refuses for want of the topics
    permission — a connection made before it was asked for, or with its box
    unticked — so the page can say what to do instead of showing nothing."""
    db = SessionLocal()
    try:
        if not classroom_configured():
            abort(404)
        user = current_user(db)
        if user is None or not accounts.is_teacher(user.email):
            return jsonify(error="Only a teacher can do that."), 403
        if not re.fullmatch(r"[0-9]{1,30}", course_id or ""):
            return jsonify(error="No such class."), 400
        access, why = _classroom_token(db, user)
        if access is None:
            return jsonify(error=why), 409
        topics, status = _google_list(
            "%s/courses/%s/topics" % (CLASSROOM_API, course_id), access, "topic")
        if status == 403:
            return jsonify(topics=[], reconnect=True,
                           connect_url=url_for("classroom_connect"))
        if status != 200:
            return jsonify(error="Google wouldn't list that class's topics."), 502
        return jsonify(topics=[{"id": str(t.get("topicId", "")),
                                "name": t.get("name", "")} for t in topics
                               if t.get("topicId")])
    finally:
        db.close()


@app.post("/api/assignment/<slug>/classroom/post")
def classroom_post(slug):
    """Create this assignment in one of the teacher's Classroom classes.

    Google only lets an app grade coursework the app created, so this is not
    a convenience: without it, Sync has nothing it is allowed to write to.
    The Classroom assignment carries the /a/<slug> link, so a student opens
    it from Classroom and lands in their own copy, as from any handout link.

    Once per CLASS, and as many classes as do the work: Period 4 and Period 7
    on the same link each get their own Classroom assignment, which is what
    lets each period's grades go to that period. A second post to the same
    class is refused — the class would see two of everything.

    `draft` posts it as a Classroom draft: the link exists in PyIDE now, and
    the teacher assigns it from Classroom whenever they're ready. Assigning
    it there does not change whose it is — Google still counts it as this
    app's, so Sync can grade it afterwards. A page from before the box
    existed sends no `draft`, and gets what it always got: published.

    `topic` is a topic id from that class (classroom_topics), or nothing
    for none. Google refuses one that is not the class's, and says so.

    `link` is which link the class is given: "assignment" (the default, and
    what a page from before the choice gets) or "live", the lesson's link
    from the assignment page (_lesson_for), for work done in a live lesson.
    Either way it is this assignment's: work turned in from the lesson goes
    to the assignment, so Sync grades it the same.

    `due` is when it is due, as UTC "YYYY-MM-DDTHH:MM", or nothing for no
    due date. The page turns the teacher's own date and time into UTC,
    because Classroom's dueDate/dueTime are UTC and only the browser knows
    which clock the teacher meant: 11:59 PM in Pennsylvania is the next day
    in UTC, and sending the date as typed would put it due a day early.
    """
    db = SessionLocal()
    try:
        user, item, bounce = _own_assignment(db, slug)
        if bounce:
            return bounce
        if not item.out_of:
            return jsonify(error="Set what it's out of first — Classroom only "
                                 "takes grades on work with points."), 400
        asked = request.get_json(silent=True) or {}
        course_id = str(asked.get("course") or "")
        if not re.fullmatch(r"[0-9]{1,30}", course_id):
            return jsonify(error="Choose a class."), 400
        topic = str(asked.get("topic") or "")
        if topic and not re.fullmatch(r"[0-9A-Za-z_-]{1,40}", topic):
            return jsonify(error="That isn't one of the class's topics."), 400
        due, problem = _due_for_classroom(asked.get("due"))
        if problem:
            return jsonify(error=problem), 400
        access, why = _classroom_token(db, user)
        if access is None:
            return jsonify(error=why), 409
        # Already posted there — unless the Classroom assignment has since been
        # deleted in Classroom, which is the usual reason to post again. Then
        # the old record is forgotten and this posts fresh, rather than refusing
        # with "already posted" about something that no longer exists.
        already = [p for p in _posts(db, item) if p.course_id == course_id]
        if already:
            status, _ = _google_get("%s/courses/%s/courseWork/%s" % (
                CLASSROOM_API, course_id, already[0].work_id), access)
            if status != 404:
                return jsonify(error="It's already posted to %s. If you deleted it "
                                     "in Classroom, use Unlink first."
                               % (already[0].course_name or "that class")), 409
            _forget_post(db, item, already[0])

        # Asked of Google rather than trusted from the page: the class's name
        # for the dashboard, and proof that this teacher teaches it.
        status, course = _google_get("%s/courses/%s" % (CLASSROOM_API, course_id),
                                     access)
        if status != 200:
            return jsonify(error=_google_message(course, "Google couldn't find "
                                                 "that class.")), 502

        # A lab has no live link: it always posts its own page.
        live = asked.get("link") == "live" and not _own_page(item)
        if live:
            link = url_for("live_page", code=_lesson_for(db, user, item).code,
                           _external=True, _scheme=_scheme())
            how = ("Open it to follow the lesson live in %s, and sign in with "
                   "your school account. Press Turn in there when you're done.")
        else:
            link = url_for("open_assignment", slug=item.slug, _external=True,
                           _scheme=_scheme())
            how = ("Open it in %s and sign in with your school account. "
                   "Press Turn in there when you're done.")
        status, work = _google_api(
            "POST", "%s/courses/%s/courseWork" % (CLASSROOM_API, course_id), access,
            body={
                "title": item.title,
                "description": how % "the Online IDE",
                "materials": [{"link": {"url": link}}],
                "workType": "ASSIGNMENT",
                "state": "DRAFT" if asked.get("draft") is True else "PUBLISHED",
                "maxPoints": item.out_of,
                **({"topicId": topic} if topic else {}),
                **due,
            })
        if status != 200 or not work.get("id"):
            return jsonify(error=_google_message(work, "Google wouldn't create "
                                                 "the assignment.")), 502

        post = accounts.ClassroomPost(
            assignment_id=item.id, course_id=course_id,
            course_name=(course.get("name") or "")[:200],
            work_id=str(work["id"])[:32],
            url=(work.get("alternateLink") or "")[:300])
        db.add(post)
        item.updated_at = accounts.now()
        db.commit()
        return jsonify(ok=True, course=post.course_name, url=post.url,
                       draft=asked.get("draft") is True,
                       link="live" if live else "assignment", topic=topic,
                       due=bool(due))
    finally:
        db.close()


def _due_for_classroom(asked):
    """({dueDate, dueTime} for a courseWork body, or {} for none; problem).

    Classroom wants both or neither — a dueDate alone is refused — so the
    page always sends a time, 11:59 PM unless the teacher picked another.
    A date already past is allowed: the teacher posts last week's work to
    Classroom to send its grades, and refusing it here locked them out."""
    if not asked:
        return {}, None
    try:
        when = datetime.strptime(str(asked), "%Y-%m-%dT%H:%M").replace(
            tzinfo=timezone.utc)
    except ValueError:
        return {}, "That due date isn't a date."
    return {"dueDate": {"year": when.year, "month": when.month, "day": when.day},
            "dueTime": {"hours": when.hour, "minutes": when.minute}}, None


def _forget_post(db, item, post):
    """Stop treating `post` as where this assignment's grades go.

    Only the record here goes: the assignment, its code and notes, every
    student's work and score stay, and nothing in Google Classroom is
    touched. Every score is marked not yet in Classroom, because the
    "✓ in Classroom" it had meant the coursework just forgotten — and a
    re-post to the same class is new coursework, which has none of them.
    The next Sync sends them all again; a class still posted gets the same
    numbers it already has, which changes nothing there."""
    db.delete(post)
    (db.query(accounts.Submission).filter_by(assignment_id=item.id)
       .update({"score_synced": None}, synchronize_session=False))
    item.updated_at = accounts.now()        # a change in Classroom standing
    db.commit()


def _class_lists(db, item, access):
    """Ask Classroom, for every class this assignment was posted to, who is in
    it and which Classroom submission is theirs.

    Returns (classes, gone, drafts, error). `classes` is a list of
    (post, {email: classroom submission id or None}), in posting order.
    `gone` names classes whose Classroom assignment was deleted there; their
    posts are forgotten here, so the page offers Post again rather than
    failing that way on every press. `drafts` holds the posts that are still
    a draft in Classroom — posted ahead of time and not assigned yet. Their
    roster is still listed, so the period tabs work, but every submission id
    is None: a draft has no submissions to grade, and a student in one is
    waiting on the teacher, not missing from the class. `error` is set when
    Google would not answer at all, and then nothing else should be trusted.

    The state is asked of Google every time rather than remembered, because
    the teacher assigns a draft in Classroom and nothing tells us when.
    """
    classes, gone, drafts = [], [], set()
    for post in _posts(db, item):
        base = "%s/courses/%s" % (CLASSROOM_API, post.course_id)
        status, work = _google_get("%s/courseWork/%s" % (base, post.work_id), access)
        if status == 404:
            gone.append(post.course_name or "a class")
            _forget_post(db, item, post)
            continue
        if status != 200:
            return [], [], set(), ("Google wouldn't say how the assignment "
                                   "stands in %s." % (post.course_name or "a class"))
        roster, status = _google_list(base + "/students", access, "students")
        if status != 200:
            return [], [], set(), ("Google wouldn't list the students in %s."
                                   % (post.course_name or "a class"))
        # A scheduled post is a DRAFT too until its time comes, which is what
        # we want: there is nothing to grade in either.
        if work.get("state") == "DRAFT":
            drafts.add(post.id)
            subs = []
        else:
            subs, status = _google_list(
                "%s/courseWork/%s/studentSubmissions" % (base, post.work_id),
                access, "studentSubmissions")
            if status != 200:
                return [], [], set(), ("Google wouldn't list the submissions in %s."
                                       % (post.course_name or "a class"))
        by_user = {s.get("userId"): s.get("id") for s in subs}
        emails = {}
        for st in roster:
            email = ((st.get("profile") or {}).get("emailAddress") or "").lower()
            if email:
                emails[email] = by_user.get(st.get("userId"))
        classes.append((post, emails))
    return classes, gone, drafts, ""


@app.post("/api/assignment/<slug>/classroom/unlink")
def classroom_unlink(slug):
    """Forget one class this assignment was posted to (_forget_post): for a
    Classroom assignment deleted, or no longer wanted, in Classroom. The
    assignment itself, and everything students did, is untouched, so it
    can be posted to that class again, or to another."""
    db = SessionLocal()
    try:
        user, item, bounce = _own_assignment(db, slug)
        if bounce:
            return bounce
        try:
            post_id = int((request.get_json(silent=True) or {}).get("post"))
        except (TypeError, ValueError):
            return jsonify(error="No such class."), 404
        post = db.query(accounts.ClassroomPost).filter_by(
            id=post_id, assignment_id=item.id).first()
        if post is None:
            return jsonify(error="No such class."), 404
        name = post.course_name or "that class"
        _forget_post(db, item, post)
        return jsonify(ok=True, course=name, left=len(_posts(db, item)))
    finally:
        db.close()


def _post_state(work):
    """"draft", "scheduled" or "posted", from Google's courseWork. A scheduled
    post is a DRAFT with a scheduledTime: Google assigns it at that time."""
    if work.get("state") != "DRAFT":
        return "posted"
    return "scheduled" if work.get("scheduledTime") else "draft"


@app.get("/api/assignment/<slug>/classroom/states")
def classroom_states(slug):
    """Whether each class's Classroom assignment is still a draft, so the
    page can offer Post now beside it. Asked of Google every time, like
    _class_lists, because the teacher may assign it in Classroom and
    nothing tells us. Fetched after the page loads, for the same reason
    as classroom_periods: Google is slow."""
    db = SessionLocal()
    try:
        user, item, bounce = _own_assignment(db, slug)
        if bounce:
            return bounce
        if not _posts(db, item):
            return jsonify(states=[], gone=[])
        access, why = _classroom_token(db, user)
        if access is None:
            return jsonify(error=why), 409
        states, gone = [], []
        for post in _posts(db, item):
            status, work = _google_get("%s/courses/%s/courseWork/%s" % (
                CLASSROOM_API, post.course_id, post.work_id), access)
            if status == 404:
                gone.append(post.course_name or "a class")
                _forget_post(db, item, post)
                continue
            if status != 200:
                # Said, not skipped: a class showing nothing at all reads as
                # "assigned" to the teacher, and that is exactly what we
                # don't know. Google's reason goes with it.
                states.append({"id": post.id, "state": "unknown",
                               "why": _google_message(work, "Google didn't answer.")})
                continue
            states.append({"id": post.id, "state": _post_state(work)})
        return jsonify(states=states, gone=gone)
    finally:
        db.close()


@app.post("/api/assignment/<slug>/classroom/publish")
def classroom_publish(slug):
    """Assign a class's Classroom draft now: Post now on the assignment page.

    ONE WAY ONLY. Google lets an app move its own coursework from DRAFT to
    PUBLISHED and refuses the reverse to everyone, so there is no "back to
    draft" here to offer. It works at all only because PyIDE created the
    coursework (classroom_post) — Google refuses any app's edits to
    coursework another made, which is the same rule Sync lives by.

    A scheduled post is a DRAFT with a time on it; this assigns it now
    rather than at that time, and the page says so before asking.
    """
    db = SessionLocal()
    try:
        user, item, bounce = _own_assignment(db, slug)
        if bounce:
            return bounce
        try:
            post_id = int((request.get_json(silent=True) or {}).get("post"))
        except (TypeError, ValueError):
            return jsonify(error="No such class."), 404
        post = db.query(accounts.ClassroomPost).filter_by(
            id=post_id, assignment_id=item.id).first()
        if post is None:
            return jsonify(error="No such class."), 404
        name = post.course_name or "that class"
        access, why = _classroom_token(db, user)
        if access is None:
            return jsonify(error=why), 409
        url = "%s/courses/%s/courseWork/%s" % (CLASSROOM_API, post.course_id,
                                              post.work_id)
        status, work = _google_get(url, access)
        if status == 404:
            _forget_post(db, item, post)
            return jsonify(error="It was deleted in Google Classroom, so the Online IDE "
                                 "has forgotten %s. Post it again if you want it "
                                 "there." % name, gone=True), 409
        if status != 200:
            return jsonify(error=_google_message(work, "Google wouldn't say how "
                                                 "the assignment stands.")), 502
        # Already assigned — in Classroom, or by another tab. Nothing to do,
        # and saying it worked is the truth.
        if work.get("state") != "DRAFT":
            return jsonify(ok=True, course=name, already=True)
        status, work = _google_api("PATCH", url, access,
                                   body={"state": "PUBLISHED"},
                                   params={"updateMask": "state"})
        if status != 200:
            return jsonify(error=_google_message(work, "Google wouldn't assign "
                                                 "it.")), 502
        item.updated_at = accounts.now()
        db.commit()
        return jsonify(ok=True, course=name, already=False)
    finally:
        db.close()


@app.get("/api/assignment/<slug>/classroom/periods")
def classroom_periods(slug):
    """Which posted class each student is in, so the results page can show
    Period 4 and Period 7 apart. Fetched by the page after it loads: Google
    is slow by page-load standards, and a page that waited on it would be a
    page that sometimes never arrived."""
    db = SessionLocal()
    try:
        user, item, bounce = _own_assignment(db, slug)
        if bounce:
            return bounce
        if not _posts(db, item):
            return jsonify(classes=[], by_student={})
        access, why = _classroom_token(db, user)
        if access is None:
            return jsonify(error=why), 409
        classes, gone, _, error = _class_lists(db, item, access)
        if error:
            return jsonify(error=error), 502
        rows = (db.query(accounts.Submission, accounts.User)
                  .join(accounts.User, accounts.Submission.student_id == accounts.User.id)
                  .filter(accounts.Submission.assignment_id == item.id).all())
        by_student = {}
        for sub, student in rows:
            for post, emails in classes:
                if student.email.lower() in emails:
                    by_student[sub.id] = post.id
                    break
        return jsonify(classes=[{"id": p.id, "name": p.course_name or "A class"}
                                for p, _ in classes],
                       by_student=by_student, gone=gone)
    finally:
        db.close()


@app.post("/api/assignment/<slug>/classroom/sync")
def classroom_sync(slug):
    """Send every score to Classroom as a DRAFT grade, each to the class the
    student is in.

    Draft, not assigned: the teacher still sees them in Classroom before the
    class does, and returns them there. A PyIDE student is matched to a
    Classroom one by email, which is why the school account matters — a
    student who did the work signed in as someone else cannot be matched,
    and is named in the reply rather than skipped in silence.
    """
    db = SessionLocal()
    try:
        user, item, bounce = _own_assignment(db, slug)
        if bounce:
            return bounce
        if not _posts(db, item):
            return jsonify(error="Post it to Google Classroom first."), 400
        access, why = _classroom_token(db, user)
        if access is None:
            return jsonify(error=why), 409
        classes, gone, drafts, error = _class_lists(db, item, access)
        if error:
            return jsonify(error=error), 502
        if not classes:
            return jsonify(error="That assignment is gone from Google Classroom "
                                 "(%s). Post it again." % ", ".join(gone),
                           gone=True), 409

        rows = (db.query(accounts.Submission, accounts.User)
                  .join(accounts.User, accounts.Submission.student_id == accounts.User.id)
                  .filter(accounts.Submission.assignment_id == item.id).all())
        sent, unmatched, failed = 0, [], []
        waiting = [p.course_name or "a class" for p, _ in classes if p.id in drafts]
        # What goes across is the score PLUS the questions' points, and a
        # student with no score yet but answers given still has a grade.
        earned = _earned(db, item.id)
        totals = {sub.id: _total(sub.score, earned.get(sub.student_id))
                  for sub, _ in rows}
        for sub, student in rows:
            if totals[sub.id] is None:
                continue
            target, held = None, False
            for post, emails in classes:
                email = student.email.lower()
                if post.id in drafts and email in emails:
                    held = True      # named once, by class, in `waiting`
                    break
                cid = emails.get(email)
                if cid:
                    target = (post, cid)
                    break
            if held:
                continue
            if target is None:
                unmatched.append(student.display_name() or student.email)
                continue
            post, cid = target
            status, data = _google_api(
                "PATCH", "%s/courses/%s/courseWork/%s/studentSubmissions/%s" % (
                    CLASSROOM_API, post.course_id, post.work_id, cid),
                access, body={"draftGrade": totals[sub.id]},
                params={"updateMask": "draftGrade"})
            if status == 200:
                sub.score_synced = totals[sub.id]
                sent += 1
            else:
                failed.append("%s (%s)" % (student.display_name() or student.email,
                                           _google_message(data, "refused")))
        db.commit()
        return jsonify(ok=True, sent=sent, unmatched=unmatched, failed=failed,
                       gone=gone, waiting=waiting, synced=[s.id for s, _ in rows
                               if _is_synced(s, totals[s.id])])
    finally:
        db.close()


# --------------------------------------------------------------------------
# Skyward
#
# Skyward's gradebook takes scores from a file: Assignment Import, template
# "Import Scores and Create Assignments", seven columns and no header row —
#
#     last name, first name, assignment, due date (MMDDYYYY), category,
#     max score, score
#
# It matches a student on the two names alone, against the class picked on
# its own import screen. A row it can't match is refused on its own ("Unable
# to find a matching student") and the rest still go in, which is what makes
# a guessed name safe to send: the worst case is one student left for the
# teacher to type, named in Skyward's preview before anything is saved.
# --------------------------------------------------------------------------

#: Skyward's grade categories, as the teacher's gradebook has them: the code
#: that goes in the file, and what the drop-down on the assignment page says
#: (Nov 2026, the teacher's list). A code Skyward doesn't have fails every
#: row of the import with nothing here to say why, so the file only ever
#: carries one of these and the page only offers these. It used to be a box
#: to type in — at first with suggestions that refilled the last code used on
#: ANY assignment, which is how a wrong code got sent without being chosen.
SKYWARD_CATEGORIES = [("HW", "Homework"), ("T", "Test"), ("Q", "Quiz"), ("Prj", "Project"),
                      ("N", "Notes"), ("FE", "Final Exam"), ("L", "Lab")]


def _split_name(full):
    """(first, last) guessed from one full name: the last word is the last
    name. Wrong for "Ana De La Cruz", which is why it is only a fallback and
    the student is named as guessed."""
    words = (full or "").split()
    if len(words) < 2:
        return "", ""
    return " ".join(words[:-1]), words[-1]


@app.post("/api/assignment/<slug>/skyward")
def skyward_file(slug):
    """The scores as a Skyward import file, with what the teacher should know
    before using it. Returned as JSON (the page saves `csv` as a file) so an
    error, or a list of guessed names, can be shown rather than downloaded.

    `post` narrows it to one Classroom class: Skyward imports into one class
    section at a time, and every other section's students would come back as
    unmatched rows. That class's roster also fills in first and last names
    for students who haven't signed in since names were kept, and keeps
    them, so the next file needs no Google at all.
    """
    import csv
    import io

    db = SessionLocal()
    try:
        user, item, bounce = _own_assignment(db, slug)
        if bounce:
            return bounce
        if not item.out_of:
            return jsonify(error="Set what it's out of first — Skyward needs "
                                 "a max score."), 400
        data = request.get_json(silent=True) or {}
        category = str(data.get("category") or "").strip()
        if category not in dict(SKYWARD_CATEGORIES):
            return jsonify(error="Choose the grade category."), 400
        try:
            due = datetime.strptime(str(data.get("due") or ""), "%Y-%m-%d")
        except ValueError:
            return jsonify(error="Pick a due date."), 400
        # Kept for the gradebook, which uses the same category and due date.
        grade = db.query(AssignmentGrade).filter_by(assignment_id=item.id).first()
        if grade is None:
            grade = AssignmentGrade(assignment_id=item.id)
            db.add(grade)
        grade.category, grade.due = category, due.strftime("%Y-%m-%d")

        roster = None              # {email: (first, last)} for one class
        wanted = data.get("post")
        if wanted:
            post = next((p for p in _posts(db, item) if str(p.id) == str(wanted)),
                        None)
            if post is None:
                return jsonify(error="That class isn't one this was posted to."), 400
            access, why = _classroom_token(db, user)
            if access is None:
                return jsonify(error=why), 409
            people, status = _google_list(
                "%s/courses/%s/students" % (CLASSROOM_API, post.course_id),
                access, "students")
            if status != 200:
                return jsonify(error="Google wouldn't list the students in %s."
                                     % (post.course_name or "that class")), 502
            roster = {}
            for st in people:
                prof = st.get("profile") or {}
                email = (prof.get("emailAddress") or "").lower()
                name = prof.get("name") or {}
                if email:
                    roster[email] = ((name.get("givenName") or "").strip(),
                                     (name.get("familyName") or "").strip())

        rows = (db.query(accounts.Submission, accounts.User)
                  .join(accounts.User, accounts.Submission.student_id == accounts.User.id)
                  .filter(accounts.Submission.assignment_id == item.id).all())
        earned = _earned(db, item.id)
        lines, guessed, ungraded, nameless = [], [], [], []
        sent_scores = {}
        for sub, student in rows:
            email = student.email.lower()
            if roster is not None and email not in roster:
                continue                   # another section's student
            total = _total(sub.score, earned.get(sub.student_id))
            if total is None:
                ungraded.append(student.display_name())
                continue
            first, last = student.first_name, student.last_name
            if not (first and last) and roster and all(roster[email]):
                first, last = roster[email]
                student.first_name, student.last_name = first[:80], last[:80]
            if not (first and last):
                first, last = _split_name(student.name)
                if not (first and last):
                    nameless.append(student.display_name())
                    continue               # nothing to match on at all
                guessed.append(student.display_name())
            lines.append([last, first, item.title, due.strftime("%m%d%Y"),
                          category, item.out_of, _score_text(total)])
            sent_scores[sub.student_id] = _score_text(total)
        db.commit()                        # names learned from the roster

        lines.sort(key=lambda r: (r[0].lower(), r[1].lower()))
        out = io.StringIO()
        csv.writer(out, lineterminator="\r\n").writerows(lines)
        # The gradebook's Export to Skyward must not send it again (Skyward
        # would make a second assignment): remembered as sent for its class.
        _, its_class = _class_of(db, item)
        if its_class is not None and lines:
            row = db.query(SkywardSent).filter_by(class_id=its_class.id, assignment_id=item.id).first()
            if row is None:
                row = SkywardSent(class_id=its_class.id, assignment_id=item.id)
                db.add(row)
            row.sent_at = datetime.now(timezone.utc)
            row.scores = json.dumps({str(sid): sc for sid, sc in sent_scores.items()})
            db.commit()
        return jsonify(csv=out.getvalue(), count=len(lines),
                       guessed=sorted(guessed), ungraded=sorted(ungraded),
                       nameless=sorted(nameless),
                       filename=_safe_filename(item.title) + " - Skyward.csv")
    finally:
        db.close()


# --------------------------------------------------------------------------
# Gradebook (Nov 2026, the teacher's request: "a gradebook page that lists
# all the students assignments with their scores and average grade ... the
# students should also have access ... choose categories for assignments ...
# and export all the assignments into the skyward csv")
#
# One page per class for the teacher (/teacher/class/<id>/gradebook): every
# student on the roster down the side, every assignment students can see
# across the top, oldest first, each with its Skyward category and due date
# (set in the column's header), and each row's average. The teacher's
# choices: WEIGHTED categories (the weights at the top, percent; a category
# with no weight, or no assignments, counts nothing), and missing work
# counts 0. Hidden assignments don't count until they're shown, and one with
# no category is listed but left out of the average, marked so. A score is
# what every other total is: _total(score, _earned) — the teacher's score
# plus questions and checked tests. The level suggester (v11, ⭐/🔒) sits on
# each row. Students get the same numbers for themselves alone
# (/class/<id>/grades). Export to Skyward makes ONE file of every counted
# assignment with a category and a due date (skyward_file's format), the
# rest named so the teacher knows why they're missing.
# --------------------------------------------------------------------------

def _school_today():
    return datetime.now(SCHOOL_TZ).strftime("%Y-%m-%d")


def _due_from_today(db, assignment_id):
    """An assignment just shown to its class: today (school time) is its
    gradebook due date, if it has none yet. Not committed here."""
    g = db.query(AssignmentGrade).filter_by(assignment_id=assignment_id).first()
    if g is None:
        g = AssignmentGrade(assignment_id=assignment_id)
        db.add(g)
    if not g.due:
        g.due = _school_today()


def _auto_out_of(item):
    """What an assignment is worth when Out of is empty: its questions' and
    tests' points, as the assignment page fills Out of."""
    return math.ceil(sum(q["points"] for q in _quiz_possible(item))
                     + _grader(item).possible(item.file_map()))


def _student_key(p):
    """A gradebook row's key in SkywardSent.scores."""
    return str(p["uid"]) if p.get("uid") else "e%s" % p.get("enr")


def _gradebook(db, course, only=None):
    """{assignments: [...], students: [...], weights: {code: pct}, plain: bool}.
    `only` (a User) narrows the students to that one, for their own page."""
    rows = (db.query(accounts.ClassItem)
              .filter(accounts.ClassItem.class_id == course.id,
                      accounts.ClassItem.assignment_id.isnot(None),
                      accounts.ClassItem.hidden == 0)
              .order_by(accounts.ClassItem.position.desc()).all())
    items = {a.id: a for a in db.query(accounts.Assignment).filter(
        accounts.Assignment.id.in_([r.assignment_id for r in rows] or [0]))}
    grades = {g.assignment_id: g for g in db.query(AssignmentGrade).filter(
        AssignmentGrade.assignment_id.in_(list(items) or [0]))}
    skipped = {h.assignment_id for h in db.query(GradebookHidden).filter(
        GradebookHidden.assignment_id.in_(list(items) or [0]))}
    assignments, hidden = [], []
    for r in rows:
        a = items.get(r.assignment_id)
        if a is None or getattr(a, "archived", 0):
            continue
        if a.id in skipped:
            hidden.append({"slug": a.slug, "title": a.title})
            continue
        g = grades.get(a.id)
        out_of = a.out_of or _auto_out_of(a)
        # Its due date: the one set in the gradebook, or the day it was shown
        # to the class (_due_from_today); one shown before that was kept has
        # the day it was made, the nearest thing there is.
        made = a.created_at
        if made is not None and made.tzinfo is None:
            made = made.replace(tzinfo=timezone.utc)        # SQLite hands back naive UTC
        due = (g.due if g and g.due else "") or (made.astimezone(SCHOOL_TZ).strftime("%Y-%m-%d") if made else "")
        assignments.append({"id": a.id, "slug": a.slug, "title": a.title, "out_of": out_of,
                            "category": g.category if g else "", "due": due,
                            # What its tests add once the teacher's Check all has run.
                            "tests": _grader(a).possible(a.file_map())})
    # Students: the roster, and anyone else with work here (a student added
    # by hand, or before the roster synced), each once.
    people = []
    if only is not None:
        people.append({"uid": only.id, "name": only.display_name(), "email": (only.email or "").lower(), "enr": None})
    else:
        enr = db.query(accounts.Enrollment).filter_by(class_id=course.id).all()
        users = {}
        emails = [e.email.lower() for e in enr]
        if emails:
            for u in db.query(accounts.User).filter(func.lower(accounts.User.email).in_(emails)):
                users[(u.email or "").lower()] = u
        names = {p["id"]: p["name"] for p in _picker_names(db, course)}
        for e in enr:
            u = users.get(e.email.lower())
            people.append({"uid": u.id if u else None, "email": e.email.lower(), "enr": e.id,
                           "name": (u.display_name() if u else "") or e.name or names.get(e.id) or e.email})
        seen = {p["uid"] for p in people if p["uid"]}
        extra = (db.query(accounts.User).join(accounts.Submission, accounts.Submission.student_id == accounts.User.id)
                   .filter(accounts.Submission.assignment_id.in_([a["id"] for a in assignments] or [0]),
                           accounts.User.id != course.teacher_id).all())
        for u in extra:
            if u.id not in seen:
                seen.add(u.id)
                people.append({"uid": u.id, "name": u.display_name(), "email": (u.email or "").lower(), "enr": None})
        people.sort(key=lambda p: (p["name"] or "").lower())
    scores, unchecked = {}, set()
    for a in assignments:
        earned = _earned(db, a["id"])
        subs = {s.student_id: s for s in db.query(accounts.Submission).filter_by(assignment_id=a["id"])}
        checked = ({r.student_id: r for r in db.query(accounts.TestResult).filter_by(
            assignment_id=a["id"], kind="verified")} if a["tests"] else {})
        for p in people:
            if p["uid"] is None:
                continue
            sub = subs.get(p["uid"])
            total = _total(sub.score if sub else None, earned.get(p["uid"]))
            if total is not None:
                scores[(a["id"], p["uid"])] = total
            # Turned-in code the teacher's Check all hasn't run (or ran before
            # the last turn-in): its tests' points aren't in the number yet,
            # and a low score there must not look final (the teacher, Nov
            # 2026: "the student scored the max" — 6 of 26, tests unchecked).
            if a["tests"] and sub is not None and sub.snippet_slug:
                v = checked.get(p["uid"])
                if v is None or _when_naive(v.checked_at) < _when_naive(sub.submitted_at):
                    unchecked.add((a["id"], p["uid"]))
    # Paid hints (levels 2 and 3, "Hints"), per student and column: the cell
    # says its score has their cost taken off, so a low one is explained.
    # A Try It step's hints are free (_free_keys), so they're not counted.
    paid_hints = {}
    ids = [a["id"] for a in assignments]
    if ids:
        free = {}
        for aid, sid, key in (db.query(HintTaken.assignment_id, HintTaken.student_id, HintTaken.test_key)
                                .filter(HintTaken.assignment_id.in_(ids), HintTaken.level > 1)):
            if aid not in free:
                row = db.get(accounts.Assignment, aid)
                free[aid] = _free_keys(row) if row is not None else set()
            if key not in free[aid]:
                paid_hints[(aid, sid)] = paid_hints.get((aid, sid), 0) + 1
    sent = {r.assignment_id: r for r in db.query(SkywardSent).filter_by(class_id=course.id)}
    for a in assignments:
        r = sent.get(a["id"])
        a["sent"] = (r.sent_at.replace(tzinfo=timezone.utc) if r.sent_at.tzinfo is None else r.sent_at
                     ).astimezone(SCHOOL_TZ).strftime("%b %d") if r is not None else ""
        a["sent_scores"] = json.loads(r.scores or "{}") if r is not None else None
        a["changed"] = False             # any △ in the column (its "All typed into Skyward")
    weights = {w.category: w.weight for w in db.query(CategoryWeight).filter_by(class_id=course.id)}
    plain = not any(v > 0 for v in weights.values())
    for p in people:
        p["key"] = _student_key(p)
        cells, by_cat, all_got, all_out = [], {}, 0.0, 0.0
        for a in assignments:
            got = scores.get((a["id"], p["uid"])) if p["uid"] else None
            cell = {"score": got, "missing": got is None, "unchecked": (a["id"], p["uid"]) in unchecked,
                    "changed": False, "was": "", "hints": paid_hints.get((a["id"], p["uid"]), 0)}
            # Sent to Skyward already, and different now: the teacher types it
            # in there (Skyward's import would make a second assignment).
            if a["sent_scores"] is not None:
                was = a["sent_scores"].get(_student_key(p))
                now = _score_text(got) if got is not None else "0"
                if was != now:
                    cell["changed"], cell["was"] = True, was if was is not None else "not sent"
                    a["changed"] = True
            cells.append(cell)
            if not a["out_of"]:
                continue
            g = got or 0.0                                   # missing counts 0
            all_got += g
            all_out += a["out_of"]
            if a["category"]:
                c = by_cat.setdefault(a["category"], [0.0, 0.0])
                c[0] += g
                c[1] += a["out_of"]
        cats = {c: round(100.0 * v[0] / v[1], 1) for c, v in by_cat.items() if v[1]}
        if plain:
            avg = round(100.0 * all_got / all_out, 1) if all_out else None
        else:
            use = [(weights.get(c, 0), pct) for c, pct in cats.items() if weights.get(c, 0) > 0]
            wsum = sum(w for w, _ in use)
            avg = round(sum(w * pct for w, pct in use) / wsum, 1) if wsum else None
        p.update(cells=cells, cats=cats, avg=avg)
    return {"assignments": assignments, "students": people, "weights": weights, "plain": plain,
            "hidden": hidden}


@app.get("/teacher/class/<int:class_id>/gradebook")
def class_gradebook(class_id):
    db = SessionLocal()
    try:
        user = current_user(db)
        if user is None or not accounts.is_teacher(user.email):
            abort(404)
        course = db.query(accounts.Course).filter(accounts.Course.id == class_id,
                                                  accounts.Course.app.in_(EDITOR_IDES)).first()
        if course is None or course.teacher_id != user.id:
            abort(404)
        book = _gradebook(db, course)
        ctx = user_context(db)
        ctx.update(course=course, book=book, categories=SKYWARD_CATEGORIES)
        return render_template("gradebook.html", **ctx)
    finally:
        db.close()


@app.post("/api/class/<int:class_id>/gradebook")
def class_gradebook_save(class_id):
    """{assignment: slug, category?, due?, hidden?} for a column, or {weights: {code: pct}}."""
    db = SessionLocal()
    try:
        user, course, bounce = _own_class(db, class_id)
        if bounce:
            return bounce
        data = request.get_json(silent=True) or {}
        if "weights" in data:
            got = data.get("weights") if isinstance(data.get("weights"), dict) else {}
            for code, _ in SKYWARD_CATEGORIES:
                if code not in got:
                    continue
                try:
                    w = max(0.0, min(float(got[code] or 0), 1000.0))
                except (TypeError, ValueError):
                    return jsonify(error="A weight is a number."), 400
                row = db.query(CategoryWeight).filter_by(class_id=course.id, category=code).first()
                if row is None:
                    row = CategoryWeight(class_id=course.id, category=code)
                    db.add(row)
                row.weight = w
            db.commit()
            return jsonify(ok=True)
        item = db.query(accounts.Assignment).filter_by(slug=clean(data.get("assignment"), 16)).first()
        placed = item is not None and db.query(accounts.ClassItem).filter_by(
            class_id=course.id, assignment_id=item.id).first() is not None
        if not placed:
            return jsonify(error="That assignment isn't in this class."), 404
        if "hidden" in data:
            gone = db.query(GradebookHidden).filter_by(assignment_id=item.id).first()
            if data.get("hidden") and gone is None:
                db.add(GradebookHidden(assignment_id=item.id))
            elif not data.get("hidden") and gone is not None:
                db.delete(gone)
            db.commit()
            return jsonify(ok=True, hidden=bool(data.get("hidden")))
        row = db.query(AssignmentGrade).filter_by(assignment_id=item.id).first()
        if row is None:
            row = AssignmentGrade(assignment_id=item.id)
            db.add(row)
        if "category" in data:
            cat = str(data.get("category") or "")
            if cat and cat not in dict(SKYWARD_CATEGORIES):
                return jsonify(error="Not one of your Skyward categories."), 400
            row.category = cat
        if "due" in data:
            due = str(data.get("due") or "")
            if due:
                try:
                    datetime.strptime(due, "%Y-%m-%d")
                except ValueError:
                    return jsonify(error="Not a date."), 400
            row.due = due
        db.commit()
        return jsonify(ok=True, category=row.category, due=row.due)
    finally:
        db.close()


@app.post("/api/class/<int:class_id>/gradebook/score")
def class_gradebook_score(class_id):
    """{assignment, student, score}: a grade typed into a gradebook cell (the
    teacher: "edit scores directly in the gradebook without opening the
    assignment page"). The cell shows the TOTAL — the teacher's score plus
    the questions' and checked tests' points (_total) — so the number typed
    is the total: the teacher's score is set to whatever makes it so. Empty
    takes the teacher's score back, leaving what the questions and tests
    earned. A student with nothing turned in gets a submission with no
    snapshot (as a lesson's turn-in has), so missing work can be given a 0."""
    db = SessionLocal()
    try:
        user, course, bounce = _own_class(db, class_id)
        if bounce:
            return bounce
        data = request.get_json(silent=True) or {}
        item = db.query(accounts.Assignment).filter_by(slug=clean(data.get("assignment"), 16)).first()
        if item is None or db.query(accounts.ClassItem).filter_by(class_id=course.id, assignment_id=item.id).first() is None:
            return jsonify(error="That assignment isn't in this class."), 404
        try:
            sid = int(data.get("student"))
        except (TypeError, ValueError):
            return jsonify(error="No such student."), 404
        student = db.query(accounts.User).filter_by(id=sid).first()
        on_roster = student is not None and db.query(accounts.Enrollment).filter(
            accounts.Enrollment.class_id == course.id,
            func.lower(accounts.Enrollment.email) == (student.email or "").lower()).first() is not None
        has_work = student is not None and db.query(accounts.Submission).filter_by(
            assignment_id=item.id, student_id=sid).first() is not None
        if not (on_roster or has_work):
            return jsonify(error="No such student."), 404
        total, why = _parse_score(data.get("score"))
        if why:
            return jsonify(error=why), 400
        earned = _earned(db, item.id).get(sid)
        sub = db.query(accounts.Submission).filter_by(assignment_id=item.id, student_id=sid).first()
        if sub is None:
            if total is None:
                return jsonify(ok=True, total="")
            sub = accounts.Submission(assignment_id=item.id, student_id=sid, snippet_slug="",
                                      times_submitted=0)
            db.add(sub)
        sub.score = None if total is None else round(total - (earned or 0), 2)
        sub.feedback_at = accounts.now() if (sub.score is not None or sub.feedback) else None
        sub.feedback_seen = 0
        db.commit()
        _full_marks_xp(db, item, sid)
        now = _total(sub.score, _earned(db, item.id).get(sid))
        return jsonify(ok=True, total=_score_text(now), score=_score_text(sub.score))
    finally:
        db.close()


@app.post("/api/class/<int:class_id>/gradebook/skyward")
def class_gradebook_skyward(class_id):
    """Every counted assignment as one Skyward import file: skyward_file's
    seven columns, a row per student per assignment. Missing work goes in as
    0 (the gradebook counts it 0) unless `missing_zero` is false. An
    assignment with no category or no due date is left out and named."""
    import csv
    import io
    db = SessionLocal()
    try:
        user, course, bounce = _own_class(db, class_id)
        if bounce:
            return bounce
        data = request.get_json(silent=True) or {}
        zero = data.get("missing_zero", True) is not False
        book = _gradebook(db, course)
        users = {u.id: u for u in db.query(accounts.User).filter(
            accounts.User.id.in_([p["uid"] for p in book["students"] if p["uid"]] or [0]))}
        enr = {e.id: e for e in db.query(accounts.Enrollment).filter_by(class_id=course.id)}
        lines, skipped, guessed, nameless, already, sending = [], [], set(), set(), [], []
        for i, a in enumerate(book["assignments"]):
            if a["sent"]:
                already.append(a["title"])         # in Skyward already: never twice
                continue
            if not a["category"] or not a["due"]:
                skipped.append(a["title"])
                continue
            due = datetime.strptime(a["due"], "%Y-%m-%d").strftime("%m%d%Y")
            went = {}
            sending.append((a, went))
            for p in book["students"]:
                cell = p["cells"][i]
                if cell["missing"] and not zero:
                    continue
                went[_student_key(p)] = _score_text(cell["score"] or 0)
                u = users.get(p["uid"]) if p["uid"] else None
                first, last = (u.first_name, u.last_name) if u else ("", "")
                if not (first and last):
                    full = (u.name if u else "") or (enr[p["enr"]].name if p["enr"] in enr else "")
                    first, last = _split_name(full)
                    if not (first and last):
                        nameless.add(p["name"])
                        continue
                    guessed.add(p["name"])
                lines.append([last, first, a["title"], due, a["category"], a["out_of"],
                              _score_text(cell["score"] or 0)])
        lines.sort(key=lambda r: (r[2].lower(), r[0].lower(), r[1].lower()))
        out = io.StringIO()
        csv.writer(out, lineterminator="\r\n").writerows(lines)
        # Remembered as sent, so the next export leaves them out.
        for a, went in sending:
            db.add(SkywardSent(class_id=course.id, assignment_id=a["id"], scores=json.dumps(went)))
        db.commit()
        return jsonify(csv=out.getvalue(), count=len(lines), skipped=skipped, already=already,
                       sent=[a["title"] for a, _ in sending],
                       guessed=sorted(guessed), nameless=sorted(nameless),
                       filename=_safe_filename(course.name) + " - Skyward.csv")
    finally:
        db.close()


@app.post("/api/class/<int:class_id>/gradebook/skyward/mark")
def class_gradebook_skyward_mark(class_id):
    """{all: true}: every assignment in the gradebook now counts as already in
    Skyward, with today's scores as what was sent (the ones imported before
    this was kept). {assignment: slug, sent: false}: send that one again.
    {assignment: slug, updated: true[, student: key]}: its changed scores (△)
    were typed into Skyward, so they count as sent."""
    db = SessionLocal()
    try:
        user, course, bounce = _own_class(db, class_id)
        if bounce:
            return bounce
        data = request.get_json(silent=True) or {}
        if data.get("all"):
            book = _gradebook(db, course)
            done = 0
            for i, a in enumerate(book["assignments"]):
                if a["sent"]:
                    continue
                went = {_student_key(p): (_score_text(p["cells"][i]["score"]) if not p["cells"][i]["missing"] else "0")
                        for p in book["students"]}
                db.add(SkywardSent(class_id=course.id, assignment_id=a["id"], scores=json.dumps(went)))
                done += 1
            db.commit()
            return jsonify(ok=True, marked=done)
        item = db.query(accounts.Assignment).filter_by(slug=clean(data.get("assignment"), 16)).first()
        row = item and db.query(SkywardSent).filter_by(class_id=course.id, assignment_id=item.id).first()
        if row is not None and data.get("updated") is True:
            # The teacher typed the changed score into Skyward by hand (the
            # △): what Skyward has is now today's score, so the △ goes. One
            # student (`student`, a gradebook row key), or the whole column.
            # Today's score is worked out here, never taken from the page.
            book = _gradebook(db, course)
            i = next((k for k, a in enumerate(book["assignments"]) if a["id"] == item.id), None)
            if i is None:
                return jsonify(error="That assignment isn't in this gradebook."), 404
            want = clean(data.get("student"), 24) if data.get("student") else None
            went = json.loads(row.scores or "{}")
            for p in book["students"]:
                key = _student_key(p)
                if want is not None and key != want:
                    continue
                c = p["cells"][i]
                went[key] = _score_text(c["score"]) if not c["missing"] else "0"
            row.scores = json.dumps(went)
            db.commit()
            return jsonify(ok=True)
        if row is not None and data.get("sent") is False:
            db.delete(row)
            db.commit()
        return jsonify(ok=True)
    finally:
        db.close()


@app.get("/class/<int:class_id>/grades")
def student_grades(class_id):
    """A student's own row of the gradebook: their scores, each category and
    their average. Only their own; the teacher sees the whole gradebook."""
    db = SessionLocal()
    try:
        user = current_user(db)
        if user is None:
            return redirect(url_for("login", next=request.path))
        course = db.query(accounts.Course).filter(accounts.Course.id == class_id,
                                                  accounts.Course.app.in_(EDITOR_IDES)).first()
        if course is not None and course.teacher_id == user.id:
            return redirect(url_for("class_gradebook", class_id=course.id))
        enrolled = course is not None and db.query(accounts.Enrollment).filter_by(
            class_id=course.id, email=(user.email or "").lower()).first() is not None
        if not enrolled:
            return render_template("404.html", message="That isn't one of your classes."), 404
        book = _gradebook(db, course, only=user)
        ctx = user_context(db)
        ctx.update(course=course, book=book, me=book["students"][0],
                   category_names=dict(SKYWARD_CATEGORIES))
        return render_template("grades_student.html", **ctx)
    finally:
        db.close()


def _safe_filename(title):
    """A title as a file name every OS will save."""
    return re.sub(r'[\\/:*?"<>|]+', "-", title).strip(" .-") or "assignment"


# --------------------------------------------------------------------------
# Classes
# --------------------------------------------------------------------------
#
# A class is one period (accounts.Course): its own page of assignments,
# newest on top, arranged under group headings, some hidden from students.
# Its students come from the period's Google Classroom roster, by email, and
# find the class in their name menu. An assignment is in one class at most;
# a second period doing the same work gets a copy (Copy to), so each period
# has its own links, live lesson and results.

def _own_class(db, class_id):
    """(user, class, None) for the teacher whose class it is, else a JSON
    error as the third item."""
    user = current_user(db)
    if user is None or not accounts.is_teacher(user.email):
        return None, None, (jsonify(error="Only the teacher can do that."), 403)
    course = db.query(accounts.Course).filter(accounts.Course.id == class_id, accounts.Course.app.in_(EDITOR_IDES)).first()
    if course is None or course.teacher_id != user.id:
        return None, None, (jsonify(error="No such class."), 404)
    return user, course, None


def _top_position(db, class_id):
    """One above everything in the class: where a new item goes."""
    least = (db.query(func.min(accounts.ClassItem.position))
               .filter(accounts.ClassItem.class_id == class_id).scalar())
    return (least if least is not None else 1) - 1


def _twins(db, item, class_ids):
    """{class id: url of this assignment's copy in that class} — where the
    teacher nav's class switcher goes from an assignment's page (Period 4's
    Day 6 → Period 7's Day 6). A copy is the one linked to the same library
    tutorial (every period's copy of a lesson is, since the library), else
    the one with the same title. A class with neither isn't in the dict, and
    the switcher goes to that class's page instead."""
    if not class_ids:
        return {}
    rows = (db.query(accounts.ClassItem.class_id, accounts.Assignment.slug,
                     accounts.Assignment.tutorial_id, accounts.Assignment.title)
              .join(accounts.Assignment, accounts.Assignment.id == accounts.ClassItem.assignment_id)
              .filter(accounts.ClassItem.class_id.in_(class_ids),
                      accounts.Assignment.id != item.id,
                      or_(accounts.Assignment.title == item.title,
                          and_(accounts.Assignment.tutorial_id == item.tutorial_id,
                               accounts.Assignment.tutorial_id > 0) if item.tutorial_id else false()))
              .all())
    out = {}
    # A tutorial match wins over a title match in the same class.
    for cid, slug, tid, title in sorted(rows, key=lambda r: not (item.tutorial_id and r[2] == item.tutorial_id)):
        out.setdefault(cid, url_for("teacher_assignment", slug=slug))
    return out


def _class_of(db, item):
    """(ClassItem, Course) for the class an assignment is in, or (None, None)."""
    row = db.query(accounts.ClassItem).filter_by(assignment_id=item.id).first()
    if row is None:
        return None, None
    return row, db.query(accounts.Course).filter_by(id=row.class_id).first()


def _place(db, course, item):
    """Put an assignment on top of a class, out of any class it was in. Its
    live lesson is made now if it has none (_lesson_for), so the class page
    has a Live link for it from the start, as the teacher asked."""
    row = db.query(accounts.ClassItem).filter_by(assignment_id=item.id).first()
    top = _top_position(db, course.id)
    if row is None:
        # New in a class: its live link and its teacher lecture start hidden
        # from students, and the teacher shows them on the class page when
        # wanted (Nov 2026). An assignment moved from another class keeps its.
        row = accounts.ClassItem(class_id=course.id, assignment_id=item.id,
                                 show_live=0, show_deck=0)
        db.add(row)
    row.class_id, row.position, row.hidden = course.id, top, 0
    db.commit()
    teacher = db.query(accounts.User).filter_by(id=course.teacher_id).first()
    if not _own_page(item):                # a lab or discussion has no live link to make ahead
        _lesson_for(db, teacher, item)
    return row


def _my_classes(db, user):
    """The classes in a person's name menu: a teacher's own, or the ones a
    student's email is on the roster of. Here, in this editor, only."""
    if user is None:
        return []
    if accounts.is_teacher(user.email):
        q = db.query(accounts.Course).filter(accounts.Course.teacher_id == user.id, accounts.Course.app.in_(EDITOR_IDES))
    else:
        q = (db.query(accounts.Course)
               .join(accounts.Enrollment, accounts.Enrollment.class_id == accounts.Course.id)
               .filter(accounts.Course.app.in_(EDITOR_IDES),
                       accounts.Enrollment.email == (user.email or "").lower()))
    return q.order_by(accounts.Course.name, accounts.Course.id).all()


def _sync_roster(db, user, course):
    """Fetch the class's students from its Classroom course. (count, error).

    The roster replaces what was kept: a student who left the class leaves
    the menu with the next sync. Their work is untouched — it is theirs,
    on their My work page, and the teacher's, on the assignment's page."""
    if not course.course_id:
        return None, "This class isn't linked to a Google Classroom class."
    access, why = _classroom_token(db, user)
    if access is None:
        return None, why
    roster, status = _google_list(
        "%s/courses/%s/students" % (CLASSROOM_API, course.course_id),
        access, "students")
    if status != 200:
        return None, "Google wouldn't list the students in that class."
    found = {}
    for st in roster:
        profile = st.get("profile") or {}
        email = (profile.get("emailAddress") or "").strip().lower()
        if email:
            found[email[:320]] = ((profile.get("name") or {}).get("fullName") or "")[:200]
    kept = {e.email: e for e in db.query(accounts.Enrollment).filter_by(class_id=course.id)}
    for email, row in kept.items():
        if email not in found:
            db.delete(row)
    for email, name in found.items():
        if email in kept:
            kept[email].name = name
        else:
            db.add(accounts.Enrollment(class_id=course.id, email=email, name=name))
    course.roster_at = accounts.now()
    db.commit()
    return len(found), ""


def _link_course(db, user, course, course_id):
    """Link a class to a Classroom course, asking Google for its name — which
    is also the proof this teacher teaches it. "" unlinks. Returns an error
    or ""."""
    if not course_id:
        course.course_id, course.course_name = "", ""
        return ""
    if not re.fullmatch(r"[0-9]{1,30}", course_id):
        return "Choose a Google Classroom class."
    access, why = _classroom_token(db, user)
    if access is None:
        return why
    status, got = _google_get("%s/courses/%s" % (CLASSROOM_API, course_id), access)
    if status != 200:
        return _google_message(got, "Google couldn't find that class.")
    name = got.get("name") or ""
    if got.get("section"):
        name += " — " + got["section"]
    course.course_id, course.course_name = course_id, name[:200]
    return ""


@app.post("/api/class")
def create_class():
    """A new class, from the dashboard. Linked to a Classroom course when
    one is chosen, and its roster fetched at once, so the students have it
    in their menu straight away. A roster that fails still leaves the class
    made, and says why; Sync roster on its page tries again."""
    db = SessionLocal()
    try:
        user = current_user(db)
        if user is None or not accounts.is_teacher(user.email):
            return jsonify(error="Only a teacher can make a class."), 403
        data = request.get_json(silent=True) or {}
        name = clean(data.get("name"), 200)
        if not name:
            return jsonify(error="Give the class a name."), 400
        course = accounts.Course(app=APP_NAME, teacher_id=user.id, name=name)
        error = _link_course(db, user, course, str(data.get("course") or ""))
        if error:
            return jsonify(error=error), 400
        db.add(course)
        db.commit()
        count, roster_error = (_sync_roster(db, user, course) if course.course_id
                               else (0, ""))
        return jsonify(id=course.id, url=url_for("teacher_class", class_id=course.id),
                       students=count, roster_error=roster_error)
    finally:
        db.close()


@app.post("/api/class/<int:class_id>")
def update_class(class_id):
    """Rename a class, set the banner at the top of its page, or link it to a
    different Classroom course (which fetches that course's roster)."""
    db = SessionLocal()
    try:
        user, course, bounce = _own_class(db, class_id)
        if bounce:
            return bounce
        data = request.get_json(silent=True) or {}
        if "name" in data:
            name = clean(data.get("name"), 200)
            if not name:
                return jsonify(error="Give the class a name."), 400
            course.name = name
        if "banner" in data:
            text = data.get("banner")
            if not isinstance(text, str):
                return jsonify(error="That isn't a banner."), 400
            if len(text) > MAX_DESCRIPTION:
                return jsonify(error="That banner is too long."), 413
            course.banner = text.strip()
        roster_error = ""
        if "course" in data:
            error = _link_course(db, user, course, str(data.get("course") or ""))
            if error:
                return jsonify(error=error), 400
            db.commit()
            if course.course_id:
                _, roster_error = _sync_roster(db, user, course)
            else:
                db.query(accounts.Enrollment).filter_by(class_id=course.id).delete()
        db.commit()
        return jsonify(ok=True, name=course.name, course_name=course.course_name,
                       banner=course.banner, roster_error=roster_error)
    finally:
        db.close()


@app.post("/api/class/<int:class_id>/calendar")
def save_class_calendar(class_id):
    """Set the week's calendar at the top of a class's page: the block of text
    the teacher pasted, stored as typed (static/calendar.js draws it).

    `also` is the teacher's other classes to post the same week to, because
    P4 Intro and P7 Intro are two classes doing the same week, and pasting
    it twice is the chore this exists to remove. Each one must be this
    teacher's own class in this editor; one that isn't refuses the whole
    save rather than quietly posting to some and not others."""
    db = SessionLocal()
    try:
        user, course, bounce = _own_class(db, class_id)
        if bounce:
            return bounce
        data = request.get_json(silent=True) or {}
        text = data.get("calendar")
        if not isinstance(text, str):
            return jsonify(error="That isn't a calendar."), 400
        if len(text) > MAX_DESCRIPTION:
            return jsonify(error="That calendar is too long."), 413
        also = data.get("also") or []
        if not isinstance(also, list) or not all(isinstance(i, int) for i in also):
            return jsonify(error="Those aren't classes."), 400
        mine = {c.id: c for c in _my_classes(db, user)}
        if any(i not in mine for i in also):
            return jsonify(error="One of those classes isn't yours."), 404
        text = text.strip()
        for c in [course] + [mine[i] for i in also if i != course.id]:
            c.calendar = text
        db.commit()
        return jsonify(ok=True, calendar=text, posted=1 + len(set(also) - {course.id}))
    finally:
        db.close()


@app.delete("/api/class/<int:class_id>")
def delete_class(class_id):
    """Delete a class: its page, its groups and its roster. Never its
    assignments — they go back to the dashboard's list, with every student's
    work and score, and can be put in another class."""
    db = SessionLocal()
    try:
        user, course, bounce = _own_class(db, class_id)
        if bounce:
            return bounce
        db.query(accounts.ClassItem).filter_by(class_id=course.id).delete()
        db.query(accounts.Enrollment).filter_by(class_id=course.id).delete()
        db.delete(course)
        db.commit()
        return jsonify(ok=True)
    finally:
        db.close()


@app.post("/api/class/<int:class_id>/duplicate")
def duplicate_class(class_id):
    """A new class laid out exactly like this one, for next semester or next
    year: its banner, groups, materials and descriptions, in the same order,
    hidden ones still hidden, and a fresh copy of every assignment.

    WHY NOT JUST RELINK THE OLD CLASS TO THE NEW ROSTER. Relinking swaps
    who is enrolled, and nothing else: every assignment would still hold
    last year's turned-in work, scores and question answers, its results
    page would list both years mixed together, closed ones would stay
    closed, and Sync would go on sending grades to coursework in last
    year's Classroom course. A copy starts every assignment empty — its own
    links, its own live lesson, nothing posted to Classroom — exactly as
    Copy to another class does for one assignment, and leaves the old class
    and everything students did in it untouched.

    Archived assignments are left behind: archiving is how a teacher said
    they are done with one. The new class has no Classroom course and no
    students until one is chosen on its page."""
    db = SessionLocal()
    try:
        user, course, bounce = _own_class(db, class_id)
        if bounce:
            return bounce
        name = clean((request.get_json(silent=True) or {}).get("name"), 200)
        if not name:
            return jsonify(error="Give the new class a name."), 400
        new = accounts.Course(app=APP_NAME, teacher_id=user.id, name=name,
                              banner=course.banner or "")
        db.add(new)
        db.commit()
        rows = (db.query(accounts.ClassItem).filter_by(class_id=course.id)
                  .order_by(accounts.ClassItem.position, accounts.ClassItem.id).all())
        ids = [r.assignment_id for r in rows if r.assignment_id]
        items = ({a.id: a for a in db.query(accounts.Assignment)
                  .filter(accounts.Assignment.id.in_(ids))} if ids else {})
        copied = 0
        for at, r in enumerate(rows):
            row = accounts.ClassItem(class_id=new.id, kind=r.kind, title=r.title,
                                     hidden=r.hidden, show_live=r.show_live, show_deck=r.show_deck,
                                     description=r.description or "", position=at)
            if r.assignment_id:
                item = items.get(r.assignment_id)
                if item is None or item.archived:
                    continue
                # Its own IDE, kept: a web assignment copied as "pyide" would
                # open its HTML in the Python editor.
                copy = accounts.Assignment(
                    slug=accounts.new_id(db, accounts.Assignment), app=_ide_of(item),
                    teacher_id=user.id, title=item.title, kind=item.kind,
                    code=item.code, files=item.files, out_of=item.out_of,
                    tutorial_id=item.tutorial_id, deck_id=item.deck_id)
                db.add(copy)
                db.commit()
                _store_quiz_keys(db, copy.id, copy.file_map().values())
                row.assignment_id = copy.id
                copied += 1
            db.add(row)
            db.commit()
            if row.assignment_id and not _own_page(copy):
                _lesson_for(db, user, copy)     # its live link, made ahead
        return jsonify(ok=True, id=new.id, assignments=copied,
                       url=url_for("teacher_class", class_id=new.id))
    finally:
        db.close()


@app.post("/api/class/<int:class_id>/roster")
def class_roster(class_id):
    db = SessionLocal()
    try:
        user, course, bounce = _own_class(db, class_id)
        if bounce:
            return bounce
        count, error = _sync_roster(db, user, course)
        if error:
            return jsonify(error=error), 409 if not course.course_id else 502
        return jsonify(ok=True, students=count)
    finally:
        db.close()


@app.post("/api/class/<int:class_id>/new")
def class_new_assignment(class_id):
    """New assignment (or lesson) straight into a class: on top, with its
    assignment link and its live link made now, then opened to write.

    An assignment starts as one line naming it — the editor is where the
    starter is written, the same as editing any assignment."""
    db = SessionLocal()
    try:
        user, course, bounce = _own_class(db, class_id)
        if bounce:
            return bounce
        data = request.get_json(silent=True) or {}
        lesson = data.get("kind") == "lesson"
        world = data.get("kind") == "world"
        pi = data.get("kind") == "pi"
        lab = data.get("kind") == "lab"
        discussion = data.get("kind") == "discussion"
        sc = lab_checks.scenario(str(data.get("scenario") or "")) if lab else None
        if lab and sc is None:
            return jsonify(error="No such lab."), 400
        title = clean(data.get("title"), 200) or (lab_checks.numbered(sc) if sc else "Untitled lesson" if lesson
                                                  else "Untitled discussion" if discussion
                                                  else "Untitled assignment")
        if lab:
            # An A+ lab: graded on the server as the student works, so it is
            # out of its tasks' points, and its notes' questions', from the start.
            notes, tutorial = _lab_starter_notes(db, user, sc)
            files = {LAB_FILE: json.dumps({"scenario": sc["id"]})}
            if notes.strip():
                files[LAB_NOTES] = notes
            item = accounts.Assignment(
                slug=accounts.new_id(db, accounts.Assignment), app=APP_NAME,
                teacher_id=user.id, title=title, kind="lab", code="",
                files=json.dumps(files), tutorial_id=tutorial,
                out_of=math.ceil(sum(t["points"] for t in sc["tasks"])
                                 + sum(k["points"] for k in quiz.keys(notes))))
        elif lesson:
            item = accounts.Assignment(
                slug=accounts.new_id(db, accounts.Assignment), app=APP_NAME,
                teacher_id=user.id, title=title, kind="lesson", code="",
                files=json.dumps({LESSON_FILE: LESSON_STARTER.format(title=title)}))
        elif discussion:
            # The post is its notes (a tutorial, adopted below, to write in
            # the library); what's required starts at the defaults.
            item = accounts.Assignment(
                slug=accounts.new_id(db, accounts.Assignment), app=APP_NAME,
                teacher_id=user.id, title=title, kind="discussion", code="",
                files=json.dumps({DISCUSSION_FILE: DISCUSSION_STARTER.format(title=title),
                                  DISCUSSION_SETTINGS: json.dumps(DISCUSSION_DEFAULTS)}),
                out_of=DISCUSSION_POINTS)
        elif world:
            item = accounts.Assignment(
                slug=accounts.new_id(db, accounts.Assignment), app=APP_NAME,
                teacher_id=user.id, title=title, code=NEW_WORLD_CODE % title,
                files=json.dumps({WORLD_FILE: ""}))
        elif pi:
            item = accounts.Assignment(
                slug=accounts.new_id(db, accounts.Assignment), app=APP_NAME,
                teacher_id=user.id, title=title, code=NEW_PI_CODE % title,
                files=json.dumps({CIRCUIT_FILE: ""}))
        elif data.get("kind") in NEW_PROJECT_KINDS:
            # HTML/CSS/JS, a Flask app, a SQL project or a PHP site: WebIDE's
            # and FlaskIDE's own starters, as their Add to class made them.
            # Its IDE is what it will open in (EDITOR_IDES).
            ide, files = NEW_PROJECT_KINDS[data.get("kind")]
            item = accounts.Assignment(
                slug=accounts.new_id(db, accounts.Assignment), app=ide,
                teacher_id=user.id, title=title, code="",
                files=json.dumps(files))
        else:
            item = accounts.Assignment(
                slug=accounts.new_id(db, accounts.Assignment), app=APP_NAME,
                teacher_id=user.id, title=title, code=NEW_ASSIGNMENT_CODE % title,
                files="{}")
        db.add(item)
        db.commit()
        _store_quiz_keys(db, item.id, item.file_map().values())
        if lab and item.tutorial_id is None:
            library.adopt(db, item, lab_checks.numbered(sc))     # its own tutorial, to edit
        if discussion:
            library.adopt(db, item, title)     # its post, to write in the library
        _place(db, course, item)
        return jsonify(slug=item.slug, url=url_for(
            "edit_lesson" if lesson else "teacher_assignment" if lab or discussion else "edit_assignment",
            slug=item.slug))
    finally:
        db.close()


@app.post("/api/class/<int:class_id>/material")
def class_new_material(class_id):
    """A material, on top: a card that is only a title and its description
    (markdown — links, pictures, a reading), with no editor behind it."""
    db = SessionLocal()
    try:
        user, course, bounce = _own_class(db, class_id)
        if bounce:
            return bounce
        data = request.get_json(silent=True) or {}
        title = clean(data.get("title"), 200)
        if not title:
            return jsonify(error="Give it a name."), 400
        text = data.get("description") or ""
        if not isinstance(text, str) or len(text) > MAX_DESCRIPTION:
            return jsonify(error="That description is too long."), 413
        row = accounts.ClassItem(class_id=course.id, title=title, kind="material",
                                 description=text.strip(),
                                 position=_top_position(db, course.id))
        db.add(row)
        db.commit()
        return jsonify(ok=True, id=row.id,
                       url=url_for("teacher_material", class_id=course.id, item_id=row.id))
    finally:
        db.close()


@app.post("/api/class/<int:class_id>/item/<int:item_id>/copy")
def class_item_copy(class_id, item_id):
    """A material, copied to another of the teacher's classes, on top: its
    title and description. (An assignment is copied from its own page —
    copy_assignment — because it carries links, a lesson and results.)"""
    db = SessionLocal()
    try:
        user, course, bounce = _own_class(db, class_id)
        if bounce:
            return bounce
        row = _class_item(db, course, item_id)
        if row is None or row.kind != "material":
            return jsonify(error="No such material."), 404
        try:
            target = db.query(accounts.Course).filter(accounts.Course.id == int((request.get_json(silent=True) or {}).get("class")), accounts.Course.app.in_(EDITOR_IDES), accounts.Course.teacher_id == user.id).first()
        except (TypeError, ValueError):
            target = None
        if target is None:
            return jsonify(error="Choose a class to copy it to."), 404
        copy = accounts.ClassItem(class_id=target.id, kind="material", title=row.title,
                                  description=row.description,
                                  position=_top_position(db, target.id))
        db.add(copy)
        db.commit()
        return jsonify(ok=True, id=copy.id, course=target.name,
                       url=url_for("teacher_material", class_id=target.id, item_id=copy.id))
    finally:
        db.close()


@app.get("/teacher/class/<int:class_id>/material/<int:item_id>")
def teacher_material(class_id, item_id):
    """A material's own page, as an assignment has one: its name, its
    description with the toolbar, Hide, Copy to another class and Delete.
    Nothing about Classroom — a material has no grade to send."""
    db = SessionLocal()
    try:
        user, bounce = _require_teacher(db)
        if bounce:
            return bounce
        course = db.query(accounts.Course).filter(accounts.Course.id == class_id, accounts.Course.app.in_(EDITOR_IDES)).first()
        if course is None or course.teacher_id != user.id:
            abort(404)
        row = _class_item(db, course, item_id)
        if row is None or row.kind != "material":
            abort(404)
        ctx = user_context(db)
        ctx.update(course=course, item=row,
                   others=[c for c in _my_classes(db, user) if c.id != course.id])
        return render_template("material_teacher.html", **ctx)
    finally:
        db.close()


@app.post("/api/class/<int:class_id>/group")
def class_new_group(class_id):
    """A group heading, on top; moved into place with the arrows."""
    db = SessionLocal()
    try:
        user, course, bounce = _own_class(db, class_id)
        if bounce:
            return bounce
        title = clean((request.get_json(silent=True) or {}).get("title"), 200)
        if not title:
            return jsonify(error="Give the group a name."), 400
        row = accounts.ClassItem(class_id=course.id, title=title,
                                 position=_top_position(db, course.id))
        db.add(row)
        db.commit()
        return jsonify(ok=True, id=row.id)
    finally:
        db.close()


def _class_item(db, course, item_id):
    try:
        item_id = int(item_id)
    except (TypeError, ValueError):
        return None
    return db.query(accounts.ClassItem).filter_by(id=item_id, class_id=course.id).first()


#: A description is a paragraph or a few, with links — not a page of notes,
#: which is what an assignment's own notes file is for.
MAX_DESCRIPTION = 20000


@app.post("/api/class/<int:class_id>/item/<int:item_id>")
def class_item_update(class_id, item_id):
    """Hide or show an assignment from the class's students, rename a group
    heading, or set either one's description (markdown)."""
    db = SessionLocal()
    try:
        user, course, bounce = _own_class(db, class_id)
        if bounce:
            return bounce
        row = _class_item(db, course, item_id)
        if row is None:
            return jsonify(error="No such item."), 404
        data = request.get_json(silent=True) or {}
        if "hidden" in data:
            was_hidden = bool(row.hidden)
            row.hidden = 1 if data.get("hidden") else 0
            # Shown to the class: that day is its due date in the gradebook
            # (the teacher: "the assignment due date should be the date i show
            # it in the classroom"), unless one was already set there.
            if was_hidden and not row.hidden and row.assignment_id is not None:
                _due_from_today(db, row.assignment_id)
        if "show_live" in data:
            row.show_live = 1 if data.get("show_live") else 0
        if "show_deck" in data:
            row.show_deck = 1 if data.get("show_deck") else 0
        if "description" in data:
            text = data.get("description")
            if not isinstance(text, str):
                return jsonify(error="That isn't a description."), 400
            if len(text) > MAX_DESCRIPTION:
                return jsonify(error="That description is too long."), 413
            row.description = text.strip()
        if "title" in data and row.assignment_id is None:
            title = clean(data.get("title"), 200)
            if not title:
                return jsonify(error="Give the group a name."), 400
            row.title = title
        db.commit()
        return jsonify(ok=True, hidden=bool(row.hidden), title=row.title,
                       description=row.description, show_live=bool(row.show_live),
                       show_deck=bool(row.show_deck))
    finally:
        db.close()


@app.delete("/api/class/<int:class_id>/item/<int:item_id>")
def class_item_delete(class_id, item_id):
    """Take away a group heading or a material — neither holds anyone's
    work. Not an assignment: that leaves a class by being archived, deleted
    or moved, each of which says what it does to students' work."""
    db = SessionLocal()
    try:
        user, course, bounce = _own_class(db, class_id)
        if bounce:
            return bounce
        row = _class_item(db, course, item_id)
        if row is None or row.assignment_id is not None:
            return jsonify(error="No such group."), 404
        db.delete(row)
        db.commit()
        return jsonify(ok=True)
    finally:
        db.close()


@app.post("/api/class/<int:class_id>/order")
def class_order(class_id):
    """The page's order, top to bottom, as item ids: every item of the class,
    each once. Anything else is refused rather than half applied — a page
    out of date (another tab added something) would otherwise drop the new
    item to the bottom or lose its place."""
    db = SessionLocal()
    try:
        user, course, bounce = _own_class(db, class_id)
        if bounce:
            return bounce
        ids = (request.get_json(silent=True) or {}).get("items")
        rows = {r.id: r for r in db.query(accounts.ClassItem).filter_by(class_id=course.id)}
        if (not isinstance(ids, list) or len(ids) != len(rows)
                or not all(isinstance(i, int) for i in ids) or set(ids) != set(rows)):
            return jsonify(error="The page is out of date. Reload it and try again."), 409
        for at, i in enumerate(ids):
            rows[i].position = at
        db.commit()
        return jsonify(ok=True)
    finally:
        db.close()


@app.post("/api/assignment/<slug>/class")
def assignment_class(slug):
    """Put an assignment in a class (on top), move it to another, or take it
    out of classes (`class` empty) — back to the dashboard's list."""
    db = SessionLocal()
    try:
        user, item, bounce = _own_assignment(db, slug)
        if bounce:
            return bounce
        wanted = (request.get_json(silent=True) or {}).get("class")
        if not wanted:
            db.query(accounts.ClassItem).filter_by(assignment_id=item.id).delete()
            db.commit()
            return jsonify(ok=True, url=url_for("teacher_home"))
        try:
            course = db.query(accounts.Course).filter(accounts.Course.id == int(wanted), accounts.Course.app.in_(EDITOR_IDES), accounts.Course.teacher_id == user.id).first()
        except (TypeError, ValueError):
            course = None
        if course is None:
            return jsonify(error="No such class."), 404
        _place(db, course, item)
        return jsonify(ok=True, url=url_for("teacher_class", class_id=course.id))
    finally:
        db.close()


@app.post("/api/assignment/<slug>/copy")
def copy_assignment(slug):
    """A copy for another class — another period doing the same work. Its
    own assignment link, live link and results; its points, starter, notes
    and questions as this one has them now. Nothing students did is copied,
    and nothing is posted to Classroom: that is per class, from its page."""
    db = SessionLocal()
    try:
        user, item, bounce = _own_assignment(db, slug)
        if bounce:
            return bounce
        try:
            course = db.query(accounts.Course).filter(accounts.Course.id == int((request.get_json(silent=True) or {}).get("class")), accounts.Course.app.in_(EDITOR_IDES), accounts.Course.teacher_id == user.id).first()
        except (TypeError, ValueError):
            course = None
        if course is None:
            return jsonify(error="Choose a class to copy it to."), 404
        # The same tutorial and deck, linked (library.py): an edit to the
        # tutorial reaches every period's copy.
        # Its own IDE, kept (see duplicate_class).
        copy = accounts.Assignment(
            slug=accounts.new_id(db, accounts.Assignment), app=_ide_of(item),
            teacher_id=user.id, title=item.title, kind=item.kind,
            code=item.code, files=item.files, out_of=item.out_of,
            tutorial_id=item.tutorial_id, deck_id=item.deck_id)
        db.add(copy)
        db.commit()
        _store_quiz_keys(db, copy.id, copy.file_map().values())
        placed = _place(db, course, copy)
        # Its description comes too: it is what the class is told about it.
        was = db.query(accounts.ClassItem).filter_by(assignment_id=item.id).first()
        if was is not None and was.description:
            placed.description = was.description
            db.commit()
        return jsonify(ok=True, slug=copy.slug, course=course.name,
                       url=url_for("teacher_assignment", slug=copy.slug))
    finally:
        db.close()


def _class_rows(db, course, user=None, student=False):
    """A class's page, top to bottom: groups and assignments.

    For a student (`user`), hidden and archived assignments are left out —
    and so is a heading with nothing of theirs under it — and each row
    carries where they stand on it: turned in, and the grade. For the
    teacher, everything, hidden ones marked, archived ones apart."""
    rows = (db.query(accounts.ClassItem).filter_by(class_id=course.id)
              .order_by(accounts.ClassItem.position, accounts.ClassItem.id).all())
    ids = [r.assignment_id for r in rows if r.assignment_id]
    # Not their files or code: a class page shows titles, links and grades,
    # and `files` holds data files (a Netflix CSV is 1.7 MB a copy). Every
    # student's every load of the class page read them all, which helped
    # push PyIDE over its memory limit (Nov 2026).
    items = ({a.id: a for a in db.query(accounts.Assignment)
              .options(defer(accounts.Assignment.files), defer(accounts.Assignment.code))
              .filter(accounts.Assignment.id.in_(ids))} if ids else {})
    lessons = {}
    for live in (db.query(accounts.LiveSession)
                   .filter(accounts.LiveSession.assignment_id.in_(ids),
                           accounts.LiveSession.host_id == course.teacher_id,
                           accounts.LiveSession.app.in_(EDITOR_IDES))
                   .order_by(accounts.LiveSession.started_at,
                             accounts.LiveSession.id) if ids else []):
        lessons[live.assignment_id] = live          # the newest wins
    subs = {}
    quests_done = set()
    if student and user is not None and ids:
        subs = {s.assignment_id: s for s in db.query(accounts.Submission)
                .filter(accounts.Submission.student_id == user.id,
                        accounts.Submission.assignment_id.in_(ids))}
        quests_done = _quests_done(db, user)
    # Where each was posted in Google Classroom, for the teacher's tag. From
    # the posts PyIDE made (ClassroomPost), not asked of Google: the page
    # should not wait on it, and a post deleted there is found and forgotten
    # by the assignment's own page and by Sync.
    posted = {}
    if not student and ids:
        for p in (db.query(accounts.ClassroomPost)
                    .filter(accounts.ClassroomPost.assignment_id.in_(ids))
                    .order_by(accounts.ClassroomPost.id)):
            posted.setdefault(p.assignment_id, []).append(p.course_name or "a class")
    # Long responses turned in and not marked: "needs grading" on the row.
    waiting = _ungraded(db, ids) if not student else {}
    # Turned in, and the grade not in Classroom yet — not graded, graded and
    # not sent, or changed since the last Sync — for each assignment that
    # was posted there. The same test as each student's "not in Classroom
    # yet" on the assignment's page (_is_synced), so the two always agree.
    # Whether the teacher has then pressed Return in Classroom is not known
    # here: Sync sends draft grades and the return happens on Google's side,
    # and asking Google on every load of this page would make it crawl.
    unsent, sent_to = {}, set()
    if not student and ids:
        sent_to = {p.assignment_id for p in db.query(accounts.ClassroomPost.assignment_id)
                   .filter(accounts.ClassroomPost.assignment_id.in_(ids))}
        sent_to |= {a.id for a in items.values() if a.classroom_work_id}
        earned_by = {aid: _earned(db, aid) for aid in sent_to}
        for sub in (db.query(accounts.Submission)
                      .filter(accounts.Submission.assignment_id.in_(list(sent_to)))
                    if sent_to else []):
            total = _total(sub.score, earned_by[sub.assignment_id].get(sub.student_id))
            if not _is_synced(sub, total):
                unsent[sub.assignment_id] = unsent.get(sub.assignment_id, 0) + 1
    counts = {}
    if not student and ids:
        for aid, n in (db.query(accounts.Submission.assignment_id, func.count())
                         .filter(accounts.Submission.assignment_id.in_(ids))
                         .group_by(accounts.Submission.assignment_id)):
            counts[aid] = n

    out, archived = [], []
    for r in rows:
        if r.kind == "material":
            if student and r.hidden:
                continue
            out.append({"group": False, "material": True, "id": r.id,
                        "title": r.title, "description": r.description or "",
                        "hidden": bool(r.hidden)})
            continue
        if r.assignment_id is None:
            out.append({"group": True, "id": r.id, "title": r.title,
                        "description": r.description or ""})
            continue
        a = items.get(r.assignment_id)
        if a is None:
            continue
        # Archived ones go to `archived` below, which a student never gets.
        # Assigned (not hidden), its Watch Teacher Lecture and its live link are
        # three separate switches (the teacher, Nov 2026: "make all of those
        # things independent of each other"). A row that isn't assigned still
        # reaches a signed-in student when its lecture or live link is shown,
        # with only that button: no Open Assignment, no grade. The view-only
        # link (no user) has neither button, so it still gets nothing.
        lecture_only = bool(r.show_deck) and bool(a.deck_id) and a.kind not in ("lab", "discussion")
        live_only = bool(r.show_live) and a.kind not in ("lab", "discussion")
        if student and r.hidden and (user is None or not (lecture_only or live_only)):
            continue
        live = lessons.get(a.id)
        row = {"group": False, "material": False, "id": r.id, "slug": a.slug,
               "title": a.title,
               "description": r.description or "",
               "kind": a.kind, "hidden": bool(r.hidden), "closed": bool(a.closed),
               "live_code": live.code if live else "",
               "on_air": bool(live and not live.ended),
               # View teacher lesson. Labs are never live.
               "has_deck": bool(a.deck_id) and a.kind not in ("lab", "discussion"),
               "show_live": bool(r.show_live),
               "show_deck": bool(r.show_deck),
               "out_of": a.out_of or "", "count": counts.get(a.id, 0),
               # A quest: an assignment with an XP reward for full marks.
               "quest_xp": a.xp_bonus or 0,
               "waiting": waiting.get(a.id, 0),
               # None when it isn't in Classroom: there is nowhere to send.
               "unsent": unsent.get(a.id, 0) if a.id in sent_to else None,
               # A post from the first version still in the assignment's own
               # columns counts too; its page moves it into ClassroomPost.
               "posted": posted.get(a.id) or ([a.classroom_course_name or "a class"]
                                             if a.classroom_work_id else [])}
        if student:
            sub = subs.get(a.id)
            # A quiz's points (`quiz: yes`) are the teacher's to tell (My work says why).
            earned = _earned(db, a.id).get(user.id) if user and not _is_quiz(a) else None
            total = _total(sub.score if sub else None, earned)
            # The live link only if the teacher shows it — or it is on the
            # air now, when hiding it would hide the lesson from the class.
            # Not for one that isn't assigned: there the switch alone decides.
            if not (r.show_live or (row["on_air"] and not r.hidden)):
                row["live_code"] = ""
            # Watch Teacher Lecture only where the teacher shows it.
            if not r.show_deck:
                row["has_deck"] = False
            row.update(
                # False: shown only for its lecture or live link (above).
                assigned=not r.hidden,
                turned_in=bool(sub),
                grade=_score_text(total),
                quest_done=a.id in quests_done,
                # What they turned in, frozen — the teacher asked for this
                # to be what the title opens. A lesson's turn-in has no
                # snapshot; its link is the lesson.
                open_url=(url_for("view_shared", slug=sub.snippet_slug)
                          if sub and sub.snippet_slug
                          else url_for("open_assignment", slug=a.slug)))
        (archived if a.archived else out).append(row)
    if student:
        # A heading with nothing of theirs under it says nothing to them.
        kept = []
        for i, row in enumerate(out):
            if row["group"] and (i + 1 >= len(out) or out[i + 1]["group"]):
                continue
            kept.append(row)
        out = kept
    return out, archived


@app.get("/teacher/class/<int:class_id>")
def teacher_class(class_id):
    db = SessionLocal()
    try:
        user, bounce = _require_teacher(db)
        if bounce:
            return bounce
        course = db.query(accounts.Course).filter(accounts.Course.id == class_id, accounts.Course.app.in_(EDITOR_IDES)).first()
        if course is None or course.teacher_id != user.id:
            abort(404)
        rows, archived = _class_rows(db, course)
        others = [c for c in _my_classes(db, user) if c.id != course.id]
        roster = (db.query(accounts.Enrollment).filter_by(class_id=course.id)
                    .order_by(accounts.Enrollment.name, accounts.Enrollment.email).all())
        link = _classroom_link(db, user) if classroom_configured() else None
        ctx = user_context(db)
        ctx.update(course=course, rows=rows, archived=archived, others=others,
                   roster=roster, classroom_connected=link is not None,
                   photos_waiting=(len(_pending_photos(db, course))
                                   + len(_class_requests(db, course, user))),
                   classroom_on=classroom_configured(),
                   view_url=url_for("class_view", token=_view_token(db, course),
                                    _external=True, _scheme=_scheme()))
        return render_template("class_teacher.html", **ctx)
    finally:
        db.close()


# --------------------------------------------------------------------------
# A class's view-only link
# --------------------------------------------------------------------------
# For administrators: the class's page as a student sees it, and every
# assignment on it openable — to look at, and to Run — without being one of
# the class. Nothing reached through it saves, turns in, answers or takes
# attendance, WHOEVER opens it: an administrator is often signed in here
# with their school account, and the ordinary assignment link would make
# them a draft, the automatic turn-in would hand it in, and they would turn
# up in the teacher's results. So these pages are rendered as for nobody
# signed in, and link only to each other.
#
# No live links: a live lesson takes attendance and keeps the visitor's
# typing, and watching one is not what the link is for.

def _view_token(db, course):
    """The class's view-only token, made now if it has none. Two workers
    making one at once write only where it is still empty, so they agree."""
    if not course.view_token:
        (db.query(accounts.Course)
           .filter(accounts.Course.id == course.id, accounts.Course.view_token == "")
           .update({"view_token": secrets.token_urlsafe(12)}, synchronize_session=False))
        db.commit()
        db.refresh(course)
    return course.view_token


def _viewed_class(db, token):
    if not token or not re.fullmatch(r"[A-Za-z0-9_-]{8,32}", token):
        return None
    return db.query(accounts.Course).filter(accounts.Course.view_token == token, accounts.Course.app.in_(EDITOR_IDES)).first()


def _as_visitor(db):
    """A page's context as for nobody signed in, whoever is."""
    ctx = user_context(db)
    ctx.update(user=None, user_name="", user_email="", is_teacher=False, my_classes=[])
    return ctx


@app.get("/view/<token>")
def class_view(token):
    db = SessionLocal()
    try:
        course = _viewed_class(db, token)
        if course is None:
            return render_template("404.html", message="That view-only link isn't "
                                   "one any more. Ask the teacher for the new one."), 404
        rows, _ = _class_rows(db, course, student=True)
        ctx = _as_visitor(db)
        ctx.update(course=course, rows=rows, preview=False, visitor=token,
                   attend_class=None)
        return render_template("class_student.html", **ctx)
    finally:
        db.close()


@app.get("/view/<token>/a/<slug>")
def class_view_item(token, slug):
    """One assignment of the class, through its view-only link: the starter
    code, runnable and read-only, or a lesson's slides; the answer keys out,
    as from every other exit. Only one the class's students can see — not
    hidden, not archived, and in this class."""
    db = SessionLocal()
    try:
        course = _viewed_class(db, token)
        item = db.query(accounts.Assignment).filter(accounts.Assignment.slug == slug, accounts.Assignment.app.in_(EDITOR_IDES)).first()
        placed = (db.query(accounts.ClassItem).filter_by(
                     class_id=course.id, assignment_id=item.id).first()
                  if course is not None and item is not None else None)
        if placed is None or placed.hidden or item.archived:
            abort(404)
        ctx = _as_visitor(db)
        ctx.update(visitor=token, course=course)
        return _visitor_page(item, ctx)
    finally:
        db.close()


def _visitor_page(item, ctx, preview=None):
    """An assignment as a visitor gets it (a class's view-only link, the
    curriculum link): the starter code, runnable and read-only, or a
    lesson's slides; the answer keys out, as from every other exit.

    `preview` (the curriculum link's): a project opens as the teacher's
    Student preview does instead (Dec 2026, the teacher: it opened "an older
    version of preview that still displays the editor") — the reading
    slides full screen, the locks, ▶ Play, the editor from the warm-up,
    Go to slide, storage in memory. Still a visitor's: nobody is signed in
    as far as the page knows (_as_visitor), viewOnly keeps the questions
    unanswerable, and no assignment slug goes to the page, so no hint,
    check or puzzle is posted under whoever's cookie came along."""
    if _is_lesson(item):
        ctx.update(item=item, notes=quiz.redact(_lesson_notes(item)),
                   submitted_at="", live=None, waiting=False, is_host=False,
                   attend_class=None)
        return render_template("lesson.html", **ctx)
    if _is_lab(item) and _lab_of(item) is not None:
        # The lab, kept in the visitor's browser and saved nowhere.
        ctx.update(scenario=_lab_of(item), lab_item=item, lab_saves=False,
                   lab_notes=_lab_notes(item), attend_class=None)
        return render_template("lab_sandbox.html", **ctx)
    if _is_discussion(item):
        # The teacher's post only: the class's posts carry their names,
        # and the view-only link is for people who aren't the class.
        ctx.update(item=item, prompt=quiz.redact(item.file_map().get(_notes_name(item), "")),
                   rules=_discussion_rules(item), is_teacher=False, can_post=False,
                   signed_in=False, attend_class=None)
        return render_template("discussion.html", **ctx)
    # Its own IDE's page: a web or Flask project read as Python showed its
    # page's HTML as a Python program.
    ctx.update(ide=_ide_of(item), code=item.code, files=quiz.redact_files(item.file_map()),
               title=item.title, author="", readonly=not preview, authoring=False,
               slug=None, shared_at=None)
    if preview:
        ctx.update(student_preview=preview)
    return render_template("index.html", **ctx)


@app.post("/api/class/<int:class_id>/view-link")
def renew_view_link(class_id):
    """A new view-only link for the class; the old one stops working."""
    db = SessionLocal()
    try:
        user, bounce = _require_teacher(db)
        if bounce:
            return jsonify(error="Only the class's teacher can do that."), 403
        course = db.query(accounts.Course).filter(accounts.Course.id == class_id, accounts.Course.app.in_(EDITOR_IDES)).first()
        if course is None or course.teacher_id != user.id:
            return jsonify(error="That isn't one of your classes."), 404
        course.view_token = secrets.token_urlsafe(12)
        db.commit()
        return jsonify(url=url_for("class_view", token=course.view_token,
                                   _external=True, _scheme=_scheme()))
    finally:
        db.close()


# --------------------------------------------------------------------------
# The curriculum link
# --------------------------------------------------------------------------
# For observers (Dec 2026, the teacher: people from his CHS classes coming to
# watch him teach should see the whole curriculum, not only what's live).
# One link for ALL of a teacher's classes, hidden assignments included and
# marked "Not assigned yet"; each opens as the view-only link opens it (a
# visitor's page: nothing saved, answered, turned in or recorded, whoever is
# signed in), and the assignment's teacher slides open from it. Never an
# answer key (the teacher's choice): notes go out redacted as from every
# other exit. No names, grades or leaderboards: the page is built here from
# the classes' rows, never from what the class page shows students. No
# expiry (the teacher's choice); New link on the dashboard ends the old one.
# Archived assignments are left out: they're the past, not the curriculum.

def _curriculum_token(db, user):
    row = db.query(CurriculumLink).filter_by(teacher_id=user.id).first()
    if row is None:
        row = CurriculumLink(teacher_id=user.id, token=secrets.token_urlsafe(12))
        db.add(row)
        try:
            db.commit()
        except IntegrityError:
            # Two workers making one at once: the first one's stands.
            db.rollback()
            row = db.query(CurriculumLink).filter_by(teacher_id=user.id).first()
    return row.token


def _curriculum_teacher(db, token):
    """The teacher whose curriculum link this is, or None."""
    if not token or not re.fullmatch(r"[A-Za-z0-9_-]{8,40}", token):
        return None
    row = db.query(CurriculumLink).filter_by(token=token).first()
    return db.query(accounts.User).filter_by(id=row.teacher_id).first() if row else None


def _curriculum_item(db, teacher, slug):
    """An assignment in one of the teacher's classes, not archived, or None."""
    item = db.query(accounts.Assignment).filter(accounts.Assignment.slug == slug,
                                                accounts.Assignment.app.in_(EDITOR_IDES)).first()
    if item is None or item.archived or item.teacher_id != teacher.id:
        return None, None
    course = (db.query(accounts.Course)
                .join(accounts.ClassItem, accounts.ClassItem.class_id == accounts.Course.id)
                .filter(accounts.ClassItem.assignment_id == item.id,
                        accounts.Course.teacher_id == teacher.id,
                        accounts.Course.app.in_(EDITOR_IDES))
                .order_by(accounts.Course.id).first())
    return (item, course) if course is not None else (None, None)


def _has_deck(db, item):
    return bool(item.deck_id) or db.query(TeacherDeck.id).filter_by(assignment_id=item.id).first() is not None


@app.get("/curriculum/<token>")
def curriculum(token):
    db = SessionLocal()
    try:
        teacher = _curriculum_teacher(db, token)
        if teacher is None:
            return render_template("404.html", message="That curriculum link isn't "
                                   "one any more. Ask the teacher for the new one."), 404
        classes = (db.query(accounts.Course)
                     .filter(accounts.Course.teacher_id == teacher.id, accounts.Course.app.in_(EDITOR_IDES))
                     .order_by(accounts.Course.name, accounts.Course.id).all())
        out = []
        for course in classes:
            rows = (db.query(accounts.ClassItem).filter_by(class_id=course.id)
                      .order_by(accounts.ClassItem.position, accounts.ClassItem.id).all())
            ids = [r.assignment_id for r in rows if r.assignment_id]
            items = ({a.id: a for a in db.query(accounts.Assignment)
                      .options(defer(accounts.Assignment.files), defer(accounts.Assignment.code))
                      .filter(accounts.Assignment.id.in_(ids))} if ids else {})
            decks = ({d.assignment_id for d in db.query(TeacherDeck.assignment_id)
                      .filter(TeacherDeck.assignment_id.in_(ids))} if ids else set())
            entries = []
            for r in rows:
                if r.kind == "material":
                    continue
                if r.assignment_id is None:
                    entries.append({"group": True, "title": r.title})
                    continue
                a = items.get(r.assignment_id)
                if a is None or a.archived:
                    continue
                entries.append({"group": False, "title": a.title, "slug": a.slug, "kind": a.kind,
                                "ide": _ide_of(a), "hidden": bool(r.hidden),
                                "deck": (bool(a.deck_id) or a.id in decks) and a.kind not in ("lab", "discussion")})
            # A heading with nothing under it says nothing.
            kept = [e for k, e in enumerate(entries)
                    if not e["group"] or any(not x["group"] for x in entries[k + 1:k + 2])]
            if any(not e["group"] for e in kept):
                out.append({"name": course.name, "entries": kept})
        ctx = _as_visitor(db)
        ctx.update(classes=out, token=token, teacher_name=(teacher.name or "").strip())
        return render_template("curriculum.html", **ctx)
    finally:
        db.close()


@app.get("/curriculum/<token>/a/<slug>")
def curriculum_item(token, slug):
    db = SessionLocal()
    try:
        teacher = _curriculum_teacher(db, token)
        item, course = _curriculum_item(db, teacher, slug) if teacher else (None, None)
        if item is None:
            abort(404)
        ctx = _as_visitor(db)
        ctx.update(visitor=token, course=course,
                   visitor_back=url_for("curriculum", token=token), visitor_back_label="All classes",
                   visitor_deck=(url_for("curriculum_slides", token=token, slug=slug)
                                 if _has_deck(db, item) and item.kind not in ("lab", "discussion") else None))
        # As the teacher's 👁 Student preview, with no Level menu: a view-only
        # page shows each level's boxes with the Teacher view bar to switch.
        return _visitor_page(item, ctx, preview={
            "exit": url_for("curriculum", token=token), "level": "easy", "levels": False,
            "url": url_for("curriculum_item", token=token, slug=slug)})
    finally:
        db.close()


#: Ahead of a deck sent through the curriculum link: the decks keep their
#: class list and scores in localStorage, and the page is sandboxed below
#: with no origin, where touching localStorage throws. In memory instead,
#: so a deck runs and keeps nothing.
_DECK_STORAGE_SHIM = ("<script>(function(){var m={};var s={getItem:function(k){return k in m?m[k]:null},"
                      "setItem:function(k,v){m[k]=String(v)},removeItem:function(k){delete m[k]},"
                      "clear:function(){m={}},key:function(i){return Object.keys(m)[i]||null},"
                      "get length(){return Object.keys(m).length}};"
                      "try{Object.defineProperty(window,'localStorage',{value:s,configurable:true});"
                      "Object.defineProperty(window,'sessionStorage',{value:s,configurable:true})}catch(e){}})();</script>")


@app.get("/curriculum/<token>/slides/<slug>")
def curriculum_slides(token, slug):
    """The assignment's teacher slides, for an observer. The teacher's own
    copy runs with the teacher's sign-in (teacher_deck), which is why it is
    never served to anyone else as it is. Here it is SANDBOXED (scripts,
    no origin): it can't reach this site's cookies or storage as whoever
    opens it, so a student given the link runs nothing as themselves."""
    db = SessionLocal()
    try:
        teacher = _curriculum_teacher(db, token)
        item, _ = _curriculum_item(db, teacher, slug) if teacher else (None, None)
        if item is None or item.kind in ("lab", "discussion"):
            abort(404)
        deck = _deck_of(db, item)
        if deck is None:
            abort(404)
        page = deck.html
        m = re.search(r"<head[^>]*>", page, re.I)
        page = page[:m.end()] + _DECK_STORAGE_SHIM + page[m.end():] if m else _DECK_STORAGE_SHIM + page
        resp = Response(page, mimetype="text/html")
        resp.headers["X-Content-Type-Options"] = "nosniff"
        resp.headers["Content-Security-Policy"] = ("sandbox allow-scripts allow-popups allow-modals allow-forms; "
                                                   "frame-ancestors 'self'")
        return resp
    finally:
        db.close()


@app.post("/api/curriculum-link")
def renew_curriculum_link():
    """A new curriculum link; the old one stops working at once."""
    db = SessionLocal()
    try:
        user, bounce = _require_teacher(db)
        if bounce:
            return jsonify(error="Only a teacher can do that."), 403
        row = db.query(CurriculumLink).filter_by(teacher_id=user.id).first()
        if row is None:
            _curriculum_token(db, user)
            row = db.query(CurriculumLink).filter_by(teacher_id=user.id).first()
        row.token = secrets.token_urlsafe(12)
        db.commit()
        return jsonify(url=url_for("curriculum", token=row.token, _external=True, _scheme=_scheme()))
    finally:
        db.close()


@app.get("/class/<int:class_id>")
def student_class(class_id):
    """A class's page as its students see it — and as its teacher sees it
    from here, to check what the class sees.

    Only to a student on the roster (by email) or the teacher. Anyone else
    is told it is not one of their classes, which says nothing about what
    is in it."""
    db = SessionLocal()
    try:
        user = current_user(db)
        if user is None:
            return redirect(url_for("login", next=request.path))
        course = db.query(accounts.Course).filter(accounts.Course.id == class_id, accounts.Course.app.in_(EDITOR_IDES)).first()
        teacher = course is not None and course.teacher_id == user.id
        enrolled = course is not None and db.query(accounts.Enrollment).filter_by(
            class_id=course.id, email=(user.email or "").lower()).first() is not None
        if not (teacher or enrolled):
            return render_template("404.html", message="That isn't one of your classes."), 404
        rows, _ = _class_rows(db, course, user=user, student=True)
        ctx = user_context(db)
        ctx.update(course=course, rows=rows, preview=teacher,
                   board=_board(db, course, me=user),
                   all_board=_all_classes_board(db, course.teacher_id, me=user),
                   latest_event=_latest_event(db, course),
                   board_hidden=bool(user.board_hidden) and not teacher,
                   attend_class=_attend(db, user, course, "Class page"))
        return render_template("class_student.html", **ctx)
    finally:
        db.close()


# --------------------------------------------------------------------------
# Downloading the library
# --------------------------------------------------------------------------
# Two zips from the library page (Dec 2026, the teacher), both in folders
# Class / Unit (a unit is a heading on the class page), lessons numbered in
# the class page's order:
#   ⬇ Download all — the BACKUP: every tutorial as its .md and every teacher
#     deck as its .html, exactly as kept, plus the pictures they use. For the
#     end of the school year (the teacher planned to download every lesson).
#   ⬇ Offline lessons — for OTHER TEACHERS, who want the lessons "but don't
#     want to use the whole ide": the classes the teacher ticks, each lesson
#     a web page that works opened from disk (offline_lesson.html), its
#     answer key a separate page (the teacher's choice: the slides can go to
#     students), and its teacher slides. Python runs when there's internet.
# A tutorial linked to several classes (Period 4's and Period 7's copy) is
# put in once, under the first class it's in. A Flask app's runtime, the A+
# lab's machine and a discussion's posts aren't in it: those are the IDE's.
# Built in a temporary file, never whole in memory: the server has hit its
# memory limit before, and decks can be megabytes each.

_ZIP_BAD = re.compile(r'[\\/:*?"<>|\x00-\x1f]+')
#: A picture in the notes, on this site (/img/<slug>) or written out whole.
_IMG_REF = re.compile(r'(?:https?://[^\s/()"\'<>]+)?/img/([A-Za-z0-9_-]{1,16})\b')
_IMG_EXT = {"image/png": "png", "image/jpeg": "jpg", "image/gif": "gif", "image/webp": "webp"}


def _zip_name(text, fallback="Untitled"):
    """A file or folder name every computer takes: no slashes, colons or the
    like (a title "Day 3: Loops" made a folder "Day 3" with "Loops" in it)."""
    name = _ZIP_BAD.sub("-", (text or "").strip()).strip(" .-")
    return (name or fallback)[:80].rstrip(" .") or fallback


def _zip_deck_of(db, item):
    """An assignment's teacher deck as (library id or None, title, html), or
    None. Not app.py's _deck_of (the TeacherDeck row): named the same, this
    one replaced it, and the curriculum link's slides failed."""
    if item.deck_id:
        d = db.get(accounts.LibraryItem, item.deck_id)
        if d is not None and d.kind == "deck" and d.teacher_id == item.teacher_id:
            return d.id, d.title, d.body
    old = db.query(TeacherDeck).filter_by(assignment_id=item.id).first()
    return (None, old.name or item.title, old.html) if old is not None else None


def _library_plan(db, teacher, class_ids=None, units=None):
    """Every lesson in the teacher's classes, in class-page order: a list of
    dicts (cls, unit, title, notes, ide, deck, tutorial_id). `class_ids`
    picks classes; None is all. `units` picks units within them: their
    heading rows' ids, 0 for what sits above a class's first heading; None
    is every unit. Archived assignments and materials are left out, and a
    tutorial already met is not met again."""
    q = db.query(accounts.Course).filter(accounts.Course.teacher_id == teacher.id,
                                       accounts.Course.app.in_(EDITOR_IDES))
    if class_ids is not None:
        q = q.filter(accounts.Course.id.in_(list(class_ids) or [0]))
    seen, out = set(), []
    for course in q.order_by(accounts.Course.name, accounts.Course.id).all():
        unit, unit_id = "", 0
        rows = (db.query(accounts.ClassItem).filter_by(class_id=course.id)
                  .order_by(accounts.ClassItem.position, accounts.ClassItem.id).all())
        for r in rows:
            if r.kind == "material":
                continue
            if r.assignment_id is None:
                unit, unit_id = r.title or "", r.id
                continue
            if units is not None and unit_id not in units:
                continue
            a = db.get(accounts.Assignment, r.assignment_id)
            if a is None or a.archived or a.teacher_id != teacher.id:
                continue
            tut = db.get(accounts.LibraryItem, a.tutorial_id) if a.tutorial_id else None
            if tut is not None and (tut.kind != "tutorial" or tut.teacher_id != teacher.id):
                tut = None
            mark = ("t", tut.id) if tut is not None else ("a", a.id)
            if mark in seen:
                continue
            seen.add(mark)
            out.append({"cls": course.name, "unit": unit, "title": tut.title if tut is not None else a.title,
                        "notes": tut.body if tut is not None else (a.file_map().get(_notes_name(a)) or ""),
                        "ide": _ide_of(a), "deck": _zip_deck_of(db, a),
                        "tutorial_id": tut.id if tut is not None else None})
    return out


def _zip_paths(plan, top):
    """Each lesson's folder and numbered name ("03 Loops"), unique in its
    folder, in the plan's order. Changes the plan's dicts in place."""
    count, used = {}, {}
    for e in plan:
        folder = top + _zip_name(e["cls"], "Class") + "/" + (_zip_name(e["unit"]) + "/" if e["unit"].strip() else "")
        count[folder] = count.get(folder, 0) + 1
        base = "%02d %s" % (count[folder], _zip_name(e["title"]))
        name, n = base, 2
        while (folder, name) in used:
            name, n = "%s (%d)" % (base, n), n + 1
        used[(folder, name)] = True
        e["folder"], e["name"] = folder, name


def _zip_images(db, texts):
    """The pictures the texts use, {slug: (filename, bytes)}."""
    slugs = set()
    for t in texts:
        slugs.update(_IMG_REF.findall(t or ""))
    if not slugs:
        return {}
    rows = db.query(accounts.Image).filter(accounts.Image.slug.in_(sorted(slugs))).all()
    return {i.slug: ("%s.%s" % (i.slug, _IMG_EXT.get(i.content_type, "img")), i.data) for i in rows}


def _send_zip(fill, name):
    import tempfile
    import zipfile
    f = tempfile.SpooledTemporaryFile(max_size=32 * 1024 * 1024)
    with zipfile.ZipFile(f, "w", zipfile.ZIP_DEFLATED) as z:
        fill(z)
    f.seek(0)
    return send_file(f, mimetype="application/zip", as_attachment=True, download_name=name)


def _library_backup(db, teacher):
    top = "Online IDE library %s/" % datetime.now(timezone.utc).strftime("%Y-%m-%d")
    plan = _library_plan(db, teacher)
    _zip_paths(plan, top)
    # The library's items no class reaches (unlinked, or only on archived
    # assignments): kept too, under "Not in a class".
    tut_ids = {e["tutorial_id"] for e in plan if e["tutorial_id"]}
    deck_ids = {e["deck"][0] for e in plan if e["deck"] and e["deck"][0]}
    rest = (db.query(accounts.LibraryItem)
              .filter(accounts.LibraryItem.teacher_id == teacher.id, accounts.LibraryItem.app.in_(EDITOR_IDES),
                      accounts.LibraryItem.archived == 0)
              .order_by(accounts.LibraryItem.title).all())
    rest = [i for i in rest if (i.id not in tut_ids if i.kind == "tutorial" else i.id not in deck_ids)]
    images = _zip_images(db, [e["notes"] for e in plan] + [e["deck"][2] for e in plan if e["deck"]]
                         + [i.body for i in rest])

    def fill(z):
        for e in plan:
            z.writestr(e["folder"] + e["name"] + ".md", e["notes"])
            if e["deck"]:
                z.writestr(e["folder"] + e["name"] + " - teacher slides.html", e["deck"][2])
        names = set()
        for i in rest:
            base = _zip_name(i.title)
            name, n = base, 2
            while name in names:
                name, n = "%s (%d)" % (base, n), n + 1
            names.add(name)
            ext = ".md" if i.kind == "tutorial" else ".html"
            z.writestr(top + "Not in a class/" + name + ext, i.body or "")
        for fname, data in images.values():
            z.writestr(top + "images/" + fname, data)
        z.writestr(top + "README.txt", (
            "Your Online IDE library, downloaded %s.\n\n"
            "Each class is a folder, each unit a folder inside it, and each lesson is its\n"
            "tutorial as you wrote it (.md), with its teacher slides (.html) beside it.\n"
            "A tutorial used in more than one class is in the first one only.\n"
            "\"Not in a class\" has the tutorials and decks no class uses.\n"
            "The notes point at their pictures as /img/<name>; the pictures are in images/.\n"
            "Any of these can be put back with the library's Upload.\n")
            % datetime.now(timezone.utc).strftime("%Y-%m-%d"))
    return _send_zip(fill, top.rstrip("/") + ".zip")


#: What the offline pages load, from static/ into the zip's assets/.
_OFFLINE_ASSETS = ["style.css", "site_look.css", "logo.svg", "notes.js", "checks_in_notes.js", "autograde.js",
                   "runtime.js", "snippets.js", "turtle_src.js", "code_box.js", "puzzle.js", "try_show.js", "try_preview.js",
                   "offline_lesson.js", "web/autograde.js", "web/runner.js", "flask/autograde.js"]
_OFFLINE_VENDOR = ["codemirror.min.css", "codemirror.min.js", "python.min.js", "xml.min.js",
                   "javascript.min.js", "css.min.js", "htmlmixed.min.js"]


def _offline_assets(z, top):
    import urllib.parse
    static = os.path.join(os.path.dirname(os.path.abspath(__file__)), "static")
    for name in _OFFLINE_ASSETS:
        z.write(os.path.join(static, name), top + "assets/" + name)
    for name in _OFFLINE_VENDOR:
        z.write(os.path.join(static, "presmaker", "vendor", name), top + "assets/" + name)
    for name in sorted(os.listdir(os.path.join(static, "scene"))):
        if not name.startswith("."):
            z.write(os.path.join(static, "scene", name), top + "assets/scene/" + name)
    # Chrome won't start a worker from a file, nor a module worker from a
    # blob, on a page opened from disk; from a data: address it will
    # (snippets.js's IDE_SNIPPET_WORKER).
    with open(os.path.join(static, "snippet_worker.js"), encoding="utf-8") as fh:
        src = fh.read()
    z.writestr(top + "assets/snippet_worker_data.js",
               "/* snippet_worker.js, as a data: address (snippets.js IDE_SNIPPET_WORKER). */\n"
               "window.IDE_SNIPPET_WORKER = %s;\n"
               % json.dumps("data:text/javascript;charset=utf-8," + urllib.parse.quote(src)))


def _library_offline(db, teacher, class_ids, units=None, name=""):
    from urllib.parse import quote as _q
    top = "%s %s/" % (_zip_name(name or "Online IDE lessons"), datetime.now(timezone.utc).strftime("%Y-%m-%d"))
    plan = _library_plan(db, teacher, class_ids, units)
    _zip_paths(plan, top)
    images = _zip_images(db, [e["notes"] for e in plan])

    def href(path):
        # A link from one page in the zip to another: each part made safe for a URL.
        return "/".join(_q(p) for p in path.split("/"))

    def fill(z):
        _offline_assets(z, top)
        for fname, data in images.values():
            z.writestr(top + "images/" + fname, data)
        index = []
        for e in plan:
            depth = e["folder"][len(top):].count("/")
            root = "../" * depth
            notes = quiz.redact(e["notes"])
            notes = _IMG_REF.sub(lambda m: (root + "images/" + images[m.group(1)][0]) if m.group(1) in images
                                 else m.group(0), notes)
            key = answer_key.build(e["notes"])
            key_name = e["name"] + " - answer key.html" if key else ""
            deck_name = e["name"] + " - teacher slides.html" if e["deck"] else ""
            z.writestr(e["folder"] + e["name"] + ".html", render_template(
                "offline_lesson.html", title=e["title"], notes=notes, ide=e["ide"], root=root,
                key_href=href(key_name) if key else "", deck_href=href(deck_name) if deck_name else ""))
            if key:
                z.writestr(e["folder"] + key_name, render_template(
                    "offline_key.html", title=e["title"], root=root, ide=e["ide"], key=key,
                    missing=answer_key.missing(e["notes"]), lesson_href=href(e["name"] + ".html")))
            if deck_name:
                z.writestr(e["folder"] + deck_name, e["deck"][2])
            here = href(e["folder"][len(top):])
            index.append((e, here + href(e["name"] + ".html"), here + href(key_name) if key else "",
                          here + href(deck_name) if deck_name else ""))
        classes = []
        for e, page, key, deck in index:
            if not classes or classes[-1]["name"] != e["cls"]:
                classes.append({"name": e["cls"], "units": []})
            units = classes[-1]["units"]
            if not units or units[-1]["name"] != e["unit"]:
                units.append({"name": e["unit"], "lessons": []})
            units[-1]["lessons"].append({"title": e["title"], "href": page, "key_href": key, "deck_href": deck})
        z.writestr(top + "index.html", render_template("offline_index.html", classes=classes,
                                                       heading="Online IDE lessons"))
    return _send_zip(fill, top.rstrip("/") + ".zip")


@app.get("/teacher/tutorials/download/backup")
def library_download_backup():
    db = SessionLocal()
    try:
        user, bounce = _require_teacher(db)
        if bounce:
            return bounce
        return _library_backup(db, user)
    finally:
        db.close()


@app.get("/teacher/class/<int:class_id>/offline")
def class_download_offline(class_id):
    """One class's offline lessons, from its own page (Dec 2026, the teacher:
    "in each class with the option to just download individual units").
    `unit`: the units ticked, each a heading row's id, 0 for the lessons
    above the first heading."""
    db = SessionLocal()
    try:
        user, course, bounce = _own_class(db, class_id)
        if bounce:
            return bounce
        units = {int(u) for u in request.args.getlist("unit") if u.isdigit()}
        if not units:
            return Response("Pick at least one unit.", 400)
        return _library_offline(db, user, {course.id}, units, name=course.name + " lessons")
    finally:
        db.close()


@app.get("/teacher/tutorials/download/offline")
def library_download_offline():
    db = SessionLocal()
    try:
        user, bounce = _require_teacher(db)
        if bounce:
            return bounce
        ids = {int(c) for c in request.args.getlist("class") if c.isdigit()}
        if not ids:
            return Response("Pick at least one class.", 400)
        return _library_offline(db, user, ids)
    finally:
        db.close()


# --------------------------------------------------------------------------
# Attendance
# --------------------------------------------------------------------------
# Who came into a class, when, and for how long (accounts.Visit). Recorded
# when a signed-in student opens the class's page, one of its assignments
# or its live lesson, and kept going by the page's beat (/api/alive).
# Anyone signed in who opens the class's work is recorded, not only the
# roster: a student missing from an unsynced roster still came, and the
# teacher's page marks them as not on it.

def _attend(db, user, course, place):
    """Note that `user` is in `course` now, at `place` (what they opened,
    for the time log; "" adds nothing). The class's id if it was noted —
    which is what the page's beat should carry — else None.

    Never raises: a student opening their work must not fail because the
    register could not be written."""
    if user is None or course is None:
        return None
    if course.teacher_id == user.id or accounts.is_teacher(user.email):
        return None
    try:
        t = accounts.now()
        cutoff = t - timedelta(minutes=accounts.VISIT_GAP_MINUTES)
        row = (db.query(accounts.Visit)
                 .filter(accounts.Visit.class_id == course.id,
                         accounts.Visit.user_id == user.id,
                         accounts.Visit.last_at >= cutoff)
                 .order_by(accounts.Visit.last_at.desc()).first())
        if row is None:
            # The roster's name first: it is the one the teacher knows.
            on = db.query(accounts.Enrollment).filter_by(
                class_id=course.id, email=(user.email or "").lower()).first()
            row = accounts.Visit(
                class_id=course.id, user_id=user.id,
                email=(user.email or "")[:320],
                name=((on.name if on is not None and on.name else "")
                      or user.display_name())[:200],
                places="", started_at=t)
            db.add(row)
        row.last_at = t
        place = (place or "").replace("\n", " ").strip()[:200]
        had = [p for p in (row.places or "").split("\n") if p]
        # Past 500 characters the rest of the sitting's places are dropped:
        # the time log keeps the first ones rather than the column refusing.
        if place and place not in had and len(row.places or "") + len(place) + 1 <= 500:
            row.places = "\n".join(had + [place])
        db.commit()
        return course.id
    except Exception:
        db.rollback()
        return None


def _attend_item(db, user, item, live=False):
    """_attend for an assignment, in whatever class it is placed in."""
    if item is None:
        return None
    _, course = _class_of(db, item)
    return _attend(db, user, course, item.title + (" (live)" if live else ""))


def _utc_iso(t):
    """A stored time for the browser, which puts it in the teacher's zone.
    SQLite hands back naive datetimes; every one stored here is UTC."""
    if t is None:
        return None
    if t.tzinfo is None:
        t = t.replace(tzinfo=timezone.utc)
    return t.astimezone(timezone.utc).isoformat().replace("+00:00", "Z")


@app.get("/teacher/class/<int:class_id>/attendance")
def class_attendance(class_id):
    db = SessionLocal()
    try:
        user, bounce = _require_teacher(db)
        if bounce:
            return bounce
        course = db.query(accounts.Course).filter(accounts.Course.id == class_id, accounts.Course.app.in_(EDITOR_IDES)).first()
        if course is None or course.teacher_id != user.id:
            abort(404)
        # 45 days by default: a grading period, with room. The page is built
        # in the browser from all of it, so "all" on a class that has run
        # for years is a longer wait, not a different page.
        days = request.args.get("days", "45")
        q = db.query(accounts.Visit).filter_by(class_id=course.id)
        if days != "all":
            try:
                days = max(1, min(int(days), 3650))
            except ValueError:
                days = 45
            q = q.filter(accounts.Visit.started_at
                         >= accounts.now() - timedelta(days=days))
        visits = [{"email": v.email, "name": v.name,
                   "start": _utc_iso(v.started_at), "end": _utc_iso(v.last_at),
                   "places": [p for p in (v.places or "").split("\n") if p]}
                  for v in q.order_by(accounts.Visit.started_at).all()]
        roster = [{"email": e.email, "name": e.name} for e in
                  db.query(accounts.Enrollment).filter_by(class_id=course.id)
                    .order_by(accounts.Enrollment.name, accounts.Enrollment.email)]
        ctx = user_context(db)
        ctx.update(course=course, visits=visits, roster=roster, days=days)
        return render_template("attendance.html", **ctx)
    finally:
        db.close()


# --------------------------------------------------------------------------
# The name picker
# --------------------------------------------------------------------------
# A teacher's tool for calling on someone (Nov 2026, the teacher's request;
# nothing to do with the name wheel inside their own slide decks). The page
# cycles the class's first names on the teacher's screen — the projector —
# and lands on one; only that one is sent here, and every signed-in student
# of the class sees it flash big in the middle of whatever page they're on
# (xp.js, pickFlash). Students never see the tool or the roster.
#
# Students' pages learn of it through the XP news they already ask for every
# 20 seconds. That's too slow for a name, so while a picker page is open
# (its beat, every PICKER_BEAT_SECONDS) the news says `picking`, and xp.js
# asks /api/me/pick every couple of seconds until it isn't. The rest of the
# time the picker costs the class nothing.

#: The picker page says it's open this often; a beat older than
#: PICKER_OPEN_SECONDS means it's closed (a tab shut without saying so).
PICKER_BEAT_SECONDS = 10
PICKER_OPEN_SECONDS = 30
#: How long after a pick a student's page still flashes it — one opened a
#: moment late still sees who was called; one opened later than that doesn't.
PICK_SHOW_SECONDS = 25
#: XP for a right answer from the one picked — the teacher's button, never
#: automatic. The same as xp.BEHAVIORS' "Answered a question in class".
PICK_XP = 10
PICK_XP_REASON = "Answered a question in class"


def _picker_names(db, course):
    """[{id, name}] for the picker: each student on the class's Classroom
    roster by first name. Their own Google first name when they've signed in
    here (sign-in stores it, and it gets "Mary Ann" right); else the first
    word of the roster's full name; else their email's first part. Two
    students with one first name get their last initials, or the class
    couldn't tell which Ana was called. Sorted by that name."""
    rows = (db.query(accounts.Enrollment).filter_by(class_id=course.id)
              .order_by(accounts.Enrollment.name, accounts.Enrollment.email).all())
    users = {}
    emails = [r.email.lower() for r in rows]
    if emails:
        for u in db.query(accounts.User).filter(func.lower(accounts.User.email).in_(emails)):
            users[(u.email or "").lower()] = u
    people = []
    for r in rows:
        u = users.get(r.email.lower())
        full = (r.name or "").split()
        first = ((u.first_name or "").strip() if u is not None else "") or (full[0] if full else "")
        last = ((u.last_name or "").strip() if u is not None else "") or (full[-1] if len(full) > 1 else "")
        if not first:
            first = r.email.split("@")[0].replace(".", " ").split(" ")[0].capitalize() or "Student"
        people.append({"id": r.id, "first": first, "last": last, "xp": u is not None})
    count = {}
    for p in people:
        count[p["first"].lower()] = count.get(p["first"].lower(), 0) + 1
    out = []
    for p in people:
        name = p["first"]
        if count[name.lower()] > 1 and p["last"]:
            name += " " + p["last"][0].upper() + "."
        # `xp`: signed in here, so has somewhere to keep XP (the right-answer
        # button is greyed out for a student who never has).
        out.append({"id": p["id"], "name": name, "xp": p["xp"]})
    out.sort(key=lambda p: p["name"].lower())
    return out


def _here_today(db, course):
    """Roster ids of the students who've come into the class today (school
    time), from attendance (Visit), for the picker's "Only who's here"."""
    midnight = datetime.now(SCHOOL_TZ).replace(hour=0, minute=0, second=0, microsecond=0)
    seen = {(v.email or "").lower() for v in db.query(accounts.Visit).filter(
        accounts.Visit.class_id == course.id,
        accounts.Visit.last_at >= midnight.astimezone(timezone.utc))}
    return [e.id for e in db.query(accounts.Enrollment).filter_by(class_id=course.id)
            if e.email.lower() in seen]


def _ms():
    return int(time.time() * 1000)


@app.get("/teacher/class/<int:class_id>/picker")
def class_picker(class_id):
    db = SessionLocal()
    try:
        user, bounce = _require_teacher(db)
        if bounce:
            return bounce
        course = db.query(accounts.Course).filter(accounts.Course.id == class_id, accounts.Course.app.in_(EDITOR_IDES)).first()
        if course is None or course.teacher_id != user.id:
            abort(404)
        ctx = user_context(db)
        ctx.update(course=course, names=_picker_names(db, course), here=_here_today(db, course),
                   beat_seconds=PICKER_BEAT_SECONDS, pick_xp=PICK_XP)
        return render_template("class_picker.html", **ctx)
    finally:
        db.close()


def _picker_row(db, class_id):
    row = db.get(ClassPicker, class_id)
    if row is None:
        row = ClassPicker(class_id=class_id)
        db.add(row)
    return row


@app.post("/api/class/<int:class_id>/picker/beat")
def picker_beat(class_id):
    """The picker page is open (or, with open: false, has just closed)."""
    db = SessionLocal()
    try:
        user, course, err = _own_class(db, class_id)
        if err:
            return err
        row = _picker_row(db, course.id)
        row.beat = _ms() if (request.get_json(silent=True) or {}).get("open", True) else 0
        try:
            db.commit()
        except IntegrityError:          # two first beats at once: either made the row
            db.rollback()
        return jsonify(ok=True)
    finally:
        db.close()


@app.post("/api/class/<int:class_id>/picker/pick")
def picker_pick(class_id):
    """The name the teacher's picker landed on, to flash on the class's
    screens. By roster id, never by a name the page sends: what the class is
    shown is always a name on this class's roster, worked out here."""
    db = SessionLocal()
    try:
        user, course, err = _own_class(db, class_id)
        if err:
            return err
        try:
            wanted = int((request.get_json(silent=True) or {}).get("id"))
        except (TypeError, ValueError):
            return jsonify(error="Which student?"), 400
        who = db.query(accounts.Enrollment).filter_by(class_id=course.id, id=wanted).first()
        name = next((p["name"] for p in _picker_names(db, course) if p["id"] == wanted), None)
        if who is None or name is None:
            return jsonify(error="That student isn't on this class's roster."), 404
        row = _picker_row(db, course.id)
        row.seq = (row.seq or 0) + 1
        row.name, row.email = name[:120], who.email.lower()[:320]
        row.picked = row.beat = _ms()
        db.commit()
        return jsonify(ok=True, seq=row.seq, name=row.name)
    finally:
        db.close()


@app.post("/api/class/<int:class_id>/picker/xp")
def picker_xp(class_id):
    """XP for a right answer from the student just picked: the teacher's
    button under the name, pressed only if they want to (Nov 2026, the
    teacher's request). By roster id, like the pick. `token` is the page's
    own for that one landing, and it is the award's source, so a double
    click — or two clicks racing on the two workers — pays once
    (xp.award's unique source); the next pick has a new token."""
    db = SessionLocal()
    try:
        user, course, err = _own_class(db, class_id)
        if err:
            return err
        data = request.get_json(silent=True) or {}
        token = str(data.get("token") or "")
        if not re.fullmatch(r"[0-9a-f]{8,32}", token):
            return jsonify(error="Pick a name first."), 400
        try:
            wanted = int(data.get("id"))
        except (TypeError, ValueError):
            return jsonify(error="Which student?"), 400
        who = None
        for e, u in _class_students(db, course):
            if e.id == wanted:
                who = (e, u)
        if who is None:
            return jsonify(error="That student isn't on this class's roster."), 404
        if who[1] is None:
            return jsonify(error="They haven't signed in here yet, so there's nowhere to keep XP."), 409
        got = xp.award(db, who[1].id, "pick:%d:%s" % (course.id, token), PICK_XP,
                       PICK_XP_REASON, APP_NAME, by_id=user.id)
        return jsonify(ok=True, xp=got or 0, again=not got)
    finally:
        db.close()


def _pick_news(db, user):
    """{picking, pick} for a student's pages: whether a picker is open for
    one of their classes, and the name it last landed on if that was in the
    last PICK_SHOW_SECONDS — `key` to show it once, `me` when it's them."""
    classes = [e.class_id for e in db.query(accounts.Enrollment).filter(
        func.lower(accounts.Enrollment.email) == (user.email or "").lower())]
    if not classes:
        return {"picking": False, "pick": None}
    now = _ms()
    rows = db.query(ClassPicker).filter(ClassPicker.class_id.in_(classes)).all()
    picking = any(r.beat and now - r.beat < PICKER_OPEN_SECONDS * 1000 for r in rows)
    recent = [r for r in rows if r.seq and r.picked and now - r.picked < PICK_SHOW_SECONDS * 1000]
    pick = None
    if recent:
        r = max(recent, key=lambda r: r.picked)
        pick = {"key": "%d:%d" % (r.class_id, r.seq), "name": r.name,
                "me": r.email == (user.email or "").lower()}
    return {"picking": picking, "pick": pick}


@app.get("/api/me/pick")
def me_pick():
    """The quick ask while a picker is open (xp.js). A GET to /api/, so it's
    never activity and can't keep an idle student signed in."""
    db = SessionLocal()
    try:
        user = current_user(db)
        if not _earns_xp(user):
            return jsonify(picking=False, pick=None)
        return jsonify(**_pick_news(db, user))
    finally:
        db.close()


# --------------------------------------------------------------------------
# XP
# --------------------------------------------------------------------------
# Points for doing the work, levels and badges they add up to, tokens the
# teacher trades for exam points by hand, a leaderboard per class and an
# avatar to put on it. The rules are xp.py, shared by all three editors; this
# is where they are paid and shown. One total per person (accounts.XpAward).
#
# Only students earn. A teacher trying their own questions is answered as
# practice and recorded nowhere, and they have no XP to show.

def _earns_xp(user):
    return user is not None and not accounts.is_teacher(user.email)


def _quiz_xp(db, item, user, key, answer, quiet=False):
    """XP for an answer just given: its part of the question's points, then
    a bonus once every question in the notes has an answer, then the
    assignment's full-marks bonus if that answer got them there. Called
    after the answer is committed, so nothing here can lose it.

    `quiet` (a quiz, `quiz: yes`): only the bonus for answering them all,
    which says nothing about how they went. XP for a right answer, or for
    full marks, would pop up and tell the student it was right."""
    if not _earns_xp(user):
        return 0
    got = 0
    if key.kind != "long" and not quiet:
        # Marked against the key as it is now, once. A long response has no
        # key — its points come from the teacher's mark, which is a grade,
        # not something the notes marked themselves.
        got += xp.award(db, user.id, "quiz:%d:%s" % (item.id, key.qid),
                        key.points * _mark(key, answer.response) * xp.XP_PER_POINT,
                        "Question in %s" % item.title, APP_NAME)
    # Every question in the notes AS SAVED: a question reworded since leaves
    # its old row in quiz_questions, and counting those would make "all of
    # them" impossible.
    asked = {q["qid"] for q in _quiz_possible(item)}
    if asked:
        have = {qid for (qid,) in db.query(accounts.QuizAnswer.qid).filter_by(
            assignment_id=item.id, student_id=user.id)}
        if asked <= have:
            got += xp.award(db, user.id, "all:%d" % item.id, xp.ALL_ANSWERED_XP,
                            "Answered every question in %s" % item.title, APP_NAME)
    return got + (0 if quiet else _full_marks_xp(db, item, user.id))


def _has_full_marks(db, item, student_id):
    """Full marks: the grade (score plus questions plus checked tests)
    reaching Out of, or — for an assignment with no points — every
    question's and test's points earned. An assignment with none of those
    has no full marks to get."""
    earned = _earned(db, item.id).get(student_id)
    if item.out_of:
        sub = db.query(accounts.Submission).filter_by(
            assignment_id=item.id, student_id=student_id).first()
        total = _total(sub.score if sub else None, earned)
        return total is not None and total >= item.out_of
    possible = (sum(q["points"] for q in _quiz_possible(item))
                + _grader(item).possible(item.file_map()))
    return possible > 0 and earned is not None and earned >= possible - 0.001


def _full_marks_xp(db, item, student_id):
    """The assignment's bonus, once, to a student with full marks. Asked
    whenever their marks move — an answer, a score, a long response marked —
    and for everyone when the bonus is set. Kept if marks later fall: it was
    earned when it was paid, and taking XP back is the teacher's to do."""
    if (item.xp_bonus or 0) <= 0 or not _has_full_marks(db, item, student_id):
        return 0
    return xp.award(db, student_id, "bonus:%d" % item.id, item.xp_bonus,
                    "Full marks on %s" % item.title, APP_NAME)


def _class_students(db, course):
    """[(Enrollment, User or None)] for a class's roster, by name. None is a
    student who has never signed in, who has no XP and nowhere to keep it."""
    roster = (db.query(accounts.Enrollment).filter_by(class_id=course.id)
                .order_by(accounts.Enrollment.name, accounts.Enrollment.email).all())
    emails = [e.email for e in roster]
    users = {}
    if emails:
        for u in db.query(accounts.User).filter(
                func.lower(accounts.User.email).in_(emails)):
            users[(u.email or "").lower()] = u
    return [(e, users.get(e.email)) for e in roster]


def _board(db, courses, me=None):
    """A leaderboard: the signed-in students of a class — or of several, for
    a teacher's all-classes board — ranked by their whole XP (every class,
    every editor), first name and last initial only. A student in two of
    the classes is on it once. Those who hid themselves are left off — `me`
    included, whose page says so. Equal XP is an equal place: two students
    on 40 are both second."""
    if not isinstance(courses, (list, tuple)):
        courses = [courses]
    people = {}
    for course in courses:
        for _, u in _class_students(db, course):
            if u is not None and not u.board_hidden:
                people[u.id] = u
    people = list(people.values())
    have = xp.totals(db, [u.id for u in people])
    people.sort(key=lambda u: (-have.get(u.id, 0), xp.board_name(u).lower()))
    out, place, last = [], 0, None
    for i, u in enumerate(people):
        total = have.get(u.id, 0)
        if total != last:
            place, last = i + 1, total
        level = xp.level_of(total)
        out.append({"place": place, "name": xp.board_name(u), "xp": total,
                    "level": level, "avatar": xp.avatar_of(u),
                    "me": me is not None and u.id == me.id})
    return out


def _teacher_classes(db, teacher_id):
    return (db.query(accounts.Course)
              .filter(accounts.Course.teacher_id == teacher_id, accounts.Course.app.in_(EDITOR_IDES))
              .order_by(accounts.Course.name, accounts.Course.id).all())


def _all_classes_board(db, teacher_id, me=None):
    """The board across all of a teacher's classes here, or None when they
    have only the one — it would be the class's board again."""
    courses = _teacher_classes(db, teacher_id)
    return _board(db, courses, me=me) if len(courses) > 1 else None


def _quests_done(db, user):
    """The ids of the assignments whose quest reward this student has had —
    which is what "complete" means: the bonus is paid exactly once, on full
    marks (_full_marks_xp)."""
    done = set()
    for (src,) in db.query(accounts.XpAward.source).filter(
            accounts.XpAward.user_id == user.id, accounts.XpAward.source.like("bonus:%")):
        try:
            done.add(int(src.split(":", 1)[1]))
        except ValueError:
            pass
    return done


def _open_quests(db, user):
    """Quests in a student's classes they haven't completed: shown on, not
    hidden, not archived, not closed — what they could still go and earn."""
    courses = {c.id: c for c in _my_classes(db, user)}
    if not courses:
        return []
    done = _quests_done(db, user)
    rows = (db.query(accounts.Assignment, accounts.ClassItem)
              .join(accounts.ClassItem, accounts.ClassItem.assignment_id == accounts.Assignment.id)
              .filter(accounts.ClassItem.class_id.in_(list(courses)),
                      accounts.ClassItem.hidden == 0,
                      accounts.Assignment.archived == 0,
                      accounts.Assignment.closed == 0,
                      accounts.Assignment.xp_bonus > 0)
              .order_by(accounts.Assignment.xp_bonus.desc(), accounts.Assignment.title))
    return [{"title": a.title, "xp": a.xp_bonus, "class": courses[item.class_id].name,
             "url": url_for("open_assignment", slug=a.slug)}
            for a, item in rows if a.id not in done]


def _game_card(db, user):
    """Everything about one student's XP, for their home page."""
    total = xp.total(db, user.id)
    card = xp.summary(total, user.tokens_used)
    card["avatar"] = xp.avatar_of(user)
    card["hidden"] = bool(user.board_hidden)
    card["recent"] = [{"xp": a.xp, "reason": a.reason, "when": a.created_at}
                      for a in xp.recent(db, user.id)]
    card["ranks"] = []
    mine = _my_classes(db, user)
    boards = [(c.name, _board(db, c, me=user),
               url_for("student_class", class_id=c.id) + "#leaderboard") for c in mine]
    # Then each of their teachers' all-classes boards: Programming 1 against
    # both Intro periods. Named for the teacher only when there are two.
    teachers = sorted({c.teacher_id for c in mine})
    for tid in teachers:
        board = _all_classes_board(db, tid, me=user)
        if board is not None:
            first = next(c for c in mine if c.teacher_id == tid)
            who = db.query(accounts.User).filter_by(id=tid).first()
            title = "All classes" + (" — " + who.display_name() if len(teachers) > 1 and who else "")
            boards.append((title, board, url_for("student_class", class_id=first.id) + "#all-classes"))
    for name, board, link in boards:
        me_row = [row for row in board if row["me"]]
        # The top five, and the student's own row under them when they are
        # further down — the board they care about is where they are.
        top = board[:5]
        card["ranks"].append({"name": name, "of": len(board),
                              "place": me_row[0]["place"] if me_row else None,
                              "top": top,
                              "me_row": me_row[0] if me_row and me_row[0] not in top else None,
                              "url": link})
    card["quests"] = _open_quests(db, user)
    card["held"] = _held(db, user.id)
    card["free"] = max(0, card["tokens"] - card["held"])
    card["shops"] = _shops_for(db, user)
    card["themes"] = _themes_for(db, user, card["level"])
    card["requests"] = [_request_out(r) for r in db.query(accounts.ShopRequest)
                        .filter_by(student_id=user.id)
                        .order_by(accounts.ShopRequest.created_at.desc()).limit(8)]
    # Roughly how long until a Run pays again. Only roughly: the time is
    # counted as they work (_sign_out_idle_student), not by the clock.
    card["run_minutes"] = max(0, (xp.RUN_EVERY_SECONDS - session.get("busy", 0)) // 60)
    card["run_xp"] = xp.RUN_XP
    return card


@app.post("/api/xp/run")
def xp_run():
    """A program ran without an error, in this student's browser. Pays
    xp.RUN_XP when they have worked xp.RUN_EVERY_SECONDS since the last run
    that paid, and the code (`code`, a hash the page makes of its .py files)
    differs from that run's.

    The server cannot see a run, so this is trusting the page — and the
    limits are what make that safe (xp.py says why). The time is counted in
    the session, as they work; the clock check beside it stops a second
    browser doubling the rate, since each browser has its own session."""
    db = SessionLocal()
    try:
        user = current_user(db)
        if not _earns_xp(user):
            return jsonify(awarded=0)
        code = re.sub(r"[^0-9a-z]", "", str((request.get_json(silent=True) or {})
                                            .get("code", "")).lower())[:64]
        if not code:
            return jsonify(error="No code."), 400
        busy = session.get("busy", 0)
        if busy < xp.RUN_EVERY_SECONDS:
            return jsonify(awarded=0, minutes=(xp.RUN_EVERY_SECONDS - busy + 59) // 60)
        runs = (db.query(accounts.XpAward)
                  .filter(accounts.XpAward.user_id == user.id,
                          accounts.XpAward.source.like("run:%")))
        cutoff = accounts.now() - timedelta(seconds=xp.RUN_EVERY_SECONDS)
        if runs.filter(accounts.XpAward.created_at > cutoff).first() is not None:
            return jsonify(awarded=0)
        last = runs.order_by(accounts.XpAward.id.desc()).first()
        if last is not None and last.detail == code:
            return jsonify(awarded=0, same=True)
        # One per minute at most, by the source: two tabs claiming at once
        # collide on it and only one is paid.
        got = xp.award(db, user.id, "run:%d" % (int(time.time()) // 60), xp.RUN_XP,
                       "Ran a program", APP_NAME, detail=code)
        if got:
            session["busy"] = 0
        return jsonify(awarded=got, xp=xp.total(db, user.id))
    finally:
        db.close()


#: How long after a random event it still pops up on a student's page. The
#: class page shows the day's event; a popup an hour late is just confusing.
EVENT_NEWS_MINUTES = 30


def _event_news(db, user, after):
    """([events], latest id): random events in any class the student is on
    the roster of, newer than event `after` — for the popup every page shows
    (xp.js). Every student in the class sees one, not only the ones it gave
    XP to: those were the only ones who saw anything, so for the rest an
    event the teacher set off in front of them never appeared. Who it hit is
    named first name only (xp.first_name), "A classmate" for anyone hidden
    from the leaderboard; `mine` is this student's own share, if any. No
    `after` gives only where to count from, as for awards."""
    from sqlalchemy import func as _func
    q = (db.query(accounts.ClassEvent)
           .join(accounts.Enrollment, accounts.Enrollment.class_id == accounts.ClassEvent.class_id)
           .filter(_func.lower(accounts.Enrollment.email) == (user.email or "").lower()))
    newest = q.order_by(accounts.ClassEvent.id.desc()).first()
    latest = newest.id if newest is not None else 0
    if after is None:
        return [], latest
    since = accounts.now() - timedelta(minutes=EVENT_NEWS_MINUTES)
    out = []
    for row in q.filter(accounts.ClassEvent.id > after).order_by(accounts.ClassEvent.id).limit(5):
        when = row.created_at
        if when is not None and when.tzinfo is None and since.tzinfo is not None:
            when = when.replace(tzinfo=timezone.utc)
        if row.undone or (when is not None and when < since):
            continue
        awards = (db.query(accounts.XpAward)
                    .filter(accounts.XpAward.source.like("event:%d:%%" % row.id)).all())
        people = {u.id: u for u in db.query(accounts.User).filter(
            accounts.User.id.in_([a.user_id for a in awards] or [0]))}
        hits, mine = [], None
        for a in awards:
            u = people.get(a.user_id)
            if a.user_id == user.id:
                mine = a.xp
            hits.append({"name": xp.first_name(u) if u is not None and not u.board_hidden else "A classmate",
                         "xp": a.xp, "me": a.user_id == user.id})
        hits.sort(key=lambda h: (not h["me"], h["name"].lower()))
        icon = next((e["icon"] for e in xp.EVENTS if e["id"] == row.kind), "\U0001F3B2")
        out.append({"id": row.id, "title": row.title, "icon": icon, "hits": hits, "mine": mine})
    return out, latest


@app.get("/api/me/xp/news")
def xp_news():
    """XP this student was given since award `after`, for the popup every
    page they work on shows (xp.js, watch; _idle.html starts it). A GET to
    /api/, so polling it is never activity and can't keep them signed in.

    Leaves out what the page they were on already said, as it happened: a
    run that paid, a test their own check passed, a first-try prediction, and a question's XP (an answer's reply carries it, quest
    reward included — xp.js holds its own popup for a "bonus:" just after).
    What is left is what reached them from elsewhere: the teacher's rewards
    and penalties, random events, tests their Check all passed, a quest
    completed by a mark the teacher gave.

    `user` is said so a shared Chromebook's browser doesn't count from the
    last student's awards; `latest` is where to count from next. No `after`
    (a browser that has never asked) gives `latest` and nothing to show,
    so a student's first page isn't a flood of their whole history.

    `events_after` (the page's mark for random events, _event_news) asks
    for the class's events too; then an event's own award is left out of
    `awards`, since the event's popup already says what it gave them."""
    db = SessionLocal()
    try:
        user = current_user(db)
        if not _earns_xp(user):
            return jsonify(user=None, latest=0, awards=[], events=[], events_latest=0,
                           picking=False, pick=None)
        try:
            events_after = int(request.args["events_after"]) if "events_after" in request.args else None
        except ValueError:
            events_after = None
        events, events_latest = _event_news(db, user, events_after)
        # The name picker (_pick_news): whether to ask quickly, and a name
        # just picked, for a page that wasn't asking quickly yet.
        picks = _pick_news(db, user)
        mine = db.query(accounts.XpAward).filter(accounts.XpAward.user_id == user.id)
        newest = mine.order_by(accounts.XpAward.id.desc()).first()
        latest = newest.id if newest is not None else 0
        try:
            after = int(request.args.get("after", ""))
        except ValueError:
            return jsonify(user=user.id, latest=latest, awards=[], events=events, events_latest=events_latest, **picks)
        awards = []
        for a in mine.filter(accounts.XpAward.id > after).order_by(accounts.XpAward.id).limit(10):
            kind = a.source.split(":", 1)[0]
            if kind in ("run", "quiz", "all", "selftest", "predict") or (kind == "event" and events_after is not None):
                continue
            awards.append({"xp": a.xp, "reason": a.reason, "kind": kind})
        return jsonify(user=user.id, latest=latest, awards=awards, events=events, events_latest=events_latest, **picks)
    finally:
        db.close()


@app.post("/api/me/board")
def me_board():
    """Hide from, or come back to, every class's leaderboard."""
    db = SessionLocal()
    try:
        user = current_user(db)
        if user is None:
            return jsonify(error="Sign in first."), 401
        user.board_hidden = 1 if (request.get_json(silent=True) or {}).get("hidden") else 0
        db.commit()
        return jsonify(ok=True, hidden=bool(user.board_hidden))
    finally:
        db.close()


@app.get("/me/avatar")
def avatar_page():
    db = SessionLocal()
    try:
        user = current_user(db)
        if user is None:
            return redirect(url_for("login", next=request.path))
        level = xp.level_of(xp.total(db, user.id))
        ctx = user_context(db)
        approved, pending = _photo(db, user, "approved"), _photo(db, user, "pending")
        ctx.update(avatar=xp.avatar_of(user), level=level,
                   pictures=xp.avatars_for_page(),
                   can_upload=not accounts.is_teacher(user.email),
                   photo=("photo:" + approved.slug) if approved else "",
                   pending=("photo:" + pending.slug) if pending else "",
                   back=url_for("teacher_home" if accounts.is_teacher(user.email)
                                else "my_classes"))
        return render_template("avatar.html", **ctx)
    finally:
        db.close()


@app.post("/api/me/avatar")
def save_avatar():
    db = SessionLocal()
    try:
        user = current_user(db)
        if user is None:
            return jsonify(error="Sign in first."), 401
        level = xp.level_of(xp.total(db, user.id))
        wanted = (request.get_json(silent=True) or {}).get("avatar")
        if wanted == "photo":
            # Their own photo: only the one a teacher approved.
            approved = _photo(db, user, "approved")
            if approved is None:
                return jsonify(error="Your photo hasn't been approved yet."), 400
            user.avatar = "photo:" + approved.slug
            db.commit()
            return jsonify(ok=True, avatar=user.avatar)
        avatar, why = xp.clean_avatar(wanted, level)
        if why:
            return jsonify(error=why), 400
        user.avatar = avatar
        db.commit()
        return jsonify(ok=True, avatar=avatar)
    finally:
        db.close()


# --------------------------------------------------------------------------
# The token shop
# --------------------------------------------------------------------------
# What tokens buy. Each teacher has one shop (accounts.ShopItem), shared by
# their classes and all three editors, started from xp.SHOP_STARTER the
# first time they open it. A student asks for an item from their home page;
# the request holds those tokens until the teacher approves it on the class's
# XP page — which spends them — or declines it. The teacher's own Use button
# still works for anything bought face to face.

def _held(db, student_id):
    """Tokens a student has asked for and not been answered on yet."""
    rows = db.query(accounts.ShopRequest.cost).filter_by(
        student_id=student_id, status="pending")
    return sum(c for (c,) in rows)


def _tokens_free(db, student):
    """Tokens a student can still ask for: earned, less used, less held."""
    earned = xp.tokens_earned(xp.total(db, student.id))
    return max(0, earned - (student.tokens_used or 0) - _held(db, student.id))


def _ensure_shop(db, teacher):
    """Stock a teacher's shop the first time they open it — only then. A
    teacher who took everything off the shelf has rows, all inactive, and
    is not handed the starter list again."""
    if db.query(accounts.ShopItem.id).filter_by(teacher_id=teacher.id).first() is None:
        for name, cost, what in xp.SHOP_STARTER:
            db.add(accounts.ShopItem(teacher_id=teacher.id, name=name, cost=cost,
                                     description=what))
        db.commit()
    # The editor themes sold for tokens, each once — added to a shop that
    # was stocked before they existed too, and never again after the
    # teacher takes one off the shelf (it is still a row).
    have = {t for (t,) in db.query(accounts.ShopItem.theme).filter(
        accounts.ShopItem.teacher_id == teacher.id, accounts.ShopItem.theme != "")}
    added = False
    for tid, name, how, what in xp.EDITOR_THEMES:
        if how == "token" and tid not in have:
            db.add(accounts.ShopItem(teacher_id=teacher.id, name="Theme: " + name,
                                     cost=xp.THEME_PRICE, description=what, theme=tid))
            added = True
    if added:
        db.commit()


def _shop_items(db, teacher_id, everything=False):
    q = db.query(accounts.ShopItem).filter_by(teacher_id=teacher_id)
    if not everything:
        q = q.filter_by(active=1)
    return q.order_by(accounts.ShopItem.active.desc(), accounts.ShopItem.cost,
                      accounts.ShopItem.name).all()


def _request_out(r, student=None):
    return {"id": r.id, "name": r.name, "cost": r.cost, "status": r.status,
            "when": _utc_iso(r.created_at),
            "student": student.display_name() if student is not None else "",
            "student_id": r.student_id}


def _shops_for(db, user):
    """The shops a student can buy from: their teachers' here, each with
    what is on its shelf. A teacher who never opened their shop has the
    starter list, so a class sees one from the start."""
    out = []
    for tid in sorted({c.teacher_id for c in _my_classes(db, user)}):
        teacher = db.query(accounts.User).filter_by(id=tid).first()
        if teacher is None:
            continue
        _ensure_shop(db, teacher)
        out.append({"teacher": teacher.display_name(), "teacher_id": tid,
                    "items": [{"id": i.id, "name": i.name, "cost": i.cost,
                               "description": i.description}
                              for i in _shop_items(db, tid) if not i.theme]})
    return out


def _themes_for(db, user, level):
    """Every editor theme as this student stands with it: in use, theirs
    (bought, or unlocked by level), for sale in a teacher's shop (the
    cheapest), or locked until a level. For their home page."""
    sale = {}
    for tid in sorted({c.teacher_id for c in _my_classes(db, user)}):
        for i in _shop_items(db, tid):
            if i.theme and (i.theme not in sale or i.cost < sale[i.theme]["cost"]):
                sale[i.theme] = {"item": i.id, "cost": i.cost}
    owned = set(xp.owned_themes(user))
    current = _user_theme(db, user)
    out = []
    for tid, name, how, what in xp.EDITOR_THEMES:
        lv = xp.theme_level(tid)
        row = {"id": tid, "name": name, "description": what, "current": tid == current,
               "mine": (lv is not None and level >= lv) or tid in owned,
               "level": lv, "sale": sale.get(tid)}
        if row["mine"] or lv is not None or row["sale"]:
            out.append(row)
    return out


def _shop_clean(data, item=None):
    """(fields, error) for an item the teacher sent."""
    fields = {}
    if "name" in data or item is None:
        name = clean(data.get("name"), 120)
        if not name:
            return None, "Give it a name."
        fields["name"] = name
    if "description" in data:
        fields["description"] = clean(data.get("description"), 400)
    if "cost" in data or item is None:
        try:
            cost = int(str(data.get("cost", "")).strip())
        except ValueError:
            return None, "The price has to be a whole number of tokens."
        if cost < 1 or cost > xp.SHOP_MAX_COST:
            return None, "The price has to be between 1 and %d tokens." % xp.SHOP_MAX_COST
        fields["cost"] = cost
    if "active" in data:
        fields["active"] = 1 if data.get("active") else 0
    return fields, ""


@app.get("/teacher/shop")
def teacher_shop():
    db = SessionLocal()
    try:
        user, bounce = _require_teacher(db)
        if bounce:
            return bounce
        _ensure_shop(db, user)
        ctx = user_context(db)
        ctx.update(items=_shop_items(db, user.id, everything=True),
                   token_every=xp.TOKEN_EVERY, max_cost=xp.SHOP_MAX_COST,
                   back=request.args.get("back", ""))
        return render_template("shop_teacher.html", **ctx)
    finally:
        db.close()


@app.get("/teacher/puzzles")
def teacher_puzzles():
    """Every kind of ```puzzle, one sample each, to try and to show a class
    (puzzle_demos.py; Dec 2026, the teacher's request). Teachers only: it is
    a page of answers. It saves nothing; a puzzle keeps what's typed in
    this browser as it does anywhere, and Start over on the page clears it."""
    db = SessionLocal()
    try:
        user, bounce = _require_teacher(db)
        if bounce:
            return bounce
        ctx = user_context(db)
        ctx.update(groups=[(g, [d for d in puzzle_demos.DEMOS if d["group"] == g]) for g in puzzle_demos.GROUPS])
        return render_template("puzzle_demos.html", **ctx)
    finally:
        db.close()


# --------------------------------------------------------------------------
# Lesson formats
# --------------------------------------------------------------------------
# Every class's tutorials against the format the class is taught in
# (lesson_formats.py says why). Teachers only, their own classes; it reads
# titles, never a lesson's text, and changes nothing but which format a class
# is on.

def _class_formats(db, user):
    """[(course, format id, picked?, [row, ...])], a row per assignment on the
    class's page that has a library tutorial, in the page's order. Archived
    assignments are left out: they aren't taught."""
    classes = sorted(_my_classes(db, user), key=lambda c: c.name.lower())
    picked = {r.class_id: r.format for r in db.query(ClassFormat)
              .filter(ClassFormat.class_id.in_([c.id for c in classes] or [0]))}
    out = []
    for c in classes:
        items = (db.query(accounts.ClassItem).filter_by(class_id=c.id)
                   .order_by(accounts.ClassItem.position, accounts.ClassItem.id).all())
        ids = [i.assignment_id for i in items if i.assignment_id]
        asg = ({a.id: a for a in db.query(accounts.Assignment)
                .options(defer(accounts.Assignment.files), defer(accounts.Assignment.code))
                .filter(accounts.Assignment.id.in_(ids))} if ids else {})
        tids = [a.tutorial_id for a in asg.values() if a.tutorial_id]
        tuts = ({t.id: t for t in db.query(accounts.LibraryItem)
                 .options(defer(accounts.LibraryItem.body))
                 .filter(accounts.LibraryItem.id.in_(tids))} if tids else {})
        # A pick of a format since taken away (Inf Sys, 2026-12-31) falls back
        # to the guess, never to "not tracked".
        fmt = picked.get(c.id)
        if fmt not in lesson_formats.FORMATS:
            fmt = lesson_formats.guess(c.name)
        picked_ok = c.id in picked and picked[c.id] == fmt
        rows, heading = [], ""
        for i in items:
            if not i.assignment_id:
                heading = i.title
                continue
            a = asg.get(i.assignment_id)
            t = tuts.get(a.tutorial_id) if a and a.tutorial_id else None
            if a is None or a.archived or t is None:
                continue
            rows.append({"unit": heading, "title": t.title, "slug": a.slug, "tutorial": t.slug,
                         "tag": lesson_formats.tag_of(t.title), "status": lesson_formats.status(fmt, t.title)})
        out.append((c, fmt, picked_ok, rows))
    return out


@app.get("/teacher/formats")
def teacher_formats():
    db = SessionLocal()
    try:
        user, bounce = _require_teacher(db)
        if bounce:
            return bounce
        ctx = user_context(db)
        ctx.update(classes=_class_formats(db, user), formats=lesson_formats.FORMATS, order=lesson_formats.ORDER)
        return render_template("formats.html", **ctx)
    finally:
        db.close()


@app.post("/api/formats/class/<int:class_id>")
def set_class_format(class_id):
    db = SessionLocal()
    try:
        user = current_user(db)
        if user is None or not accounts.is_teacher(user.email):
            return jsonify(error="not allowed"), 403
        course = db.query(accounts.Course).filter(accounts.Course.id == class_id,
                                                   accounts.Course.app.in_(EDITOR_IDES)).first()
        if course is None or course.teacher_id != user.id:
            return jsonify(error="no such class"), 404
        fmt = (request.get_json(silent=True) or {}).get("format")
        if fmt not in lesson_formats.FORMATS:
            return jsonify(error="That isn't a format."), 400
        row = db.get(ClassFormat, class_id) or ClassFormat(class_id=class_id)
        row.format = fmt
        db.add(row)
        db.commit()
        return jsonify(ok=True, format=fmt)
    finally:
        db.close()


@app.post("/api/shop/item")
def shop_item_new():
    db = SessionLocal()
    try:
        user = current_user(db)
        if user is None or not accounts.is_teacher(user.email):
            return jsonify(error="Only a teacher can stock a shop."), 403
        fields, why = _shop_clean(request.get_json(silent=True) or {})
        if why:
            return jsonify(error=why), 400
        if db.query(accounts.ShopItem).filter_by(teacher_id=user.id).count() >= xp.SHOP_MAX_ITEMS:
            return jsonify(error="That's as many items as a shop holds."), 400
        item = accounts.ShopItem(teacher_id=user.id, **fields)
        db.add(item)
        db.commit()
        return jsonify(ok=True, id=item.id)
    finally:
        db.close()


@app.post("/api/shop/item/<int:item_id>")
def shop_item_update(item_id):
    """Change an item, or take it off the shelf (active false) and back."""
    db = SessionLocal()
    try:
        user = current_user(db)
        if user is None or not accounts.is_teacher(user.email):
            return jsonify(error="Only a teacher can stock a shop."), 403
        item = db.query(accounts.ShopItem).filter_by(id=item_id, teacher_id=user.id).first()
        if item is None:
            return jsonify(error="No such item."), 404
        fields, why = _shop_clean(request.get_json(silent=True) or {}, item)
        if why:
            return jsonify(error=why), 400
        for k, v in fields.items():
            setattr(item, k, v)
        db.commit()
        return jsonify(ok=True)
    finally:
        db.close()


@app.post("/api/shop/request")
def shop_request():
    """A student asks for an item. Its tokens are held until the teacher
    answers; they can't ask for more than they have, counting held ones."""
    db = SessionLocal()
    try:
        user = current_user(db)
        if user is None:
            return jsonify(error="Sign in first."), 401
        if accounts.is_teacher(user.email):
            return jsonify(error="Teachers don't spend tokens."), 403
        try:
            item_id = int((request.get_json(silent=True) or {}).get("item"))
        except (TypeError, ValueError):
            return jsonify(error="No such item."), 404
        item = db.query(accounts.ShopItem).filter_by(id=item_id, active=1).first()
        if (item is None or item.theme
                or item.teacher_id not in {c.teacher_id for c in _my_classes(db, user)}):
            return jsonify(error="That isn't in your teacher's shop."), 404
        free = _tokens_free(db, user)
        if free < item.cost:
            return jsonify(error="That costs %d token%s; you have %d to spend."
                           % (item.cost, "" if item.cost == 1 else "s", free)), 409
        row = accounts.ShopRequest(item_id=item.id, teacher_id=item.teacher_id,
                                   student_id=user.id, name=item.name, cost=item.cost)
        db.add(row)
        db.commit()
        return jsonify(ok=True, request=_request_out(row), free=_tokens_free(db, user))
    finally:
        db.close()


@app.post("/api/shop/buy")
def shop_buy():
    """Buy an editor theme: the tokens are spent at once and the theme is
    theirs for good — no request, since it only changes their own screen.
    Spent in one UPDATE that only happens if they have the tokens free,
    counting what is on hold, and recorded as an approved request so the
    teacher can see it was bought."""
    db = SessionLocal()
    try:
        user = current_user(db)
        if user is None:
            return jsonify(error="Sign in first."), 401
        if accounts.is_teacher(user.email):
            return jsonify(error="Teachers don't spend tokens."), 403
        try:
            item_id = int((request.get_json(silent=True) or {}).get("item"))
        except (TypeError, ValueError):
            return jsonify(error="No such theme."), 404
        item = db.query(accounts.ShopItem).filter_by(id=item_id, active=1).first()
        if (item is None or not item.theme
                or item.teacher_id not in {c.teacher_id for c in _my_classes(db, user)}):
            return jsonify(error="That theme isn't in your teacher's shop."), 404
        if item.theme in xp.owned_themes(user):
            return jsonify(error="You already have that theme."), 409
        earned = xp.tokens_earned(xp.total(db, user.id))
        held = _held(db, user.id)
        spent = (db.query(accounts.User)
                   .filter(accounts.User.id == user.id,
                           accounts.User.tokens_used + item.cost + held <= earned)
                   .update({"tokens_used": accounts.User.tokens_used + item.cost},
                           synchronize_session=False))
        if not spent:
            db.rollback()
            return jsonify(error="That costs %d token%s; you have %d to spend."
                           % (item.cost, "" if item.cost == 1 else "s",
                              _tokens_free(db, user))), 409
        db.refresh(user)
        user.themes_owned = ",".join(xp.owned_themes(user) + [item.theme])
        user.editor_theme = item.theme
        db.add(accounts.ShopRequest(item_id=item.id, teacher_id=item.teacher_id,
                                    student_id=user.id, name=item.name, cost=item.cost,
                                    status="approved", decided_at=accounts.now()))
        db.commit()
        return jsonify(ok=True, theme=item.theme, free=_tokens_free(db, user))
    finally:
        db.close()


@app.post("/api/me/theme")
def choose_theme():
    """Use one of their editor themes, or "" for the ordinary light/dark."""
    db = SessionLocal()
    try:
        user = current_user(db)
        if user is None:
            return jsonify(error="Sign in first."), 401
        want = str((request.get_json(silent=True) or {}).get("theme") or "")[:24]
        if not xp.theme_allowed(user, want, xp.level_of(xp.total(db, user.id))):
            return jsonify(error="That theme isn't yours yet."), 403
        user.editor_theme = want
        db.commit()
        return jsonify(ok=True, theme=want)
    finally:
        db.close()


@app.post("/api/shop/request/<int:request_id>/cancel")
def shop_request_cancel(request_id):
    db = SessionLocal()
    try:
        user = current_user(db)
        if user is None:
            return jsonify(error="Sign in first."), 401
        row = db.query(accounts.ShopRequest).filter_by(
            id=request_id, student_id=user.id, status="pending").first()
        if row is None:
            return jsonify(error="That request isn't waiting any more."), 404
        row.status, row.decided_at = "cancelled", accounts.now()
        db.commit()
        return jsonify(ok=True, free=_tokens_free(db, user))
    finally:
        db.close()


@app.post("/api/shop/request/<int:request_id>/<decision>")
def shop_request_decide(request_id, decision):
    """The teacher answers a request. Approving spends the tokens in one
    UPDATE that only happens if they still have them — a token used by hand
    meanwhile, or XP taken back, and it is refused rather than overspent."""
    db = SessionLocal()
    try:
        user = current_user(db)
        if user is None or not accounts.is_teacher(user.email):
            return jsonify(error="Only the teacher can do that."), 403
        if decision not in ("approve", "decline"):
            abort(404)
        row = db.query(accounts.ShopRequest).filter_by(
            id=request_id, teacher_id=user.id, status="pending").first()
        if row is None:
            return jsonify(error="That request isn't waiting any more."), 404
        if decision == "approve":
            earned = xp.tokens_earned(xp.total(db, row.student_id))
            spent = (db.query(accounts.User)
                       .filter(accounts.User.id == row.student_id,
                               accounts.User.tokens_used + row.cost <= earned)
                       .update({"tokens_used": accounts.User.tokens_used + row.cost},
                               synchronize_session=False))
            if not spent:
                db.rollback()
                return jsonify(error="They don't have enough tokens for it any more."), 409
        row.status = "approved" if decision == "approve" else "declined"
        row.decided_at = accounts.now()
        db.commit()
        student = db.query(accounts.User).filter_by(id=row.student_id).first()
        return jsonify(ok=True, status=row.status,
                       tokens=max(0, xp.tokens_earned(xp.total(db, student.id))
                                  - student.tokens_used))
    finally:
        db.close()


def _class_requests(db, course, teacher):
    """Requests waiting on this teacher from this class's students."""
    people = {u.id: u for _, u in _class_students(db, course) if u is not None}
    if not people:
        return []
    rows = (db.query(accounts.ShopRequest)
              .filter(accounts.ShopRequest.teacher_id == teacher.id,
                      accounts.ShopRequest.status == "pending",
                      accounts.ShopRequest.student_id.in_(list(people)))
              .order_by(accounts.ShopRequest.created_at))
    return [_request_out(r, people[r.student_id]) for r in rows]


# --------------------------------------------------------------------------
# Students' own photos, approved by a teacher first
# --------------------------------------------------------------------------
# A student uploads a picture to be their avatar. Until a teacher of one of
# their classes approves it, only that student and those teachers can see
# it; then it is their avatar on every board. accounts.StudentPhoto says why
# it is not an ordinary Image.

#: The page shrinks a photo to 400px square before sending it, which comes
#: to well under this; it is a cap on what a page that didn't could send.
PHOTO_MAX_BYTES = 600 * 1024


def _photo(db, user, status):
    return (db.query(accounts.StudentPhoto)
              .filter(accounts.StudentPhoto.user_id == user.id, accounts.StudentPhoto.status == status, accounts.StudentPhoto.app.in_(EDITOR_IDES))
              .order_by(accounts.StudentPhoto.id.desc()).first())


def _teaches(db, teacher, student):
    """Whether `student` is on the roster of one of `teacher`'s classes —
    which is who may see and decide on their photo."""
    if teacher is None or student is None or not accounts.is_teacher(teacher.email):
        return False
    return db.query(accounts.Enrollment.id).join(
        accounts.Course, accounts.Course.id == accounts.Enrollment.class_id).filter(
        accounts.Course.teacher_id == teacher.id, accounts.Course.app.in_(EDITOR_IDES),
        accounts.Enrollment.email == (student.email or "").lower()).first() is not None


@app.post("/api/me/photo")
def upload_photo():
    """A student's photo, sent for approval. Replaces one already waiting;
    their current avatar stays until a teacher approves the new one."""
    db = SessionLocal()
    try:
        user = current_user(db)
        if user is None:
            return jsonify(error="Sign in first."), 401
        if accounts.is_teacher(user.email):
            return jsonify(error="Only students upload photos."), 403
        f = request.files.get("photo")
        if f is None:
            return jsonify(error="No picture was sent."), 400
        data = f.read(PHOTO_MAX_BYTES + 1)
        if len(data) > PHOTO_MAX_BYTES:
            return jsonify(error="That picture is too big."), 413
        kind = _image_type(data)
        if kind is None:
            return jsonify(error="That isn't a PNG, JPEG, GIF or WebP picture."), 400
        (db.query(accounts.StudentPhoto)
           .filter(accounts.StudentPhoto.user_id == user.id, accounts.StudentPhoto.status == "pending", accounts.StudentPhoto.app.in_(EDITOR_IDES))
           .delete(synchronize_session=False))
        photo = accounts.StudentPhoto(slug=accounts.new_id(db, accounts.StudentPhoto),
                                      user_id=user.id, app=APP_NAME, content_type=kind,
                                      data=data, size=len(data), status="pending")
        db.add(photo)
        db.commit()
        return jsonify(ok=True, pending="photo:" + photo.slug)
    finally:
        db.close()


@app.get("/photo/<slug>")
def serve_photo(slug):
    """A student's photo. Approved: to anyone, like the set's pictures — it
    is on a leaderboard. Waiting: to the student and their teachers only,
    and never cached, so a rejected one doesn't linger in a browser."""
    db = SessionLocal()
    try:
        # Approved: from any editor. An avatar is one per person across all
        # four apps (xp.py), and serving only this app's photos made a photo
        # approved in another one a broken picture on this app's class pages.
        # Waiting: only the app it was sent in, as before.
        photo = db.query(accounts.StudentPhoto).filter_by(slug=clean(slug, 16)).first()
        if photo is None or (photo.status != "approved" and photo.app not in EDITOR_IDES):
            abort(404)
        if photo.status != "approved":
            viewer = current_user(db)
            owner = db.query(accounts.User).filter_by(id=photo.user_id).first()
            if viewer is None or not (viewer.id == photo.user_id or _teaches(db, viewer, owner)):
                abort(404)
        resp = Response(photo.data, mimetype=photo.content_type)
        resp.headers["Cache-Control"] = ("public, max-age=31536000, immutable"
                                         if photo.status == "approved" else "no-store")
        resp.headers["X-Content-Type-Options"] = "nosniff"
        resp.headers["Content-Security-Policy"] = "default-src 'none'; sandbox"
        return resp
    finally:
        db.close()


def _pending_photos(db, course):
    """[{id, slug, name}] of photos waiting from this class's students."""
    people = {u.id: u for _, u in _class_students(db, course) if u is not None}
    if not people:
        return []
    rows = (db.query(accounts.StudentPhoto)
              .filter(accounts.StudentPhoto.user_id.in_(list(people)),
                      accounts.StudentPhoto.status == "pending",
                      accounts.StudentPhoto.app.in_(EDITOR_IDES))
              .order_by(accounts.StudentPhoto.created_at))
    return [{"id": p.id, "url": url_for("serve_photo", slug=p.slug),
             "name": people[p.user_id].display_name()} for p in rows]


@app.post("/api/class/<int:class_id>/photo/<int:photo_id>/<decision>")
def decide_photo(class_id, photo_id, decision):
    """Approve or reject a waiting photo from a student in this class.
    Approving makes it their avatar at once (they asked for it by
    uploading) and replaces any photo approved before; rejecting deletes
    it, picture and all."""
    db = SessionLocal()
    try:
        user, course, bounce = _own_class(db, class_id)
        if bounce:
            return bounce
        if decision not in ("approve", "reject"):
            abort(404)
        photo = db.query(accounts.StudentPhoto).filter(accounts.StudentPhoto.id == photo_id, accounts.StudentPhoto.status == "pending", accounts.StudentPhoto.app.in_(EDITOR_IDES)).first()
        student = (_class_student(db, course, photo.user_id) if photo is not None else None)
        if photo is None or student is None:
            return jsonify(error="That photo isn't waiting any more."), 404
        if decision == "reject":
            db.delete(photo)
            db.commit()
            return jsonify(ok=True)
        (db.query(accounts.StudentPhoto)
           .filter(accounts.StudentPhoto.user_id == student.id, accounts.StudentPhoto.status == "approved", accounts.StudentPhoto.app.in_(EDITOR_IDES))
           .delete(synchronize_session=False))
        photo.status = "approved"
        photo.decided_by, photo.decided_at = user.id, accounts.now()
        student.avatar = "photo:" + photo.slug
        db.commit()
        return jsonify(ok=True)
    finally:
        db.close()


@app.post("/api/assignment/<slug>/xp-bonus")
def set_xp_bonus(slug):
    """The XP an assignment pays for full marks; 0 is none. Setting it pays
    everyone who already has full marks, so students who finished early are
    not the ones who miss out."""
    db = SessionLocal()
    try:
        user, item, bounce = _own_assignment(db, slug)
        if bounce:
            return bounce
        raw = (request.get_json(silent=True) or {}).get("xp")
        try:
            value = int(str(raw if raw not in (None, "") else 0).strip())
        except ValueError:
            return jsonify(error="The bonus has to be a whole number."), 400
        if value < 0 or value > xp.GRANT_LIMIT:
            return jsonify(error="The bonus has to be between 0 and %d." % xp.GRANT_LIMIT), 400
        item.xp_bonus = value
        item.updated_at = accounts.now()
        db.commit()
        paid = 0
        if value:
            students = ({sid for (sid,) in db.query(accounts.Submission.student_id)
                         .filter_by(assignment_id=item.id)}
                        | {sid for (sid,) in db.query(accounts.QuizAnswer.student_id)
                           .filter_by(assignment_id=item.id)})
            paid = sum(1 for sid in students if _full_marks_xp(db, item, sid))
        return jsonify(ok=True, xp_bonus=value, paid=paid)
    finally:
        db.close()


@app.get("/teacher/class/<int:class_id>/xp")
def class_xp(class_id):
    """The class's XP, for its teacher: each student's total, level and
    unspent tokens, with Use and Give XP."""
    db = SessionLocal()
    try:
        user, bounce = _require_teacher(db)
        if bounce:
            return bounce
        course = db.query(accounts.Course).filter(accounts.Course.id == class_id, accounts.Course.app.in_(EDITOR_IDES)).first()
        if course is None or course.teacher_id != user.id:
            abort(404)
        pairs = _class_students(db, course)
        have = xp.totals(db, [u.id for _, u in pairs if u is not None])
        students = []
        for e, u in pairs:
            row = {"name": e.name or e.email, "email": e.email, "id": None}
            if u is not None:
                row.update(xp.summary(have.get(u.id, 0), u.tokens_used))
                row.update(id=u.id, avatar=xp.avatar_of(u), hidden=bool(u.board_hidden),
                           held=_held(db, u.id))
            students.append(row)
        ctx = user_context(db)
        ctx.update(course=course, students=students, token_every=xp.TOKEN_EVERY,
                   grant_limit=xp.GRANT_LIMIT, behaviors=xp.BEHAVIORS,
                   photos=_pending_photos(db, course),
                   requests=_class_requests(db, course, user),
                   events=[_event_out(db, e) for e in _event_rows(db, course)])
        return render_template("class_xp.html", **ctx)
    finally:
        db.close()


def _class_student(db, course, raw_id):
    """The User for a student id the teacher's page sent, if they are on
    this class's roster — the id is checked, not trusted, or any teacher
    could give XP to anyone."""
    try:
        student_id = int(raw_id)
    except (TypeError, ValueError):
        return None
    for _, u in _class_students(db, course):
        if u is not None and u.id == student_id:
            return u
    return None


@app.post("/api/class/<int:class_id>/xp")
def class_give_xp(class_id):
    """XP from the teacher, with a reason each student sees, to one student
    (`student`) or several at once (`students`). Negative is a penalty —
    and takes back a grant made by mistake — but never below 0 XP
    (xp.penalty_for): a student it would move by nothing is left out and
    named in `skipped`."""
    db = SessionLocal()
    try:
        user, course, bounce = _own_class(db, class_id)
        if bounce:
            return bounce
        data = request.get_json(silent=True) or {}
        wanted = data.get("students")
        if not isinstance(wanted, list):
            wanted = [data.get("student")]
        students = []
        for raw in wanted[:200]:
            student = _class_student(db, course, raw)
            if student is None:
                return jsonify(error="That student isn't in this class."), 404
            if student not in students:
                students.append(student)
        if not students:
            return jsonify(error="Choose a student first."), 400
        try:
            amount = int(str(data.get("xp", "")).strip())
        except ValueError:
            return jsonify(error="XP has to be a whole number."), 400
        if amount == 0 or abs(amount) > xp.GRANT_LIMIT:
            return jsonify(error="XP has to be between -%d and %d, and not 0."
                           % (xp.GRANT_LIMIT, xp.GRANT_LIMIT)), 400
        reason = clean(data.get("reason"), 200) or "From your teacher"
        have = xp.totals(db, [u.id for u in students])
        out, skipped = {}, []
        for student in students:
            moved = xp.penalty_for(amount, have.get(student.id, 0))
            if not moved:
                skipped.append(xp.board_name(student))
            elif not xp.award(db, student.id, xp.grant_source(), moved, reason, APP_NAME,
                              by_id=user.id):
                return jsonify(error="That XP wasn't saved. Try again."), 500
            db.refresh(student)
            out[student.id] = xp.summary(xp.total(db, student.id), student.tokens_used)
        reply = {"ok": True, "students": out, "skipped": skipped}
        if len(students) == 1:
            reply.update(out[students[0].id])
        return jsonify(reply)
    finally:
        db.close()


def _event_rows(db, course, limit=10):
    return (db.query(accounts.ClassEvent)
              .filter(accounts.ClassEvent.class_id == course.id, accounts.ClassEvent.app.in_(EDITOR_IDES))
              .order_by(accounts.ClassEvent.created_at.desc(), accounts.ClassEvent.id.desc())
              .limit(limit).all())


def _event_hits(db, event_row, show_hidden=True):
    """[{name, xp}] for who an event moved. A student hidden from the
    leaderboard is "A classmate" on the students' page — hiding means not
    being named to the class."""
    rows = (db.query(accounts.XpAward)
              .filter(accounts.XpAward.source.like("event:%d:%%" % event_row.id)).all())
    users = {u.id: u for u in db.query(accounts.User).filter(
        accounts.User.id.in_([r.user_id for r in rows] or [0]))}
    hits = []
    for r in rows:
        u = users.get(r.user_id)
        # First name only on the students' page; the teacher's keeps the
        # initial, to tell two Anas apart.
        name = (xp.board_name(u) if show_hidden else xp.first_name(u)) if u is not None else "A classmate"
        if u is not None and u.board_hidden and not show_hidden:
            name = "A classmate"
        hits.append({"name": name, "xp": r.xp})
    hits.sort(key=lambda h: h["name"].lower())
    return hits


def _event_out(db, row, show_hidden=True):
    icon = next((e["icon"] for e in xp.EVENTS if e["id"] == row.kind), "\U0001F3B2")
    return {"id": row.id, "title": row.title, "text": row.text, "icon": icon,
            "when": _utc_iso(row.created_at), "undone": bool(row.undone),
            "hits": _event_hits(db, row, show_hidden)}


_rng = random.SystemRandom()


@app.post("/api/class/<int:class_id>/event")
def class_event(class_id):
    """Draw a random event (xp.EVENTS) and apply it to the class's
    signed-in students. Applied at once — the teacher presses it in front
    of the class, the way Classcraft's was — and Undo takes it back."""
    db = SessionLocal()
    try:
        user, course, bounce = _own_class(db, class_id)
        if bounce:
            return bounce
        people = [u for _, u in _class_students(db, course) if u is not None]
        if not people:
            return jsonify(error="No one in this class has signed in yet."), 400
        have = xp.totals(db, [u.id for u in people])
        event = xp.pick_event(_rng)
        row = accounts.ClassEvent(class_id=course.id, app=APP_NAME, kind=event["id"],
                                  title=event["title"], text=event["text"], by_id=user.id)
        db.add(row)
        db.commit()
        for u in xp.event_targets(event, people, have, _rng):
            moved = xp.penalty_for(event["xp"], have.get(u.id, 0))
            xp.award(db, u.id, "event:%d:%d" % (row.id, u.id), moved,
                     "Random event: " + event["title"], APP_NAME, by_id=user.id)
        return jsonify(ok=True, event=_event_out(db, row))
    finally:
        db.close()


def _latest_event(db, course):
    """The class's last random event, for the top of its page — for a day
    after it happened, and not once undone."""
    rows = _event_rows(db, course, limit=1)
    if not rows or rows[0].undone:
        return None
    t = rows[0].created_at
    if t.tzinfo is None:
        t = t.replace(tzinfo=timezone.utc)
    if accounts.now() - t > timedelta(days=1):
        return None
    return _event_out(db, rows[0], show_hidden=False)


@app.post("/api/class/<int:class_id>/event/<int:event_id>/undo")
def class_event_undo(class_id, event_id):
    """Take an event back: its XP rows go, and the event is marked undone.
    The one place XP rows are deleted rather than added to — an offsetting
    "-15 Undone" in every student's history would be noise about nothing."""
    db = SessionLocal()
    try:
        user, course, bounce = _own_class(db, class_id)
        if bounce:
            return bounce
        row = db.query(accounts.ClassEvent).filter(accounts.ClassEvent.id == event_id, accounts.ClassEvent.class_id == course.id, accounts.ClassEvent.app.in_(EDITOR_IDES)).first()
        if row is None:
            return jsonify(error="No such event."), 404
        (db.query(accounts.XpAward)
           .filter(accounts.XpAward.source.like("event:%d:%%" % row.id))
           .delete(synchronize_session=False))
        row.undone = 1
        db.commit()
        return jsonify(ok=True)
    finally:
        db.close()


@app.get("/me/xp")
def my_xp():
    """Every piece of XP this student has had, newest first, with why."""
    db = SessionLocal()
    try:
        user = current_user(db)
        if user is None:
            return redirect(url_for("login", next=request.path))
        rows = (db.query(accounts.XpAward).filter_by(user_id=user.id)
                  .order_by(accounts.XpAward.created_at.desc(), accounts.XpAward.id.desc())
                  .limit(1000).all())
        ctx = user_context(db)
        ctx.update(rows=rows, game=xp.summary(xp.total(db, user.id), user.tokens_used))
        return render_template("my_xp.html", **ctx)
    finally:
        db.close()


@app.post("/api/class/<int:class_id>/tokens")
def class_use_token(class_id):
    """Use one of a student's tokens: the count goes down by one. What it
    bought is the teacher's to record, outside the app.

    One UPDATE, conditional on there being a token left, so a double click
    on two workers uses one token, not two."""
    db = SessionLocal()
    try:
        user, course, bounce = _own_class(db, class_id)
        if bounce:
            return bounce
        student = _class_student(db, course, (request.get_json(silent=True) or {})
                                 .get("student"))
        if student is None:
            return jsonify(error="That student isn't in this class."), 404
        earned = xp.tokens_earned(xp.total(db, student.id))
        used = (db.query(accounts.User)
                  .filter(accounts.User.id == student.id,
                          accounts.User.tokens_used < earned)
                  .update({"tokens_used": accounts.User.tokens_used + 1},
                          synchronize_session=False))
        db.commit()
        db.refresh(student)
        if not used:
            return jsonify(error="They have no tokens left."), 409
        return jsonify(ok=True, tokens=max(0, earned - student.tokens_used))
    finally:
        db.close()


# --------------------------------------------------------------------------
# Pictures in descriptions
# --------------------------------------------------------------------------

#: After the editor has shrunk a big photo (class_teacher.html); a GIF, which
#: it leaves alone so it still moves, is the usual reason to get near it.
IMAGE_MAX_BYTES = 4_000_000

# What a file IS, from its first bytes. The name and the type the browser
# sent are both whatever the sender chose. No SVG: it can carry script.
_IMAGE_MAGIC = (
    (b"\x89PNG\r\n\x1a\n", "image/png"),
    (b"\xff\xd8\xff", "image/jpeg"),
    (b"GIF87a", "image/gif"),
    (b"GIF89a", "image/gif"),
)


def _image_type(data):
    for magic, kind in _IMAGE_MAGIC:
        if data.startswith(magic):
            return kind
    if len(data) > 12 and data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "image/webp"
    return None


@app.post("/api/image")
def upload_image():
    """A picture for a description, from a teacher. Answers its address,
    which the editor writes into the markdown as ![](...)."""
    db = SessionLocal()
    try:
        user = current_user(db)
        if user is None or not accounts.is_teacher(user.email):
            return jsonify(error="Only a teacher can add pictures."), 403
        f = request.files.get("image")
        if f is None:
            return jsonify(error="No picture was sent."), 400
        data = f.read(IMAGE_MAX_BYTES + 1)
        if len(data) > IMAGE_MAX_BYTES:
            return jsonify(error="That picture is too big (4 MB at most)."), 413
        kind = _image_type(data)
        if kind is None:
            return jsonify(error="That isn't a PNG, JPEG, GIF or WebP picture."), 400
        img = accounts.Image(slug=accounts.new_id(db, accounts.Image), app=APP_NAME,
                             owner_id=user.id, content_type=kind, data=data,
                             size=len(data))
        db.add(img)
        db.commit()
        return jsonify(ok=True, url=url_for("serve_image", slug=img.slug))
    finally:
        db.close()


@app.get("/img/<slug>")
def serve_image(slug):
    """A description's picture. No sign-in: a class page's pictures are only
    reachable from the page, and the address is not guessable. Never
    changes once made, so browsers keep it."""
    db = SessionLocal()
    try:
        img = db.query(accounts.Image).filter_by(slug=clean(slug, 16)).first()
        if img is None:
            abort(404)
        resp = Response(img.data, mimetype=img.content_type)
        resp.headers["Cache-Control"] = "public, max-age=31536000, immutable"
        # The type is the one its bytes were checked to be; never let a
        # browser second-guess it into something that runs.
        resp.headers["X-Content-Type-Options"] = "nosniff"
        resp.headers["Content-Security-Policy"] = "default-src 'none'; sandbox"
        return resp
    finally:
        db.close()


# --------------------------------------------------------------------------
# Teaching live
#
# The teacher presses Go live in their ordinary editor and keeps working the
# way they always do — tabs, notes, Run. Every few hundred milliseconds the
# current file is written to one row. Students open /live/<code>, watch that
# row appear above them, and type their own copy underneath.
#
# THE STUDENT'S OWN EDITOR IS NEVER WRITTEN TO FROM THE WIRE. Nothing that
# arrives from a poll can reach it: the mirror and the student's editor are
# two CodeMirror instances and only the mirror is ever given text. A class
# losing a paragraph of their own work because the teacher typed is the one
# failure that would stop anyone using this twice, so it is arranged to be
# impossible rather than avoided carefully.
#
# There is deliberately no button that copies the teacher's code into the
# student's editor. Typing it is the exercise.
# --------------------------------------------------------------------------

#: How stale a session can get before it is swept. A lesson is an hour; a row
#: still being pushed to is never touched, however old.
LIVE_STALE_HOURS = 12


def _live_now():
    return datetime.now(timezone.utc)


def _find_live(db, code):
    """A live lesson by its code, of any IDE this editor teaches: its `app`
    is the lesson's IDE (EDITOR_IDES), which says which page the class gets
    (live_page) — a web lesson's preview, a Flask lesson's address bar."""
    return db.query(accounts.LiveSession).filter(
        accounts.LiveSession.code == (code or "").strip().lower(),
        accounts.LiveSession.app.in_(EDITOR_IDES)).first()


@app.get("/api/live/assignments")
def live_assignments():
    """The teacher's open assignments, for the chooser on Go live.

    Picking one is what makes Turn in possible for the class, so this is not
    decoration: a lesson with no assignment is a lesson nobody can hand
    anything in from.
    """
    db = SessionLocal()
    try:
        user = current_user(db)
        if user is None or not accounts.is_teacher(user.email):
            return jsonify(error="Only a teacher can start a live lesson."), 403
        # Of the IDE the editor is teaching (`ide`, Python when left out):
        # a web lesson can only be turned in to a web assignment.
        ide = _ide_asked(request.args) or APP_NAME
        rows = (db.query(accounts.Assignment)
                  .filter_by(teacher_id=user.id, app=ide,
                             archived=0, closed=0)
                  .filter(accounts.Assignment.kind.notin_(("lesson", "lab", "discussion")))
                  .order_by(func.coalesce(accounts.Assignment.updated_at,
                                          accounts.Assignment.created_at).desc())
                  .limit(40).all())
        return jsonify(assignments=[{"slug": a.slug, "title": a.title}
                                    for a in rows])
    finally:
        db.close()


@app.get("/api/live/assignment/<slug>")
def live_assignment_starter(slug):
    """One assignment's starter, for opening it in the editor on Go live.

    Separate from the list above on purpose: the list is shown every time
    Go live is pressed and is only titles, while this is fetched once and
    only if the teacher says yes to loading it. Sending every starter with
    the list would be up to a few megabytes for a chooser most of which is
    never read.
    """
    db = SessionLocal()
    try:
        user = current_user(db)
        if user is None or not accounts.is_teacher(user.email):
            return jsonify(error="Only a teacher can do that."), 403
        item, why = _assignment_for(db, user, clean(slug, 16))
        if why or item is None:
            return jsonify(error=why or "No such assignment."), 404
        return jsonify(title=item.title, code=item.code, files=item.file_map())
    finally:
        db.close()


def _assignment_for(db, user, slug):
    """The teacher's own assignment by slug, or (None, reason).

    Checked against teacher_id rather than just the teacher list, so one
    teacher cannot attach a lesson to another's assignment and collect their
    class's work.
    """
    if not slug:
        return None, None
    item = db.query(accounts.Assignment).filter(
        accounts.Assignment.slug == slug,
        accounts.Assignment.app.in_(EDITOR_IDES)).first()
    if item is None:
        return None, "No assignment with that link."
    if item.teacher_id != user.id:
        return None, "That is not your assignment."
    if item.closed:
        return None, "That assignment is closed, so nothing could be "\
                     "turned in to it."
    if _is_lab(item):
        return None, "A lab isn't taught live: students do it on its own page."
    if _is_discussion(item):
        return None, "A discussion isn't taught live: the class posts on its own page."
    return item, None


def _slug_of_assignment(db, assignment_id):
    if not assignment_id:
        return ""
    row = db.query(accounts.Assignment).filter_by(id=assignment_id).first()
    return row.slug if row else ""


def _title_of_assignment(db, assignment_id):
    if not assignment_id:
        return ""
    row = db.query(accounts.Assignment).filter_by(id=assignment_id).first()
    return row.title if row else ""


def _live_host_name(user):
    """What the class's page calls the teacher: the last word of their name.

    Google hands over the whole name, and "Stephen Franz's output" across
    thirty screens is long and not what a class calls anyone. A one-word
    name is used as it is, and an account with no name at all falls back to
    the email's first half, as everywhere else.
    """
    words = (user.name or "").split()
    return words[-1] if words else user.display_name()


def _newest_lesson(db, host_id, assignment_id):
    """The assignment's lesson: the newest one its teacher has for it.

    ONE ASSIGNMENT, ONE LESSON. Every way in goes here — the assignment
    page's link (_lesson_for), Go live (live_start), and any older link for
    the same assignment, which the class page and the poll send on to this
    one (live_page, live_poll). Older rows exist: before Go live reused a
    taught lesson, teaching one again made a new code, and the link posted
    in Classroom for one section kept opening the old row — ended, holding
    another section's last code — while the teacher taught in the new one.
    """
    return (db.query(accounts.LiveSession)
              .filter(accounts.LiveSession.host_id == host_id,
                      accounts.LiveSession.app.in_(EDITOR_IDES),
                      accounts.LiveSession.assignment_id == assignment_id)
              .order_by(accounts.LiveSession.started_at.desc(),
                        accounts.LiveSession.id.desc()).first())


def _lesson_for(db, user, item):
    """The live lesson for this assignment, made now if it has none.

    MADE AHEAD, NOT STARTED. A teacher posts the lesson's link in Google
    Classroom the day before, so the link has to exist before the lesson
    does. It is made ended, with version 0 — "not started yet" (see
    _waiting) — and comes on the air the ordinary way: the teacher opens
    it and presses Teach, which reopens this row under the same code.

    The newest lesson already held for the assignment is reused rather than
    a new one made, because the link a class has is the one that must keep
    working (the same rule as Teach this lesson again).
    """
    live = _newest_lesson(db, user.id, item.id)
    if live is None:
        live = accounts.LiveSession(
            code=accounts.new_id(db, accounts.LiveSession, "code"),
            # the assignment's IDE is its lesson's (live_page)
            app=_ide_of(item), host_id=user.id, host_name=_live_host_name(user),
            title=item.title, body="", filename=entry_of(_ide_of(item), item.file_map()),
            version=0,
            assignment_id=item.id, ended=1)
        db.add(live)
        db.commit()
    return live


@app.post("/api/assignment/<slug>/live/reset")
def reset_live(slug):
    """Forget what this assignment's lesson last had on screen — its code,
    output and slide — keeping its link, so teaching it again starts from
    the assignment's own starter rather than where the last lesson ended.

    For a lesson that ended in the wrong place, and for the ones the old Go
    live relabelled (see live_start), which hold another assignment's code
    and look, from here, exactly like any other taught lesson."""
    db = SessionLocal()
    try:
        user, item, bounce = _own_assignment(db, slug)
        if bounce:
            return bounce
        live = _lesson_for(db, user, item)
        if not live.ended:
            return jsonify(error="It's live now. End the lesson first."), 409
        live.body = ""
        live.output = ""
        live.cursor = ""
        live.slide = ""
        live.snippet = ""
        live.filename = "main.py"
        db.commit()
        return jsonify(ok=True)
    finally:
        db.close()


def _waiting(live):
    """Made ahead and never taught: ended, with nothing ever pushed. Its
    class is told it has not started, and their page keeps checking, rather
    than being told a lesson that has not happened is over."""
    return bool(live.ended) and not live.version


@app.get("/teacher/<slug>/live")
def teach_assignment_live(slug):
    """Go live on an assignment, from the dashboard: its lesson, made if
    need be, opened in the editor the way Teach this lesson again opens it —
    the starter loaded and the lesson's own code put back on the air."""
    db = SessionLocal()
    try:
        user, bounce = _require_teacher(db)
        if bounce:
            return bounce
        item = db.query(accounts.Assignment).filter(
            accounts.Assignment.slug == slug,
            accounts.Assignment.app.in_(EDITOR_IDES)).first()
        if item is None or item.teacher_id != user.id:
            abort(404)
        if _is_lesson(item):
            return redirect(url_for("edit_lesson", slug=item.slug, go="live"))
        if _is_lab(item):                  # no live mode for labs
            return redirect(url_for("teacher_assignment", slug=item.slug))
        if _is_discussion(item):           # nor for a discussion: its page
            return redirect(url_for("open_assignment", slug=item.slug))
        live = _lesson_for(db, user, item)
        # In the assignment's own editor: a web lesson taught from the Python
        # one would push its page's text to a class running it as Python.
        ide = _ide_of(item)
        return redirect(url_for("index", teach=live.code, a=item.slug,
                                **({} if ide == APP_NAME else {"ide": ide})))
    finally:
        db.close()


@app.post("/api/live/start")
def live_start():
    """Open a session, or hand back the one already running.

    Reusing the open one matters: pressing Go live after a reload should put
    the same code back on the projector, not invent a second one that half
    the class is not looking at.
    """
    db = SessionLocal()
    try:
        user = current_user(db)
        if user is None or not accounts.is_teacher(user.email):
            return jsonify(error="Only a teacher can start a live lesson."), 403

        data = request.get_json(silent=True) or {}
        body = data.get("body")
        if not isinstance(body, str):
            body = ""
        if len(body.encode("utf-8")) > MAX_CODE_BYTES:
            return jsonify(error="That file is too large to share live."), 413

        wanted = clean(data.get("assignment"), 16)
        item, why = _assignment_for(db, user, wanted)
        if why:
            return jsonify(error=why), 400
        # The lesson's IDE: its assignment's, else the editor's (`ide`).
        ide = _ide_of(item) if item is not None else (_ide_asked(data) or APP_NAME)
        if item is not None and _ide_asked(data) not in (None, ide):
            return jsonify(error="That assignment is a different kind of project "
                                 "from the one open here."), 400
        # The first file can be the notes, answer keys and all.
        if quiz.is_notes(data.get("filename")):
            body = quiz.redact(body)

        # One open lesson per teacher, whichever IDE it is in.
        live = (db.query(accounts.LiveSession)
                  .filter(accounts.LiveSession.host_id == user.id,
                          accounts.LiveSession.app.in_(EDITOR_IDES),
                          accounts.LiveSession.ended == 0)
                  .order_by(accounts.LiveSession.started_at.desc()).first())

        # A RESUME ONLY EVER REATTACHES. The editor remembers the lesson it
        # was broadcasting so a reload carries on, and used to resume by
        # calling this route like a fresh Go live — so when that lesson had
        # ended (or been swept), a teacher who merely opened the editor was
        # put on their class's screens in a brand-new lesson they never
        # started. It showed up as "sign in and I'm live". Now a resume names
        # the lesson it means, and gets that one, still open, or nothing.
        resume = clean(data.get("resume"), 16)
        if resume and (live is None or live.code != resume):
            return jsonify(resumed=False)

        # REOPENING YESTERDAY'S LESSON. Only ever on the teacher's say-so: they
        # open the lesson's own link, press "Teach this lesson again" there
        # (live.html, as the host), and the editor sends its code here. Never
        # on a resume — that is the "sign in and I'm live" bug above, coming
        # back by a different door. Same row, same code, so the link the class
        # bookmarked works again, and their browsers still hold yesterday's
        # typing under that code.
        reopen = clean(data.get("reopen"), 16)
        if reopen:
            old = _find_live(db, reopen)
            if old is None or old.host_id != user.id:
                return jsonify(error="That lesson isn't one of yours."), 404
            # One open lesson per teacher, always. `live` above is "the newest
            # open one", so a second open row would quietly win every later
            # Go live and reload over the lesson the class is looking at.
            (db.query(accounts.LiveSession)
               .filter(accounts.LiveSession.host_id == user.id,
                       accounts.LiveSession.app.in_(EDITOR_IDES),
                       accounts.LiveSession.ended == 0,
                       accounts.LiveSession.id != old.id)
               .update({"ended": 1, "updated_at": _live_now()},
                       synchronize_session=False))
            old.ended = 0
            live = old

        # GO LIVE ON A DIFFERENT ASSIGNMENT ends the lesson still open. It
        # used to carry on in it and only relabel it with the new assignment,
        # so the row kept the OLD assignment's code under the NEW one's name:
        # from then on that was the new assignment's live lesson, its link
        # said "Teach this lesson again", and teaching it loaded the right
        # notes with the other assignment's code. A lesson's code and its
        # assignment must always belong together. The same assignment, or a
        # resume (which never says which assignment), carries on as before.
        if (live is not None and not reopen and not resume and "assignment" in data
                and live.assignment_id != (item.id if item else None)):
            live.ended = 1
            live.updated_at = _live_now()
            live = None
        # GO LIVE FROM ANOTHER KIND OF PROJECT ends the lesson open in the
        # last one, assignment or not: a class on a Python lesson would be
        # sent a web page's text to run as Python. Not on a resume, which
        # only ever reattaches the lesson it names.
        if live is not None and not reopen and not resume and _ide_of(live) != ide:
            live.ended = 1
            live.updated_at = _live_now()
            live = None

        # THIS ASSIGNMENT'S OWN LINK, taught before or not. The teacher posts
        # it ahead (_lesson_for) — in Classroom, on the class page — and it
        # has to keep working for the whole unit. This used to reuse only a
        # link never taught, and start a new code for one already taught, on
        # the grounds that anything else was guessing which old lesson was
        # meant. It is not a guess: an assignment has one lesson, the one its
        # page shows, and the newest is that one. The cost of the new code
        # was real and silent — the class sat on the posted link reading
        # "this lesson has ended" while the teacher taught to nobody, and the
        # assignment page swapped to the new link so the old one looked
        # wrong. Go live with no assignment still starts fresh.
        #
        # And the lesson already open, or the one reopened from its link, is
        # swapped for that one when it is an older row for the assignment
        # (see _newest_lesson): the class is sent to the newest, so teaching
        # anywhere else would be teaching to an empty room. A resume too: it
        # only gets this far for a lesson already on the air, and carrying on
        # in an older row would be carrying on where the class can't follow.
        target = item.id if item is not None else None
        if (live is not None and live.assignment_id is not None
                and _newest_lesson(db, user.id, live.assignment_id).id != live.id):
            target = live.assignment_id
            live.ended = 1
            live.updated_at = _live_now()
            live = None
        if live is None and target is not None:
            own = _newest_lesson(db, user.id, target)
            if own is not None:
                own.ended = 0
                # 0 is "made ahead, never taught" (_waiting); a taught one
                # moves on so every student's poll sees the new file.
                own.version = (own.version or 0) + 1
                own.body = body
                own.filename = clean(data.get("filename"), 200) or entry_of(ide, {})
                own.title = clean(data.get("title"), 200) or own.title
                own.host_name = _live_host_name(user)
                live = own

        if live is None:
            live = accounts.LiveSession(
                code=accounts.new_id(db, accounts.LiveSession, "code"),
                app=ide,
                host_id=user.id,
                host_name=_live_host_name(user),
                title=clean(data.get("title"), 200) or "Live lesson",
                body=body,
                filename=clean(data.get("filename"), 200) or entry_of(ide, {}),
                # 1, not 0: version 0 on an ended lesson means "made ahead
                # and never taught" (_waiting), and a lesson started here
                # and ended before its first push must not look like that.
                version=1,
                assignment_id=item.id if item else None,
            )
            db.add(live)
        else:
            live.title = clean(data.get("title"), 200) or live.title
            # Refreshed on every resume, so a lesson opened before the name
            # rule changed picks it up at the teacher's next reload.
            live.host_name = _live_host_name(user)
            # Resuming after a reload must not quietly drop the assignment —
            # the class would carry on with no way to hand anything in, and
            # nothing would say so. Only an explicit choice changes it, and
            # a different assignment never gets here (see above): it is a
            # new lesson, not this one relabelled.
            if "assignment" in data:
                live.assignment_id = item.id if item else None
        live.updated_at = _live_now()
        db.commit()

        _sweep_live(db)
        return jsonify(code=live.code, version=live.version,
                       assignment=(item.slug if item else
                                   _slug_of_assignment(db, live.assignment_id)),
                       assignment_title=(item.title if item else
                                         _title_of_assignment(db, live.assignment_id)),
                       # so a teacher who reloads mid-lesson is shown that
                       # something is still out, and can take it back
                       snippet_out=bool(live.snippet),
                       # so a reload carries on from the same slide rather
                       # than sending the class back to the title
                       slide=live.slide or "",
                       url=url_for("live_page", code=live.code, _external=True))

    finally:
        db.close()


def _sweep_live(db):
    """Close sessions nobody has pushed to for hours.

    Without this the table grows a row per lesson forever, and — worse — a
    teacher who closed the tab last Tuesday still has an "open" session, so
    Go live today reuses a code the class no longer has.
    """
    cutoff = _live_now() - timedelta(hours=LIVE_STALE_HOURS)
    try:
        (db.query(accounts.LiveSession)
           .filter(accounts.LiveSession.ended == 0,
                   accounts.LiveSession.updated_at < cutoff)
           .update({"ended": 1}, synchronize_session=False))
        db.commit()
    except Exception:
        db.rollback()          # a sweep failing must never fail the lesson


@app.post("/api/live/<code>/push")
def live_push(code):
    """The teacher's current file. Called every few hundred milliseconds.

    `seq` is a stamp from the teacher's browser that only ever goes up, and
    the write is conditional on it being higher than what the row already
    has. Two pushes overtaking each other on a slow connection would
    otherwise leave the OLDER text in the row with a HIGHER version, and the
    class would sit looking at a line their teacher had already fixed.
    """
    db = SessionLocal()
    try:
        user = current_user(db)
        if user is None:
            return jsonify(error="Not signed in."), 403

        live = _find_live(db, code)
        if live is None:
            return jsonify(error="No such live lesson."), 404
        # Only the host, checked against the row rather than against the
        # teacher list: a second teacher must not be able to type into
        # somebody else's lesson.
        if live.host_id != user.id:
            return jsonify(error="This is not your live lesson."), 403
        if live.ended:
            return jsonify(error="That live lesson has ended.", ended=True), 409

        data = request.get_json(silent=True) or {}
        body = data.get("body")
        if not isinstance(body, str):
            return jsonify(error="Nothing to send."), 400
        if len(body.encode("utf-8")) > MAX_CODE_BYTES:
            return jsonify(error="That file is too large to share live."), 413
        try:
            seq = int(data.get("seq", 0))
        except (TypeError, ValueError):
            return jsonify(error="Bad sequence number."), 400

        filename = clean(data.get("filename"), 200) or live.filename

        # THE ANSWER KEYS STOP HERE. The teacher's editor sends its notes as
        # written, `[x]` and `answer:` included; what is stored, and so what
        # every poll hands the class, has them taken out. The keys are kept
        # first, so a question is answerable the moment a student can see it.
        # The open file is redacted too when it is the notes: with the .md tab
        # selected, `body` is the very same text.
        notes = data.get("notes")
        if quiz.is_notes(filename) or isinstance(notes, str):
            if live.assignment_id:
                _store_quiz_keys(db, live.assignment_id,
                                 [notes, body if quiz.is_notes(filename) else ""])
            if quiz.is_notes(filename):
                body = quiz.redact(body)
            if isinstance(notes, str):
                notes = quiz.redact(notes)

        fields = {"body": body, "filename": filename,
                  "version": seq, "updated_at": _live_now()}
        # The project's notes ride along on every push (see LiveSession.notes).
        # Only when sent: an editor tab still running the code from before
        # this existed sends none, and must not wipe them.
        if isinstance(notes, str):
            if len(notes.encode("utf-8")) > MAX_CODE_BYTES:
                return jsonify(error="Those notes are too large to share live."), 413
            fields["notes"] = notes

        # Which slide those notes are, "3/5", or "" when they are not slides.
        # Same rule as notes: only when sent.
        slide = data.get("slide")
        if isinstance(slide, str):
            fields["slide"] = slide if re.fullmatch(r"\d{1,4}/\d{1,4}", slide) else ""

        # Where the teacher's caret is, "line:ch", or what they have
        # highlighted, "anchor-head" as two of those. Same rule as notes: only
        # when sent. Anything else is stored as none rather than refused, so a
        # bad caret can never cost the class the code that came with it.
        # A selection's numbers are one digit shorter so the pair still fits
        # the 24 characters of the cursor column — a longer value would be
        # refused by Postgres and lose the whole push, code and all.
        cursor = data.get("cursor")
        if isinstance(cursor, str):
            fields["cursor"] = (cursor if re.fullmatch(
                r"\d{1,6}:\d{1,6}|\d{1,5}:\d{1,5}-\d{1,5}:\d{1,5}", cursor)
                else "")

        # What the teacher's Run printed. Trimmed here rather than refused:
        # a runaway print loop is exactly when the output is huge, and a 413
        # would throw away the code that came with it, freezing the mirror
        # for as long as the loop ran. The tail is what anyone wants to read.
        output = data.get("output")
        if isinstance(output, str):
            raw = output.encode("utf-8")
            if len(raw) > LIVE_OUTPUT_BYTES:
                output = raw[-LIVE_OUTPUT_BYTES:].decode("utf-8", "ignore")
            fields["output"] = output

        # The page the teacher's last Run made, in a web or Flask lesson: the
        # whole built page (WebIDE), or {path, html} / {sql, html} (FlaskIDE).
        # Too big, it is DROPPED, not refused, for the same reason as the
        # output: a 413 would take the code down with it, and the mirror
        # would freeze with the button still saying Live. Half a page cannot
        # be trimmed into anything that renders, so the class is shown none.
        page = data.get("page")
        if isinstance(page, str) and not IDES[_ide_of(live)]["entry_in_code"]:
            cap = LIVE_PAGE_BYTES if _ide_of(live) == "webide" else IDES[_ide_of(live)]["max_file_bytes"]
            fields["page"] = page if len(page.encode("utf-8")) <= cap else ""

        # One statement, so two workers cannot interleave a read and a write.
        # `version < seq` is what drops a stale push, and it is also why this
        # cannot be an ORM assignment followed by a commit.
        changed = (db.query(accounts.LiveSession)
                     .filter(accounts.LiveSession.id == live.id,
                             accounts.LiveSession.version < seq)
                     .update(fields, synchronize_session=False))
        db.commit()
        if not changed:
            # Not an error: a push that lost the race has nothing to say, and
            # the teacher's browser should carry on rather than retry.
            return jsonify(stale=True, version=live.version)
        return jsonify(version=seq)
    finally:
        db.close()


#: What a laser pointer may be (static/laser.js has the formats and why):
#: a place in the open file, "c:line:column:down" with the last two in
#: hundredths, or on a slide, "s:slide:path:where" — `path` the child indices
#: down from the slide's box, `where` a character and a distance from it in
#: hundredths of an em ("t12:85,-140"), or a spot on a picture in
#: thousandths ("e450,300"). "c:line:ch" and a bare "t12" are what the first
#: version sent, and an editor tab opened before the change still sends them.
#: Always inside the 80 characters of LiveSession.pointer: a longer one would
#: be refused by Postgres, and only SQLite would let it through.
LASER = re.compile(r"c:\d{1,6}:\d{1,8}(?::-?\d{1,5})?"
                   r"|s:\d{1,4}:(?:\d{1,3}(?:\.\d{1,3}){0,11})?:"
                   r"(?:t\d{1,6}(?::-?\d{1,5},-?\d{1,5})?|e\d{1,4},\d{1,4})")
#: The path to it: up to LASER_PATH places, each with the teacher's clock.
LASER_PATH = 20


@app.post("/api/live/<code>/point")
def live_point(code):
    """Where the teacher's laser pointer is, or "" when they let go of Alt.

    Separate from the push, and leaving `version` alone, so pointing does
    not send thirty students the whole file several times a second (see
    LiveSession.pointer). Kept in order by its own stamp, as a push is, so a
    late "" cannot put out a pointer that came after it — or a late place
    bring back one the teacher has let go of."""
    db = SessionLocal()
    try:
        user = current_user(db)
        live = _find_live(db, code)
        if live is None or user is None or live.host_id != user.id:
            return jsonify(error="This is not your live lesson."), 403
        if live.ended:
            return jsonify(error="That live lesson has ended.", ended=True), 409
        data = request.get_json(silent=True) or {}
        try:
            seq = int(data.get("seq", 0))
        except (TypeError, ValueError):
            return jsonify(error="Bad sequence number."), 400
        pointer = data.get("pointer")
        if not isinstance(pointer, str) or (pointer and not LASER.fullmatch(pointer)):
            return jsonify(error="That isn't somewhere to point."), 400
        # The path is checked place by place, as `pointer` is: it goes to
        # every student, so nothing in it is passed on unread. An editor tab
        # from before paths sends none, and its class sees the place alone.
        path = data.get("path", "")
        if not isinstance(path, str):
            return jsonify(error="That isn't a path."), 400
        items = path.split(";") if path else []
        if len(items) > LASER_PATH or not all(
                re.fullmatch(r"\d{1,9}@(.+)", it) and LASER.fullmatch(it.split("@", 1)[1])
                for it in items):
            return jsonify(error="That isn't a path."), 400
        changed = (db.query(accounts.LiveSession)
                     .filter(accounts.LiveSession.id == live.id,
                             accounts.LiveSession.pointer_seq < seq)
                     .update({"pointer": pointer, "pointer_seq": seq,
                              "pointer_path": path if pointer else ""},
                             synchronize_session=False))
        db.commit()
        return jsonify(ok=True, stale=not changed)
    finally:
        db.close()


@app.post("/api/live/<code>/send")
def live_send(code):
    """A snippet the teacher highlighted and sent, or "" to take it back.

    WHY THIS EXISTS WHEN THE MIRROR CANNOT BE COPIED. Typing the lesson is
    the exercise, so the mirror refuses copy and there is no button that
    brings the teacher's file down. But some code is not the exercise — a
    long list of data, a helper the lesson uses but does not teach — and
    making thirty people type it out is lost time. This is the teacher saying
    "this bit, you may have". What goes out is only what they highlighted,
    and it only reaches a student's editor when that student presses Insert.

    Stamped exactly like a push, through the same `version < seq` guard,
    because it has to move `version` to reach anyone: students poll against
    `version` and are answered 304 otherwise. The consequence is that a push
    and a send can overtake each other and one of them lose — app.js retries
    a losing send, and forgets what it last pushed so the file goes again.
    """
    db = SessionLocal()
    try:
        user = current_user(db)
        if user is None:
            return jsonify(error="Not signed in."), 403
        live = _find_live(db, code)
        if live is None:
            return jsonify(error="No such live lesson."), 404
        # The host, checked against the row: another teacher must not be able
        # to put code on somebody else's class's screens.
        if live.host_id != user.id:
            return jsonify(error="This is not your live lesson."), 403
        if live.ended:
            return jsonify(error="That live lesson has ended.", ended=True), 409

        data = request.get_json(silent=True) or {}
        snippet = data.get("snippet")
        if not isinstance(snippet, str):
            return jsonify(error="Nothing to send."), 400
        if len(snippet.encode("utf-8")) > MAX_CODE_BYTES:
            return jsonify(error="That is too much to send."), 413
        try:
            seq = int(data.get("seq", 0))
        except (TypeError, ValueError):
            return jsonify(error="Bad sequence number."), 400

        changed = (db.query(accounts.LiveSession)
                     .filter(accounts.LiveSession.id == live.id,
                             accounts.LiveSession.version < seq)
                     .update({"snippet": snippet, "snippet_seq": seq,
                              "version": seq, "updated_at": _live_now()},
                             synchronize_session=False))
        db.commit()
        if not changed:
            return jsonify(stale=True, version=live.version)
        return jsonify(version=seq, sent=bool(snippet))
    finally:
        db.close()


@app.post("/api/live/<code>/stop")
def live_stop(code):
    db = SessionLocal()
    try:
        user = current_user(db)
        live = _find_live(db, code)
        if live is None:
            return jsonify(error="No such live lesson."), 404
        if user is None or live.host_id != user.id:
            return jsonify(error="This is not your live lesson."), 403
        live.ended = 1
        live.updated_at = _live_now()
        live.pointer = ""          # or teaching it again starts with it lit
        live.pointer_path = ""
        db.commit()
        return jsonify(ended=True)
    finally:
        db.close()


@app.get("/api/live/<code>")
def live_poll(code):
    """What the class asks for, once a second, all lesson.

    Answers 304 when nothing has changed, which is almost every time. Thirty
    students polling is thirty small queries a second and no payload at all
    until a key is pressed.

    No sign-in required, on purpose: a student who cannot get Google to work
    must still be able to follow the lesson.
    """
    db = SessionLocal()
    try:
        live = _find_live(db, code)
        if live is None:
            return jsonify(error="No such live lesson."), 404
        try:
            seen = int(request.args.get("v", -1))
        except (TypeError, ValueError):
            seen = -1

        if seen == live.version and not live.ended:
            # The laser pointer has its own stamp (LiveSession.pointer). A
            # page that sends `p` and is behind on it gets the pointer and
            # nothing else; a page from before the laser sends none and
            # gets its 304 as always.
            try:
                pointed = int(request.args.get("p", -1))
            except (TypeError, ValueError):
                pointed = -1
            if "p" not in request.args or pointed == live.pointer_seq:
                return ("", 304)
            return jsonify(version=live.version, pointer_only=True,
                           pointer=live.pointer or "",
                           pointer_path=live.pointer_path or "",
                           pointer_seq=live.pointer_seq or 0)
        # A page left open on an older link for the assignment is sent on to
        # its lesson, as live_page sends one opened there. Only asked of an
        # ended row: an older one always is (live_start ends it), and that
        # keeps the extra query off the once-a-second poll of a lesson on air.
        if live.ended and live.assignment_id:
            newest = _newest_lesson(db, live.host_id, live.assignment_id)
            if newest is not None and newest.id != live.id:
                return jsonify(moved=newest.code, ended=True)
        return jsonify(
            version=live.version,
            body=live.body,
            filename=live.filename,
            title=live.title,
            host=live.host_name,
            ended=bool(live.ended),
            waiting=_waiting(live),
            snippet=live.snippet or "",
            snippet_seq=live.snippet_seq or 0,
            notes=live.notes or "",
            slide=live.slide or "",
            output=live.output or "",
            cursor=live.cursor or "",
            # Nobody points at an ended lesson, whatever was left in the row.
            pointer="" if live.ended else (live.pointer or ""),
            pointer_path="" if live.ended else (live.pointer_path or ""),
            pointer_seq=live.pointer_seq or 0,
            # The teacher's page (a web or Flask lesson's), only to a page
            # that doesn't already have this one (`pg`, its _page_id): sent
            # with every poll it would be thirty students pulling hundreds of
            # kilobytes a second for a page that has not changed. A page that
            # sends no `pg` (FlaskIDE's) gets it every time, as it always did.
            page_id=_page_id(live.page),
            **({"page": live.page or ""}
               if request.args.get("pg", "") != _page_id(live.page) else {}),
            **_live_extras_for_class(db, live),
        )
    finally:
        db.close()


def _page_id(page):
    """A short name for the teacher's page, so a poll can leave it out
    (WebIDE's). "" for no page at all."""
    if not page:
        return ""
    return hashlib.sha1(page.encode("utf-8")).hexdigest()[:16]


# --------------------------------------------------------------------------
# The teacher's slides on every student's screen
#
# static/deck_show.js writes out the slide on the teacher's screen and posts it
# here; static/deck_view.js shows it over the page of everyone on the lesson's
# link. The students are sent one slide with nothing in it to run, never the
# deck, so teacher_deck's rule that a deck reaches only its teacher still holds.
# It works on a lesson that isn't on the air: the slides usually come first, and
# they leave the lesson's own `version`, and so "not started yet", alone.
# --------------------------------------------------------------------------

#: A slide is written out with the deck's CSS, and any pictures inlined.
DECK_FRAME_MAX_BYTES = 4_000_000
#: With no word from the teacher's tab for this long the show is over, or a tab
#: that crashed or a laptop that went to sleep would leave a class staring at a
#: slide with no way back to their work. Long, because a browser slows the timers
#: of a tab that isn't in front, and the teacher may be in another tab.
DECK_SHOW_STALE_SECONDS = 180


def _with_deck_show(html, live):
    """The deck with the teacher's side of the show added, the stored file
    untouched. Before the last </body>, so it starts after the deck's own
    script has drawn the first slide."""
    config = json.dumps({"code": live.code,
                         "join": request.host + url_for("live_page", code=live.code)})
    # laser.js first: deck_show.js points with it (Alt, as in a live lesson).
    add = ('<script>window.DECK_SHOW=%s;</script><script src="%s"></script><script src="%s"></script>'
           % (config.replace("<", "\\u003c"), url_for("static", filename="laser.js"),
              url_for("static", filename="deck_show.js")))
    at = html.lower().rfind("</body>")
    return html + add if at < 0 else html[:at] + add + html[at:]


def _deck_is_showing(row):
    """Is this DeckShow row (or its small columns) a show still going?"""
    return bool(row is not None and row.showing
                and time.time() - row.beat < DECK_SHOW_STALE_SECONDS)


@app.get("/api/assignment/<slug>/showing")
def assignment_showing(slug):
    """For View teacher lesson on the class page: is the teacher showing this
    assignment's slides now, and if so on which lesson?

    Asked on the click, by slug, so the page doesn't carry the lesson's code: a
    teacher can hide an assignment's live link from students (ClassItem.show_live),
    and a code in every class page would undo that. It is only told while the
    slides are up, when the class is meant to be there. Not showing is an ordinary
    answer, and the button then does nothing: the teacher asked for that.
    """
    db = SessionLocal()
    try:
        item = db.query(accounts.Assignment).filter(accounts.Assignment.slug == slug, accounts.Assignment.app.in_(EDITOR_IDES)).first()
        if item is None:
            return jsonify(showing=False)
        live = _newest_lesson(db, item.teacher_id, item.id)
        row = None
        if live is not None:
            row = (db.query(DeckShow.showing, DeckShow.beat)
                     .filter(DeckShow.code == live.code).first())
        if not _deck_is_showing(row):
            return jsonify(showing=False)
        return jsonify(showing=True, code=live.code)
    finally:
        db.close()


@app.post("/api/live/<code>/deck")
def live_deck_push(code):
    db = SessionLocal()
    try:
        user = current_user(db)
        live = _find_live(db, code)
        if live is None:
            return jsonify(error="No such live lesson."), 404
        # The host, as on live_send: nobody else puts things on this class's screens.
        if user is None or live.host_id != user.id:
            return jsonify(error="This is not your live lesson."), 403
        data = request.get_json(silent=True) or {}
        try:
            seq = int(data.get("seq", 0))
        except (TypeError, ValueError):
            return jsonify(error="Bad sequence number."), 400
        now = int(time.time())
        rows = db.query(DeckShow).filter(DeckShow.code == live.code)
        if data.get("beat"):
            rows.filter(DeckShow.showing == 1).update({"beat": now}, synchronize_session=False)
            db.commit()
            return jsonify(ok=True)
        if not data.get("showing"):
            # Keyed on the stamp, so a slide that was overtaken can't start it again.
            rows.filter(DeckShow.seq < seq).update(
                {"showing": 0, "seq": seq, "frame": ""}, synchronize_session=False)
            db.commit()
            return jsonify(ok=True)
        try:
            raw = base64.b64decode(data.get("data") or "", validate=True)
        except (ValueError, TypeError):
            return jsonify(error="That slide didn't arrive whole."), 400
        if len(raw) > DECK_FRAME_MAX_BYTES:
            return jsonify(error="This slide is too big to send (4 MB at most)."), 413
        try:
            frame = json.loads(raw.decode("utf-8"))
        except ValueError:
            return jsonify(error="That slide didn't arrive whole."), 400
        keys = ("head", "body", "html_attrs", "body_attrs")
        if not isinstance(frame, dict) or not all(isinstance(frame.get(k), str) for k in keys):
            return jsonify(error="That slide didn't arrive whole."), 400
        text = json.dumps({k: frame[k] for k in keys})
        if rows.first() is None:
            db.add(DeckShow(code=live.code, showing=1, seq=seq, beat=now, frame=text))
            try:
                db.commit()
                return jsonify(ok=True, stale=False)
            except IntegrityError:      # the other worker made it just now
                db.rollback()
        # Stamped as a push is: two slides overtaking each other must not leave
        # the older one on thirty screens.
        changed = rows.filter(DeckShow.seq < seq).update(
            {"showing": 1, "seq": seq, "beat": now, "frame": text},
            synchronize_session=False)
        db.commit()
        return jsonify(ok=True, stale=not changed)
    finally:
        db.close()


@app.post("/api/live/<code>/deck/point")
def live_deck_point(code):
    """Where the teacher's laser is on the slide they are showing, or "" when
    they let go of Alt (deck_show.js). As live_point, but for the slides:
    the same check of every place, kept in order by its own stamp, and it
    moves neither the slide nor the lesson, so pointing doesn't send anyone a
    slide again."""
    db = SessionLocal()
    try:
        user = current_user(db)
        live = _find_live(db, code)
        if live is None or user is None or live.host_id != user.id:
            return jsonify(error="This is not your live lesson."), 403
        data = request.get_json(silent=True) or {}
        try:
            seq = int(data.get("seq", 0))
        except (TypeError, ValueError):
            return jsonify(error="Bad sequence number."), 400
        pointer = data.get("pointer")
        if not isinstance(pointer, str) or (pointer and not LASER.fullmatch(pointer)):
            return jsonify(error="That isn't somewhere to point."), 400
        path = data.get("path", "")
        if not isinstance(path, str):
            return jsonify(error="That isn't a path."), 400
        items = path.split(";") if path else []
        if len(items) > LASER_PATH or not all(
                re.fullmatch(r"\d{1,9}@(.+)", it) and LASER.fullmatch(it.split("@", 1)[1])
                for it in items):
            return jsonify(error="That isn't a path."), 400
        values = {"pointer": pointer, "seq": seq, "path": path if pointer else ""}
        rows = db.query(DeckPointer).filter(DeckPointer.code == live.code)
        if rows.first() is None:
            db.add(DeckPointer(code=live.code, **values))
            try:
                db.commit()
                return jsonify(ok=True, stale=False)
            except IntegrityError:      # the other worker made it just now
                db.rollback()
        changed = rows.filter(DeckPointer.seq < seq).update(values, synchronize_session=False)
        db.commit()
        return jsonify(ok=True, stale=not changed)
    finally:
        db.close()


@app.get("/api/live/<code>/deck")
def live_deck_poll(code):
    """What each student's page asks, all lesson. 304 unless there is news, and
    only the small columns until there is. No sign-in, as live_poll: anyone who
    can follow the lesson can see the slide its teacher is showing."""
    db = SessionLocal()
    try:
        name = (code or "").strip().lower()
        row = (db.query(DeckShow.seq, DeckShow.showing, DeckShow.beat)
                 .filter(DeckShow.code == name).first())
        try:
            seen = int(request.args.get("d", 0))
        except (TypeError, ValueError):
            seen = 0
        if not _deck_is_showing(row):
            return ("", 304) if not seen else jsonify(showing=False)
        # The laser (live_deck_point): sent when the page's `p` is behind it,
        # and only to a page that sends `p` — one from before the laser
        # keeps its 304s. A slide sent again carries no stale pointer.
        laser = {}
        if "p" in request.args:
            pt = (db.query(DeckPointer.seq, DeckPointer.pointer, DeckPointer.path)
                    .filter(DeckPointer.code == name).first())
            try:
                pointed = int(request.args.get("p", 0))
            except (TypeError, ValueError):
                pointed = 0
            if pt is not None and pt.seq != pointed:
                laser = {"pointer": pt.pointer or "", "pointer_path": pt.path or "",
                         "pointer_seq": pt.seq}
        if seen == row.seq:
            if not laser:
                return ("", 304)
            return jsonify(showing=True, seq=row.seq, pointer_only=True, **laser)
        full = db.query(DeckShow.seq, DeckShow.frame).filter(DeckShow.code == name).first()
        return jsonify(showing=True, seq=full.seq, frame=json.loads(full.frame), **laser)
    finally:
        db.close()


@app.get("/api/live/<code>/answers")
def live_answers(code):
    """How many of the class have answered each question, for the count on
    each question card in the teacher's editor while live ("18 / 22").

    The questions are the ones the class was last sent (`live.notes`, keys
    already out), in order, so a question the teacher has just edited counts
    the answers given to it as the class sees it. Each comes with its prompt,
    as the class's copy has it (blanks already emptied by redaction), which
    is how the editor finds its own card: the teacher's copy has no ids.

    Out of the students HERE NOW: the class's attendance sittings active in
    the last VISIT_GAP_MINUTES (accounts.Visit). Answered counts only those
    same students, so a student who answered from the link last week does not
    make it read 23 / 22. A lesson in no class has no "here": then it is the
    count alone, and `here` is null.

    Only the lesson's teacher; anyone else is told it does not exist."""
    db = SessionLocal()
    try:
        user = current_user(db)
        live = _find_live(db, code)
        if live is None or user is None or user.id != live.host_id:
            abort(404)
        item, here = _live_here(db, live)
        if item is None:
            return jsonify(questions=[], here=None)
        out = []
        for piece in quiz._blocks(live.notes or ""):
            if piece[0] != "quiz":
                continue
            q = quiz.parse("\n".join(piece[2]))
            # The class's copy has no key to work an id out from; it has
            # the `id:` line redaction wrote, which is what every answer to
            # it is stored under.
            qid = q["given_id"] or q["qid"]
            if not qid:
                continue
            who = {sid for (sid,) in
                   db.query(accounts.QuizAnswer.student_id)
                     .filter_by(assignment_id=item.id, qid=qid)}
            out.append({"prompt": q["prompt"].strip(),
                        "answered": len(who & here) if here is not None else len(who)})
        return jsonify(questions=out, here=len(here) if here is not None else None)
    finally:
        db.close()


def _live_here(db, live):
    """(the lesson's assignment, the ids of its class's students here now).

    "Here" is the class's attendance sittings active in the last
    VISIT_GAP_MINUTES (accounts.Visit): signed-in students with a page of
    the class open, the live page included. None for a lesson in no class,
    which has no "here" to count against. The host isn't a student."""
    item = (db.query(accounts.Assignment).filter_by(id=live.assignment_id).first()
            if live.assignment_id else None)
    if item is None:
        return None, None
    _, course = _class_of(db, item)
    if course is None:
        return item, None
    cutoff = accounts.now() - timedelta(minutes=accounts.VISIT_GAP_MINUTES)
    here = {uid for (uid,) in
            db.query(accounts.Visit.user_id)
              .filter(accounts.Visit.class_id == course.id,
                      accounts.Visit.last_at >= cutoff).distinct()}
    here.discard(live.host_id)
    return item, here


# --------------------------------------------------------------------------
# The class, live (Nov 2026, the teacher's request: make live mode "more
# interesting for the kids"). Students' pages say what they did — a step's
# card passed, a first prediction, "I'm stuck" / "I'm done" — and the
# teacher's editor asks every few seconds for the class's side of it:
# "17 / 22 done" on each card, a chart of the class's guesses under each
# prediction (anonymous, on the projector as they come in), and how many
# are stuck or done (counts only, never names — the teacher's choice). The
# teacher's editor also starts a countdown, and calls the celebration when
# the whole class has passed a step; both reach the class on the lesson's
# own poll, as the version moves (live_extra).
# --------------------------------------------------------------------------

LIVE_GUESS_SHOWN = 5          # the most common guesses charted; the rest are "other"
LIVE_PARTY_XP = 5             # each, for a step the whole class finished
LIVE_TIMER_MAX = 60 * 60      # seconds: a countdown longer than a lesson is a typo
SIGNAL_KEY = re.compile(r"^[a-z0-9]{1,24}$")


def _live_extras_for_class(db, live):
    """The countdown and the last celebration, for the class's poll: what's
    left on the clock in ms (the page counts down from it by its own clock,
    so a wrong clock there doesn't matter), and the party's seq and step."""
    row = db.query(LiveExtra).filter_by(live_id=live.id).first()
    if row is None or live.ended:
        return {"timer_left": 0, "timer_total": 0, "party_seq": 0, "party_key": ""}
    left = max(0, row.timer_end - int(time.time() * 1000)) if row.timer_end else 0
    return {"timer_left": left, "timer_total": row.timer_total if row.timer_end else 0,
            "party_seq": row.party_seq, "party_key": row.party_key}


@app.post("/api/live/<code>/signal")
def live_signal(code):
    """A student says what they did: {kind: step|guess|hand, key, value}.

    Signed-in students only (see LiveSignal); anyone else is told nothing
    happened, which is what a signed-out page should hear. A step answers
    which one to finish it they were ("You were #5!")."""
    db = SessionLocal()
    try:
        user = current_user(db)
        live = _find_live(db, code)
        if live is None or live.ended:
            return jsonify(ok=False), 404
        if user is None or user.id == live.host_id:
            return jsonify(ok=False)
        data = request.get_json(silent=True) or {}
        kind = data.get("kind")
        key = str(data.get("key") or "")
        if kind == "step":
            if not SIGNAL_KEY.match(key):
                return jsonify(error="Bad step."), 400
            mine = _signal_once(db, live, user, "step", key, "1")
            rank = (db.query(func.count(LiveSignal.id))
                      .filter(LiveSignal.live_id == live.id, LiveSignal.kind == "step",
                              LiveSignal.key == key, LiveSignal.id <= mine.id).scalar())
            return jsonify(ok=True, rank=rank)
        if kind == "guess":
            if not SIGNAL_KEY.match(key):
                return jsonify(error="Bad prediction."), 400
            guess = str(data.get("value") or "").replace("\r", "")
            guess = "\n".join(l.strip() for l in guess.split("\n")).strip()[:300]
            _signal_once(db, live, user, "guess", key, ("1|" if data.get("right") else "0|") + guess)
            return jsonify(ok=True)
        if kind == "hand":
            value = data.get("value")
            if value not in ("stuck", "done", ""):
                return jsonify(error="Bad hand."), 400
            # One hand at a time: saying done takes stuck down, and the other way.
            (db.query(LiveSignal)
               .filter(LiveSignal.live_id == live.id, LiveSignal.user_id == user.id,
                       LiveSignal.kind == "hand")
               .delete(synchronize_session=False))
            if value:
                db.add(LiveSignal(live_id=live.id, user_id=user.id, kind="hand",
                                  key="stuck" if value == "stuck" else ("done:" + (live.slide or ""))[:40]))
            db.commit()
            return jsonify(ok=True)
        return jsonify(error="Bad signal."), 400
    finally:
        db.close()


def _signal_once(db, live, user, kind, key, value):
    """The student's row for this, made if it isn't there. The first stays."""
    row = (db.query(LiveSignal)
             .filter_by(live_id=live.id, user_id=user.id, kind=kind, key=key).first())
    if row is not None:
        return row
    row = LiveSignal(live_id=live.id, user_id=user.id, kind=kind, key=key, value=value)
    db.add(row)
    try:
        db.commit()
        return row
    except IntegrityError:                 # the other worker made it first
        db.rollback()
        return (db.query(LiveSignal)
                  .filter_by(live_id=live.id, user_id=user.id, kind=kind, key=key).first())


@app.get("/api/live/<code>/class")
def live_class(code):
    """The class's side of the lesson, for the teacher's editor (and its
    pop-out on the projector): {here, steps: {key: n}, guesses: {key:
    {n, top: [{text, n, right}], other}}, stuck, done}. Counts only — no
    names anywhere — and only of students here now, when the lesson has a
    class. Only the lesson's teacher."""
    db = SessionLocal()
    try:
        user = current_user(db)
        live = _find_live(db, code)
        if live is None or user is None or user.id != live.host_id:
            abort(404)
        _, here = _live_here(db, live)
        rows = db.query(LiveSignal.user_id, LiveSignal.kind, LiveSignal.key, LiveSignal.value) \
                 .filter(LiveSignal.live_id == live.id).all()
        if here is not None:
            rows = [r for r in rows if r[0] in here]
        steps, guesses, stuck, done = {}, {}, 0, 0
        done_key = ("done:" + (live.slide or ""))[:40]
        for uid, kind, key, value in rows:
            if kind == "step":
                steps[key] = steps.get(key, 0) + 1
            elif kind == "guess":
                right, _, text = value.partition("|")
                g = guesses.setdefault(key, {})
                hit = g.setdefault(text, [0, right == "1"])
                hit[0] += 1
            elif kind == "hand":
                if key == "stuck":
                    stuck += 1
                elif key == done_key:
                    done += 1
        charts = {}
        for key, g in guesses.items():
            ranked = sorted(g.items(), key=lambda kv: (-kv[1][0], kv[0]))
            top = [{"text": t, "n": v[0], "right": v[1]} for t, v in ranked[:LIVE_GUESS_SHOWN]]
            charts[key] = {"n": sum(v[0] for v in g.values()), "top": top,
                           "other": sum(v[0] for _, v in ranked[LIVE_GUESS_SHOWN:])}
        return jsonify(here=len(here) if here is not None else None, steps=steps,
                       guesses=charts, stuck=stuck, done=done)
    finally:
        db.close()


@app.post("/api/live/<code>/extra")
def live_extra(code):
    """The teacher's editor starts or stops the countdown ({timer: seconds},
    0 stops it), or calls the celebration for a step the whole class has
    passed ({party: key}). With the teacher's `seq`, as a push: the class
    hears of it when the version moves, on the poll they already make.

    The party is checked here, not taken on the page's word: every student
    here has passed that step, and there is more than one of them. Each
    who passed it gets LIVE_PARTY_XP, once (the source names the lesson and
    the step)."""
    db = SessionLocal()
    try:
        user = current_user(db)
        live = _find_live(db, code)
        if live is None or user is None or user.id != live.host_id:
            return jsonify(error="This is not your live lesson."), 403
        if live.ended:
            return jsonify(error="That live lesson has ended.", ended=True), 409
        data = request.get_json(silent=True) or {}
        try:
            seq = int(data.get("seq", 0))
        except (TypeError, ValueError):
            return jsonify(error="Bad sequence number."), 400
        row = db.query(LiveExtra).filter_by(live_id=live.id).first()
        if row is None:
            row = LiveExtra(live_id=live.id)
            db.add(row)
        paid = []
        if "timer" in data:
            try:
                secs = int(data.get("timer") or 0)
            except (TypeError, ValueError):
                return jsonify(error="Bad timer."), 400
            secs = max(0, min(LIVE_TIMER_MAX, secs))
            row.timer_end = int(time.time() * 1000) + secs * 1000 if secs else 0
            row.timer_total = secs
        elif "party" in data:
            key = str(data.get("party") or "")
            if not SIGNAL_KEY.match(key):
                return jsonify(error="Bad step."), 400
            _, here = _live_here(db, live)
            passed = {uid for (uid,) in db.query(LiveSignal.user_id).filter_by(
                live_id=live.id, kind="step", key=key)}
            if not here or len(here) < 2 or not here <= passed:
                db.rollback()
                return jsonify(error="Not everyone here has finished that step.", party=False), 409
            if row.party_key == key:
                db.rollback()
                return jsonify(ok=True, party=False)        # already celebrated
            row.party_key = key
            row.party_seq = (row.party_seq or 0) + 1
            paid = sorted(passed & here)
        else:
            return jsonify(error="Nothing to do."), 400
        db.commit()
        # The class hears of it at the next poll; a push already past this
        # stamp has moved the version anyway.
        db.query(accounts.LiveSession).filter(
            accounts.LiveSession.id == live.id,
            accounts.LiveSession.version < seq).update(
            {"version": seq, "updated_at": _live_now()}, synchronize_session=False)
        db.commit()
        for uid in paid:
            xp.award(db, uid, "liveparty:%d:%s" % (live.id, key), LIVE_PARTY_XP,
                     "The whole class finished a step", _ide_of(live))
        return jsonify(ok=True, party=bool(paid), paid=len(paid))
    finally:
        db.close()


@app.post("/api/live/<code>/keep")
def live_keep(code):
    """A student saving their own copy from the live page.

    THIS IS NOT /api/draft, AND THE DIFFERENCE IS THE WHOLE POINT.

    /api/draft makes a free-standing project with no assignment on it, and a
    draft with no assignment can never be turned in — the button cannot even
    appear. That is what made handing work in from a live lesson impossible.

    When the lesson has an assignment, this creates or finds the draft for
    (this student, that assignment): the very row /a/<slug> would have made.
    So a student who opened the handout link this morning and joins the
    lesson this afternoon carries on with ONE copy, and whichever way they
    came in, Turn in is there.

    With no assignment on the lesson it behaves exactly like /api/draft, so
    a lesson that is just a lesson still saves.
    """
    db = SessionLocal()
    try:
        user = current_user(db)
        if user is None:
            return jsonify(error="Sign in first, then you can save your work."), 401

        live = _find_live(db, code)
        if live is None:
            return jsonify(error="No such live lesson."), 404

        data = request.get_json(silent=True) or {}
        ide = _ide_of(live)
        spec = IDES[ide]
        source = data.get("code", "")
        if not isinstance(source, str) or not source.strip():
            return jsonify(error="There's nothing to save yet."), 400
        if len(source.encode("utf-8")) > (MAX_CODE_BYTES if spec["entry_in_code"]
                                          else spec["max_file_bytes"]):
            return jsonify(error="That program is too large to save."), 413

        item = None
        if live.assignment_id:
            item = db.query(accounts.Assignment).filter_by(
                id=live.assignment_id).first()

        draft = None
        if item is not None:
            # One per student per assignment — there is a unique constraint
            # on exactly this pair, so looking first is what keeps the insert
            # below from colliding with the handout link.
            draft = db.query(accounts.Draft).filter_by(
                owner_id=user.id, assignment_id=item.id).first()

        # The project's other files, from the tabs on the live page. An EMPTY
        # map means "leave them alone", never "delete them all": the live page
        # has no way to remove a file, so an empty map from it can only be an
        # editor tab still running the code from before it had tabs, and that
        # code sent `files: {}` on every save. Taking it at its word would wipe
        # an assignment's data files without a word.
        if spec["entry_in_code"]:
            files, file_error = validate_files(data.get("files"), ide)
            if file_error:
                return jsonify(error=file_error), 400
        else:
            # A web or Flask project is all files: what the page sends as
            # `code` is its entry (index.html; app.py, query.sql or
            # index.php), and it goes back among the rest — the rest as sent,
            # or else what the draft (or the assignment) already has.
            # WebIDE's and FlaskIDE's live_keep, one rule for both.
            rest = data.get("files") if isinstance(data.get("files"), dict) and data.get("files") else None
            base = (draft.file_map() if draft is not None else
                    quiz.redact_files(item.file_map()) if item is not None else {})
            entries = spec.get("entries") or (spec["entry"],)
            if any(e in base for e in entries):
                entry = entry_of(ide, base)
            else:
                entry = data.get("entry") if data.get("entry") in entries else spec["entry"]
            project = dict(rest if rest is not None else base)
            project[entry] = source
            files, file_error = validate_files(project, ide)
            if file_error:
                return jsonify(error=file_error), 400
            source = ""

        if draft is None:
            # SEEDED FROM THE ASSIGNMENT, exactly as /a/<slug> seeds one. An
            # assignment can ship data files and notes; a student who joins
            # the lesson without opening the handout link first would
            # otherwise get a copy with none of them, and the program they
            # were told to run would fail on a missing file.
            draft = accounts.Draft(
                slug=accounts.new_id(db, accounts.Draft),
                owner_id=user.id,
                assignment_id=item.id if item else None,
                app=ide,
                title=(item.title if item else (live.title or "Live lesson")),
                code=source,
                files=(json.dumps(files) if files else
                       json.dumps(quiz.redact_files(item.file_map()))
                       if item is not None else "{}"),
            )
            db.add(draft)
        else:
            stale = _stale(draft, data)
            if stale:
                return stale
            draft.code = source
            if files:
                draft.files = json.dumps(_keep_notes(draft, files))
            draft.updated_at = accounts.now()
        _written(draft, data)

        db.commit()
        return jsonify(
            slug=draft.slug,
            version=draft.version,
            url=url_for("open_draft", slug=draft.slug),
            assignment=(item.slug if item else ""),
            assignment_title=(item.title if item else ""),
            can_turn_in=bool(item),
            # The whole project, not just the file they typed. Turning in
            # replaces a draft's files with what is posted, so a live page
            # that sent none would delete the assignment's attached data
            # files at the moment the work was handed in. With the notes as
            # they are now, or the page would put the old ones back.
            files=_current_notes(item, draft.file_map()),
        )
    finally:
        db.close()


@app.get("/live/")
@app.get("/live")
def live_join():
    """Type a code in. The page students are sent to when they have a code."""
    db = SessionLocal()
    try:
        ctx = user_context(db)
        ctx.update(live=None, code="", joined=False, is_host=False,
                   assignment=None, submitted_at="",
                   error=request.args.get("error", ""))
        return render_template("live.html", **ctx)
    finally:
        db.close()


@app.get("/live/<code>")
def live_page(code):
    db = SessionLocal()
    try:
        live = _find_live(db, code)
        if live is None:
            return redirect(url_for("live_join", error="No lesson with that code."))
        # An older link for the assignment opens its lesson (_newest_lesson).
        if live.assignment_id:
            newest = _newest_lesson(db, live.host_id, live.assignment_id)
            if newest is not None and newest.id != live.id:
                return redirect(url_for("live_page", code=newest.code))
        user = current_user(db)
        item = None
        submitted_at = ""
        if live.assignment_id:
            item = db.query(accounts.Assignment).filter_by(
                id=live.assignment_id).first()
        # A lesson's class follows it full screen; its teacher still gets
        # the card below, whose button goes to the lesson's Present.
        if _is_lesson(item) and not (user is not None and user.id == live.host_id):
            return _lesson_page(db, item, user, live)
        # If they have already handed this in, the button says so rather than
        # pretending nothing happened — the same wording the editor uses.
        if item is not None and user is not None:
            done = db.query(accounts.Submission).filter_by(
                assignment_id=item.id, student_id=user.id).first()
            if done is not None:
                submitted_at = _local(done.submitted_at, "%b %d at %I:%M %p")

        # WHAT THE STUDENT'S EDITOR STARTS WITH, when their browser has nothing
        # of its own for this lesson. The same as /a/<slug> would give them:
        # their own draft of the assignment if they have one, else its starter.
        #
        # THE DRAFT IS NOT A NICETY. Saving from the live page writes into
        # that draft (see live_keep), replacing its code with the live editor.
        # Started empty, a student who did half the assignment from the link
        # this morning would type one line here, press Save, and lose the
        # morning's work without a word.
        #
        # Rendered into the page, never sent on the poll: it is the student's
        # starting point, like opening the link, not the teacher reaching into
        # their editor.
        #
        # The project's other files come the same way, from the same row, and
        # show as tabs beside main.py. Without them the live page was main.py
        # alone: a student could not see the words.txt their program opens,
        # and Run failed on a file that was sitting in their project.
        starter = ""
        starter_files = {}
        draft_version = None
        ide = _ide_of(live)
        in_code = IDES[ide]["entry_in_code"]
        # The file the student's editor opens on. Without an assignment, a
        # Flask lesson says which by the teacher's open file (FlaskIDE's rule).
        low = (live.filename or "").lower()
        entry = (entry_of(ide, {}) if ide != "flaskide" else
                 "query.sql" if low.endswith(".sql") else
                 "index.php" if low.endswith(".php") else "app.py")
        if item is not None:
            starter = item.code or ""
            starter_files = quiz.redact_files(item.file_map())
            if user is not None:
                mine = db.query(accounts.Draft).filter_by(
                    owner_id=user.id, assignment_id=item.id).first()
                if mine is not None:
                    starter = mine.code or ""
                    starter_files = _current_notes(item, mine.file_map())
                    draft_version = mine.version or 0
            if not in_code:
                # The entry is one of the files: it starts the editor, and
                # the rest are its tabs (WebIDE's and FlaskIDE's live_page).
                entry = entry_of(ide, starter_files)
                starter = starter_files.get(entry, "")
                starter_files = {k: v for k, v in starter_files.items() if k != entry}

        ctx = user_context(db)
        ctx.update(
            live=live,
            code=live.code,
            joined=True,
            is_host=bool(user is not None and user.id == live.host_id),
            assignment=item,
            submitted_at=submitted_at,
            starter=starter,
            starter_files=starter_files,
            draft_version=draft_version,
            waiting=_waiting(live),
            error="",
            attend_class=_attend_item(db, user, item, live=True),
            entry=entry,
            sql_entry="query.sql",
            php_entry="index.php",
        )
        # The class's page is the lesson's IDE's: WebIDE's preview, or
        # FlaskIDE's address bar, moved here with them.
        page = {"webide": "live_web.html", "flaskide": "live_flask.html"}.get(ide, "live.html")
        return render_template(page, **ctx)
    finally:
        db.close()


#: The examples on /help/questions, each (kind, heading, what to know, the
#: block). The page shows each block's source beside how it looks, and
#: test_quiz.py reads every one with quiz.parse and checks it is the kind it
#: says and answerable — so the help cannot quietly drift from the format.
QUESTION_EXAMPLES = [
    ("choice", "Multiple choice",
     "Put [x] on the right choice. More than one [x] means any of them counts.",
     'What does len("hello") return?\n- [ ] "hello"\n- [x] 5\n- [ ] 4\npoints: 2'),
    ("text", "Short answer",
     "One answer: line for each answer you'll accept. Capitals, extra spaces "
     "and a full stop at the end don't matter; nothing else is forgiven.",
     "Which keyword repeats code while a condition stays true?\n"
     "answer: while\nanswer: a while loop"),
    ("long", "Long response",
     "type: long (or type: essay) gives students a box with a small toolbar — "
     "bold, italic, underline, lists. There is no key: you give it points on "
     "the assignment's page, and it says \u201cto grade\u201d until you do.",
     "Explain, in a paragraph, why a while loop needs its condition to change.\n"
     "type: long\npoints: 5"),
    ("blank", "Fill in the blank",
     "type: blank, then write each answer inside [[ ]] where the blank goes — in "
     "code too. | separates answers you'll all accept. Each blank is worth its "
     "share of the points.",
     "type: blank\nA [[while]] loop keeps going as long as its condition is [[True|true]].\n"
     "~~~python\nfor i in [[range]](3):\n    print(i)\n~~~\npoints: 3"),
    ("match", "Matching",
     "type: match, then one - left -> right line for each pair. Students pick "
     "each right from a list of all of them, sorted, plus any option: lines, "
     "which are wrong answers to choose from. Each pair is worth its share of "
     "the points.",
     "type: match\nMatch each keyword to what it does.\n- for -> repeats once for each item\n"
     "- while -> repeats while a condition holds\n- if -> runs once, or not at all\n"
     "option: stops the program\npoints: 3"),
    ("order", "Put in order",
     "type: order, then the lines of code in the RIGHT order, each after - and a "
     "space (indentation after that is kept). Students get them shuffled and put "
     "them back in order. A line in the wrong place costs that line, not every "
     "line after it.",
     'type: order\nPut the lines in order so it counts to 3.\n- for i in range(1, 4):\n'
     '-     print(i)\n- print("Done")\npoints: 3'),
    ("bug", "Find the bug",
     "type: bug, the code in a ~~~ fence, and bug: with the number of the line "
     "that's wrong, counting from 1 (bug: 2, 3 accepts either). Students click "
     "the line.",
     "type: bug\nWhich line stops this program from running?\n~~~python\n"
     "for n in range(3)\n    print(n)\n~~~\nbug: 1"),
    ("predict", "Predict the output",
     "type: predict, the code in a ~~~ fence, and answer: with what it prints. Students "
     "type their prediction and get one try, marked like a short answer: capitals, "
     "spaces and line breaks don't count, so 0 2 4 matches three lines of 0, 2 and 4. "
     "Once they've answered, Run it shows what it really prints. In your preview, Run it "
     "and Copy as the answer: line save you working the output out.",
     "type: predict\nWhat will this print?\n~~~python\nfor i in range(3):\n    print(i * 2)\n~~~\n"
     "answer: 0 2 4\npoints: 2"),
    ("sort", "Sort into groups",
     "type: sort, then a group: line for each group with its items under it, "
     "each after - . Students get every item in a tray, shuffled, and put each "
     "in a group by clicking it then the group, or dragging. Each item is worth "
     "its share of the points.",
     'type: sort\nSort each value into its type.\ngroup: Number\n- 5\n- 3.14\n'
     'group: Text\n- "hello"\n- "5"\npoints: 4'),
    ("choice", "Code in a question",
     "Put code inside a ~~~ fence. Nothing in it is read as a choice or an answer.",
     "What does this print?\n~~~python\nfor i in range(3):\n    print(i)\n~~~\n"
     "- [ ] 1 2 3\n- [x] 0 1 2\n- [ ] 0 1 2 3"),
]


@app.get("/notes/present")
def notes_present():
    """The editor's notes, popped out into a tab of their own (static/
    present.js). Holds nothing: everything it shows comes from the editor
    tab that opened it, over a BroadcastChannel in the browser, so nothing
    here could leak an answer key. Teachers only all the same, because the
    button is theirs and a student has no editor tab to drive it."""
    db = SessionLocal()
    try:
        _, bounce = _require_teacher(db)
        if bounce:
            return bounce
        # Which checker draws a tests block as a card, as the editor's page
        # chooses it: the class's step counts are matched by the card's
        # lines (live_class.js), which only a card has.
        ide = request.args.get("ide") if request.args.get("ide") in IDES else "pyide"
        return render_template("notes_present.html", web=ide == "webide", flask=ide == "flaskide",
                               **user_context(db))
    finally:
        db.close()


# Things in notes that aren't questions — nothing is marked, nothing is
# sent. Shown on the help page under the questions, each as written and as
# it looks; test_quiz.py checks each one draws into what it should.
NOTES_EXTRAS = [
    ("run", "Code that runs",
     "Write python run after the three backticks, and students get the code in a box "
     "they can change, with Run under it; what it prints shows under that. python "
     "predict makes them type what they think it will print before Run works. It runs "
     "in the notes on its own, never touching their program, and stops after 10 seconds.",
     '```python predict\nfor i in range(3):\n    print(i * 2)\n```'),
    ("tasks", "Checklists",
     "- [ ] at the start of a list item makes a box students can tick. What's ticked is "
     "kept in their browser, for them — nothing is sent or marked. - [x] starts ticked.",
     "- [ ] Make the player move\n- [ ] Add a coin\n- [ ] Keep score"),
    ("guess", "A guess before a Try It step",
     "A guess block goes in the step's :::pop, after the code and before \"It should print\". "
     "Students pick what the code will do; a wrong pick is crossed out and the next hint: comes out, "
     "and nothing is graded. What it should print, and the box to type in, show once they're right.",
     ":::pop\n✏ **Type this:**\n\n`print(3 == 3)`\n\n```guess\nWhat will it print?\n- [ ] `False`\n"
     "- [x] `True`\nhint: Are the two numbers the same?\n```\n\nIt should print `True`.\n:::\n\n"
     "```tests try\nprints True\n```"),
    ("cards", "Flip cards",
     "A cards block, one card per line: front -> back. A click turns a card over. "
     "Good for words to learn.",
     "```cards\nvariable -> a name for a value\nloop -> code that repeats\n"
     "`len` -> how many things are in it\n```"),
    # puzzle.js; test_puzzle.py reads each of these as the page would.
    ("puzzle", "Robot puzzles",
     "A puzzle block is a board: R the robot, G a gem, # a wall, . floor. Students write a "
     "program that drives the robot — robot.right(), robot.left(3), robot.move(\"up\") — and "
     "press Run to watch it; solved when every gem is collected. max lines: makes a loop the "
     "only way through a long corridor. The robot can also be asked robot.is_wall(\"right\"), "
     "robot.sees_gem(\"down\") and robot.gems_left(). Practice only, never marked; with "
     "locked: yes the slide waits until it's solved.",
     "```puzzle\nmax lines: 2\nR . . . . G\n```"),
    ("puzzle-boards", "A puzzle with more than one board",
     "Boards separated by a blank line must all be solved by the SAME program, so a path "
     "learned by heart fails on one of them and the program needs an if.",
     "```puzzle\nR G\n\nR\nG\n```"),
    ("puzzle-ask", "A puzzle answered with input()",
     "With an ask: line the robot is steered by the answers: every time the program reaches "
     "input() with that question, the student types right, left, up or down. One board, one "
     "gem, solved when the program ends on it — so the number of input() lines is the puzzle.",
     "```puzzle\nask: Which way?\nR . . G\n```"),
    ("puzzle-js", "A puzzle in JavaScript",
     "With lang: js the box is a web page, and only the JavaScript inside its <script> tags runs: "
     "robot.right(3); and the rest, with robot.isWall(\"right\"), robot.seesGem(\"up\") and "
     "robot.gemsLeft(). console.log shows under the box.",
     "```puzzle\nlang: js\ncode: <h1>Robot Run</h1>\nR . . G\n```"),
    ("puzzle-chart", "A chart to match",
     "chart: bar (or line) and a target: line draw a chart on the slide with its numbers on it. "
     "Students write pandas and matplotlib until their chart matches, bar for bar. code: lines "
     "give them a start, blanks and all.",
     "```puzzle\nchart: bar\ntarget: Mon 3, Tue 5, Wed 2\ncode: import pandas as pd\ncode: import matplotlib.pyplot as plt\n"
     "code: df = pd.DataFrame({\"day\": [\"Mon\", \"Tue\", \"Wed\"], \"shows\": [_____, _____, _____]})\n"
     "code: plt.bar(df[\"day\"], df[\"shows\"])\ncode: plt.show()\n```"),
    ("puzzle-page", "A page to match",
     "match: page, then target: alone on a line and the target page's HTML under it. Students write "
     "HTML and CSS until their page shows the same elements, words and styles, however it's written. "
     "match: php is the same, with their PHP's page matched (in a PHP lesson's editor). Put any "
     "code: lines before target:.",
     "```puzzle\nmatch: page\ncode: <h1>Menu</h1>\ntarget:\n<h1 style=\"color: firebrick\">Menu</h1>\n<ul><li>Tea</li><li>Cake</li></ul>\n```"),
    ("puzzle-objects", "Objects to match",
     "match: objects, then target: and the objects the program must leave, written as Python writes "
     "them: rex = Pet(name=\"Rex\", energy=6). Each is drawn as a card; students write the class and "
     "make the objects (code: lines can give them the class) until their cards match.",
     "```puzzle\nmatch: objects\ncode: class Pet:\ncode:     def __init__(self, name):\ncode:         self.name = name\n"
     "code:         self.energy = 10\ncode:\ntarget:\nrex = Pet(name=\"Rex\", energy=6)\n```"),
    ("puzzle-data", "Data to match",
     "match: data, then target: and the variables the program must leave, written as Python writes "
     "them — a list, a dictionary, a number — or, for a pandas table, name = with a table under it. "
     "Each is drawn as it is; students write code until theirs match. code: lines can give a start, blanks and all.",
     "```puzzle\nmatch: data\ncode: import pandas as pd\ntarget:\nsnacks =\n| snack | sold |\n| Popcorn | 12 |\n| Nachos | 7 |\n\n"
     "scores = [3, 5, 2]\n```"),
    ("puzzle-output", "Output to match",
     "match: output, then target: and the printout the program must make, exactly as the console shows "
     "it: every space counts. input: gives what input() is answered. Run says the first line and "
     "character that differ.",
     "```puzzle\nmatch: output\ninput: Ava\ncode: name = input(\"Name? \")\ntarget:\nName? Ava\nHello, Ava!\n```"),
    ("puzzle-cases", "A table of cases",
     "match: cases, then target: and a case a line: grade(95) -> \"A\" (a function returns that), "
     "greet(\"Ava\") -> prints Hello, Ava! (a function prints that), or input 95 -> prints You passed! "
     "(the whole program, input() answered). Each row turns green as the code gets it right.",
     "```puzzle\nmatch: cases\ntarget:\ngrade(95) -> \"A\"\ngrade(72) -> \"C\"\ninput 40 -> prints Try again\n```"),
    ("puzzle-order", "Put the lines in order",
     "match: order, then target: and a working program, and extra: with lines that don't belong. "
     "Students get the lines shuffled and click them into order: no typing. indent: yes makes them "
     "set the indents too.",
     "```puzzle\nmatch: order\ninput: Ava\ntarget:\nname = input(\"Name? \")\nif name == \"Ava\":\n    print(\"Hi, Ava!\")\n"
     "else:\n    print(\"Who are you?\")\nextra:\nif name = \"Ava\":\n```"),
    ("puzzle-grid", "Paint the grid",
     "match: grid, then target: and a picture in colour letters (R O Y G B P K W N I, . for empty). "
     "The program paints with paint(row, col, \"red\"), counting from 0, or builds a 2D list called grid.",
     "```puzzle\nmatch: grid\ntarget:\nR R R R\n. B . B\n```"),
    ("puzzle-trace", "Trace it",
     "match: trace, watch: the variables, after: a line number, then target: and the program. "
     "Students fill in what the variables hold each time that line has run; Check marks wrong boxes "
     "without saying what goes in them.",
     "```puzzle\nmatch: trace\nwatch: n, total\nafter: 3\ntarget:\ntotal = 0\nfor n in [2, 5, 3]:\n    total = total + n\nprint(total)\n```"),
    ("puzzle-moves", "Lamps, doors, the flag — and new moves",
     "A board can have L lamps (robot.light_on() standing on one; robot.on_lamp() asks), D doors "
     "(robot.open(\"right\") from beside it; robot.is_door(\"right\") asks) and F a flag to finish on. "
     "robot.say(\"Hi!\") shows a speech bubble. define: stair asks for a function: it's solved only when "
     "the program makes def stair(): and uses it — with max lines: and a path that repeats, that's the way through.",
     "```puzzle\ndefine: stair\nmax lines: 6\nR . # # #\n# . . # #\n# # . . #\n# # # . G\n```"),
    ("puzzle-items", "Keys, locked doors, switches, gates and coins",
     "On any robot board: K a key (robot.pick_up() standing on it; robot.has_key() asks), X a locked door "
     "(robot.open(\"down\") from beside it, with a key, which it uses up), S a switch that opens every gate "
     "= when the robot steps on it, C a coin, collected by stepping on it (robot.coins() counts them). "
     "Every coin is needed, or with coins: 3 at least that many. A run that walks into a lock or a shut "
     "gate is told why.",
     "```puzzle\nR . K\n# # X\nG . .\n```"),
    ("puzzle-train", "Train cars (lists)",
     "match: train, start: the cars, target: the train to end with. The program changes train with list "
     "methods — append, insert, pop, remove, sort — and every change is played back car by car, each car's "
     "index under it. Making a new list (train = [...]) isn't the exercise, and it says so.",
     "```puzzle\nmatch: train\nstart: red, blue\ntarget: red, green, blue, yellow\n```"),
    ("puzzle-lights", "A light show",
     "match: lights, then target: and frames, a blank line between them, each a grid in color letters. "
     "light(row, col, \"yellow\"), off(row, col) and clear() change the lights; show() is one frame. "
     "The target plays on a loop; theirs plays once, stopping on the first wrong frame.",
     "```puzzle\nmatch: lights\ntarget:\nY . .\n\n. Y .\n\n. . Y\n```"),
    ("puzzle-conveyor", "A sorting line",
     "match: conveyor, fields: the variables a crate's values go into, then target: a crate a line — its "
     "values, -> and its bin. The program runs once per crate and calls send(\"left\"); the crates are "
     "played down the belt into the bins they were sent to.",
     "```puzzle\nmatch: conveyor\nfields: color, weight\ntarget:\nred, 3 -> left\nblue, 7 -> right\nred, 12 -> trash\n```"),
    ("puzzle-launch", "Hit the target",
     "match: launch, target: how far away (several: target: 8, 14), optional wall: how far and how high. "
     "The program sets an angle and a power and calls launch(angle, power); no formulas — each shot "
     "says how far short or long it landed, and the numbers change until it hits.",
     "```puzzle\nmatch: launch\nwall: 5, 4\ntarget: 12\ncode: angle = 45\ncode: power = 10\ncode: launch(angle, power)\n```"),
    ("puzzle-scale", "Balance scales (comparisons)",
     "match: scale. weigh(a < b) puts a comparison on a scale: the two sides on its pans, True or False "
     "over it. With fields: the program runs once a row, the field set (15 -> True); without, target: "
     "is what each weigh( ) in turn should say: target: True, False.",
     "```puzzle\nmatch: scale\nfields: age\ncode: weigh(age _____ 13)\ntarget:\n15 -> True\n13 -> True\n12 -> False\n```"),
    ("puzzle-letters", "Letter tiles (strings)",
     "match: letters, word: the word on the tiles (word: secret = OCEAN for another name), target: what "
     "the screen should say. Each tile shows its index and its negative index; the letters the code reads "
     "light up, and what it prints last is the screen.",
     "```puzzle\nmatch: letters\nword: OCEAN\ncode: print(word[_____])\ntarget: CEA\n```"),
    ("puzzle-street", "A street of houses (looping over a list)",
     "match: street, given: the list of houses, target: the houses that get a package, in order. A cart "
     "rides along as the loop does, and deliver(house) leaves a package.",
     "```puzzle\nmatch: street\ngiven: houses = 8, 55, 27, 14, 86, 25\ncode: for house in houses:\ntarget: 8, 14, 86\n```"),
    ("puzzle-stream", "One at a time (the biggest so far)",
     "match: stream, given: the list, watch: the variables shown as signs, target: what they hold at the "
     "end. The items go by one at a time and the signs change as they do.",
     "```puzzle\nmatch: stream\ngiven: fish = 12, 48, 41, 7, 30\nwatch: biggest\ncode: biggest = fish[0]\ntarget: biggest = 48\n```"),
    ("puzzle-tank", "Fill the tank (while loops)",
     "match: tank, size: how much it holds (size: 20-50 for a new size every Run), bucket: how much a "
     "carry() brings. is_full() and level() ask about it. Solved when it's full and nothing spilled; "
     "count: yes also wants how many buckets it took, printed.",
     "```puzzle\nmatch: tank\nsize: 20-50\nbucket: 3\nrandom: 3\n```"),
    ("puzzle-kitchen", "A kitchen of orders (steps, then functions)",
     "match: kitchen, then target: an order a line, its layers from the bottom up. add(\"bread\") puts "
     "a layer on the plate, serve() sends it out; orders is the list of orders. With define: and max "
     "lines: a function with a parameter is the way through.",
     "```puzzle\nmatch: kitchen\ndefine: make_sandwich\nmax lines: 7\ntarget:\nbread, ham, bread\nbread, cheese, bread\n```"),
    ("puzzle-turtle", "Match the drawing (turtle)",
     "match: turtle, then target: alone on a line with the program that draws the picture under it. Students "
     "see the picture on a grid, and their own drawing is played over a faint copy of it. The picture is what "
     "counts, not how it was drawn: colors, fills, dots and words count when the target has them. max lines: "
     "makes a loop the way through, define: a function.",
     "```puzzle\nmatch: turtle\nmax lines: 5\ncode: import turtle\ncode: t = turtle.Turtle()\ntarget:\nimport turtle\n"
     "t = turtle.Turtle()\nfor i in range(4):\n    t.forward(100)\n    t.left(90)\n```"),
    ("puzzle-file", "The notepad (files)",
     "match: file, file: the file's name, then sections, each alone on a line with the file's lines under it: "
     "start: (what the file holds before the run; leave it out for no file yet), target: (what it must hold "
     "after) and/or prints: (what the program must print, for reading), and input: answers. The file is drawn "
     "as a notepad page and the run is played onto it: \"w\" wipes it, \"a\" adds under it, each fo.write() "
     "types with \\n shown as ↵, and reads light up the lines they take. Each run starts from start:, so "
     "nothing is left from an earlier Run.",
     "```puzzle\nmatch: file\nfile: team.txt\ncode: with open(\"team.txt\", \"_____\") as fo:\ncode:     fo.write(\"Sam\\n\")\nstart:\nAva\nBen\ntarget:\nAva\nBen\nSam\n```"),
    ("puzzle-random", "Boss levels: a new case every Run",
     "random: N tries N different cases every Run, all of which must come out right. {1-99} is a whole "
     "number, {red|blue} one of those, {1-99}*6 six of them; a robot board's ? is a gem or nothing. Where "
     "the answer depends on what was drawn, solution: (alone on a line, last) is your program that gets it "
     "right; it is never drawn on the slide. For a robot, a conveyor, a scale, letters, a street, a "
     "stream, a tank or a kitchen.",
     "```puzzle\nmatch: street\ngiven: houses = {1-99}*6\nrandom: 3\ncode: for house in houses:\nsolution:\nfor house in houses:\n    if house % 2 == 0:\n        deliver(house)\n```"),
    ("puzzle-steps", "Steps in order (no code)",
     "match: steps, then target: the steps in order, a line each, and extra: steps that don't belong. "
     "Students click them into order; nothing runs. For any process: installing RAM, the boot process, "
     "the design cycle, how a web page loads.",
     "```puzzle\nmatch: steps\ntarget:\nShut down the computer\nUnplug the power cord\nPut on an anti-static wrist strap\n"
     "Open the case\nextra:\nTouch the gold pins to check them\n```"),
    ("puzzle-label", "Label the picture",
     "match: label, image: a picture's address (Add picture gives one), then target: a spot a line, "
     "x, y -> label in percent across and down; extra: labels that belong nowhere. Or text: pieces | split "
     "| by bars, and target: piece -> label (the parts of a URL). Click a label, then its spot.",
     "```puzzle\nmatch: label\ntext: https:// | www.example.com | /shop/cart\ntarget:\nhttps:// -> protocol\n"
     "www.example.com -> domain name\n/shop/cart -> path\nextra:\nIP address\n```"),
    ("puzzle-sort", "Sort into bins",
     "match: sort, bins: the bins' names, then target: a card a line, card -> bin. Click a card, then a "
     "bin; Check marks the wrong ones and says how many, never where they go. Any class.",
     "```puzzle\nmatch: sort\nbins: Input, Output, Storage\ntarget:\nkeyboard -> Input\nmonitor -> Output\nSSD -> Storage\n```"),
    ("puzzle-spot", "Spot the problems",
     "match: spot, then target: a small page whose problems carry data-flaw=\"why it's a problem\"; or "
     "image: and target: x, y -> why (x, y, r for a bigger circle), in percent. Every click is answered: "
     "a problem found is listed with its reason, a miss shows ✗. Solved when every one is found.",
     "```puzzle\nmatch: spot\ntarget:\n<h2 style=\"color:#c8c8c8\" data-flaw=\"Light gray on white is too hard to read.\">Sign up</h2>\n"
     "<button style=\"font-size:9px\" data-flaw=\"Far too small to tap.\">OK</button>\n```"),
    ("puzzle-bits", "Bit switches",
     "match: bits, target: the numbers to make, a round each (13, 200, \"A\" — a letter in quotes is its "
     "code); bits: 4 for fewer switches; {1-255} with random: 3 for numbers drawn every time. The "
     "switches add up live, and a round made moves on.",
     "```puzzle\nmatch: bits\ntarget: 13, \"A\"\n```"),
    ("puzzle-cards", "The robot with arrow cards (no typing)",
     "cards: yes on any robot board: the program is a row of cards, ⬆ ⬇ ⬅ ➡, and 🔑 💡 🚪 when the board "
     "has keys, lamps or doors. max lines: caps the cards. It runs on the JavaScript robot, so nothing "
     "has to load.",
     "```puzzle\ncards: yes\nR . K\n# # X\nG . .\n```"),
    ("puzzle-home", "Smart-home rules",
     "match: home, then target: an event a line, time sensor = reading -> what should happen (-> nothing "
     "when nothing should). actions: adds wrong choices, rules: caps how many. Students make WHEN … THEN … "
     "rules (is, is above, is below); Check plays the day.",
     "```puzzle\nmatch: home\nactions: alarm on\ntarget:\n7:00 motion = yes -> lights on\n14:00 temperature = 88 -> fan on\n"
     "18:00 temperature = 72 -> nothing\n```"),
    ("puzzle-sql", "A query result to match",
     "match: sql, then setup: with the tables, then target: with the result, a row a line. Students "
     "see the tables and write the query whose result matches; order: any if the order doesn't matter.",
     "```puzzle\nmatch: sql\nsetup:\nCREATE TABLE snacks (name TEXT, price INTEGER);\n"
     "INSERT INTO snacks VALUES ('Popcorn', 3), ('Nachos', 5);\ntarget:\nname | price\nNachos | 5\n```"),
]


@app.get("/help/questions")
def help_questions():
    """How to write questions in notes. Open to anyone: it is the format,
    nothing more, and a teacher may want it before they have signed in."""
    return render_template("help_questions.html", examples=[
        {"kind": k, "title": t, "about": a, "block": "```quiz\n%s\n```" % b}
        for k, t, a, b in QUESTION_EXAMPLES], extras=[
        {"kind": k, "title": t, "about": a, "block": b} for k, t, a, b in NOTES_EXTRAS])


# The block world's help: every block by its name in mcpi.block, read from
# the package itself so the page can't list a block the package hasn't got.
_MCPI_BLOCK_PY = os.path.join(os.path.dirname(os.path.abspath(__file__)), "static", "py", "mcpi", "block.py")
WOOL_COLOURS = ["white", "orange", "magenta", "light blue", "yellow", "lime", "pink", "gray",
                "light gray", "cyan", "purple", "blue", "brown", "green", "red", "black"]


@app.get("/help/php")
def help_php():
    """What a PHP site can do here (FlaskIDE's, moved in). Open to anyone,
    like /help/questions."""
    return render_template("help_php.html")


@app.get("/help/world")
def help_world():
    """Programs that build in the block world (they import mcpi): the
    commands, the controls, the blocks. Open to anyone, like the formats page."""
    with open(_MCPI_BLOCK_PY, encoding="utf-8") as f:
        blocks = [{"name": n, "id": int(i)} for n, i in re.findall(r"^(\w+) = Block\((\d+)\)", f.read(), re.M)]
    return render_template("help_world.html", blocks=blocks, wool=WOOL_COLOURS)


@app.get("/lab/sandbox")
def lab_sandbox():
    """The A+ lab's sandbox: every part on the shelf, nothing checked, open to
    anyone — to try the bench and the computer before a lab is set. What's
    built here stays in this browser (localStorage) and nowhere else."""
    return render_template("lab_sandbox.html")


@app.get("/lab/scenarios")
def lab_scenarios():
    """The A+ lab's built-in tickets (static/lab/scenarios/): teachers only,
    to try each and assign it to a class (class_new_assignment, kind "lab").
    The tickets' tasks and hints are the answers, so students get a ticket
    only as an assignment. ?class=<id> starts the class choice on that one
    (the class page's Add to class → Lab (A+) comes here)."""
    db = SessionLocal()
    try:
        user, bounce = _require_teacher(db)
        if bounce:
            return bounce
        rows = [lab_checks.scenario(sid) for sid in lab_checks.scenario_ids()]
        rows.sort(key=lambda s: s.get("order", 99))
        for s in rows:
            s["points"] = sum(t["points"] for t in s["tasks"])
        ctx = user_context(db)
        ctx.update(rows=rows, classes=_my_classes(db, user),
                   chosen=request.args.get("class", type=int))
        return render_template("lab_scenarios.html", **ctx)
    finally:
        db.close()


@app.get("/lab/try/<sid>")
def lab_try(sid):
    """One ticket, for a teacher to try: the bench and the computer, with
    its tasks marked as they're done (lab_checks.js). Kept in this browser."""
    db = SessionLocal()
    try:
        user, bounce = _require_teacher(db)
        if bounce:
            return bounce
        sc = lab_checks.scenario(sid)
        if sc is None:
            abort(404)
        ctx = user_context(db)
        ctx.update(scenario=sc)
        return render_template("lab_sandbox.html", **ctx)
    finally:
        db.close()


# ------------------------------------------------------------ A+ labs in a class

#: A saved machine is a few KB; anything near this is not one.
MAX_LAB_STATE = 200_000


def _lab_page(db, item, user):
    """A student's lab: the ticket, the bench and the computer (page.js),
    saving to the server as they work. Signed out, or the teacher trying
    their own with ?preview=1, it is kept in the browser and turned in
    nowhere."""
    sc = _lab_of(item)
    if sc is None:
        abort(404)
    saves = (user is not None and user.id != item.teacher_id)
    ctx = user_context(db)
    ctx.update(scenario=sc, lab_item=item, lab_saves=saves, lab_notes=_lab_notes(item),
               attend_class=_attend_item(db, user, item))
    return render_template("lab_sandbox.html", **ctx)


def _lab_notes(item):
    """A lab's notes as a student is given them: the answer keys out, as
    every copy that leaves for a student has them (test_quiz.py's leak
    checks hold this one too)."""
    return quiz.redact(item.file_map().get(_notes_name(item), ""))


def _lab_for_student(db, slug):
    """(user, item, error response) for a student's own lab."""
    user = current_user(db)
    item = db.query(accounts.Assignment).filter(accounts.Assignment.slug == slug, accounts.Assignment.app.in_(EDITOR_IDES)).first()
    if item is None or not _is_lab(item) or _lab_of(item) is None:
        return None, None, (jsonify(error="No such lab."), 404)
    if user is None:
        return None, None, (jsonify(error="Sign in to save your work."), 401)
    return user, item, None


@app.get("/api/lab/<slug>/state")
def lab_state_load(slug):
    """The student's own saved machine for this lab, or null. Only their
    own: there is no way to ask for anyone else's."""
    db = SessionLocal()
    try:
        user, item, bad = _lab_for_student(db, slug)
        if bad:
            return bad
        row = db.query(LabState).filter_by(assignment_id=item.id, student_id=user.id).first()
        return jsonify(state=json.loads(row.state) if row is not None else None)
    finally:
        db.close()


def _lab_unchanged(old, new):
    """The same machine, apart from whether it's on and for how long: what
    changes by itself (the bench's clock) is not work, and must not turn
    anything in again."""
    def strip(s):
        s = dict(s or {})
        s.pop("power", None)
        s.pop("post", None)
        return json.dumps(s, sort_keys=True)
    return old is not None and strip(old) == strip(new)


@app.post("/api/lab/<slug>/state")
def lab_state_save(slug):
    """Save the student's machine, mark it here (lab_checks.py — the page's
    own marking is only the instant ✓), and turn it in for them.

    What's kept is the machine as lab_checks.sanitize makes it: the
    scenario's own parts, whatever the page said they were. The marks are a
    TestResult of kind "verified", which every total already adds
    (_earned), so the assignment page, My work, Classroom and Skyward count
    it with nothing new. Each task pays XP once, the first time it passes
    (_tests_xp). Nothing changed — the same machine saved again — does
    nothing at all, so a turn-in time never moves on its own."""
    db = SessionLocal()
    try:
        user, item, bad = _lab_for_student(db, slug)
        if bad:
            return bad
        if user.id == item.teacher_id:
            return jsonify(ok=True, saved=False)          # trying their own
        if item.closed:
            return jsonify(error="This lab is closed."), 403
        data = request.get_json(silent=True) or {}
        posted = data.get("state")
        if not isinstance(posted, dict):
            return jsonify(error="Nothing to save."), 400
        if len(json.dumps(posted)) > MAX_LAB_STATE:
            return jsonify(error="That's too big to be a lab's machine."), 413
        sc = _lab_of(item)
        state = lab_checks.sanitize(sc, posted)
        state["scenario"] = sc["id"]
        row = db.query(LabState).filter_by(assignment_id=item.id, student_id=user.id).first()
        if row is not None and _lab_unchanged(json.loads(row.state or "{}"), state):
            return jsonify(ok=True, saved=False)
        if row is None:
            row = LabState(assignment_id=item.id, student_id=user.id)
            db.add(row)
        row.state = json.dumps(state)
        row.updated_at = datetime.now(timezone.utc)
        try:
            db.commit()
        except Exception:
            db.rollback()                               # the other tab's save stands
            return jsonify(ok=True, saved=False)
        marks = lab_checks.grade(sc, state)
        text = {t["id"]: t["text"] for t in sc["tasks"]}
        _auto_turn_in(db, item, user)
        result = _keep_result(db, item, user.id, "verified", {"results": [
            {"label": text[m["id"]], "ok": m["ok"], "points": m["points"], "detail": ""} for m in marks]})
        _tests_xp(db, item, user.id, result)
        _full_marks_xp(db, item, user.id)
        return jsonify(ok=True, saved=True, marks=marks,
                       earned=result.earned, possible=result.possible)
    finally:
        db.close()


# --------------------------------------------------------------------------
# Discussions
#
# An assignment (kind "discussion") that is a teacher's post and the class's
# replies, threaded, the way Blackboard's discussion boards work (the
# teacher's request, Nov 2026). The post is the assignment's notes
# (discussion.md, a library tutorial like any notes, so it is edited in the
# library and only there); what is required is discussion.json — posts to
# the prompt, replies to classmates, the minimum length — and Out of is the
# assignment's own out_of.
#
# The teacher's choices: a student sees nobody's posts until they have posted
# their own (or the later ones paraphrase the earlier); names are first name
# and last initial (xp.board_name), as on the leaderboard; posts are never
# edited or deleted, only added to; a post shorter than the minimum is
# refused; and each post is marked green (substantial) or yellow (it meets
# the minimum, and no more), for its author and the teacher, as Blackboard
# does. Ours is a plain rule (_post_measure: length, word variety, a reason
# or a question, sentences — the measures Blackboard's analytics names), not a
# model: the server calls no service, and the same rule runs in the page
# (discussion.js) so the mark shows while the student types.
#
# The grade is a TestResult of kind "verified", one line per required post
# ("Post 1", "Reply to a classmate 2", …), each its share of Out of — the way
# a lab's marks are — so the gradebook, Classroom, Skyward, My work and the
# class page add it with nothing new, and the teacher can still type over a
# cell. It is worked out again from the posts on every new post and whenever
# the requirements change, never claimed by a page.
#
# Never live: no live link is made (_own_page), as for a lab. The class
# reads by polling, every few seconds while the page is open, for the
# reason live lessons do (two workers, no sockets).
# --------------------------------------------------------------------------

DISCUSSION_FILE = "discussion.md"
DISCUSSION_SETTINGS = "discussion.json"
DISCUSSION_DEFAULTS = {"posts": 1, "replies": 2, "min_words": 25}
DISCUSSION_POINTS = 10
#: A post's longest, as HTML. A long essay is still well under it.
MAX_DISCUSSION_POST = 20000
#: How many posts one student may add to one discussion: far beyond any
#: requirement, low enough that a stuck key can't fill the board.
MAX_DISCUSSION_POSTS = 60
DISCUSSION_STARTER = """# {title}

Write the question you want the class to discuss here. Students reply to
it, then reply to each other.

They see nobody's replies until they have posted their own.
"""


def _is_discussion(item):
    return item is not None and (item.kind or "code") == "discussion"


def _own_page(item):
    """A lab or a discussion: its page is the work itself — no draft, no
    editor, nothing to edit but its notes, and never live (no live link
    made, not in the Go-live chooser, Go live goes to its page)."""
    return _is_lab(item) or _is_discussion(item)


def _discussion_rules(item):
    """The requirements: {posts, replies, min_words}, each a small whole
    number, the defaults for anything missing or wrong."""
    try:
        got = json.loads(item.file_map().get(DISCUSSION_SETTINGS) or "{}")
    except ValueError:
        got = {}
    out = dict(DISCUSSION_DEFAULTS)
    for k, top in (("posts", 20), ("replies", 20), ("min_words", 500)):
        try:
            out[k] = max(0, min(int(got.get(k, out[k])), top))
        except (TypeError, ValueError):
            pass
    return out


_SENTENCE_END = re.compile(r"[.!?]+(?=\s|$)")
_POST_TOKEN = re.compile(r"[a-z0-9']+")
#: A stance or a reason: what Blackboard's analytics calls a post that
#: "establishes or supports a position". A question counts too (inquiry).
_POST_REASON = re.compile(r"\b(because|since|so that|therefore|however|although|for example|"
                          r"for instance|such as|i think|i believe|i agree|i disagree|in my opinion|"
                          r"this means|which means|that means|the reason|but|if|should|would|could)\b"
                          r"|, so\b")      # "…, so people lose them": a reason; a bare "so bad" isn't
#: Words that say little alone, left out of "how many different words".
#: Handed to the page (discussion.html) so the two lists can't differ.
DISCUSSION_STOPWORDS = sorted(set("""a about above after again against all am an and any are as at
be been before being below between both but by can could did do does doing down during each few for
from further had has have having he her here hers herself him himself his how i if in into is it its
itself just me more most my myself no nor not now of off on once only or other our ours ourselves out
over own same she should so some such than that the their theirs them themselves then there these
they this those through to too under until up very was we were what when where which while who whom
why will with would you your yours yourself yourselves also really thing things like get got lot lots
yes ok okay""".split()))
_STOP = frozenset(DISCUSSION_STOPWORDS)


def _post_words(text):
    return len(text.split())


def _mtld_pass(tokens, threshold=0.72):
    """One direction of MTLD (McCarthy & Jarvis): how many words, on
    average, before the run's type-token ratio falls to the threshold. Less
    tied to a post's length than a plain type-token ratio."""
    factors, types, count, ttr = 0.0, set(), 0, 1.0
    for t in tokens:
        count += 1
        types.add(t)
        ttr = len(types) / count
        if ttr <= threshold:
            factors += 1
            types, count = set(), 0
    if count > 0:
        factors += (1 - ttr) / (1 - threshold)
    return len(tokens) / factors if factors > 0 else float(len(tokens))


def _mtld(tokens):
    return (_mtld_pass(tokens) + _mtld_pass(tokens[::-1])) / 2 if tokens else 0.0


def _post_measure(text, min_words):
    """What makes a post substantial, the measures Blackboard's discussion
    analytics names — length, word variety, a position or a question, more
    than one sentence — and which are missing: [] is green. A plain rule,
    not a model (the server calls no service), and discussion.js's
    measure() is the same one, so the meter a student watches while typing
    is the mark they get; test_discussion.py runs both on the same posts.

      longer     40 words, and half again the minimum
      variety    15 different words that aren't stopwords, and MTLD 30+
                 ("Bad bad bad…" or "I agree" over and over isn't)
      reason     a reason or a stance (because, I think, for example, but,
                 should…) or a question
      sentences  two or more"""
    low = text.lower()
    tokens = _POST_TOKEN.findall(low)
    words = _post_words(text)
    missing = []
    if words < 40 or 2 * words < 3 * min_words:
        missing.append("longer")
    if len({t for t in tokens if t not in _STOP}) < 15 or _mtld(tokens) < 30:
        missing.append("variety")
    if not (_POST_REASON.search(low) or "?" in text):
        missing.append("reason")
    if len(_SENTENCE_END.findall(text.strip())) < 2:
        missing.append("sentences")
    return missing


def _substantial(text, min_words):
    """Green (True) or yellow: nothing missing (_post_measure)."""
    return not _post_measure(text, min_words)


def _discussion_lines(item, posts_by, replies_by):
    """The grade's lines for one student, from their counts."""
    rules = _discussion_rules(item)
    slots = [("Post %d" % (i + 1), posts_by > i) for i in range(rules["posts"])]
    slots += [("Reply to a classmate %d" % (i + 1), replies_by > i) for i in range(rules["replies"])]
    each = round((item.out_of or 0) / len(slots), 4) if slots else 0
    return [{"label": label, "ok": ok, "points": each, "detail": ""} for label, ok in slots]


def _discussion_counts(db, item):
    """{student id: (posts to the prompt, replies to a classmate)} counting
    only posts as long as the minimum is NOW (a raised minimum counts old
    short posts out). A reply counts when the post it answers is another
    student's — not their own, and not the teacher's."""
    rules = _discussion_rules(item)
    rows = db.query(DiscussionPost).filter_by(assignment_id=item.id).all()
    author = {p.id: p.author_id for p in rows}
    out = {}
    for p in rows:
        if p.author_id == item.teacher_id or p.words < rules["min_words"]:
            continue
        posts, replies = out.get(p.author_id, (0, 0))
        if p.parent_id is None:
            posts += 1
        elif author.get(p.parent_id) not in (None, p.author_id, item.teacher_id):
            replies += 1
        out[p.author_id] = (posts, replies)
    return out


def _grade_discussion(db, item, student_ids=None):
    """Write each student's grade (a verified TestResult) from their posts."""
    counts = _discussion_counts(db, item)
    for sid in (student_ids if student_ids is not None else counts):
        posts, replies = counts.get(sid, (0, 0))
        _keep_result(db, item, sid, "verified",
                     {"results": _discussion_lines(item, posts, replies)})
        _full_marks_xp(db, item, sid)


def _discussion_access(db, user, item):
    """May this person read and post? The teacher who set it; a student on
    the roster of the class it is in; anyone signed in, for one in no class
    (a link handed out by itself). Signed out, nobody: names are shown."""
    if user is None:
        return False
    if user.id == item.teacher_id:
        return True
    _, course = _class_of(db, item)
    if course is None:
        return True
    return db.query(accounts.Enrollment).filter(
        accounts.Enrollment.class_id == course.id,
        func.lower(accounts.Enrollment.email) == (user.email or "").lower()).first() is not None


def _discussion_page(db, item, user):
    """The discussion: the teacher's post, the box to reply, and the board.
    The teacher gets the same page with everything visible, the
    requirements to set, and each student's count."""
    ctx = user_context(db)
    teacher = user is not None and user.id == item.teacher_id
    ctx.update(item=item, prompt=quiz.redact(item.file_map().get(_notes_name(item), "")),
               rules=_discussion_rules(item), is_teacher=teacher,
               stopwords=DISCUSSION_STOPWORDS,
               can_post=_discussion_access(db, user, item) and not item.closed,
               signed_in=user is not None,
               attend_class=None if teacher else _attend_item(db, user, item),
               tutorial=None)
    if teacher:
        # Its post is a tutorial, written in the library (and only there).
        library.import_existing(db, user)
        db.refresh(item)
        ctx.update(library.tutorial_box(db, user, item))
    return render_template("discussion.html", **ctx)


def _discussion_for(db, slug):
    """(user, item, error response) for the discussion API."""
    user = current_user(db)
    item = db.query(accounts.Assignment).filter(
        accounts.Assignment.slug == slug, accounts.Assignment.app.in_(EDITOR_IDES)).first()
    if item is None or not _is_discussion(item):
        return None, None, (jsonify(error="No such discussion."), 404)
    if user is None:
        return None, None, (jsonify(error="Sign in to join the discussion."), 401)
    if not _discussion_access(db, user, item):
        return None, None, (jsonify(error="This discussion is for its class."), 403)
    return user, item, None


@app.get("/api/discussion/<slug>")
def discussion_posts(slug):
    """The board as this person may see it. A student who hasn't posted to
    the prompt yet gets no posts at all — not even their classmates' names —
    only that there are some. The green/yellow mark goes only to a post's
    author and the teacher."""
    db = SessionLocal()
    try:
        user, item, bad = _discussion_for(db, slug)
        if bad:
            return bad
        teacher = user.id == item.teacher_id
        rules = _discussion_rules(item)
        rows = (db.query(DiscussionPost).filter_by(assignment_id=item.id)
                  .order_by(DiscussionPost.id).all())
        posted = any(p.author_id == user.id and p.parent_id is None for p in rows)
        see_all = teacher or posted
        people = {u.id: u for u in db.query(accounts.User).filter(
            accounts.User.id.in_({p.author_id for p in rows} or {0}))}
        posts = []
        for p in rows if see_all else []:
            who = people.get(p.author_id)
            one = {"id": p.id, "parent": p.parent_id, "mine": p.author_id == user.id,
                   "teacher": p.author_id == item.teacher_id,
                   "name": xp.board_name(who) if who is not None else "Student",
                   "html": quiz.clean_html(p.body), "at": _utc_iso(p.created_at)}
            if teacher or p.author_id == user.id:
                one["mark"] = ("green" if _substantial(quiz.plain_text(p.body), rules["min_words"])
                               else "yellow")
            posts.append(one)
        out = {"posts": posts, "posted": posted, "see_all": see_all,
               "hidden": 0 if see_all else len(rows), "rules": rules,
               "out_of": item.out_of or 0, "closed": bool(item.closed)}
        if teacher:
            counts = _discussion_counts(db, item)
            names = {}
            _, course = _class_of(db, item)
            if course is not None:
                for e, u in _class_students(db, course):
                    if u is not None:
                        names[u.id] = xp.board_name(u)
            for sid in counts:
                if sid not in names and sid in people:
                    names[sid] = xp.board_name(people[sid])
            earned = _earned(db, item.id)
            out["students"] = sorted(
                [{"id": sid, "name": nm, "posts": counts.get(sid, (0, 0))[0],
                  "replies": counts.get(sid, (0, 0))[1],
                  "earned": _score_text(earned.get(sid)) if sid in earned else ""}
                 for sid, nm in names.items()], key=lambda s: s["name"].lower())
        else:
            mine = _discussion_counts(db, item).get(user.id, (0, 0))
            out["mine"] = {"posts": mine[0], "replies": mine[1]}
        return jsonify(out)
    finally:
        db.close()


@app.post("/api/discussion/<slug>")
def discussion_post(slug):
    """Add a post: {html, parent}. Refused under the minimum length, as a
    reply before the student's own post to the prompt (they can't see what
    they'd be replying to), on a closed discussion, and past
    MAX_DISCUSSION_POSTS. Then turned in for them, and graded."""
    db = SessionLocal()
    try:
        user, item, bad = _discussion_for(db, slug)
        if bad:
            return bad
        if item.closed:
            return jsonify(error="This discussion is closed."), 403
        data = request.get_json(silent=True) or {}
        raw = data.get("html")
        if not isinstance(raw, str) or len(raw) > MAX_DISCUSSION_POST:
            return jsonify(error="That's too long to post."), 400
        body = quiz.clean_html(raw)
        text = quiz.plain_text(body)
        words = _post_words(text)
        teacher = user.id == item.teacher_id
        rules = _discussion_rules(item)
        if not text:
            return jsonify(error="Write something first."), 400
        if not teacher and words < rules["min_words"]:
            return jsonify(error="A post needs at least %d words. This one has %d."
                                 % (rules["min_words"], words)), 400
        parent = data.get("parent")
        if parent is not None:
            try:
                parent = int(parent)
            except (TypeError, ValueError):
                return jsonify(error="No such post."), 400
            if db.query(DiscussionPost).filter_by(id=parent, assignment_id=item.id).first() is None:
                return jsonify(error="No such post."), 400
            if not teacher and db.query(DiscussionPost).filter_by(
                    assignment_id=item.id, author_id=user.id, parent_id=None).first() is None:
                return jsonify(error="Post your own reply to the question first."), 403
        mine = db.query(func.count(DiscussionPost.id)).filter_by(
            assignment_id=item.id, author_id=user.id).scalar() or 0
        if mine >= MAX_DISCUSSION_POSTS:
            return jsonify(error="That's as many posts as one discussion takes."), 429
        post = DiscussionPost(assignment_id=item.id, author_id=user.id,
                              parent_id=parent, body=body, words=words)
        db.add(post)
        db.commit()
        if not teacher:
            _auto_turn_in(db, item, user)
            _grade_discussion(db, item, [user.id])
        return jsonify(ok=True, id=post.id,
                       mark="green" if _substantial(text, rules["min_words"]) else "yellow")
    finally:
        db.close()


@app.post("/api/discussion/<slug>/rules")
def discussion_set_rules(slug):
    """The teacher sets what is required ({posts, replies, min_words,
    out_of}); every student is graded again by it at once."""
    db = SessionLocal()
    try:
        user, item, bad = _own_assignment(db, slug)
        if bad:
            return bad
        if not _is_discussion(item):
            return jsonify(error="That isn't a discussion."), 400
        data = request.get_json(silent=True) or {}
        rules = _discussion_rules(item)
        for k, top in (("posts", 20), ("replies", 20), ("min_words", 500)):
            if k in data:
                try:
                    rules[k] = max(0, min(int(data[k]), top))
                except (TypeError, ValueError):
                    return jsonify(error="Use whole numbers."), 400
        if rules["posts"] + rules["replies"] == 0:
            return jsonify(error="Ask for at least one post or reply."), 400
        if "out_of" in data:
            try:
                item.out_of = max(0.0, min(float(data["out_of"]), 1000.0))
            except (TypeError, ValueError):
                return jsonify(error="Points must be a number."), 400
        files = item.file_map()
        files[DISCUSSION_SETTINGS] = json.dumps(rules)
        item.files = json.dumps(files)
        db.commit()
        everyone = {sid for (sid,) in db.query(accounts.Submission.student_id)
                    .filter_by(assignment_id=item.id)}
        _grade_discussion(db, item, everyone | set(_discussion_counts(db, item)))
        return jsonify(ok=True, rules=rules, out_of=item.out_of)
    finally:
        db.close()


@app.get("/help/lab")
def help_lab():
    """How A+ labs work, for the teacher writing a lab's notes: the labs in
    course order, and each one's tasks by the id a ```lab card names them
    with. Hints are left out (they're the answers); the tasks themselves are
    what a student sees on the ticket anyway, so the page is open."""
    rows = [lab_checks.scenario(sid) for sid in lab_checks.scenario_ids()]
    rows.sort(key=lambda s: s.get("order", 99))
    db = SessionLocal()
    try:
        ctx = user_context(db)
    finally:
        db.close()
    ctx.update(rows=rows)
    return render_template("help_lab.html", **ctx)


@app.get("/lab/credits")
def lab_credits():
    """Who took the A+ lab's photos, and under what licence. They're from
    Wikimedia Commons; CC BY and CC BY-SA need the author and the licence
    named where the picture is used, which the spec card does and this page
    does for all of them at once. static/lab/img/credits.json is written by
    whoever fetches a photo (test_lab_machine.py fails on a photo without
    its line)."""
    path = os.path.join(app.static_folder, "lab", "img", "credits.json")
    with open(path, encoding="utf-8") as f:
        credits = json.load(f)
    with open(os.path.join(app.static_folder, "lab", "parts.json"), encoding="utf-8") as f:
        parts = json.load(f)["parts"]
    rows = []
    for name, c in sorted(credits.items()):
        used = [p["name"] for p in parts if p.get("photo") == name]
        rows.append(dict(c, name=name, used=used))
    return render_template("lab_credits.html", rows=rows)


@app.get("/privacy")
def privacy():
    """The policy Google's consent screen links to, for all three editors —
    they share one OAuth client, so one consent screen and one policy."""
    return render_template("privacy.html")


@app.errorhandler(404)
def not_found(_):
    return render_template("404.html"), 404


@app.get("/healthz")
def healthz():
    return "ok"


# Every result kept for a levelled lesson, scored again once without the old
# Easy 80% / Medium 88% scaling (2026-11-20). TestResult keeps its earned
# points, and every total reads them (_earned), so changing the rule alone
# left every Easy and Medium student's checks at the old, lower score.
# Scoring again is idempotent (it's worked out from the results kept), so two
# workers racing to do it, or doing it twice, changes nothing.
def _rescore_levels():
    from sqlalchemy import text
    try:
        with engine.begin() as conn:
            if conn.execute(text("SELECT 1 FROM pyide_once_done WHERE name = :n"),
                            {"n": "levels-full-points-2026-11-20"}).first():
                return 0
    except Exception:
        return 0
    db = SessionLocal()
    n = 0
    try:
        items = {}
        for row in db.query(accounts.TestResult).all():
            item = items.get(row.assignment_id)
            if item is None:
                item = items[row.assignment_id] = db.query(accounts.Assignment).filter_by(id=row.assignment_id).first() or False
            if not item or not any(LEVEL_BOX.search(v) for k, v in item.file_map().items()
                                   if _is_notes(k) and isinstance(v, str)):
                continue
            earned, possible = _scored(db, item, row.student_id, json.loads(row.details or "[]"))
            if (earned, possible) != (row.earned, row.possible):
                row.earned, row.possible = earned, possible
                n += 1
        db.commit()
    finally:
        db.close()
    _once("levels-full-points-2026-11-20", "SELECT 1")
    return n


_rescore_levels()


if __name__ == "__main__":
    app.run(debug=True, port=5000)
