#!/usr/bin/env python3
"""The newer ```puzzle kinds (static/puzzle.js PLUGS) and boss levels.

    python3 tools/test_puzzle_more.py

Dec 2026, the teacher: "all of them" — balance scales, letter tiles, a
street of houses, one at a time (a stream), fill the tank and the kitchen,
and `random:` boss levels whose cases are drawn again every Run (a robot
board's ? squares, a conveyor's crates), checked by the teacher's
`solution:` where the answer depends on what was drawn.

Here, in node with this machine's own Python running the Python each kind
generates: every kind's lines read (and what's refused, said), right and
wrong programs judged — each wrong one told the thing a student needs to
hear — and random cases drawn so a program that only fits one case fails.
Every sample on /teacher/puzzles is also solved in Chrome by
test_puzzle_demos_browser.py, in the browser's own Python.
"""
import json
import os
import shutil
import subprocess
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
results = []


def check(label, ok, detail=""):
    results.append(bool(ok))
    print("  %-4s %-90s %s" % ("ok" if ok else "FAIL", label, "" if ok else str(detail)[:500]))


if not shutil.which("node"):
    print("node is needed.")
    sys.exit(1)

NODE = r"""
global.window = {}; global.location = { pathname: "/x" };
require(process.argv[1]);
require(process.argv[1].replace("puzzle.js", "turtle_src.js"));
const { execFileSync } = require("child_process");
const P = window.IDEPuzzle, out = {};
// A seeded draw, so a run is the same every time (Math.random otherwise).
let seed = 7;
P._rand = () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };
function run(block, code) {
  const p = P._parse(block), plug = P._plugs[p.match], cases = plug.cases(p);
  let text = "", error = "";
  // A turtle's program gets turtle.py and its recorder first, as snippet_worker.js gives it.
  const setup = p.match === "turtle" ? window.IDETurtleSrc + "\n" : "";
  try { text = execFileSync(process.argv[2], ["-c", setup + P._plugProgram(code, p.solution, cases, plug.py)], { encoding: "utf8", timeout: 60000 }); }
  catch (e) { error = String(e.stderr || e).slice(-300); }
  const v = plug.judge(p, cases, P._plugAnswer({ text, error }), code);
  return { solved: v.solved, say: v.say, marks: v.marks, cases: cases };
}
const bad = (t) => { try { P._parse(t); return null; } catch (e) { return e.message; } };
const J = JSON.parse(process.argv[3]);
for (const k of Object.keys(J.runs)) {
  try { out[k] = run(J.runs[k][0], J.runs[k][1]); } catch (e) { out[k] = { error: String(e.stack || e) }; }
}
out.refused = J.refused.map(bad);
out.accepted = J.accepted.map(bad);
// Random draws: {a-b}, {x|y}, *n.
out.draw = [P._drawRandom("{1-6}"), P._drawRandom("{red|blue}"), P._drawRandom("{1-99}*4"), P._drawRandom("plain")];
let ranged = true;
for (let i = 0; i < 200; i++) { const n = +P._drawRandom("{3-5}"); if (n < 3 || n > 5) ranged = false; }
out.ranged = ranged;
// Random robot boards: ? becomes a gem or floor, random: N boards, never a board with nothing to do.
try {
  const rp = P._parse("random: 3\nR ? ? ?");
  const boards = []; for (let i = 0; i < 40; i++) boards.push(P._robotBoards(rp));
  out.robot = { count: boards[0].length, noQ: boards.every(bs => bs.every(b => !b.grid.some(r => r.includes("?")))),
                someGem: boards.every(bs => bs.every(b => b.gems.length > 0)),
                differ: new Set(boards.map(bs => JSON.stringify(bs.map(b => b.grid)))).size > 1 };
} catch (e) { out.robot = e.message; }   // a drawn board with nothing to do throws: a Run would too
// Conveyor crates drawn afresh, the solution saying where each goes.
const cp = P._parse("match: conveyor\nfields: color, weight\nrandom: 5\nbins: left, right\ntarget:\n{red|blue}, {1-20}\nsolution:\nsend('left' if color == 'red' else 'right')");
const crates = P._conveyorCrates(cp);
out.conveyor = { n: crates.length, bins: cp.bins, unbinned: crates.every(c => c.bin === null), drawn: cp.drawn };
console.log(JSON.stringify(out));
"""

