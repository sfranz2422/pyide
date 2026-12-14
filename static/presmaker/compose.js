/* PresMaker — the markdown it writes, and the markdown it takes apart.
 *
 * Everything here is plain text in, plain text out, with no page, so
 * tools/test_compose.mjs can run it in node against the IDEs' own readers
 * (notes.js's parseQuiz and slides(), autograde.js's parse). That is the
 * whole point of this file: a question PresMaker writes is only right if
 * PyIDE reads it back as the same question, and the only way to know that
 * is to ask PyIDE's code.
 */
(function (root) {
  "use strict";

  // The same fence notes.js and autograde.js look for.
  var FENCE = /^ {0,3}(`{3,}|~{3,})(.*)$/;
  var THEME_LINE = /^[ \t]*theme[ \t]*:[ \t]*([a-z]+)[ \t]*$/i;
  // notes.js's: the words `animate:` takes, and how each plays, and the
  // speed that may follow (or stand alone, meaning words).
  var ANIMATE_LINE = /^[ \t]*animate[ \t]*:[ \t]*([a-z]+)(?:[ \t]+([a-z]+))?[ \t]*$/i;
  var SPEED_NAMES = { slow: 1, normal: 1, fast: 1 };
  // notes.js's `locked:` line: hold a slide with tests until they pass (in the IDEs).
  var LOCKED_LINE = /^[ \t]*locked[ \t]*:[ \t]*(yes|no|on|off|true|false)[ \t]*$/i;
  // notes.js's `quiz:` line: students are never told how a check or an answer went.
  var QUIZ_LINE = /^[ \t]*quiz[ \t]*:[ \t]*(yes|no|on|off|true|false)[ \t]*$/i;
  function readAnimate(line) {
    var a = line.match(ANIMATE_LINE);
    if (!a) return null;
    var first = a[1].toLowerCase(), second = (a[2] || "").toLowerCase();
    if (SPEED_NAMES[first] && !second) return { animate: "words", speed: first };
    if (!ANIMATIONS[first] || (second && !SPEED_NAMES[second])) return null;
    return { animate: ANIMATIONS[first], speed: second || "normal" };
  }
  var ANIMATIONS = { words: "words", word: "words", reveal: "words", on: "words", yes: "words", "true": "words",
                     type: "type", typewriter: "type", typing: "type" };

  function lines(md) { return String(md || "").replace(/\r\n?/g, "\n").split("\n"); }
  function oneLine(s) { return String(s || "").replace(/\s*\n\s*/g, " ").trim(); }

  /* Every top-level fenced block: {start, end, info}, line numbers from 0,
     end being the closing fence (or the last line, for one never closed —
     markdown runs an unclosed fence to the end of the document too).

     A fence closes on the same character, at least as long, with nothing
     after it. That last part is CommonMark's rule and autograde.js's, and
     it matters here: a quiz block's prompt may hold ~~~python and ~~~, and
     only a bare ``` of three or more ends the question. */
  function fences(md) {
    var ls = lines(md), out = [], i = 0;
    while (i < ls.length) {
      var f = FENCE.exec(ls[i]);
      if (!f) { i++; continue; }
      var mark = f[1], start = i, end = ls.length - 1;
      for (i = i + 1; i < ls.length; i++) {
        var g = FENCE.exec(ls[i]);
        if (g && g[1][0] === mark[0] && g[1].length >= mark.length && !g[2].trim()) { end = i; break; }
      }
      out.push({ start: start, end: end, info: f[2].trim().split(/\s+/)[0].toLowerCase() });
      i = end + 1;
    }
    return out;
  }

  /* The block around a line, if it is a ```quiz or ```tests: so the editor
     can open a question for editing when the cursor is inside one. */
  function blockAt(md, line) {
    var hit = null;
    fences(md).forEach(function (b) {
      if (line >= b.start && line <= b.end && (b.info === "quiz" || b.info === "tests")) hit = b;
    });
    if (!hit) return null;
    var ls = lines(md);
    var closed = FENCE.test(ls[hit.end]) && hit.end > hit.start;
    hit.body = ls.slice(hit.start + 1, closed ? hit.end : hit.end + 1).join("\n");
    return hit;
  }

  /* The notes without their questions and/or tests, for a display-only
     copy. Blank lines left where a block was are squeezed to one, so a
     slide that was "text, question, text" doesn't gain a hole.

     A slide that held nothing but its heading and what was taken out goes
     too, with its `---`: "Check your understanding" over an empty slide is
     a slide that only says something was removed. A slide that was only
     ever a heading (a section title) is kept — nothing was taken from it. */
  function strip(md, what) {
    what = what || {};
    var drop = {};
    if (what.questions) drop.quiz = true;
    if (what.tests) drop.tests = true;
    var ls = lines(md), cut = {};
    fences(md).forEach(function (b) {
      if (drop[b.info]) for (var i = b.start; i <= b.end; i++) cut[i] = true;
    });
    // The slides, by line, with the `---` that starts each (none for the first).
    var slides = [{ rule: -1, from: 0, lost: false }], fence = null;
    ls.forEach(function (ln, i) {
      var f = ln.match(/^ {0,3}(`{3,}|~{3,})/);
      if (f) {
        if (fence === null) fence = f[1];
        else if (f[1].charAt(0) === fence.charAt(0) && f[1].length >= fence.length) fence = null;
      } else if (fence === null && /^ {0,3}-{3,}\s*$/.test(ln)) {
        slides.push({ rule: i, from: i + 1, lost: false });
      }
      if (cut[i]) slides[slides.length - 1].lost = true;
    });
    // The header lines (theme:, animate:) are on the first slide's lines but belong to the deck.
    var head = {};
    header(md).lines.forEach(function (i) { head[i] = true; });
    if (slides.length > 1) {
      slides.forEach(function (s, k) {
        var to = k + 1 < slides.length ? slides[k + 1].rule : ls.length;
        var left = [];
        for (var i = s.from; i < to; i++) if (!cut[i] && !head[i] && ls[i].trim()) left.push(ls[i]);
        var bare = left.every(function (l) { return /^ {0,3}#{1,6}\s/.test(l); });
        if (!s.lost || !bare) return;
        for (var j = s.from; j < to; j++) if (!head[j]) cut[j] = true;
        // Its own `---` goes with it; the first slide has none, so the
        // one after it goes instead.
        if (s.rule >= 0) cut[s.rule] = true;
        else if (slides[1]) cut[slides[1].rule] = true;
      });
    }
    var out = ls.filter(function (_, i) { return !cut[i]; }).join("\n");
    return out.replace(/\n{3,}/g, "\n\n");
  }

  // ------------------------------------------------------------- header
  /* The notes' header lines as notes.js's takeHeader reads them: `theme:`,
     `animate:`, `locked:` and `quiz:`, the first lines with anything on them, in
     either order. {theme, animate, themeLine, animateLine, lines, end}: the
     names written, the lines themselves as written, their numbers, and the
     line the rest starts on.

     `known` (the theme names notes.js has) makes a theme it doesn't know
     stop the header, as it does in the IDEs, where it stays on the slide as
     text. Without it any name counts — the editor needs to tell "no theme"
     from "a theme the IDEs don't have". */
  function header(md, known) {
    var ls = lines(md), i = 0;
    var out = { theme: "", animate: "", speed: "", locked: false, quiz: false,
                themeLine: "", animateLine: "", lockedLine: "", quizLine: "", lines: [], end: 0 };
    for (var k = 0; k < 4; k++) {
      while (i < ls.length && !ls[i].trim()) i++;
      if (i >= ls.length) break;
      var t = ls[i].match(THEME_LINE), a = readAnimate(ls[i]), l = ls[i].match(LOCKED_LINE), z = ls[i].match(QUIZ_LINE);
      if (t && !out.themeLine && (!known || known.indexOf(t[1].toLowerCase()) >= 0)) {
        out.theme = t[1].toLowerCase();
        out.themeLine = ls[i].trim();
      } else if (a && !out.animateLine) {
        out.animate = a.animate;
        out.speed = a.speed;
        out.animateLine = ls[i].trim();
      } else if (l && !out.lockedLine) {
        out.locked = /^(yes|on|true)$/i.test(l[1]);
        out.lockedLine = ls[i].trim();
      } else if (z && !out.quizLine) {
        out.quiz = /^(yes|on|true)$/i.test(z[1]);
        out.quizLine = ls[i].trim();
      } else break;
      out.lines.push(i);
      out.end = ++i;
    }
    return out;
  }

  /* The notes with the header made of these lines, theme first; the rest
     untouched. Blank lines before the header go with it, as takeHeader
     takes them. */
  function withHeader(md, themeLine, animateLine, lockedLine, quizLine) {
    var h = header(md);
    var body = h.lines.length ? lines(md).slice(h.end).join("\n") : String(md || "");
    var top = [themeLine, animateLine, lockedLine === undefined ? h.lockedLine : lockedLine,
               quizLine === undefined ? h.quizLine : quizLine].filter(function (l) { return l; });
    return top.length ? top.join("\n") + "\n" + body : body;
  }

  /* The theme line's name, known or not ("" for none). */
  function themeOf(md) { return header(md).theme; }

  /* The notes with their theme line set to `name`, or taken out for "".
     An `animate:` line stays. */
  function setTheme(md, name) {
    return withHeader(md, name ? "theme: " + name : "", header(md).animateLine);
  }

  /* How the notes play: "words", "type", or "" (shown whole). */
  function animateOf(md) { return header(md).animate; }

  /* The notes with their `animate:` line set to `how` ("words" / "type"),
     or taken out for "". The theme line stays, first. */
  function setAnimate(md, how) {
    return withHeader(md, header(md).themeLine, how ? "animate: " + how : "");
  }

  /* Whether the IDEs hold each slide with tests until they pass (`locked: yes`). */
  function lockedOf(md) { return header(md).locked; }

  /* The notes with `locked: yes`, or without the line (on false). The theme
     and animate lines stay, in front of it. */
  function setLocked(md, on) {
    var h = header(md);
    return withHeader(md, h.themeLine, h.animateLine, on ? "locked: yes" : "");
  }

  /* Whether the notes are a quiz (`quiz: yes`): in the IDEs students are
     never told if a question or a check was right; their teacher sees it all. */
  function quizOf(md) { return header(md).quiz; }

  /* The notes with `quiz: yes`, or without the line (on false). The other
     header lines stay, in front of it. */
  function setQuiz(md, on) {
    var h = header(md);
    return withHeader(md, h.themeLine, h.animateLine, h.lockedLine, on ? "quiz: yes" : "");
  }

  /* v11 levels (PyIDE, Nov 2026): the exercise and the challenge written
     three times, in :::level boxes, each level with its own values and its
     own tests ("or they will just copy from a neighbor"). The teacher sets
     each student's level in the IDE's gradebook; students never choose or
     see it, so there's no choice slide. The examples are real, so the tests
     can pass. */
  /* Insert's level blocks, written as v16 lessons are (~/markdownNotes
     CLAUDE.md §3): each level its own values and tests; an Easy or Medium
     box says "copy this" (it has Copy to editor) with its numbered "What
     goes in the blanks" ABOVE the code; Master is the job in words. The
     warm-up is levelled too (v15): ```tests exercise <level>, as the
     exercise's are. */
  var LEVEL_SNIPPETS = {
    "level-warmup": [
      "## ✏ Warm-Up", "", "One line on what the warm-up practises.", "",
      ":::level easy", ":::pop", "✏ **Your turn:** copy this into `main.py` and fill in every `_____`.", ":::", "", "^", "",
      "What goes in the blanks:", "", "1. the words `Good morning!`", "",
      "```python", "print(\"_____\")", "```", "",
      "**Expected output:**", "", "```text", "Good morning!", "```", "",
      "```tests exercise easy", "prints Good morning!", "hint: The blank is the words to print, inside the quotes.", "hint: Type Good morning! between the quotes.", "code: print(\"Good morning!\")", "```", ":::end", "",
      ":::level medium", ":::pop", "✏ **Your turn:** copy this into `main.py` and fill in every `_____`.", ":::", "", "^", "",
      "What goes in the blanks:", "", "1. the string `See you soon!`", "",
      "```python", "print(_____)", "```", "",
      "**Expected output:**", "", "```text", "See you soon!", "```", "",
      "```tests exercise medium", "prints See you soon!", "hint: The blank is a string: words in quotes.", "hint: \"See you soon!\" goes inside print( ).", "code: print(\"See you soon!\")", "```", ":::end", "",
      ":::level master", ":::pop", "✏ **Your turn:** write this yourself in `main.py`.", ":::", "", "^", "",
      "Print `Have a great day!`", "",
      "**Expected output:**", "", "```text", "Have a great day!", "```", "",
      "```tests exercise master", "prints Have a great day!", "hint: One print( ) with the words in quotes.", "hint: print(\"Have a great day!\")", "code: print(\"Have a great day!\")", "```", ":::end"].join("\n"),
    "level-exercise": [
      ":::level easy", ":::pop", "✏ **Your turn:** copy this into `main.py` and fill in every `_____`.", ":::", "", "^", "",
      "What goes in the blanks:", "", "1. the name, in the f-string's curly brackets: `name`", "",
      "```python", "name = input(\"Name? \")", "print(f\"Hello, {_____}!\")", "```", "",
      "**Expected output** (type `Ava`):", "", "```text", "Name? Ava", "Hello, Ava!", "```", "",
      "```tests exercise easy", "input Ava -> prints Hello, Ava!", "```", ":::end",
      ":::level medium", ":::pop", "✏ **Your turn:** copy this into `main.py` and fill in every `_____`.", ":::", "", "^", "",
      "What goes in the blanks:", "", "1. a whole line that asks `Pet? ` and keeps the answer in `pet`", "2. an f-string: `Good dog, ` then the pet, then `!`", "",
      "```python", "pet = _____", "print(_____)", "```", "",
      "**Expected output** (type `Rex`):", "", "```text", "Pet? Rex", "Good dog, Rex!", "```", "",
      "```tests exercise medium", "input Rex -> prints Good dog, Rex!", "```", ":::end",
      ":::level master", ":::pop", "✏ **Your turn:** write this program yourself in `main.py`.", ":::", "",
      "Ask `City? ` and print `Welcome to` the city, with a `!`.", "",
      "**Expected output** (type `Erie`):", "", "```text", "City? Erie", "Welcome to Erie!", "```", "",
      "```tests exercise master", "input Erie -> prints Welcome to Erie!", "```", ":::end"].join("\n"),
    "level-challenge": [
      "## ★ Challenge", "",
      "A bonus: pass it for a bonus point and XP. Nothing is lost if you skip it.", "",
      ":::level challenge easy", ":::pop", "★ **Challenge:** at the end of `main.py`, copy this and fill in every `_____`.", ":::", "",
      "What goes in the blanks:", "", "1. the word `team`", "",
      "```python", "print(\"Go _____!\")", "```", "",
      "```tests bonus easy", "prints Go team!", "```", ":::end",
      ":::level challenge medium", ":::pop", "★ **Challenge:** at the end of `main.py`, copy this and fill in every `_____`.", ":::", "",
      "What goes in the blanks:", "", "1. the string `Go Mohawk!`", "",
      "```python", "print(_____)", "```", "",
      "```tests bonus medium", "prints Go Mohawk!", "```", ":::end",
      ":::level challenge master", "Print `Go Warriors!` three times, on one line, with spaces between.", "",
      "```tests bonus master", "prints Go Warriors! Go Warriors! Go Warriors!", "```", ":::end"].join("\n")
  };

  /* Insert's puzzles (PyIDE's puzzle.js; v16 lessons have at least two):
     each a whole slide, as a v16 lesson writes one — a heading, one line,
     the popped "Your turn", the block, then the popped line on what it
     showed. Offered by the tutorial's IDE (PUZZLE_KINDS). */
  function puzzleSlide(title, intro, turn, block, after) {
    return ["## " + title, "", intro, "", "...", "", ":::pop", turn, ":::", "", "^", "", block, "", "...", "", ":::pop", after, ":::"].join("\n");
  }
  var PUZZLE_SNIPPETS = {
    "puzzle-robot": puzzleSlide("🤖 Puzzle — A Long Walk", "The robot does what the program tells it: `robot.right()`, `robot.down(2)`.",
      "✏ **Your turn:** get the robot to the 💎 in **2 lines** or fewer. Press **▶ Run**.",
      "```puzzle\nmax lines: 2\nhint: The robot needs 6 steps right. What repeats a line?\nhint: A for loop with range(6), and robot.right() indented under it\nR . . . . . G\n```", "✓ A loop did the same line again and again."),
    "puzzle-ask": puzzleSlide("🤖 Puzzle — Steer the Robot", "Your program asks `Which way? `, and you answer: `right`, `left`, `up` or `down`.",
      "✏ **Your turn:** ask `Which way? ` once for every step to the 💎. Press **▶ Run** and answer each question.",
      "```puzzle\nask: Which way?\nR . G\n```", "✓ One `input()` is one question, and one step."),
    "puzzle-chart": puzzleSlide("📊 Puzzle — Match the Bars", "Make your chart match the target.",
      "📊 **Your turn:** fill in the `_____`s from the target, then press **▶ Run**.",
      "```puzzle\nchart: bar\ntarget: Mon 3, Tue 5, Wed 2\ncode: import pandas as pd\ncode: import matplotlib.pyplot as plt\n" +
      "code: df = pd.DataFrame({\"day\": [\"Mon\", \"Tue\", \"Wed\"], \"shows\": [_____, _____, _____]})\ncode: plt.bar(df[\"day\"], df[\"shows\"])\ncode: plt.show()\n```",
      "✓ One bar for each row: the first column named the bars, the second set how tall."),
    "puzzle-objects": puzzleSlide("🧩 Puzzle — Make the Object", "The class is in the box. Make objects from it until yours match the target.",
      "✏ **Your turn:** under the class, make `rex` so it matches the target. Press **▶ Run**.",
      "```puzzle\nmatch: objects\ncode: class Pet:\ncode:     def __init__(self, name, kind):\ncode:         self.name = name\ncode:         self.kind = kind\ncode:\ntarget:\nrex = Pet(name=\"Rex\", kind=\"dog\")\n```",
      "✓ The object holds what `__init__` saved in it."),
    "puzzle-data": puzzleSlide("📦 Puzzle — Make the Table", "Lists become a table: each list is a column.",
      "🧩 **Your turn:** fill in the `_____`s so your table matches the target. Press **▶ Run**.",
      "```puzzle\nmatch: data\ncode: import pandas as pd\ncode: snacks = pd.DataFrame({\"snack\": [\"Popcorn\", _____], \"sold\": [12, _____]})\ntarget:\nsnacks =\n| snack | sold |\n| Popcorn | 12 |\n| Nachos | 7 |\n```",
      "✓ Each list became a column, and each item a row."),
    "puzzle-output": puzzleSlide("🖨️ Puzzle — Match the Printout", "Make your program print exactly what the target shows: every space counts.",
      "✏ **Your turn:** write the program, then press **▶ Run**. It says the first line and character that differ.",
      "```puzzle\nmatch: output\ninput: Ava\ncode: name = input(\"Name? \")\ntarget:\nName? Ava\nHello, Ava!\n-----------\n```",
      "✓ Line for line, character for character."),
    "puzzle-cases": puzzleSlide("✅ Puzzle — Every Case", "One program, every case right: each row turns green when your code gets it.",
      "✏ **Your turn:** write the code, then press **▶ Run**. It says the first case that isn't right yet.",
      "```puzzle\nmatch: cases\ncode: score = int(input(\"Score? \"))\ntarget:\ninput 95 -> prints You passed!\ninput 60 -> prints You passed!\ninput 40 -> prints Try again\n```",
      "✓ Every branch, and the edge, right."),
    "puzzle-order": puzzleSlide("🧩 Puzzle — Put the Lines in Order", "Every line of the program is here, mixed up. One doesn't belong.",
      "✏ **Your turn:** click the lines into order to build the program, then press **▶ Check**.",
      "```puzzle\nmatch: order\ninput: Ava\ntarget:\nname = input(\"Name? \")\nif name == \"Ava\":\n    print(\"Hi, Ava!\")\nelse:\n    print(\"Who are you?\")\nextra:\nif name = \"Ava\":\n```",
      "✓ Every line in its place, and the one that didn't belong left out."),
    "puzzle-grid": puzzleSlide("🎨 Puzzle — Paint the Grid", "Paint squares with `paint(row, col, \"red\")`, counting rows and cols from 0.",
      "✏ **Your turn:** use loops to paint the target picture, then press **▶ Run**.",
      "```puzzle\nmatch: grid\ntarget:\nR R R R\n. B . B\n```",
      "✓ The loops painted every square, so you didn't have to."),
    "puzzle-moves": puzzleSlide("💡 Puzzle — Lights On", "The robot can switch on a lamp (robot.light_on()), open a door (robot.open(\"down\")) and finish on the flag.",
      "✏ **Your turn:** switch on the lamp, open the door and finish on the 🏁, then press **▶ Run**.",
      "```puzzle\nR . L\n# D #\n. . F\n```",
      "✓ Commands run in order, top to bottom — the door had to open before the robot could walk through it."),
    "puzzle-define": puzzleSlide("🪜 Puzzle — Teach the Robot a Move", "The path is stairs: the same two moves again and again.",
      "✏ **Your turn:** make a function `stair()` that moves right, then down. Use it in a loop.",
      "```puzzle\ndefine: stair\nmax lines: 6\nR . # # #\n# . . # #\n# # . . #\n# # # . G\n```",
      "✓ A function gives a group of steps a name, so the program can use them again and again."),
    "puzzle-train": puzzleSlide("🚂 Puzzle — Train Cars", "The train is a list: each car is an item, its index under it.",
      "✏ **Your turn:** change `train` with list methods until it matches the target, then press **▶ Run**.",
      "```puzzle\nmatch: train\nstart: red, blue\ntarget: red, green, blue, yellow\n```",
      "✓ insert puts a car at an index and pushes the rest along; append adds one at the end."),
    "puzzle-lights": puzzleSlide("✨ Puzzle — Light Show", "light(row, col, \"yellow\") turns on a light, clear() turns them all off, and show() is one frame.",
      "✏ **Your turn:** use a loop to make your show match the target, then press **▶ Run**.",
      "```puzzle\nmatch: lights\ntarget:\nY . . .\n\n. Y . .\n\n. . Y .\n\n. . . Y\n```",
      "✓ The loop made every frame: clear, light one more column, show."),
    "puzzle-conveyor": puzzleSlide("📦 Puzzle — The Sorting Line", "Each crate runs your program once, with its color and weight. send(\"left\") drops it in a bin.",
      "✏ **Your turn:** write the if statement that sends every crate to the right bin, then press **▶ Run**.",
      "```puzzle\nmatch: conveyor\nfields: color, weight\ntarget:\nred, 3 -> left\nblue, 7 -> right\nred, 12 -> trash\n```",
      "✓ The heavy check had to come first: an elif is only asked when the if before it was False."),
    "puzzle-launch": puzzleSlide("🎯 Puzzle — Hit the Target", "launch(angle, power) sends the ball flying. Change the numbers until it lands on the target.",
      "✏ **Your turn:** change `angle` and `power`, press **▶ Run**, and read how far off it landed.",
      "```puzzle\nmatch: launch\nwall: 5, 4\ntarget: 12\ncode: angle = 45\ncode: power = 10\ncode: launch(angle, power)\n```",
      "✓ A variable holds a number you can change in one place, and every line that uses it changes with it."),
    "puzzle-keys": puzzleSlide("🔑 Puzzle — Keys and Locked Doors", "robot.pick_up() takes the key it's standing on. robot.open(\"down\") unlocks the door beside it.",
      "✏ **Your turn:** get the key, open the locked door, and reach the gem, then press **▶ Run**.",
      "```puzzle\nR . K\n# # X\nG . .\n```",
      "✓ The order mattered: no key, no door."),
    "puzzle-steps": puzzleSlide("🪜 Puzzle — Steps in Order", "Every step is here, shuffled, and one doesn't belong.",
      "✏ **Your turn:** click the steps into the right order, then press **▶ Check**.",
      "```puzzle\nmatch: steps\ntarget:\nShut down the computer\nUnplug the power cord\nPut on an anti-static wrist strap\nOpen the case\nextra:\nTouch the gold pins to check them\n```",
      "✓ Power off and grounded before the case is open: that order protects you and the parts."),
    "puzzle-label": puzzleSlide("🏷️ Puzzle — Label It", "Each piece has a name. One label belongs nowhere.",
      "✏ **Your turn:** click a label, then the spot it belongs on. Press **▶ Check**.",
      "```puzzle\nmatch: label\ntext: https:// | www.example.com | /shop/cart\ntarget:\nhttps:// -> protocol\nwww.example.com -> domain name\n/shop/cart -> path\nextra:\nIP address\n```",
      "✓ Every web address is built from the same parts, in the same order."),
    "puzzle-blanks": puzzleSlide("🧲 Puzzle — Drag the Pieces", "Every blank needs one piece. Some pieces don't belong.",
      "✏ **Your turn:** drag each piece into its blank (or click a piece, then the blank). Press **▶ Check**.",
      "```puzzle\nmatch: blanks\ntarget:\nday = input(\"Day? \")\n[[if]] day [[==]] \"friday\"[[:]]\n    print(\"Almost the weekend!\")\n[[else]]:\n    print(\"Not yet.\")\nextra:\n=\nelif\n;\n```",
      "✓ `==` asks a question, and every `if` and `else` line ends with a colon."),
    "puzzle-blanks-web": puzzleSlide("🧲 Puzzle — Drag the Pieces", "Every blank needs one piece. Some pieces don't belong.",
      "✏ **Your turn:** drag each piece into its blank (or click a piece, then the blank). Press **▶ Check**.",
      "```puzzle\nmatch: blanks\ntarget:\n<[[h1]]>My Pets</[[h1]]>\n<img [[src]]=\"cat.png\" [[alt]]=\"A gray cat\">\nextra:\nhref\ntitle\n```",
      "✓ A tag opens and closes with the same name, and an image needs its src and its alt."),
    "puzzle-blanks-sql": puzzleSlide("🧲 Puzzle — Drag the Pieces", "Every blank needs one piece. Some pieces don't belong.",
      "✏ **Your turn:** drag each piece into its blank (or click a piece, then the blank). Press **▶ Check**.",
      "```puzzle\nmatch: blanks\ntarget:\n[[SELECT]] name, price\n[[FROM]] snacks\n[[WHERE]] price < 3[[;]]\nextra:\nIF\nTABLE\n```",
      "✓ SELECT the columns, FROM the table, WHERE the rows you want."),
    "puzzle-sort": puzzleSlide("🗂️ Puzzle — Sort Into Bins", "Every card belongs in one bin.",
      "✏ **Your turn:** click a card, then its bin. Press **▶ Check** when every card is sorted.",
      "```puzzle\nmatch: sort\nbins: Input, Output, Storage\ntarget:\nkeyboard -> Input\nmicrophone -> Input\nmonitor -> Output\nprinter -> Output\nSSD -> Storage\nUSB flash drive -> Storage\n```",
      "✓ Input goes in, output comes out, and storage keeps it for later."),
    "puzzle-spot": puzzleSlide("🔍 Puzzle — Spot the Problems", "This page has three problems. Find them all.",
      "✏ **Your turn:** click each thing that's wrong.",
      "```puzzle\nmatch: spot\ntarget:\n<h2 style=\"color:#c8c8c8\" data-flaw=\"Light gray on white is too hard to read.\">Create your account</h2>\n<p><input placeholder=\"Email\"></p>\n<p><input type=\"password\" data-flaw=\"No label: once you type, nothing says what this box is for.\"></p>\n<p><button style=\"font-size:9px;padding:1px 3px\" data-flaw=\"The button is far too small to tap.\">OK</button></p>\n```",
      "✓ Each problem makes the page harder to use for somebody."),
    "puzzle-bits": puzzleSlide("💡 Puzzle — Bit Switches", "Each switch is a bit. When it's on, its number counts.",
      "✏ **Your turn:** flip switches until they add up to the number.",
      "```puzzle\nmatch: bits\ntarget: 13, 200, \"A\"\n```",
      "✓ Every number, and every letter, is stored as switches that are on or off."),
    "puzzle-cards": puzzleSlide("🃏 Puzzle — Arrow Cards", "A program is steps in order. Here, each card is one step.",
      "✏ **Your turn:** click cards to build the robot's program, then press **▶ Run**.",
      "```puzzle\ncards: yes\nR . K\n# # X\nG . .\n```",
      "✓ The robot did exactly what the cards said, in order: that's an algorithm."),
    "puzzle-home": puzzleSlide("🏠 Puzzle — Smart-Home Rules", "A smart home reacts to its sensors. Each rule is WHEN … THEN ….",
      "✏ **Your turn:** make rules so the house does the right thing all day, then press **▶ Check**.",
      "```puzzle\nmatch: home\nactions: alarm on\ntarget:\n7:00 motion = yes -> lights on\n9:00 motion = no -> lights off\n14:00 temperature = 88 -> fan on\n18:00 temperature = 72 -> nothing\n```",
      "✓ A sensor notices, a rule decides, and an actuator acts: that's IoT."),
    "puzzle-scale": puzzleSlide("⚖️ Puzzle — Balance Scales", "weigh(age >= 13) puts a comparison on a scale. It says True or False.",
      "✏ **Your turn:** fill in the sign so every scale says what it should, then press **▶ Run**.",
      "```puzzle\nmatch: scale\nfields: age\ncode: weigh(age _____ 13)\ntarget:\n15 -> True\n13 -> True\n12 -> False\n```",
      "✓ >= says True when both sides are the same; > says False."),
    "puzzle-letters": puzzleSlide("🔤 Puzzle — Letter Tiles", "Each letter has an index under it, counting from 0, and a negative one over it.",
      "✏ **Your turn:** make the screen say the target, then press **▶ Run**.",
      "```puzzle\nmatch: letters\nword: OCEAN\ncode: print(word[_____])\ntarget: CEA\n```",
      "✓ A slice stops just before its end number: [1:4] is letters 1, 2 and 3."),
    "puzzle-street": puzzleSlide("🚲 Puzzle — Deliver to the Street", "A loop visits every house in the list. deliver(house) leaves a package.",
      "✏ **Your turn:** deliver only to the houses that ordered one, then press **▶ Run**.",
      "```puzzle\nmatch: street\ngiven: houses = 8, 55, 27, 14, 86, 25\ncode: for house in houses:\ntarget: 8, 14, 86\n```",
      "✓ The loop rode past every house; the if chose which ones got a package."),
    "puzzle-stream": puzzleSlide("🎣 Puzzle — One at a Time", "The items arrive one at a time. Your variables are the signs.",
      "✏ **Your turn:** keep the biggest so far on the sign, then press **▶ Run**.",
      "```puzzle\nmatch: stream\ngiven: fish = 12, 48, 41, 7, 30\nwatch: biggest\ncode: biggest = fish[0]\ntarget: biggest = 48\n```",
      "✓ Starting at the first item means every later one is compared with a real catch."),
    "puzzle-tank": puzzleSlide("🪣 Puzzle — Fill the Tank", "carry() brings one bucket. is_full() says whether the tank is full. The tank is a new size every Run.",
      "✏ **Your turn:** fill every tank to the top without spilling, then press **▶ Run**.",
      "```puzzle\nmatch: tank\nsize: 20-50\nbucket: 3\nrandom: 3\n```",
      "✓ A while loop stops when its question turns False, whatever size the tank is."),
    "puzzle-kitchen": puzzleSlide("🥪 Puzzle — The Kitchen", "add(\"bread\") puts a layer on the plate, bottom first. serve() sends it out.",
      "✏ **Your turn:** make one function that serves every order, then press **▶ Run**.",
      "```puzzle\nmatch: kitchen\ndefine: make_sandwich\nmax lines: 7\ntarget:\nbread, ham, bread\nbread, cheese, bread\n```",
      "✓ The parameter is what changes from order to order; the function is what stays the same."),
    "puzzle-turtle": puzzleSlide("🐢 Puzzle — Match the Drawing", "The turtle draws a line when it moves. Make it draw the target. The grid shows how long each side is.",
      "✏ **Your turn:** fill in the blanks so the turtle draws the square, then press **▶ Run**.",
      "```puzzle\nmatch: turtle\nhint: Count the sides of the target. The loop runs once for each.\nhint: Count the squares along one side to find how far forward goes.\ncode: import turtle\ncode: t = turtle.Turtle()\ncode: for i in range(_____):\ncode:     t.forward(_____)\ncode:     t.left(90)\ntarget:\nimport turtle\nt = turtle.Turtle()\nfor i in range(4):\n    t.forward(100)\n    t.left(90)\n```",
      "✓ One side and one turn, repeated 4 times, is a square."),
    "puzzle-file": puzzleSlide("📝 Puzzle — The Notepad", "The file is a notepad page. \"w\" wipes it, \"a\" adds under what's there, and each fo.write() types onto it.",
      "✏ **Your turn:** add Sam to the team without losing anyone, then press **▶ Run**.",
      "```puzzle\nmatch: file\nfile: team.txt\nhint: The team is already in the file. Which mode keeps them?\nhint: \"a\" adds to the end: with open(\"team.txt\", \"a\") as fo:\ncode: with open(\"team.txt\", \"_____\") as fo:\ncode:     fo.write(\"Sam\\n\")\nstart:\nAva\nBen\ntarget:\nAva\nBen\nSam\n```",
      "✓ \"a\" kept Ava and Ben and wrote Sam under them. \"w\" would have started the file over."),
    "puzzle-boss": puzzleSlide("❔ Boss Level — It Changes Every Run", "Each ? is a gem or nothing, and the boards are new every time you press Run.",
      "✏ **Your turn:** write one program that gets every gem on any board, then press **▶ Run** a few times.",
      "```puzzle\nrandom: 3\nmax lines: 6\nR . . . .\n# ? ? ? ?\n```",
      "✓ The robot looked before it moved, so the program works on boards it has never seen."),
    "puzzle-trace": puzzleSlide("🔍 Puzzle — Trace It", "Follow the program one step at a time.",
      "✏ **Your turn:** fill in what `n` and `total` hold each time the marked line has run. Press **▶ Check**.",
      "```puzzle\nmatch: trace\nwatch: n, total\nafter: 3\ntarget:\ntotal = 0\nfor n in [2, 5, 3]:\n    total = total + n\nprint(total)\n```",
      "✓ Each time round, total took what it held and added n."),
    "puzzle-js": puzzleSlide("🤖 Puzzle — Only `<script>` Runs", "The robot reads the page's JavaScript: only what's inside `<script>`.",
      "✏ **Your turn:** add a `<script>` with `robot.right(3);` in it. Press **▶ Run**.",
      "```puzzle\nlang: js\ncode: <h1>Robot Run</h1>\nR . . G\n```", "✓ Only what's inside `<script>` ran."),
    "puzzle-page": puzzleSlide("🖼️ Puzzle — Match the Page", "Make your page look like the target.",
      "✏ **Your turn:** write the HTML and CSS, then press **▶ Run**. It says what's still different.",
      "```puzzle\nmatch: page\ncode: <h1>Menu</h1>\ntarget:\n<h1 style=\"color: firebrick\">Menu</h1>\n<ul><li>Tea</li><li>Cake</li></ul>\n```",
      "✓ Same elements, same words, same styles."),
    "puzzle-sql": puzzleSlide("🗃️ Puzzle — Match the Result", "Write the query whose result matches the target.",
      "✏ **Your turn:** look at the tables, write your query, then press **▶ Run**.",
      "```puzzle\nmatch: sql\nsetup:\nCREATE TABLE snacks (name TEXT, price INTEGER);\nINSERT INTO snacks VALUES ('Popcorn', 3), ('Nachos', 5), ('Pretzel', 2);\ntarget:\nname | price\nNachos | 5\nPopcorn | 3\n```",
      "✓ The rows and their order are the target's."),
    "puzzle-php": puzzleSlide("🖼️ Puzzle — Match the PHP Page", "Your PHP makes a page. Make it match the target.",
      "✏ **Your turn:** write the page with PHP in it, then press **▶ Run**.",
      "```puzzle\nmatch: php\ncode: <h1><?php echo \"Menu\"; ?></h1>\ntarget:\n<h1>Menu</h1>\n<p>3 items</p>\n```",
      "✓ The page your PHP printed is the target.")
  };
  // Which puzzles fit which IDE's tutorials (bridge.js PM_SERVER.ide); the Mac app has them all.
  var PUZZLE_KINDS = {
    pyide: ["puzzle-robot", "puzzle-ask", "puzzle-chart", "puzzle-objects", "puzzle-data", "puzzle-output", "puzzle-cases", "puzzle-order", "puzzle-grid", "puzzle-trace", "puzzle-moves", "puzzle-keys", "puzzle-define", "puzzle-train", "puzzle-lights", "puzzle-conveyor", "puzzle-launch", "puzzle-scale", "puzzle-letters", "puzzle-street", "puzzle-stream", "puzzle-tank", "puzzle-kitchen", "puzzle-file", "puzzle-turtle", "puzzle-boss", "puzzle-blanks", "puzzle-steps", "puzzle-label", "puzzle-sort", "puzzle-spot", "puzzle-bits", "puzzle-cards", "puzzle-home"],
    // The click kinds run nothing, so every IDE's tutorials (and lessons) can have them.
    webide: ["puzzle-js", "puzzle-page", "puzzle-blanks-web", "puzzle-steps", "puzzle-label", "puzzle-sort", "puzzle-spot", "puzzle-bits", "puzzle-cards", "puzzle-home"],
    flaskide: ["puzzle-sql", "puzzle-php", "puzzle-page", "puzzle-blanks-sql", "puzzle-steps", "puzzle-label", "puzzle-sort", "puzzle-spot", "puzzle-bits", "puzzle-cards", "puzzle-home"]
  };

  // ------------------------------------------------------------- slides
  /* Which slide line `at` (from 0) is on, counted exactly as notes.js's
     slides() counts: the header lines come off the top, each `---` outside
     fenced code ends a slide, and empty slides are dropped. A cursor on an
     empty one (two `---` in a row) shows the slide after it.

     {index, count}: count is 0 for notes that are not slides — no `---`,
     or only one slide with text, which the viewer shows whole. */
  function slideAt(md, at, known) {
    var ls = lines(md);
    var first = header(md, known).end;
    var chunk = 0, fence = null, cuts = 0, chunkOf = [], text = [""];
    for (var i = first; i < ls.length; i++) {
      var ln = ls[i], f = ln.match(/^ {0,3}(`{3,}|~{3,})/);
      if (f) {
        if (fence === null) fence = f[1];
        else if (f[1].charAt(0) === fence.charAt(0) && f[1].length >= fence.length) fence = null;
      } else if (fence === null && /^ {0,3}-{3,}\s*$/.test(ln)) {
        chunk++; cuts++; text.push("");
        chunkOf[i] = chunk;            // the rule starts the slide after it
        continue;
      }
      chunkOf[i] = chunk;
      text[chunk] += ln.trim();
    }
    var number = [], n = 0;
    text.forEach(function (t, c) { number[c] = t ? n++ : -1; });
    if (!cuts || n < 2) return { index: 0, count: 0 };
    var c = at < first ? 0 : (chunkOf[Math.min(at, ls.length - 1)] || 0);
    while (c < text.length && number[c] < 0) c++;
    if (c >= text.length) c = text.length - 1;
    while (c > 0 && number[c] < 0) c--;
    return { index: Math.max(0, number[c]), count: n };
  }

  /* The line a slide (from 0) starts on, for the preview's arrows moving
     the editor. The inverse of slideAt: the first line slideAt puts there. */
  function slideStart(md, index, known) {
    var ls = lines(md);
    for (var i = 0; i < ls.length; i++) {
      if (!ls[i].trim() || /^ {0,3}-{3,}\s*$/.test(ls[i])) continue;
      if (slideAt(md, i, known).index === index) return i;
    }
    return 0;
  }

  // ---------------------------------------------------------- questions
  /* A fence long enough that nothing inside can close it: one more than the
     longest run of the same character opening a line inside. Markdown has
     no escape for a fence, so length is the only way. */
  function fenceFor(body, ch) {
    var longest = 2;
    lines(body).forEach(function (ln) {
      var m = ln.match(/^ {0,3}(`{3,}|~{3,})/);
      if (m && m[1][0] === ch) longest = Math.max(longest, m[1].length);
    });
    return new Array(longest + 2).join(ch);
  }

  function codeBlock(code, lang) {
    var c = String(code || "").replace(/\s+$/, "");
    if (!c) return "";
    var f = fenceFor(c, "~");
    return f + (lang || "python") + "\n" + c + "\n" + f;
  }

  /* One ```quiz block from what the question form holds:

       kind     choice | text | long | blank | match | order | sort | bug | predict
       prompt   the question, markdown
       code     code shown under it (a ~~~ fence; blanks allowed) — optional,
                but it IS the question for bug and predict
       choices  [{text, correct}]          (choice)
       answers  ["while", "a while loop"]  (text; predict: what it prints)
       pairs    [{left, right}]            (match)
       options  ["stops the program"]      (match: wrong answers to offer)
       lines    "the lines\nin order"      (order; indentation kept)
       groups   [{name, items: "a\nb"}]    (sort)
       bugs     "2" or "2, 3"              (bug: the wrong line, from 1)
       points   number, 1 if left out

     The order of lines follows the examples on /help/questions, which is
     what a teacher reading their own source will recognise. */
  function quizBlock(q) {
    var out = [], kind = q.kind || "choice";
    if (/^(blank|match|order|sort|bug|predict)$/.test(kind)) out.push("type: " + kind);
    var prompt = String(q.prompt || "").replace(/\s+$/, "");
    if (prompt) out.push(prompt);
    var code = kind === "order" || kind === "sort" ? "" : codeBlock(q.code, q.codeLang);
    if (code) out.push(code);
    if (kind === "choice") {
      (q.choices || []).forEach(function (c) {
        var t = oneLine(c.text);
        if (t) out.push("- [" + (c.correct ? "x" : " ") + "] " + t);
      });
    } else if (kind === "text" || kind === "predict") {
      (q.answers || []).forEach(function (a) {
        a = oneLine(a);
        if (a) out.push("answer: " + a);
      });
    } else if (kind === "long") {
      out.push("type: long");
    } else if (kind === "match") {
      (q.pairs || []).forEach(function (p) {
        var l = oneLine(p.left), r = oneLine(p.right);
        if (l && r) out.push("- " + l + " -> " + r);
      });
      (q.options || []).forEach(function (o) {
        o = oneLine(o);
        if (o) out.push("option: " + o);
      });
    } else if (kind === "order") {
      // Each line after "- ", its own indentation kept: indenting is part of the order.
      lines(q.lines).forEach(function (l) {
        l = l.replace(/\s+$/, "");
        if (l.trim()) out.push("- " + l);
      });
    } else if (kind === "sort") {
      (q.groups || []).forEach(function (g) {
        var name = oneLine(g.name);
        if (!name) return;
        out.push("group: " + name);
        lines(g.items).forEach(function (it) {
          if (it.trim()) out.push("- " + it.trim());
        });
      });
    } else if (kind === "bug") {
      var bugs = bugLines(q.bugs);
      if (bugs.length) out.push("bug: " + bugs.join(", "));
    }
    var pts = Number(q.points);
    if (isFinite(pts) && pts !== 1 && pts >= 0) out.push("points: " + pts);
    var body = out.join("\n");
    var f = fenceFor(body, "`");
    return f + "quiz\n" + body + "\n" + f;
  }

  /* A sort question's groups as written: each `group:` line and the `- `
     items under it, outside fenced code. */
  function sortGroups(body) {
    var out = [], fence = null;
    lines(body).forEach(function (ln) {
      var f = ln.match(FENCE);
      if (f) {
        if (fence === null) fence = f[1];
        else if (f[1].charAt(0) === fence.charAt(0) && f[1].length >= fence.length && !f[2].trim()) fence = null;
        return;
      }
      if (fence !== null) return;
      var g = ln.match(/^\s*group\s*:\s*(.+?)\s*$/i), it = ln.match(/^\s*-\s+(.*\S)\s*$/);
      if (g) out.push({ name: g[1], items: "" });
      else if (it && out.length) {
        var last = out[out.length - 1];
        last.items += (last.items ? "\n" : "") + it[1];
      }
    });
    return out;
  }

  /* The line numbers in a bug question's "2, 3", as quiz.py reads them. */
  function bugLines(s) {
    return String(s || "").split(/[,\s]+/).filter(function (b) { return /^\d+$/.test(b); })
      .map(function (b) { return b.replace(/^0+/, "") || "0"; });
  }

  /* The form's fields from a block already in the notes, so a question can
     be opened again and changed. `parsed` is notes.js's parseQuiz of the
     body — PyIDE's reading, not a second one made up here. The prompt keeps
     any code it holds; the code field starts empty. */
  function quizForm(parsed, body) {
    var p = parsed, f = { kind: p.kind, prompt: p.prompt, code: "", points: p.points,
                          choices: [], answers: [], pairs: [], options: [], lines: "", groups: [], bugs: "" };
    if (p.kind === "choice") {
      f.choices = p.choices.map(function (c) { return { text: c, correct: p.correct.indexOf(c) >= 0 }; });
    } else if (p.kind === "text" || p.kind === "predict") {
      f.answers = p.answers.slice();
    } else if (p.kind === "order") {
      f.lines = p.correct.join("\n");
    } else if (p.kind === "sort") {
      // From the block's own lines when there are any, not parseQuiz's
      // shuffle: the shuffle is worked out from the items in the order
      // written, so writing them back in another order would show
      // students a different tray.
      f.groups = body !== undefined ? sortGroups(body) : p.answers.map(function (name) {
        return { name: name, items: p.choices.filter(function (_, i) { return p.correct[i] === name; }).join("\n") };
      });
    } else if (p.kind === "bug") {
      f.bugs = p.correct.join(", ");
    } else if (p.kind === "match") {
      f.pairs = p.choices.map(function (l, i) { return { left: l, right: p.correct[i] || "" }; });
      f.options = p.options.filter(function (o) { return p.correct.indexOf(o) < 0; });
    }
    return f;
  }

  // -------------------------------------------------------------- tests
  /* One test line from the tests form, in autograde.py's words:

       {kind: "output", inputs: ["3","4"], expect: "12", exact: false}
       {kind: "call",   expr: "area(3, 4)", expect: "12"}
       {kind: "uses" | "avoids" | "defines", name: "for"}

     plus points (1 if left out). Returns "" for a test with nothing in it. */
  function testLine(t) {
    var line = "";
    if (t.kind === "output") {
      var expect = oneLine(t.expect);
      if (!expect) return "";
      var ins = (t.inputs || []).map(oneLine).filter(function (s) { return s; });
      line = (ins.length ? "input " + ins.join(", ") + " -> " : "") +
             "prints " + (t.exact ? "exactly " : "") + expect;
    } else if (t.kind === "call") {
      var expr = oneLine(t.expr), want = oneLine(t.expect);
      if (!expr || !want) return "";
      line = expr + " == " + want;
    } else {
      var name = oneLine(t.name);
      if (!name) return "";
      line = t.kind + " " + name;
    }
    var pts = Number(t.points);
    if (isFinite(pts) && pts !== 1 && pts > 0) line += "  (" + pts + (pts === 1 ? " point)" : " points)");
    return line;
  }

  function testsBlock(tests) {
    var body = (tests || []).map(testLine).filter(function (l) { return l; }).join("\n");
    return "```tests\n" + body + "\n```";
  }

  /* What can't be said in a test line, in words for the form. autograde
     splits inputs on commas and reads " == " as the comparison, so those
     are the two ways a test can quietly come out as a different test. */
  function testProblems(t) {
    var p = [];
    if (t.kind === "output") {
      (t.inputs || []).forEach(function (s) {
        if (/,/.test(s)) p.push("An input can't hold a comma — commas separate the inputs.");
      });
      if (/\(\s*\d+(\.\d+)?\s*points?\s*\)\s*$/i.test(t.expect || ""))
        p.push("What it prints can't end in (N points) — that would be read as the points.");
    }
    if (t.kind === "call" && / == /.test(t.expr || "")) p.push("The call can't contain \" == \" itself.");
    if ((t.kind === "uses" || t.kind === "avoids" || t.kind === "defines") && /\s/.test(oneLine(t.name)) &&
        !/^import\s+\S+$/i.test(oneLine(t.name)))
      p.push("Use one word (or import name).");
    return p;
  }

  // ---------------------------------------------------- the theme maker
  /* The display faces a made theme may use for its headings. The first
     five are the ones the IDEs already fetch (notes.js, themeFonts), so a
     theme using them needs no change there but its CSS. The rest work in
     PresMaker; the CSS this makes for the IDEs says so when one is used. */
  var FONTS = [
    { id: "", label: "The page's own (no display face)" },
    { id: "Caveat", label: "Caveat — chalk handwriting", spec: "Caveat:wght@600;700", ide: true, weight: 700 },
    { id: "Patrick Hand", label: "Patrick Hand — neat handwriting", spec: "Patrick+Hand", ide: true, weight: 400 },
    { id: "Press Start 2P", label: "Press Start 2P — pixel arcade", spec: "Press+Start+2P", ide: true, weight: 400, small: true },
    { id: "Creepster", label: "Creepster — spooky", spec: "Creepster", ide: true, weight: 400 },
    { id: "Mountains of Christmas", label: "Mountains of Christmas", spec: "Mountains+of+Christmas:wght@700", ide: true, weight: 700 },
    { id: "Bangers", label: "Bangers — comic book", spec: "Bangers", weight: 400 },
    { id: "Orbitron", label: "Orbitron — sci-fi", spec: "Orbitron:wght@700", weight: 700 },
    { id: "Lobster", label: "Lobster — script", spec: "Lobster", weight: 400 },
    { id: "Fredoka", label: "Fredoka — round and friendly", spec: "Fredoka:wght@600", weight: 600 },
    { id: "Merriweather", label: "Merriweather — bookish serif", spec: "Merriweather:wght@700", weight: 700 },
    { id: "Special Elite", label: "Special Elite — typewriter", spec: "Special+Elite", weight: 400 }
  ];
  function font(id) {
    for (var i = 0; i < FONTS.length; i++) if (FONTS[i].id === id) return FONTS[i];
    return FONTS[0];
  }
  function fontsURL(ids) {
    var specs = [];
    ids.forEach(function (id) {
      var f = font(id);
      if (f.spec && specs.indexOf(f.spec) < 0) specs.push(f.spec);
    });
    if (!specs.length) return "";
    return "https://fonts.googleapis.com/css2?family=" + specs.join("&family=") + "&display=swap";
  }

  var PATTERNS = ["none", "stars", "snow", "dots", "grid", "lines", "paper", "glow"];

  function hex(c) {
    var m = String(c || "").trim().match(/^#?([0-9a-f]{3}|[0-9a-f]{6})$/i);
    if (!m) return null;
    var h = m[1].length === 3 ? m[1].replace(/./g, "$&$&") : m[1];
    return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
  }
  function rgba(c, a) {
    var v = hex(c) || [128, 128, 128];
    return "rgba(" + v.join(", ") + ", " + a + ")";
  }
  /* c moved toward white (by > 0) or black (by < 0), for the hover colour
     of a link: lighter on a dark theme, darker on a light one, as the
     built-in themes do it. */
  function shade(c, by) {
    var v = hex(c) || [128, 128, 128];
    var to = by > 0 ? 255 : 0, k = Math.abs(by);
    return "#" + v.map(function (x) {
      var y = Math.round(x + (to - x) * k);
      return (y < 16 ? "0" : "") + y.toString(16);
    }).join("");
  }

  function pattern(t) {
    var dark = t.scheme !== "light";
    var ink = dark ? "rgba(255, 255, 255, .85)" : rgba(t.text, 0.18);
    var faint = dark ? "rgba(255, 255, 255, .07)" : rgba(t.text, 0.07);
    switch (t.pattern) {
      // A tiled field in two sizes so the repeat doesn't read as a grid —
      // the way space and winter draw theirs.
      case "stars": return [
        "radial-gradient(2px 2px at 24px 36px, " + ink + " 50%, transparent) 0 0 / 220px 190px",
        "radial-gradient(1.5px 1.5px at 140px 22px, " + ink + " 50%, transparent) 0 0 / 220px 190px",
        "radial-gradient(1.5px 1.5px at 92px 150px, " + ink + " 50%, transparent) 0 0 / 220px 190px",
        "radial-gradient(1px 1px at 60px 80px, " + ink + " 50%, transparent) 0 0 / 170px 230px"];
      case "snow": return [
        "radial-gradient(4px 4px at 30px 40px, " + (dark ? "#fff" : "#ffffff") + " 55%, transparent) 0 0 / 200px 180px",
        "radial-gradient(3px 3px at 130px 110px, #ffffff 55%, transparent) 0 0 / 200px 180px",
        "radial-gradient(3.5px 3.5px at 80px 150px, #ffffff 55%, transparent) 0 0 / 160px 220px"];
      case "dots": return ["radial-gradient(" + faint.replace(".07", ".16") + " 1.5px, transparent 1.6px) 0 0 / 22px 22px"];
      case "grid": return [
        "linear-gradient(" + faint + " 1px, transparent 1px) 0 0 / 28px 28px",
        "linear-gradient(90deg, " + faint + " 1px, transparent 1px) 0 0 / 28px 28px"];
      case "lines": return ["linear-gradient(transparent 27px, " + faint.replace(".07", ".14") + " 27px) 0 0 / 100% 28px"];
      case "paper": return [
        "linear-gradient(90deg, transparent 34px, " + rgba(t.accent, 0.45) + " 34px, " + rgba(t.accent, 0.45) + " 36px, transparent 36px)",
        "linear-gradient(transparent 27px, " + rgba(t.heading, 0.18) + " 27px) 0 0 / 100% 28px"];
      case "glow": return [
        "radial-gradient(ellipse at 15% 0%, " + rgba(t.accent, 0.22) + ", transparent 55%)",
        "radial-gradient(ellipse at 90% 100%, " + rgba(t.heading, 0.2) + ", transparent 55%)"];
    }
    return [];
  }

  /* The CSS value of a made theme's background: its pattern over its
     colour, or what the author typed under Advanced, which wins. */
  function background(t) {
    if (t.bgCSS && t.bgCSS.trim()) return t.bgCSS.trim().replace(/;+\s*$/, "");
    var base = t.bgType === "gradient"
      ? "linear-gradient(" + (Number(t.angle) || 0) + "deg, " + t.bg1 + " 0%, " +
        (t.bg3 ? t.bg2 + " 55%, " + t.bg3 + " 100%)" : t.bg2 + " 100%)")
      : t.bg1;
    return pattern(t).concat([base]).join(",\n              ");
  }

  /* A made theme as CSS, in the shape of the built-in ones in style.css:
     the same variable names on .slide-theme-<name>, so headings, code,
     tables, question cards and links all follow without a rule each. The
     colours the form doesn't ask for (lines, panels, the box behind code)
     are see-through white on a dark theme and see-through ink on a light
     one, which is how the built-ins are made too. */
  function themeCSS(t) {
    var dark = t.scheme !== "light", n = t.name;
    var sel = ".slide-theme-" + n;
    var css = sel + " {\n" +
      "  --theme-bg: " + background(t) + ";\n" +
      "  --nav-bg: " + (t.nav || t.bg1) + ";\n" +
      "  --text: " + t.text + "; --muted: " + t.muted + "; --heading: " + t.heading +
      "; --heading-2: " + (t.heading2 || t.heading) + ";\n" +
      "  --accent: " + t.accent + "; --accent-hover: " + shade(t.accent, dark ? 0.35 : -0.25) +
      "; --strong: " + (t.strong || t.text) + ";\n" +
      (dark
        ? "  --line: rgba(255, 255, 255, .16); --bg: rgba(0, 0, 0, .3);\n" +
          "  --bg-panel: rgba(255, 255, 255, .07); --bg-head: rgba(255, 255, 255, .1);\n" +
          "  --hover-bg: rgba(255, 255, 255, .1); color-scheme: dark;\n"
        : "  --line: " + rgba(t.text, 0.16) + "; --bg: rgba(255, 255, 255, .72);\n" +
          "  --bg-panel: rgba(255, 255, 255, .55); --bg-head: rgba(255, 255, 255, .82);\n" +
          "  --hover-bg: rgba(255, 255, 255, .65); color-scheme: light;\n") +
      "}\n";
    if (t.pattern === "paper") css += ".notes-body" + sel + " { background-attachment: local; padding-left: 56px; }\n";
    var f = font(t.font);
    if (f.id) {
      css += sel + " h1, " + sel + " h2, " + sel + " h3 {\n  font-family: \"" + f.id +
             "\", var(--sans); font-weight: " + f.weight + ";\n}\n";
      css += f.small
        ? sel + " h1 { font-size: 1.25em; }\n" + sel + " h2 { font-size: 1em; }\n" + sel + " h3 { font-size: .8em; }\n"
        : sel + " h1 { font-size: 2.2em; }\n" + sel + " h2 { font-size: 1.75em; }\n" + sel + " h3 { font-size: 1.4em; }\n";
    }
    return css;
  }

  /* Everything a person needs to give a made theme to PyIDE, WebIDE and
     FlaskIDE, as one paste: the CSS, and where the name has to go. A theme
     only in style.css does nothing there — notes.js's THEMES is what turns
     the name into a class — and a name only in THEMES has no colours. */
  function themeForIDEs(t) {
    var f = font(t.font);
    var note = "/* Theme \"" + t.name + "\", made in PresMaker.\n" +
      "   1. This CSS goes at the end of the SLIDE THEMES part of static/style.css.\n" +
      "   2. \"" + t.name + "\" goes in THEMES in static/notes.js" +
      (f.id ? ", and in FONT_THEMES too (its headings use " + f.id + ")" : "") + ".\n" +
      "   3. Add it to the theme list in templates/help_questions.html (test_themes.py checks it).\n" +
      (f.id && !f.ide ? "   4. " + f.id + " isn't one of the faces themeFonts() fetches: add \"" +
        f.spec + "\" to its fonts.googleapis.com address.\n" : "") +
      "   The same in all three IDEs. */\n";
    return note + themeCSS(t);
  }

  var NAME = /^[a-z]+$/;
  function themeNameProblem(name, taken) {
    if (!name) return "Give it a name.";
    if (!NAME.test(name)) return "Only small letters a–z, no spaces or digits — that's all the theme line accepts.";
    if (taken && taken.indexOf(name) >= 0) return "There's already a theme called " + name + ".";
    return "";
  }

  var api = {
    fences: fences, blockAt: blockAt, strip: strip,
    themeOf: themeOf, setTheme: setTheme, header: header, animateOf: animateOf, setAnimate: setAnimate,
    lockedOf: lockedOf, setLocked: setLocked, quizOf: quizOf, setQuiz: setQuiz, LEVEL_SNIPPETS: LEVEL_SNIPPETS, PUZZLE_SNIPPETS: PUZZLE_SNIPPETS, PUZZLE_KINDS: PUZZLE_KINDS,
    bugLines: bugLines,
    slideAt: slideAt, slideStart: slideStart,
    quizBlock: quizBlock, quizForm: quizForm,
    testLine: testLine, testsBlock: testsBlock, testProblems: testProblems,
    FONTS: FONTS, font: font, fontsURL: fontsURL, PATTERNS: PATTERNS,
    themeCSS: themeCSS, themeForIDEs: themeForIDEs, themeNameProblem: themeNameProblem,
    hex: hex
  };
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.PMCompose = api;
})(this);
