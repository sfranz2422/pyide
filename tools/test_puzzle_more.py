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
const { execFileSync } = require("child_process");
const P = window.IDEPuzzle, out = {};
// A seeded draw, so a run is the same every time (Math.random otherwise).
let seed = 7;
P._rand = () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };
function run(block, code) {
  const p = P._parse(block), plug = P._plugs[p.match], cases = plug.cases(p);
  let text = "", error = "";
  try { text = execFileSync(process.argv[2], ["-c", P._plugProgram(code, p.solution, cases, plug.py)], { encoding: "utf8", timeout: 60000 }); }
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

print("Reading the blocks")
labels = ["a scale with no target", "a scale row without ->", "true in lower case", "letters with no word",
          "letters: a target for each word", "letters drawn with no solution", "a street with no houses",
          "a street with no target", "a stream with no watch:", "a stream's target missing a watched variable",
          "a tank with no size", "a tank random with one size", "a tank with a solution", "a kitchen with no orders",
          "an order foods: lacks", "random: on hit the target", "random: on a train", "a random conveyor with no solution",
          "a random conveyor with no bins:", "? on an ask: puzzle", "random: 9", "watch: on a street", "given: on a scale",
          "random: on a grid", "random: on a chart"]
ref = n.get("refused") or []
for i, lab in enumerate(labels):
    check("refused, saying why: " + lab, i < len(ref) and ref[i], ref[i] if i < len(ref) else "missing")
check("and read: ? squares, a random robot board, a kitchen with define:, the old conveyor",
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

failed = results.count(False)
print("\n%s (%d checks, %d failed)" % ("ALL PASSED" if not failed else "SOME FAILED", len(results), failed))
sys.exit(1 if failed else 0)