STREET = "match: street\ngiven: houses = 8, 55, 27, 14, 86, 25\ntarget: 8, 14, 86"
STREAM = "match: stream\ngiven: fish = 12, 48, 41, 7, 30\nwatch: biggest, smallest\ntarget: biggest = 48, smallest = 7"
TANK = "match: tank\nsize: 41\nbucket: 3"
KITCHEN = "match: kitchen\ntarget:\nbread, cheese"
AGE = "match: scale\nfields: age\ntarget:\n15 -> True\n13 -> True\n12 -> False"
EVEN = "for h in houses:\n    if h % 2 == 0:\n        deliver(h)\n"
BIG = "biggest = fish[0]\nsmallest = fish[0]\nfor f in fish:\n    if f > biggest:\n        biggest = f\n    if f < smallest:\n        smallest = f\n"
RUNS = {
    "scaleRow": ["match: scale\ntarget: True, False, True", 'weigh(4 < 37)\nweigh(4 == 37)\nweigh("a" < "b")\n'],
    "scaleRowWrong": ["match: scale\ntarget: True, False, True", "weigh(4 < 37)\nweigh(4 < 37)\nweigh(1 < 2)\n"],
    "scaleShort": ["match: scale\ntarget: True, False, True", "weigh(4 < 37)\n"],
    "scaleEq": ["match: scale\ntarget: True", "weigh(4 = 37)\n"],
    "ageGt": [AGE, "weigh(age > 13)\n"],
    "ageGe": [AGE, "weigh(age >= 13)\n"],
    "ageNone": [AGE, "print(age)\n"],
    "caps": ["match: scale\nfields: word\ntarget:\napple -> True\nApple -> False", 'weigh(word == "apple")\n'],
    "ageRandom": ["match: scale\nfields: age\nrandom: 6\ntarget:\n{10-16}\nsolution:\nweigh(age >= 13)", "weigh(age >= 13)\n"],
    "ageRandomWrong": ["match: scale\nfields: age\nrandom: 6\ntarget:\n{10-16}\nsolution:\nweigh(age >= 13)", "weigh(age > 13)\n"],
    "slice": ["match: letters\nword: OCEAN\ntarget: CEA", "print(word[1:4])\n"],
    "sliceShort": ["match: letters\nword: OCEAN\ntarget: CEA", "print(word[1:3])\n"],
    "fromOne": ["match: letters\nword: OCEAN\ntarget: O", "print(word[1])\n"],
    "backwards": ["match: letters\nword: OCEAN\ntarget: NAECO", "print(word[::-1])\n"],
    "inPlace": ["match: letters\nword: OCEAN\ntarget: OXEAN", 'word[1] = "X"\n'],
    "noPrint": ["match: letters\nword: OCEAN\ntarget: O", "x = word[0]\n"],
    "otherName": ["match: letters\nword: secret = PLANET\ntarget: NET", "print(secret[3:])\n"],
    "anyWordHard": ["match: letters\nword: {OCEAN|PLANET|ROBOT|GALAXY}\nrandom: 4\nsolution:\nprint(word[-1])", "print(word[4])\n"],
    "anyWord": ["match: letters\nword: {OCEAN|PLANET|ROBOT|GALAXY}\nrandom: 4\nsolution:\nprint(word[-1])", "print(word[-1])\n"],
    "even": [STREET, EVEN],
    "every": [STREET, "for h in houses:\n    deliver(h)\n"],
    "stray": [STREET, "deliver(99)\n"],
    "none": [STREET, "for h in houses:\n    pass\n"],
    "short": [STREET, "deliver(8)\ndeliver(14)\n"],
    "byIndex": [STREET, "for i in range(len(houses)):\n    if houses[i] % 2 == 0:\n        deliver(houses[i])\n"],
    "streetRandom": ["match: street\ngiven: houses = {1-99}*6\nrandom: 3\nsolution:\n" + EVEN, EVEN],
    "streetRandomCopied": ["match: street\ngiven: houses = {1-99}*6\nrandom: 3\nsolution:\n" + EVEN, "deliver(8)\ndeliver(14)\ndeliver(86)\n"],
    "big": [STREAM, BIG],
    "zero": [STREAM, BIG.replace("fish[0]", "0")],
    "outside": ["match: stream\ngiven: fish = 12, 48, 41, 7, 30\nwatch: biggest\ntarget: biggest = 48", "biggest = fish[0]\nfor f in fish:\n    pass\nif f > biggest:\n    biggest = f\n"],
    "never": [STREAM, "for f in fish:\n    pass\n"],
    "floatSame": ["match: stream\ngiven: fish = 12, 48\nwatch: total\ntarget: total = 60", "total = 0.0\nfor f in fish:\n    total = total + f\n"],
    "flag": ["match: stream\ngiven: fish = 12, 48, 41\ngiven: rare = 41\nwatch: found\ntarget: found = True", "found = False\nfor f in fish:\n    if f == rare:\n        found = True\n"],
    "flagOne": ["match: stream\ngiven: fish = 12, 48, 41\ngiven: rare = 41\nwatch: found\ntarget: found = True", "found = 0\nfor f in fish:\n    if f == rare:\n        found = 1\n"],
    "streamRandom": ["match: stream\ngiven: fish = {1-60}*5\nwatch: biggest\nrandom: 3\nsolution:\nbiggest = max(fish)", BIG],
    "fill": [TANK, "while not is_full():\n    carry()\n"],
    "spill": [TANK, "for i in range(15):\n    carry()\n"],
    "low": [TANK, "for i in range(13):\n    carry()\n"],
    "nowhere": [TANK, "while not is_full():\n    pass\n"],
    "forever": [TANK, "while True:\n    carry()\n"],
    "levelLoop": [TANK, "while level() < size:\n    carry()\n"],
    "counted": [TANK + "\ncount: yes", "n = 0\nwhile not is_full():\n    carry()\n    n = n + 1\nprint(n)\n"],
    "uncounted": [TANK + "\ncount: yes", "n = 0\nwhile not is_full():\n    carry()\nprint(n)\n"],
    "tankRandomCounted": ["match: tank\nsize: 20-50\nbucket: 3\nrandom: 3", "for i in range(14):\n    carry()\n"],
    "tankRandom": ["match: tank\nsize: 20-50\nbucket: 3\nrandom: 3", "while not is_full():\n    carry()\n"],
    "swapped": [KITCHEN, 'add("cheese")\nadd("bread")\nserve()\n'],
    "served": [KITCHEN, 'add("bread")\nadd("cheese")\nserve()\n'],
    "unserved": [KITCHEN, 'add("bread")\nadd("cheese")\n'],
    "pickle": [KITCHEN, 'add("bread")\nadd("pickle")\nserve()\n'],
    "nothing": [KITCHEN, "x = 1\n"],
    "twoPlates": [KITCHEN, 'add("bread")\nadd("cheese")\nserve()\nserve()\n'],
    "noDef": ["match: kitchen\ndefine: make_sandwich\ntarget:\nbread, ham, bread", 'add("bread")\nadd("ham")\nadd("bread")\nserve()\n'],
    "sandwiches": ["match: kitchen\ndefine: make_sandwich\nmax lines: 7\nrandom: 4\ntarget:\nbread, {ham|cheese|turkey}, bread",
                   'def make_sandwich(filling):\n    add("bread")\n    add(filling)\n    add("bread")\n    serve()\n\nfor order in orders:\n    make_sandwich(order[1])\n'],
    "tooLong": ["match: kitchen\ndefine: make_sandwich\nmax lines: 5\ntarget:\nbread, ham, bread",
                'def make_sandwich(filling):\n    add("bread")\n    add(filling)\n    add("bread")\n    serve()\nmake_sandwich("ham")\n'],
    "brokenSolution": ["match: street\ngiven: houses = {1-99}*4\nrandom: 2\nsolution:\nfor h in houses:\n    deliver(nope)", EVEN],
}
REFUSED = [
    "match: scale",                                                       # 0 no target
    "match: scale\nfields: age\ntarget:\n15",                             # 1 a row without -> (no solution)
    "match: scale\ntarget: true",                                         # 2 lower-case true
    "match: letters\ntarget: CEA",                                        # 3 no word
    "match: letters\nword: OCEAN, ROBOT\ntarget: CEA",                    # 4 a target for each word
    "match: letters\nword: {OCEAN|ROBOT}\nrandom: 2\ntarget: N",          # 5 random without a solution
    "match: street\ntarget: 8",                                           # 6 no houses
    "match: street\ngiven: houses = 8, 14",                               # 7 no target
    "match: stream\ngiven: fish = 1, 2\ntarget: biggest = 2",             # 8 no watch
    "match: stream\ngiven: fish = 1, 2\nwatch: biggest\ntarget: smallest = 1",  # 9 a target for every watched variable
    "match: tank",                                                        # 10 no size
    "match: tank\nsize: 41\nrandom: 3",                                   # 11 random with one size
    "match: tank\nsize: 41\nsolution:\ncarry()",                          # 12 a tank needs no solution
    "match: kitchen",                                                     # 13 no orders
    "match: kitchen\nfoods: bread\ntarget:\nbread, ham",                  # 14 an order the shelves don't have
    "match: launch\ntarget: 12\nrandom: 3",                               # 15 launch random
    "match: train\nstart: red\ntarget: red, blue\nrandom: 2",             # 16 train random
    "match: conveyor\nfields: color\nrandom: 3\ntarget:\n{red|blue}",     # 17 conveyor random without solution
    "match: conveyor\nfields: color\nrandom: 3\ntarget:\n{red|blue}\nsolution:\nsend('a')",  # 18 ... or bins:
    "ask: Which way?\nR ? G",                                             # 19 ask: with ?
    "random: 9\nR . G",                                                   # 20 random: out of range
    "match: street\ngiven: houses = 8, 14\ntarget: 8\nwatch: x",          # 21 watch: on a street
    "match: scale\ntarget: True\ngiven: x = 1",                           # 22 given: on a scale
    "match: grid\nrandom: 2\ntarget:\nR R",                               # 23 random on a grid
    "chart: bar\nrandom: 2\ntarget: a 1, b 2",                            # 24 random on a chart
]
ACCEPTED = [
    "R ? ?",                                                              # 0 ? squares alone
    "random: 3\nmax lines: 6\nR . . . .\n# ? ? ? ?",                      # 1 a random robot board
    "match: kitchen\ndefine: make_sandwich\nmax lines: 7\ntarget:\nbread, ham, bread",
    "match: conveyor\nfields: color, weight\ntarget:\nred, 3 -> left\nblue, 7 -> right",  # 3 the old conveyor
]

# The notepad (match: file): the file is kept in memory, so these run in
# this machine's Python exactly as in the snippet worker.
TEAM = "match: file\nfile: team.txt\nstart:\nAva\nBen\ntarget:\nAva\nBen\nSam"
NEWF = "match: file\nfile: pets.txt\ntarget:\ncat\ndog"
READ = "match: file\nfile: snacks.txt\nstart:\nchips\npopcorn\napples\nprints:\nFirst: chips\nSecond: popcorn"
RUNS.update({
    "fileA": [TEAM, 'with open("team.txt", "a") as fo:\n    fo.write("Sam\\n")\n'],
    "fileW": [TEAM, 'with open("team.txt", "w") as fo:\n    fo.write("Sam\\n")\n'],
    "fileAOnNew": [NEWF + "\nstart:\nold", 'with open("pets.txt", "a") as fo:\n    fo.write("cat\\n")\n    fo.write("dog\\n")\n'],
    "fileNew": [NEWF, 'with open("pets.txt", "w") as fo:\n    fo.write("cat\\n")\n    fo.write("dog\\n")\n'],
    "fileGlued": [NEWF, 'with open("pets.txt", "w") as fo:\n    fo.write("cat")\n    fo.write("dog\\n")\n'],
    "fileNoEnd": [NEWF, 'with open("pets.txt", "w") as fo:\n    fo.write("cat\\n")\n    fo.write("dog")\n'],
    "fileWrongName": [NEWF, 'with open("pet.txt", "w") as fo:\n    fo.write("cat\\ndog\\n")\n'],
    "fileBlank": [NEWF, 'with open("pets.txt", "_____") as fo:\n    fo.write("cat\\n")\n'],
    "readSplit": ["match: file\nfile: words.txt\nstart:\nHello\nprints:\nSay: Hello!", 'with open("words.txt", "r") as fo:\n    word = fo.readline()\nprint(f"Say: {word}!")\n'],
    "readBound": ["match: file\nfile: words.txt\nstart:\nHello\nprints:\nHello", 'with open("words.txt", "r") as fo:\n    word = fo.readline\nprint(word)\n'],
    "fileWrongNameStart": [TEAM, 'with open("teams.txt", "a") as fo:\n    fo.write("Sam\\n")\n'],
    "fileNoInt": ["match: file\nfile: ages.txt\ninput: 12\ntarget:\n13", 'age = input("Age? ")\nwith open("ages.txt", "w") as fo:\n    fo.write(f"{age + 1}\\n")\n'],
    "fileEmptyWith": [NEWF, 'with open("pets.txt", "w") as fo:\n'],
    "fileUnsaved": [TEAM, 'with open("team.txt", "r") as fo:\n    team = fo.readlines()\nteam.append("Sam\\n")\n'],
    "fileNoBreak": ["match: file\nfile: ideas.txt\ninput: Swim, quit\ntarget:\nSwim", 'with open("ideas.txt", "w") as fo:\n    while True:\n        idea = input("Idea? ")\n        fo.write(f"{idea}\\n")\n'],
    "fileNothing": [NEWF, 'print("hi")\n'],
    "fileShort": [NEWF, 'with open("pets.txt", "w") as fo:\n    fo.write("cat\\n")\n'],
    "fileOutside": [NEWF, 'with open("pets.txt", "w") as fo:\n    fo.write("cat\\n")\nfo.write("dog\\n")\n'],
    "fileNumber": [NEWF, 'with open("pets.txt", "w") as fo:\n    fo.write(5)\n'],
    "fileReadMode": [NEWF, 'with open("pets.txt", "r") as fo:\n    fo.write("cat\\n")\n'],
    "fileLoop": [NEWF, 'pets = ["cat", "dog"]\nwith open("pets.txt", "w") as fo:\n    for pet in pets:\n        fo.write(f"{pet}\\n")\n'],
    "readRight": [READ, 'with open("snacks.txt", "r") as fo:\n    first = fo.readline()\n    second = fo.readline()\nprint(f"First: {first.strip()}")\nprint(f"Second: {second.strip()}")\n'],
    "readNoStrip": [READ, 'with open("snacks.txt", "r") as fo:\n    first = fo.readline()\n    second = fo.readline()\nprint(f"First: {first}")\nprint(f"Second: {second}")\n'],
    "readLines": ["match: file\nfile: snacks.txt\nstart:\nchips\npopcorn\nprints:\nchips\npopcorn",
                  'with open("snacks.txt", "r") as fo:\n    for line in fo.readlines():\n        print(line)\n'],
    "readMissing": [READ, 'with open("snack.txt", "r") as fo:\n    print(fo.read())\n'],
    "readWrongLine": [READ, 'with open("snacks.txt", "r") as fo:\n    first = fo.readline()\nprint(f"First: {first.strip()}")\nprint(f"Second: {first.strip()}")\n'],
    "fileInput": ["match: file\nfile: pet.txt\ninput: Rex, dog\ntarget:\nRex the dog",
                  'name = input("Name? ")\nkind = input("Kind? ")\nwith open("pet.txt", "w") as fo:\n    fo.write(f"{name} the {kind}\\n")\n'],
    "fileInputLiteral": ["match: file\nfile: pet.txt\ninput: Rex, dog\ntarget:\nRex the dog",
                         'name = input("Name? ")\nkind = input("Kind? ")\nwith open("pet.txt", "w") as fo:\n    fo.write("{name} the {kind}\\n")\n'],
})
REFUSED += [
    "match: file\ntarget:\ncat",                                         # no file:
    "match: file\nfile: pets.txt\nstart:\ncat",                         # no target: or prints:
    "match: file\nfile: pets.txt\ntarget: cat",                          # target on its own line
]
ACCEPTED += ["match: file\nfile: pets.txt\nstart:\nprints:\nnothing"]   # an empty file to start

# A turtle's drawing to match (Dec 2026, the teacher: "there is a lot there with drawing").
T = "import turtle\nt = turtle.Turtle()\n"
SQ = "match: turtle\ntarget:\n" + T + "for i in range(4):\n    t.forward(100)\n    t.left(90)"
CORNER = "match: turtle\ntarget:\n" + T + "t.forward(100)\nt.left(90)\nt.forward(60)"
RED = "match: turtle\ntarget:\n" + T + "t.color('red')\nt.forward(80)\nt.left(90)\nt.color('blue')\nt.forward(80)"
FILLED = "match: turtle\ntarget:\n" + T + "t.fillcolor('yellow')\nt.begin_fill()\nfor i in range(3):\n    t.forward(90)\n    t.left(120)\nt.end_fill()"
DOTS = "match: turtle\ntarget:\n" + T + "t.penup()\nfor i in range(3):\n    t.dot(20, 'red')\n    t.forward(40)"
ROUND = "match: turtle\ntarget:\n" + T + "t.circle(50)"
RUNS.update({
    "tSquare": [SQ, T + "for i in range(4):\n    t.forward(100)\n    t.left(90)\n"],
    "tOther": [SQ, "from turtle import *\nspeed(0)\npensize(5)\nleft(90)\nfor i in range(4):\n    fd(50)\n    fd(50)\n    rt(90)\ndone()\n"],
    "tBy89": [SQ, T + "for i in range(4):\n    t.forward(100)\n    t.left(80)\n"],
    "tThree": [SQ, T + "for i in range(3):\n    t.forward(100)\n    t.left(90)\n"],
    "tFlip": [SQ, T + "for i in range(4):\n    t.forward(100)\n    t.right(90)\n"],
    "tSmall": [SQ, T + "for i in range(4):\n    t.forward(50)\n    t.left(90)\n"],
    "tMoved": [SQ, T + "t.penup()\nt.goto(30, 40)\nt.pendown()\nfor i in range(4):\n    t.forward(100)\n    t.left(90)\n"],
    "tTurned": [CORNER, T + "t.left(90)\nt.forward(100)\nt.left(90)\nt.forward(60)\n"],
    "tLong": [CORNER, T + "t.forward(140)\nt.left(90)\nt.forward(60)\n"],
    "tNothing": [SQ, T],
    "tNoImport": [SQ, "t.forward(100)\n"],
    "tForever": [SQ, T + "while True:\n    t.forward(1)\n"],
    "tSpelled": [RED, T + "t.color('purpel')\n"],
    "tColor": [RED, T + "t.color('#ff0000')\nt.forward(80)\nt.left(90)\nt.color('blue')\nt.forward(80)\n"],
    "tWrongColor": [RED, T + "t.color('red')\nt.forward(80)\nt.left(90)\nt.color('green')\nt.forward(80)\n"],
    "tFill": [FILLED, T + "t.color('black', 'yellow')\nt.begin_fill()\nfor i in range(3):\n    t.forward(90)\n    t.left(120)\nt.end_fill()\n"],
    "tNoFill": [FILLED, T + "for i in range(3):\n    t.forward(90)\n    t.left(120)\n"],
    "tFillBlue": [FILLED, T + "t.fillcolor('blue')\nt.begin_fill()\nfor i in range(3):\n    t.forward(90)\n    t.left(120)\nt.end_fill()\n"],
    "tExtraFill": [SQ, T + "t.begin_fill()\nfor i in range(4):\n    t.forward(100)\n    t.left(90)\nt.end_fill()\n"],
    "tDots": [DOTS, T + "t.penup()\nfor x in [80, 40, 0]:\n    t.goto(x, 0)\n    t.dot(20, 'red')\n"],
    "tTwoDots": [DOTS, T + "t.penup()\nfor x in [40, 0]:\n    t.goto(x, 0)\n    t.dot(20, 'red')\n"],
    "tCircle": [ROUND, T + "t.circle(50)\n"],
    "tCircleBig": [ROUND, T + "t.circle(100)\n"],
    "tCleared": [SQ, T + "t.forward(300)\nt.reset()\nfor i in range(4):\n    t.forward(100)\n    t.left(90)\n"],
    "tScreen": [SQ, T + "t.forward(300)\nturtle.clearscreen()\nt = turtle.Turtle()\nfor i in range(4):\n    t.forward(100)\n    t.left(90)\n"],
    "tLines": [SQ.replace("target:", "max lines: 5\ntarget:"), T + "t.forward(100)\nt.left(90)\n" * 4],
    "tDefine": [SQ.replace("target:", "define: square\ntarget:"), T + "for i in range(4):\n    t.forward(100)\n    t.left(90)\n"],
    "tDefined": [SQ.replace("target:", "define: square\ntarget:"), T + "def square(size):\n    for i in range(4):\n        t.forward(size)\n        t.left(90)\nsquare(100)\n"],
    "tWord": ["match: turtle\ntarget:\n" + T + "t.write('Hi')\nt.forward(50)", T + "t.write('hi')\nt.forward(50)\n"],
    "tNight": ["match: turtle\ntarget:\nimport turtle\nturtle.bgcolor('navy')\nturtle.forward(50)", "import turtle\nturtle.forward(50)\n"],
    "tBadTarget": ["match: turtle\ntarget:\nimport turtle\nturtle.forwards(50)", "import turtle\nturtle.forward(50)\n"],
})
REFUSED += ["match: turtle", "match: turtle\ntarget: t.forward(5)", "match: turtle\ntarget:\nprint(5)", "match: turtle\nrandom: 3\ntarget:\nimport turtle"]

run = subprocess.run(["node", "-e", NODE, os.path.join(ROOT, "static", "puzzle.js"), sys.executable,
                      json.dumps({"runs": RUNS, "refused": REFUSED, "accepted": ACCEPTED})],
                     capture_output=True, text=True, timeout=600)
try:
    n = json.loads(run.stdout.strip().splitlines()[-1])
except (ValueError, IndexError):
    n = {"error": run.stdout[-400:] + run.stderr[-800:]}
check("the node run finished", "error" not in n, n.get("error"))


def say(k):
    return (n.get(k) or {}).get("say", "") or str((n.get(k) or {}).get("error", ""))


def solved(k):
    return (n.get(k) or {}).get("solved") is True


print("Balance scales")
check("a row of weigh( ) calls, each saying what it should: solved", solved("scaleRow"), say("scaleRow"))
check("  a scale saying the other thing: which one, and what it should say", "Scale 2 says True. It should say False." in say("scaleRowWrong"), say("scaleRowWrong"))
check("  fewer weighings than scales: the empty scale is said", "Scale 2 is still empty" in say("scaleShort"), say("scaleShort"))
check("  one = in a comparison: Python's error, and one = against two", "comparing takes two: ==" in say("scaleEq") and not solved("scaleEq"), say("scaleEq"))
check("fields: age — > for >=: the edge row (13) said, with why", "With age 13: your scale says False. It should say True. Both sides are 13" in say("ageGt") and "(2 of 3 right.)" in say("ageGt"), say("ageGt"))
check("  >= : solved", solved("ageGe"), say("ageGe"))
check("  nothing weighed: told to weigh", "nothing was weighed" in say("ageNone"), say("ageNone"))
check("  strings: == with capitals counting passes every row", solved("caps"), say("caps"))
check("  random: rows drawn every Run, the solution saying True or False: right is solved, > is caught",
      solved("ageRandom") and not solved("ageRandomWrong") and len((n.get("ageRandom") or {}).get("cases", [])) == 6, (say("ageRandom"), say("ageRandomWrong")))

print("Letter tiles")
check("a slice that spells the target: solved", solved("slice"), say("slice"))
check("  one short: the screen and the target said, and that a slice stops before its end",
      "The screen says “CE”. It should say “CEA”. One letter short" in say("sliceShort"), say("sliceShort"))
check("  counted from 1: counting starts at 0", "Counting starts at 0" in say("fromOne"), say("fromOne"))
check("  [::-1]: solved", solved("backwards"), say("backwards"))
check("  changing a letter in place: Python's error says str (never _Word), and what to do instead",
      "'str' object does not support item assignment" in say("inPlace") and "_Word" not in say("inPlace") and "make a new string" in say("inPlace"), say("inPlace"))
check("  nothing printed: the screen is empty, print it", "nothing is on the screen" in say("noPrint").lower(), say("noPrint"))
check("  word: secret = PLANET names the variable", solved("otherName"), say("otherName"))
check("  a word drawn every Run: [4] fits one word only, [-1] every one",
      not solved("anyWordHard") and solved("anyWord") and len({c["word"] for c in (n.get("anyWord") or {}).get("cases", [])}) > 1,
      (say("anyWordHard"), say("anyWord")))

print("A street of houses")
check("even houses only: solved", solved("even"), say("even"))
check("  every house: the first wrong package said, by house", "Package 2 went to house 55. It should go to house 14." in say("every"), say("every"))
check("  a house that isn't there: said", "no house 99 on this street" in say("stray"), say("stray"))
check("  nothing delivered: told to deliver", "no packages were delivered" in say("none").lower(), say("none"))
check("  too few: the house still waiting", "House 86 is still waiting" in say("short"), say("short"))
check("  houses[i] in a range loop works too", solved("byIndex"), say("byIndex"))
check("  random houses with a solution: a loop is solved, the slide's houses typed in are not",
      solved("streetRandom") and not solved("streetRandomCopied"), (say("streetRandom"), say("streetRandomCopied")))
check("  the teacher's solution failing is said as the puzzle's fault, never the student's",
      "This puzzle can't check your program: the puzzle's solution" in say("brokenSolution"), say("brokenSolution"))

print("One at a time")
check("the biggest and smallest so far: solved", solved("big"), say("big"))
check("  starting at 0: said, and why (0 isn't one of the items)",
      "smallest is 0. It should be 7. 0 isn't one of the items" in say("zero"), say("zero"))
check("  the if after the loop: the wrong value said", "biggest is 30. It should be 48." in say("outside"), say("outside"))
check("  a variable never made: said", "never made biggest" in say("never"), say("never"))
check("  60.0 is 60 (Python's ==)", solved("floatSame"), say("floatSame"))
check("  a flag: True passes, 1 isn't True", solved("flag") and not solved("flagOne"), (say("flag"), say("flagOne")))
check("  random items, the solution's max: a loop is solved", solved("streamRandom"), say("streamRandom"))

print("Fill the tank")
check("while not is_full(): carry() — solved", solved("fill"), say("fill"))
check("  one bucket too many: when it was full, and that the last one spilled",
      "was full after 14 buckets, and you carried 15: the last one spilled" in say("spill"), say("spill"))
check("  too few: how much is in it", "has 39 in it: not full yet" in say("low"), say("low"))
check("  a loop with no carry(): stopped with a sentence, not the time limit", "nothing was carried. Is carry() inside the loop?" in say("nowhere"), say("nowhere"))
check("  while True: carry(): told it has to stop", "the loop kept carrying" in say("forever"), say("forever"))
check("  level() < size works too", solved("levelLoop"), say("levelLoop"))
check("  count: yes — counted: solved; never counted: what it printed and what it took",
      solved("counted") and "you printed 0, and it took 14 buckets" in say("uncounted").lower(), (say("counted"), say("uncounted")))
check("  a new size every Run: a counted loop fails, and is told to stop when it's full, not after a number",
      not solved("tankRandomCounted") and "not after a number of buckets" in say("tankRandomCounted") and solved("tankRandom"),
      (say("tankRandomCounted"), say("tankRandom")))

print("The kitchen")
check("layers in the wrong order: the order, the plate, and that they go on bottom first",
      "Order 1 wants bread, cheese, and the plate had cheese, bread. Everything's there, in another order" in say("swapped"), say("swapped"))
check("  right: solved", solved("served"), say("served"))
check("  never served: serve() it", "still on the counter: serve() it" in say("unserved"), say("unserved"))
check("  a food that isn't there: what is", "no 'pickle' in this kitchen. There is bread, cheese." in say("pickle"), say("pickle"))
check("  nothing done: add and serve said", "add(\"bread\") puts food on the plate" in say("nothing"), say("nothing"))
check("  an extra plate: said", "You served 2 plates, and there is 1 order." in say("twoPlates"), say("twoPlates"))
check("  define: — served right without the function: not solved, the function asked for",
      not solved("noDef") and "make make_sandwich( ) with def make_sandwich" in say("noDef"), say("noDef"))
check("  a function with a parameter over random orders: solved", solved("sandwiches"), say("sandwiches"))
check("  max lines: — over it: said", "this kitchen allows 5" in say("tooLong"), say("tooLong"))

print("The notepad (match: file)")
check("\"a\" adds Sam under the team already in the file: solved", solved("fileA"), say("fileA"))
check("  \"w\" there: the old lines are gone, and why", "are gone: \"w\" starts a file over" in say("fileW"), say("fileW"))
check("  \"a\" where it should start over: the old lines are still there", "still in pets.txt: \"a\" adds to the end" in say("fileAOnNew"), say("fileAOnNew"))
check("  a new file written line by line, and by a loop with an f-string: solved", solved("fileNew") and solved("fileLoop"), (say("fileNew"), say("fileLoop")))
check("  a missing \\n: the two lines glued, said as glued", "is “catdog”: two lines glued together. Write a \\n after “cat”" in say("fileGlued"), say("fileGlued"))
check("  the last \\n missing: no ↵ at the end", "Line 2 has no ↵ at the end" in say("fileNoEnd"), say("fileNoEnd"))
check("  another file name: named", "wrote to pet.txt, but this puzzle's file is pets.txt" in say("fileWrongName"), say("fileWrongName"))
check("  a blank still in the code (\"_____\" as the mode): fill in every blank", "Fill in every _____ first" in say("fileBlank"), say("fileBlank"))
check("  a printed line split by the ↵ (\"Say: Hello\" then \"!\"): split, use .strip()", "is split in two" in say("readSplit") and "Use .strip()" in say("readSplit"), say("readSplit"))
check("  fo.readline without (): put () after it", "put () after it, fo.readline()" in say("readBound"), say("readBound"))
check("  another name while the puzzle's own file was already there: the name", "wrote to teams.txt, but this puzzle's file is team.txt" in say("fileWrongNameStart"), say("fileWrongNameStart"))
check("  a number added to text (no int()): make it a number with int()", "first with int()" in say("fileNoInt"), say("fileNoInt"))
check("  an empty with block: indent the fo lines under it", "indented 4 spaces" in say("fileEmptyWith"), say("fileEmptyWith"))
check("  a file it started with, never written to: nothing was written", "still holds what it started with" in say("fileUnsaved"), say("fileUnsaved"))
check("  a loop that never ends runs out of answers: does it break", "answers input() 2 times: does your loop end (break)" in say("fileNoBreak"), say("fileNoBreak"))
check("  nothing written: open it and write", "Nothing was written to pets.txt" in say("fileNothing"), say("fileNothing"))
check("  a line short: which line is next", "stops after line 1. Line 2 should be “dog”" in say("fileShort"), say("fileShort"))
check("  a write after the with block: closed, indent it", "closed file" in say("fileOutside") and "indent every fo. line under the with" in say("fileOutside"), say("fileOutside"))
check("  write(5): an f-string", "write() takes text only" in say("fileNumber"), say("fileNumber"))
check("  writing a file opened with \"r\": open with \"w\" or \"a\"", "There's no pets.txt yet" in say("fileReadMode") or "opened with \"r\"" in say("fileReadMode"), say("fileReadMode"))
check("readline() twice and .strip(): solved", solved("readRight"), say("readRight"))
check("  print(line) without .strip(): the empty lines and the ↵ said", "Use .strip()" in say("readNoStrip") and "Use .strip()" in say("readLines"), (say("readNoStrip"), say("readLines")))
check("  a file that isn't there: its name, and the puzzle's", "no file named snack.txt here: this puzzle's file is snacks.txt" in say("readMissing"), say("readMissing"))
check("  a wrong printed line: which, and what it should be", "Printed line 2 should be “Second: popcorn”, and yours is “Second: chips”" in say("readWrongLine"), say("readWrongLine"))
check("input: answers the program's questions; an f-string writes them: solved", solved("fileInput"), say("fileInput"))
check("  the f missing: the braces are written as they are", not solved("fileInputLiteral") and "{name} the {kind}" in say("fileInputLiteral"), say("fileInputLiteral"))
evs = (n.get("fileA") or {})
check("each run starts from start: (the file kept in memory, nothing left from an earlier run)",
      solved("fileA") and not solved("fileW"), (say("fileA"), say("fileW")))

print("A turtle's drawing (match: turtle)")
check("the same square: solved", solved("tSquare"), say("tSquare"))
check("  drawn the other way round, in halves, with from turtle import *, another pen: the picture is what counts", solved("tOther"), say("tOther"))
check("  a color written #ff0000 is red: solved", solved("tColor"), say("tColor"))
check("  a circle, a filled triangle, dots in any order: solved", solved("tCircle") and solved("tFill") and solved("tDots"), (say("tCircle"), say("tFill"), say("tDots")))
check("  a drawing started over with reset(): only what's left counts", solved("tCleared") and solved("tScreen"), (say("tCleared"), say("tScreen")))
check("80 degree turns: the 2nd line, and its turn", "The 2nd thing you drew, a line, leaves the target. Check the turn before it" in say("tBy89"), say("tBy89"))
check("three sides of four: good so far, part is missing", "Good so far" in say("tThree") and "still missing" in say("tThree"), say("tThree"))
check("right() for left(): flipped over", "flipped over" in say("tFlip"), say("tFlip"))
check("half the size: too small, with both sizes", "too small. The target is 100 steps wide, and yours is 50" in say("tSmall"), say("tSmall"))
check("moved: the right shape in the wrong place, and penup()", "wrong place" in say("tMoved") and "penup()" in say("tMoved"), say("tMoved"))
check("turned first: the right shape, turned the wrong way", "turned the wrong way" in say("tTurned"), say("tTurned"))
check("a side too long: it goes too far, and how long it is", "goes too far: it's 140 steps long" in say("tLong"), say("tLong"))
check("nothing drawn: what draws", "Nothing was drawn" in say("tNothing"), say("tNothing"))
check("a mistake in the program: its line", "Line 1: NameError" in say("tNoImport"), say("tNoImport"))
check("a loop that never ends: stopped, saying so", "is a loop running forever?" in say("tForever"), say("tForever"))
check("a color misspelled: which", "no color called “purpel”" in say("tSpelled"), say("tSpelled"))
check("a wrong color: which line, and the target's", "the 2nd thing you drew is green, and the target has blue there" in say("tWrongColor"), say("tWrongColor"))
check("not filled, filled the wrong color, filled when it shouldn't be", "begin_fill()" in say("tNoFill") and "filled with blue, and the target's is yellow" in say("tFillBlue")
      and "leaves empty" in say("tExtraFill"), (say("tNoFill"), say("tFillBlue"), say("tExtraFill")))
check("a dot short: how many", "3 in all, and you made 2" in say("tTwoDots"), say("tTwoDots"))
check("a circle twice as big: too big", "too big" in say("tCircleBig"), say("tCircleBig"))
check("the wrong words; the wrong background", "The target says “Hi”, exactly" in say("tWord") and "background should be navy" in say("tNight"), (say("tWord"), say("tNight")))
check("max lines: over it, though the drawing is right", not solved("tLines") and "this puzzle allows 5" in say("tLines"), say("tLines"))
check("define: not made, then made and used", not solved("tDefine") and "make square( )" in say("tDefine") and solved("tDefined"), (say("tDefine"), say("tDefined")))
with open(os.path.join(ROOT, "static", "turtle_src.js"), encoding="utf-8") as f:
    made = f.read()
sys.path.insert(0, HERE)
import build_pi  # noqa: E402
check("static/turtle_src.js is the editor's turtle.py as it is now (tools/build_pi.py)", made == build_pi.turtle_js())

print("Reading the blocks")
labels = ["a scale with no target", "a scale row without ->", "true in lower case", "letters with no word",
          "letters: a target for each word", "letters drawn with no solution", "a street with no houses",
          "a street with no target", "a stream with no watch:", "a stream's target missing a watched variable",
          "a tank with no size", "a tank random with one size", "a tank with a solution", "a kitchen with no orders",
          "an order foods: lacks", "random: on hit the target", "random: on a train", "a random conveyor with no solution",
          "a random conveyor with no bins:", "? on an ask: puzzle", "random: 9", "watch: on a street", "given: on a scale",
          "random: on a grid", "random: on a chart",
          "a notepad with no file:", "a notepad with no target: or prints:", "a notepad target: on the same line",
          "a turtle with no target:", "a turtle target: on the same line", "a turtle target that draws nothing", "random: on a turtle"]
ref = n.get("refused") or []
for i, lab in enumerate(labels):
    check("refused, saying why: " + lab, i < len(ref) and ref[i], ref[i] if i < len(ref) else "missing")
check("and read: ? squares, a random robot board, a kitchen with define:, the old conveyor, a notepad starting empty",
      n.get("accepted") and not any(n["accepted"]), n.get("accepted"))

print("Random draws")
d = n.get("draw") or ["", "", "", ""]
check("{1-6} a number, {red|blue} a choice, {1-99}*4 four with commas, plain text left alone",
      d[0] in "123456" and d[1] in ("red", "blue") and len(d[2].split(", ")) == 4 and d[3] == "plain", d)
check("  always inside the range", n.get("ranged") is True, n.get("ranged"))
check("random: 3 with ? squares: three boards, every ? drawn, each with a gem, and not the same every Run",
      n.get("robot") == {"count": 3, "noQ": True, "someGem": True, "differ": True}, n.get("robot"))
check("a random conveyor: random: 5 crates, its bins from bins:, where they go left to the solution",
      n.get("conveyor") == {"n": 5, "bins": ["left", "right"], "unbinned": True, "drawn": True}, n.get("conveyor"))

# ----------------------------------------- the robot's keys, switches, coins
ROBOT_NODE = r"""
const fs = require("fs"), vm = require("vm"), { execFileSync } = require("child_process");
const root = process.argv[1], src = fs.readFileSync(root + "/static/snippet_worker.js", "utf8");
const at = src.indexOf("var ROBOT"), ROBOT = vm.runInNewContext(src.slice(at, src.indexOf("].join", at) + 13).replace("var ROBOT =", ""));
global.window = {}; global.location = { pathname: "/x" };
require(root + "/static/puzzle.js");
const P = window.IDEPuzzle;
// The Python robot (snippet_worker.js ROBOT) in this machine's Python; the JavaScript one (jsRobotWorker) in a vm.
function py(block, code) {
  const p = P._parse(block), b = p.boards[0];
  const prog = ROBOT + "\n_pyide_robot = robot = _PyIDERobot(" + JSON.stringify(b.grid) + ", " + JSON.stringify(b.robot) + ")\nerr = ''\ntry:\n" +
    code.split("\n").map(l => "    " + l).join("\n") + "\nexcept Exception as e:\n    err = str(e)\nprint('@@' + _pyide_trace())\nprint('ERR', err)";
  const out = execFileSync(process.argv[2], ["-c", prog], { encoding: "utf8" });
  const trace = JSON.parse(/@@(.*)/.exec(out)[1]), err = (/ERR (.*)/.exec(out) || [])[1] || "";
  const v = P._judge(p, code, [{ error: err, trace }]);
  return { solved: v.solved, say: v.say, printed: out.split("@@")[0] };
}
function js(block, code) {
  const p = P._parse(block), b = p.boards[0];
  let posted;
  vm.runInNewContext("(" + P._jsRobotWorkerSrc + ")(); onmessage({data: " + JSON.stringify({ code, grid: b.grid, at: b.robot }) + "})", { postMessage: (m) => { posted = m; } });
  const v = P._judge(p, code, [posted]);
  return { solved: v.solved, say: v.say, printed: posted.text };
}
const out = {};
const T = JSON.parse(process.argv[3]);
for (const k of Object.keys(T)) { try { out[k] = (T[k][0] === "js" ? js : py)(T[k][1], T[k][2]); } catch (e) { out[k] = { say: String(e.message) }; } }
out.bad = ["R = G", "R X X K G", "ask: Which way?\nR K G"].map(t => { try { P._parse(t); return null; } catch (e) { return e.message; } });
console.log(JSON.stringify(out));
"""
RT = {
    "key": ["py", "R K X G", "robot.right()\nrobot.pick_up()\nrobot.open('right')\nrobot.right(2)"],
    "noKey": ["py", "R K X G", "robot.right(3)"],
    "openNoKey": ["py", "R K X G", "robot.right()\nrobot.open('right')\nrobot.right(2)"],
    "pickNothing": ["py", "R . X K G", "robot.pick_up()\nrobot.right(4)"],
    "gate": ["py", "R S = G", "robot.right(3)"],
    "gateShut": ["py", "R = S G", "robot.right(3)"],
    "coins": ["py", "R C C C", "robot.right(3)\nrobot.say(robot.coins())"],
    "coinsShort": ["py", "R C C C", "robot.right(1)"],
    "coinsGoal": ["py", "coins: 2\nR C C C", "robot.right(2)"],
    "asks": ["py", "R . X\nK . G", "robot.down()\nprint(robot.has_key())\nrobot.pick_up()\nprint(robot.has_key())\nrobot.right()\nrobot.up()\n"
             "print(robot.is_door('right'), robot.is_wall('right'))\nrobot.open('right')\nprint(robot.has_key())\nrobot.right()\nrobot.down()"],
    "gateWall": ["py", "R = S\n. . G", "print(robot.is_wall('right'))\nrobot.down()\nrobot.right(2)\nrobot.up()\nrobot.left()\nprint(robot.is_wall('left'))"],
    "jsKey": ["js", "lang: js\nR K X G", "robot.right(); robot.pickUp(); console.log(robot.hasKey()); robot.open('right'); robot.right(2);"],
    "jsCoins": ["js", "lang: js\nR S = C", "robot.right(3); robot.say(robot.coins());"],
    "jsLocked": ["js", "lang: js\nR K X G", "robot.right(3);"],
}
rr = subprocess.run(["node", "-e", ROBOT_NODE, ROOT, sys.executable, json.dumps(RT)], capture_output=True, text=True, timeout=300)
try:
    rb = json.loads(rr.stdout.strip().splitlines()[-1])
except (ValueError, IndexError):
    rb = {"error": rr.stdout[-300:] + rr.stderr[-500:]}
print("The robot's keys, locked doors, switches, gates and coins")
R = lambda k: rb.get(k) or {}
check("the robot run finished", "error" not in rb, rb.get("error"))
check("pick up the key 🔑, open the locked door 🔒, reach the gem: solved", R("key").get("solved") is True, R("key"))
check("  walking into a locked door: not solved, and told it needs a key, then open( )",
      R("noKey").get("solved") is False and "locked door" in R("noKey").get("say", "") and "pick_up()" in R("noKey").get("say", ""), R("noKey"))
check("  open( ) with no key in hand: the door stays locked, said the same way", "it needs a key first" in R("openNoKey").get("say", ""), R("openNoKey"))
check("  pick_up() where there's no key: said", "picks up a key only where there is one" in R("pickNothing").get("say", ""), R("pickNothing"))
check("stepping on the switch 🔘 opens the gate 🚧: solved; the gate first: shut, and why",
      R("gate").get("solved") is True and "A gate 🚧 is shut: stepping on the switch" in R("gateShut").get("say", ""), (R("gate"), R("gateShut")))
check("coins 🪙: every one collected solves it, robot.coins() counts them; one short: how many are left",
      R("coins").get("solved") is True and "2 coins still to get" in R("coinsShort").get("say", ""), (R("coins"), R("coinsShort")))
check("  coins: 2 — two of three is enough", R("coinsGoal").get("solved") is True and "collected 2 coins" in R("coinsGoal").get("say", ""), R("coinsGoal"))
check("has_key() before and after; a locked door is a door, not a wall; the key is used up opening it",
      R("asks").get("printed") == "False\nTrue\nTrue False\nFalse\n" and R("asks").get("solved") is True, R("asks"))
check("a shut gate is a wall to is_wall( ), an open one isn't", R("gateWall").get("printed") == "True\nFalse\n" and R("gateWall").get("solved") is True, R("gateWall"))
check("JavaScript: robot.pickUp(), robot.hasKey(), robot.coins() and the gate, the same",
      R("jsKey").get("solved") is True and R("jsKey").get("printed") == "true\n" and R("jsCoins").get("solved") is True
      and "robot.pickUp()" in R("jsLocked").get("say", ""), (R("jsKey"), R("jsCoins"), R("jsLocked")))
bad = rb.get("bad") or [None, None, None]
check("refused: a gate with no switch, more locked doors than keys, keys on an ask: puzzle",
      "no switch" in (bad[0] or "") and "each locked door takes a key" in (bad[1] or "") and "lamps, doors or a flag" in (bad[2] or ""), bad)

# ------------------------------------------- the click kinds (no code)
CLICK_NODE = r"""
global.window = {}; global.location = { pathname: "/x" };
require(process.argv[1]);
const P = window.IDEPuzzle, out = {};
const bad = (t) => { try { P._parse(t); return null; } catch (e) { return e.message; } };
const st = P._parse("match: steps\ntarget:\nShut down\nUnplug\nGround yourself\nextra:\nLick the pins");
const S = (xs) => P._judgeOrder(st, xs.map(t => ({ text: t, indent: 0, extra: t === "Lick the pins" })));
out.steps = [S(["Shut down", "Unplug", "Ground yourself"]), S(["Unplug", "Shut down"]), S(["Shut down", "Lick the pins"]), S(["Shut down"]), S([])].map(v => v.say);
const home = P._parse("match: home\nrules: 2\nactions: alarm on\ntarget:\n7:00 motion = yes -> lights on\n14:00 temperature = 88 -> fan on\n18:00 temperature = 72 -> nothing");
const R = (rs) => P._judgeHome(home, rs.map(r => ({ sensor: r[0], test: r[1], value: r[2], action: r[3] })));
out.home = {
  right: R([["motion", "is", "YES", "lights on"], ["temperature", "is above", "80", "fan on"]]),
  low: R([["motion", "is", "yes", "lights on"], ["temperature", "is above", "70", "fan on"]]),
  none: R([["temperature", "is above", "80", "fan on"]]),
  wrongAction: R([["motion", "is", "yes", "alarm on"], ["temperature", "is above", "80", "fan on"]]),
  words: R([["motion", "is", "yes", "lights on"], ["temperature", "is above", "hot", "fan on"]]),
  tooMany: R([["motion", "is", "yes", "lights on"], ["temperature", "is above", "80", "fan on"], ["motion", "is", "no", "alarm on"]]),
  empty: R([["", "is", "", ""]]),
};
out.homeActions = home.actions;
out.bits = { rounds: P._bitRounds(P._parse('match: bits\ntarget: 13, "A", 255')), four: bad("match: bits\nbits: 4\ntarget: 16") };
P._rand = (() => { let x = 3; return () => { x = (x * 16807) % 2147483647; return x / 2147483647; }; })();
out.bitsRandom = P._bitRounds(P._parse("match: bits\nrandom: 3\ntarget: {1-255}")).map(r => r.n);
out.refused = ["match: steps\ntarget:\na\nb", "match: label\ntarget:\n1, 2 -> a\n3, 4 -> b", "match: label\nimage: x.png\ntarget:\n120, 4 -> a\n3, 4 -> b",
  "match: label\ntext: a | b\ntarget:\nc -> x\na -> y", "match: sort\ntarget:\na -> X\nb -> Y\nc -> X", "match: sort\nbins: X, Y\ntarget:\na -> X\nb -> Z\nc -> X",
  "match: spot\ntarget:\n<p>fine</p>", "match: bits\ntarget: hello", "match: home\ntarget:\n7:00 motion yes -> lights on\n8:00 motion = no -> nothing",
  "match: sort\nbins: X, Y\ncode: x\ntarget:\na -> X\nb -> Y\nc -> X", "match: label\ntext: a | b\nrandom: 2\ntarget:\na -> x\nb -> y",
  "cards: yes\nask: Which way?\nR G", "cards: yes\nlang: js\nR G",
  "match: blanks\ntarget:\nprint(\"hi\")", "match: blanks\ntarget:\nx [[=]] 3\nextra:\n=", "match: blanks\ntarget:\nx [[ | ]] 3",
  "match: blanks\ncode: x\ntarget:\nx [[=]] 3", "match: sort\nbins: X, Y\ntarget:\na -> X\nb -> Y\nc -> X\nextra:\nd"].map(bad);
{
  const b = P._parse('match: blanks\ntarget:\n\nif day [[==|is]] "fri"[[:]]\n    print(day)\n\nextra:\n=\n;\n');
  out.blanks = { lines: b.blankLines.length, blanks: b.blanks.map(x => x.ok), extra: b.extraTiles, lang: b.blankLang,
    js: P._parse("match: blanks\nlang: js\ntarget:\nlet x [[=]] 3;").blankLang, html: P._parse("match: blanks\ntarget:\n<[[h1]]>Hi</h1>").blankLang,
    grid: P._parse("match: blanks\ntarget:\ngrid = [ [1, 2], [3, [[4]]] ]").blanks.map(x => x.ok) };
}
out.accepted = ["match: spot\nimage: a.png\ntarget:\n10, 20 -> x\n30, 40, 12 -> y", "match: label\ntext: https:// | ex.com\ntarget:\nhttps:// -> protocol\nex.com -> domain",
  "cards: yes\nmax lines: 4\nR . G"].map(bad);
console.log(JSON.stringify(out));
"""
cr = subprocess.run(["node", "-e", CLICK_NODE, os.path.join(ROOT, "static", "puzzle.js")], capture_output=True, text=True, timeout=60)
try:
    cn = json.loads(cr.stdout.strip().splitlines()[-1])
except (ValueError, IndexError):
    cn = {"error": cr.stdout[-300:] + cr.stderr[-500:]}
print("The click kinds (no code)")
check("the node run finished", "error" not in cn, cn.get("error"))
st = cn.get("steps") or [""] * 5
check("steps: in order solved; a step out of place, one that doesn't belong, steps still to place, none: each said in steps' words",
      st[0].startswith("🪜 Solved") and "Step 1, “Unplug”, is in the wrong place." in st[1] and "isn't one of the steps" in st[2]
      and "There are 2 more steps to place." in st[3] and "Click the steps" in st[4], st)
H = cn.get("home") or {}
hs = lambda k: (H.get(k) or {}).get("say", "")
check("home: the right rules solve the day (a word reading any case)", (H.get("right") or {}).get("solved") is True, hs("right"))
check("  above 70 sets the fan off at 72 too: the time, the reading, and that nothing should happen",
      "At 18:00, temperature was 72: your rules made the house do fan on. Nothing should happen then." in hs("low") and "(2 of 3 right.)" in hs("low"), hs("low"))
check("  no rule for motion: nothing happened, and what should", "At 7:00, motion was yes: nothing happened. The house should do lights on." in hs("none"), hs("none"))
check("  the wrong action: what it did, and what it should do only", "made the house do alarm on. It should do lights on only." in hs("wrongAction"), hs("wrongAction"))
check("  above a word: is above / is below compare numbers", "compares numbers, and “hot” isn't one" in hs("words"), hs("words"))
check("  rules: 2 — a third rule is too many", "allows 2 rules, and you made 3" in hs("tooMany"), hs("tooMany"))
check("  no rule at all: how to make one", "Make a rule" in hs("empty"), hs("empty"))
check("  actions: adds an action that's never right to the choices", cn.get("homeActions") == ["lights on", "fan on", "alarm on"], cn.get("homeActions"))
B = cn.get("bits") or {}
check("bits: rounds — numbers, a letter in quotes as its code, 255; 16 on 4 switches refused",
      [r.get("n") for r in B.get("rounds") or []] == [13, 65, 255] and (B.get("rounds") or [{}, {}])[1].get("letter") == "A"
      and "0 to 15" in (B.get("four") or ""), B)
check("  random: 3 with {1-255} — three numbers in range", len(cn.get("bitsRandom") or []) == 3 and all(1 <= n <= 255 for n in cn.get("bitsRandom") or []), cn.get("bitsRandom"))
rf = cn.get("refused") or []
names = ["steps with two", "label with no image or text", "a spot off the picture", "a text label not among the pieces", "sort with no bins",
         "a card for a bin that isn't there", "spot with no data-flaw", "bits target a word", "home event without =", "code: on a sort",
         "random: on a label", "cards on an ask:", "cards with lang: js",
         "blanks with no [[ ]]", "a blanks extra: that's also a right answer", "an empty blank", "code: on a blanks", "extra: on a sort"]
for i, nm in enumerate(names):
    check("refused, saying why: " + nm, i < len(rf) and rf[i], rf[i] if i < len(rf) else "missing")
BL = cn.get("blanks") or {}
check("blanks: lines kept (blank lines at the ends dropped), each blank's answers (| means either), extra: tiles, the code's language",
      BL.get("lines") == 2 and BL.get("blanks") == [["==", "is"], [":"]] and BL.get("extra") == ["=", ";"] and BL.get("lang") == "py"
      and BL.get("js") == "js" and BL.get("html") == "html", BL)
check("  a list of lists written with spaces is code, not a blank; [[4]] inside it is", BL.get("grid") == [["4"]], BL.get("grid"))
check("and read: spot on a picture (with a radius), a text label, cards with max lines:", cn.get("accepted") and not any(cn["accepted"]), cn.get("accepted"))

# A sort card in `backticks` is code: shown in the code font, its backticks off.
SC = subprocess.run(["node", "-e", "global.window={};global.location={pathname:'/x'};require(process.argv[1]);"
                     "const p=window.IDEPuzzle._parse(\"match: sort\\nbins: Runs, Error\\ntarget:\\n`msg = 'It\\u2019s'` -> Error\\nkeyboard -> Runs\\n`a = 1` -> Runs\");"
                     "process.stdout.write(JSON.stringify(p.cards))", os.path.join(ROOT, "static", "puzzle.js")],
                    capture_output=True, text=True)
try:
    sc = json.loads(SC.stdout)
except ValueError:
    sc = SC.stderr[-300:]
check("sort: a card in `backticks` is code (the code font), shown without its backticks; a plain card isn't",
      isinstance(sc, list) and [c.get("code") for c in sc] == [True, False, True]
      and sc[0].get("text") == "msg = 'It\u2019s'" and sc[2].get("text") == "a = 1", sc)

# An order puzzle's built program is run only when it's Python: Day 4A's JavaScript
# lines (no lang:) were run as Python, and a SyntaxError sat under "Solved!".
ORDER_CASES = [["x = 1\nprint(x)", "x = 1\nprint(x)\n"],
               ["x = 1", "for n in range(3):\n    print(n)\n"],
               ["x = 1", 'const b = document.getElementById("b");\nfunction ring() {\n    console.log("Ding!");\n}\n'],
               ["x = 1", 'b.addEventListener("click", ring);\n'],
               ["lang: js\nx = 1", "x = 1\n"]]
OR = subprocess.run(["node", "-e", "global.window={};global.location={pathname:'/x'};require(process.argv[1]);"
                     "const P=window.IDEPuzzle;process.stdout.write(JSON.stringify(JSON.parse(process.argv[2]).map(function (c) {"
                     "var head = c[0].indexOf('lang:') === 0 ? c[0].split('\\n')[0] + '\\n' : '';"
                     "return P._orderRuns(P._parse('match: order\\n' + head + 'target:\\nx = 1\\nprint(x)'), c[1]); })))",
                     os.path.join(ROOT, "static", "puzzle.js"), json.dumps(ORDER_CASES)], capture_output=True, text=True)
try:
    orr = json.loads(OR.stdout)
except ValueError:
    orr = OR.stderr[-300:]
check("order: Python lines are run once in order; JavaScript lines (by their look, or lang: js) never are",
      orr == [True, True, False, False, False], orr)

failed = results.count(False)
print("\n%s (%d checks, %d failed)" % ("ALL PASSED" if not failed else "SOME FAILED", len(results), failed))
sys.exit(1 if failed else 0)
