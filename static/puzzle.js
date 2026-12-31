/* A puzzle on the slide: ```puzzle (Nov 2026, the teacher's CodeCombat-style
 * box: piloted in the 100 Days input() lesson, then given commands of its own
 * so every Python lesson can have two — v16 lessons have at least two).
 *
 * The block is a board — R the robot, G a gem, # a wall, . floor, one row a
 * line — and a box for a program. There are two kinds:
 *
 * ANSWERS (an `ask:` line; the input() lesson):
 *
 *     ```puzzle
 *     ask: Which way?
 *     R . # G
 *     . . . .
 *     ```
 *
 *   ▶ Run runs it in the snippet worker (snippets.js ask), and every time the
 *   program reaches input() the student types the answer, as they would in
 *   main.py: `right`, `left`, `up` or `down` moves the robot one square.
 *   Solved when the program ENDS with the robot on the gem — so the number of
 *   input() lines is the puzzle (one input() asks one question; the program
 *   waits, then goes on). The robot listens only to the `ask:` question
 *   (compared without the spaces round it or capitals), so a program that
 *   asks something else is told so, and a prompt with no space after it gets
 *   a tip that the answer is squashed against it. One board, one gem.
 *
 *   HOW IT WAITS: the worker can't pause Python for an answer, so each answer
 *   runs the program again from the top with the answers so far, and the
 *   first question past them ends the run with its prompt (snippet_worker.js
 *   ASKING). Right for prints and input()s, the same every time; a `random`
 *   would replay differently each run.
 *
 * COMMANDS (no `ask:`; loops, if statements, lists… — every other lesson):
 *
 *     ```puzzle
 *     max lines: 3
 *     R . . . . . . G
 *
 *     R . G
 *     . # .
 *     ```
 *
 *   The program drives `robot` itself: robot.right(), robot.left(3),
 *   robot.move("up"), and asks it about the board: robot.is_wall("right"),
 *   robot.sees_gem("down") (a gem straight that way, before a wall),
 *   robot.gems_left(). The robot is simulated in Python as the program runs
 *   (snippet_worker.js ROBOT; an `if` needs its answer before the next line),
 *   every step recorded, and the page plays the steps back on the board.
 *   A gem is collected by stepping on it; solved when the program ends with
 *   EVERY gem collected, on EVERY board. Two things make a puzzle need the
 *   lesson's idea:
 *     max lines: N  — at most N lines of code (blank and # lines don't count),
 *                     so twelve robot.right()s won't do: a loop will.
 *     more boards   — separated by a blank line; the SAME program must solve
 *                     each, so a memorised path fails and an `if` is needed.
 *
 * Both kinds: `code:` lines are what the box starts with. Paste is allowed
 * (the teacher's choice; a Try It box refuses it). Practice: nothing is
 * posted or graded. With `locked: yes` an unsolved puzzle holds its slide
 * (notes.js UNSOLVED), and solving it sends the "ide-checks" event every
 * other hold sends. Solved, and what was typed, are kept in this browser.
 */
window.IDEPuzzle = window.IDEPuzzle || (function () {
  "use strict";

  var DIRS = {
    right: [0, 1], r: [0, 1], left: [0, -1], l: [0, -1],
    up: [-1, 0], u: [-1, 0], down: [1, 0], d: [1, 0]
  };
  var MAX_ANSWERS = 40;   // a program that asks forever (a loop) stops here
  // What a command puzzle's `commands:` line may name (snippet_worker.js ROBOT).
  var COMMANDS = ["right", "left", "up", "down", "move", "follow", "is_wall", "sees_gem", "gems_left",
                  "light_on", "open", "say", "is_door", "on_lamp", "pick_up", "has_key", "coins"];
  // JavaScript's names for the same (`lang: js`): robot.isWall("right").
  var JS_NAMES = { is_wall: "isWall", sees_gem: "seesGem", gems_left: "gemsLeft", light_on: "lightOn", is_door: "isDoor", on_lamp: "onLamp", pick_up: "pickUp", has_key: "hasKey" };
  var JS_LIMIT_MS = 3000;   // a JavaScript run still going after this is ended
  var MATCHES = ["page", "php", "sql", "objects", "data", "output", "cases", "order", "grid", "trace", "train", "lights", "conveyor", "launch",
                 "scale", "letters", "street", "stream", "tank", "kitchen", "file", "turtle", "steps", "label", "sort", "spot", "bits", "home", "blanks"];

  /* OBJECTS (`match: objects`; Programming 1's OOP lessons, Nov 2026, the
     teacher: the robot "seems a little strange" for objects). The target is
     written as Python writes an object — `rex = Pet(name="Rex", energy=6)`,
     a line each — and drawn as a card: the variable and its class on top,
     an attribute a row. The student's program runs (the snippet worker) and
     every object it left in a variable is drawn the same way beside it;
     solved when each target object is there, of that class, with exactly
     those attributes and values. The final state is what's compared, so
     methods that change an object (a later lesson) work unchanged. */
  function parseLiteral(t) {
    t = t.trim();
    var m;
    if ((m = /^"((?:[^"\\]|\\.)*)"$/.exec(t)) || (m = /^'((?:[^'\\]|\\.)*)'$/.exec(t))) return m[1].replace(/\\(.)/g, "$1");
    if (/^-?\d+$/.test(t)) return { int: +t };
    if (/^-?\d*\.\d+$/.test(t)) return +t;
    if (t === "True") return true;
    if (t === "False") return false;
    if (t === "None") return null;
    throw new Error("“" + t + "” isn't a value the target can hold: a string in quotes, a number, True, False or None.");
  }
  // Split "a=1, b="x, y"" at the commas outside quotes.
  function splitArgs(t) {
    var out = [], cur = "", q = null;
    for (var i = 0; i < t.length; i++) {
      var ch = t.charAt(i);
      if (q) { cur += ch; if (ch === "\\") { cur += t.charAt(++i); } else if (ch === q) q = null; continue; }
      if (ch === '"' || ch === "'") { q = ch; cur += ch; continue; }
      if (ch === ",") { out.push(cur); cur = ""; continue; }
      cur += ch;
    }
    if (cur.trim()) out.push(cur);
    return out;
  }
  function parseObjects(lines) {
    var objs = [];
    lines.forEach(function (line) {
      if (!line.trim() || /^\s*#/.test(line)) return;
      var m = /^\s*([A-Za-z_]\w*)\s*=\s*([A-Za-z_]\w*)\((.*)\)\s*$/.exec(line);
      if (!m) throw new Error("“" + line.trim() + "” in target: is an object written as name = Class(attribute=value, …).");
      var attrs = [];
      splitArgs(m[3]).forEach(function (a) {
        var kv = /^\s*([A-Za-z_]\w*)\s*=\s*([\s\S]+)$/.exec(a);
        if (!kv) throw new Error("“" + a.trim() + "” in " + m[1] + "'s target: each attribute is name=value.");
        attrs.push({ name: kv[1], value: parseLiteral(kv[2]) });
      });
      objs.push({ name: m[1], cls: m[2], attrs: attrs });
    });
    if (!objs.length) throw new Error("An objects puzzle's target: has at least one object: rex = Pet(name=\"Rex\").");
    return objs;
  }
  // A value as Python shows it in code: strings in quotes, True/False/None.
  function pyText(v) {
    if (v === null || v === undefined) return "None";
    if (v === true) return "True";
    if (v === false) return "False";
    if (typeof v === "object" && "int" in v) return String(v.int);
    if (typeof v === "object" && "repr" in v) return v.repr;
    if (typeof v === "object" && "list" in v) return "[" + v.list.map(pyText).join(", ") + "]";
    if (typeof v === "object" && "dict" in v) return "{" + v.dict.map(function (kv) { return pyText(kv[0]) + ": " + pyText(kv[1]); }).join(", ") + "}";
    if (typeof v === "object" && "frame" in v) return "a table";
    if (typeof v === "number") return String(v).indexOf(".") >= 0 || !isFinite(v) ? String(v) : v + ".0";
    return JSON.stringify(String(v));
  }
  // The student's value (the worker's JSON) against the target's.
  function sameAttr(got, want) {
    if (want === null) return got === null;
    if (typeof want === "boolean") return got === want;
    if (typeof want === "object" && "int" in want) return got !== null && typeof got === "object" && "int" in got ? got.int === want.int : typeof got === "number" && got === want.int;
    if (typeof want === "number") return typeof got === "number" ? Math.abs(got - want) < 1e-9 : got !== null && typeof got === "object" && "int" in got && got.int === want;
    return typeof got === "string" && got === want;
  }
  /* DATA (`match: data`; the pandas lessons, then lists and dictionaries,
     Dec 2026): the target is the variables the program must leave, written
     as Python writes them — `scores = [3, 5, 2]`, `prices = {"tea": 2}` —
     or, for a pandas table, `snacks =` and a table under it (`| snack | sold |`,
     a row a line). Each is drawn as it is: a list as numbered boxes, a
     dictionary as keys and values, a table as a table. The program runs (the
     snippet worker) and its variables of those names are drawn beside them;
     solved when each matches — every item, key, column and cell. Numbers
     match as numbers (pandas' 106.0 is the target's 106); words exactly. */
  function parsePyLiteral(text) {
    var t = String(text), i = 0;
    function ws() { while (i < t.length && /\s/.test(t.charAt(i))) i++; }
    function fail(why) { throw new Error("“" + t.trim() + "” in target: " + why); }
    function value() {
      ws();
      var ch = t.charAt(i), m;
      if (ch === "[" || ch === "(") {
        var close = ch === "[" ? "]" : ")", items = [];
        i++; ws();
        while (t.charAt(i) !== close) {
          if (i >= t.length) fail("a list that isn't closed.");
          items.push(value()); ws();
          if (t.charAt(i) === ",") { i++; ws(); } else if (t.charAt(i) !== close) fail("needs commas between the items.");
        }
        i++;
        return { list: items };
      }
      if (ch === "{") {
        var pairs = [];
        i++; ws();
        while (t.charAt(i) !== "}") {
          if (i >= t.length) fail("a dictionary that isn't closed.");
          var k = value(); ws();
          if (t.charAt(i) !== ":") fail("each key needs a : and its value.");
          i++;
          pairs.push([k, value()]); ws();
          if (t.charAt(i) === ",") { i++; ws(); } else if (t.charAt(i) !== "}") fail("needs commas between the keys.");
        }
        i++;
        return { dict: pairs };
      }
      if (ch === '"' || ch === "'") {
        var j = i + 1, out = "";
        while (j < t.length && t.charAt(j) !== ch) { if (t.charAt(j) === "\\") j++; out += t.charAt(j); j++; }
        if (j >= t.length) fail("a string without its closing quote.");
        i = j + 1;
        return out;
      }
      // A whole number stays one ({int}), so the card shows 3, not 3.0, as Python would.
      if ((m = /^-?\d+(\.\d+)?/.exec(t.slice(i)))) { i += m[0].length; return m[1] ? +m[0] : { int: +m[0] }; }
      if ((m = /^(True|False|None)\b/.exec(t.slice(i)))) { i += m[0].length; return m[0] === "None" ? null : m[0] === "True"; }
      fail("isn't a list, a dictionary, a string, a number, True, False or None.");
    }
    var v = value(); ws();
    if (i < t.length) fail("has something after the value.");
    return v;
  }
  function tableCell(c) {
    c = c.trim();
    var m = /^"(.*)"$/.exec(c) || /^'(.*)'$/.exec(c);
    if (m) return m[1];
    if (/^-?\d+$/.test(c)) return { int: +c };
    if (/^-?\d+\.\d+$/.test(c)) return +c;
    if (c === "True" || c === "False") return c === "True";
    if (c === "None" || c === "NaN") return null;
    return c;
  }
  function parseData(lines) {
    var vars = [], table = null;
    lines.forEach(function (line) {
      var m;
      if (table && /^\s*\|/.test(line)) {
        if (/^\s*\|?\s*:?-{2,}/.test(line)) return;
        var cells = line.trim().replace(/^\|/, "").replace(/\|$/, "").split("|");
        if (!table.cols) table.cols = cells.map(function (c) { return c.trim(); });
        else {
          if (cells.length !== table.cols.length) throw new Error("A row of " + table.name + "'s table has " + cells.length + " cells, not " + table.cols.length + ".");
          table.rows.push(cells.map(tableCell));
        }
        return;
      }
      if (table) { if (!line.trim()) return; table = null; }
      if (!line.trim() || /^\s*#/.test(line)) return;
      if ((m = /^\s*([A-Za-z_]\w*)\s*=\s*$/.exec(line))) {
        table = { name: m[1], cols: null, rows: [] };
        vars.push({ name: m[1], value: { frame: table } });
        return;
      }
      if (!(m = /^\s*([A-Za-z_]\w*)\s*=\s*(.+)$/.exec(line))) throw new Error("“" + line.trim() + "” in target: is a variable written as name = value (or name = with a table under it).");
      vars.push({ name: m[1], value: parsePyLiteral(m[2]) });
    });
    vars.forEach(function (v) {
      var f = v.value && v.value.frame;
      if (f && (!f.cols || !f.rows.length)) throw new Error(v.name + " = needs a table under it: | the column names |, then a row a line.");
      if (f) delete f.name;
    });
    if (!vars.length) throw new Error("A data puzzle's target: has at least one variable: scores = [3, 5, 2].");
    return vars;
  }
  function kindOf(v) {
    if (v && typeof v === "object") return "frame" in v ? "a table (a DataFrame)" : "list" in v ? "a list" : "dict" in v ? "a dictionary" : "int" in v ? "a number" : "something else";
    return v === null ? "None" : typeof v === "string" ? "a string" : typeof v === "number" ? "a number" : typeof v === "boolean" ? (v ? "True" : "False") : "something else";
  }
  // Data: numbers as numbers (int or float alike), everything else exactly.
  function sameData(a, b) {
    var num = function (x) { return typeof x === "number" ? x : x && typeof x === "object" && "int" in x ? x.int : null; };
    if (num(b) !== null) return num(a) !== null && Math.abs(num(a) - num(b)) < 1e-9 * Math.max(1, Math.abs(num(b)));
    if (b === null || typeof b !== "object") return a === b;
    if ("list" in b) return !!a && typeof a === "object" && "list" in a && a.list.length === b.list.length && b.list.every(function (x, k) { return sameData(a.list[k], x); });
    if ("dict" in b) return !!a && typeof a === "object" && "dict" in a && a.dict.length === b.dict.length && b.dict.every(function (kv) { return a.dict.some(function (p) { return sameData(p[0], kv[0]) && sameData(p[1], kv[1]); }); });
    return false;
  }
  /* OUTPUT (`match: output`; any lesson that prints — strings, f-strings,
     loops that print, Dec 2026): the target is the printout, exactly as the
     console shows it, spaces and all; `input: Ava, 3` gives input()'s
     answers, shown after their questions as typed. Compared line by line:
     the first line that differs, and in it the first character, is said and
     marked. Spaces at the end of a line and blank lines at the very end
     don't count: the console doesn't show them either. */
  function outLines(text) {
    var lines = String(text || "").replace(/\r/g, "").split("\n").map(function (l) { return l.replace(/\s+$/, ""); });
    while (lines.length && !lines[lines.length - 1]) lines.pop();
    return lines;
  }
  // A character as a student can see it: a space isn't nothing.
  function seeChar(c) { return c === undefined ? "nothing (the line ends)" : c === " " ? "a space" : c === "\t" ? "a tab" : "“" + c + "”"; }
  function judgeOutput(p, text, error) {
    var no = function (say, line, col) { return { solved: false, say: say, line: line, col: col }; };
    var got = outLines(text), want = p.target;
    for (var i = 0; i < Math.max(got.length, want.length); i++) {
      var g = got[i], w = want[i];
      if (g === w) continue;
      if (g === undefined) {
        if (error) return no("Your program stopped with an error before line " + (i + 1) + ": " + error, i, -1);
        // Nothing printed at all: "stops after line 0" said nothing useful (Dec 2026).
        if (!i) return no("Your program didn't print anything yet. The target's first line is “" + w + "”: print( ) it.", i, -1);
        return no("The target has a line " + (i + 1) + ", “" + w + "”, and your output stops after line " + i + ".", i, -1);
      }
      if (w === undefined) return no("Your output has a line " + (i + 1) + ", “" + g + "”, that the target doesn't have.", i, 0);
      var c = 0;
      while (c < g.length && c < w.length && g.charAt(c) === w.charAt(c)) c++;
      return no("Line " + (i + 1) + " is “" + g + "”. In the target it's “" + w + "”. They differ at character " + (c + 1) +
                ": the target has " + seeChar(w.charAt(c) || undefined) + ", yours has " + seeChar(g.charAt(c) || undefined) + ".", i, c);
    }
    if (error) return no("Your output matches, but then the program stopped with an error: " + error, got.length, -1);
    return { solved: true, say: "🖨️ Solved! Your output matches the target, line for line." };
  }
  /* A printout drawn as the console shows it, a line a row, numbered; the
     line that differs (and its first different character) marked. */
  function drawOutput(lines, mark) {
    var box = el("div", "puzzle-output");
    lines.forEach(function (line, i) {
      var row = el("div", "puzzle-out-line");
      row.appendChild(el("span", "puzzle-out-n", String(i + 1)));
      var txt = el("span", "puzzle-out-text");
      if (mark && mark.line === i && mark.col >= 0) {
        txt.appendChild(document.createTextNode(line.slice(0, mark.col)));
        txt.appendChild(el("span", "puzzle-out-char", line.charAt(mark.col) || " "));
        txt.appendChild(document.createTextNode(line.slice(mark.col + 1)));
      } else txt.textContent = line;
      row.appendChild(txt);
      if (mark && mark.line === i) row.classList.add("is-diff");
      box.appendChild(row);
    });
    if (!lines.length) box.appendChild(el("div", "puzzle-out-line dim", "(nothing printed)"));
    return box;
  }

  /* CASES (`match: cases`; functions and if statements, Dec 2026): a table
     of cases the code must get right, a row a line —
       grade(95) -> "A"                 the call returns that (Python ==)
       greet("Ava") -> prints Hello!    the call prints that line
       input 95 -> prints You passed!   the whole program, input() answered
     The last is for if statements in classes that haven't met functions.
     Each row turns green as the code gets it; the first that doesn't is
     said. Compared in Python (casesProgram), so 3 == 3.0 as Python says. */
  function parseCases(lines) {
    var rows = [];
    lines.forEach(function (line) {
      var m, t = line.trim();
      if (!t || /^#/.test(t)) return;
      /* `prints only X`: that line and nothing else (the questions and
         answers aside) — an if statement's other branch printing too is
         wrong, and plain `prints` can't see it. */
      if ((m = /^input\s+(.*?)\s*->\s*prints\s+(only\s+)?(.*)$/i.exec(t)))
        rows.push({ kind: "program", inputs: answersOf(m[1]), prints: m[3].trim(), only: !!m[2] });
      else if ((m = /^(.+?)\s*->\s*prints\s+(only\s+)?(.*)$/.exec(t))) rows.push({ kind: "callprint", call: m[1].trim(), prints: m[3].trim(), only: !!m[2] });
      else if ((m = /^(.+?)\s*->\s*(.+)$/.exec(t))) rows.push({ kind: "call", call: m[1].trim(), want: m[2].trim() });
      else throw new Error("“" + t + "” in target: is a case: grade(95) -> \"A\", greet(\"Ava\") -> prints Hello, or input 95 -> prints You passed!");
    });
    if (!rows.length) throw new Error("A cases puzzle's target: has at least one case: grade(95) -> \"A\".");
    return rows;
  }
  /* Answers to input(), split at the commas: "  YES " in quotes keeps its
     spaces, so a case can check .strip() (Dec 2026: every answer was trimmed,
     and no puzzle could). Unquoted answers are trimmed, as before. */
  function answersOf(text) {
    return splitArgs(String(text)).map(function (a) {
      var t = a.trim(), m = /^"((?:[^"\\]|\\.)*)"$/.exec(t) || /^'((?:[^'\\]|\\.)*)'$/.exec(t);
      return m ? m[1].replace(/\\(.)/g, "$1") : t;
    });
  }
  function shownAnswer(a) { return /^\s|\s$/.test(a) || a === "" ? JSON.stringify(a) : a; }
  function caseText(r) { return r.kind === "program" ? "input " + r.inputs.map(shownAnswer).join(", ") : r.call; }
  function caseWant(r) { return r.kind === "call" ? r.want : "prints " + (r.only ? "only " : "") + r.prints; }
  /* The rows' results ([{ok, got, error}]) against the cases: the first
     that isn't right, said for its kind of case. */
  function judgeCases(p, got, error) {
    var no = function (say) { return { solved: false, say: say }; };
    if (error && !got) return no("Your program stopped with an error: " + error);
    var n = 0, first = -1;
    p.target.forEach(function (r, i) { if (got[i] && got[i].ok) n++; else if (first < 0) first = i; });
    if (first < 0) return { solved: true, say: "✅ Solved! Every case is right (" + n + " of " + n + ")." };
    var r = p.target[first], g = got[first] || {}, count = " (" + n + " of " + p.target.length + " cases right.)";
    var e = g.error || "";
    var fn = r.kind !== "program" && (/^([A-Za-z_]\w*)\s*\(/.exec(r.call) || [])[1];
    if (fn && new RegExp("name '" + fn + "' is not defined").test(e))
      return no("There's no function " + fn + " yet: define it with def " + fn + "(…):" + count);
    if (r.kind === "program") {
      if (e) return no("With input " + r.inputs.map(shownAnswer).join(", ") + ", your program stopped with an error: " + e + count);
      return no("With input " + r.inputs.map(shownAnswer).join(", ") + ", your program printed " + (g.got ? "“" + g.got + "”" : "nothing") + ". It should print " + (r.only ? "only " : "") + "“" + r.prints + "”." + count);
    }
    if (e) return no(r.call + " stopped with an error: " + e + count);
    if (r.kind === "callprint") return no(r.call + " printed " + (g.got ? "“" + g.got + "”" : "nothing") + ". It should print " + (r.only ? "only " : "") + "“" + r.prints + "”." + count);
    return no(r.call + " gave " + g.got + ". It should give " + r.want + "." + count);
  }
  /* The program run once for its functions, then every case: a call
     evaluated (its return compared with Python's ==, floats with isclose;
     or what it printed, line for line), or the whole program run again with
     the case's answers to input(). A string it gave is shown in double
     quotes, as the target writes it ("A", not Python's 'A'). Every run catches its own error, so one
     case that crashes is that row's ✗, not the whole table. */
  function casesProgram(code, rows) {
    return [
      "import json, io, contextlib, traceback, math"].concat(liftImports(code)).concat([
      "_CODE = " + JSON.stringify(code),
      "_ROWS = json.loads(" + JSON.stringify(JSON.stringify(rows)) + ")",
      "def _err(e):",
      "    if isinstance(e, SyntaxError) and e.filename == '<exec>':",
      "        return 'Line %s: SyntaxError: %s' % (e.lineno, e.msg)",
      "    at = [f.lineno for f in traceback.extract_tb(e.__traceback__) if f.filename == '<exec>']",
      "    return ('Line %d: ' % at[-1] if at else '') + type(e).__name__ + ': ' + str(e)",
      // The question lines it asked, exactly as written: what `prints only`
      // leaves out. (Leaving out every line that ENDED with an answer also
      // left out "Move up" when the answer was "up", Dec 2026.)
      "_asked = []",
      "def _program(answers):",
      "    given = list(answers)",
      "    out = io.StringIO()",
      "    def _input(prompt=''):",
      "        if not given:",
      "            raise EOFError('input() asked for more answers than this case gives')",
      "        a = given.pop(0)",
      "        out.write(str(prompt) + a + '\\n')",
      "        _asked.append((str(prompt) + a).strip())",
      "        return a",
      "    ns = {'__name__': '__main__', 'input': _input}",
      "    err = ''",
      "    with contextlib.redirect_stdout(out):",
      "        try:",
      "            exec(compile(_CODE, '<exec>', 'exec'), ns)",
      "        except BaseException as e:",
      "            err = _err(e)",
      "    return ns, out.getvalue(), err",
      // A program that asks input() at the top stops there in the run with no
      // answers, so a function written UNDER that line was never defined: the
      // program's defs, classes and imports are run again on their own after it.
      "def _define(ns):",
      "    import ast",
      "    try:",
      "        tree = ast.parse(_CODE)",
      "    except SyntaxError:",
      "        return",
      "    keep = [n for n in tree.body if isinstance(n, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef, ast.Import, ast.ImportFrom))]",
      "    try:",
      "        exec(compile(ast.Module(body=keep, type_ignores=[]), '<exec>', 'exec'), ns)",
      "    except BaseException:",
      "        pass",
      "def _lines(text, skip):",
      "    return [l.strip() for l in text.splitlines() if l.strip() and l not in skip]",
      "def _same(a, b):",
      "    if isinstance(a, float) or isinstance(b, float):",
      "        try:",
      "            return math.isclose(a, b, rel_tol=1e-9, abs_tol=1e-9)",
      "        except TypeError:",
      "            return False",
      "    return type(a) is type(b) and a == b if isinstance(a, bool) or isinstance(b, bool) else a == b",
      "_base = None",
      "_res = []",
      "for _r in _ROWS:",
      "    if _r['kind'] == 'program':",
      "        del _asked[:]",
      "        _ns, _out, _e = _program(_r['inputs'])",
      "        _said = [l.strip() for l in _out.splitlines() if l.strip()]",
      "        _left = list(_asked)",
      "        _shown = []",
      "        for _l in _said:",
      "            if _l in _left:",
      "                _left.remove(_l)",
      "            else:",
      "                _shown.append(_l)",
      "        _ok = not _e and (_shown == [_r['prints'].strip()] if _r.get('only') else _r['prints'].strip() in _said)",
      "        _res.append({'ok': _ok, 'got': (' / '.join(_shown) if _r.get('only') else (_shown[-1] if _shown else '')), 'error': _e})",
      "        continue",
      "    if _base is None:",
      "        _base = _program([])",
      "        _define(_base[0])",
      "    _ns = _base[0]",
      "    _buf = io.StringIO()",
      "    try:",
      "        with contextlib.redirect_stdout(_buf):",
      "            _v = eval(compile(_r['call'], '<case>', 'eval'), _ns)",
      "        if _r['kind'] == 'callprint':",
      "            _said = [l.strip() for l in _buf.getvalue().splitlines() if l.strip()]",
      "            _res.append({'ok': (_said == [_r['prints'].strip()]) if _r.get('only') else _r['prints'].strip() in _said, 'got': ' / '.join(_said), 'error': ''})",
      "        else:",
      "            _want = eval(compile(_r['want'], '<case>', 'eval'), {})",
      "            _res.append({'ok': _same(_v, _want), 'got': json.dumps(_v) if isinstance(_v, str) else repr(_v), 'error': ''})",
      "    except BaseException as e:",
      "        _res.append({'ok': False, 'got': '', 'error': _err(e) if not isinstance(e, NameError) else type(e).__name__ + ': ' + str(e)})",
      "print('@@PUZZLE-CASES@@' + json.dumps({'rows': _res, 'error': _base[2] if _base else ''}))"
    ]).join("\n");
  }
  function casesAnswer(r) {
    var text = (r && r.text) || "", m = /@@PUZZLE-CASES@@(.*)/.exec(text);
    if (!m) return { rows: null, error: (r && r.error) || "the program couldn't run" };
    try { var d = JSON.parse(m[1]); return { rows: d.rows, error: d.error }; }
    catch (e) { return { rows: null, error: "the program couldn't run" }; }
  }
  /* The table: a case a row — the case, what it should give, theirs, ✓/✗. */
  function drawCases(p, got) {
    var t = el("table", "puzzle-table puzzle-cases");
    var head = el("tr");
    ["Case", "Should give", "Yours", ""].forEach(function (h) { head.appendChild(el("th", "", h)); });
    t.appendChild(head);
    p.target.forEach(function (r, i) {
      var tr = el("tr"), g = got && got[i];
      tr.appendChild(el("td", "puzzle-case", caseText(r)));
      tr.appendChild(el("td", "", caseWant(r)));
      tr.appendChild(el("td", "puzzle-case-got", !g ? "" : g.error ? g.error : r.kind === "call" ? g.got : g.got ? "prints " + g.got : "(nothing)"));
      tr.appendChild(el("td", "puzzle-case-mark", !g ? "○" : g.ok ? "✓" : "✗"));
      if (g) tr.classList.add(g.ok ? "is-pass" : "is-fail");
      t.appendChild(tr);
    });
    return t;
  }

  /* ORDER (`match: order`, a Parsons puzzle; any lesson, Dec 2026): the
     target is a working program; its lines come shuffled (the same for
     everyone: seeded by the puzzle's text), with any `extra:` lines that
     don't belong (`=` for `==`…), and the student builds the program by
     clicking lines in and moving them — no typing, the gentlest kind. With
     `indent: yes` the lines come without their indents and ◀ ▶ set them.
     ▶ Check says the first problem in words, never the answer, and runs
     what they built so they see what their order does. */
  function orderLines(lines) {
    return lines.filter(function (l) { return l.trim(); }).map(function (l) {
      var sp = (/^ */.exec(l.replace(/\t/g, "    ")) || [""])[0].length;
      return { text: l.trim(), indent: Math.round(sp / 4) };
    });
  }
  // The same shuffle for everyone (and every visit): seeded by the puzzle.
  function seededShuffle(list, seed) {
    var a = list.slice(), x = 0;
    for (var i = 0; i < seed.length; i++) x = (x * 31 + seed.charCodeAt(i)) | 0;
    var rnd = function () { x = (x * 1103515245 + 12345) & 0x7fffffff; return x / 0x7fffffff; };
    for (var k = a.length - 1; k > 0; k--) { var j = Math.floor(rnd() * (k + 1)); var t = a[k]; a[k] = a[j]; a[j] = t; }
    // Never handed over already in order.
    if (a.length > 1 && a.every(function (v, n) { return v === list[n]; })) { var f = a.shift(); a.push(f); }
    return a;
  }
  /* What they built ([{text, indent, extra}]) against the target. */
  function judgeOrder(p, built) {
    var no = function (say) { return { solved: false, say: say }; };
    var want = p.target;
    var what = p.steps ? "step" : "line";
    if (!built.length) return no(p.steps ? "Click the steps to put them in order." : "Click the lines to build the program, in order.");
    var bad = built.filter(function (b) { return b.extra; })[0];
    if (bad) return no("“" + bad.text + "” isn't " + (p.steps ? "one of the steps" : "part of this program") + ": take it out (✕).");
    for (var i = 0; i < Math.min(built.length, want.length); i++) {
      // Lines carry their own indents unless `indent: yes`: two with the same
      // words at different depths swapped are still in the wrong place.
      if (built[i].text !== want[i].text || (!p.indent && built[i].indent !== want[i].indent))
        return no((p.steps ? "Step " : "Line ") + (i + 1) + ", “" + built[i].text + "”, is in the wrong place.");
      if (p.indent && built[i].indent !== want[i].indent)
        return no("Line " + (i + 1) + " needs " + (built[i].indent < want[i].indent ? "more indent: it belongs inside the line above it" : "less indent: it doesn't belong inside the line above it") + " (◀ ▶).");
    }
    if (built.length < want.length) return no((p.steps ? "There " + (want.length - built.length === 1 ? "is" : "are") + " " : "Your program needs ") + (want.length - built.length) + " more " + what + (want.length - built.length === 1 ? "" : "s") + (p.steps ? " to place." : "."));
    return { solved: true, say: p.steps ? "🪜 Solved! Every step is in order." : "🧩 Solved! Every line is in its place." };
  }
  /* Whether an order puzzle's built program is run, after it is judged: only
     Python is (the snippet worker is Python). Web Design 1's order puzzles are
     JavaScript lines with no `lang:` (Day 4A, Dec 2026), and running them put
     Python's SyntaxError under "🧩 Solved!", so a puzzle marked `lang: js`, or
     whose lines read as JavaScript, is judged and never run. */
  var JS_LINE = /^\s*(const|let|var|function)\b|;\s*$|=>|\bdocument\.|\bconsole\.log\(|^\s*\}\s*\)?;?\s*$/m;
  function orderRuns(p, code) {
    if (p.lang === "js") return false;
    return !JS_LINE.test(code);
  }

  function orderCode(built, p) {
    return built.map(function (b) { return new Array(b.indent + 1).join("    ") + b.text; }).join("\n") + "\n";
  }

  /* GRID (`match: grid`; loops, nested loops, 2D lists, Dec 2026): the
     target is a picture in letters, a row a line — R red, O orange, Y yellow,
     G green, B blue, P purple, K black, W white, N brown, I pink, . empty —
     drawn as colored squares. The program paints: paint(row, col, "blue"),
     counting from 0 as range() does, ROWS and COLS given; or, for 2D lists,
     builds `grid` (a list of rows of colour names or letters). Its picture is
     drawn beside the target, the squares that differ outlined. */
  var GRID_COLORS = { R: "red", O: "orange", Y: "yellow", G: "green", B: "blue", P: "purple", K: "black", W: "white", N: "brown", I: "pink" };
  var GRID_HEX = { R: "#e5484d", O: "#f2994a", Y: "#f5d547", G: "#3fb950", B: "#3b82f6", P: "#9b59b6", K: "#1f2328", W: "#ffffff", N: "#8b5a2b", I: "#f472b6" };
  function parseGrid(lines) {
    var rows = lines.filter(function (l) { return l.trim() && !/^\s*#/.test(l); }).map(function (l) {
      return l.trim().split(/\s+/).map(function (c) {
        var k = c.toUpperCase();
        if (k !== "." && !GRID_COLORS[k]) throw new Error("“" + c + "” in the grid isn't a color: use " + Object.keys(GRID_COLORS).join(" ") + " or . for empty.");
        return k;
      });
    });
    if (!rows.length) throw new Error("A grid puzzle's target: is the picture, a row a line.");
    rows.forEach(function (r, i) { if (r.length !== rows[0].length) throw new Error("Row " + i + " of the grid has " + r.length + " squares, not " + rows[0].length + "."); });
    return rows;
  }
  function colorWord(k) { return k === "." ? "empty" : GRID_COLORS[k] || k; }
  function judgeGrid(p, got, error) {
    var no = function (say, cell) { return { solved: false, say: say, cell: cell }; };
    if (error) return no("Your program stopped with an error: " + error);
    // A grid list of another size (paint() always fills the target's): its size first.
    var R = p.target.length, C = p.target[0].length;
    if (got && (got.length !== R || got.some(function (row) { return row.length !== C; }))) {
      var widths = got.map(function (row) { return row.length; }), even = widths.every(function (w) { return w === widths[0]; });
      return no("Your grid is " + got.length + " row" + (got.length === 1 ? "" : "s") + (even && got.length ? " by " + widths[0] + " col" + (widths[0] === 1 ? "" : "s") : " with rows of different lengths") +
                ". The target is " + R + " rows by " + C + " cols.");
    }
    var wrong = [];
    p.target.forEach(function (row, r) { row.forEach(function (k, c) { if (!got || !got[r] || got[r][c] !== k) wrong.push([r, c]); }); });
    if (!wrong.length) return { solved: true, say: "🎨 Solved! Your picture matches, square for square." };
    var f = wrong[0], r0 = f[0], c0 = f[1];
    var mine = got && got[r0] ? got[r0][c0] : ".";
    return no("Row " + r0 + ", col " + c0 + " should be " + colorWord(p.target[r0][c0]) + ". Yours is " + colorWord(mine) + "." +
              (wrong.length > 1 ? " (" + wrong.length + " squares are different.)" : ""), f);
  }
  /* The program run with paint() and a blank grid; its picture back as letters. */
  function gridProgram(code, rows, cols) {
    var names = {};
    Object.keys(GRID_COLORS).forEach(function (k) { names[GRID_COLORS[k]] = k; });
    return [
      "import json, traceback"].concat(liftImports(code)).concat([
      "ROWS, COLS = " + rows + ", " + cols,
      "_NAMES = json.loads(" + JSON.stringify(JSON.stringify(names)) + ")",
      "_cells = [['.'] * COLS for _ in range(ROWS)]",
      "_painted = [False]",
      "def _letter(color):",
      "    c = str(color).strip()",
      "    if c.lower() in _NAMES:",
      "        return _NAMES[c.lower()]",
      "    if c.upper() in _NAMES.values() or c in ('.', ''):",
      "        return c.upper() or '.'",
      "    raise ValueError('“%s” isn\\'t a color: use ' % c + ', '.join(_NAMES))",
      "def paint(row, col, color):",
      "    if not (isinstance(row, int) and 0 <= row < ROWS):",
      "        raise ValueError('row %r is off the grid: rows go from 0 to %d' % (row, ROWS - 1))",
      "    if not (isinstance(col, int) and 0 <= col < COLS):",
      "        raise ValueError('col %r is off the grid: cols go from 0 to %d' % (col, COLS - 1))",
      "    _cells[row][col] = _letter(color)",
      "    _painted[0] = True",
      "_ns = {'__name__': '__main__', 'paint': paint, 'ROWS': ROWS, 'COLS': COLS}",
      "_err = ''",
      "try:",
      "    exec(compile(" + JSON.stringify(code) + ", '<exec>', 'exec'), _ns)",
      "    _g = _ns.get('grid')",
      "    if not _painted[0] and isinstance(_g, list) and _g and all(isinstance(r, list) for r in _g):",
      "        _cells = [[_letter(x) if str(x).strip() else '.' for x in r] for r in _g]",
      "except SyntaxError as _e:",
      "    _err = 'Line %s: SyntaxError: %s' % (_e.lineno, _e.msg)",
      "except Exception as _e:",
      "    _at = [f.lineno for f in traceback.extract_tb(_e.__traceback__) if f.filename == '<exec>']",
      "    _err = ('Line %d: ' % _at[-1] if _at else '') + type(_e).__name__ + ': ' + str(_e)",
      "print('@@PUZZLE-GRID@@' + json.dumps({'cells': _cells, 'error': _err}))"
    ]).join("\n");
  }
  function gridAnswer(r) {
    var text = (r && r.text) || "", m = /@@PUZZLE-GRID@@(.*)/.exec(text);
    var printed = text.replace(/@@PUZZLE-GRID@@.*\n?/, "");
    if (!m) return { cells: null, error: (r && r.error) || "the program couldn't run", printed: printed };
    try { var d = JSON.parse(m[1]); return { cells: d.cells, error: d.error, printed: printed }; }
    catch (e) { return { cells: null, error: "the program couldn't run", printed: printed }; }
  }
  /* A picture: colored squares, rows and cols numbered from 0; `want`
     (the target) outlines the squares that differ from it. */
  function drawGrid(cells, want) {
    var rows = cells.length, cols = rows ? cells[0].length : 0;
    var g = el("div", "puzzle-grid");
    g.style.setProperty("--grid-cols", cols + 1);
    g.appendChild(el("span", "puzzle-grid-n", ""));
    for (var c = 0; c < cols; c++) g.appendChild(el("span", "puzzle-grid-n", String(c)));
    cells.forEach(function (row, r) {
      g.appendChild(el("span", "puzzle-grid-n", String(r)));
      row.forEach(function (k, c) {
        var sq = el("span", "puzzle-grid-sq" + (k === "." ? " is-empty" : ""));
        if (k !== ".") sq.style.background = GRID_HEX[k] || "#888";
        sq.title = "row " + r + ", col " + c + ": " + colorWord(k);
        if (want && (!want[r] || want[r][c] !== k)) sq.classList.add("is-diff");
        g.appendChild(sq);
      });
    });
    return g;
  }

  /* TRACE (`match: trace`; variables and loops, Dec 2026): a program shown
     read-only, numbered, its `after:` line marked; students fill in a table
     of what the `watch:` variables hold each time that line has run — a
     prediction stretched out step by step. The puzzle runs the program
     itself (traceProgram: a snapshot taken right after that line) for the
     rows and what's right; Check marks the wrong cells without showing
     what goes in them. */
  function traceProgram(program, after, watch) {
    var lines = program.split("\n");
    var indent = (/^\s*/.exec(lines[after - 1]) || [""])[0];
    lines.splice(after, 0, indent + "_snap()");
    return [
      "import json, traceback",
      "_rows = []",
      "def _show(v):",
      "    if v is None or isinstance(v, (bool, int, float, str)):",
      "        return v",
      "    return {'repr': repr(v)}",
      "def _snap():",
      "    import inspect",
      "    f = inspect.currentframe().f_back",
      "    _rows.append([_show(f.f_locals[w]) if w in f.f_locals else (_show(f.f_globals[w]) if w in f.f_globals else {'missing': True}) for w in " + JSON.stringify(watch) + "])",
      "    if len(_rows) > 50:",
      "        raise RuntimeError('that line ran more than 50 times: too many rows to trace')",
      "_ns = {'__name__': '__main__', '_snap': _snap}",
      "_err = ''",
      "try:",
      "    exec(compile(" + JSON.stringify(lines.join("\n")) + ", '<exec>', 'exec'), _ns)",
      "except Exception as _e:",
      "    _err = type(_e).__name__ + ': ' + str(_e)",
      "print('@@PUZZLE-TRACE@@' + json.dumps({'rows': _rows, 'error': _err}))"
    ].join("\n");
  }
  function traceAnswer(r) {
    var m = /@@PUZZLE-TRACE@@(.*)/.exec((r && r.text) || "");
    if (!m) return { rows: null, error: (r && r.error) || "the program couldn't run" };
    try { return JSON.parse(m[1]); } catch (e) { return { rows: null, error: "the program couldn't run" }; }
  }
  // What a student typed against what the variable held: forgiving where it's only how it's written.
  function sameTyped(typed, v) {
    var t = String(typed == null ? "" : typed).trim();
    if (v && typeof v === "object") return v.repr !== undefined && t === v.repr;
    if (v === null) return t === "None";
    if (typeof v === "boolean") return t.toLowerCase() === (v ? "true" : "false");
    if (typeof v === "number") return t !== "" && !isNaN(+t) && Math.abs(+t - v) < 1e-9;
    var q = /^(["'])(.*)\1$/.exec(t);
    return (q ? q[2] : t) === v;
  }
  function judgeTrace(p, rows, typed) {
    var no = function (say) { return { solved: false, say: say }; };
    var wrong = [], blank = 0;
    rows.forEach(function (row, r) {
      row.forEach(function (v, c) {
        var t = typed[r] && typed[r][c];
        if (t == null || !String(t).trim()) blank++;
        else if (!sameTyped(t, v)) wrong.push([r, c]);
      });
    });
    if (wrong.length) {
      var w = wrong[0], name = p.watch[w[1]];
      return no("Row " + (w[0] + 1) + ": " + name + " isn't right yet." + (w[0] > 0 ? " What did " + name + " hold in the row before, and what happened on line " + p.after + "?" : " What has happened to " + name + " by the time line " + p.after + " has run?") +
                (wrong.length > 1 ? " (" + wrong.length + " boxes to fix.)" : ""));
    }
    if (blank) return no(blank + " box" + (blank === 1 ? " is" : "es are") + " still empty: fill in every row.");
    return { solved: true, say: "🔍 Solved! You traced it exactly, step by step." };
  }

  /* TRAIN (`match: train`; lists, Dec 2026, the teacher: puzzles with "the
     same feel" as the robot — graphical, interactive). A list is a train:
     `start:` its cars, `target:` the train to end with. The program changes
     `train` with list methods, each one recorded as it happens (trainProgram's
     _Train, a list that notes every change) and played back car by car, with
     each car's index under it, so train[0] and pop() are something you see.
     Building a new list instead (train = [...]) isn't the exercise: said so. */
  var CAR_HEX = { red: "#e5484d", orange: "#f2994a", yellow: "#f5d547", green: "#3fb950", blue: "#3b82f6", purple: "#9b59b6",
                  black: "#3a3f44", white: "#f4f4f4", brown: "#8b5a2b", pink: "#f472b6", gray: "#9aa0a6", grey: "#9aa0a6", gold: "#d4a017" };
  function carsOf(text) {
    return String(text || "").split(",").map(function (t) { return t.trim().replace(/^(["'])(.*)\1$/, "$2"); }).filter(Boolean);
  }
  function trainProgram(code, start) {
    return [
      "import json, traceback",
      "_steps = []",
      "class _Train(list):",
      "    def _note(self, what):",
      "        _steps.append({'op': what, 'cars': [str(x) for x in self]})",
      "        if len(_steps) > 200:",
      "            raise RuntimeError('the train has changed 200 times: is a loop running forever?')",
      "def _wrap(name):",
      "    real = getattr(list, name)",
      "    def method(self, *args):",
      "        out = real(self, *args)",
      "        self._note('train.' + name + '(' + ', '.join(repr(a) for a in args) + ')' + ('  →  ' + repr(out) if out is not None else ''))",
      "        return out",
      "    return method",
      "for _n in ('append', 'insert', 'pop', 'remove', 'extend', 'sort', 'reverse', 'clear'):",
      "    setattr(_Train, _n, _wrap(_n))",
      "def _setitem(self, i, v):",
      "    list.__setitem__(self, i, v)",
      "    self._note('train[' + repr(i) + '] = ' + repr(v))",
      "def _delitem(self, i):",
      "    list.__delitem__(self, i)",
      "    self._note('del train[' + repr(i) + ']')",
      "def _iadd(self, other):",
      "    list.extend(self, other)",
      "    self._note('train += ' + repr(other))",
      "    return self",
      "_Train.__setitem__, _Train.__delitem__, _Train.__iadd__ = _setitem, _delitem, _iadd",
      "_first = _Train(json.loads(" + JSON.stringify(JSON.stringify(start)) + "))",
      "_ns = {'__name__': '__main__', 'train': _first}",
      "_err = ''",
      "try:",
      "    exec(compile(" + JSON.stringify(code) + ", '<exec>', 'exec'), _ns)",
      "except SyntaxError as _e:",
      "    _err = 'Line %s: SyntaxError: %s' % (_e.lineno, _e.msg)",
      "except Exception as _e:",
      "    _at = [f.lineno for f in traceback.extract_tb(_e.__traceback__) if f.filename == '<exec>']",
      "    _err = ('Line %d: ' % _at[-1] if _at else '') + type(_e).__name__ + ': ' + str(_e)",
      "_end = _ns.get('train')",
      "print('@@PUZZLE-TRAIN@@' + json.dumps({'steps': _steps, 'error': _err, 'replaced': _end is not _first,",
      "    'final': [str(x) for x in _end] if isinstance(_end, list) else None}))"
    ].join("\n");
  }
  function trainAnswer(r) {
    var text = (r && r.text) || "", m = /@@PUZZLE-TRAIN@@(.*)/.exec(text);
    var printed = text.replace(/@@PUZZLE-TRAIN@@.*\n?/, "");
    if (!m) return { steps: [], final: null, error: (r && r.error) || "the program couldn't run", printed: printed };
    try { var d = JSON.parse(m[1]); d.printed = printed; return d; }
    catch (e) { return { steps: [], final: null, error: "the program couldn't run", printed: printed }; }
  }
  function judgeTrain(p, got) {
    var no = function (say) { return { solved: false, say: say }; };
    if (got.error) return no("Your program stopped with an error: " + got.error);
    if (got.replaced) return no("Change the train with list methods — append, insert, pop, remove — instead of making a new list with train = [ ].");
    var mine = got.final || [], want = p.target;
    for (var i = 0; i < Math.min(mine.length, want.length); i++)
      if (mine[i] !== want[i]) return no("train[" + i + "] should be \"" + want[i] + "\". Yours is \"" + mine[i] + "\".");
    if (mine.length < want.length) return no("Your train has " + mine.length + " car" + (mine.length === 1 ? "" : "s") + "; the target has " + want.length + ". train[" + mine.length + "] should be \"" + want[mine.length] + "\".");
    if (mine.length > want.length) return no("Your train has " + mine.length + " cars; the target has " + want.length + ". Take off \"" + mine[want.length] + "\" (train[" + want.length + "]).");
    if (!got.steps.length && !sameCars(p.trainStart, want)) return no("The train didn't change. Use list methods like train.append(\"green\").");
    return { solved: true, say: "🚂 Solved! Your train matches, car for car." };
  }
  function sameCars(a, b) { return a.length === b.length && a.every(function (x, i) { return x === b[i]; }); }
  /* A train: the engine, then a car per item, its index under it. `fresh`
     marks the cars that arrived in this step, to roll them in. */
  function drawTrain(cars, want, fresh) {
    var t = el("div", "puzzle-train");
    t.appendChild(el("span", "puzzle-engine", "🚂"));
    cars.forEach(function (name, i) {
      var car = el("span", "puzzle-car" + (fresh && fresh[i] ? " is-new" : "") + (want && want[i] !== name ? " is-diff" : ""));
      var hex = CAR_HEX[String(name).toLowerCase()];
      car.style.background = hex || "var(--bg-panel)";
      if (!hex || String(name).toLowerCase() === "white" || String(name).toLowerCase() === "yellow") car.classList.add("is-light");
      car.appendChild(el("span", "puzzle-car-name", name));
      car.appendChild(el("span", "puzzle-car-i", String(i)));
      car.title = "train[" + i + "] is \"" + name + "\"";
      t.appendChild(car);
    });
    if (!cars.length) t.appendChild(el("span", "puzzle-car-none", "(no cars)"));
    return t;
  }

  /* LIGHTS (`match: lights`; nested loops, lists of lists, Dec 2026): a
     board of lights and a show to match, frame by frame. light(row, col,
     colour) and off(row, col) change the lights, clear() turns them all off,
     and show() is a frame — what the lights are at that moment. Lights stay
     on between frames, as real ones do. The target plays on a loop beside it. */
  function lightsProgram(code, rows, cols) {
    var names = {};
    Object.keys(GRID_COLORS).forEach(function (k) { names[GRID_COLORS[k]] = k; });
    names.yellow = "Y"; names.on = "Y";
    return [
      "import json, traceback"].concat(liftImports(code)).concat([
      "ROWS, COLS = " + rows + ", " + cols,
      "_NAMES = json.loads(" + JSON.stringify(JSON.stringify(names)) + ")",
      "_on = [['.'] * COLS for _ in range(ROWS)]",
      "_frames = []",
      "def _where(row, col):",
      "    if not (isinstance(row, int) and 0 <= row < ROWS):",
      "        raise ValueError('row %r is off the board: rows go from 0 to %d' % (row, ROWS - 1))",
      "    if not (isinstance(col, int) and 0 <= col < COLS):",
      "        raise ValueError('col %r is off the board: cols go from 0 to %d' % (col, COLS - 1))",
      "def light(row, col, color='yellow'):",
      "    _where(row, col)",
      "    c = str(color).strip()",
      "    if c.lower() in _NAMES:",
      "        _on[row][col] = _NAMES[c.lower()]",
      "    elif c.upper() in _NAMES.values():",
      "        _on[row][col] = c.upper()",
      "    else:",
      "        raise ValueError('“%s” isn\\'t a color: use ' % c + ', '.join(k for k in _NAMES if k != 'on'))",
      "def off(row, col):",
      "    _where(row, col)",
      "    _on[row][col] = '.'",
      "def clear():",
      "    for r in _on:",
      "        r[:] = ['.'] * COLS",
      "def show():",
      "    _frames.append([r[:] for r in _on])",
      "    if len(_frames) > 60:",
      "        raise RuntimeError('that is 60 frames: is a loop running forever?')",
      "_ns = {'__name__': '__main__', 'light': light, 'off': off, 'clear': clear, 'show': show, 'ROWS': ROWS, 'COLS': COLS}",
      "_err = ''",
      "try:",
      "    exec(compile(" + JSON.stringify(code) + ", '<exec>', 'exec'), _ns)",
      "except SyntaxError as _e:",
      "    _err = 'Line %s: SyntaxError: %s' % (_e.lineno, _e.msg)",
      "except Exception as _e:",
      "    _at = [f.lineno for f in traceback.extract_tb(_e.__traceback__) if f.filename == '<exec>']",
      "    _err = ('Line %d: ' % _at[-1] if _at else '') + type(_e).__name__ + ': ' + str(_e)",
      "print('@@PUZZLE-LIGHTS@@' + json.dumps({'frames': _frames, 'error': _err}))"
    ]).join("\n");
  }
  function lightsAnswer(r) {
    var text = (r && r.text) || "", m = /@@PUZZLE-LIGHTS@@(.*)/.exec(text);
    var printed = text.replace(/@@PUZZLE-LIGHTS@@.*\n?/, "");
    if (!m) return { frames: [], error: (r && r.error) || "the program couldn't run", printed: printed };
    try { var d = JSON.parse(m[1]); d.printed = printed; return d; }
    catch (e) { return { frames: [], error: "the program couldn't run", printed: printed }; }
  }
  function judgeLights(p, got) {
    var no = function (say, frame) { return { solved: false, say: say, frame: frame }; };
    if (got.error) return no("Your program stopped with an error: " + got.error);
    var mine = got.frames || [], want = p.frames;
    if (!mine.length) return no("Nothing was shown: every show() is one frame of the show. Change the lights, then call show().");
    for (var f = 0; f < Math.min(mine.length, want.length); f++) {
      for (var r = 0; r < want[f].length; r++) for (var c = 0; c < want[f][0].length; c++) {
        if (mine[f][r][c] !== want[f][r][c])
          return no("Frame " + (f + 1) + ": row " + r + ", col " + c + " should be " + colorWord(want[f][r][c]).replace("empty", "off") +
                    ". Yours is " + colorWord(mine[f][r][c]).replace("empty", "off") + ".", f);
      }
    }
    if (mine.length < want.length) return no("Your show has " + mine.length + " frame" + (mine.length === 1 ? "" : "s") + "; the target has " + want.length + ". Each show() is one frame.", mine.length);
    if (mine.length > want.length) return no("Your show has " + mine.length + " frames; the target has " + want.length + ". Each show() is one frame.", want.length);
    return { solved: true, say: "✨ Solved! Your light show matches, frame for frame." };
  }
  /* A board of lights: lit squares glow in their colour, unlit ones are dark. */
  function drawLights(cells, want) {
    var g = drawGrid(cells, want);
    g.classList.add("puzzle-lights");
    // The glow is the light's own color (box-shadow's currentColor).
    Array.prototype.forEach.call(g.querySelectorAll(".puzzle-grid-sq"), function (q) { q.style.color = q.style.background; });
    return g;
  }

  /* CONVEYOR (`match: conveyor`; if / elif / else, and / or, Dec 2026): crates
     come down a belt and the program sends each one to a bin. `fields:` names
     the variables a crate's values go into (color, weight); the program is run
     once per crate with them set, and send("left") says where it goes. The
     crates are played down the belt into their bins, a wrong bin flashing. */
  function conveyorProgram(code, fields, crates) {
    return [
      "import json, traceback, io, contextlib",
      "_out = []",
      "_code = compile(" + JSON.stringify(code) + ", '<exec>', 'exec')",
      "for _vals in json.loads(" + JSON.stringify(JSON.stringify(crates.map(function (c) { return c.vals; }))) + "):",
      "    _sent = []",
      "    def send(bin):",
      "        _sent.append(str(bin))",
      "    _ns = dict(zip(" + JSON.stringify(fields) + ", _vals))",
      "    _ns.update({'__name__': '__main__', 'send': send})",
      "    _err = ''",
      "    _buf = io.StringIO()",
      "    try:",
      "        with contextlib.redirect_stdout(_buf):",
      "            exec(_code, _ns)",
      "    except Exception as _e:",
      "        _at = [f.lineno for f in traceback.extract_tb(_e.__traceback__) if f.filename == '<exec>']",
      "        _err = ('Line %d: ' % _at[-1] if _at else '') + type(_e).__name__ + ': ' + str(_e)",
      "    _out.append({'sent': _sent, 'error': _err, 'printed': _buf.getvalue()})",
      "print('@@PUZZLE-BELT@@' + json.dumps(_out))"
    ].join("\n");
  }
  /* The crates a Run sends down the belt: as written, or drawn afresh (random:). */
  function conveyorCrates(p) {
    var n = p.drawn ? (p.random || p.crateLines.length) : p.crateLines.length, out = [];
    for (var i = 0; i < n; i++) {
      var c = p.crateLines[i % p.crateLines.length];
      out.push({ vals: valuesOf(p.drawn ? drawRandom(c.text) : c.text), bin: p.drawn ? null : c.bin });
    }
    return out;
  }
  function conveyorAnswer(r) {
    var text = (r && r.text) || "", m = /@@PUZZLE-BELT@@(.*)/.exec(text);
    if (!m) {
      var e = (r && r.error) || "the program couldn't run";
      return { error: /SyntaxError/.test(e) ? e : e, rows: null };
    }
    try { return { error: "", rows: JSON.parse(m[1]) }; } catch (x) { return { error: "the program couldn't run", rows: null }; }
  }
  function crateName(p, c) {
    return p.fields.map(function (f, i) { return f + " " + (typeof c.vals[i] === "string" ? "\"" + c.vals[i] + "\"" : c.vals[i]); }).join(", ");
  }
  /* Each crate's result: "left" (sent there), "" (sent nowhere), or an error. */
  function judgeConveyor(p, got) {
    if (got.error) return { solved: false, say: "Your program can't run: " + got.error, marks: [] };
    var marks = p.crates.map(function (c, i) {
      var r = got.rows[i] || { sent: [], error: "" };
      return r.error ? "error" : r.sent.length === 1 && r.sent[0] === c.bin ? "ok" : "no";
    });
    var bad = marks.indexOf("error") >= 0 ? marks.indexOf("error") : marks.indexOf("no");
    if (bad < 0) return { solved: true, say: "📦 Solved! Every crate went to the right bin.", marks: marks };
    var c = p.crates[bad], r = got.rows[bad], right = marks.filter(function (m) { return m === "ok"; }).length, say;
    if (r.error) say = "The crate with " + crateName(p, c) + " made your program stop: " + r.error;
    else if (!r.sent.length) say = "The crate with " + crateName(p, c) + " wasn't sent anywhere: every crate needs one send(…). It belongs in " + c.bin + ".";
    else if (r.sent.length > 1) say = "The crate with " + crateName(p, c) + " was sent " + r.sent.length + " times (" + r.sent.join(", ") + "): send each crate once. Is an if missing an else?";
    else if (p.bins.indexOf(r.sent[0]) < 0) say = "There's no bin called “" + r.sent[0] + "”. The bins are " + p.bins.join(", ") + ".";
    else say = "The crate with " + crateName(p, c) + " went to " + r.sent[0] + ". It belongs in " + c.bin + ".";
    return { solved: false, say: say + " (" + right + " of " + p.crates.length + " right.)", marks: marks };
  }
  function crateColor(p, c) {
    for (var i = 0; i < c.vals.length; i++) { var h = CAR_HEX[String(c.vals[i]).toLowerCase()]; if (h) return h; }
    return null;
  }
  function drawCrate(p, c) {
    var b = el("span", "puzzle-crate");
    var hex = crateColor(p, c);
    if (hex) b.style.background = hex;
    if (!hex || hex === CAR_HEX.white || hex === CAR_HEX.yellow) b.classList.add("is-light");
    b.textContent = c.vals.join(" · ");
    b.title = crateName(p, c);
    return b;
  }

  /* LAUNCH (`match: launch`; variables and numbers, no formulas, Dec 2026):
     the program sets an angle and a power and calls launch(angle, power);
     the ball flies on a real arc (g = 9.8) and lands where it lands. Students
     change the numbers until it lands on the target (within HIT_M) — told
     how far short or long each shot was — and, with a wall: in the way,
     high enough to clear it. Each target needs a shot of its own. */
  var G = 9.8, HIT_M = 0.6;
  function launchProgram(code) {
    return [
      "import json, traceback",
      "_shots = []",
      "def launch(angle, power):",
      "    for name, v, lo, hi in (('angle', angle, 0, 90), ('power', power, 0, 40)):",
      "        if isinstance(v, bool) or not isinstance(v, (int, float)):",
      "            raise TypeError('the %s must be a number, like 45, not %r' % (name, v))",
      "        if not lo <= v <= hi:",
      "            raise ValueError('the %s has to be from %d to %d, not %r' % (name, lo, hi, v))",
      "    _shots.append([float(angle), float(power)])",
      "    if len(_shots) > 20:",
      "        raise RuntimeError('that is 20 launches: is a loop running forever?')",
      "_ns = {'__name__': '__main__', 'launch': launch}",
      "_err = ''",
      "try:",
      "    exec(compile(" + JSON.stringify(code) + ", '<exec>', 'exec'), _ns)",
      "except SyntaxError as _e:",
      "    _err = 'Line %s: SyntaxError: %s' % (_e.lineno, _e.msg)",
      "except Exception as _e:",
      "    _at = [f.lineno for f in traceback.extract_tb(_e.__traceback__) if f.filename == '<exec>']",
      "    _err = ('Line %d: ' % _at[-1] if _at else '') + type(_e).__name__ + ': ' + str(_e)",
      "print('@@PUZZLE-LAUNCH@@' + json.dumps({'shots': _shots, 'error': _err}))"
    ].join("\n");
  }
  function launchAnswer(r) {
    var text = (r && r.text) || "", m = /@@PUZZLE-LAUNCH@@(.*)/.exec(text);
    var printed = text.replace(/@@PUZZLE-LAUNCH@@.*\n?/, "");
    if (!m) return { shots: [], error: (r && r.error) || "the program couldn't run", printed: printed };
    try { var d = JSON.parse(m[1]); d.printed = printed; return d; }
    catch (e) { return { shots: [], error: "the program couldn't run", printed: printed }; }
  }
  /* One shot's flight: where it lands, or where the wall stopped it. */
  function flight(p, angle, power) {
    var th = angle * Math.PI / 180, vx = power * Math.cos(th), vy = power * Math.sin(th);
    var land = vx > 1e-9 ? 2 * vx * vy / G : 0;
    if (p.wall && land > p.wall.x && vx > 1e-9) {
      var t = p.wall.x / vx, y = vy * t - G * t * t / 2;
      if (y < p.wall.h) return { land: p.wall.x, wall: true, y: Math.max(0, y), vx: vx, vy: vy };
    }
    return { land: land, wall: false, vx: vx, vy: vy };
  }
  function meters(x) { return (Math.round(x * 10) / 10).toFixed(1).replace(/\.0$/, "") + " m"; }
  function judgeLaunch(p, got) {
    var no = function (say) { return { solved: false, say: say }; };
    if (got.error) return no("Your program stopped with an error: " + got.error);
    if (!got.shots.length) return no("Nothing was launched: call launch(angle, power) with your numbers.");
    var flights = got.shots.map(function (s) { return flight(p, s[0], s[1]); });
    var missed = p.targets.filter(function (x) { return !flights.some(function (f) { return !f.wall && Math.abs(f.land - x) <= HIT_M; }); });
    if (!missed.length) return { solved: true, say: "🎯 Solved! " + (p.targets.length > 1 ? "Every target hit." : "A direct hit.") };
    var x = missed[0];
    // The shot meant for it: the nearest one (or the only one).
    var best = flights.reduce(function (a, f) { return !a || Math.abs(f.land - x) < Math.abs(a.land - x) ? f : a; }, null);
    var which = p.targets.length > 1 ? "The target at " + meters(x) + " wasn't hit. Your closest shot " : "Your shot ";
    if (best.wall) return no(which + "hit the wall " + meters(p.wall.x) + " away: it has to go higher. A bigger angle sends it higher.");
    var off = best.land - x;
    return no(which + "landed at " + meters(best.land) + ": " + meters(Math.abs(off)) + (off < 0 ? " short" : " too far") + ". The target is at " + meters(x) + "." +
              (p.targets.length > 1 && got.shots.length < p.targets.length ? " Each target needs its own launch( )." : ""));
  }
  /* The field: the launcher at 0, the targets, the wall, and a shot's arc
     drawn as it flies. Returns {el, fly(shots, done)}. */
  function drawField(p) {
    var NS = "http://www.w3.org/2000/svg", far = Math.max.apply(null, p.targets) + 4;
    var W = 420, H = 190, sx = (W - 30) / far, base = H - 26;
    var high = Math.max(far * 0.45, p.wall ? p.wall.h + 2 : 0), sy = Math.min(sx, (base - 10) / high);
    var X = function (m) { return 16 + m * sx; }, Y = function (m) { return base - m * sy; };
    var svg = document.createElementNS(NS, "svg");
    svg.setAttribute("viewBox", "0 0 " + W + " " + H);
    svg.setAttribute("class", "puzzle-field");
    var mk = function (tag, attrs, text) {
      var n = document.createElementNS(NS, tag);
      Object.keys(attrs).forEach(function (k) { n.setAttribute(k, attrs[k]); });
      if (text !== undefined) n.textContent = text;
      svg.appendChild(n); return n;
    };
    mk("line", { x1: 0, y1: base, x2: W, y2: base, class: "puzzle-ground" });
    for (var m = 0; m <= far; m += (far > 40 ? 10 : 5)) mk("text", { x: X(m), y: H - 8, class: "puzzle-pt-x" }, m + " m");
    p.targets.forEach(function (x) {
      mk("rect", { x: X(x - HIT_M), y: base - 5, width: 2 * HIT_M * sx, height: 8, class: "puzzle-pad" });
      mk("text", { x: X(x), y: base - 10, class: "puzzle-flagmark" }, "🎯");
    });
    if (p.wall) mk("rect", { x: X(p.wall.x) - 4, y: Y(p.wall.h), width: 8, height: base - Y(p.wall.h), class: "puzzle-launch-wall" });
    mk("text", { x: X(0) - 2, y: base - 4, class: "puzzle-launcher" }, "🛸");
    var arcs = [];
    return {
      el: svg,
      clear: function () { arcs.forEach(function (a) { a.remove(); }); arcs = []; },
      fly: function (shots, done) {
        var i = 0;
        (function next() {
          if (i >= shots.length) return done();
          var f = flight(p, shots[i][0], shots[i][1]), pts = [], N = 40;
          var tEnd = f.vx > 1e-9 ? f.land / f.vx : 0;
          for (var k = 0; k <= N; k++) {
            var t = tEnd * k / N;
            pts.push(X(f.vx * t) + "," + Y(Math.max(0, f.vy * t - G * t * t / 2)));
          }
          var path = mk("polyline", { points: pts[0], class: "puzzle-arc" });
          var ball = mk("circle", { r: 5, cx: X(0), cy: base, class: "puzzle-ball" });
          arcs.push(path, ball);
          var k2 = 0;
          (function step() {
            k2++;
            path.setAttribute("points", pts.slice(0, k2 + 1).join(" "));
            var xy = pts[Math.min(k2, N)].split(",");
            ball.setAttribute("cx", xy[0]); ball.setAttribute("cy", xy[1]);
            if (k2 < N) return setTimeout(step, 25);
            var hit = !f.wall && p.targets.some(function (x) { return Math.abs(f.land - x) <= HIT_M; });
            ball.setAttribute("class", "puzzle-ball " + (hit ? "is-hit" : "is-miss"));
            path.setAttribute("data-land", f.land.toFixed(2));
            i++;
            setTimeout(next, 300);
          })();
        })();
      }
    };
  }

  function judgeData(p, got, error) {
    var no = function (say) { return { solved: false, say: say }; };
    if (error) return no("Your program stopped with an error: " + error);
    got = got || {};
    for (var i = 0; i < p.target.length; i++) {
      var w = p.target[i], name = w.name, want = w.value;
      if (!Object.prototype.hasOwnProperty.call(got, name)) return no("There's no variable called " + name + " yet. The target has " + name + ", " + kindOf(want) + ".");
      var v = got[name];
      var same = function (k) { return v && typeof v === "object" && k in v; };
      if (want && typeof want === "object" && "frame" in want) {
        if (!same("frame")) return no(name + " is " + kindOf(v) + ". In the target it's a table (a DataFrame): pd.DataFrame( ) makes one.");
        var a = v.frame, b = want.frame;
        if (a.cols.length !== b.cols.length) return no(name + " has " + a.cols.length + " column" + (a.cols.length === 1 ? "" : "s") + ": " + a.cols.join(", ") + ". The target has " + b.cols.length + ": " + b.cols.join(", ") + ".");
        for (var c = 0; c < b.cols.length; c++)
          if (String(a.cols[c]) !== b.cols[c]) return no("Column " + (c + 1) + " of " + name + " is “" + a.cols[c] + "”. In the target it's “" + b.cols[c] + "”.");
        if (a.rows.length !== b.rows.length) return no(name + " has " + a.rows.length + " row" + (a.rows.length === 1 ? "" : "s") + ". The target has " + b.rows.length + ".");
        for (var r = 0; r < b.rows.length; r++)
          for (c = 0; c < b.cols.length; c++)
            if (!sameData(a.rows[r][c], b.rows[r][c])) return no("In row " + (r + 1) + " of " + name + ", " + b.cols[c] + " is " + pyText(a.rows[r][c]) + ". In the target it's " + pyText(b.rows[r][c]) + ".");
        continue;
      }
      if (want && typeof want === "object" && "list" in want) {
        if (!same("list")) return no(name + " is " + kindOf(v) + ". In the target it's a list.");
        if (v.list.length !== want.list.length) return no(name + " has " + v.list.length + " item" + (v.list.length === 1 ? "" : "s") + ". The target has " + want.list.length + ".");
        for (var k = 0; k < want.list.length; k++)
          if (!sameData(v.list[k], want.list[k])) return no(name + "[" + k + "] is " + pyText(v.list[k]) + ". In the target it's " + pyText(want.list[k]) + ".");
        continue;
      }
      if (want && typeof want === "object" && "dict" in want) {
        if (!same("dict")) return no(name + " is " + kindOf(v) + ". In the target it's a dictionary.");
        for (k = 0; k < want.dict.length; k++) {
          var key = want.dict[k][0], hit = v.dict.filter(function (p) { return sameData(p[0], key); })[0];
          if (!hit) return no(name + " has no key " + pyText(key) + ". In the target, " + name + "[" + pyText(key) + "] is " + pyText(want.dict[k][1]) + ".");
          if (!sameData(hit[1], want.dict[k][1])) return no(name + "[" + pyText(key) + "] is " + pyText(hit[1]) + ". In the target it's " + pyText(want.dict[k][1]) + ".");
        }
        var extra = v.dict.filter(function (p) { return !want.dict.some(function (kv) { return sameData(p[0], kv[0]); }); })[0];
        if (extra) return no(name + " has the key " + pyText(extra[0]) + ", which the target doesn't.");
        continue;
      }
      if (!sameData(v, want)) return no(name + " is " + pyText(v) + ". In the target it's " + pyText(want) + ".");
    }
    return { solved: true, say: "📦 Solved! Your data matches the target." };
  }
  /* The program, run for the target's variables: each turned into what the
     page draws — lists, dictionaries, pandas tables (and a Series as a
     list), numbers (numpy's too), words; NaN as None, as JSON can't hold it. */
  function dataProgram(code, names) {
    return [
      "import json, traceback, math, sys"].concat(liftImports(code)).concat([
      "_ns = {'__name__': '__main__'}",
      "_err = ''",
      "try:",
      "    exec(compile(" + JSON.stringify(code) + ", '<exec>', 'exec'), _ns)",
      "except SyntaxError as _e:",
      "    _err = 'Line %s: SyntaxError: %s' % (_e.lineno, _e.msg)",
      "except Exception as _e:",
      "    _at = [f.lineno for f in traceback.extract_tb(_e.__traceback__) if f.filename == '<exec>']",
      "    _err = ('Line %d: ' % _at[-1] if _at else '') + type(_e).__name__ + ': ' + str(_e)",
      "def _ser(v):",
      "    if hasattr(v, 'item') and not hasattr(v, 'columns') and getattr(v, 'ndim', 0) == 0:",
      "        v = v.item()",
      "    if v is None or isinstance(v, (bool, str)):",
      "        return v",
      "    if isinstance(v, float):",
      "        return None if math.isnan(v) else v",
      "    if isinstance(v, int):",
      "        return {'int': v}",
      "    if 'pandas' in sys.modules:",
      "        import pandas as _pd",
      "        if isinstance(v, _pd.DataFrame):",
      "            return {'frame': {'cols': [str(c) for c in v.columns], 'rows': [[_ser(x) for x in r] for r in v.itertuples(index=False)]}}",
      "        if isinstance(v, _pd.Series):",
      "            return {'list': [_ser(x) for x in v.tolist()]}",
      "    if isinstance(v, (list, tuple)):",
      "        return {'list': [_ser(x) for x in v]}",
      "    if isinstance(v, dict):",
      "        return {'dict': [[_ser(k), _ser(x)] for k, x in v.items()]}",
      "    return {'repr': repr(v)}",
      "_out = {}",
      "for _k in " + JSON.stringify(names) + ":",
      "    if _k in _ns:",
      "        _out[_k] = _ser(_ns[_k])",
      "print('@@PUZZLE-DATA@@' + json.dumps({'vars': _out, 'error': _err}))"
    ]).join("\n");
  }
  function dataAnswer(r) {
    var text = (r && r.text) || "", m = /@@PUZZLE-DATA@@(.*)/.exec(text);
    var printed = text.replace(/@@PUZZLE-DATA@@.*\n?/, "");
    if (!m) return { vars: null, error: (r && r.error) || "the program couldn't run", printed: printed };
    try { var d = JSON.parse(m[1]); return { vars: d.vars, error: d.error, printed: printed }; }
    catch (e) { return { vars: null, error: "the program couldn't run", printed: printed }; }
  }
  /* One variable drawn: its name, then a list as numbered boxes, a
     dictionary as key → value rows, a table as a table, anything else as
     its value. `want`: the target's value, to mark what differs. */
  function drawData(name, v, want) {
    var card = el("div", "puzzle-data");
    card.appendChild(el("div", "puzzle-data-name", name));
    var body;
    if (v && typeof v === "object" && "frame" in v) {
      var wf = want && typeof want === "object" && "frame" in want ? want.frame : null;
      body = drawTable(v.frame.cols, v.frame.rows.map(function (r) { return r.map(pyCell); }));
      if (wf) Array.prototype.forEach.call(body.querySelectorAll("tr"), function (tr, r) {
        if (!r) return;
        Array.prototype.forEach.call(tr.children, function (td, c) {
          var w = wf.rows[r - 1];
          if (!w || !sameData(v.frame.rows[r - 1][c], w[c])) td.classList.add("is-diff");
        });
      });
    } else if (v && typeof v === "object" && "list" in v) {
      body = el("div", "puzzle-list");
      v.list.forEach(function (x, k) {
        var cell = el("div", "puzzle-list-cell");
        cell.appendChild(el("span", "puzzle-list-val", pyText(x)));
        cell.appendChild(el("span", "puzzle-list-i", String(k)));
        if (want && want.list && !sameData(x, want.list[k])) cell.classList.add("is-diff");
        body.appendChild(cell);
      });
      if (!v.list.length) body.appendChild(el("span", "dim small", "[ ] empty"));
    } else if (v && typeof v === "object" && "dict" in v) {
      body = el("div", "puzzle-dict");
      v.dict.forEach(function (kv) {
        var row = el("div", "puzzle-obj-row");
        row.appendChild(el("span", "puzzle-obj-attr", pyText(kv[0])));
        row.appendChild(el("span", "puzzle-obj-eq", " : "));
        row.appendChild(el("span", "puzzle-obj-val", pyText(kv[1])));
        if (want && want.dict) {
          var w = want.dict.filter(function (p) { return sameData(p[0], kv[0]); })[0];
          row.classList.add(w && sameData(kv[1], w[1]) ? "is-same" : "is-diff");
        }
        body.appendChild(row);
      });
      if (!v.dict.length) body.appendChild(el("span", "dim small", "{ } empty"));
    } else {
      body = el("div", "puzzle-data-val", pyText(v));
      if (want !== undefined && !sameData(v, want)) body.classList.add("is-diff");
    }
    card.appendChild(body);
    return card;
  }
  // A table cell as the page shows it: words bare, numbers as numbers.
  function pyCell(v) { return typeof v === "string" ? v : pyText(v); }

  /* What the program made ({objects: [{name, cls, attrs}], error}) against the target. */
  function judgeObjects(p, got, error) {
    var no = function (say) { return { solved: false, say: say }; };
    if (error) return no("Your program stopped with an error: " + error);
    var mine = {};
    (got || []).forEach(function (o) { mine[o.name] = o; });
    for (var i = 0; i < p.target.length; i++) {
      var w = p.target[i], o = mine[w.name];
      if (!o) return no("There's no object called " + w.name + " yet. Make it from the " + w.cls + " class: " + w.name + " = " + w.cls + "(…)");
      if (o.cls !== w.cls) return no(w.name + " is a " + o.cls + " object. In the target it's a " + w.cls + ".");
      for (var k = 0; k < w.attrs.length; k++) {
        var a = w.attrs[k];
        if (!Object.prototype.hasOwnProperty.call(o.attrs, a.name))
          return no(w.name + " has no " + a.name + ". In the target, " + w.name + "." + a.name + " is " + pyText(a.value) + ".");
        if (!sameAttr(o.attrs[a.name], a.value))
          return no(w.name + "." + a.name + " is " + pyText(o.attrs[a.name]) + ". In the target it's " + pyText(a.value) + ".");
      }
      var extra = Object.keys(o.attrs).filter(function (n) { return !w.attrs.some(function (a) { return a.name === n; }); });
      if (extra.length) return no(w.name + " has " + extra.map(function (n) { return n; }).join(", ") + ", which the target's " + w.name + " doesn't.");
    }
    return { solved: true, say: "🧩 Solved! Your objects match the target, attribute for attribute." };
  }
  /* The program, run so its objects can be read: every variable holding an
     object of a class the program defined, with its attributes. Ints are
     marked (1 and 1.0 are different values to Python, and the target's
     `energy=6` means an int); anything else odd is shown as its repr. */
  /* The program runs from inside a string (exec), where the worker's
     package loader can't see its imports — it reads the code's own import
     lines — so pandas wouldn't be fetched and `import pandas` would fail.
     Each module the program imports is imported here first, as a real
     line, in a try: a module that doesn't exist is the program's own
     error to report, on its own line. */
  function liftImports(code) {
    var mods = {}, m, re = /^\s*(?:import\s+([\w.]+(?:\s+as\s+\w+)?(?:\s*,\s*[\w.]+(?:\s+as\s+\w+)?)*)|from\s+([\w.]+)\s+import\b)/gm;
    while ((m = re.exec(String(code || "")))) {
      (m[1] ? m[1].split(",") : [m[2]]).forEach(function (part) {
        var name = part.trim().split(/\s+/)[0].split(".")[0];
        if (/^[A-Za-z_]\w*$/.test(name)) mods[name] = true;
      });
    }
    return Object.keys(mods).map(function (n) { return "try:\n    import " + n + "\nexcept Exception:\n    pass"; });
  }

  function objectsProgram(code) {
    return [
      "import json, traceback"].concat(liftImports(code)).concat([
      "_ns = {'__name__': '__main__'}",
      "_err = ''",
      "try:",
      "    exec(compile(" + JSON.stringify(code) + ", '<exec>', 'exec'), _ns)",
      "except SyntaxError as _e:",
      "    _err = 'Line %s: SyntaxError: %s' % (_e.lineno, _e.msg)",
      "except Exception as _e:",
      "    _at = [f.lineno for f in traceback.extract_tb(_e.__traceback__) if f.filename == '<exec>']",
      "    _err = ('Line %d: ' % _at[-1] if _at else '') + type(_e).__name__ + ': ' + str(_e)",
      "def _val(v):",
      "    if v is None or isinstance(v, (bool, str, float)):",
      "        return v",
      "    if isinstance(v, int):",
      "        return {'int': v}",
      "    return {'repr': repr(v)}",
      "_objs = []",
      "for _k, _v in list(_ns.items()):",
      "    if _k.startswith('_') or isinstance(_v, type) or type(_v).__module__ != '__main__':",
      "        continue",
      "    try:",
      "        _a = vars(_v)",
      "    except TypeError:",
      "        continue",
      "    _objs.append({'name': _k, 'cls': type(_v).__name__, 'attrs': {k: _val(v) for k, v in _a.items()}})",
      "print('@@PUZZLE-OBJ@@' + json.dumps({'objects': _objs, 'error': _err}))"
    ]).join("\n");
  }
  function objectsAnswer(r) {
    var text = (r && r.text) || "", m = /@@PUZZLE-OBJ@@(.*)/.exec(text);
    var printed = text.replace(/@@PUZZLE-OBJ@@.*\n?/, "");
    if (!m) return { objects: null, error: (r && r.error) || "the program couldn't run", printed: printed };
    try { var d = JSON.parse(m[1]); return { objects: d.objects, error: d.error, printed: printed }; }
    catch (e) { return { objects: null, error: "the program couldn't run", printed: printed }; }
  }
  /* A card: "rex : Pet", then an attribute a row. `mark`: the target's
     object it's checked against, so the rows that differ show it. */
  function drawObject(o, attrs, mark) {
    var card = el("div", "puzzle-obj");
    var head = el("div", "puzzle-obj-head");
    head.appendChild(el("span", "puzzle-obj-name", o.name));
    head.appendChild(el("span", "puzzle-obj-cls", " : " + o.cls));
    card.appendChild(head);
    attrs.forEach(function (a) {
      var row = el("div", "puzzle-obj-row");
      row.appendChild(el("span", "puzzle-obj-attr", a.name));
      row.appendChild(el("span", "puzzle-obj-eq", " = "));
      row.appendChild(el("span", "puzzle-obj-val", pyText(a.value)));
      if (mark) {
        var w = mark.attrs.filter(function (x) { return x.name === a.name; })[0];
        row.classList.add(w && sameAttr(a.value, w.value) ? "is-same" : "is-diff");
      }
      card.appendChild(row);
    });
    if (!attrs.length) card.appendChild(el("div", "puzzle-obj-row dim", "(no attributes)"));
    if (mark) card.classList.add(mark.cls === o.cls ? "is-match" : "is-diff");
    return card;
  }

  /* A SQL puzzle's target: the header row, then a row a line, cells split
     by | (a Markdown table's outer bars and --- line allowed). */
  function parseTable(lines) {
    var rows = lines.map(function (l) { return l.trim(); }).filter(function (l) { return l && !/^\|?\s*:?-{2,}/.test(l); })
      .map(function (l) { return l.replace(/^\|/, "").replace(/\|$/, "").split("|").map(function (c) { return c.trim(); }); });
    if (rows.length < 2) throw new Error("A SQL puzzle's target: is the column names, then at least one row, cells split by |.");
    rows.forEach(function (r, i) {
      if (r.length !== rows[0].length) throw new Error("Row " + i + " of the target has " + r.length + " cells, not " + rows[0].length + ".");
    });
    return { cols: rows[0], rows: rows.slice(1) };
  }

  /* SQL: a cell of the student's result against the target's: numbers as
     numbers (3 is 3.0), NULL as NULL, words exactly but for the spaces round them. */
  function sameCell(got, want) {
    if (got === null || got === undefined) return /^null$/i.test(want);
    if (typeof got === "number" && /^-?\d+(\.\d+)?$/.test(want)) return Math.abs(got - +want) < 1e-9;
    return String(got).trim() === String(want).trim();
  }
  function cellText(v) { return v === null || v === undefined ? "NULL" : String(v); }

  /* SQL: the query's result ({cols, rows} or null when nothing SELECTed)
     against the target. */
  function judgeTable(p, got, error) {
    var no = function (say) { return { solved: false, say: say }; };
    if (error) return no("Your SQL has an error: " + error);
    if (!got) return no("Your SQL didn't SELECT anything. The result is what the last SELECT shows.");
    var t = p.target;
    if (got.cols.length !== t.cols.length) return no("Your result has " + got.cols.length + " column" + (got.cols.length === 1 ? "" : "s") + ". The target has " + t.cols.length + ": " + t.cols.join(", ") + ".");
    for (var c = 0; c < t.cols.length; c++)
      if (String(got.cols[c]).toLowerCase() !== t.cols[c].toLowerCase()) return no("Column " + (c + 1) + " is named “" + got.cols[c] + "”. In the target it's “" + t.cols[c] + "”.");
    if (got.rows.length !== t.rows.length) return no("Your result has " + got.rows.length + " row" + (got.rows.length === 1 ? "" : "s") + ". The target has " + t.rows.length + ".");
    var sameRow = function (r, w) { return w.every(function (v, k) { return sameCell(r[k], v); }); };
    /* The same rows, in any order: each target row matched to one of theirs,
       cell by cell (as the answer is judged), not as text — 1.5 is the
       target's 1.50, which a text comparison missed. */
    var sameRows = function () {
      var used = [];
      return t.rows.every(function (w) {
        for (var j = 0; j < got.rows.length; j++)
          if (!used[j] && sameRow(got.rows[j], w)) { used[j] = true; return true; }
        return false;
      });
    };
    if (p.anyOrder) {
      if (sameRows()) return { solved: true, say: "🗃️ Solved! Your result matches the target, row for row." };
      return no("Your rows aren't the target's. The target has " + t.rows.map(function (r) { return r.join(" | "); }).join("; ") + ".");
    }
    for (var i = 0; i < t.rows.length; i++) {
      if (!sameRow(got.rows[i], t.rows[i])) {
        // The same rows in another order: say so — ORDER BY is the fix.
        if (sameRows()) return no("Your rows are right, but in a different order. The target's order: sort it with ORDER BY.");
        return no("Row " + (i + 1) + " is " + got.rows[i].map(cellText).join(" | ") + ". In the target it's " + t.rows[i].join(" | ") + ".");
      }
    }
    return { solved: true, say: "🗃️ Solved! Your result matches the target, row for row." };
  }

  /* PAGES: what a page shows, element by element, for comparing two of them:
     each element in the body in order, its tag, its own text (not its
     children's), the attributes a page shows by, and its COMPUTED styles —
     so a colour set in a <style>, inline or by a class all count the same,
     and only what shows is compared. */
  var PAGE_STYLES = ["color", "background-color", "font-size", "font-weight", "font-style", "font-family",
    "text-align", "text-decoration-line", "text-transform", "border-top-width", "border-top-style", "border-top-color",
    "border-top-left-radius", "padding-top", "padding-left", "margin-top", "margin-left", "width", "height", "display", "list-style-type"];
  var PAGE_ATTRS = ["type", "placeholder", "src", "href", "alt", "value"];
  var SKIP_TAGS = { SCRIPT: 1, STYLE: 1, NOSCRIPT: 1, TEMPLATE: 1, LINK: 1, META: 1 };
  function snapshot(doc) {
    var out = { title: (doc.title || "").trim(), els: [] }, win = doc.defaultView;
    Array.prototype.forEach.call(doc.body ? doc.body.querySelectorAll("*") : [], function (e) {
      if (SKIP_TAGS[e.tagName]) return;
      var text = Array.prototype.filter.call(e.childNodes, function (n) { return n.nodeType === 3; })
        .map(function (n) { return n.textContent; }).join(" ").replace(/\s+/g, " ").trim();
      var cs = win.getComputedStyle(e), style = {}, attrs = {};
      PAGE_STYLES.forEach(function (k) { style[k] = cs.getPropertyValue(k); });
      PAGE_ATTRS.forEach(function (k) { if (e.hasAttribute(k)) attrs[k] = e.getAttribute(k); });
      out.els.push({ tag: e.tagName.toLowerCase(), text: text, style: style, attrs: attrs });
    });
    return out;
  }
  function hexOf(v) {
    var m = /^rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?\)$/.exec(String(v).trim());
    if (!m) return v;
    if (m[4] !== undefined && +m[4] === 0) return "transparent";
    return "#" + [m[1], m[2], m[3]].map(function (x) { return (+x).toString(16).padStart(2, "0"); }).join("");
  }
  /* PHP's error for a student: the runtime's answer is "PHP.run() failed
     with exit code 255", then PHP's page and its stderr. PHP's own sentence
     is in there: "PHP Parse error:  syntax error, … in /internal/eval.php on
     line 2" — that, with the line, and nothing else. */
  function phpError(err) {
    if (!err) return "";
    var m = /PHP ([A-Za-z ]*error):\s*(.*?) in \/internal\/eval\.php on line (\d+)/i.exec(String(err));
    if (m) return m[1].charAt(0).toUpperCase() + m[1].slice(1) + " on line " + m[3] + ": " + m[2].replace(/\s+/g, " ").trim();
    return String(err).split("\n")[0];
  }
  function nth(i) { var n = i + 1, s = ["th", "st", "nd", "rd"], v = n % 100; return n + (s[(v - 20) % 10] || s[v] || s[0]); }
  /* Two snapshots: the first difference, said as a student would look for it. */
  function judgePage(want, got, error) {
    var no = function (say) { return { solved: false, say: say }; };
    if (error) return no("Your PHP stopped with an error: " + error);
    if (want.title !== got.title) return no("The page's title is “" + got.title + "”. The target's is “" + want.title + "”.");
    var n = Math.min(want.els.length, got.els.length), i;
    /* What's ON the page first — tags, words, attributes, and one element
       too few or too many — then how it looks: a missing <li> makes its
       <ul> shorter too, and "your <ul> has height: 18px" was said for it. */
    for (i = 0; i < n; i++) {
      var a = got.els[i], b = want.els[i], name = "<" + b.tag + ">";
      if (a.tag !== b.tag) return no("The " + nth(i) + " element on your page is <" + a.tag + ">. In the target it's " + name + ".");
      if (a.text !== b.text) return no("Your " + name + " says “" + a.text + "”. The target's says “" + b.text + "”.");
      for (var k = 0; k < PAGE_ATTRS.length; k++) {
        var at = PAGE_ATTRS[k];
        if ((a.attrs[at] || "") !== (b.attrs[at] || "")) return no("Your " + name + "'s " + at + " is “" + (a.attrs[at] || "") + "”. The target's is “" + (b.attrs[at] || "") + "”.");
      }
    }
    if (got.els.length < want.els.length) return no("The target has more after that: next is a <" + want.els[n].tag + ">" + (want.els[n].text ? " that says “" + want.els[n].text + "”" : "") + ".");
    if (got.els.length > want.els.length) return no("Your page has more than the target: a <" + got.els[n].tag + ">" + (got.els[n].text ? " that says “" + got.els[n].text + "”" : "") + " that the target doesn't have.");
    for (i = 0; i < n; i++) {
      a = got.els[i]; b = want.els[i]; name = "<" + b.tag + ">";
      for (var j = 0; j < PAGE_STYLES.length; j++) {
        var st = PAGE_STYLES[j], x = a.style[st], y = b.style[st];
        if (x === y) continue;
        if (/color/.test(st)) { x = hexOf(x); y = hexOf(y); if (x === y) continue; }
        return no("Your " + name + (b.text ? " (“" + b.text.slice(0, 30) + "”)" : "") + " has " + st + ": " + x + ". The target's has " + st + ": " + y + ".");
      }
    }
    return { solved: true, say: "🖼️ Solved! Your page matches the target." };
  }

  /* THE ROBOT IN JAVASCRIPT (`lang: js`, a web lesson): the same robot as
     snippet_worker.js's ROBOT, step for step, run in a Worker made for each
     run — the student's script never touches the page, and one that never
     ends is ended (JS_LIMIT_MS) by terminating the worker, which a loop
     inside the page itself could never be. Written as a function so it can
     be read here; it is turned into the worker's source by toString(). */
  function jsRobotWorker() {
    onmessage = function (e) {
      var d = e.data, logs = [], events = [], grid = d.grid, at = d.at.slice(), gems = {}, MAX = 500;
      var lamps = {}, lit = {}, doors = {}, keys = {}, locks = {}, gates = {}, switches = {}, coins = {}, carry = 0, gotCoins = 0;
      grid.forEach(function (row, r) { row.forEach(function (k, c) {
        if (k === "G") gems[r + "," + c] = true;
        if (k === "L") lamps[r + "," + c] = true;
        if (k === "D") doors[r + "," + c] = true;
        if (k === "K") keys[r + "," + c] = true;
        if (k === "X") locks[r + "," + c] = true;
        if (k === "=") gates[r + "," + c] = true;
        if (k === "S") switches[r + "," + c] = true;
        if (k === "C") coins[r + "," + c] = true;
      }); });
      var WAYS = { right: [0, 1], r: [0, 1], left: [0, -1], l: [0, -1], up: [-1, 0], u: [-1, 0], down: [1, 0], d: [1, 0] };
      function left() { return Object.keys(gems).length; }
      function way(w) {
        var k = typeof w === "string" ? w.trim().toLowerCase() : "";
        if (WAYS[k]) return WAYS[k];
        throw new Error('the robot knows "right", "left", "up" and "down", not ' + JSON.stringify(w));
      }
      function count(n) {
        if (n === undefined) return 1;
        if (typeof n !== "number" || n !== Math.floor(n)) throw new TypeError("the number of steps must be a whole number, like 3, not " + JSON.stringify(n));
        if (n < 0) throw new RangeError("the robot can't take " + n + " steps");
        return n;
      }
      function free(r, c) {
        if (r < 0 || c < 0 || r >= grid.length || c >= grid[0].length) return "edge";
        if (grid[r][c] === "#") return "wall";
        var k = r + "," + c;
        return doors[k] ? "door" : locks[k] ? "locked" : gates[k] ? "gate" : "";
      }
      function tick() { if (events.length >= MAX) throw new Error("the robot has taken " + MAX + " steps. Is a loop running forever?"); }
      function dark() { return Object.keys(lamps).filter(function (k) { return !lit[k]; }).length; }
      function walk(dd, n) {
        n = count(n);
        for (var i = 0; i < n; i++) {
          tick();
          var r = at[0] + dd[0], c = at[1] + dd[1], bump = free(r, c);
          if (bump) { events.push({ at: at.slice(), bump: bump }); continue; }
          at = [r, c];
          var k = r + "," + c, got = !!gems[k], e = { at: [r, c], gem: got };
          delete gems[k];
          if (coins[k]) { delete coins[k]; gotCoins++; e.coin = true; }
          if (switches[k] && Object.keys(gates).length) { gates = {}; e.press = true; }
          events.push(e);
        }
      }
      function allow(name) {
        if (d.only && d.only.length && d.only.indexOf(name) < 0)
          throw new Error("in this puzzle the robot only does " + d.only.map(function (c) { return "robot." + c + "()"; }).join(", "));
      }
      var robot = {
        right: function (n) { allow("right"); walk([0, 1], n); },
        left: function (n) { allow("left"); walk([0, -1], n); },
        up: function (n) { allow("up"); walk([-1, 0], n); },
        down: function (n) { allow("down"); walk([1, 0], n); },
        move: function (w, n) { allow("move"); walk(way(w), n); },
        follow: function (o) {
          allow("follow");
          if (!o || typeof o !== "object" || !("way" in o) || !("steps" in o)) throw new Error("robot.follow() needs an object with a .way and a .steps");
          walk(way(o.way), o.steps);
        },
        isWall: function (w) { allow("isWall"); var dd = way(w), f = free(at[0] + dd[0], at[1] + dd[1]); return f === "wall" || f === "edge" || f === "gate"; },
        isDoor: function (w) { allow("isDoor"); var dd = way(w), k = (at[0] + dd[0]) + "," + (at[1] + dd[1]); return !!doors[k] || !!locks[k]; },
        onLamp: function () { allow("onLamp"); var k = at[0] + "," + at[1]; return !!lamps[k] && !lit[k]; },
        lightOn: function () {
          allow("lightOn"); tick();
          var k = at[0] + "," + at[1];
          if (lamps[k] && !lit[k]) { lit[k] = true; events.push({ at: at.slice(), light: true }); }
          else events.push({ at: at.slice(), bump: "nolamp" });
        },
        open: function (w) {
          allow("open"); tick();
          var dd = way(w), r = at[0] + dd[0], c = at[1] + dd[1];
          if (doors[r + "," + c]) { delete doors[r + "," + c]; events.push({ at: at.slice(), open: [r, c] }); }
          else if (locks[r + "," + c] && carry) { delete locks[r + "," + c]; carry--; events.push({ at: at.slice(), open: [r, c], unlock: true }); }
          else events.push({ at: at.slice(), bump: locks[r + "," + c] ? "locked" : "nodoor" });
        },
        pickUp: function () {
          allow("pickUp"); tick();
          var k = at[0] + "," + at[1];
          if (keys[k]) { delete keys[k]; carry++; events.push({ at: at.slice(), key: true }); }
          else events.push({ at: at.slice(), bump: "nokey" });
        },
        hasKey: function () { allow("hasKey"); return carry > 0; },
        coins: function () { allow("coins"); return gotCoins; },
        say: function () {
          allow("say"); tick();
          events.push({ at: at.slice(), say: Array.prototype.map.call(arguments, String).join(" ").slice(0, 80) });
        },
        seesGem: function (w) {
          allow("seesGem");
          var dd = way(w), r = at[0] + dd[0], c = at[1] + dd[1];
          while (!free(r, c)) { if (gems[r + "," + c]) return true; r += dd[0]; c += dd[1]; }
          return false;
        },
        gemsLeft: function () { allow("gemsLeft"); return left(); }
      };
      var con = { log: function () { logs.push(Array.prototype.map.call(arguments, String).join(" ")); } };
      con.error = con.warn = con.info = con.log;
      function alertBox(m) { logs.push("🔔 " + String(m)); }
      var error = "";
      try { new Function("robot", "console", "alert", d.code)(robot, con, alertBox); }
      catch (err) { error = (err && err.name ? err.name + ": " : "") + (err && err.message || String(err)); }
      postMessage({ text: logs.join("\n") + (logs.length ? "\n" : ""), error: error, trace: { events: events, left: left(), dark: dark(), end: at.slice(), coins: gotCoins, coinsLeft: Object.keys(coins).length } });
    };
  }
  var jsWorkerUrl = null;
  /* One run of a page's scripts on one board: as snippets.js drive answers. */
  function driveJs(code, board) {
    return new Promise(function (resolve) {
      var w;
      try {
        if (!jsWorkerUrl) jsWorkerUrl = URL.createObjectURL(new Blob(["(" + jsRobotWorker.toString() + ")()"], { type: "text/javascript" }));
        w = new Worker(jsWorkerUrl);
      } catch (e) { return resolve({ text: "", error: "JavaScript can't run here: " + (e && e.message || e), trace: null }); }
      var timer = setTimeout(function () {
        w.terminate();
        resolve({ text: "", error: "Stopped: it was still running after " + JS_LIMIT_MS / 1000 + " seconds. Is there a loop that never ends?", trace: null });
      }, JS_LIMIT_MS);
      w.onmessage = function (e) { clearTimeout(timer); w.terminate(); resolve(e.data); };
      w.onerror = function (e) { clearTimeout(timer); w.terminate(); resolve({ text: "", error: String(e && e.message || "The script couldn't run."), trace: null }); e.preventDefault && e.preventDefault(); };
      w.postMessage({ code: code, grid: board.grid, at: board.at, only: board.only });
    });
  }
  /* A page's JavaScript: what's inside its <script> tags, in order — what a
     browser would run. Text outside them is the page, never run. */
  function scriptsOf(page) {
    /* An HTML comment outside a script is skipped whole, as a browser does:
       a starter's <!-- Your <script> goes here --> is no script (web/autograde.js
       inlineScripts; Web Design 1 Day 1A, Dec 2026). */
    var out = [], text = String(page || ""), i = 0, open = /<script\b[^>]*>/gi;
    while (i < text.length) {
      var c = text.indexOf("<!--", i);
      open.lastIndex = i;
      var m = open.exec(text);
      if (!m) break;
      if (c >= 0 && c < m.index) { var end = text.indexOf("-->", c + 4); if (end < 0) break; i = end + 3; continue; }
      var close = text.slice(open.lastIndex).search(/<\/script\s*>/i);
      out.push(close < 0 ? text.slice(open.lastIndex) : text.slice(open.lastIndex, open.lastIndex + close));
      if (close < 0) break;
      i = open.lastIndex + close + 9;
    }
    return out;
  }

  /* A chart puzzle's `target:` — bars "Popcorn 12, Nachos 7" (a label, then
     its height), or a line "2011 103, 2012 101" (across, then up). */
  function parseTarget(kind, text) {
    var items = String(text).split(",").map(function (t) { return t.trim(); }).filter(Boolean);
    if (items.length < 2) throw new Error("target: needs at least two " + (kind === "bar" ? "bars" : "points") + ", separated by commas.");
    return items.map(function (t) {
      var m = /^(.*\S)\s+(-?\d+(?:\.\d+)?)$/.exec(t);
      if (!m) throw new Error("“" + t + "” in target: needs " + (kind === "bar" ? "a label, then a number" : "an across value, then an up number") + ".");
      if (kind === "bar") return { label: m[1], height: +m[2] };
      var x = m[1];
      if (/\s/.test(x)) throw new Error("“" + t + "” in target: is one across value, then one number.");
      return { x: /^-?\d+(\.\d+)?$/.test(x) ? +x : x, y: +m[2] };
    });
  }
  function sameVal(a, b) {
    if (typeof a === "number" && typeof b === "number") return Math.abs(a - b) < 1e-6 * Math.max(1, Math.abs(b));
    return String(a).trim().toLowerCase() === String(b).trim().toLowerCase();
  }
  function shown(v) { return typeof v === "number" && v === Math.floor(v) ? String(v) : String(v); }

  /* CHARTS: what the program drew, against the target. `got` is snippets.js
     chart's figure ({bars, lines}), or null when nothing was drawn. */
  function judgeChart(p, got, error) {
    var no = function (say) { return { solved: false, say: say }; };
    if (error) return no("Your program stopped with an error before the chart was finished. Fix the line it names.");
    var want = p.chart === "bar" ? "plt.bar( )" : "plt.plot( )";
    if (!got || (!got.bars.length && !got.lines.length)) return no("Your program didn't draw a chart. Draw it with " + want + ".");
    if (p.chart === "bar") {
      if (!got.bars.length) return no("That's a line chart. This one is bars: draw it with plt.bar( ).");
      var bars = got.bars, t = p.target;
      if (bars.length !== t.length) return no("Your chart has " + bars.length + " bar" + (bars.length === 1 ? "" : "s") + ". The target has " + t.length + ".");
      for (var i = 0; i < t.length; i++) {
        if (!sameVal(bars[i].label, t[i].label)) return no("Bar " + (i + 1) + " is labeled “" + bars[i].label + "”. In the target it's “" + t[i].label + "”.");
        if (!sameVal(bars[i].height, t[i].height)) return no("The " + t[i].label + " bar is " + shown(bars[i].height) + " tall. In the target it's " + shown(t[i].height) + ".");
      }
      return { solved: true, say: "📊 Solved! Your chart matches the target, bar for bar." };
    }
    if (!got.lines.length) return no("That's a bar chart. This one is a line: draw it with plt.plot( ).");
    var line = got.lines[0], pts = p.target;
    var xs = pts.map(function (q) { return q.x; }), ys = pts.map(function (q) { return q.y; });
    var all = function (a, b) { return a.length === b.length && a.every(function (v, k) { return sameVal(v, b[k]); }); };
    if (all(line.x, ys) && all(line.y, xs))
      return no("Your chart is on its side: across and up are swapped. In plt.plot(across, up), the FIRST thing goes across the bottom.");
    if (line.x.length !== pts.length) return no("Your line has " + line.x.length + " points. The target has " + pts.length + ".");
    for (var k = 0; k < pts.length; k++) {
      if (!sameVal(line.x[k], pts[k].x)) return no("Point " + (k + 1) + " is at " + shown(line.x[k]) + " across. In the target it's at " + shown(pts[k].x) + ".");
      if (!sameVal(line.y[k], pts[k].y)) return no("At " + shown(pts[k].x) + ", your line is at " + shown(line.y[k]) + ". In the target it's at " + shown(pts[k].y) + ".");
    }
    return { solved: true, say: "📈 Solved! Your line matches the target, point for point." };
  }

  /* The target, drawn on the slide with its numbers on it: the student reads
     the values off it, as off any chart. Plain elements and an SVG line,
     coloured by the theme. */
  function drawTarget(p) {
    var box = el("div", "puzzle-target puzzle-target-" + p.chart);
    var t = p.target, nums = t.map(function (q) { return p.chart === "bar" ? q.height : q.y; });
    var top = Math.max.apply(null, nums.concat([0])), low = Math.min.apply(null, nums.concat([0]));
    if (p.chart === "bar") {
      t.forEach(function (q) {
        var col = el("div", "puzzle-bar-col");
        col.appendChild(el("span", "puzzle-bar-val", shown(q.height)));
        var bar = el("div", "puzzle-bar-fill");
        bar.style.height = Math.max(2, Math.round(120 * (q.height - low) / ((top - low) || 1))) + "px";
        col.appendChild(bar);
        col.appendChild(el("span", "puzzle-bar-label", q.label));
        box.appendChild(col);
      });
      return box;
    }
    // A line: its own scale, so a small change (103, 101, 99) can be seen.
    var lo = Math.min.apply(null, nums), hi = Math.max.apply(null, nums), W = 260, H = 150, pad = 30;
    var NS = "http://www.w3.org/2000/svg", svg = document.createElementNS(NS, "svg");
    svg.setAttribute("viewBox", "0 0 " + W + " " + H);
    svg.setAttribute("class", "puzzle-line-svg");
    svg.setAttribute("role", "img");
    var xy = t.map(function (q, i) {
      return [pad + i * (W - 2 * pad) / Math.max(1, t.length - 1), H - pad - (q.y - lo) * (H - 2 * pad - 10) / ((hi - lo) || 1)];
    });
    var poly = document.createElementNS(NS, "polyline");
    poly.setAttribute("points", xy.map(function (a) { return a.join(","); }).join(" "));
    poly.setAttribute("class", "puzzle-line");
    svg.appendChild(poly);
    t.forEach(function (q, i) {
      var dot = document.createElementNS(NS, "circle");
      dot.setAttribute("cx", xy[i][0]); dot.setAttribute("cy", xy[i][1]); dot.setAttribute("r", 4);
      dot.setAttribute("class", "puzzle-dot");
      svg.appendChild(dot);
      var v = document.createElementNS(NS, "text");
      v.setAttribute("x", xy[i][0]); v.setAttribute("y", xy[i][1] - 8); v.setAttribute("class", "puzzle-pt-val");
      v.textContent = shown(q.y);
      svg.appendChild(v);
      var x = document.createElementNS(NS, "text");
      x.setAttribute("x", xy[i][0]); x.setAttribute("y", H - 8); x.setAttribute("class", "puzzle-pt-x");
      x.textContent = shown(q.x);
      svg.appendChild(x);
    });
    svg.setAttribute("aria-label", "Target: " + t.map(function (q) { return shown(q.x) + " → " + shown(q.y); }).join(", "));
    box.appendChild(svg);
    return box;
  }

  /* =====================================================================
     CLICK KINDS (Dec 2026, the teacher: puzzles for the classes that don't
     program — Computer Hardware, and Intro to Inf Sys's HCI, Basic
     Technologies and IoT units — "lets build all of them"). Nothing runs:
     the student clicks, and ▶ Check (or, for the live ones, every click)
     says how it stands, never the answer. Each is a CLICK:

       parse(p, sections, targetText)   the block's lines
       make(p, ctx) -> {el, check() -> {solved, say}, reset(), live}
         ctx: {key, source, say(v)}  — key for keeping state in localStorage

     steps (`match: steps`) is the order puzzle with steps for lines (no
     code, nothing run), so it lives with ORDER. */
  function placeLines(lines) { return lines.filter(function (l) { return l.trim() && !/^\s*#/.test(l); }); }
  function pct(t, what) {
    var v = +String(t).trim().replace(/%$/, "");
    if (isNaN(v) || v < 0 || v > 100) throw new Error("“" + t + "” in " + what + " is a percent from 0 to 100.");
    return v;
  }
  function keepJson(k, v) { keep(k, JSON.stringify(v)); }
  function loadJson(k) { try { return JSON.parse(load(k) || "null"); } catch (e) { return null; } }
  function plural(n, one, many) { return n + " " + (n === 1 ? one : many || one + "s"); }

  /* ---------------------------------------------------------------- LABEL
     `match: label` (Hardware: the parts of a motherboard; Inf Sys: the parts
     of a URL, an IoT system). A picture — `image: /img/…` — with spots on it,
     `x, y -> label` in percent across and down; or a line of text —
     `text: https:// | www.example.com | /shop` — whose pieces are the spots,
     `www.example.com -> domain`. `extra:` lines are labels that belong
     nowhere. Click a label, then its spot; click a placed label to take it
     back. */
  var LABEL = {
    parse: function (p, sections) {
      var lines = placeLines(sections.target || []);
      if (!p.keys.image && !p.keys.text) throw new Error("A label puzzle needs image: (a picture's address) or text: (pieces split by |).");
      if (p.keys.image && p.keys.text) throw new Error("A label puzzle has image: or text:, not both.");
      p.pieces = p.keys.text ? p.keys.text.split("|").map(function (x) { return x.trim(); }).filter(Boolean) : null;
      p.spots = lines.map(function (l) {
        var m = /^(.*?)\s*->\s*(\S.*)$/.exec(l);
        if (!m) throw new Error("“" + l.trim() + "” is a spot, then -> and its label.");
        if (p.pieces) {
          var at = p.pieces.indexOf(m[1].trim());
          if (at < 0) throw new Error("“" + m[1].trim() + "” isn't one of text:'s pieces (" + p.pieces.join(" | ") + ").");
          return { piece: at, label: m[2].trim() };
        }
        var xy = m[1].split(",");
        if (xy.length !== 2) throw new Error("“" + m[1].trim() + "” is where the spot is, across and down in percent: 30, 45 -> CPU socket");
        return { x: pct(xy[0], "a spot"), y: pct(xy[1], "a spot"), label: m[2].trim() };
      });
      if (p.spots.length < 2) throw new Error("A label puzzle needs at least two spots in target:.");
      p.extraLabels = placeLines(sections.extra || []).map(function (l) { return l.trim(); });
    },
    make: function (p, ctx) {
      var labels = p.spots.map(function (s, i) { return { id: "s" + i, text: s.label }; })
        .concat(p.extraLabels.map(function (t, i) { return { id: "x" + i, text: t }; }));
      var order = seededShuffle(labels.map(function (l) { return l.id; }), String(ctx.source)), byId = {};
      labels.forEach(function (l) { byId[l.id] = l; });
      var placed = loadJson(ctx.key + ":label") || {}, picked = null, marks = {};
      var wrap = el("div", "pz-label"), stage = el("div", p.pieces ? "pz-label-text" : "pz-label-pic"), tray = el("div", "pz-tray");
      var spotEls = [];
      if (!p.pieces) {
        var img = el("img", "pz-label-img");
        img.src = p.keys.image;
        img.alt = "The picture to label";
        stage.appendChild(img);
      }
      p.spots.forEach(function (s, i) {
        var spot = el("button", "pz-spot");
        spot.type = "button";
        if (p.pieces) spot.setAttribute("data-piece", p.pieces[s.piece]);
        else { spot.style.left = s.x + "%"; spot.style.top = s.y + "%"; }
        spot.addEventListener("click", function () {
          if (picked) { placed[i] = picked; picked = null; }
          else if (placed[i]) delete placed[i];
          marks = {};
          keepJson(ctx.key + ":label", placed);
          draw();
        });
        spotEls.push(spot);
      });
      if (p.pieces) {
        // The text, each piece in turn: a spot under the ones to label, plain text for the rest.
        p.pieces.forEach(function (piece, n) {
          var i = p.spots.findIndex(function (s) { return s.piece === n; });
          var cell = el("span", "pz-piece");
          cell.appendChild(el("code", "pz-piece-text", piece));
          if (i >= 0) cell.appendChild(spotEls[i]);
          stage.appendChild(cell);
        });
      } else spotEls.forEach(function (s) { stage.appendChild(s); });
      wrap.appendChild(stage);
      wrap.appendChild(el("p", "puzzle-cap", "Click a label, then the spot it belongs on."));
      wrap.appendChild(tray);
      function draw() {
        var used = {};
        Object.keys(placed).forEach(function (i) { used[placed[i]] = true; });
        tray.textContent = "";
        order.forEach(function (id) {
          if (used[id]) return;
          var chip = el("button", "pz-chip" + (picked === id ? " is-picked" : ""), byId[id].text);
          chip.type = "button";
          chip.addEventListener("click", function () { picked = picked === id ? null : id; draw(); });
          tray.appendChild(chip);
        });
        if (!tray.children.length) tray.appendChild(el("span", "dim small", "Every label is placed."));
        spotEls.forEach(function (s, i) {
          s.textContent = placed[i] ? byId[placed[i]].text : (p.pieces ? "?" : String(i + 1));
          s.classList.toggle("is-filled", !!placed[i]);
          s.classList.toggle("is-wrong", marks[i] === "no");
          s.classList.toggle("is-right", marks[i] === "ok");
          s.title = placed[i] ? "Click to take this label back" : picked ? "Put the label here" : "Pick a label first";
        });
        wrap.classList.toggle("is-picking", !!picked);
      }
      draw();
      return {
        el: wrap,
        check: function () {
          var empty = 0, wrong = 0;
          marks = {};
          p.spots.forEach(function (s, i) {
            if (!placed[i]) { empty++; return; }
            var ok = byId[placed[i]].text === s.label;
            marks[i] = ok ? "ok" : "no";
            if (!ok) wrong++;
          });
          draw();
          wrap.setAttribute("data-marks", JSON.stringify(p.spots.map(function (s, i) { return marks[i] || ""; })));
          if (!wrong && !empty) return { solved: true, say: "🏷️ Solved! Every label is in the right place." };
          var says = [];
          if (wrong) says.push(plural(wrong, "label is", "labels are") + " in the wrong place (marked ✗): click one to take it back.");
          if (empty) says.push(plural(empty, "spot") + " still need" + (empty === 1 ? "s" : "") + " a label.");
          return { solved: false, say: says.join(" ") };
        },
        reset: function () { placed = {}; picked = null; marks = {}; keepJson(ctx.key + ":label", placed); draw(); }
      };
    }
  };

  /* ----------------------------------------------------------------- SORT
     `match: sort` (any class: input / output / storage, sensor or actuator,
     UI or UX, hardware or software). `bins: Input, Output, Storage`, then
     target: a card a line, `keyboard -> Input`. Click a card, then a bin;
     click a sorted card to take it back. ▶ Check marks the wrong ones and
     says how many, never where they go. */
  var SORT = {
    parse: function (p, sections) {
      if (!p.keys.bins) throw new Error("A sort puzzle needs bins: the bins' names, like bins: Input, Output, Storage.");
      p.binNames = answersOf(p.keys.bins).filter(Boolean);
      if (p.binNames.length < 2) throw new Error("A sort puzzle needs at least two bins.");
      p.cards = placeLines(sections.target || []).map(function (l) {
        var m = /^(.*?)\s*->\s*(\S.*)$/.exec(l);
        if (!m) throw new Error("“" + l.trim() + "” is a card, then -> and its bin: keyboard -> Input");
        var bin = m[2].trim();
        if (p.binNames.indexOf(bin) < 0) throw new Error("“" + bin + "” isn't one of the bins (" + p.binNames.join(", ") + ").");
        // A card in `backticks` is code, shown in the code font with the
        // backticks off (Dec 2026: 'It's open' and "It's open" looked the
        // same in the page's font, and the quotes were the whole question).
        var text = m[1].trim(), code = /^`[^`]+`$/.test(text);
        return { text: code ? text.slice(1, -1) : text, code: code, bin: bin };
      });
      if (p.cards.length < 3) throw new Error("A sort puzzle's target: has at least three cards.");
    },
    make: function (p, ctx) {
      var order = seededShuffle(p.cards.map(function (c, i) { return i; }), String(ctx.source));
      var where = loadJson(ctx.key + ":sort") || {}, picked = null, marks = {};
      var wrap = el("div", "pz-sort"), tray = el("div", "pz-tray"), binsRow = el("div", "pz-sort-bins"), binEls = {};
      p.binNames.forEach(function (b) {
        var box = el("button", "pz-sort-bin");
        box.type = "button";
        box.setAttribute("data-bin", b);
        box.appendChild(el("span", "pz-sort-bin-name", b));
        box._cards = el("span", "pz-sort-bin-cards");
        box.appendChild(box._cards);
        box.addEventListener("click", function (e) {
          if (e.target.closest(".pz-chip")) return;
          if (picked === null) return;
          where[picked] = b; picked = null; marks = {};
          keepJson(ctx.key + ":sort", where); draw();
        });
        binEls[b] = box;
        binsRow.appendChild(box);
      });
      wrap.appendChild(tray);
      wrap.appendChild(el("p", "puzzle-cap", "Click a card, then the bin it belongs in."));
      wrap.appendChild(binsRow);
      function chip(i, inBin) {
        var c = el("button", "pz-chip" + (p.cards[i].code ? " is-code" : "") + (picked === i ? " is-picked" : "") + (marks[i] === "no" ? " is-wrong" : marks[i] === "ok" ? " is-right" : ""), p.cards[i].text);
        c.type = "button";
        c.title = inBin ? "Click to take it back" : "Pick this card";
        c.addEventListener("click", function () {
          if (inBin) { delete where[i]; marks = {}; keepJson(ctx.key + ":sort", where); }
          else picked = picked === i ? null : i;
          draw();
        });
        return c;
      }
      function draw() {
        tray.textContent = "";
        Object.keys(binEls).forEach(function (b) { binEls[b]._cards.textContent = ""; });
        order.forEach(function (i) {
          if (where[i] && binEls[where[i]]) binEls[where[i]]._cards.appendChild(chip(i, true));
          else tray.appendChild(chip(i, false));
        });
        if (!tray.children.length) tray.appendChild(el("span", "dim small", "Every card is sorted."));
        wrap.classList.toggle("is-picking", picked !== null);
      }
      draw();
      return {
        el: wrap,
        check: function () {
          var left = 0, wrong = 0;
          marks = {};
          p.cards.forEach(function (c, i) {
            if (!where[i]) { left++; return; }
            marks[i] = where[i] === c.bin ? "ok" : "no";
            if (marks[i] === "no") wrong++;
          });
          draw();
          wrap.setAttribute("data-marks", JSON.stringify(p.cards.map(function (c, i) { return marks[i] || ""; })));
          if (!left && !wrong) return { solved: true, say: "🗂️ Solved! Every card is in the right bin." };
          var says = [];
          if (wrong) says.push(plural(wrong, "card is", "cards are") + " in the wrong bin (marked ✗): click one to take it back.");
          if (left) says.push(plural(left, "card") + " still to sort.");
          return { solved: false, say: says.join(" ") };
        },
        reset: function () { where = {}; picked = null; marks = {}; keepJson(ctx.key + ":sort", where); draw(); }
      };
    }
  };

  /* --------------------------------------------------------------- BLANKS
     `match: blanks` (Dec 2026, the teacher: "instead of fill in the blank,
     we could have drag and drop to fill in the blanks ... good towards the
     beginning of the lessons when learning syntax"). target: is the code as
     it should end up, each blank written `[[==]]` (`[[==|is]]`: either
     counts, the first is its tile), and extra: tiles that belong nowhere,
     a line each. The code is drawn in the editor's colors with an empty
     slot per blank; the tiles sit shuffled under it (the same for everyone,
     seeded by the puzzle's text) and are DRAGGED into a slot — or clicked,
     then the slot, as sort is, because a drag is hard on a trackpad and
     the samples page answers by clicking. A tile dropped on a full slot
     swaps the one there back; a tile in a slot dragged out, or clicked,
     goes back. Pointer events, not HTML drag and drop: that one never
     fires for a finger, and Chromebooks have touch screens. ▶ Check marks
     each wrong slot ✗ and says how many, never which tile goes where.
     Nothing is run. A Python list of lists written `[[1, 2]]` would read
     as a blank: write `[ [1, 2] ]` there. */
  var BLANK_RE = /\[\[([^\[\]\n]+?)\]\]/g;
  var BLANKS = {
    parse: function (p, sections) {
      var lines = (sections.target || []).slice();
      while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
      while (lines.length && !lines[0].trim()) lines.shift();
      p.blankLines = lines.map(function (l) {
        var parts = [], at = 0, m;
        BLANK_RE.lastIndex = 0;
        while ((m = BLANK_RE.exec(l))) {
          if (m.index > at) parts.push(l.slice(at, m.index));
          var ok = m[1].split("|").map(function (x) { return x.trim(); }).filter(Boolean);
          if (!ok.length) throw new Error("“" + m[0] + "” is an empty blank: put what goes in it between the brackets, like [[==]].");
          parts.push({ ok: ok });
          at = m.index + m[0].length;
        }
        if (at < l.length) parts.push(l.slice(at));
        return parts;
      });
      p.blanks = [];
      p.blankLines.forEach(function (parts) { parts.forEach(function (x) { if (typeof x !== "string") p.blanks.push(x); }); });
      if (!p.blanks.length) throw new Error("A blanks puzzle's target: is the code with each blank in double brackets: if day [[==]] \"friday\"[[:]]");
      if (p.blanks.length > 12) throw new Error("A blanks puzzle has at most 12 blanks; this one has " + p.blanks.length + ".");
      p.extraTiles = placeLines(sections.extra || []).map(function (l) { return l.trim(); });
      var dup = p.extraTiles.filter(function (t) { return p.blanks.some(function (b) { return b.ok.indexOf(t) >= 0; }); });
      if (dup.length) throw new Error("“" + dup[0] + "” is in extra: but it's also a right answer for a blank, so it would be marked wrong where it's right.");
      p.blankLang = p.lang === "js" ? "js" : /^\s*</.test(lines.join("\n")) ? "html" : /^\s*(SELECT|INSERT|CREATE|UPDATE|DELETE)\b/im.test(lines.join("\n")) ? "sql" : "py";
    },
    make: function (p, ctx) {
      var tiles = p.blanks.map(function (b, i) { return { id: "b" + i, text: b.ok[0] }; })
        .concat(p.extraTiles.map(function (t, i) { return { id: "x" + i, text: t }; }));
      var byId = {};
      tiles.forEach(function (t) { byId[t.id] = t; });
      var order = seededShuffle(tiles.map(function (t) { return t.id; }), String(ctx.source));
      // in[slot] = tile id. Kept per puzzle, as every click kind keeps what's placed.
      var into = loadJson(ctx.key + ":blanks") || {}, picked = null, marks = {};
      Object.keys(into).forEach(function (k) { if (!byId[into[k]] || !(+k < p.blanks.length)) delete into[k]; });
      var wrap = el("div", "pz-blanks"), codeEl = el("div", "pz-blanks-code hi-code"), tray = el("div", "pz-tray pz-blanks-tray");
      var hi = window.PyIDENotes && window.PyIDENotes.hiLine;
      var slotEls = [];
      p.blankLines.forEach(function (parts) {
        var row = el("div", "pz-blanks-line");
        parts.forEach(function (x) {
          if (typeof x === "string") {
            var seg = el("span", "pz-blanks-text");
            if (hi) seg.innerHTML = hi(x, p.blankLang); else seg.textContent = x;
            row.appendChild(seg);
          } else {
            // A span, not a button: the tile inside it is a button, and a
            // button inside a button is invalid HTML.
            var slot = el("span", "pz-blank");
            slot.setAttribute("role", "button");
            slot.tabIndex = 0;
            slot.setAttribute("aria-label", "Blank " + (slotEls.length + 1));
            slot.setAttribute("data-slot", String(slotEls.length));
            // As wide as its longest answer, so the line doesn't jump when it's filled.
            slot.style.minWidth = (Math.max.apply(null, x.ok.map(function (o) { return o.length; })) + 2) + "ch";
            slotEls.push(slot);
            row.appendChild(slot);
          }
        });
        if (!parts.length) row.appendChild(document.createTextNode("​"));
        codeEl.appendChild(row);
      });
      wrap.appendChild(codeEl);
      wrap.appendChild(el("p", "puzzle-cap", "Drag each tile into its blank (or click a tile, then the blank)."));
      wrap.appendChild(tray);

      function save() { keepJson(ctx.key + ":blanks", into); }
      function slotOf(id) { for (var k in into) if (into[k] === id) return +k; return -1; }
      function put(id, slot) {
        var was = slotOf(id);
        if (was >= 0) delete into[was];
        if (slot >= 0) into[slot] = id;   // whatever was there goes back to the tray
        picked = null; marks = {};
        save(); draw();
        if (ctx.say) ctx.say({});
      }
      function tile(id) {
        var t = el("button", "pz-chip pz-tile" + (picked === id ? " is-picked" : ""), byId[id].text);
        t.type = "button";
        t.setAttribute("data-tile", id);
        var inSlot = slotOf(id) >= 0;
        t.title = inSlot ? "Drag it out, or click to take it back" : "Drag it into a blank";
        t.addEventListener("pointerdown", function (e) { startDrag(e, id, t); });
        t.addEventListener("click", function (e) {
          e.stopPropagation();
          if (t._dragged) { t._dragged = false; return; }
          if (inSlot) put(id, -1);
          else { picked = picked === id ? null : id; draw(); }
        });
        return t;
      }
      slotEls.forEach(function (slot, k) {
        slot.addEventListener("click", function () {
          if (picked !== null) put(picked, k);
        });
        slot.addEventListener("keydown", function (e) {
          if ((e.key === "Enter" || e.key === " ") && e.target === slot && picked !== null) { e.preventDefault(); put(picked, k); }
        });
      });
      tray.addEventListener("click", function (e) {
        if (e.target === tray && picked !== null) { picked = null; draw(); }
      });

      /* Dragging: a copy of the tile follows the pointer; where it's let go
         decides. A press that hardly moves is a click (handled above).
         The copy lives on <body>, so nothing takes it away but this code,
         and it once got stuck over every slide until a refresh (Dec 2026,
         the teacher's class): its end was listened for on the tile, and a
         second finger or a palm started a second drag over the first, or
         the puzzle was redrawn or the slide changed under it and the tile
         that would have heard the end was gone. So: the window listens,
         one drag at a time, and a drag whose puzzle has left the page, or
         whose button came up unseen, is called off. */
      var drag = null;
      var NEAR = 32;                     // a drop this close to a blank is in it
      function startDrag(e, id, t) {
        if (e.button > 0) return;
        if (drag && e.isPrimary === false) return;       // a second finger
        stopDrag(true);
        drag = { id: id, t: t, x: e.clientX, y: e.clientY, ghost: null, pid: e.pointerId };
        try { t.setPointerCapture(e.pointerId); } catch (err) { /* old browser */ }
        window.addEventListener("pointermove", moveDrag, true);
        window.addEventListener("pointerup", endDrag, true);
        window.addEventListener("pointercancel", endDrag, true);
        window.addEventListener("blur", callOff);
        watch();
      }
      function watch() {
        if (!drag) return;
        if (!wrap.isConnected || !wrap.getClientRects().length) { stopDrag(true); return; }
        window.requestAnimationFrame(watch);
      }
      function callOff() { stopDrag(true); }
      // Everything a drag put on the page, taken back. Returns the drag, if a copy had been made.
      function stopDrag(redraw) {
        var d = drag;
        drag = null;
        if (!d) return null;
        window.removeEventListener("pointermove", moveDrag, true);
        window.removeEventListener("pointerup", endDrag, true);
        window.removeEventListener("pointercancel", endDrag, true);
        window.removeEventListener("blur", callOff);
        slotEls.forEach(function (s) { s.classList.remove("is-over"); });
        wrap.classList.remove("is-dragging");
        if (!d.ghost) return null;       // a click: its own handler does it
        d.ghost.remove();
        if (redraw) draw();
        return d;
      }
      function under(e) {
        var hit = document.elementFromPoint(e.clientX, e.clientY);
        return hit && wrap.contains(hit) ? hit : null;
      }
      // The blank let go over, or the nearest one within NEAR: a blank is
      // small, and "exactly in it" was too much to ask of a trackpad.
      function slotAt(e, hit) {
        var on = hit && hit.closest(".pz-blank");
        if (on || (hit && hit.closest(".pz-blanks-tray"))) return on || null;
        var best = null, least = NEAR;
        slotEls.forEach(function (s) {
          var r = s.getBoundingClientRect();
          var far = Math.hypot(Math.max(r.left - e.clientX, 0, e.clientX - r.right), Math.max(r.top - e.clientY, 0, e.clientY - r.bottom));
          if (far <= least) { least = far; best = s; }
        });
        return best;
      }
      function moveDrag(e) {
        if (!drag || e.pointerId !== drag.pid) return;
        if (e.pointerType === "mouse" && !e.buttons) { stopDrag(true); return; }   // let go where we couldn't hear it
        if (!drag.ghost) {
          if (Math.abs(e.clientX - drag.x) + Math.abs(e.clientY - drag.y) < 6) return;
          var r = drag.t.getBoundingClientRect();
          drag.ghost = drag.t.cloneNode(true);
          drag.ghost.className += " pz-tile-ghost";
          drag.ghost.style.width = r.width + "px";
          drag.dx = drag.x - r.left; drag.dy = drag.y - r.top;
          document.body.appendChild(drag.ghost);
          drag.t.classList.add("is-dragging");
          wrap.classList.add("is-dragging");
        }
        e.preventDefault();
        drag.ghost.style.left = (e.clientX - drag.dx) + "px";
        drag.ghost.style.top = (e.clientY - drag.dy) + "px";
        var slot = slotAt(e, under(e));
        slotEls.forEach(function (s) { s.classList.toggle("is-over", s === slot); });
      }
      function endDrag(e) {
        if (!drag || e.pointerId !== drag.pid) return;
        var d = stopDrag(e.type === "pointercancel");
        if (!d) return;
        d.t._dragged = true;             // the click that follows a drag is not a click
        setTimeout(function () { d.t._dragged = false; }, 0);
        if (e.type === "pointercancel") return;
        var hit = under(e), slot = slotAt(e, hit);
        if (slot) put(d.id, +slot.getAttribute("data-slot"));
        else if (hit && hit.closest(".pz-blanks-tray")) put(d.id, -1);
        else if (slotOf(d.id) >= 0 && !(hit && hit.closest(".pz-blanks-code"))) put(d.id, -1);   // dragged out of the code
        else draw();
      }

      function draw() {
        tray.textContent = "";
        slotEls.forEach(function (s, k) {
          s.textContent = "";
          s.classList.remove("is-wrong", "is-right", "is-full");
          if (into[k] !== undefined) {
            s.appendChild(tile(into[k]));
            s.classList.add("is-full");
            if (marks[k]) s.classList.add(marks[k] === "ok" ? "is-right" : "is-wrong");
          }
        });
        order.forEach(function (id) { if (slotOf(id) < 0) tray.appendChild(tile(id)); });
        if (!tray.children.length) tray.appendChild(el("span", "dim small", "Every tile is used."));
        wrap.classList.toggle("is-picking", picked !== null);
      }
      draw();
      return {
        el: wrap,
        check: function () {
          var empty = 0, wrong = 0;
          marks = {};
          p.blanks.forEach(function (b, k) {
            if (into[k] === undefined) { empty++; return; }
            marks[k] = b.ok.indexOf(byId[into[k]].text) >= 0 ? "ok" : "no";
            if (marks[k] === "no") wrong++;
          });
          draw();
          wrap.setAttribute("data-marks", JSON.stringify(p.blanks.map(function (b, k) { return marks[k] || ""; })));
          if (!empty && !wrong) return { solved: true, say: "🧩 Solved! Every blank has the right piece." };
          var says = [];
          if (wrong) says.push(plural(wrong, "blank has", "blanks have") + " the wrong piece (marked ✗): drag it out, or click it, and try another.");
          if (empty) says.push(plural(empty, "blank is", "blanks are") + " still empty.");
          return { solved: false, say: says.join(" ") };
        },
        reset: function () { into = {}; picked = null; marks = {}; save(); draw(); }
      };
    }
  };

  /* ----------------------------------------------------------------- SPOT
     `match: spot` (HCI: what's wrong with this interface; IoT security).
     The target is a small page whose problems carry their reason —
     `<button style="font-size:8px" data-flaw="Too small to tap.">OK</button>`
     — drawn in a shadow root (the teacher's own markup, scripts and on…
     attributes taken out, links that go nowhere), or a picture, `image:`
     with target lines `x, y -> why` (`x, y, r -> why` for a bigger circle,
     in percent). Every click is answered: a problem found lights up and its
     reason is listed; a miss shows ✗ where it was. Solved when every one is
     found. */
  var SPOT = {
    live: true,
    parse: function (p, sections) {
      if (p.keys.image) {
        p.flaws = placeLines(sections.target || []).map(function (l) {
          var m = /^(.*?)\s*->\s*(\S.*)$/.exec(l);
          if (!m) throw new Error("“" + l.trim() + "” is where the problem is, then -> and why: 30, 45 -> No password");
          var xy = m[1].split(",");
          if (xy.length < 2 || xy.length > 3) throw new Error("“" + m[1].trim() + "” is across, down (and how big), in percent: 30, 45 or 30, 45, 10");
          return { x: pct(xy[0], "a problem"), y: pct(xy[1], "a problem"), r: xy[2] ? pct(xy[2], "a problem") : 8, why: m[2].trim() };
        });
      } else {
        p.html = (sections.target || []).join("\n");
        var n = (p.html.match(/data-flaw\s*=/gi) || []).length;
        if (!n) throw new Error("A spot puzzle's page marks each problem with data-flaw=\"why it's a problem\" (or use image: and spots).");
        p.flawCount = n;
      }
      if (p.flaws && !p.flaws.length) throw new Error("A spot puzzle needs at least one problem in target:.");
    },
    make: function (p, ctx) {
      var wrap = el("div", "pz-spotter"), found = loadJson(ctx.key + ":spot") || [], misses = 0, total, stage, flawEls = [];
      var list = el("ol", "pz-found");
      if (p.keys.image) {
        stage = el("div", "pz-spot-pic");
        var img = el("img", "pz-label-img");
        img.src = p.keys.image; img.alt = "Find the problems in this picture";
        stage.appendChild(img);
        total = p.flaws.length;
        stage.addEventListener("click", function (e) {
          var box = stage.getBoundingClientRect();
          var x = 100 * (e.clientX - box.left) / box.width, y = 100 * (e.clientY - box.top) / box.height;
          var hit = -1;
          p.flaws.forEach(function (f, i) { if (hit < 0 && Math.hypot(f.x - x, (f.y - y) * box.height / box.width) <= f.r) hit = i; });
          clicked(hit, x, y);
        });
      } else {
        stage = el("div", "pz-spot-page");
        var root = stage.attachShadow ? stage.attachShadow({ mode: "open" }) : stage;
        var holder = document.createElement("div");
        holder.innerHTML = p.html;
        // The teacher's markup, made inert: no scripts, no on… handlers, no javascript: links.
        Array.prototype.forEach.call(holder.querySelectorAll("script, iframe, object, embed"), function (n) { n.remove(); });
        Array.prototype.forEach.call(holder.querySelectorAll("*"), function (n) {
          Array.prototype.slice.call(n.attributes).forEach(function (a) {
            if (/^on/i.test(a.name) || (/^(href|src|action)$/i.test(a.name) && /^\s*javascript:/i.test(a.value))) n.removeAttribute(a.name);
          });
        });
        var style = document.createElement("style");
        style.textContent = ":host{display:block;color-scheme:light}input,select,textarea,button{color-scheme:light}.pz-hit{outline:3px solid #2da44e!important;outline-offset:2px}" +
          ".pz-miss{position:absolute;color:#d33;font:700 18px/1 sans-serif;pointer-events:none;transform:translate(-50%,-50%)}";
        root.appendChild(style);
        root.appendChild(holder);
        flawEls = Array.prototype.slice.call(holder.querySelectorAll("[data-flaw]"));
        total = flawEls.length;
        holder.addEventListener("click", function (e) {
          e.preventDefault();
          var t = e.target.closest ? e.target.closest("[data-flaw]") : null;
          var box = stage.getBoundingClientRect();
          clicked(t ? flawEls.indexOf(t) : -1, 100 * (e.clientX - box.left) / box.width, 100 * (e.clientY - box.top) / box.height);
        });
        holder.addEventListener("submit", function (e) { e.preventDefault(); });
      }
      wrap.appendChild(stage);
      var count = el("p", "pz-spot-count");
      wrap.appendChild(count);
      wrap.appendChild(list);
      function why(i) { return p.flaws ? p.flaws[i].why : flawEls[i].getAttribute("data-flaw"); }
      function clicked(i, x, y) {
        if (i >= 0 && found.indexOf(i) < 0) { found.push(i); keepJson(ctx.key + ":spot", found); }
        else if (i < 0) {
          misses++;
          var m = el("span", "pz-miss", "✗");
          m.style.left = x + "%"; m.style.top = y + "%";
          (stage.shadowRoot || stage).appendChild(m);
          setTimeout(function () { m.remove(); }, 900);
        }
        draw();
        ctx.say(state(i < 0));
      }
      function draw() {
        list.textContent = "";
        found.forEach(function (i) { list.appendChild(el("li", "", why(i))); });
        if (p.flaws) {
          Array.prototype.forEach.call(stage.querySelectorAll(".pz-ring"), function (r) { r.remove(); });
          found.forEach(function (i) {
            var ring = el("span", "pz-ring");
            ring.style.left = p.flaws[i].x + "%"; ring.style.top = p.flaws[i].y + "%";
            ring.style.width = ring.style.height = (2 * p.flaws[i].r) + "%";
            stage.appendChild(ring);
          });
        } else flawEls.forEach(function (f, i) { f.classList.toggle("pz-hit", found.indexOf(i) >= 0); });
        count.textContent = "Found " + found.length + " of " + total + " problem" + (total === 1 ? "" : "s") + ".";
        wrap.setAttribute("data-found", String(found.length));
      }
      function state(missed) {
        if (found.length >= total) return { solved: true, say: "🔍 Solved! You found every problem." };
        return { solved: false, say: (missed ? "Nothing wrong there. " : "") + "Found " + found.length + " of " + total + ": keep looking." };
      }
      draw();
      return {
        el: wrap, live: true,
        check: function () { return state(false); },
        reset: function () { found = []; misses = 0; keepJson(ctx.key + ":spot", found); draw(); },
        _click: clicked
      };
    }
  };

  /* ----------------------------------------------------------------- BITS
     `match: bits` (Basic Technologies: bits and bytes). A row of switches,
     each with its place value over it (128 … 1), flipped by clicking; the
     number they make is added up under them. `target: 13` (or several,
     13, 200, 65 — a round each; a letter in quotes, "A", is its character
     code; {1-255} with random: N draws N). `bits: 4` for fewer switches.
     Live: a round matched moves on to the next. */
  var BITS = {
    live: true,
    parse: function (p, sections, targetText) {
      p.bitCount = p.keys.bits ? +p.keys.bits : 8;
      if (!(p.bitCount >= 1 && p.bitCount <= 16 && p.bitCount === Math.floor(p.bitCount))) throw new Error("bits: is how many switches, from 1 to 16.");
      if (targetText === null) throw new Error("A bits puzzle needs target: the number to make, like target: 13 (or several: 13, 200).");
      p.bitTargets = targetText;
      bitRounds(p);   // refuses a target that can't be made
    },
    make: function (p, ctx) {
      var rounds = bitRounds(p), round = 0, on = [], wrap = el("div", "pz-bits"), max = Math.pow(2, p.bitCount) - 1;
      var goal = el("p", "pz-bits-goal"), row = el("div", "pz-bits-row"), sum = el("p", "pz-bits-sum");
      wrap.appendChild(goal); wrap.appendChild(row); wrap.appendChild(sum);
      var sw = [];
      for (var i = 0; i < p.bitCount; i++) {
        var place = Math.pow(2, p.bitCount - 1 - i), b = el("button", "pz-bit");
        b.type = "button";
        b.appendChild(el("span", "pz-bit-place", String(place)));
        b.appendChild(el("span", "pz-bit-lamp", ""));
        b._v = el("span", "pz-bit-v", "0");
        b.appendChild(b._v);
        b.addEventListener("click", (function (k) { return function () { on[k] = !on[k]; draw(); after(); }; })(i));
        sw.push(b); row.appendChild(b);
      }
      function value() { return sw.reduce(function (a, b, k) { return a + (on[k] ? Math.pow(2, p.bitCount - 1 - k) : 0); }, 0); }
      function draw() {
        var v = value(), r = rounds[round];
        sw.forEach(function (b, k) { b.classList.toggle("is-on", !!on[k]); b._v.textContent = on[k] ? "1" : "0"; b.setAttribute("aria-pressed", on[k] ? "true" : "false"); });
        var parts = sw.map(function (b, k) { return on[k] ? Math.pow(2, p.bitCount - 1 - k) : 0; }).filter(Boolean);
        sum.textContent = (parts.length > 1 ? parts.join(" + ") + " = " : "") + v + (r && r.letter ? "  →  " + (v >= 32 && v < 127 ? "“" + String.fromCharCode(v) + "”" : "no letter") : "");
        goal.textContent = r ? (rounds.length > 1 ? "Round " + (round + 1) + " of " + rounds.length + ": " : "") +
          (r.letter ? "make the letter “" + r.letter + "” (its code is " + r.n + ")" : "make " + r.n) : "";
        wrap.setAttribute("data-value", String(v));
      }
      function after() {
        var r = rounds[round];
        if (!r || value() !== r.n) return ctx.say({ solved: false, say: value() > r.n ? "Too big: switch something off." : "" });
        if (round + 1 < rounds.length) {
          ctx.say({ solved: false, say: "✓ " + r.n + "! On to the next one." });
          setTimeout(function () { round++; on = []; draw(); }, 900);
        } else ctx.say({ solved: true, say: "💡 Solved! " + (rounds.length > 1 ? "Every number made" : r.n + " made") + " from switches." });
      }
      draw();
      return {
        el: wrap, live: true,
        check: function () { var r = rounds[round]; return value() === r.n && round === rounds.length - 1 ? { solved: true, say: "💡 Solved!" } : { solved: false, say: "Your switches make " + value() + "; " + (r.letter ? "“" + r.letter + "” is " : "the target is ") + r.n + "." }; },
        reset: function () { rounds = bitRounds(p); round = 0; on = []; draw(); ctx.say({ solved: false, say: "" }); },
        _max: max
      };
    }
  };
  function bitRounds(p) {
    var text = p.random ? Array.apply(null, Array(p.random)).map(function () { return p.bitTargets; }).join(", ") : p.bitTargets;
    var max = Math.pow(2, p.bitCount) - 1;
    return answersOf(drawRandom(text)).filter(function (t) { return t !== ""; }).map(function (t) {
      var n, letter = null;
      if (/^-?\d+$/.test(t)) n = +t;
      else if (t.length === 1) { letter = t; n = t.charCodeAt(0); }
      else throw new Error("“" + t + "” in target: is a number, or one letter in quotes.");
      if (n < 0 || n > max) throw new Error(n + " can't be made with " + p.bitCount + " switches: they make 0 to " + max + ".");
      return { n: n, letter: letter };
    });
  }

  /* ----------------------------------------------------------------- HOME
     `match: home` (IoT: sensors, actuators, if-this-then-that). A day in a
     smart home: target: an event a line, `7:00 motion = yes -> lights on`
     (`-> nothing` when nothing should happen); `actions:` adds actions
     that are never right, `rules: 3` caps how many rules. Students build
     rules — WHEN [sensor] [is / is above / is below] [value] THEN [action]
     — and ▶ Check plays the day: each event, the rules it set off, ✓ or ✗,
     the house's devices switching on and off. */
  var HOME = {
    parse: function (p, sections) {
      p.events = placeLines(sections.target || []).map(function (l) {
        var m = /^\s*(\d{1,2}:\d\d)\s+(.+?)\s*=\s*(.+?)\s*->\s*(\S.*)$/.exec(l);
        if (!m) throw new Error("“" + l.trim() + "” is a time, a sensor = its reading, then -> and what should happen: 7:00 motion = yes -> lights on");
        var act = m[4].trim();
        return { time: m[1], sensor: m[2].trim(), reading: valueOf(m[3].trim()), action: /^nothing$/i.test(act) ? null : act };
      });
      if (p.events.length < 2) throw new Error("A home puzzle's target: has at least two events.");
      p.sensors = [];
      p.actions = [];
      p.events.forEach(function (e) {
        if (p.sensors.indexOf(e.sensor) < 0) p.sensors.push(e.sensor);
        if (e.action && p.actions.indexOf(e.action) < 0) p.actions.push(e.action);
      });
      if (p.keys.actions) answersOf(p.keys.actions).forEach(function (a) { if (a && p.actions.indexOf(a) < 0) p.actions.push(a); });
      p.maxRules = p.keys.rules ? +p.keys.rules : 0;
      if (p.keys.rules && !(p.maxRules >= 1 && p.maxRules <= 10)) throw new Error("rules: is how many rules are allowed, from 1 to 10.");
    },
    make: function (p, ctx) {
      var rules = loadJson(ctx.key + ":home") || [{ sensor: "", test: "is", value: "", action: "" }];
      var wrap = el("div", "pz-home"), ruleBox = el("div", "pz-rules"), add = el("button", "btn pz-rule-add", "+ Add a rule");
      add.type = "button";
      var house = el("div", "pz-house-devices"), day = el("table", "puzzle-table pz-day");
      wrap.appendChild(ruleBox); wrap.appendChild(add);
      wrap.appendChild(el("p", "puzzle-cap", "The house"));
      wrap.appendChild(house);
      wrap.appendChild(el("p", "puzzle-cap", "The day"));
      wrap.appendChild(day);
      var devices = [];
      p.actions.forEach(function (a) { var d = deviceOf(a); if (devices.indexOf(d) < 0) devices.push(d); });
      var devEls = {};
      devices.forEach(function (d) { var x = el("span", "pz-device", d); devEls[d] = x; house.appendChild(x); });
      function save() { keepJson(ctx.key + ":home", rules); }
      function select(opts, val, onChange, ph) {
        var s = el("select", "pz-select");
        if (ph) { var o0 = el("option", "", ph); o0.value = ""; s.appendChild(o0); }
        opts.forEach(function (o) { var x = el("option", "", o); x.value = o; s.appendChild(x); });
        s.value = val;
        s.addEventListener("change", function () { onChange(s.value); save(); });
        return s;
      }
      function drawRules() {
        ruleBox.textContent = "";
        rules.forEach(function (r, i) {
          var row = el("div", "pz-rule");
          row.appendChild(el("span", "pz-rule-n", "When"));
          row.appendChild(select(p.sensors, r.sensor, function (v) { r.sensor = v; }, "sensor…"));
          row.appendChild(select(["is", "is above", "is below"], r.test, function (v) { r.test = v; }));
          var inp = el("input", "pz-rule-value");
          inp.value = r.value; inp.placeholder = "value"; inp.setAttribute("aria-label", "value");
          inp.addEventListener("input", function () { r.value = inp.value; save(); });
          row.appendChild(inp);
          row.appendChild(el("span", "pz-rule-n", "then"));
          row.appendChild(select(p.actions, r.action, function (v) { r.action = v; }, "action…"));
          var x = el("button", "btn puzzle-order-btn", "✕");
          x.type = "button"; x.title = "Remove this rule"; x.setAttribute("aria-label", "Remove this rule");
          x.addEventListener("click", function () { rules.splice(i, 1); if (!rules.length) rules.push({ sensor: "", test: "is", value: "", action: "" }); save(); drawRules(); });
          row.appendChild(x);
          ruleBox.appendChild(row);
        });
        add.hidden = !!(p.maxRules && rules.length >= p.maxRules);
      }
      add.addEventListener("click", function () { rules.push({ sensor: "", test: "is", value: "", action: "" }); save(); drawRules(); });
      function drawDay(res) {
        day.textContent = "";
        var head = el("tr");
        ["Time", "What happened", "Your house did", ""].forEach(function (h) { head.appendChild(el("th", "", h)); });
        day.appendChild(head);
        p.events.forEach(function (e, i) {
          var tr = el("tr", res && res[i] ? (res[i].ok ? "is-ok" : "is-no") : "");
          tr.appendChild(el("td", "", e.time));
          tr.appendChild(el("td", "", e.sensor + " = " + e.reading));
          tr.appendChild(el("td", "", res && res[i] ? (res[i].fired.join(", ") || "nothing") : ""));
          tr.appendChild(el("td", "", res && res[i] ? (res[i].ok ? "✓" : "✗") : ""));
          day.appendChild(tr);
        });
      }
      drawRules(); drawDay(null);
      return {
        el: wrap,
        check: function () {
          var v = judgeHome(p, rules);
          drawDay(v.rows);
          // The house as the day ends: each device on or off by the last action that touched it.
          devices.forEach(function (d) { devEls[d].classList.remove("is-on"); });
          (v.rows || []).forEach(function (r) { r.fired.forEach(function (a) { var d = deviceOf(a); if (devEls[d]) devEls[d].classList.toggle("is-on", !/\boff$|\bclose[sd]?$|\block(ed)?$/i.test(a)); }); });
          wrap.setAttribute("data-marks", JSON.stringify((v.rows || []).map(function (r) { return r.ok ? "ok" : "no"; })));
          return v;
        },
        reset: function () { rules = [{ sensor: "", test: "is", value: "", action: "" }]; save(); drawRules(); drawDay(null); },
        _rules: function (r) { rules = r; save(); drawRules(); }
      };
    }
  };
  // "lights on" -> "lights": the device an action is about, for the house's picture.
  function deviceOf(action) { return String(action).replace(/\s+(on|off|open|opens|close|closed|closes|lock|locked|unlock|unlocked|up|down|start|starts|stop|stops)$/i, "").trim() || action; }
  function ruleFires(r, e) {
    if (r.sensor !== e.sensor) return false;
    var v = String(r.value).trim(), num = /^-?\d+(\.\d+)?$/.test(v) && typeof e.reading === "number";
    if (r.test === "is above") return num && e.reading > +v;
    if (r.test === "is below") return num && e.reading < +v;
    return num ? e.reading === +v : String(e.reading).toLowerCase() === v.toLowerCase();
  }
  function judgeHome(p, rules) {
    var no = function (say) { return { solved: false, say: say, rows: null }; };
    var made = rules.filter(function (r) { return r.sensor || r.action || String(r.value).trim(); });
    if (!made.length) return no("Make a rule: pick a sensor, a test and a value, then what the house should do.");
    for (var i = 0; i < rules.length; i++) {
      var r = rules[i];
      if (!(r.sensor || r.action || String(r.value).trim())) continue;
      if (!r.sensor || !r.action || !String(r.value).trim()) return no("Rule " + (i + 1) + " isn't finished: it needs a sensor, a value and an action.");
      if (r.test !== "is" && !/^-?\d+(\.\d+)?$/.test(String(r.value).trim())) return no("Rule " + (i + 1) + ": “" + r.test + "” compares numbers, and “" + r.value + "” isn't one.");
    }
    if (p.maxRules && made.length > p.maxRules) return no("This house allows " + plural(p.maxRules, "rule") + ", and you made " + made.length + ".");
    var rows = p.events.map(function (e) {
      var fired = [];
      made.forEach(function (r) { if (ruleFires(r, e) && fired.indexOf(r.action) < 0) fired.push(r.action); });
      var want = e.action ? [e.action] : [];
      return { fired: fired, ok: fired.length === want.length && fired.every(function (a) { return want.indexOf(a) >= 0; }) };
    });
    var bad = rows.findIndex(function (x) { return !x.ok; });
    if (bad < 0) return { solved: true, rows: rows, say: "🏠 Solved! The house did the right thing all day." };
    var e = p.events[bad], f = rows[bad].fired, at = "At " + e.time + ", " + e.sensor + " was " + e.reading + ": ", say;
    if (!e.action) say = at + "your rules made the house do " + f.join(", ") + ". Nothing should happen then. Is a number or a test (is above / is below) off?";
    else if (!f.length) say = at + "nothing happened. The house should do " + e.action + ".";
    else say = at + "your rules made the house do " + f.join(", ") + ". It should do " + e.action + " only.";
    var right = rows.filter(function (x) { return x.ok; }).length;
    return { solved: false, rows: rows, say: say + " (" + right + " of " + rows.length + " right.)" };
  }

  var CLICKS = { label: LABEL, sort: SORT, spot: SPOT, bits: BITS, home: HOME, blanks: BLANKS };
  function parseClick(p, sections, targetText, groups) {
    if (groups.length) throw new Error("A " + p.match + " puzzle has no board.");
    if (p.inputs || p.define || p.maxLines || p.fields || p.watch || p.given.length || p.solution || p.start.length)
      throw new Error("A " + p.match + " puzzle is clicked, not programmed: its lines are " + ({ label: "image: or text:, target: and extra:", sort: "bins: and target:", spot: "image: or a page, under target:", bits: "bits: and target:", home: "target:, actions: and rules:", blanks: "target: (the code, blanks in [[ ]]) and extra:" })[p.match] + ".");
    if (p.random && p.match !== "bits") throw new Error("random: is for a bits puzzle here.");
    if (sections.extra && p.match !== "label" && p.match !== "blanks") throw new Error("extra: is for a label, blanks or order puzzle.");
    CLICKS[p.match].parse(p, sections, targetText);
    return p;
  }

  /* =====================================================================
     RANDOM CASES (`random: 3`; Dec 2026, the teacher liked a "boss level that
     changes every time you play"): a program that only works for the numbers
     on the slide — the answer worked out by hand and typed in — no longer
     solves it. In a puzzle's values {1-99} is a whole number from 1 to 99,
     {red|blue} one of those, and {1-99}*6 six of them with commas between;
     every Run draws them again, and `random: N` is how many different cases
     one Run tries, all of which must come out right. Where the right answer
     depends on what was drawn (a crate's bin, a word's slice), `solution:` —
     the teacher's own program, never drawn on the slide — is run on the same
     cases for the target. A robot board's `?` square is a gem or floor. */
  function rand() { var r = window.IDEPuzzle && window.IDEPuzzle._rand; return (r || Math.random)(); }
  var RANDOM_RE = /\{\s*(-?\d+)\s*-\s*(-?\d+)\s*\}(?:\*(\d+))?|\{([^{}|]*(?:\|[^{}|]*)+)\}(?:\*(\d+))?/g;
  function hasRandom(t) { RANDOM_RE.lastIndex = 0; var y = RANDOM_RE.test(String(t)); RANDOM_RE.lastIndex = 0; return y; }
  function drawRandom(t) {
    return String(t).replace(RANDOM_RE, function (all, lo, hi, n1, alts, n2) {
      var one = lo !== undefined
        ? function () { var a = +lo, b = +hi; if (a > b) { var x = a; a = b; b = x; } return String(a + Math.floor(rand() * (b - a + 1))); }
        : function () { var opts = alts.split("|").map(function (s) { return s.trim(); }); return opts[Math.floor(rand() * opts.length)]; };
      var n = +(n1 || n2 || 1), out = [];
      for (var i = 0; i < n; i++) out.push(one());
      return out.join(", ");
    });
  }
  // Every word a {a|b|c} could be, for a kitchen's shelves before anything is drawn.
  function everyChoice(t) {
    return String(t).replace(/\{([^{}]*)\}(?:\*\d+)?/g, function (all, alts) { return alts.split("|").join(", "); });
  }
  // A value as written in a puzzle: numbers are numbers, the rest strings (quotes kept off).
  function valueOf(t) { return /^-?\d+(\.\d+)?$/.test(String(t).trim()) ? +t : t; }
  function valuesOf(text) { return answersOf(text).map(valueOf); }
  function sameValue(a, b) { return a === b || (typeof a === "number" && typeof b === "number" && Math.abs(a - b) < 1e-9); }
  function shownValue(v) { return typeof v === "string" ? "“" + v + "”" : String(v); }
  /* `given: houses = 8, 55, 27` — a variable the program starts with: a list
     when the value has commas or [brackets], else one value. */
  function givenValue(text, list) {
    var t = String(text).trim();
    t = t.replace(/^\[|\]$/g, "");
    return list ? (t.trim() ? valuesOf(t) : []) : valueOf(answersOf(t)[0] || "");
  }
  function givenCase(p) {
    return p.given.map(function (g) { return { name: g.name, value: givenValue(p.random || hasRandom(g.text) ? drawRandom(g.text) : g.text, g.list) }; });
  }
  function nthCase(p, i, n) { return n > 1 ? (p.match === "tank" ? "Tank " : "Case ") + (i + 1) + ": " : ""; }
  function capital(t) { return t.charAt(0).toUpperCase() + t.slice(1); }
  // What a program printed last: the screen, in puzzles with one.
  function screenOf(printed) {
    var ls = String(printed || "").split("\n").map(function (s) { return s.replace(/\s+$/, ""); }).filter(Boolean);
    return ls.length ? ls[ls.length - 1] : null;
  }

  /* The Python a plug kind runs: the shared part (errors said with the
     line, a guard that stops a loop that never ends with a sentence before
     the worker's time limit ends it saying nothing, printing caught per
     case), the kind's own `_one(code, case)`, then every case — the
     student's program, and the solution's when there is one, on the same
     case. `_post` may compare the two in Python (stream: Python's own ==). */
  function plugProgram(code, solution, cases, kindPy) {
    return [
      "import json, io, contextlib, traceback, sys, ast",
      "def _pyide_err(_e):",
      "    if isinstance(_e, SyntaxError):",
      "        return 'Line %s: SyntaxError: %s' % (_e.lineno, _e.msg)",
      "    _at = [f.lineno for f in traceback.extract_tb(_e.__traceback__) if f.filename == '<exec>']",
      "    return ('Line %d: ' % _at[-1] if _at else '') + type(_e).__name__ + ': ' + str(_e)",
      "def _exec(c, ns):",
      "    buf, err, n = io.StringIO(), '', [0]",
      "    def _line(f, e, a):",
      "        if e == 'line':",
      "            n[0] += 1",
      "            if n[0] > 100000:",
      "                raise RuntimeError('the program ran 100,000 lines: is a loop running forever?')",
      "        return _line",
      "    def _call(f, e, a):",
      "        return _line if f.f_code.co_filename == '<exec>' else None",
      "    ns.setdefault('__name__', '__main__')",
      "    sys.settrace(_call)",
      "    try:",
      "        with contextlib.redirect_stdout(buf):",
      "            exec(c, ns)",
      "    except Exception as e:",
      "        err = _pyide_err(e)",
      "    finally:",
      "        sys.settrace(None)",
      "    return buf.getvalue(), err",
      "def _prep(src):",
      "    return compile(src, '<exec>', 'exec')",
      "def _post(row, case):",
      "    pass"
    ].concat(kindPy, [
      "def _main():",
      "    try:",
      "        c = _prep(" + JSON.stringify(String(code)) + ")",
      "    except SyntaxError as e:",
      "        return {'error': _pyide_err(e)}",
      "    s = None",
      "    if " + (solution ? "True" : "False") + ":",
      "        try:",
      "            s = _prep(" + JSON.stringify(String(solution || "")) + ")",
      "        except SyntaxError as e:",
      "            return {'error': 'the puzzle\\'s solution: can\\'t run: ' + _pyide_err(e)}",
      "    rows = []",
      "    for case in json.loads(" + JSON.stringify(JSON.stringify(cases)) + "):",
      "        row = {'got': _one(c, case)}",
      "        if s is not None:",
      "            row['want'] = _one(s, case)",
      "        _post(row, case)",
      "        rows.append(row)",
      "    return {'rows': rows}",
      "print('@@PUZZLE-RUN@@' + json.dumps(_main()))"
    ]).join("\n");
  }
  function plugAnswer(r) {
    var text = (r && r.text) || "", m = /@@PUZZLE-RUN@@(.*)/.exec(text), d;
    if (!m) return { error: (r && r.error) || "the program couldn't run", rows: null, printed: "" };
    try { d = JSON.parse(m[1]); } catch (e) { return { error: "the program couldn't run", rows: null, printed: "" }; }
    d.error = d.error || "";
    d.printed = (d.rows || []).map(function (x) { return x.got.printed || ""; }).join("");
    return d;
  }
  // The teacher's solution: stopped on a case. Said plainly: it's the puzzle's fault, not the student's.
  function solutionBroken(got) {
    if (/^the puzzle's solution/.test(got.error || "")) return "This puzzle can't check your program: " + got.error;
    for (var i = 0; got.rows && i < got.rows.length; i++)
      if (got.rows[i].want && got.rows[i].want.error) return "This puzzle can't check your program: the puzzle's solution: stopped (" + got.rows[i].want.error + ").";
    return "";
  }
  // Errors with a tip in a student's words, where Python's own sentence isn't one.
  function errorTip(err) {
    err = String(err || "");
    if (/meant ['"]==['"]/i.test(err)) return " One = gives a variable a value; comparing takes two: ==.";
    if (/does not support item assignment/.test(err) && /'str'/.test(err)) return " Text can't be changed in place: make a new string from pieces, like word[:2] + \"X\" + word[3:].";
    if (/100,000 lines/.test(err)) return " Does something inside the loop change, so it can end?";
    return "";
  }
  function stopped(err, on) {
    var tip = errorTip(err);
    return (on ? on + "your" : "Your") + " program stopped: " + err + (tip && !/[.?!]$/.test(err) ? "." : "") + tip;
  }

  /* ---------------------------------------------------------------- SCALE
     `match: scale` (True, False and comparisons): weigh(a < b) puts a
     comparison on a balance scale — the two sides on its pans, the sign
     between, True or False over it, tipping to the bigger number. The
     comparison is taken apart before it runs (an ast rewrite: weigh(a < b)
     becomes weigh(_cmp(a, "<", b))), or weigh would only ever see True.
       target: True, False, True     the scales, in order, one run
       fields: age  + rows `15 -> True`   the program run once a row, age set
     (`random:` rows like `{10-16}`, with a solution:). */
  var SCALE_PY = [
    "import operator",
    "_OPS = {ast.Eq: '==', ast.NotEq: '!=', ast.Lt: '<', ast.LtE: '<=', ast.Gt: '>', ast.GtE: '>=', ast.In: 'in', ast.NotIn: 'not in', ast.Is: 'is', ast.IsNot: 'is not'}",
    "_FN = {'==': operator.eq, '!=': operator.ne, '<': operator.lt, '<=': operator.le, '>': operator.gt, '>=': operator.ge,",
    "       'in': lambda a, b: a in b, 'not in': lambda a, b: a not in b, 'is': operator.is_, 'is not': operator.is_not}",
    "class _Cmp:",
    "    def __init__(self, l, op, r):",
    "        self.l, self.op, self.r, self.v = l, op, r, _FN[op](l, r)",
    "    def __bool__(self):",
    "        return bool(self.v)",
    "class _Weigh(ast.NodeTransformer):",
    "    def visit_Call(self, n):",
    "        self.generic_visit(n)",
    "        if isinstance(n.func, ast.Name) and n.func.id == 'weigh' and len(n.args) == 1 and isinstance(n.args[0], ast.Compare) and len(n.args[0].ops) == 1:",
    "            c = n.args[0]",
    "            n.args = [ast.Call(func=ast.Name(id='_pyide_cmp', ctx=ast.Load()), args=[c.left, ast.Constant(value=_OPS[type(c.ops[0])]), c.comparators[0]], keywords=[])]",
    "        return n",
    "def _prep(src):",
    "    return compile(ast.fix_missing_locations(_Weigh().visit(ast.parse(src, '<exec>'))), '<exec>', 'exec')",
    "def _num(x):",
    "    return float(x) if isinstance(x, (int, float)) and not isinstance(x, bool) else None",
    "def _one(c, case):",
    "    w = []",
    "    def weigh(x):",
    "        if isinstance(x, _Cmp):",
    "            w.append({'l': repr(x.l), 'op': x.op, 'r': repr(x.r), 'ln': _num(x.l), 'rn': _num(x.r), 'v': bool(x.v), 'str': isinstance(x.l, str) and isinstance(x.r, str)})",
    "        elif isinstance(x, bool):",
    "            w.append({'v': x})",
    "        else:",
    "            w.append({'bad': repr(x)})",
    "        if len(w) > 50:",
    "            raise RuntimeError('that is 50 weighings: is a loop running forever?')",
    "    ns = dict(zip(case['fields'], case['vals']))",
    "    ns.update({'weigh': weigh, '_pyide_cmp': _Cmp})",
    "    printed, err = _exec(c, ns)",
    "    return {'w': w, 'printed': printed, 'error': err}"
  ];
  function boolOf(t) {
    var s = String(t).trim();
    if (s === "True") return true;
    if (s === "False") return false;
    throw new Error("“" + s + "” isn't True or False (a capital T or F, as Python writes them).");
  }
  function fieldsText(fields, vals) {
    return fields.map(function (f, i) { return f + " " + (typeof vals[i] === "string" ? "\"" + vals[i] + "\"" : vals[i]); }).join(", ");
  }
  // Why a scale said the other thing, when there's a usual reason.
  function scaleTip(w) {
    if (!w || w.bad || !w.op) return "";
    if (w.ln !== null && w.ln !== undefined && w.ln === w.rn && /^[<>]=?$/.test(w.op))
      return " Both sides are " + w.l + ": < and > say False when they're the same, <= and >= say True.";
    if (w.str && w.l.toLowerCase() === w.r.toLowerCase() && w.l !== w.r) return " Capital letters count: Python sees " + w.l + " and " + w.r + " as different.";
    return "";
  }
  function judgeScale(p, cases, got) {
    var no = function (s) { return { solved: false, say: s, marks: [] }; };
    if (got.error && !got.rows) return no(stopped(got.error));
    var sb = solutionBroken(got);
    if (sb) return no(sb);
    var wantOf = function (i) {
      var row = got.rows[i];
      if (row.want) return p.fields ? (row.want.w[0] || {}).v : row.want.w.map(function (x) { return x.v; });
      return p.fields ? cases[i].want : cases[i].wants;
    };
    if (!p.fields) {
      var r = got.rows[0].got, ws = r.w, want = wantOf(0);
      if (r.error) return no(stopped(r.error));
      var marks = want.map(function (x, i) { return ws[i] && !ws[i].bad && ws[i].v === x ? "ok" : "no"; });
      if (!ws.length) return no("Nothing was weighed: put a comparison on a scale with weigh( ), like weigh(4 < 37).");
      for (var i = 0; i < ws.length; i++)
        if (ws[i].bad) return { solved: false, marks: marks, say: "Scale " + (i + 1) + " was given " + ws[i].bad + ": weigh( ) takes a comparison, like weigh(4 < 37)." };
      var k = marks.indexOf("no");
      if (k >= 0 && !ws[k]) return { solved: false, marks: marks, say: "There are " + want.length + " scales, and you weighed " + ws.length + ". Scale " + (k + 1) + " is still empty." };
      if (k >= 0) return { solved: false, marks: marks, say: "Scale " + (k + 1) + " says " + (ws[k].v ? "True" : "False") + ". It should say " + (want[k] ? "True" : "False") + "." + scaleTip(ws[k]) };
      if (ws.length > want.length) return { solved: false, marks: marks, say: "You weighed " + ws.length + " things, and there are " + want.length + " scales." };
      return { solved: true, marks: marks, say: "⚖️ Solved! Every scale says what it should." };
    }
    var ms = cases.map(function (c, i) { var r2 = got.rows[i].got; return !r2.error && r2.w.length === 1 && !r2.w[0].bad && r2.w[0].v === wantOf(i) ? "ok" : "no"; });
    var bad = ms.indexOf("no");
    if (bad < 0) return { solved: true, marks: ms, say: "⚖️ Solved! Every scale says what it should." };
    var c2 = cases[bad], r3 = got.rows[bad].got, on = "With " + fieldsText(p.fields, c2.vals) + ": ", right = ms.filter(function (m) { return m === "ok"; }).length, say;
    if (r3.error) say = stopped(r3.error, on);
    else if (!r3.w.length) say = on + "nothing was weighed. Put your comparison on the scale: weigh(" + p.fields[0] + " … ).";
    else if (r3.w.length > 1) say = on + "you weighed " + r3.w.length + " things. Weigh one comparison each time.";
    else if (r3.w[0].bad) say = on + "the scale was given " + r3.w[0].bad + ": weigh( ) takes a comparison, like weigh(" + p.fields[0] + " > 10).";
    else say = on + "your scale says " + (r3.w[0].v ? "True" : "False") + ". It should say " + (wantOf(bad) ? "True" : "False") + "." + scaleTip(r3.w[0]);
    return { solved: false, marks: ms, say: say + " (" + right + " of " + cases.length + " right.)" };
  }
  function drawScale(w, label, mark) {
    var s = el("div", "pz-scale" + (mark ? " is-" + mark : ""));
    var known = w && !w.bad && w.v !== undefined;
    var sign = el("div", "pz-scale-sign" + (known ? (w.v ? " is-true" : " is-false") : ""), known ? (w.v ? "True" : "False") : "?");
    s.appendChild(sign);
    var beam = el("div", "pz-scale-beam"), tilt = 0;
    if (w && typeof w.ln === "number" && typeof w.rn === "number" && w.ln !== w.rn) tilt = w.ln > w.rn ? -9 : 9;
    beam.style.setProperty("--tilt", tilt + "deg");
    beam.appendChild(el("span", "pz-pan", w && w.l !== undefined ? w.l : known ? "" : "?"));
    beam.appendChild(el("span", "pz-scale-op", w && w.op ? w.op : ""));
    beam.appendChild(el("span", "pz-pan", w && w.r !== undefined ? w.r : known ? "" : "?"));
    s.appendChild(beam);
    s.appendChild(el("div", "pz-scale-post"));
    s.appendChild(el("div", "pz-scale-label", label));
    return s;
  }
  var SCALE = {
    py: SCALE_PY,
    parse: function (p, sections, targetText) {
      if (p.fields) {
        p.fields.forEach(function (w) { if (!/^[A-Za-z_]\w*$/.test(w)) throw new Error("“" + w + "” in fields: isn't a variable name."); });
        var lines = (sections.target || []).filter(function (l) { return l.trim() && !/^\s*#/.test(l); });
        if (!lines.length) throw new Error("A scale with fields: has a target: section, a row a line: 15 -> True.");
        p.scaleRows = lines.map(function (l) {
          var m = /^(.*?)\s*->\s*(\S.*)$/.exec(l), text = m ? m[1] : l.trim();
          if (!m && !(p.random && p.solution)) throw new Error("“" + l.trim() + "” needs the values, then -> and True or False, like: 15 -> True");
          if (valuesOf(text).length !== p.fields.length) throw new Error("“" + l.trim() + "” has " + valuesOf(text).length + " value(s), and fields: names " + p.fields.length + ".");
          return { text: text, want: m ? boolOf(m[2]) : null };
        });
      } else {
        if (p.random) throw new Error("random: on a scale needs fields: — the variables that change every Run.");
        if (targetText === null) throw new Error("A scale puzzle needs target: what each scale should say, in order: target: True, False.");
        p.wants = targetText.split(",").map(boolOf);
      }
    },
    cases: function (p) {
      if (!p.fields) return [{ fields: [], vals: [], wants: p.wants }];
      var out = [], n = p.random || p.scaleRows.length;
      for (var i = 0; i < n; i++) {
        var t = p.scaleRows[i % p.scaleRows.length];
        out.push({ fields: p.fields, vals: valuesOf(p.random ? drawRandom(t.text) : t.text), want: p.random ? null : t.want });
      }
      return out;
    },
    judge: judgeScale,
    placeholder: function (p) { return p.fields ? "weigh(" + p.fields[0] + " >= 13)" : "weigh(4 < 37)"; },
    draw: function (p) {
      var host = el("div", "pz-scales");
      var labels = function (cases, got) {
        if (!p.fields) return cases[0].wants.map(function (x, i) { return "Scale " + (i + 1) + " · should say " + (x ? "True" : "False"); });
        return cases.map(function (c, i) {
          var want = c.want !== null && c.want !== undefined ? c.want : got && got.rows && got.rows[i].want ? (got.rows[i].want.w[0] || {}).v : null;
          return fieldsText(p.fields, c.vals) + " · should say " + (want === null || want === undefined ? "?" : want ? "True" : "False");
        });
      };
      return {
        el: host,
        show: function (cases) {
          host.textContent = "";
          labels(cases).forEach(function (t) { host.appendChild(drawScale(null, t, "")); });
        },
        play: function (cases, got, v, done, alive) {
          var ls = labels(cases, got), i = 0, ws = !p.fields ? got.rows[0].got.w : null;
          (function next() {
            if (!alive()) return;
            if (i >= ls.length) return done();
            var w = ws ? ws[i] : got.rows[i].got.w[0];
            host.replaceChild(drawScale(w || null, ls[i], v.marks[i] || ""), host.children[i]);
            i++;
            setTimeout(next, 450);
          })();
        }
      };
    }
  };

  /* -------------------------------------------------------------- LETTERS
     `match: letters` (strings: indexes, slices, backwards): the word is drawn
     as tiles, each with its index under it and its negative index over it;
     the letters the program reads light up as it reads them (word is a str
     that notes every [i], [a:b] and loop over it), and what it prints last
     is the screen, which must say the target.
       word: OCEAN           (word: secret = OCEAN for another name)
       target: CEA           (several words: word: OCEAN, ROBOT and a target:
                              section, a line each) */
  var LETTERS_PY = [
    "def _one(c, case):",
    "    seen = []",
    "    class _Word(str):",
    "        def __getitem__(self, k):",
    "            n = len(self)",
    "            if isinstance(k, slice):",
    "                seen.append(list(range(*k.indices(n))))",
    "            elif isinstance(k, int) and -n <= k < n:",
    "                seen.append([k % n])",
    "            return str.__getitem__(self, k)",
    "        def __iter__(self):",
    "            for i in range(len(self)):",
    "                seen.append([i])",
    "                yield str.__getitem__(self, i)",
    "    _Word.__name__ = _Word.__qualname__ = 'str'   # errors say 'str', as for any text",
    "    ns = {case['name']: _Word(case['word'])}",
    "    printed, err = _exec(c, ns)",
    "    return {'seen': seen[:60], 'printed': printed, 'error': err}"
  ];
  function letterTip(got, want, word) {
    if (got.split("").reverse().join("") === want) return " That's backwards.";
    if (want.indexOf(got) === 0 && want.length === got.length + 1) return " One letter short: a slice stops just BEFORE its end number, so [1:4] is letters 1, 2 and 3.";
    if (got.indexOf(want) === 0 && got.length === want.length + 1) return " One letter too many: a slice stops just BEFORE its end number.";
    if (got.toLowerCase() === want.toLowerCase()) return " Capital letters count.";
    // Counted from 1: the letter just after the one wanted.
    if (got.length === 1 && want.length === 1 && word.indexOf(got) === word.indexOf(want) + 1) return " Counting starts at 0: the first letter is [0], the second [1].";
    return "";
  }
  function judgeLetters(p, cases, got) {
    var no = function (s) { return { solved: false, say: s, marks: [] }; };
    if (got.error && !got.rows) return no(stopped(got.error));
    var sb = solutionBroken(got);
    if (sb) return no(sb);
    var wants = cases.map(function (c, i) { return c.want !== null ? c.want : screenOf(got.rows[i].want.printed); });
    var marks = cases.map(function (c, i) { var r = got.rows[i].got; return !r.error && screenOf(r.printed) === wants[i] ? "ok" : "no"; });
    var bad = marks.indexOf("no");
    if (bad < 0) return { solved: true, marks: marks, say: "🔓 Solved! " + (cases.length > 1 ? "Every screen says" : "The screen says") + " what it should." };
    var c = cases[bad], r = got.rows[bad].got, on = cases.length > 1 ? "With the word “" + c.word + "”: " : "", shown = screenOf(r.printed), say;
    if (r.error) say = stopped(r.error, on);
    else if (shown === null) say = on + "nothing is on the screen. print( ) what you made from " + c.name + ".";
    else say = on + "the screen says “" + shown + "”. It should say “" + wants[bad] + "”." + letterTip(shown, wants[bad], c.word);
    if (marks.indexOf("ok") >= 0) say += " One program has to work for every word.";
    return { solved: false, marks: marks, say: capital(say) };
  }
  function drawWord(c, want) {
    var box = el("div", "pz-word");
    var tiles = el("div", "pz-tiles"), n = c.word.length;
    c.word.split("").forEach(function (ch, i) {
      var t = el("div", "pz-tile");
      t.appendChild(el("span", "pz-tile-neg", String(i - n)));
      t.appendChild(el("span", "pz-tile-ch", ch === " " ? "␣" : ch));
      t.appendChild(el("span", "pz-tile-i", String(i)));
      tiles.appendChild(t);
    });
    box.appendChild(tiles);
    var scr = el("div", "pz-screen");
    scr.appendChild(el("span", "pz-screen-head", "Screen"));
    box._screen = el("span", "pz-screen-text", "");
    scr.appendChild(box._screen);
    box.appendChild(scr);
    box._want = el("p", "pz-want", "Should say: " + (want === null ? "?" : want));
    box.appendChild(box._want);
    return box;
  }
  var LETTERS = {
    py: LETTERS_PY,
    parse: function (p, sections, targetText) {
      if (!p.keys.word) throw new Error("A letters puzzle needs word: the word on the tiles, like word: OCEAN.");
      var m = /^\s*([A-Za-z_]\w*)\s*=\s*(.*)$/.exec(p.keys.word);
      p.wordName = m ? m[1] : "word";
      p.words = answersOf(m ? m[2] : p.keys.word).filter(function (w) { return w !== ""; });
      if (!p.words.length) throw new Error("word: needs a word, like word: OCEAN.");
      if (p.solution) { p.targets = null; return; }
      if (p.random || p.words.some(hasRandom)) throw new Error("A letters puzzle whose words change (random:) needs a solution: section: the program that gets it right.");
      var lines = targetText !== null ? [targetText] : (sections.target || []).filter(function (l) { return l.trim(); });
      if (lines.length !== p.words.length) throw new Error("A letters puzzle needs a target for each word: " + p.words.length + " word(s), " + lines.length + " target(s). Several go in a target: section, a line each.");
      p.targets = lines.map(function (l) { return l.trim(); });
    },
    cases: function (p) {
      var n = p.random || p.words.length, out = [];
      for (var i = 0; i < n; i++)
        out.push({ name: p.wordName, word: drawRandom(p.words[i % p.words.length]), want: p.targets ? p.targets[i % p.targets.length] : null });
      return out;
    },
    judge: judgeLetters,
    placeholder: function (p) { return "print(" + p.wordName + "[0])"; },
    draw: function (p) {
      var host = el("div", "pz-words"), boxes = [];
      return {
        el: host,
        show: function (cases) {
          host.textContent = "";
          boxes = cases.map(function (c) { var b = drawWord(c, c.want); host.appendChild(b); return b; });
        },
        play: function (cases, got, v, done, alive) {
          var k = 0;
          (function next() {
            if (!alive()) return;
            if (k >= cases.length) return done();
            var b = boxes[k], r = got.rows[k].got, tiles = b.querySelectorAll(".pz-tile"), picks = (r.seen || []).slice(0, 14), j = 0;
            if (got.rows[k].want) b._want.textContent = "Should say: " + (screenOf(got.rows[k].want.printed) || "");
            (function pick() {
              if (!alive()) return;
              Array.prototype.forEach.call(tiles, function (t) { t.classList.remove("is-read"); });
              if (j < picks.length) {
                picks[j].forEach(function (i) { if (tiles[i]) tiles[i].classList.add("is-read"); });
                j++;
                return setTimeout(pick, 320);
              }
              // Every letter it ever read, left lit.
              (r.seen || []).forEach(function (s) { s.forEach(function (i) { if (tiles[i]) tiles[i].classList.add("is-read"); }); });
              var shown = screenOf(r.printed);
              b._screen.textContent = shown === null ? "" : shown;
              b.classList.add(v.marks[k] === "ok" ? "is-ok" : "is-no");
              k++;
              setTimeout(next, 300);
            })();
          })();
        }
      };
    }
  };

  /* ------------------------------------------------------- STREET, STREAM
     A list the program loops over, drawn: `given: houses = 8, 55, 27` is a
     list it starts with (its loop is watched: the list notes each item as
     the loop reaches it, and houses[i]), other `given:` lines plain values.
     STREET (`match: street`; looping over a list): a cart rides along the
     houses as the loop does, and deliver(house) leaves a package there; the
     target is the houses that get one, in order.
     STREAM (`match: stream`; the biggest so far, counting, a flag): the
     items arrive one at a time, and the variables in `watch:` are signs
     that change as they go by; the target is what they hold at the end
     (`target: biggest = 48, smallest = 7`), compared by Python's == (so 48
     and 48.0 are the same, True and 1 are not). */
  function listWrapPy(cls, onItem) {
    return [
      "    class " + cls + "(list):",
      "        def __iter__(self):",
      "            i = 0",
      "            while i < len(self):",
      "                " + onItem,
      "                yield list.__getitem__(self, i)",
      "                i += 1",
      "        def __getitem__(self, k):",
      "            if isinstance(k, int) and -len(self) <= k < len(self):",
      "                i = k % len(self)",
      "                " + onItem,
      "            return list.__getitem__(self, k)"
    ];
  }
  var STREET_PY = [
    "def _one(c, case):",
    "    ev = []"
  ].concat(listWrapPy("_Street", "ev.append({'at': i})"), [
    "    def deliver(house):",
    "        ev.append({'deliver': house if isinstance(house, (int, float, str)) and not isinstance(house, bool) else repr(house)})",
    "        if len(ev) > 3000:",
    "            raise RuntimeError('that is a lot of stops: is a loop running forever?')",
    "    ns = {'deliver': deliver}",
    "    for g in case['given']:",
    "        ns[g['name']] = _Street(g['value']) if g['name'] == case['list'] else g['value']",
    "    printed, err = _exec(c, ns)",
    "    return {'ev': ev[:3000], 'printed': printed, 'error': err}"
  ]);
  function delivered(r) { return (r.ev || []).filter(function (e) { return "deliver" in e; }).map(function (e) { return e.deliver; }); }
  function judgeStreet(p, cases, got) {
    var no = function (s) { return { solved: false, say: s, marks: [] }; };
    if (got.error && !got.rows) return no(stopped(got.error));
    var sb = solutionBroken(got);
    if (sb) return no(sb);
    var says = [], marks = [];
    cases.forEach(function (c, i) {
      var r = got.rows[i].got, want = c.want || delivered(got.rows[i].want), mine = delivered(r), houses = c.given.filter(function (g) { return g.name === c.list; })[0].value;
      var on = nthCase(p, i, cases.length), say = "";
      if (r.error) say = stopped(r.error, on);
      else if (!mine.length && want.length) say = on + "no packages were delivered. Call deliver(…) with each house that gets one.";
      else {
        var stray = mine.filter(function (v) { return !houses.some(function (h) { return sameValue(h, v); }); })[0];
        if (stray !== undefined) say = on + "there's no house " + shownValue(stray) + " on this street.";
        else {
          for (var k = 0; k < Math.max(mine.length, want.length) && !say; k++) {
            if (k >= mine.length) say = on + "only " + mine.length + " package" + (mine.length === 1 ? " was" : "s were") + " delivered, and " + want.length + " houses need one. House " + shownValue(want[k]) + " is still waiting.";
            else if (k >= want.length) say = on + "house " + shownValue(mine[k]) + " got a package it doesn't need.";
            else if (!sameValue(mine[k], want[k])) say = on + "package " + (k + 1) + " went to house " + shownValue(mine[k]) + ". It should go to house " + shownValue(want[k]) + ".";
          }
        }
      }
      marks.push(say ? "no" : "ok");
      if (say) says.push(capital(say));
    });
    if (!says.length) return { solved: true, marks: marks, say: "🚲 Solved! Every package went to the right house." };
    return { solved: false, marks: marks, say: says[0] + (cases.length > 1 && marks.some(function (m) { return m === "ok"; }) ? " One program has to work on every street." : "") };
  }
  function drawStreet(c, want) {
    var houses = c.given.filter(function (g) { return g.name === c.list; })[0].value;
    var st = el("div", "pz-street");
    st.style.setProperty("--n", houses.length);
    var left = (want || []).slice();
    houses.forEach(function (h, i) {
      var hs = el("div", "pz-house");
      // A house the target sends a package to wears a 📮 (each wanted delivery once).
      var w = left.findIndex(function (x) { return sameValue(x, h); });
      if (w >= 0) { left.splice(w, 1); hs.classList.add("is-wanted"); hs.appendChild(el("span", "pz-house-want", "📮")); }
      hs.appendChild(el("span", "pz-house-roof", "🏠"));
      hs.appendChild(el("span", "pz-house-num", String(h)));
      hs.appendChild(el("span", "pz-house-i", c.list + "[" + i + "]"));
      st.appendChild(hs);
    });
    st._cart = el("div", "pz-cart", "🚲");
    st._cart.style.setProperty("--i", 0);
    st.appendChild(st._cart);
    st._houses = houses;
    return st;
  }
  var STREET = {
    py: STREET_PY,
    parse: function (p, sections, targetText) {
      if (!p.listName) throw new Error("A street needs given: the houses, a list: given: houses = 8, 55, 27.");
      if (p.solution) return;
      if (p.random || p.given.some(function (g) { return hasRandom(g.text); })) throw new Error("A street whose houses change (random:) needs a solution: section: the program that gets it right.");
      if (targetText === null) throw new Error("A street needs target: the houses that get a package, in order: target: 8, 14.");
      p.target = valuesOf(targetText);
    },
    cases: function (p) {
      var n = p.random || 1, out = [];
      for (var i = 0; i < n; i++) out.push({ given: givenCase(p), list: p.listName, want: p.target || null });
      return out;
    },
    judge: judgeStreet,
    placeholder: function (p) { return "for house in " + p.listName + ":\n    deliver(house)"; },
    draw: function (p) {
      var host = el("div", "pz-streets"), streets = [];
      return {
        el: host,
        show: function (cases, got) {
          host.textContent = "";
          streets = cases.map(function (c, i) {
            var s = drawStreet(c, c.want || (got && got.rows && got.rows[i].want ? delivered(got.rows[i].want) : null));
            host.appendChild(s); return s;
          });
        },
        play: function (cases, got, v, done, alive) {
          var self = this;
          // The 📮s for a solution's street are known only now.
          if (got.rows.some(function (r) { return r.want; })) self.show(cases, got);
          var k = 0;
          (function nextStreet() {
            if (!alive()) return;
            if (k >= cases.length) return done();
            var st = streets[k], r = got.rows[k].got, want = cases[k].want || delivered(got.rows[k].want) || [];
            var evs = (r.ev || []).slice(0, 120), j = 0, at = -1, n = 0, houses = st._houses, used = {};
            var pace = Math.max(110, Math.min(380, Math.floor(5000 / Math.max(1, evs.length))));
            (function step() {
              if (!alive()) return;
              if (j >= evs.length) { st.classList.add(v.marks[k] === "ok" ? "is-ok" : "is-no"); k++; return setTimeout(nextStreet, 300); }
              var e = evs[j++];
              if ("at" in e) { at = e.at; st._cart.style.setProperty("--i", at); }
              else {
                // Where it lands: the house the cart is at, if that's the one; else the first such house.
                var hi = at >= 0 && sameValue(houses[at], e.deliver) ? at : houses.findIndex(function (h, x) { return sameValue(h, e.deliver) && !used[x]; });
                if (hi < 0) hi = houses.findIndex(function (h) { return sameValue(h, e.deliver); });
                var ok = n < want.length && sameValue(want[n], e.deliver);
                n++;
                if (hi >= 0) {
                  used[hi] = 1;
                  var h = st.children[hi];
                  h.appendChild(el("span", "pz-pkg" + (ok ? "" : " is-wrong"), "📦"));
                  if (!ok) h.classList.add("is-wrong");
                }
              }
              setTimeout(step, pace);
            })();
          })();
        }
      };
    }
  };

  var STREAM_PY = [
    "def _snap(ns, names):",
    "    return {n: repr(ns[n]) for n in names if n in ns}",
    "def _same(a, b):",
    "    if isinstance(a, bool) or isinstance(b, bool):",
    "        return type(a) is type(b) and a == b",
    "    if isinstance(a, (int, float)) and isinstance(b, (int, float)):",
    "        return abs(a - b) < 1e-9",
    "    return type(a) is type(b) and a == b",
    "def _one(c, case):",
    "    ev = []",
    "    ns = {}"
  ].concat(listWrapPy("_Stream", "ev.append({'at': i, 'vars': _snap(ns, case['watch'])})"), [
    "    for g in case['given']:",
    "        ns[g['name']] = _Stream(g['value']) if g['name'] == case['list'] else g['value']",
    "    printed, err = _exec(c, ns)",
    "    final = {n: ns[n] for n in case['watch'] if n in ns}",
    "    return {'ev': ev[:400], 'vars': {n: repr(v) for n, v in final.items()}, '_raw': final, 'printed': printed, 'error': err}",
    "def _post(row, case):",
    "    got = row['got'].pop('_raw')",
    "    if 'want' in row:",
    "        want = row['want'].pop('_raw')",
    "    else:",
    "        want = {}",
    "        for n, t in case['target'].items():",
    "            try:",
    "                want[n] = ast.literal_eval(t)",
    "            except Exception:",
    "                want[n] = t",
    "    row['check'] = [{'name': n, 'want': repr(want[n]) if n in want else None, 'got': repr(got[n]) if n in got else None,",
    "                     'ok': n in got and n in want and _same(got[n], want[n])} for n in case['watch']]"
  ]);
  function judgeStream(p, cases, got) {
    var no = function (s) { return { solved: false, say: s, marks: [] }; };
    if (got.error && !got.rows) return no(stopped(got.error));
    var sb = solutionBroken(got);
    if (sb) return no(sb);
    var says = [], marks = [];
    cases.forEach(function (c, i) {
      var row = got.rows[i], r = row.got, on = nthCase(p, i, cases.length), say = "";
      var items = c.given.filter(function (g) { return g.name === c.list; })[0].value;
      if (r.error) say = stopped(r.error, on);
      else {
        var miss = row.check.filter(function (x) { return !x.ok; })[0];
        if (miss && miss.got === null) say = on + "your program never made " + miss.name + ".";
        else if (miss) {
          say = on + "at the end, " + miss.name + " is " + miss.got + ". It should be " + miss.want + ".";
          var snaps = (r.ev || []).map(function (e) { return e.vars[miss.name]; }).filter(function (x) { return x !== undefined; });
          var inItems = function (t) { return items.some(function (it) { return pyText(typeof it === "number" && it === Math.floor(it) ? { int: it } : it) === t || String(it) === t; }); };
          if (!inItems(miss.got) && inItems(miss.want) && /^-?\d/.test(miss.got)) say += " " + miss.got + " isn't one of the items: did it start at a value no item could beat? Start it at the first item.";
          else if (snaps.length > 1 && snaps.every(function (s) { return s === miss.got; })) say += " It never changed as the items went by: is the if inside the loop?";
        }
      }
      marks.push(say ? "no" : "ok");
      if (say) says.push(capital(say));
    });
    if (!says.length) return { solved: true, marks: marks, say: "🎣 Solved! " + (cases.length > 1 ? "Every time, the" : "The") + " signs say what they should." };
    return { solved: false, marks: marks, say: says[0] + (marks.indexOf("ok") >= 0 ? " One program has to work for every catch." : "") };
  }
  function drawStream(p, c, wantVars) {
    var items = c.given.filter(function (g) { return g.name === c.list; })[0].value;
    var box = el("div", "pz-stream");
    var lane = el("div", "pz-lane");
    items.forEach(function (it, i) {
      var t = el("span", "pz-item", String(it));
      t.title = c.list + "[" + i + "]";
      lane.appendChild(t);
    });
    box.appendChild(lane);
    var signs = el("div", "pz-signs");
    box._signs = {};
    p.watch.forEach(function (n) {
      var s = el("div", "pz-sign");
      s.appendChild(el("span", "pz-sign-name", n));
      var v = el("span", "pz-sign-val", "—");
      s.appendChild(v);
      var w = el("span", "pz-sign-want", "should be " + (wantVars && wantVars[n] !== undefined && wantVars[n] !== null ? wantVars[n] : "?"));
      s.appendChild(w);
      box._signs[n] = { el: s, val: v, want: w };
      signs.appendChild(s);
    });
    box.appendChild(signs);
    box._lane = lane;
    return box;
  }
  var STREAM = {
    py: STREAM_PY,
    parse: function (p, sections, targetText) {
      if (!p.listName) throw new Error("A stream needs given: the items, a list: given: fish = 12, 48, 41.");
      if (!p.watch || !p.watch.length) throw new Error("A stream needs watch: the variables on the signs, like watch: biggest.");
      p.watch.forEach(function (w) { if (!/^[A-Za-z_]\w*$/.test(w)) throw new Error("“" + w + "” in watch: isn't a variable name."); });
      if (p.solution) return;
      if (p.random || p.given.some(function (g) { return hasRandom(g.text); })) throw new Error("A stream whose items change (random:) needs a solution: section: the program that gets it right.");
      var parts = targetText !== null ? splitArgs(targetText) : (sections.target || []).filter(function (l) { return l.trim(); });
      p.streamTarget = {};
      parts.forEach(function (t) {
        var m = /^\s*([A-Za-z_]\w*)\s*=\s*(.+?)\s*$/.exec(t);
        if (!m) throw new Error("“" + t.trim() + "” in target: is name = value, like biggest = 48.");
        p.streamTarget[m[1]] = m[2];
      });
      p.watch.forEach(function (w) { if (!(w in p.streamTarget)) throw new Error("target: needs what " + w + " should be at the end."); });
    },
    cases: function (p) {
      var n = p.random || 1, out = [];
      for (var i = 0; i < n; i++) out.push({ given: givenCase(p), list: p.listName, watch: p.watch, target: p.streamTarget || {} });
      return out;
    },
    judge: judgeStream,
    placeholder: function (p) { return p.watch[0] + " = " + p.listName + "[0]\nfor item in " + p.listName + ":\n    …"; },
    draw: function (p) {
      var host = el("div", "pz-streams"), boxes = [];
      var wantsOf = function (c, row) {
        if (row && row.check) { var o = {}; row.check.forEach(function (x) { o[x.name] = x.want; }); return o; }
        return p.streamTarget || null;
      };
      return {
        el: host,
        show: function (cases, got) {
          host.textContent = "";
          boxes = cases.map(function (c, i) { var b = drawStream(p, c, wantsOf(c, got && got.rows && got.rows[i])); host.appendChild(b); return b; });
        },
        play: function (cases, got, v, done, alive) {
          this.show(cases, got);
          var k = 0;
          (function nextBox() {
            if (!alive()) return;
            if (k >= cases.length) return done();
            var b = boxes[k], row = got.rows[k], r = row.got, evs = (r.ev || []).slice(0, 60), j = 0, items = b._lane.children;
            var set = function (vars) { Object.keys(b._signs).forEach(function (n) { if (vars && n in vars) b._signs[n].val.textContent = vars[n]; }); };
            (function step() {
              if (!alive()) return;
              if (j < evs.length) {
                var e = evs[j++];
                set(e.vars);
                Array.prototype.forEach.call(items, function (t, x) { t.classList.toggle("is-here", x === e.at); if (x < e.at) t.classList.add("is-past"); });
                return setTimeout(step, 520);
              }
              Array.prototype.forEach.call(items, function (t) { t.classList.remove("is-here"); t.classList.add("is-past"); });
              set(r.vars);
              (row.check || []).forEach(function (x) { if (b._signs[x.name]) b._signs[x.name].el.classList.add(x.ok ? "is-ok" : "is-no"); });
              k++;
              setTimeout(nextBox, 300);
            })();
          })();
        }
      };
    }
  };

  /* ----------------------------------------------------------------- TANK
     `match: tank` (while loops): carry() brings a bucket, is_full() says
     whether the tank is full, level() how much is in it; `size` and
     `bucket` are given. Solved when every tank is full and no bucket was
     carried after it was — so the loop has to stop by itself. `size: 20-50`
     is a different size every Run (with `random: 3`, three tanks), so a
     counted loop (for i in range(14)) only fills the tank it was counted
     for. `count: yes` also asks for how many buckets it took, printed. */
  var TANK_PY = [
    "def _one(c, case):",
    "    s = {'water': 0, 'carried': 0, 'full': None, 'spilt': 0}",
    "    size, bucket = case['size'], case['bucket']",
    "    def carry():",
    "        if s['water'] >= size:",
    "            s['spilt'] += 1",
    "        s['water'] += bucket",
    "        s['carried'] += 1",
    "        if s['full'] is None and s['water'] >= size:",
    "            s['full'] = s['carried']",
    "        if s['spilt'] > 30:",
    "            raise RuntimeError('the tank has overflowed 30 buckets: is the loop ever told to stop?')",
    "    def is_full():",
    "        return s['water'] >= size",
    "    def level():",
    "        return min(s['water'], size)",
    "    ns = {'carry': carry, 'is_full': is_full, 'level': level, 'size': size, 'bucket': bucket}",
    "    printed, err = _exec(c, ns)",
    "    return dict(s, printed=printed, error=err)"
  ];
  function judgeTank(p, cases, got) {
    var no = function (s) { return { solved: false, say: s, marks: [] }; };
    if (got.error && !got.rows) return no(stopped(got.error));
    var says = [], marks = [];
    cases.forEach(function (c, i) {
      var r = got.rows[i].got, on = cases.length > 1 ? "Tank " + (i + 1) + " (it holds " + c.size + "): " : "", say = "", name = "the tank of " + c.size;
      if (r.error && /100,000 lines/.test(r.error) && !r.carried) say = on + "the loop never stopped, and nothing was carried. Is carry() inside the loop?";
      else if (r.error && /overflowed/.test(r.error)) say = on + name + " was full after " + r.full + " buckets, and the loop kept carrying. It has to stop when the tank is full.";
      else if (r.error) say = stopped(r.error, on);
      else if (!r.carried) say = on + "nothing was carried. carry() brings one bucket.";
      else if (r.water < c.size) say = on + name + " has " + r.water + " in it: not full yet. Keep carrying until it's full.";
      else if (r.spilt) say = on + name + " was full after " + r.full + " bucket" + (r.full === 1 ? "" : "s") + ", and you carried " + r.carried + ": " + (r.spilt === 1 ? "the last one" : "the last " + r.spilt) + " spilled. Stop as soon as it's full.";
      else if (p.count) {
        var shown = screenOf(r.printed);
        if (shown === null) say = on + "it's full! Now print how many buckets it took.";
        else if (!(+shown === r.carried)) say = on + "you printed " + shown + ", and it took " + r.carried + " bucket" + (r.carried === 1 ? "" : "s") + ". Count each one as it's carried.";
      }
      marks.push(say ? "no" : "ok");
      if (say) says.push(capital(say));
    });
    if (!says.length) return { solved: true, marks: marks, say: "🪣 Solved! " + (cases.length > 1 ? "Every tank filled" : "Filled") + " to the top, and not a drop spilled." };
    // A counted loop: right for one size only. The sizes change, so the loop has to watch the tank.
    var counted = p.size[0] !== p.size[1] && cases.some(function (c, i) { var r = got.rows[i].got; return !r.error && (r.spilt || (r.carried && r.water < c.size)); });
    return { solved: false, marks: marks, say: says[0] + (counted ? " The tank is a different size every Run: stop when it's full, not after a number of buckets." : "") };
  }
  function drawTank(c) {
    var t = el("div", "pz-tank");
    var glass = el("div", "pz-tank-glass");
    t._fill = el("div", "pz-tank-fill");
    glass.appendChild(t._fill);
    t._spill = el("div", "pz-tank-spill", "");
    glass.appendChild(t._spill);
    t._level = el("span", "pz-tank-level", "0 / " + c.size);
    glass.appendChild(t._level);
    t.appendChild(glass);
    t._count = el("p", "pz-tank-count", "🪣 × 0");
    t.appendChild(t._count);
    t.appendChild(el("p", "puzzle-cap", "Holds " + c.size + " · a bucket is " + c.bucket));
    return t;
  }
  var TANK = {
    py: TANK_PY,
    parse: function (p, sections, targetText) {
      var sz = String(p.keys.size || "").trim(), m;
      if ((m = /^(\d+)$/.exec(sz))) p.size = [+m[1], +m[1]];
      else if ((m = /^(\d+)\s*-\s*(\d+)$/.exec(sz))) p.size = [Math.min(+m[1], +m[2]), Math.max(+m[1], +m[2])];
      else throw new Error("A tank needs size: how much it holds, like size: 41, or size: 20-50 for a different size every Run.");
      if (p.size[0] < 1 || p.size[1] > 500) throw new Error("size: is from 1 to 500.");
      p.bucket = p.keys.bucket === undefined ? 1 : +p.keys.bucket;
      if (!(p.bucket >= 1 && p.bucket <= 50 && p.bucket === Math.floor(p.bucket))) throw new Error("bucket: is how much a bucket holds, a whole number from 1 to 50.");
      p.count = /^yes$/i.test(String(p.keys.count || "").trim());
      if (p.random && p.size[0] === p.size[1]) throw new Error("random: with a tank needs a size that changes: size: 20-50.");
      if (targetText !== null || sections.target) throw new Error("A tank has no target: it's full when it's full.");
    },
    cases: function (p) {
      var n = p.random || 1, out = [];
      for (var i = 0; i < n; i++) out.push({ size: p.size[0] + Math.floor(rand() * (p.size[1] - p.size[0] + 1)), bucket: p.bucket });
      return out;
    },
    judge: judgeTank,
    placeholder: function () { return "while not is_full():\n    carry()"; },
    draw: function (p) {
      var host = el("div", "pz-tanks"), tanks = [];
      return {
        el: host,
        show: function (cases) {
          host.textContent = "";
          tanks = cases.map(function (c) { var t = drawTank(c); host.appendChild(t); return t; });
        },
        play: function (cases, got, v, done, alive) {
          var k = 0;
          (function nextTank() {
            if (!alive()) return;
            if (k >= cases.length) return done();
            var t = tanks[k], c = cases[k], r = got.rows[k].got, n = 0, steps = Math.min(r.carried || 0, 60);
            var per = steps ? (r.carried || 0) / steps : 0, pace = Math.max(45, Math.min(300, Math.floor(2600 / Math.max(1, steps))));
            (function pour() {
              if (!alive()) return;
              if (n < steps) {
                n++;
                var carried = Math.round(n * per), water = carried * c.bucket;
                t._fill.style.height = Math.min(100, 100 * water / c.size) + "%";
                t._level.textContent = Math.min(water, c.size) + " / " + c.size;
                t._count.textContent = "🪣 × " + carried;
                if (water > c.size && (carried - 1) * c.bucket >= c.size) { t.classList.add("is-spilling"); t._spill.textContent = "💦"; }
                return setTimeout(pour, pace);
              }
              t.classList.add(v.marks[k] === "ok" ? "is-ok" : "is-no");
              k++;
              setTimeout(nextTank, 300);
            })();
          })();
        }
      };
    }
  };

  /* -------------------------------------------------------------- KITCHEN
     `match: kitchen` (the order of steps, then functions and parameters):
     the target is the orders, one a line, each a plate's layers from the
     bottom up — `bread, cheese, bread`. add("cheese") puts a layer on the
     plate, serve() sends it out and starts the next; `orders` is a list of
     the orders (a list of lists), for a loop or a function to read. With
     `define: make_sandwich` and `max lines:` a function with a parameter is
     the way through. An order may be drawn ({ham|cheese}), and `random: 3`
     makes three orders from the lines. `foods:` is what's on the shelves
     (else every food the orders could use). */
  var KITCHEN_PY = [
    "def _one(c, case):",
    "    plates, ops = [[]], []",
    "    foods = case['foods']",
    "    def add(food):",
    "        if not isinstance(food, str):",
    "            raise TypeError('add( ) takes a food in quotes, like add(\"bread\"), not %r' % (food,))",
    "        if food not in foods:",
    "            raise ValueError('there is no %r in this kitchen. There is %s.' % (food, ', '.join(foods)))",
    "        plates[-1].append(food)",
    "        ops.append(['add', food])",
    "        if len(ops) > 400:",
    "            raise RuntimeError('that is 400 steps: is a loop running forever?')",
    "    def serve():",
    "        ops.append(['serve', list(plates[-1])])",
    "        plates.append([])",
    "        if len(ops) > 400:",
    "            raise RuntimeError('that is 400 steps: is a loop running forever?')",
    "    ns = {'add': add, 'serve': serve, 'orders': [list(o) for o in case['orders']]}",
    "    printed, err = _exec(c, ns)",
    "    return {'served': [o[1] for o in ops if o[0] == 'serve'], 'left': plates[-1], 'ops': ops, 'printed': printed, 'error': err}"
  ];
  function sameList(a, b) { return a.length === b.length && a.every(function (x, i) { return x === b[i]; }); }
  function judgeKitchen(p, cases, got, code) {
    var no = function (s) { return { solved: false, say: s, marks: [] }; };
    var pre = [];
    (p.define || []).forEach(function (name) {
      var d = defines(code, name, "python");
      if (!d.made) pre.push("This puzzle wants a function: make " + name + "( ) with def " + name + "(…):, then use it.");
      else if (!d.used) pre.push("You made " + name + "( ), but never used it: call it for each order.");
    });
    var n = codeLines(code);
    if (p.maxLines && n > p.maxLines) pre.push("Your program is " + n + " lines, and this kitchen allows " + p.maxLines + ". A function can do the same steps for every order.");
    if (got.error && !got.rows) return no(stopped(got.error));
    var c = cases[0], r = got.rows[0].got, orders = c.orders, served = r.served || [], say = "", marks = [];
    orders.forEach(function (o, k) { marks.push(served[k] && sameList(served[k], o) ? "ok" : "no"); });
    if (r.error) say = stopped(r.error);
    else if (!r.ops.length) say = "Nothing happened: add(\"bread\") puts food on the plate, and serve() sends it out.";
    else {
      for (var k = 0; k < orders.length && !say; k++) {
        var o = orders[k];
        if (k >= served.length) say = k === served.length && r.left.length ? "Order " + (k + 1) + " is still on the counter: serve() it." : "Order " + (k + 1) + " was never served.";
        else if (!sameList(served[k], o)) {
          say = "Order " + (k + 1) + " wants " + o.join(", ") + ", and the plate had " + (served[k].length ? served[k].join(", ") : "nothing") + ".";
          if (served[k].slice().sort().join() === o.slice().sort().join()) say += " Everything's there, in another order: the layers go on in the order you add them, bottom first.";
        }
      }
      if (!say && served.length > orders.length) say = "You served " + served.length + " plates, and there " + (orders.length === 1 ? "is 1 order" : "are " + orders.length + " orders") + ".";
      if (!say && r.left.length) say = "There's food left on the counter: " + r.left.join(", ") + ".";
    }
    if (say) pre.push(say);
    if (!pre.length) return { solved: true, marks: marks, say: "🥪 Solved! Every order served just right." };
    return { solved: false, marks: marks, say: pre.join("  ") };
  }
  var FOOD_HEX = { bread: "#d9a35b", toast: "#b97a3a", cheese: "#f5c842", ham: "#f08da0", turkey: "#e8c39e", tomato: "#e5484d",
                   lettuce: "#5bbf5b", egg: "#fff3b0", bacon: "#b5523b", onion: "#e9d8f0", pickle: "#7aa14f", jam: "#9b2d4a",
                   "peanut butter": "#b07a3f", butter: "#ffe9a0", chicken: "#e9b872", patty: "#6b3f2a", bun: "#e0a85a" };
  function drawLayer(food) {
    var l = el("div", "pz-layer", food), hex = FOOD_HEX[food];
    if (!hex) { var h = 0; for (var i = 0; i < food.length; i++) h = (h * 31 + food.charCodeAt(i)) % 360; hex = "hsl(" + h + " 45% 62%)"; }
    l.style.background = hex;
    return l;
  }
  function drawStack(layers, cls) {
    var s = el("div", "pz-stack" + (cls ? " " + cls : ""));
    layers.forEach(function (f) { s.appendChild(drawLayer(f)); });
    return s;
  }
  var KITCHEN = {
    py: KITCHEN_PY,
    parse: function (p, sections, targetText) {
      var lines = targetText !== null ? [targetText] : (sections.target || []).filter(function (l) { return l.trim() && !/^\s*#/.test(l); });
      if (!lines.length) throw new Error("A kitchen needs its orders: a target: section, an order a line, its layers bottom first: bread, cheese, bread.");
      p.orderLines = lines.map(function (l) { return l.trim(); });
      var all = [];
      p.orderLines.forEach(function (l) { answersOf(everyChoice(l)).forEach(function (f) { if (f && all.indexOf(f) < 0) all.push(f); }); });
      p.foods = p.keys.foods ? answersOf(p.keys.foods).filter(Boolean) : all;
      all.forEach(function (f) { if (p.foods.indexOf(f) < 0) throw new Error("An order uses “" + f + "”, and foods: doesn't have it."); });
    },
    cases: function (p) {
      var n = p.random || p.orderLines.length, orders = [];
      for (var i = 0; i < n; i++) orders.push(answersOf(drawRandom(p.orderLines[i % p.orderLines.length])).filter(Boolean));
      return [{ orders: orders, foods: p.foods }];
    },
    judge: judgeKitchen,
    placeholder: function () { return "add(\"bread\")\nserve()"; },
    draw: function (p) {
      var host = el("div", "pz-kitchen"), tickets = el("div", "pz-tickets"), counter = el("div", "pz-counter"), shelf = el("div", "pz-served");
      host.appendChild(tickets);
      var row = el("div", "pz-kitchen-row");
      var cwrap = el("div", "pz-counter-wrap");
      cwrap.appendChild(el("p", "puzzle-cap", "The plate"));
      cwrap.appendChild(counter);
      row.appendChild(cwrap);
      var swrap = el("div", "pz-served-wrap");
      swrap.appendChild(el("p", "puzzle-cap", "Served"));
      swrap.appendChild(shelf);
      row.appendChild(swrap);
      host.appendChild(row);
      var plate = function () { counter.textContent = ""; var s = drawStack([], "pz-plate"); counter.appendChild(s); return s; };
      var cur = null;
      return {
        el: host,
        show: function (cases) {
          tickets.textContent = ""; shelf.textContent = "";
          cases[0].orders.forEach(function (o, i) {
            var t = el("div", "pz-ticket");
            t.appendChild(el("span", "pz-ticket-head", "Order " + (i + 1)));
            t.appendChild(drawStack(o, ""));
            tickets.appendChild(t);
          });
          cur = plate();
        },
        play: function (cases, got, v, done, alive) {
          var r = got.rows[0].got, ops = (r.ops || []).slice(0, 120), j = 0, k = 0, orders = cases[0].orders;
          (function step() {
            if (!alive()) return;
            if (j >= ops.length) return done();
            var op = ops[j++];
            if (op[0] === "add") cur.appendChild(drawLayer(op[1]));
            else {
              var ok = k < orders.length && sameList(op[1], orders[k]);
              var s = drawStack(op[1], "pz-plate " + (ok ? "is-ok" : "is-no"));
              s.title = ok ? "Order " + (k + 1) + " ✓" : "Not what order " + (k + 1) + " wanted";
              shelf.appendChild(s);
              k++;
              cur = plate();
            }
            setTimeout(step, 340);
          })();
        }
      };
    }
  };

  /* -------------------------------------------------------------- NOTEPAD
     `match: file` (the files unit; Dec 2026, the teacher: the robot puzzles
     didn't fit the file-writing lessons). The file is drawn as a notepad
     page and the program's file work is played onto it: "w" wipes the
     page, "a" keeps it and adds under it, every fo.write() types its text,
     a \n shows as ↵ (a missing one glues two lines together, in plain
     sight), and readline()/read()/readlines() light up the lines they take,
     ↵ and all, which is why .strip() is needed.
       file: team.txt        the puzzle's file
       start:  (section)     what the file holds before the run (none: no file yet)
       target: (section)     what it must hold after
       prints: (section)     what the program must print (a reading puzzle)
       input: Ava, 12        answers for input()
     The program gets its OWN open(), on files kept in memory for that one
     run: the snippet worker is shared and reused, so a real file written
     there would still be there on the next Run (and on the next puzzle),
     which is exactly the leftover that made a "w"/"a" puzzle say the wrong
     thing. Only "r", "w" and "a" open; Python's own errors are raised for
     the mistakes students make (a missing file, writing a number, writing
     after the with block, reading a file opened to write). */
  var FILE_PY = [
    "def _one(c, case):",
    "    files, ev, answers = {}, [], list(case.get('inputs') or [])",
    "    if case.get('start') is not None:",
    "        files[case['name']] = case['start']",
    "    class _F:",
    "        def __init__(s, name, mode):",
    "            s.name, s.mode, s.closed, s.pos = name, mode, False, 0",
    "        def __enter__(s):",
    "            return s",
    "        def __exit__(s, *a):",
    "            s.close()",
    "            return False",
    "        def close(s):",
    "            if not s.closed:",
    "                s.closed = True",
    "                ev.append(['close', s.name])",
    "        def _ok(s, want):",
    "            if s.closed:",
    "                raise ValueError('I/O operation on closed file.')",
    "            if want == 'r' and s.mode != 'r':",
    "                raise io.UnsupportedOperation('not readable')",
    "            if want == 'w' and s.mode == 'r':",
    "                raise io.UnsupportedOperation('not writable')",
    "        def write(s, t):",
    "            s._ok('w')",
    "            if not isinstance(t, str):",
    "                raise TypeError('write() argument must be str, not ' + type(t).__name__)",
    "            files[s.name] += t",
    "            ev.append(['write', s.name, t])",
    "            return len(t)",
    "        def read(s, n=-1):",
    "            s._ok('r')",
    "            d = files[s.name]",
    "            e = len(d) if n is None or n < 0 else min(len(d), s.pos + n)",
    "            t = d[s.pos:e]",
    "            ev.append(['read', s.name, s.pos, e, 'read()'])",
    "            s.pos = e",
    "            return t",
    "        def readline(s):",
    "            s._ok('r')",
    "            d = files[s.name]",
    "            e = d.find('\\n', s.pos)",
    "            e = len(d) if e < 0 else e + 1",
    "            t = d[s.pos:e]",
    "            ev.append(['read', s.name, s.pos, e, 'readline()'])",
    "            s.pos = e",
    "            return t",
    "        def readlines(s):",
    "            s._ok('r')",
    "            d = files[s.name]",
    "            t = d[s.pos:]",
    "            ev.append(['read', s.name, s.pos, len(d), 'readlines()'])",
    "            s.pos = len(d)",
    "            return t.splitlines(True)",
    "        def __iter__(s):",
    "            while True:",
    "                l = s.readline()",
    "                if not l:",
    "                    return",
    "                yield l",
    "    def _open(name, mode='r', *a, **k):",
    "        name, m = str(name), str(mode).replace('t', '')",
    "        if m not in ('r', 'w', 'a'):",
    "            raise ValueError(\"the mode is 'r', 'w' or 'a', not \" + repr(mode))",
    "        if m == 'r' and name not in files:",
    "            raise FileNotFoundError(2, 'No such file or directory', name)",
    "        if m == 'w':",
    "            files[name] = ''",
    "        elif m == 'a':",
    "            files.setdefault(name, '')",
    "        ev.append(['open', name, m])",
    "        return _F(name, m)",
    "    def _input(prompt=''):",
    "        if not answers:",
    "            raise EOFError('the program asked more questions than this puzzle answers')",
    "        a = answers.pop(0)",
    "        print(str(prompt) + a)",
    "        return a",
    "    ns = {'open': _open, 'input': _input}",
    "    printed, err = _exec(c, ns)",
    "    return {'files': files, 'events': ev[:400], 'printed': printed, 'error': err}"
  ];
  // A file's text as Python would write it: \n shown as \n, in quotes.
  function padText(t) { return "'" + String(t).replace(/\\/g, "\\\\").replace(/'/g, "\\'").replace(/\n/g, "\\n") + "'"; }
  // "cat\ndog" -> ["cat\n", "dog"]: each line with its own ending, as readlines() gives them.
  function fileLines(t) { var out = String(t).split(/(?<=\n)/); return out.length === 1 && out[0] === "" ? [] : out; }
  // The lines a program printed, as an output puzzle reads them: end spaces and blank lines at the very end don't count.
  function printedLines(t) { var l = String(t || "").split("\n").map(function (x) { return x.replace(/\s+$/, ""); }); while (l.length && !l[l.length - 1]) l.pop(); return l; }
  function fileTip(err, p) {
    var m;
    if ((m = /FileNotFoundError: .*'([^']*)'/.exec(err))) return m[1] === p.name ? " There's no " + p.name + " yet: \"r\" only reads a file that's there." : " There's no file named " + m[1] + " here: this puzzle's file is " + p.name + ".";
    if (/not writable/.test(err)) return " The file was opened with \"r\", which only reads. Open it with \"w\" or \"a\" to write.";
    if (/not readable/.test(err)) return " The file was opened to write. Open it with \"r\" to read it.";
    if (/closed file/.test(err)) return " The file is closed once the with block ends: indent every fo. line under the with.";
    if (/write\(\) argument must be str/.test(err)) return " write() takes text only: put the number in an f-string, like f\"{score}\\n\".";
    if (/can only concatenate str \(not "int"\)|unsupported operand type\(s\) for \+: 'int' and 'str'/.test(err)) return " Text and a number can't be added: make the text a number first with int().";
    if (/expected an indented block/.test(err)) return " The lines that use fo go under the with, indented 4 spaces.";
    if (/asked more questions than this puzzle answers/.test(err)) return " The puzzle answers input() " + ((p.inputs || []).length) + " time" + ((p.inputs || []).length === 1 ? "" : "s") + ": does your loop end (break) when it should?";
    return "";
  }
  function judgeFile(p, cases, got, code) {
    var no = function (s) { return { solved: false, say: s, marks: ["no"] }; };
    // A blank in quotes ("_____" as the mode or the file's name) isn't a
    // NameError, so blankSay never sees it: the mode error said nothing useful.
    if (/_{3,}/.test(String(code || ""))) return no("Fill in every _____ first: Python doesn't know what _____ means until you put something there.");
    if (got.error && !got.rows) return no(stopped(got.error) + fileTip(got.error, p));
    var r = got.rows[0].got, ev = r.events || [];
    if (r.error) return no(stopped(r.error) + fileTip(r.error, p));
    if (p.fileTarget !== null) {
      var mine = r.files[p.name];
      if (mine === undefined) {
        var other = Object.keys(r.files).filter(function (n) { return n !== p.name; });
        return no(other.length ? "Your program wrote to " + other[0] + ", but this puzzle's file is " + p.name + ". Check the name in open()." :
                  "Nothing was written to " + p.name + ". Open it with \"w\" or \"a\", then fo.write().");
      }
      if (mine !== p.fileTarget) {
        // Its own file untouched (it was there from start:) and another written: the name.
        var others = Object.keys(r.files).filter(function (n) { return n !== p.name; });
        if (others.length && mine === p.startText) return no("Your program wrote to " + others[0] + ", but this puzzle's file is " + p.name + ". Check the name in open().");
        // Nothing written to it at all: said so, not "line 2 should be …" about the lines it started with.
        if (mine === p.startText && !ev.some(function (e) { return e[0] === "write" && e[1] === p.name; }))
          return no("Nothing was written to " + p.name + ": it still holds what it started with. Open it with \"w\" or \"a\" and write to it.");
        var opens = ev.filter(function (e) { return e[0] === "open" && e[1] === p.name; }).map(function (e) { return e[2]; });
        var start = p.startText || "";
        // "w" where the old lines belonged: they're gone.
        if (start && p.fileTarget.indexOf(start) === 0 && mine.indexOf(start) !== 0 && opens.indexOf("w") >= 0)
          return no("The lines that were already in " + p.name + " are gone: \"w\" starts a file over. \"a\" adds to the end.");
        // "a" where the file should have started over: the old lines are still on top.
        if (start && p.fileTarget.indexOf(start) !== 0 && mine.indexOf(start) === 0 && opens.indexOf("a") >= 0)
          return no("The old lines are still in " + p.name + ": \"a\" adds to the end. \"w\" starts the file over.");
        var wl = fileLines(p.fileTarget), gl = fileLines(mine), i = 0;
        while (i < wl.length && i < gl.length && wl[i] === gl[i]) i++;
        var w = wl[i], g = gl[i], n = i + 1, plain = function (t) { return t.replace(/\n$/, ""); };
        if (g === undefined) return no("Your file stops after line " + i + ". Line " + n + " should be “" + plain(w) + "”.");
        if (w === undefined) return no("Your file has an extra line " + n + ": “" + plain(g) + "”. The target has " + wl.length + " line" + (wl.length === 1 ? "" : "s") + ".");
        if (!/\n$/.test(g) && plain(w) === g) return no("Line " + n + " has no ↵ at the end: finish it with \\n.");
        if (plain(g).indexOf(plain(w)) === 0 && plain(g).length > plain(w).length && /\n$/.test(w))
          return no("Line " + n + " is “" + plain(g) + "”: two lines glued together. Write a \\n after “" + plain(w) + "”.");
        return no("Line " + n + " should be “" + plain(w) + "”, and yours is “" + plain(g) + "”.");
      }
    }
    if (p.prints !== null) {
      var want = p.prints, mineP = printedLines(r.printed);
      if (mineP.join("\n") !== want.join("\n")) {
        if (!mineP.length) return no("Your program printed nothing. Print what you read.");
        // fo.readline without (): Python prints the method itself, in its own words.
        var bound = /<bound method [\w.<>]*?\._F\.(\w+)/.exec(r.printed || "");
        if (bound) return no("You printed fo." + bound[1] + " itself, not what it reads: put () after it, fo." + bound[1] + "().");
        // print(line) with the \n still on: a blank line after each one.
        var noBlanks = mineP.filter(function (x) { return x !== ""; });
        if (noBlanks.join("\n") === want.join("\n") && want.every(function (x) { return x !== ""; }))
          return no("There's an empty line after each line: each line from the file still ends with ↵ (\\n). Use .strip().");
        for (var k = 0; k < Math.max(want.length, mineP.length); k++) if (want[k] !== mineP[k]) break;
        // A line from the file printed with its ↵ inside an f-string: the rest goes to the next line.
        if (mineP[k] !== undefined && mineP[k + 1] !== undefined && want[k] === mineP[k] + mineP[k + 1])
          return no("Printed line " + (k + 1) + " is split in two: “" + mineP[k] + "” then “" + mineP[k + 1] + "”. The line from the file still ends with ↵ (\\n). Use .strip().");
        if (mineP[k] === undefined) return no("Your program stops printing after line " + k + ". Printed line " + (k + 1) + " should be “" + want[k] + "”.");
        if (want[k] === undefined) return no("Your program printed an extra line " + (k + 1) + ": “" + mineP[k] + "”.");
        return no("Printed line " + (k + 1) + " should be “" + want[k] + "”, and yours is “" + mineP[k] + "”.");
      }
    }
    return { solved: true, marks: ["ok"], say: "📝 Solved! " + (p.fileTarget !== null ? p.name + " holds exactly what it should" + (p.prints !== null ? ", and it printed just right." : ".") : "It printed just what it should.") };
  }
  // A notepad page: each line as it is, its ↵ drawn; `hl` [from, to] lights up what a read took.
  function paintPad(pad, text, hl, cls) {
    pad._lines.textContent = "";
    if (text === null) { pad._lines.appendChild(el("p", "pz-pad-none", "(no file yet)")); return; }
    if (text === "") { pad._lines.appendChild(el("p", "pz-pad-none", "(empty)")); return; }
    var at = 0;
    fileLines(text).forEach(function (line) {
      var row = el("div", "pz-pad-line"), body = line.replace(/\n$/, "");
      row.appendChild(el("span", "pz-pad-text", body || "​"));
      if (/\n$/.test(line)) row.appendChild(el("span", "pz-pad-nl", "↵"));
      var end = at + line.length;
      if (hl && hl[0] < end && hl[1] > at) row.classList.add(cls || "is-read");
      at = end;
      pad._lines.appendChild(row);
    });
  }
  function drawPad(title, sub) {
    var pad = el("div", "pz-pad");
    var bar = el("div", "pz-pad-bar");
    bar.appendChild(el("span", "pz-pad-name", "📄 " + title));
    if (sub) bar.appendChild(el("span", "pz-pad-sub", sub));
    pad.appendChild(bar);
    pad._lines = el("div", "pz-pad-page");
    pad.appendChild(pad._lines);
    pad._say = el("p", "pz-pad-say", "");
    pad.appendChild(pad._say);
    return pad;
  }
  var FILE = {
    py: FILE_PY,
    parse: function (p, sections, targetText) {
      var name = String(p.keys.file || "").trim();
      if (!/^[\w.-]+$/.test(name)) throw new Error("A notepad puzzle needs file: its file's name, like file: team.txt");
      if (targetText) throw new Error("target: goes alone on a line, with the file's lines under it.");
      var text = function (lines) {
        lines = lines.slice();
        while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
        return lines.length ? lines.join("\n") + "\n" : "";
      };
      p.name = name;
      p.startText = sections.start ? text(sections.start) : null;
      p.fileTarget = sections.target ? text(sections.target) : null;
      p.prints = sections.prints ? printedLines(sections.prints.join("\n")) : null;
      if (p.fileTarget === null && p.prints === null) throw new Error("A notepad puzzle needs target: (what " + name + " must hold) or prints: (what the program must print), or both.");
    },
    cases: function (p) { return [{ name: p.name, start: p.startText, inputs: p.inputs || [] }]; },
    judge: judgeFile,
    placeholder: function (p) { return p.fileTarget !== null ? "with open(\"" + p.name + "\", \"w\") as fo:\n    fo.write(\"…\\n\")" : "with open(\"" + p.name + "\", \"r\") as fo:\n    …"; },
    draw: function (p) {
      var host = el("div", "pz-pads"), mine = drawPad(p.name, "your file"), goal = null, should = null;
      host.appendChild(mine);
      if (p.fileTarget !== null) { goal = drawPad(p.name, "the target"); goal.classList.add("is-target"); host.appendChild(goal); paintPad(goal, p.fileTarget); }
      if (p.prints !== null) {
        should = el("div", "pz-pad pz-pad-out");
        var sb = el("div", "pz-pad-bar"); sb.appendChild(el("span", "pz-pad-name", "🖥 It should print")); should.appendChild(sb);
        var pre = el("pre", "pz-pad-print", p.prints.join("\n")); should.appendChild(pre);
        host.appendChild(should);
      }
      return {
        el: host,
        show: function () {
          mine.classList.remove("is-ok", "is-no", "is-wiping");
          paintPad(mine, p.startText);
          mine._say.textContent = "";
        },
        play: function (cases, got, v, done, alive) {
          var r = got.rows[0].got, ev = (r.events || []).filter(function (e) { return e[1] === p.name; }).slice(0, 80), j = 0;
          var text = p.startText, mode = "";
          (function step() {
            if (!alive()) return;
            if (j >= ev.length) {
              var fin = r.files[p.name];
              paintPad(mine, fin === undefined ? null : fin);
              mine._say.textContent = "";
              mine.classList.add(v.marks[0] === "ok" ? "is-ok" : "is-no");
              return done();
            }
            var e = ev[j++], wait = 520;
            mine.classList.remove("is-wiping");
            if (e[0] === "open") {
              mode = e[2];
              if (mode === "w") { if (text) mine.classList.add("is-wiping"); text = ""; mine._say.textContent = "open(\"" + p.name + "\", \"w\"): a fresh, empty page"; }
              else if (mode === "a") { text = text === null ? "" : text; mine._say.textContent = "open(\"" + p.name + "\", \"a\"): adding to the end"; }
              else mine._say.textContent = "open(\"" + p.name + "\", \"r\"): reading";
              paintPad(mine, text);
            } else if (e[0] === "write") {
              var from = text.length;
              text += e[2];
              paintPad(mine, text, [from, text.length], "is-new");
              mine._say.textContent = "fo.write(" + padText(e[2]) + ")";
            } else if (e[0] === "read") {
              paintPad(mine, text, [e[2], e[3]], "is-read");
              var took = (text || "").slice(e[2], e[3]);
              mine._say.textContent = "fo." + e[4] + " → " + (e[4] === "readlines()" ? "[" + fileLines(took).map(pyText).join(", ") + "]" : padText(took));
              wait = 700;
            } else { wait = 120; }
            setTimeout(step, wait);
          })();
        }
      };
    }
  };

  /* ------------------------------------------------------------- TURTLE
     `match: turtle` (Dec 2026, the teacher: "there is a lot there with
     drawing that we can incorporate into lessons, puzzles, coding
     exercises"): a drawing to match with Python's turtle.
       target: (section)     the program that draws it, the teacher's
       code: / max lines: / define: / hint:     as anywhere
     Both programs run in the snippet worker with the editor's own turtle.py
     (turtle_record.py keeps what it draws), so code that solves a puzzle
     draws the same thing in main.py. The target is on a grid with its step
     size said: a length has to be readable, or it's a guess. The student's
     drawing is played over a faint copy of it.
     What counts is the picture, not how it was made: either direction, any
     order, a side drawn in two halves or twice. Pen width and speed never
     count; colors do when the target has any, and so do fills, dots and
     words. */
  var TURTLE_PY = [
    "def _one(c, case):",
    "    ops = _pyide_turtle_new()",
    "    printed, err = _exec(c, {})",
    "    return {'ops': ops, 'printed': printed, 'error': err}"
  ];
  var TT = 3;                 // a line this close (in turtle steps) is on the target
  /* The drawing as it stands at the end: clear() and reset() taken into
     account, and each line knowing which thing the student drew it is part
     of (`n`): a circle is dozens of short lines, and one thing. */
  function turtleFinal(ops) {
    var d = { lines: [], fills: [], dots: [], texts: [], stamps: [], bg: "white", moves: [] }, inCircle = {}, n = -1;
    (ops || []).forEach(function (o) {
      var k = o[0], id = o[1];
      if (k === "reset") { d.lines = []; d.fills = []; d.dots = []; d.texts = []; d.stamps = []; d.bg = "white"; d.moves = []; n = -1; }
      else if (k === "clear") ["lines", "fills", "dots", "texts", "stamps"].forEach(function (w) { d[w] = d[w].filter(function (x) { return x.id !== id; }); });
      else if (k === "bg") d.bg = o[1];
      else if (k === "circle") inCircle[id] = -2;
      else if (k === "circled") delete inCircle[id];
      else if (k === "line") {
        if (Math.abs(o[2] - o[4]) + Math.abs(o[3] - o[5]) < 0.01) return;
        if (inCircle[id] === undefined || inCircle[id] === -2) {
          d.moves.push(inCircle[id] === -2 ? "circle" : "line");
          n = d.moves.length - 1;
          if (inCircle[id] === -2) inCircle[id] = n;
        } else n = inCircle[id];
        d.lines.push({ id: id, a: [o[2], o[3]], b: [o[4], o[5]], color: o[6], w: o[7], n: n });
      }
      else if (k === "fill") d.fills.push({ id: id, pts: o[2], color: o[3] });
      else if (k === "dot") d.dots.push({ id: id, at: [o[2], o[3]], size: o[4], color: o[5] });
      else if (k === "text") d.texts.push({ id: id, at: [o[2], o[3]], text: o[4], color: o[9] });
      else if (k === "stamp") d.stamps.push({ id: id, at: [o[2], o[3]], color: o[5] });
    });
    return d;
  }
  function turtleDist(p, l) {
    var dx = l.b[0] - l.a[0], dy = l.b[1] - l.a[1], L = dx * dx + dy * dy;
    var t = L ? Math.max(0, Math.min(1, ((p[0] - l.a[0]) * dx + (p[1] - l.a[1]) * dy) / L)) : 0;
    return Math.hypot(p[0] - l.a[0] - t * dx, p[1] - l.a[1] - t * dy);
  }
  function turtlePoints(l) {
    var len = Math.hypot(l.b[0] - l.a[0], l.b[1] - l.a[1]), n = Math.max(1, Math.ceil(len / 4)), out = [];
    for (var i = 0; i <= n; i++) out.push([l.a[0] + (l.b[0] - l.a[0]) * i / n, l.a[1] + (l.b[1] - l.a[1]) * i / n]);
    return out;
  }
  // How much of `l`, from its start, is on one of `lines`: 0 to 1.
  function turtleOn(l, lines, sameColor) {
    var pts = turtlePoints(l), on = 0, first = -1;
    pts.forEach(function (p, i) {
      if (lines.some(function (m) { return (!sameColor || colorKey(m.color) === colorKey(l.color)) && turtleDist(p, m) <= TT; })) on++;
      else if (first < 0) first = i;
    });
    return { part: on / pts.length, until: first < 0 ? 1 : first / pts.length };
  }
  function allOn(a, b, sameColor) { return a.every(function (l) { return turtleOn(l, b, sameColor).part === 1; }); }
  // A color's name as a person reads it, and one spelling for comparing: "#ff0000" is red.
  var TURTLE_NAMES = { "#000000": "black", "#ffffff": "white", "#ff0000": "red", "#0000ff": "blue", "#ffff00": "yellow", "#ffa500": "orange",
                       "#800080": "purple", "#ffc0cb": "pink", "#008000": "green", "#00ff00": "lime", "#a52a2a": "brown", "#808080": "gray" };
  function colorKey(c) { c = String(c).toLowerCase().replace(/^#(.)(.)(.)$/, "#$1$1$2$2$3$3"); return (TURTLE_NAMES[c] || c).replace("grey", "gray"); }
  function turtleBox(lines) {
    var b = { x0: 1 / 0, y0: 1 / 0, x1: -1 / 0, y1: -1 / 0 };
    lines.forEach(function (l) { [l.a, l.b].forEach(function (p) { b.x0 = Math.min(b.x0, p[0]); b.x1 = Math.max(b.x1, p[0]); b.y0 = Math.min(b.y0, p[1]); b.y1 = Math.max(b.y1, p[1]); }); });
    b.w = b.x1 - b.x0; b.h = b.y1 - b.y0;
    return b;
  }
  function turtleMoved(lines, f) { return lines.map(function (l) { return { a: f(l.a), b: f(l.b), color: l.color }; }); }
  function matchesMoved(lines, want, f) { var m = turtleMoved(lines, f); return allOn(m, want) && allOn(want, m); }
  function turtleArea(pts) {
    var a = 0, x = 0, y = 0;
    pts.forEach(function (p, i) { var q = pts[(i + 1) % pts.length]; a += p[0] * q[1] - q[0] * p[1]; x += p[0]; y += p[1]; });
    return { area: Math.abs(a / 2), at: [x / (pts.length || 1), y / (pts.length || 1)] };
  }
  function sameFill(a, b) {
    var p = turtleArea(a.pts), q = turtleArea(b.pts), box = function (f) { return turtleBox(f.pts.map(function (z) { return { a: z, b: z }; })); };
    var m = box(a), n = box(b);
    return Math.abs(p.area - q.area) <= Math.max(60, q.area * 0.06) &&
      Math.abs(m.x0 - n.x0) + Math.abs(m.x1 - n.x1) + Math.abs(m.y0 - n.y0) + Math.abs(m.y1 - n.y1) <= 4 * TT;
  }
  function near(a, b, d) { return Math.hypot(a[0] - b[0], a[1] - b[1]) <= d; }
  function steps(n) { n = Math.round(n); return n + " step" + (n === 1 ? "" : "s"); }
  function judgeTurtle(p, cases, got, code) {
    var pre = [], no = function (s, bad) { return { solved: false, say: pre.concat(s).join("  "), marks: ["no"], bad: bad === undefined ? -1 : bad }; };
    (p.define || []).forEach(function (name) {
      var d = defines(code, name, "python");
      if (!d.made) pre.push("This puzzle wants a function: make " + name + "( ) with def " + name + "(…):, then use it.");
      else if (!d.used) pre.push("You made " + name + "( ), but never used it: call it, not indented, under the function.");
    });
    var count = codeLines(code);
    if (p.maxLines && count > p.maxLines) pre.push("Your program is " + count + " lines, and this puzzle allows " + p.maxLines + ". A loop can do the repeating.");
    if (got.error && !got.rows) return no(stopped(got.error));
    var r = got.rows[0].got;
    if (r.error) {
      var color = /bad color string: (.*)$/.exec(r.error);
      return no(stopped(r.error) + (color ? ". Turtle has no color called “" + color[1] + "”: check its spelling." : ""));
    }
    var v = judgePicture(turtleFinal(r.ops), turtleFinal(got.rows[0].want.ops));
    if (!v.solved) return no(v.say, v.bad);
    if (pre.length) return no("The drawing is right!");
    return { solved: true, marks: ["ok"], say: "🐢 Solved! Your drawing matches the target." };
  }
  // One drawing (turtleFinal's) against the one wanted: {solved, say, bad: which thing drawn is off}.
  function judgePicture(mine, want) {
    var A = mine.lines, B = want.lines, no = function (s, bad) { return { solved: false, say: s, bad: bad === undefined ? -1 : bad }; };
    var drew = A.length + mine.dots.length + mine.fills.length + mine.texts.length + mine.stamps.length;
    if (!drew && B.length + want.dots.length) return no("Nothing was drawn. The turtle draws when it moves with its pen down: t.forward(100).");
    if (!(allOn(A, B) && allOn(B, A))) {
      var a = turtleBox(A), b = turtleBox(B);
      // The whole picture right but flipped, turned, moved or the wrong size: said as that, not as a first wrong line.
      if (A.length > 1 && B.length) {
        if (matchesMoved(A, B, function (q) { return [q[0], -q[1]]; }))
          return no("That's the target flipped over. Where the target turns left, yours turns right (or the other way around).");
        if (matchesMoved(A, B, function (q) { return [q[0] + b.x0 - a.x0, q[1] + b.y0 - a.y0]; }))
          return no("That's the right shape in the wrong place. The dot on the grid is where the turtle starts. To move without drawing: penup(), then goto( ), then pendown().");
        var s = a.w > 1 ? b.w / a.w : b.h / (a.h || 1);
        if (Math.abs(s - 1) > 0.02 && matchesMoved(A, B, function (q) { return [(q[0] - a.x0) * s + b.x0, (q[1] - a.y0) * s + b.y0]; }))
          return no("That's the right shape, too " + (s > 1 ? "small" : "big") + ". The target is " + steps(Math.max(b.w, b.h)) + (b.w >= b.h ? " wide" : " tall") + ", and yours is " + Math.round(b.w >= b.h ? a.w : a.h) + ". Count the squares.");
        if (A.length * B.length < 2500) for (var deg = 15; deg < 360; deg += 15) {
          var c = Math.cos(deg * Math.PI / 180), z = Math.sin(deg * Math.PI / 180);
          if (matchesMoved(A, B, function (q) { return [q[0] * c - q[1] * z, q[0] * z + q[1] * c]; }))
            return no("That's the right shape, turned the wrong way. Look at which way the first line goes. The turtle starts facing right.");
        }
      }
      for (var i = 0; i < A.length; i++) {
        var on = turtleOn(A[i], B);
        if (on.part === 1) continue;
        var l = A[i], what = mine.moves[l.n] === "circle" ? "circle" : "line", which = mine.moves.length === 1 ? "Your " + what : "The " + nth(l.n) + " thing you drew, a " + what + ",";
        if (what === "circle") return no(which + " isn't on the target. circle(50) is 50 steps from its middle to its edge, so 100 across, and it curves to the left.", l.n);
        var len = Math.hypot(l.b[0] - l.a[0], l.b[1] - l.a[1]);
        // Right along a target line until it ends, not just near one: 80 degrees for 90 stays near for a while.
        var along = turtlePoints(l).slice(0, Math.max(1, Math.floor(on.until * turtlePoints(l).length) - 1));
        var straight = along.every(function (q) { return B.some(function (m) { return turtleDist(q, m) < 0.6; }); });
        if (straight && on.until > 0.15 && on.until * len > 3 * TT) return no(which + " starts out right, then goes too far: it's " + steps(len) + " long. Count the squares.", l.n);
        return no(which + " leaves the target. Check the turn before it" + (l.n ? "" : ", or where the turtle starts") + ": which way, and how many degrees?", l.n);
      }
      return no((A.length ? "Good so far: everything you drew is on the target. " : "") + "Part of the target is still missing: it's the part that's still faint.");
    }
    var said = null;
    if (B.some(function (l) { return colorKey(l.color) !== "black"; }) || A.some(function (l) { return colorKey(l.color) !== "black"; })) {
      A.some(function (l) {
        if (turtleOn(l, B, true).part === 1) return false;
        var under = B.filter(function (m) { return turtleDist([(l.a[0] + l.b[0]) / 2, (l.a[1] + l.b[1]) / 2], m) <= TT; })[0];
        said = [(B.length === 1 ? "The line is" : "The lines are") + " in the right place, and one color isn't: the " + nth(l.n) + " thing you drew is " + colorKey(l.color) + ", and the target has " + (under ? colorKey(under.color) : "another color") + " there.", l.n];
        return true;
      });
      if (said) return no(said[0], said[1]);
    }
    want.fills.some(function (f) {
      var at = mine.fills.filter(function (g) { return sameFill(g, f); });
      if (at.some(function (g) { return colorKey(g.color) === colorKey(f.color); })) return false;
      said = at.length ? "The shape is filled with " + colorKey(at[0].color) + ", and the target's is " + colorKey(f.color) + ": set it with fillcolor(\"" + colorKey(f.color) + "\")."
        : "The target is filled in with " + colorKey(f.color) + ". Put begin_fill() before you draw the shape, and end_fill() after it.";
      return true;
    });
    if (!said && mine.fills.some(function (g) { return !want.fills.some(function (f) { return sameFill(g, f); }); })) said = "You filled in a shape the target leaves empty.";
    if (!said) want.dots.concat(want.stamps).some(function (d) {
      var all = d.size === undefined ? mine.stamps : mine.dots;
      var at = all.filter(function (e) { return near(e.at, d.at, 2 * TT); });
      if (at.some(function (e) { return colorKey(e.color) === colorKey(d.color) && (d.size === undefined || Math.abs(e.size - d.size) <= 3); })) return false;
      var w = d.size === undefined ? "stamp" : "dot";
      said = !at.length ? "The target has a " + w + " yours doesn't: " + want.dots.concat(want.stamps).length + " in all, and you made " + (mine.dots.length + mine.stamps.length) + " (" + w + "( ) makes one where the turtle is)."
        : colorKey(at[0].color) !== colorKey(d.color) ? "A " + w + " is " + colorKey(at[0].color) + ", and the target's is " + colorKey(d.color) + "."
        : "A dot is the wrong size: the target's is " + Math.round(d.size) + " across, and yours is " + Math.round(at[0].size) + ".";
      return true;
    });
    if (!said && mine.dots.length + mine.stamps.length && mine.dots.concat(mine.stamps).some(function (e) { return !want.dots.concat(want.stamps).some(function (d) { return near(e.at, d.at, 2 * TT); }); }))
      said = "You made a dot where the target has none.";
    if (!said) want.texts.some(function (t) {
      if (mine.texts.some(function (u) { return u.text === t.text && near(u.at, t.at, 15); })) return false;
      said = mine.texts.some(function (u) { return u.text === t.text; }) ? "“" + t.text + "” is written in the wrong place." : "The target says “" + t.text + "”, exactly: write(\"" + t.text + "\").";
      return true;
    });
    if (!said && colorKey(mine.bg) !== colorKey(want.bg)) said = "The background should be " + colorKey(want.bg) + ", and yours is " + colorKey(mine.bg) + ".";
    return said ? no(said) : { solved: true, say: "", bad: -1 };
  }
  /* A `draws …` check (autograde.js). main.py holds the whole lesson: the
     exercise's turtle and, later, the challenge's, each with a drawing of
     its own. So one turtle's drawing, or a few made one after another, can
     be the one wanted; when none is, what's said is about the closest. */
  function judgeDrawing(ops, wantOps) {
    var mine = turtleFinal(ops), want = turtleFinal(wantOps), WHAT = ["lines", "fills", "dots", "texts", "stamps"], ids = [];
    WHAT.forEach(function (w) { mine[w].forEach(function (x) { if (ids.indexOf(x.id) < 0) ids.push(x.id); }); });
    ids.sort(function (a, b) { return a - b; });
    var tries = [mine];
    mine.who = ids.join(",");
    if (ids.length > 1 && ids.length <= 10) ids.forEach(function (_, i) {
      for (var j = i + 1; j <= ids.length; j++) if (j - i < ids.length) (function (some) {
        var d = { bg: mine.bg, moves: mine.moves, who: some.join(",") };
        WHAT.forEach(function (w) { d[w] = mine[w].filter(function (x) { return some.indexOf(x.id) >= 0; }); });
        tries.push(d);
      })(ids.slice(i, j));
    });
    var best = null;
    function covered(a, b) { return a.length ? a.reduce(function (n, l) { return n + turtleOn(l, b).part; }, 0) / a.length : 0; }
    tries.some(function (d) {
      var v = judgePicture(d, want);
      v.who = d.who;                       // which turtles it was (autograde.js)
      v.near = covered(d.lines, want.lines) + covered(want.lines, d.lines);
      if (!best || v.solved || v.near > best.near) best = v;
      return v.solved;
    });
    // A puzzle has the target faint under the drawing; a check has it on its card.
    return { solved: best.solved, who: best.who, say: best.say.replace("missing: it's the part that's still faint.", "missing: compare yours with the picture.") };
  }
  /* The picture a `draws …` check wants, for its card (checks_in_notes.js):
     the program run once in the snippet worker, then kept in this browser. */
  function turtleTarget(program, inputs) {
    var host = el("div", "pz-turtle-target"), wait = el("p", "dim small", "Drawing the picture to match…");
    var key = "pyide-turtle:" + hash(program + "\n" + (inputs || []).join(",")), kept = null;
    host.appendChild(wait);
    function show(ops) {
      var d = turtleFinal(ops), f = turtleFrame([d]), page = turtlePage(f, true);
      page.all(d);
      host.textContent = "";
      host.appendChild(page.el);
      host.appendChild(el("p", "pz-turtle-note", "Each square is " + f.grid + " steps. The green arrow is where the turtle starts, facing right."));
    }
    try { kept = JSON.parse(load(key) || "null"); } catch (e) { kept = null; }
    if (kept) show(kept);
    else if (window.IDESnippets && window.IDESnippets.run) window.IDESnippets.run(program, inputs || []).then(function (r) {
      if (!r.drawing) { wait.textContent = "The picture couldn't be drawn" + (r.error ? ": " + r.error : "."); return; }
      keep(key, JSON.stringify(r.drawing));
      show(r.drawing);
    });
    else wait.textContent = "";
    return host;
  }

  var SVGNS = "http://www.w3.org/2000/svg";
  function svgEl(tag, attrs) {
    var n = document.createElementNS(SVGNS, tag);
    Object.keys(attrs || {}).forEach(function (k) { n.setAttribute(k, attrs[k]); });
    return n;
  }
  // Everything a drawing covers, the turtle's start included, with room around it.
  function turtleFrame(list) {
    var pts = [[0, 0]];
    list.forEach(function (d) {
      d.lines.forEach(function (l) { pts.push(l.a, l.b); });
      d.fills.forEach(function (f) { pts = pts.concat(f.pts); });
      d.dots.forEach(function (o) { var r = o.size / 2; pts.push([o.at[0] - r, o.at[1] - r], [o.at[0] + r, o.at[1] + r]); });
      d.texts.forEach(function (t) { pts.push(t.at, [t.at[0] + t.text.length * 7, t.at[1] + 14]); });
      d.stamps.forEach(function (o) { pts.push(o.at); });
    });
    var b = turtleBox(pts.map(function (q) { return { a: q, b: q }; })), span = Math.max(b.w, b.h, 60);
    var grid = span <= 140 ? 10 : span <= 260 ? 20 : span <= 700 ? 50 : 100, pad = Math.max(18, span * 0.09);
    var x0 = b.x0 - pad, y0 = b.y0 - pad, w = b.w + 2 * pad, h = b.h + 2 * pad;
    if (h < w * 0.5) { y0 -= (w * 0.5 - h) / 2; h = w * 0.5; }      // a flat line still gets a page
    if (w < h * 0.7) { x0 -= (h * 0.7 - w) / 2; w = h * 0.7; }
    return { x: x0, y: y0, w: w, h: h, grid: grid, unit: Math.max(w, h) / 300 };
  }
  /* A page of turtle drawing: `ghost` drawn faint under it, `ops` played
     onto it (or all at once). White, as turtle's own window is, whatever the
     theme: its colors are chosen for white paper. */
  function turtlePage(frame, withGrid) {
    var u = frame.unit, svg = svgEl("svg", { viewBox: [frame.x, -(frame.y + frame.h), frame.w, frame.h].join(" "), "class": "pz-turtle-page", role: "img", "aria-label": "A turtle drawing" });
    var back = svgEl("rect", { x: frame.x, y: -(frame.y + frame.h), width: frame.w, height: frame.h, fill: "white" });
    svg.appendChild(back);
    if (withGrid) {
      var g = svgEl("g", { stroke: "#c9d3e0", "stroke-width": 0.6 * u }), k, G = frame.grid;
      for (k = Math.ceil(frame.x / G) * G; k <= frame.x + frame.w; k += G) g.appendChild(svgEl("line", { x1: k, x2: k, y1: -frame.y, y2: -(frame.y + frame.h), stroke: k === 0 ? "#8fa3bd" : "#d5dde8" }));
      for (k = Math.ceil(frame.y / G) * G; k <= frame.y + frame.h; k += G) g.appendChild(svgEl("line", { y1: -k, y2: -k, x1: frame.x, x2: frame.x + frame.w, stroke: k === 0 ? "#8fa3bd" : "#d5dde8" }));
      svg.appendChild(g);
    }
    var ghost = svgEl("g", { "class": "pz-turtle-ghost", opacity: "0.22" }), under = svgEl("g"), art = svgEl("g", { "class": "pz-turtle-art" });
    svg.appendChild(ghost); svg.appendChild(under); svg.appendChild(art);
    svg.appendChild(svgEl("circle", { cx: 0, cy: 0, r: 3 * u, fill: "#1a7f37", "class": "pz-turtle-start" }));
    var me = svgEl("g", { "class": "pz-turtle-me" });
    me.appendChild(svgEl("path", { d: "M14 0 L-8 8 L-4 0 L-8 -8 Z", fill: "#1a7f37", stroke: "#0b4d1f", "stroke-width": 1.2 }));
    svg.appendChild(me);
    function put(at, heading) { me.setAttribute("transform", "translate(" + at[0] + " " + -at[1] + ") rotate(" + -heading + ") scale(" + u + ")"); }
    put([0, 0], 0);
    function draw(d, into, what) {
      var paintIn = function (n) { into.appendChild(n); return n; };
      if (what === "line") return paintIn(svgEl("line", { x1: d.a[0], y1: -d.a[1], x2: d.b[0], y2: -d.b[1], stroke: d.color, "stroke-width": Math.max(d.w, 2 * u), "stroke-linecap": "round" }));
      if (what === "fill") return paintIn(svgEl("polygon", { points: d.pts.map(function (q) { return q[0] + "," + -q[1]; }).join(" "), fill: d.color, "fill-rule": "evenodd" }));
      if (what === "dot") return paintIn(svgEl("circle", { cx: d.at[0], cy: -d.at[1], r: Math.max(0.5, d.size / 2), fill: d.color }));
      if (what === "stamp") return paintIn(svgEl("circle", { cx: d.at[0], cy: -d.at[1], r: 6, fill: "none", stroke: d.color, "stroke-width": 2 }));
      var t = paintIn(svgEl("text", { x: d.at[0], y: -d.at[1], fill: d.color, "font-size": 12 }));
      t.textContent = d.text;
      return t;
    }
    function whole(d, into, low) {
      d.fills.forEach(function (f) { draw(f, low || into, "fill"); });
      d.lines.forEach(function (l) { draw(l, into, "line"); });
      d.dots.forEach(function (o) { draw(o, into, "dot"); });
      d.stamps.forEach(function (o) { draw(o, into, "stamp"); });
      d.texts.forEach(function (t) { draw(t, into, "text"); });
    }
    function clear() { art.textContent = ""; under.textContent = ""; back.setAttribute("fill", "white"); put([0, 0], 0); }
    return {
      el: svg, clear: clear,
      ghost: function (d) { ghost.textContent = ""; whole(d, ghost); },
      all: function (d) { clear(); back.setAttribute("fill", d.bg); whole(d, art, under); },
      /* Line by line, in about three seconds however many there are. */
      play: function (d, bad, done, alive) {
        clear();
        back.setAttribute("fill", d.bg);
        var self = this, i = 0, still = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
        function finish() {
          self.all(d);
          var last = d.lines[d.lines.length - 1];
          if (last) put(last.b, Math.atan2(last.b[1] - last.a[1], last.b[0] - last.a[0]) * 180 / Math.PI);
          if (bad >= 0) Array.prototype.forEach.call(art.querySelectorAll("line"), function (n, k) { if (d.lines[k] && d.lines[k].n === bad) n.classList.add("is-bad"); });
          if (done) done();
        }
        if (still || !d.lines.length) return finish();
        var ms = Math.max(8, Math.min(420, 3000 / d.lines.length)), t0 = null, node = null;
        (function frameStep(now) {
          if (!alive()) return;
          if (now === undefined) return void requestAnimationFrame(frameStep);
          if (t0 === null) t0 = now;
          // Several short lines in one frame: a circle's would take seconds at one each.
          while (i < d.lines.length) {
            var l = d.lines[i], part = Math.min(1, (now - t0) / ms);
            if (!node) { node = draw(l, art, "line"); }
            var at = [l.a[0] + (l.b[0] - l.a[0]) * part, l.a[1] + (l.b[1] - l.a[1]) * part];
            node.setAttribute("x2", at[0]); node.setAttribute("y2", -at[1]);
            put(at, Math.atan2(l.b[1] - l.a[1], l.b[0] - l.a[0]) * 180 / Math.PI);
            if (part < 1) return void requestAnimationFrame(frameStep);
            node = null; i++; t0 += ms;
          }
          finish();
        })();
      }
    };
  }
  /* A drawing on its own, under a Try It box or a code box on a slide
     (checks_in_notes.js, snippets.js): played, at the size it needs. */
  function turtleDrawing(ops) {
    var d = turtleFinal(ops), page = turtlePage(turtleFrame([d]), false), host = el("div", "pz-turtle-shown");
    host.appendChild(page.el);
    page.play(d, -1, null, function () { return true; });
    return host;
  }
  var TURTLE = {
    py: TURTLE_PY,
    parse: function (p, sections, targetText) {
      if (targetText) throw new Error("target: goes alone on a line, with the program that draws the picture under it.");
      var src = (sections.target || []).join("\n").replace(/\s+$/, "");
      if (!src.trim()) throw new Error("A turtle puzzle needs a target: section: the program that draws the picture.");
      if (!/\bturtle\b/.test(src)) throw new Error("The target: program has to draw with turtle: start it with import turtle.");
      p.solution = src;                  // run beside the student's on every Run (plugProgram)
    },
    cases: function () { return [{}]; },
    judge: judgeTurtle,
    placeholder: function () { return "import turtle\nt = turtle.Turtle()\nt.forward(100)"; },
    draw: function (p) {
      var host = el("div", "pz-turtles"), goalFig = el("figure", "pz-turtle-fig"), mineFig = el("figure", "pz-turtle-fig is-mine");
      goalFig.appendChild(el("figcaption", "puzzle-cap", "The target"));
      mineFig.appendChild(el("figcaption", "puzzle-cap", "Your drawing"));
      var wait = el("p", "pz-turtle-wait", "Drawing the target… the first time takes a few seconds."), note = el("p", "pz-turtle-note", "");
      host.appendChild(wait);
      host.appendChild(goalFig); host.appendChild(mineFig); host.appendChild(note);
      goalFig.hidden = mineFig.hidden = true;
      var want = null, mine = null, key = "pyide-turtle:" + hash(p.solution);
      function paper(list) {
        var f = turtleFrame(list), goal = turtlePage(f, true);
        mine = turtlePage(f, true);
        [[goalFig, goal], [mineFig, mine]].forEach(function (x) { var had = x[0].querySelector("svg"); if (had) had.remove(); x[0].appendChild(x[1].el); });
        goal.all(want);
        mine.ghost(want);
        note.textContent = "Each square is " + f.grid + " steps. The green dot is where the turtle starts, facing right.";
        wait.hidden = true; goalFig.hidden = mineFig.hidden = false;
      }
      function ready(ops) { want = turtleFinal(ops); paper([want]); }
      /* The target is a drawing only Python can make: run once, then kept
         in this browser, so the slide doesn't wait for Python again. */
      var kept = null;
      try { kept = JSON.parse(load(key) || "null"); } catch (e) { kept = null; }
      if (kept) ready(kept);
      else if (window.IDESnippets && window.IDESnippets.run) window.IDESnippets.run(plugProgram("", p.solution, [{}], TURTLE_PY)).then(function (r) {
        if (want) return;                // a Run got there first
        var got = plugAnswer(r), row = got.rows && got.rows[0], err = got.error || (row && row.want.error);
        if (err || !row) { wait.textContent = "The target couldn't be drawn: " + (err || "Python didn't answer") + "."; return; }
        keep(key, JSON.stringify(row.want.ops));
        ready(row.want.ops);
      });
      return {
        el: host,
        show: function () { if (mine) mine.clear(); },
        play: function (cases, got, v, done, alive) {
          want = turtleFinal(got.rows[0].want.ops);
          var d = turtleFinal(got.rows[0].got.ops);
          paper([want, d]);              // off the target's page is still on this one
          mine.play(d, v.bad === undefined ? -1 : v.bad, done, alive);
        }
      };
    }
  };

  var PLUGS = { scale: SCALE, letters: LETTERS, street: STREET, stream: STREAM, tank: TANK, kitchen: KITCHEN, file: FILE, turtle: TURTLE };

  /* The plug kinds' lines, read in parse(): what each needs, and what's
     refused where it means nothing. */
  function parsePlug(p, sections, targetText, groups) {
    if (groups.length) throw new Error("A " + p.match + " puzzle has no board: its lines are like name: value.");
    if (p.inputs && p.match !== "file") throw new Error("input: is for an output puzzle, a notepad or a robot's program.");
    if (sections.setup || sections.extra) throw new Error("setup: and extra: aren't for a " + p.match + " puzzle.");
    if (p.define && p.match !== "kitchen" && p.match !== "turtle") throw new Error("define: is for a robot puzzle, a turtle or a kitchen.");
    if (p.maxLines && p.match !== "kitchen" && p.match !== "turtle") throw new Error("max lines: is for a robot puzzle, a turtle or a kitchen.");
    if (p.fields && p.match !== "scale") throw new Error("fields: is for a scale or a conveyor.");
    if (p.watch && p.match !== "stream") throw new Error("watch: is for a stream or a trace puzzle.");
    if (p.after) throw new Error("after: is for a trace puzzle.");
    if (p.given.length && p.match !== "street" && p.match !== "stream") throw new Error("given: is for a street or a stream.");
    if (p.random && p.match === "turtle") throw new Error("random: isn't for a turtle: its target is one drawing.");
    if (p.solution && (p.match === "tank" || p.match === "kitchen" || p.match === "turtle")) throw new Error("A " + p.match + " doesn't need a solution: it knows when it's done.");
    PLUGS[p.match].parse(p, sections, targetText);
    return p;
  }

  /* One board's rows -> the board, or throws saying what's wrong with it. */
  function board(rows, n, many) {
    var b = { grid: rows, robot: null, gems: [], lamps: [], doors: [], flag: null, maybe: [], keys: [], locks: [], switches: [], gates: [], coins: [] }, at = many ? "Board " + n + " " : "The board ";
    var cols = rows[0].length;
    rows.forEach(function (row, r) {
      if (row.length !== cols) throw new Error((many ? "Board " + n + ", row " : "Row ") + (r + 1) + " has " + row.length + " squares, not " + cols + ".");
      row.forEach(function (cell, c) {
        var k = cell.toUpperCase();
        if (k === "R") { if (b.robot) throw new Error(at + "has two robots."); b.robot = [r, c]; }
        else if (k === "G") b.gems.push([r, c]);
        else if (k === "L") b.lamps.push([r, c]);
        else if (k === "D") b.doors.push([r, c]);
        else if (k === "F") { if (b.flag) throw new Error(at + "has two flags."); b.flag = [r, c]; }
        else if (k === "?") b.maybe.push([r, c]);   // a gem or floor: drawn every Run (random boards)
        else if (k === "K") b.keys.push([r, c]);
        else if (k === "X") b.locks.push([r, c]);
        else if (k === "S") b.switches.push([r, c]);
        else if (k === "=") b.gates.push([r, c]);
        else if (k === "C") b.coins.push([r, c]);
        else if (k !== "#" && k !== ".") throw new Error("“" + cell + "” isn't a square: use R, G, L (a lamp), D (a door), F (the flag), K (a key), X (a locked door), S (a switch), = (a gate), C (a coin), ? (maybe a gem), # or .");
        row[c] = k;
      });
    });
    if (!b.robot) throw new Error(at + "has no robot (R).");
    if (!b.gems.length && !b.lamps.length && !b.flag && !b.maybe.length && !b.coins.length) throw new Error(at + "has nothing to do: add a gem (G), a coin (C), a lamp (L) or the flag (F).");
    if (b.gates.length && !b.switches.length) throw new Error(at + "has a gate (=) and no switch (S) to open it.");
    if (b.locks.length > b.keys.length) throw new Error(at + "has " + b.locks.length + " locked door(s) (X) and " + b.keys.length + " key(s) (K): each locked door takes a key.");
    b.rows = rows.length;
    b.cols = cols;
    return b;
  }

  /* The block's text -> the puzzle, or throws saying what's wrong with it. */
  function parse(text) {
    var p = { ask: null, start: [], boards: [], maxLines: 0, only: null, lang: "python", chart: null, target: null, match: null, anyOrder: false,
              given: [], keys: {}, random: 0, solution: null },
        rows = [], groups = [], targetText = null, section = null, sections = {};
    // A notepad's sections also include start: (the file before the run) and prints:.
    var sectionLine = function (line) {
      return (p.match === "file" ? /^\s*(setup|target|extra|solution|start|prints):\s*$/i : /^\s*(setup|target|extra|solution):\s*$/i).exec(line);
    };
    String(text || "").split("\n").forEach(function (line) {
      var m;
      /* A match puzzle's sections: `setup:` or `target:` alone on a line,
         and every line after it, as it is, until the next one or the end.
         So they come last, after the `code:` lines. */
      if (section) {
        if ((m = sectionLine(line))) { section = m[1].toLowerCase(); sections[section] = sections[section] || []; return; }
        sections[section].push(line);
        return;
      }
      /* hint: … — shown one at a time once two runs haven't solved it (Dec
         2026, the teacher chose it from a list). Above the code: and target:
         lines, as a line under a section is that section's. */
      if ((m = /^\s*hint:\s*(.+)$/i.exec(line))) { (p.hints = p.hints || []).push(m[1].trim()); return; }
      // match: page|php|sql — make the page (or the query's result) match the target.
      if ((m = /^\s*match:\s*(\S+)\s*$/i.exec(line))) {
        p.match = m[1].toLowerCase();
        if (MATCHES.indexOf(p.match) < 0) throw new Error("match: is " + MATCHES.slice(0, -1).join(", ") + " or " + MATCHES[MATCHES.length - 1] + ", not “" + m[1] + "”.");
        return;
      }
      if ((p.match || /^\s*solution:\s*$/i.test(line)) && (m = sectionLine(line))) { section = m[1].toLowerCase(); sections[section] = []; return; }
      // random: 3 — how many different cases a Run tries, drawn afresh every Run.
      if ((m = /^\s*random:\s*(.*)$/i.exec(line))) {
        p.random = +m[1];
        if (!(p.random >= 1 && p.random <= 8 && p.random === Math.floor(p.random))) throw new Error("random: is how many different cases a Run tries, from 1 to 8.");
        return;
      }
      // The newer kinds' lines: word:, size:, bucket:, count:, bins:, foods: — and given: (any number).
      if (p.match && (m = /^\s*(word|size|bucket|count|bins|foods|image|text|bits|rules|actions|file):\s*(.*)$/i.exec(line))) { p.keys[m[1].toLowerCase()] = m[2].trim(); return; }
      /* cards: yes — a robot puzzle built from arrow cards, no typing (the
         non-programming classes): run on the JavaScript robot, no Python to load. */
      if (!p.match && /^\s*cards:\s*yes\s*$/i.test(line)) { p.cards = true; return; }
      if (p.match && (m = /^\s*given:\s*([A-Za-z_]\w*)\s*=\s*(.+)$/i.exec(line))) {
        var gt = m[2].trim();
        var isList = /^\[|,|\}\*\d/.test(gt);
        p.given.push({ name: m[1], text: gt, list: isList });
        if (!p.listName && isList) p.listName = m[1];
        return;
      }
      if (p.match && /^\s*given:/i.test(line)) throw new Error("given: is a variable and its value: given: houses = 8, 55, 27.");
      // indent: yes — an order puzzle's lines come without their indents, to be set.
      if (p.match && /^\s*indent:\s*yes\s*$/i.test(line)) { p.indent = true; return; }
      // A conveyor's: the variable each crate's values go into, in order.
      // A launch's wall: how far along, how high (in meters).
      if (p.match && (m = /^\s*wall:\s*(.+)$/i.exec(line))) {
        var wv = m[1].split(",").map(function (x) { return +x.trim(); });
        if (wv.length !== 2 || wv.some(isNaN) || wv[0] <= 0 || wv[1] <= 0) throw new Error("wall: is how far along and how high, in meters: wall: 6, 4");
        p.wall = { x: wv[0], h: wv[1] };
        return;
      }
      if (p.match && (m = /^\s*fields:\s*(.+)$/i.exec(line))) { p.fields = m[1].split(",").map(function (w) { return w.trim(); }).filter(Boolean); return; }
      // A trace puzzle's: which variables are columns, and after which line a row is taken.
      if (p.match && (m = /^\s*watch:\s*(.+)$/i.exec(line))) { p.watch = m[1].split(",").map(function (w) { return w.trim(); }).filter(Boolean); return; }
      if (p.match && (m = /^\s*after:\s*(\d+)\s*$/i.exec(line))) { p.after = +m[1]; return; }
      if (p.match && /^\s*order:\s*any\s*$/i.test(line)) { p.anyOrder = true; return; }
      // input: Ava, 3 — what an output puzzle's input() calls are answered, in turn.
      // A robot puzzle's too (Dec 2026): its program can ask, and is answered from here.
      if ((m = /^\s*input:\s*(.*)$/i.exec(line))) { p.inputs = answersOf(m[1]); return; }
      /* says: pizza — the robot has to say exactly this (robot.say), so a
         lesson on variables can check `robot.say(snack)` against
         `robot.say("snack")`, the label and not what it holds. */
      if ((m = /^\s*says:\s*(.*)$/i.exec(line))) { p.says = m[1].trim().replace(/^(["'])(.*)\1$/, "$2"); return; }
      // A train puzzle's starting cars: start: red, blue.
      if (p.match && (m = /^\s*start:\s*(.*)$/i.exec(line))) { p.trainStart = carsOf(m[1]); return; }
      if ((m = /^\s*ask:\s?(.*)$/i.exec(line))) { p.ask = m[1].trim(); return; }
      if ((m = /^\s*max\s+lines:\s*(\d+)\s*$/i.exec(line))) { p.maxLines = +m[1]; return; }
      // coins: 3 — a robot needs at least that many coins (every coin, without it).
      if (!p.match && (m = /^\s*coins:\s*(\d+)\s*$/i.exec(line))) { p.coinsGoal = +m[1]; return; }
      /* define: stair — a function the program has to make and use: the
         robot's new move (functions lessons; Dec 2026, the teacher).
         define: Frog.move — a METHOD of that class instead (Programming 1's
         Methods lesson, Dec 2026, the teacher: "an OOP lesson should make
         that method"): written inside the class with self, used as
         tiny.move(). Python only. */
      if ((m = /^\s*define:\s*(.*)$/i.exec(line))) {
        p.define = m[1].split(/[\s,]+/).filter(Boolean).map(function (n) { return n.replace(/\(\)$/, ""); });
        p.define.forEach(function (n) { if (!/^[A-Za-z_]\w*(\.[A-Za-z_]\w*)?$/.test(n)) throw new Error("“" + n + "” in define: isn't a name a function can have."); });
        return;
      }
      // chart: bar|line, target: … — a CHART puzzle (pandas lessons): no board, a chart to match.
      if ((m = /^\s*chart:\s*(\S+)\s*$/i.exec(line))) {
        p.chart = m[1].toLowerCase();
        if (p.chart !== "bar" && p.chart !== "line") throw new Error("chart: is bar or line, not “" + m[1] + "”.");
        return;
      }
      if ((m = /^\s*target:\s*(.*)$/i.exec(line))) { targetText = m[1]; return; }
      // lang: js — a web lesson's: the box is a page, its <script>s drive the robot.
      if ((m = /^\s*lang:\s*(\S+)\s*$/i.exec(line))) {
        var lg = m[1].toLowerCase();
        if (lg === "js" || lg === "javascript") p.lang = "js";
        else if (lg === "python" || lg === "py") p.lang = "python";
        else throw new Error("lang: is js or python, not “" + m[1] + "”.");
        return;
      }
      /* commands: follow — the only commands the robot takes here, so the
         lesson's idea is the only way: robot.follow(order) reads an
         object's .way and .steps, and a plain robot.right() is refused. */
      if ((m = /^\s*commands:\s*(.*)$/i.exec(line))) {
        p.only = m[1].split(/[\s,]+/).filter(Boolean).map(function (c) { return c.replace(/^robot\./, "").replace(/\(\)$/, ""); });
        return;
      }
      // code: keeps its indentation after "code: ", as a tests block's does.
      if ((m = /^\s*code:\s?(.*)$/i.exec(line))) { p.start.push(m[1].replace(/\s+$/, "")); return; }
      // A blank line ends a board: the next rows are another.
      if (!line.trim()) { if (rows.length) { groups.push(rows); rows = []; } return; }
      rows.push(line.trim().split(/\s+/));
    });
    if (rows.length) groups.push(rows);
    p.solution = sections.solution ? sections.solution.join("\n").replace(/\s+$/, "") : null;
    if (sections.solution && !p.solution) throw new Error("solution: is the teacher's program that gets it right, under solution: alone on a line.");
    if (p.cards) {
      if (p.ask !== null || p.lang === "js" || p.define || p.says !== undefined || p.inputs || p.start.length || p.only)
        throw new Error("cards: yes builds the program from arrow cards: no ask:, lang:, define:, says:, input:, commands: or code: lines.");
      p.lang = "js";   // cards run on the JavaScript robot: nothing for a Chromebook to load
    }
    if ((p.match || p.chart) && p.define && p.match !== "kitchen" && p.match !== "turtle") throw new Error("define: is for a robot puzzle: the robot's new move.");
    if (p.define && p.define.some(function (n) { return n.indexOf(".") > 0; }) && (p.lang === "js" || p.match))
      throw new Error("define: Class.method is for a Python robot puzzle.");
    if ((p.match || p.chart) && p.says !== undefined) throw new Error("says: is for a robot puzzle: what the robot has to say.");
    if (!p.match && p.inputs && (p.chart || p.ask !== null || p.lang === "js"))
      throw new Error("input: answers a Python program's input() — in a robot puzzle driven by commands, an output puzzle or an order puzzle.");
    if (p.match === "launch" && (p.random || p.solution)) throw new Error("A launch puzzle's target stays put: a different one every Run would need a formula, not trying numbers.");
    if (p.random && (p.chart || p.ask !== null || (p.match && !PLUGS[p.match] && !CLICKS[p.match] && p.match !== "conveyor")))
      throw new Error("random: is for a robot, a conveyor, a scale, letters, a street, a stream, a tank or a kitchen.");
    if (p.solution && !(p.match === "conveyor" || PLUGS[p.match])) throw new Error("solution: is for a puzzle whose cases change (random:): a conveyor, a scale, letters, a street or a stream.");
    if (p.match === "launch") {
      if (groups.length) throw new Error("A launch puzzle has a target: line, not a board.");
      if (targetText === null) throw new Error("A launch puzzle needs target: how far away, in meters: target: 12 (or several: target: 8, 14).");
      p.targets = targetText.split(",").map(function (x) { return +x.trim(); });
      if (p.targets.some(function (x) { return isNaN(x) || x < 2 || x > 80; })) throw new Error("target: is a distance from 2 to 80 meters, like target: 12.");
      if (p.wall && p.targets.some(function (x) { return x <= p.wall.x; })) throw new Error("The wall has to be between the launcher and every target.");
      return p;
    }
    if (p.wall) throw new Error("wall: is for a launch puzzle (match: launch).");
    if (p.match === "train") {
      if (groups.length) throw new Error("A train puzzle has start: and target: lines, not a board.");
      if (targetText === null) throw new Error("A train puzzle needs a target: line, the cars in order: target: red, blue, green.");
      if (sections.target || sections.setup || sections.extra) throw new Error("A train puzzle's target: is one line: target: red, blue, green.");
      p.target = carsOf(targetText);
      p.trainStart = p.trainStart || [];
      if (!p.target.length) throw new Error("target: needs at least one car.");
      return p;
    }
    if (p.trainStart) throw new Error("start: is for a train puzzle (match: train).");
    if (CLICKS[p.match]) return parseClick(p, sections, targetText, groups);
    if (PLUGS[p.match]) return parsePlug(p, sections, targetText, groups);
    if (p.given.length) throw new Error("given: is for a street or a stream.");
    Object.keys(p.keys).forEach(function (k) {
      if (!(k === "bins" && p.match === "conveyor")) throw new Error(k + ": isn't a line a " + (p.match ? p.match + " " : "") + "puzzle has.");
    });
    if (p.match) {
      if (groups.length) throw new Error("A match puzzle has a target:, not a board. Put setup:/target: after the code: lines.");
      if (!sections.target || !sections.target.join("").trim()) throw new Error("A match puzzle needs a target: section: target: alone on a line, then the target under it.");
      if (p.match === "trace") {
        if (sections.setup || sections.extra) throw new Error("setup: and extra: aren't for a trace puzzle.");
        p.program = (sections.target || []).join("\n").replace(/\s+$/, "");
        var plines = p.program.split("\n");
        if (!p.program.trim()) throw new Error("A trace puzzle's target: is the program to trace.");
        if (!p.watch || !p.watch.length) throw new Error("A trace puzzle needs watch: the variables to fill in, like watch: n, total.");
        p.watch.forEach(function (w) { if (!/^[A-Za-z_]\w*$/.test(w)) throw new Error("“" + w + "” in watch: isn't a variable name."); });
        if (!p.after || p.after < 1 || p.after > plines.length) throw new Error("A trace puzzle needs after: a line number of the program (1 to " + plines.length + ").");
        if (/:\s*(#.*)?$/.test(plines[p.after - 1])) throw new Error("after: line " + p.after + " starts a block (it ends with :). Pick a line that does something, inside it.");
        return p;
      }
      if (p.watch || p.after) throw new Error("watch: and after: are for a trace puzzle (match: trace).");
      if (p.match === "conveyor") {
        if (sections.setup || sections.extra) throw new Error("setup: and extra: aren't for a conveyor.");
        if (!p.fields || !p.fields.length) throw new Error("A conveyor needs fields: the variable each crate's values go into, like fields: color, weight.");
        p.fields.forEach(function (w) { if (!/^[A-Za-z_]\w*$/.test(w)) throw new Error("“" + w + "” in fields: isn't a variable name."); });
        /* A crate a line: its values, -> its bin. With random: (or {1-20} in a
           line) the lines are drawn again every Run, and solution: says where
           each drawn crate goes, so the bins are named by bins:. */
        p.crateLines = sections.target.filter(function (l) { return l.trim() && !/^\s*#/.test(l); }).map(function (l) {
          var m2 = /^(.*?)\s*->\s*(\S.*)$/.exec(l);
          if (!m2 && !p.solution) throw new Error("“" + l.trim() + "” needs the crate's values, then -> and its bin, like: red, 3 -> left");
          var text = m2 ? m2[1] : l.trim();
          if (valuesOf(drawRandom(text)).length !== p.fields.length) throw new Error("“" + l.trim() + "” has " + valuesOf(drawRandom(text)).length + " value(s), and fields: names " + p.fields.length + ".");
          return { text: text, bin: m2 ? m2[2].trim().replace(/^(["'])(.*)\1$/, "$2") : null };
        });
        p.drawn = !!(p.random || p.crateLines.some(function (c) { return hasRandom(c.text) || c.bin === null; }));
        if (p.drawn && !p.solution) throw new Error("A conveyor whose crates change (random:) needs a solution: section: the program that sends them right.");
        if (p.drawn && !p.keys.bins) throw new Error("A conveyor whose crates change needs bins: the bins at the end of the belt, like bins: left, right, trash.");
        p.crates = conveyorCrates(p);
        if (!p.drawn && p.crates.length < 2) throw new Error("A conveyor's target: is at least two crates, one a line.");
        p.bins = [];
        if (p.keys.bins) p.bins = answersOf(p.keys.bins).filter(Boolean);
        else p.crates.forEach(function (c) { if (p.bins.indexOf(c.bin) < 0) p.bins.push(c.bin); });
        if (p.bins.length < 2) throw new Error("A conveyor needs at least two bins, or there's nothing to decide.");
        return p;
      }
      if (p.fields) throw new Error("fields: is for a conveyor (match: conveyor).");
      if (p.match === "lights") {
        if (sections.setup || sections.extra) throw new Error("setup: and extra: aren't for a light show.");
        // Frames, a blank line between them: each a grid in colour letters, the same size.
        var frames = [], cur = [];
        sections.target.concat([""]).forEach(function (l) {
          if (!l.trim()) { if (cur.length) { frames.push(parseGrid(cur)); cur = []; } }
          else cur.push(l);
        });
        if (frames.length < 2) throw new Error("A light show's target: is at least two frames, a blank line between them.");
        frames.forEach(function (f, i) {
          if (f.length !== frames[0].length || f[0].length !== frames[0][0].length)
            throw new Error("Frame " + (i + 1) + " isn't the same size as frame 1.");
        });
        p.frames = frames;
        return p;
      }
      if (p.match === "grid") {
        if (sections.setup || sections.extra) throw new Error("setup: and extra: aren't for a grid puzzle.");
        p.target = parseGrid(sections.target);
        return p;
      }
      if (p.match === "steps") {
        if (sections.setup) throw new Error("setup: is for a SQL puzzle.");
        if (p.indent || p.inputs || p.start.length) throw new Error("A steps puzzle is steps in order: no indent:, input: or code: lines.");
        p.target = orderLines(sections.target).map(function (t) { return { text: t.text, indent: 0 }; });
        p.extra = orderLines(sections.extra || []).map(function (t) { return { text: t.text, indent: 0 }; });
        if (p.target.length < 3) throw new Error("A steps puzzle's target: is at least three steps, one a line.");
        p.steps = true;
        return p;
      }
      if (p.match === "order") {
        if (sections.setup) throw new Error("setup: is for a SQL puzzle.");
        p.target = orderLines(sections.target);
        p.extra = orderLines(sections.extra || []);
        if (p.target.length < 2) throw new Error("An order puzzle's target: is the program, at least two lines.");
        return p;
      }
      if (sections.extra) throw new Error("extra: is for an order, steps or label puzzle.");
      if (p.match === "cases") {
        if (sections.setup) throw new Error("setup: is for a SQL puzzle.");
        if (p.inputs) throw new Error("A cases puzzle gives each row its own answers (input 95 -> prints …), not an input: line.");
        p.target = parseCases(sections.target);
        return p;
      }
      if (p.match === "output") {
        if (sections.setup) throw new Error("setup: is for a SQL puzzle.");
        p.target = outLines(sections.target.join("\n"));
        return p;
      }
      if (p.inputs) throw new Error("input: is for an output puzzle (match: output); a cases puzzle gives each row's: input 95 -> prints …");
      if (p.match === "data") {
        if (sections.setup) throw new Error("setup: is for a SQL puzzle.");
        p.target = parseData(sections.target);
        return p;
      }
      if (p.match === "objects") {
        if (sections.setup) throw new Error("setup: is for a SQL puzzle.");
        p.target = parseObjects(sections.target);
        return p;
      }
      if (p.match === "sql") {
        if (!sections.setup || !sections.setup.join("").trim()) throw new Error("A SQL puzzle needs a setup: section: the CREATE TABLE and INSERT lines its query runs on.");
        p.setup = sections.setup.join("\n");
        p.target = parseTable(sections.target);
      } else {
        if (sections.setup) throw new Error("setup: is for a SQL puzzle.");
        p.target = sections.target.join("\n");
      }
      return p;
    }
    if (p.chart) {
      if (groups.length) throw new Error("A chart puzzle has a target: line, not a board.");
      if (targetText === null) throw new Error("A chart puzzle needs a target: line, like target: Popcorn 12, Nachos 7.");
      p.target = parseTarget(p.chart, targetText);
      return p;
    }
    if (targetText !== null) throw new Error("target: is for a chart puzzle: add chart: bar or chart: line.");
    // commands:, in the puzzle's own language's names (is_wall / isWall).
    if (p.only) {
      var names = p.lang === "js" ? COMMANDS.map(function (c) { return JS_NAMES[c] || c; }) : COMMANDS;
      p.only.forEach(function (c) { if (names.indexOf(c) < 0) throw new Error("“" + c + "” isn't a robot command: use " + names.join(", ") + "."); });
    }
    if (!groups.length) throw new Error("A puzzle needs a board: rows of R, G, # and .");
    groups.forEach(function (g, i) { p.boards.push(board(g, i + 1, groups.length > 1)); });
    // ? squares, or random: — the boards are drawn afresh every Run (robotBoards).
    if (p.random || p.boards.some(function (b) { return b.maybe.length; })) p.templates = p.boards.slice();
    if (p.ask !== null) {
      if (!p.ask) throw new Error("ask: needs the question the robot answers to.");
      if (p.boards.length > 1) throw new Error("A puzzle with ask: has one board.");
      if (p.boards[0].maybe.length) throw new Error("A puzzle with ask: has its gem where it is: ? squares are for a robot the program drives.");
      if (p.boards[0].gems.length !== 1) throw new Error("A puzzle with ask: has one gem.");
      if (p.boards[0].lamps.length || p.boards[0].doors.length || p.boards[0].flag || p.boards[0].keys.length || p.boards[0].locks.length || p.boards[0].gates.length || p.boards[0].coins.length) throw new Error("A puzzle with ask: has a gem to reach, not lamps, doors or a flag: those need robot commands.");
      if (p.only || p.maxLines || p.define || p.says !== undefined) throw new Error("A puzzle with ask: is steered by its answers: commands:, max lines: and define: are for a robot the program drives.");
      if (p.lang === "js") throw new Error("A puzzle with ask: is a Python one: input() answers it.");
    }
    // The first board's, for the answers kind (one board) and the node tests.
    var b = p.boards[0];
    if (!b) return p;
    p.grid = b.grid; p.rows = b.rows; p.cols = b.cols; p.robot = b.robot; p.gem = b.gems[0];
    return p;
  }

  function norm(s) { return String(s || "").trim().replace(/\s+/g, " ").toLowerCase(); }

  /* ANSWERS: one answer to one question: where the robot ends up and what it
     says. `heard` false when the question wasn't the puzzle's (the robot
     didn't listen); a word it doesn't know, a wall and the edge leave it put. */
  function step(p, at, prompt, answer) {
    if (norm(prompt) !== norm(p.ask)) {
      return { at: at, heard: false,
               say: "🤖 I only answer to “" + p.ask + "”. Your program asked “" + String(prompt).trim() + "”." };
    }
    var d = DIRS[norm(answer)];
    if (!d) return { at: at, heard: true, say: "🤖 “" + String(answer).trim() + "”? I know right, left, up and down." };
    var r = at[0] + d[0], c = at[1] + d[1];
    if (r < 0 || c < 0 || r >= p.rows || c >= p.cols) return { at: at, heard: true, bump: true, say: "🤖 Bump! That's the edge." };
    if (p.grid[r][c] === "#") return { at: at, heard: true, bump: true, say: "🤖 Bump! A wall." };
    return { at: [r, c], heard: true, say: "" };
  }

  /* Fewest steps from `at` to the gem, round the walls (-1: none). */
  function distance(p, at) {
    var seen = {}, queue = [[at[0], at[1], 0]];
    seen[at[0] + "," + at[1]] = true;
    while (queue.length) {
      var q = queue.shift();
      if (q[0] === p.gem[0] && q[1] === p.gem[1]) return q[2];
      [[0, 1], [0, -1], [1, 0], [-1, 0]].forEach(function (d) {
        var r = q[0] + d[0], c = q[1] + d[1], k = r + "," + c;
        if (r < 0 || c < 0 || r >= p.rows || c >= p.cols || seen[k] || p.grid[r][c] === "#") return;
        seen[k] = true;
        queue.push([r, c, q[2] + 1]);
      });
    }
    return -1;
  }

  /* ANSWERS: what a run that ENDED means: solved, or what to do about it. */
  function verdict(p, at, asked, error) {
    if (error) return { solved: false, say: "Your program stopped with an error, so the robot stopped too. Fix the line it names and press ▶ Run again." };
    if (at[0] === p.gem[0] && at[1] === p.gem[1]) return { solved: true, say: "💎 Solved! Your program asked, waited for each answer, and the robot got the gem." };
    if (!asked) return { solved: false, say: "Your program never asked the robot anything. Ask with input(\"" + p.ask + " \")." };
    var n = distance(p, at);
    return { solved: false, say: "The program ended with the robot " + n + " step" + (n === 1 ? "" : "s") +
      " from the gem. Each input() asks ONE question, and each answer is one step. Add another input( ) line." };
  }

  /* COMMANDS: the lines of code that count against `max lines:` — not blank
     ones, and not a line that's only a # comment. */
  function codeLines(code) {
    return String(code || "").split("\n").filter(function (l) { return l.trim() && !/^\s*#/.test(l); }).length;
  }

  /* define: — is `name` made as a function AND used? Python's `def name(`,
     JavaScript's `function name(` or `name = (…) =>`; used means called
     somewhere besides where it's made. Read from the text (comments and
     strings aside is good enough for a practice puzzle). */
  function defines(code, name, lang) {
    var text = String(code || "").split("\n").map(function (l) { return l.replace(lang === "js" ? /\/\/.*$/ : /#.*$/, ""); }).join("\n");
    var dot = name.indexOf(".");
    if (dot > 0) {
      // A method: def name(self…) indented inside `class Cls`, called on an object (x.name(…)).
      var cls = name.slice(0, dot), meth = name.slice(dot + 1), inside = false, madeM = false;
      text.split("\n").forEach(function (l) {
        if (/^\S/.test(l)) inside = new RegExp("^class\\s+" + cls + "\\b").test(l);
        else if (inside && new RegExp("^\\s+def\\s+" + meth + "\\s*\\(\\s*self\\b").test(l)) madeM = true;
      });
      return { made: madeM, used: new RegExp("\\.\\s*" + meth + "\\s*\\(").test(text) };
    }
    var made = lang === "js"
      ? new RegExp("\\bfunction\\s+" + name + "\\s*\\(|\\b" + name + "\\s*=\\s*(function\\b|\\([^)]*\\)\\s*=>|\\w+\\s*=>)").test(text)
      : new RegExp("^\\s*def\\s+" + name + "\\s*\\(", "m").test(text);
    var calls = (text.match(new RegExp("\\b" + name + "\\s*\\(", "g")) || []).length;
    var declared = (text.match(new RegExp(lang === "js" ? "\\bfunction\\s+" + name + "\\s*\\(" : "\\bdef\\s+" + name + "\\s*\\(", "g")) || []).length;
    return { made: made, used: calls - declared > 0 };
  }

  /* Coins: every coin on the board, or with `coins: N` at least N. What's
     missing, said for the end-of-run sentence; "" when there's enough. */
  function coinsMissing(p, b, t) {
    if (!b.coins.length) return "";
    var got = t ? (t.coins || 0) : 0, left = t ? (t.coinsLeft === undefined ? b.coins.length : t.coinsLeft) : b.coins.length;
    if (p.coinsGoal) return got >= p.coinsGoal ? "" : got + " coin" + (got === 1 ? "" : "s") + " of the " + p.coinsGoal + " it needs";
    return left > 0 ? left + " coin" + (left === 1 ? "" : "s") + " still to get" : "";
  }
  /* Why the robot got stuck, when it walked into something it could have
     dealt with: the first such bump in the run, in a student's words. */
  function bumpTip(t, lang) {
    var js = lang === "js", cards = lang === "cards", b = (t && t.events || []).filter(function (e) { return e.bump === "locked" || e.bump === "nokey" || e.bump === "gate"; })[0];
    if (!b) return "";
    if (cards && b.bump === "locked") return " The robot ran into a locked door 🔒: it needs a key first (the 🔑 card, standing on one), then a 🚪 card pointing at the door.";
    if (cards && b.bump === "nokey") return " The 🔑 card picks up a key only where there is one.";
    if (b.bump === "locked") return " The robot ran into a locked door 🔒: it needs a key first (robot." + (js ? "pickUp" : "pick_up") + "() on a 🔑), then robot.open( ) it.";
    if (b.bump === "nokey") return " robot." + (js ? "pickUp" : "pick_up") + "() picks up a key only where there is one 🔑.";
    return " A gate 🚧 is shut: stepping on the switch 🔘 opens it.";
  }

  /* COMMANDS: what a finished run means. `runs`, one per board, are what
     snippets.js drive resolved: {error, trace: {events, left, dark, end}}.
     Done is every gem got, every lamp (L) on, and — with a flag (F) on the
     board — the robot ending on it. */
  function judge(p, code, runs) {
    var many = p.boards.length > 1, says = [], solved = true;
    (p.define || []).forEach(function (name) {
      var d = defines(p.lang === "js" ? scriptsOf(code).join("\n") : code, name, p.lang);
      var made = p.lang === "js" ? "function " + name + "() { … }" : "def " + name + "():";
      if (name.indexOf(".") > 0) {
        var c = name.split(".");
        if (!d.made) { solved = false; says.push("This puzzle wants a method: write def " + c[1] + "(self): inside class " + c[0] + ", then call it on your objects."); }
        else if (!d.used) { solved = false; says.push("You wrote the " + c[1] + "() method, but never called it: call it on an object, like this: name." + c[1] + "()."); }
        return;
      }
      if (!d.made) { solved = false; says.push("This puzzle wants a new move: teach the robot " + name + "() with " + made + ", then use it."); }
      else if (!d.used) { solved = false; says.push("You made " + name + "(), but never used it: call " + name + "() to make the robot do it."); }
    });
    // A page's lines are its scripts' lines: the HTML round them is never counted.
    var n = codeLines(p.lang === "js" ? scriptsOf(code).join("\n") : code);
    if (p.maxLines && n > p.maxLines) {
      solved = false;
      says.push(p.cards ? "Your program is " + n + " cards, and this puzzle allows " + p.maxLines + "." :
        "Your program is " + n + " lines, and this puzzle allows " + p.maxLines + ". A loop can do the same line again and again.");
    }
    runs.forEach(function (run, i) {
      var on = many ? "Board " + (i + 1) + ": " : "";
      var t = run && run.trace, b = p.boards[i], left = t ? t.left : b.gems.length;
      var dark = t ? (t.dark || 0) : b.lamps.length, offFlag = b.flag && !(t && t.end && t.end[0] === b.flag[0] && t.end[1] === b.flag[1]);
      if (run && run.noScript) { solved = false; says.push(on + "nothing ran: a page runs only the JavaScript inside <script> and </script>."); }
      // A _____ left in a started program is a NameError; the error box under it
      // says so in Python's words, and this sentence said "fix the line it
      // names" over and over, board by board. Said once, as every other kind says it.
      else if (run && run.error && /name '_{3,}' is not defined/.test(run.error)) { solved = false; if (says.indexOf(blankSay(run.error)) < 0) says.push(blankSay(run.error)); }
      else if (run && run.error) { solved = false; says.push(on + "your program stopped with an error, so the robot stopped too. Fix the line it names."); }
      else if (!t || !t.events.length) { solved = false; says.push(on + (p.cards ? "the robot didn't move: click arrow cards to give it steps." : "the robot didn't move. Tell it where to go, like " + (p.moveForm === "move" ? "robot.move(\"right\")" : "robot.right()") + ".")); }
      else {
        var todo = [];
        if (left > 0) todo.push(left + " gem" + (left === 1 ? "" : "s") + " still to get");
        if (dark > 0) todo.push(dark + " lamp" + (dark === 1 ? "" : "s") + " still off (stand on it: robot." + (p.lang === "js" ? "lightOn" : "light_on") + "())");
        if (offFlag) todo.push("the robot not on the flag 🏁");
        var coinsShort = coinsMissing(p, b, t);
        if (coinsShort) todo.push(coinsShort);
        if (todo.length) { solved = false; says.push(on + "the program ended with " + todo.join(", and ") + "." + bumpTip(t, p.cards ? "cards" : p.lang)); }
        else if (p.says !== undefined) {
          var said = t.events.filter(function (e) { return e.say !== undefined; }).map(function (e) { return e.say; });
          if (said.indexOf(p.says) < 0) {
            solved = false;
            says.push(on + (said.length ? "the robot said “" + said[said.length - 1] + "”. It should say “" + p.says + "”."
                                        : "the robot didn't say anything: make it talk with robot.say( )."));
          }
        }
      }
    });
    var cleared = function (r, i) {
      var b = p.boards[i], t = r && r.trace;
      if (p.says !== undefined && !(t && t.events.some(function (e) { return e.say === p.says; }))) return false;
      return r && !r.error && t && t.events.length && t.left === 0 && !(t.dark || 0) && !coinsMissing(p, b, t)
        && (!b.flag || (t.end && t.end[0] === b.flag[0] && t.end[1] === b.flag[1]));
    };
    // One board: no "Board 1: " in front, so the sentence starts with a capital.
    says = says.map(function (t) { return t.charAt(0).toUpperCase() + t.slice(1); });
    if (solved) {
      var all = p.boards.reduce(function (a, b) { return { g: a.g + b.gems.length, l: a.l + b.lamps.length, f: a.f || !!b.flag, c: a.c + b.coins.length }; }, { g: 0, l: 0, f: false, c: 0 });
      var done = [];
      if (all.g) done.push("got every gem");
      if (all.c) done.push(p.coinsGoal ? "collected " + p.coinsGoal + " coin" + (p.coinsGoal === 1 ? "" : "s") : "collected every coin");
      if (all.l) done.push("switched on every lamp");
      if (all.f) done.push("finished on the flag");
      if (p.says !== undefined) done.push("said “" + p.says + "”");
      var icon = all.g ? "💎" : all.c ? "🪙" : all.l ? "💡" : "🏁";
      // Joined as a list ("a, b and c") — never by rewriting the text, which can hold a comma itself (says: Right 2, down 3).
      var list = done.length > 1 ? done.slice(0, -1).join(", ") + " and " + done[done.length - 1] : done[0];
      says = [icon + " Solved! " + (many ? "The same program " : "The robot ") + list + (many ? " on every board." : ".")];
    }
    // Right on one board, wrong on another: a path learned by heart. Say what's wanted.
    else if (many && runs.some(cleared) && !runs.every(cleared))
      says.push("One program has to work on every board: the robot can ask about the board, like robot.is_wall(\"right\").");
    return { solved: solved, say: says.join("  ") };
  }

  /* A puzzle's code given with _____ blanks (Inf Sys easy mode) and run
     before they're filled: Python says "NameError: name '_____' is not
     defined", which tells a student nothing. Said in their words instead. */
  function blankSay(say) {
    return /name '_{3,}' is not defined/.test(String(say))
      ? "Fill in every _____ first: Python doesn't know what _____ means until you put something there."
      : say;
  }

  // ------------------------------------------------------------- the page
  /* THE ROBOT'S KEY (Dec 2026, the teacher: "a key on the right of the page
     with all the robot commands", on every robot puzzle). A list beside the
     box of what the robot takes, in the puzzle's own language, cut to what
     the puzzle uses: `commands:` when it has one, else the moves and
     questions every board has, and a lamp's, a door's, a key's or a coin's
     only where the boards have one — a key listing robot.pick_up() on a
     board with no key sends students looking for one.
     The moves are written the way the CLASS learned them: 100 Days was
     taught robot.move("right") only, and robot.right() in its key read to
     them (and to the teacher) as wrong directions (12-15). puzzle.js can't
     see the class, so it reads the lesson: notes.js hands it the whole
     notes (`notes`) and the form used more there wins, robot.move( when
     there's any and no more robot.right( than that; else the puzzle's own
     text; else robot.right(). The same form is used for the empty box's
     placeholder and "the robot didn't move", which said robot.right() to
     a class that had never seen it. */
  var NOTES = "";
  function moveForm(source) {
    function count(t, re) { return (String(t).match(re) || []).length; }
    var MOVE = /robot\.move\(/g, DIRS = /robot\.(right|left|up|down)\(/g;
    var texts = [NOTES, source || ""];
    for (var i = 0; i < texts.length; i++) {
      var m = count(texts[i], MOVE), d = count(texts[i], DIRS);
      if (m || d) return m && m >= d ? "move" : "dirs";
    }
    return "dirs";
  }
  function robotKey(p, form) {
    var js = p.lang === "js", end = js ? ";" : "", yes = js ? "true" : "True";
    function name(c) { return js ? JS_NAMES[c] || c : c; }
    function has(f) { return p.boards.some(function (b) { return b[f] && b[f].length || f === "gems" && b.maybe.length; }); }
    var rows = [];
    function row(cmd, call, words) { rows.push({ cmd: cmd, code: "robot." + call + end, says: words }); }
    if (form === "move") {
      row("move", 'move("right")', 'One square right. "left", "up" and "down" go the other ways.');
      row("move", 'move("up", 3)', "A number after the way goes that many squares.");
    } else {
      row("right", "right()", "One square right.");
      row("left", "left()", "One square left.");
      row("up", "up()", "One square up.");
      row("down", "down()", "One square down.");
      row("right", "right(3)", "A number in the ( ) goes that many squares.");
    }
    row("is_wall", name("is_wall") + '("right")', yes + " when a wall or the edge is next to it that way.");
    if (has("gems")) {
      row("sees_gem", name("sees_gem") + '("down")', yes + " when a gem is straight that way, before a wall.");
      row("gems_left", name("gems_left") + "()", "How many gems are still to get.");
    }
    if (has("lamps")) {
      row("light_on", name("light_on") + "()", "Turns on the lamp it's standing on.");
      row("on_lamp", name("on_lamp") + "()", yes + " when it's standing on a lamp.");
    }
    if (has("doors") || has("locks")) {
      row("open", 'open("right")', "Opens the door next to it that way." + (has("locks") ? " A locked door needs a key." : ""));
      row("is_door", name("is_door") + '("right")', yes + " when a door is next to it that way.");
    }
    if (has("keys")) {
      row("pick_up", name("pick_up") + "()", "Picks up the key it's standing on.");
      row("has_key", name("has_key") + "()", yes + " when it's holding a key.");
    }
    if (has("coins")) row("coins", "coins()", "How many coins it has picked up.");
    if (p.says !== undefined) row("say", 'say("Hi")', "Shows the words in a speech bubble.");
    if (p.only) {
      var only = p.only.map(function (c) { return COMMANDS[(js ? COMMANDS.map(name) : COMMANDS).indexOf(c)] || c; });
      rows = rows.filter(function (r) { return only.indexOf(r.cmd) >= 0; });
      if (only.indexOf("move") >= 0 && !rows.some(function (r) { return r.cmd === "move"; })) {
        rows.unshift({ cmd: "move", code: 'robot.move("right")' + end, says: 'One square right. "left", "up" and "down" go the other ways.' });
      }
      if (only.indexOf("follow") >= 0) rows.unshift({ cmd: "follow", code: "robot.follow(order)" + end, says: "Walks the object's .way, .steps squares." });
    }
    return rows;
  }
  function drawKey(rows) {
    var box = el("aside", "puzzle-key");
    box.setAttribute("aria-label", "Robot commands");
    box.appendChild(el("p", "puzzle-key-head", "🤖 Robot commands"));
    var list = el("dl", "puzzle-key-list");
    rows.forEach(function (r) {
      list.appendChild(el("dt", "puzzle-key-code", r.code));
      list.appendChild(el("dd", "puzzle-key-says", r.says));
    });
    box.appendChild(list);
    return box;
  }

  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined) n.textContent = text;
    return n;
  }
  // Runs that haven't solved it before 💡 Hint is offered.
  var HINT_AFTER = 2;
  function hash(text) {
    var h = 0;
    for (var i = 0; i < text.length; i++) h = (h * 31 + text.charCodeAt(i)) | 0;
    return (h >>> 0).toString(36);
  }
  function load(key) { try { return localStorage.getItem(key); } catch (e) { return null; } }
  function keep(key, v) { try { localStorage.setItem(key, v); } catch (e) { /* private window */ } }
  function announce(node) {
    var ev;
    try { ev = new CustomEvent("ide-checks", { bubbles: true }); }
    catch (e) { ev = document.createEvent("Event"); ev.initEvent("ide-checks", true, false); }
    node.dispatchEvent(ev);
  }

  /* SQL runs as Python's sqlite3 in the snippet worker: the setup, then the
     student's statements one at a time (so the LAST SELECT is the result,
     as a SQL lesson's query.sql shows it), answered as one marked JSON line.
     `tables`: every table's rows instead, for "The tables" above the box. */
  function sqlProgram(setup, code, tables) {
    return [
      "import sqlite3, json",
      "_db = sqlite3.connect(':memory:')",
      "_out = {'result': None, 'error': '', 'tables': []}",
      "try:",
      "    _db.executescript(" + JSON.stringify(setup) + ")",
      "except Exception as e:",
      "    _out['error'] = 'the setup of this puzzle: ' + str(e)",
      "if " + (tables ? "True" : "False") + " and not _out['error']:",
      "    for (_t,) in _db.execute(\"SELECT name FROM sqlite_master WHERE type='table' ORDER BY rowid\").fetchall():",
      "        _c = _db.execute('SELECT * FROM \"' + _t + '\"')",
      "        _out['tables'].append({'name': _t, 'cols': [d[0] for d in _c.description], 'rows': [list(r) for r in _c.fetchall()]})",
      "elif not _out['error']:",
      "    _buf = ''",
      "    try:",
      "        for _line in (" + JSON.stringify(code) + " + '\\n').splitlines(True):",
      "            _buf += _line",
      "            if sqlite3.complete_statement(_buf):",
      "                _c = _db.execute(_buf)",
      "                if _c.description:",
      "                    _out['result'] = {'cols': [d[0] for d in _c.description], 'rows': [list(r) for r in _c.fetchall()]}",
      "                _buf = ''",
      "        if _buf.strip():",
      "            _c = _db.execute(_buf)",
      "            if _c.description:",
      "                _out['result'] = {'cols': [d[0] for d in _c.description], 'rows': [list(r) for r in _c.fetchall()]}",
      "    except Exception as e:",
      "        _out['error'] = str(e)",
      "print('@@PUZZLE-SQL@@' + json.dumps(_out))",
    ].join("\n");
  }
  function sqlAnswer(r) {
    var m = /@@PUZZLE-SQL@@(.*)/.exec((r && r.text) || "");
    if (!m) return { result: null, error: (r && r.error) || "the query couldn't run", tables: [] };
    try { return JSON.parse(m[1]); } catch (e) { return { result: null, error: "the query couldn't run", tables: [] }; }
  }
  function drawTable(cols, rows) {
    var t = el("table", "puzzle-table"), head = el("tr");
    cols.forEach(function (c) { head.appendChild(el("th", "", String(c))); });
    t.appendChild(head);
    rows.forEach(function (r) {
      var tr = el("tr");
      r.forEach(function (v) { tr.appendChild(el("td", "", cellText(v))); });
      t.appendChild(tr);
    });
    return t;
  }
  /* "The tables": the setup's tables and their rows, read by running it. */
  function showTables(p, box) {
    var S = window.IDESnippets;
    var loading = box.querySelector(".puzzle-sql-loading");
    if (!S || !S.run) { loading.textContent = "SQL can't run on this page."; return; }
    S.run(sqlProgram(p.setup, "", true)).then(function (r) {
      var got = sqlAnswer(r);
      loading.remove();
      if (got.error) { box.appendChild(el("p", "puzzle-broken small", got.error)); return; }
      got.tables.forEach(function (t) {
        box.appendChild(el("p", "puzzle-table-name", t.name));
        box.appendChild(drawTable(t.cols, t.rows));
      });
    });
  }

  /* A Run's boards when they're random: each board's ? squares made a gem
     or floor (half and half), `random: N` copies of each. A board whose only
     job was its ? squares gets at least one gem, or there'd be nothing to do. */
  function robotBoards(p) {
    var out = [], n = p.random || 1;
    for (var k = 0; k < n; k++) p.templates.forEach(function (t) {
      var rows = t.grid.map(function (row) { return row.slice(); }), maybe = t.maybe.slice(), gems = 0;
      maybe.forEach(function (at) { var g = rand() < 0.5; rows[at[0]][at[1]] = g ? "G" : "."; if (g) gems++; });
      if (maybe.length && !gems && !t.gems.length && !t.lamps.length && !t.flag) {
        var at = maybe[Math.floor(rand() * maybe.length)];
        rows[at[0]][at[1]] = "G";
      }
      out.push(board(rows, out.length + 1, true));
    });
    return out;
  }

  /* One board on the page: its squares, its gems, its robot. */
  function drawBoard(b, label) {
    var view = { el: el("div", "puzzle-board"), gems: {}, lamps: {}, doors: {}, keys: {}, coins: {}, gates: [], switches: [], b: b };
    view.el.style.setProperty("--puzzle-cols", b.cols);
    view.el.style.setProperty("--puzzle-rows", b.rows);
    if (label) view.el.setAttribute("aria-label", label);
    b.grid.forEach(function (row, r) {
      row.forEach(function (k, c) {
        var cell = el("div", "puzzle-cell" + (k === "#" ? " is-wall" : k === "D" ? " is-door" : k === "L" ? " is-lamp" : ""));
        if (k === "G") { var g = el("span", "puzzle-gem", "💎"); view.gems[r + "," + c] = g; cell.appendChild(g); }
        else if (k === "#") cell.appendChild(el("span", "puzzle-wall", "🧱"));
        else if (k === "L") { cell.appendChild(el("span", "puzzle-lamp", "💡")); cell.title = "a lamp: stand on it and switch it on"; view.lamps[r + "," + c] = cell; }
        else if (k === "D") { cell.appendChild(el("span", "puzzle-door", "🚪")); cell.title = "a door: open it from the square beside it"; view.doors[r + "," + c] = cell; }
        else if (k === "F") { cell.appendChild(el("span", "puzzle-flag", "🏁")); cell.title = "the flag: finish here"; }
        else if (k === "?") { cell.appendChild(el("span", "puzzle-maybe", "❔")); cell.title = "a gem, or nothing: it changes every Run"; }
        else if (k === "K") { var ky = el("span", "puzzle-key", "🔑"); view.keys[r + "," + c] = ky; cell.appendChild(ky); cell.title = "a key: stand on it and pick it up"; }
        else if (k === "X") { cell.classList.add("is-door", "is-locked"); cell.appendChild(el("span", "puzzle-door", "🔒")); cell.title = "a locked door: open it with a key"; view.doors[r + "," + c] = cell; }
        else if (k === "S") { cell.appendChild(el("span", "puzzle-switch", "🔘")); cell.title = "a switch: step on it to open the gates"; view.switches.push(cell); }
        else if (k === "=") { cell.classList.add("is-gate"); cell.appendChild(el("span", "puzzle-gate", "🚧")); cell.title = "a gate: a switch opens it"; view.gates.push(cell); }
        else if (k === "C") { var cn = el("span", "puzzle-coin", "🪙"); view.coins[r + "," + c] = cn; cell.appendChild(cn); }
        view.el.appendChild(cell);
      });
    });
    view.robot = el("div", "puzzle-robot", "🤖");
    view.robot.setAttribute("aria-label", "the robot");
    view.el.appendChild(view.robot);
    /* What robot.say() said: a bubble over the robot, until it moves on.
       It sits on a stage AROUND the board, never in it: the board clips
       (overflow: hidden, for its rounded corners), and on a small board the
       bubble was cut off, mostly hidden (the teacher, Dec 2026). */
    view.wrap = el("div", "puzzle-stage");
    view.wrap.appendChild(view.el);
    view.bubble = el("div", "puzzle-bubble");
    view.bubble.hidden = true;
    view.wrap.appendChild(view.bubble);
    view.say = function (at, text) {
      view.bubble.textContent = text;
      view.bubble.style.setProperty("--r", at[0]);
      view.bubble.style.setProperty("--c", at[1]);
      view.bubble.hidden = false;
      fitBubble(at);
    };
    /* Across: starting at the robot, slid left only as far as it must to
       stay inside the puzzle (the notes pane clips too — opening left from a
       narrow board's right edge cut the start of the words off), the tail
       still under the robot. */
    function fitBubble(at) {
      var bub = view.bubble, cell = view.robot.offsetWidth || 52;
      var cx = 2 + (at[1] + 0.5) * cell, w = bub.offsetWidth;
      var box = view.wrap.closest(".puzzle") || view.wrap.parentNode;
      var room = box ? box.getBoundingClientRect() : null, st = view.wrap.getBoundingClientRect();
      var left = cx - 20;
      if (room && room.width) {
        left = Math.min(left, room.right - st.left - w - 4);
        left = Math.max(left, room.left - st.left + 4);
      }
      bub.style.setProperty("--bx", left + "px");
      bub.style.setProperty("--tail", Math.max(8, Math.min(w - 24, cx - left - 8)) + "px");
    }
    view.place = function (at, bump) {
      view.robot.style.setProperty("--r", at[0]);
      view.robot.style.setProperty("--c", at[1]);
      view.robot.classList.remove("is-bump");
      if (bump) { void view.robot.offsetWidth; view.robot.classList.add("is-bump"); }
    };
    view.reset = function () {
      view.place(b.robot);
      Object.keys(view.gems).forEach(function (k) { view.gems[k].classList.remove("is-got"); });
      Object.keys(view.lamps).forEach(function (k) { view.lamps[k].classList.remove("is-on"); });
      Object.keys(view.doors).forEach(function (k) { view.doors[k].classList.remove("is-open"); });
      Object.keys(view.keys).forEach(function (k) { view.keys[k].classList.remove("is-got"); });
      Object.keys(view.coins).forEach(function (k) { view.coins[k].classList.remove("is-got"); });
      view.gates.concat(view.switches).forEach(function (x) { x.classList.remove("is-open", "is-pressed"); });
      view.bubble.hidden = true;
    };
    view.reset();
    return view;
  }

  function build(p, source) {
    var pkey = hash(String(source).trim());
    var key = "pyide-puzzle:" + location.pathname + ":" + pkey;
    /* Each Run and each solve, for the teacher's 🧩 Puzzle progress (app.py
       puzzle_progress_post): snippets.js posts it when the page is a signed-in
       student's assignment, and drops it anywhere else (the help page, the
       samples, PresMaker, a teacher's own editor). pkey is the hash the server
       works out from the notes (app.py puzzle_key), so they must stay one rule. */
    function report(event) {
      var S = window.IDESnippets;
      if (S && S.puzzleProgress) S.puzzleProgress(pkey, event);
    }
    var matchKind = p.match, chartKind = !!p.chart, robotKind = p.ask === null && !chartKind && !matchKind;
    if (robotKind) p.moveForm = moveForm(source);
    var wrap = el("div", "puzzle" + (robotKind ? " puzzle-commands" : "") + (chartKind ? " puzzle-chart" : "") + (matchKind ? " puzzle-match puzzle-match-" + matchKind : ""));
    wrap.setAttribute("data-puzzle", "");
    wrap.setAttribute("data-puzzle-key", pkey);
    if (load(key + ":solved")) wrap.setAttribute("data-solved", "");

    var boardsEl = el("div", "puzzle-boards");
    var many = p.boards.length > 1;
    // A chart puzzle: the target, and the student's chart beside it once it's run.
    var mineFig = null, mineImg = null;
    if (chartKind) {
      var tfig = el("figure", "puzzle-fig");
      tfig.appendChild(drawTarget(p));
      tfig.appendChild(el("figcaption", "puzzle-cap", "Target"));
      boardsEl.appendChild(tfig);
      mineFig = el("figure", "puzzle-fig puzzle-mine");
      mineImg = el("img", "puzzle-mine-img");
      mineImg.alt = "Your chart";
      mineFig.appendChild(mineImg);
      mineFig.appendChild(el("figcaption", "puzzle-cap", "Your chart"));
      mineFig.hidden = true;
      boardsEl.appendChild(mineFig);
    }
    /* A page puzzle: the target page and the student's, side by side in
       frames the same size, so the same CSS lays them out the same. The
       frames run no scripts (sandboxed without allow-scripts); they are
       same-origin only so their computed styles can be read. */
    var targetFrame = null, mineFrame = null, tablesEl = null, targetTableEl = null, mineTableEl = null;
    function frame(cls) {
      var f = el("iframe", "puzzle-frame " + cls);
      f.setAttribute("sandbox", "allow-same-origin");
      f.setAttribute("title", cls === "puzzle-frame-target" ? "The target page" : "Your page");
      return f;
    }
    if (matchKind === "page" || matchKind === "php") {
      var tf = el("figure", "puzzle-fig");
      targetFrame = frame("puzzle-frame-target");
      targetFrame.srcdoc = p.target;
      tf.appendChild(targetFrame);
      tf.appendChild(el("figcaption", "puzzle-cap", "Target"));
      boardsEl.appendChild(tf);
      mineFig = el("figure", "puzzle-fig puzzle-mine");
      mineFrame = frame("puzzle-frame-mine");
      mineFig.appendChild(mineFrame);
      mineFig.appendChild(el("figcaption", "puzzle-cap", "Your page"));
      mineFig.hidden = true;
      boardsEl.appendChild(mineFig);
    }
    // A SQL puzzle: the tables it runs on, the target result, and theirs.
    // An objects puzzle: the target's objects as cards, and theirs beside them once run.
    var mineObjsEl = null;
    // A trace puzzle: the program shown, and a table to fill in (rows from running it).
    var traceEl = null, traceRows = null, traceInputs = [];
    if (matchKind === "trace") {
      traceEl = el("div", "puzzle-trace");
      var listing = el("div", "puzzle-output puzzle-trace-code");
      p.program.split("\n").forEach(function (l, i) {
        var row = el("div", "puzzle-out-line" + (i + 1 === p.after ? " is-after" : ""));
        row.appendChild(el("span", "puzzle-out-n", String(i + 1)));
        row.appendChild(el("span", "puzzle-out-text", l));
        listing.appendChild(row);
      });
      traceEl.appendChild(listing);
      traceEl.appendChild(el("p", "puzzle-limit", "Fill in what " + p.watch.join(" and ") + " hold each time line " + p.after + " has run."));
      var tableHost = el("div", "puzzle-trace-table");
      tableHost.appendChild(el("p", "dim small", "Getting the program ready…"));
      traceEl.appendChild(tableHost);
      var keptTrace = null;
      try { keptTrace = JSON.parse(load(key + ":trace") || "null"); } catch (e) { keptTrace = null; }
      var S0 = window.IDESnippets;
      if (!S0 || !S0.run) tableHost.firstChild.textContent = "Python can't run on this page.";
      else S0.run(traceProgram(p.program, p.after, p.watch), p.inputs || null).then(function (r) {
        var got = traceAnswer(r);
        tableHost.textContent = "";
        if (!got.rows || got.error) { tableHost.appendChild(el("p", "puzzle-broken small", "The program can't be traced: " + (got.error || "it didn't run"))); return; }
        if (!got.rows.length) { tableHost.appendChild(el("p", "puzzle-broken small", "Line " + p.after + " never runs, so there's nothing to trace.")); return; }
        traceRows = got.rows;
        var t = el("table", "puzzle-table");
        var head = el("tr");
        head.appendChild(el("th", "", "Time"));
        p.watch.forEach(function (w) { head.appendChild(el("th", "", w)); });
        t.appendChild(head);
        traceInputs = got.rows.map(function (row, r) {
          var tr = el("tr");
          tr.appendChild(el("td", "puzzle-out-n", String(r + 1)));
          var ins = row.map(function (v, c) {
            var td = el("td"), inp = el("input", "puzzle-answer puzzle-trace-in");
            inp.type = "text"; inp.spellcheck = false; inp.setAttribute("autocomplete", "off");
            inp.setAttribute("aria-label", "Row " + (r + 1) + ", " + p.watch[c]);
            inp.value = keptTrace && keptTrace[r] && keptTrace[r][c] || "";
            inp.addEventListener("input", function () {
              inp.classList.remove("is-wrong");
              keep(key + ":trace", JSON.stringify(traceInputs.map(function (rr) { return rr.map(function (x) { return x.value; }); })));
            });
            td.appendChild(inp); tr.appendChild(td);
            return inp;
          });
          t.appendChild(tr);
          return ins;
        });
        tableHost.appendChild(t);
      });
    }
    // A launch: the field, its targets and wall; shots fly when run.
    var field = null;
    if (matchKind === "launch") {
      field = drawField(p);
      var ff = el("figure", "puzzle-fig puzzle-field-fig");
      ff.appendChild(field.el);
      ff.appendChild(el("figcaption", "puzzle-cap", "🎯 " + p.targets.map(meters).join(" and ") + " away" + (p.wall ? " · a wall " + meters(p.wall.h) + " high at " + meters(p.wall.x) : "")));
      boardsEl.appendChild(ff);
    }
    // A conveyor: the crates on the belt, the bins at its end.
    var beltEl = null, binEls = {}, crateEls = [];
    if (matchKind === "conveyor") {
      var yard = el("div", "puzzle-yard");
      beltEl = el("div", "puzzle-belt");
      p.crates.forEach(function (c) { var ce = drawCrate(p, c); crateEls.push(ce); beltEl.appendChild(ce); });
      yard.appendChild(el("p", "puzzle-cap", "The belt"));
      yard.appendChild(beltEl);
      var binsRow = el("div", "puzzle-bins");
      p.bins.forEach(function (bn) {
        var bx = el("div", "puzzle-bin");
        bx.appendChild(el("span", "puzzle-bin-name", bn));
        bx.setAttribute("data-bin", bn);
        binEls[bn] = bx;
        binsRow.appendChild(bx);
      });
      yard.appendChild(binsRow);
      boardsEl.appendChild(yard);
    }
    // A light show: the target on a loop, and theirs beside it, played once a run.
    var mineLightsEl = null, lightsTimer = null, mineFrameCap = null;
    if (matchKind === "lights") {
      var ltf = el("figure", "puzzle-fig");
      var tgtHost = el("div");
      var tgtCap = el("figcaption", "puzzle-cap", "Target");
      ltf.appendChild(tgtHost); ltf.appendChild(tgtCap);
      boardsEl.appendChild(ltf);
      var tf = 0;
      var loopTarget = function () {
        // Stopped once the puzzle leaves the page (a slide re-drawn): no timer left running.
        if (tf > 0 && !wrap.isConnected) { clearInterval(lightsTimer); return; }
        tgtHost.textContent = "";
        tgtHost.appendChild(drawLights(p.frames[tf % p.frames.length], null));
        tgtCap.textContent = "Target · frame " + (tf % p.frames.length + 1) + " of " + p.frames.length;
        tf++;
      };
      loopTarget();
      lightsTimer = setInterval(loopTarget, 700);
      mineFig = el("figure", "puzzle-fig puzzle-mine");
      mineLightsEl = el("div");
      mineFrameCap = el("figcaption", "puzzle-cap", "Your show");
      mineFig.appendChild(mineLightsEl); mineFig.appendChild(mineFrameCap);
      mineFig.hidden = true;
      boardsEl.appendChild(mineFig);
    }
    // A train puzzle: the target train, and theirs under it, played back a change at a time.
    var mineTrainEl = null, trainOpEl = null;
    if (matchKind === "train") {
      var ttf = el("figure", "puzzle-fig puzzle-train-fig");
      ttf.appendChild(el("figcaption", "puzzle-cap", "Target"));
      ttf.appendChild(drawTrain(p.target, null, null));
      boardsEl.appendChild(ttf);
      mineFig = el("figure", "puzzle-fig puzzle-train-fig puzzle-mine");
      mineFig.appendChild(el("figcaption", "puzzle-cap", "Your train"));
      mineTrainEl = el("div");
      mineTrainEl.appendChild(drawTrain(p.trainStart, null, null));
      mineFig.appendChild(mineTrainEl);
      trainOpEl = el("p", "puzzle-train-op", "");
      mineFig.appendChild(trainOpEl);
      boardsEl.appendChild(mineFig);
      boardsEl.classList.add("puzzle-trains");
    }
    // A grid puzzle: the target picture, and theirs beside it once run.
    var mineGridEl = null;
    if (matchKind === "grid") {
      var tgf = el("figure", "puzzle-fig");
      tgf.appendChild(drawGrid(p.target, null));
      tgf.appendChild(el("figcaption", "puzzle-cap", "Target"));
      boardsEl.appendChild(tgf);
      mineFig = el("figure", "puzzle-fig puzzle-mine");
      mineGridEl = el("div");
      mineFig.appendChild(mineGridEl);
      mineFig.appendChild(el("figcaption", "puzzle-cap", "Your picture"));
      mineFig.hidden = true;
      boardsEl.appendChild(mineFig);
    }
    // An order puzzle: the lines to use, and the program being built.
    var orderEl = null, orderState = null;
    if (matchKind === "order" || matchKind === "steps") {
      var all = p.target.map(function (t, i) { return { id: "t" + i, text: t.text, indent: t.indent, extra: false }; })
        .concat(p.extra.map(function (t, i) { return { id: "x" + i, text: t.text, indent: t.indent, extra: true }; }));
      var byId = {};
      all.forEach(function (x) { byId[x.id] = x; });
      var start0 = seededShuffle(all.map(function (x) { return x.id; }), String(source));
      orderState = { pool: start0.slice(), built: [] };
      try {
        var keptOrder = JSON.parse(load(key + ":order") || "null");
        if (keptOrder && keptOrder.pool && keptOrder.built &&
            keptOrder.pool.concat(keptOrder.built.map(function (b) { return b.id; })).sort().join() === start0.slice().sort().join()) orderState = keptOrder;
      } catch (e) { /* a fresh start */ }
      orderEl = el("div", "puzzle-order" + (p.steps ? " is-steps" : ""));
      var poolCol = el("div", "puzzle-order-col"), builtCol = el("div", "puzzle-order-col");
      poolCol.appendChild(el("div", "puzzle-order-head", p.steps ? "Steps to use" : "Lines to use"));
      builtCol.appendChild(el("div", "puzzle-order-head", p.steps ? "Your order" : "Your program"));
      var poolList = el("div", "puzzle-order-list"), builtList = el("div", "puzzle-order-list puzzle-order-built");
      poolCol.appendChild(poolList); builtCol.appendChild(builtList);
      orderEl.appendChild(poolCol); orderEl.appendChild(builtCol);
      var saveOrder = function () { keep(key + ":order", JSON.stringify(orderState)); };
      var btn = function (label, title, fn) {
        var b = el("button", "btn puzzle-order-btn", label); b.type = "button"; b.title = title; b.setAttribute("aria-label", title);
        b.addEventListener("click", function (e) { e.stopPropagation(); fn(); drawOrder(); saveOrder(); });
        return b;
      };
      var drawOrder = function () {
        poolList.textContent = ""; builtList.textContent = "";
        orderState.pool.forEach(function (id, n) {
          var x = byId[id], line = el("button", "puzzle-order-line", p.indent ? x.text : new Array(x.indent + 1).join("    ") + x.text);
          line.type = "button";
          line.title = p.steps ? "Add this step" : "Add this line to your program";
          line.addEventListener("click", function () {
            orderState.pool.splice(n, 1);
            orderState.built.push({ id: id, indent: p.indent ? 0 : x.indent });
            drawOrder(); saveOrder();
          });
          poolList.appendChild(line);
        });
        if (!orderState.pool.length) poolList.appendChild(el("p", "dim small", p.steps ? "Every step is used." : "Every line is used."));
        orderState.built.forEach(function (b, n) {
          var x = byId[b.id], row = el("div", "puzzle-order-row");
          var code = el(p.steps ? "span" : "code", "puzzle-order-code", x.text);
          code.style.paddingLeft = (b.indent * 1.6) + "em";
          row.appendChild(el("span", "puzzle-out-n", String(n + 1)));
          row.appendChild(code);
          var tools = el("span", "puzzle-order-tools");
          tools.appendChild(btn("▲", "Move up", function () { if (n > 0) { var t = orderState.built[n - 1]; orderState.built[n - 1] = b; orderState.built[n] = t; } }));
          tools.appendChild(btn("▼", "Move down", function () { if (n < orderState.built.length - 1) { var t = orderState.built[n + 1]; orderState.built[n + 1] = b; orderState.built[n] = t; } }));
          if (p.indent) {
            tools.appendChild(btn("◀", "Less indent", function () { if (b.indent > 0) b.indent--; }));
            tools.appendChild(btn("▶", "More indent", function () { if (b.indent < 6) b.indent++; }));
          }
          tools.appendChild(btn("✕", "Take it out", function () { orderState.built.splice(n, 1); orderState.pool.push(b.id); }));
          row.appendChild(tools);
          builtList.appendChild(row);
        });
        if (!orderState.built.length) builtList.appendChild(el("p", "dim small", p.steps ? "Click a step in “Steps to use” to start." : "Click a line in “Lines to use” to start."));
      };
      drawOrder();
      orderEl._built = function () { return orderState.built.map(function (b) { var x = byId[b.id]; return { text: x.text, indent: b.indent, extra: x.extra }; }); };
      orderEl._reset = function () { orderState = { pool: start0.slice(), built: [] }; saveOrder(); drawOrder(); };
    }
    // A cases puzzle: one table, its Yours and ✓/✗ filled in by each run.
    var casesEl = null;
    if (matchKind === "cases") {
      casesEl = el("div", "puzzle-cases-wrap");
      casesEl.appendChild(drawCases(p, null));
      boardsEl.appendChild(casesEl);
    }
    // An output puzzle: the target printout, and theirs beside it once run.
    var mineOutEl = null;
    if (matchKind === "output") {
      var to = el("figure", "puzzle-fig");
      to.appendChild(drawOutput(p.target, null));
      to.appendChild(el("figcaption", "puzzle-cap", "Target" + (p.inputs ? " (answering " + p.inputs.join(", ") + ")" : "")));
      boardsEl.appendChild(to);
      mineFig = el("figure", "puzzle-fig puzzle-mine");
      mineOutEl = el("div");
      mineFig.appendChild(mineOutEl);
      mineFig.appendChild(el("figcaption", "puzzle-cap", "Your output"));
      mineFig.hidden = true;
      boardsEl.appendChild(mineFig);
    }
    // A data puzzle: the target's variables, and theirs beside them once run.
    if (matchKind === "data") {
      var td = el("figure", "puzzle-fig");
      var tvars = el("div", "puzzle-objs");
      p.target.forEach(function (v) { tvars.appendChild(drawData(v.name, v.value)); });
      td.appendChild(tvars);
      td.appendChild(el("figcaption", "puzzle-cap", "Target"));
      boardsEl.appendChild(td);
      mineFig = el("figure", "puzzle-fig puzzle-mine");
      mineObjsEl = el("div", "puzzle-objs");
      mineFig.appendChild(mineObjsEl);
      mineFig.appendChild(el("figcaption", "puzzle-cap", "Your data"));
      mineFig.hidden = true;
      boardsEl.appendChild(mineFig);
    }
    if (matchKind === "objects") {
      var tg = el("figure", "puzzle-fig");
      var tcards = el("div", "puzzle-objs");
      p.target.forEach(function (o) { tcards.appendChild(drawObject(o, o.attrs, null)); });
      tg.appendChild(tcards);
      tg.appendChild(el("figcaption", "puzzle-cap", "Target"));
      boardsEl.appendChild(tg);
      mineFig = el("figure", "puzzle-fig puzzle-mine");
      mineObjsEl = el("div", "puzzle-objs");
      mineFig.appendChild(mineObjsEl);
      mineFig.appendChild(el("figcaption", "puzzle-cap", "Your objects"));
      mineFig.hidden = true;
      boardsEl.appendChild(mineFig);
    }
    if (matchKind === "sql") {
      tablesEl = el("details", "puzzle-sql-data");
      tablesEl.open = true;
      tablesEl.appendChild(el("summary", "", "The tables"));
      tablesEl.appendChild(el("p", "dim small puzzle-sql-loading", "Loading the tables…"));
      boardsEl.appendChild(tablesEl);
      var tt = el("figure", "puzzle-fig");
      targetTableEl = drawTable(p.target.cols, p.target.rows);
      tt.appendChild(targetTableEl);
      tt.appendChild(el("figcaption", "puzzle-cap", "Target"));
      boardsEl.appendChild(tt);
      mineFig = el("figure", "puzzle-fig puzzle-mine");
      mineTableEl = el("div", "puzzle-mine-table");
      mineFig.appendChild(mineTableEl);
      mineFig.appendChild(el("figcaption", "puzzle-cap", "Your result"));
      mineFig.hidden = true;
      boardsEl.appendChild(mineFig);
      showTables(p, tablesEl);
    }
    /* The robot's boards. Random ones (? squares, random:) are drawn as
       written until a Run, then as that Run drew them: drawViews again. */
    var boardFigs = [];
    function drawViews() {
      boardFigs.forEach(function (f) { f.remove(); });
      boardFigs = [];
      many = p.boards.length > 1;
      return p.boards.map(function (b, i) {
        var v = drawBoard(b, many ? "Board " + (i + 1) : "");
        var node = v.wrap;
        if (many) {
          node = el("figure", "puzzle-fig");
          node.appendChild(v.wrap);
          node.appendChild(el("figcaption", "puzzle-cap", "Board " + (i + 1)));
        }
        boardsEl.appendChild(node);
        boardFigs.push(node);
        return v;
      });
    }
    var views = drawViews();
    // A plug kind (scale, letters, street, stream, tank, kitchen): drawn, run and played by its own code.
    var plug = PLUGS[matchKind] || null, plugView = null, plugFirst = null;
    if (plug) {
      plugView = plug.draw(p);
      plugFirst = plug.cases(p);
      plugView.show(plugFirst);
      boardsEl.appendChild(plugView.el);
      if (p.random) wrap.setAttribute("data-random", String(p.random));
    }
    // A click kind (label, sort, spot, bits, home, blanks): drawn and checked by its own code, nothing run.
    var click = CLICKS[matchKind] || null, clickView = null;
    if (click) {
      clickView = click.make(p, { key: key, source: source, say: function (v) { if (v.say || v.solved) verdictSay(v); else { said.textContent = ""; said.className = "puzzle-say"; } } });
      boardsEl.appendChild(clickView.el);
    }
    if (p.templates) {
      wrap.setAttribute("data-random", String(p.random || 1));
      boardsEl.appendChild(el("p", "puzzle-cap puzzle-random-note", "❔ The boards change every Run: one program has to solve them all."));
    }

    // The program and its run.
    var side = el("div", "puzzle-side");
    if (matchKind === "turtle" && p.maxLines) side.appendChild(el("p", "puzzle-limit", "At most " + p.maxLines + " lines of code."));
    if (matchKind === "turtle" && p.define) side.appendChild(el("p", "puzzle-limit", "Make a function: " + p.define.map(function (n) { return "def " + n + "(…):"; }).join(", ") + " — then use it."));
    if (robotKind && p.maxLines) side.appendChild(el("p", "puzzle-limit", "At most " + p.maxLines + (p.cards ? " card" + (p.maxLines === 1 ? "" : "s") + "." : " line" + (p.maxLines === 1 ? "" : "s") + " of code.")));
    // define: — the new move it wants, said before they start, not only after a run.
    var methods = (p.define || []).filter(function (n) { return n.indexOf(".") > 0; });
    var plain = (p.define || []).filter(function (n) { return n.indexOf(".") < 0; });
    if (robotKind && plain.length) side.appendChild(el("p", "puzzle-limit", "Teach the robot a new move: " + plain.map(function (n) {
      return p.lang === "js" ? "function " + n + "()" : "def " + n + "():";
    }).join(", ") + " — then use it."));
    if (robotKind && methods.length) side.appendChild(el("p", "puzzle-limit", "Write the method " + methods.map(function (n) {
      var c = n.split("."); return "def " + c[1] + "(self): in " + c[0];
    }).join(", ") + " — then call it on your objects."));
    if (robotKind && p.only) side.appendChild(el("p", "puzzle-limit", "The robot only does " + p.only.map(function (c) { return "robot." + c + "()"; }).join(", ") + "."));
    var isJs = p.lang === "js";
    var area = el("textarea", "try-code puzzle-code");
    area.spellcheck = false;
    area.setAttribute("autocapitalize", "off");
    area.setAttribute("autocomplete", "off");
    area.setAttribute("aria-label", "Your program");
    area.placeholder = plug ? plug.placeholder(p) : matchKind === "launch" ? "angle = 45\npower = 10\nlaunch(angle, power)" : matchKind === "conveyor" ? "if " + p.fields[0] + " == …:\n    send(\"" + p.bins[0] + "\")" : matchKind === "lights" ? "light(0, 0, \"yellow\")\nshow()" : matchKind === "train" ? "train.append(\"green\")" : matchKind === "grid" ? "paint(0, 0, \"red\")" : matchKind === "cases" ? "def …" : matchKind === "output" ? "print(…)" : matchKind === "data" ? p.target[0].name + " = …" : matchKind === "objects" ? "rex = Pet(…)" : matchKind === "sql" ? "SELECT …" : matchKind === "php" ? "<?php … ?>" : matchKind === "page" ? "<h1>…</h1>" : chartKind ? "plt." + p.chart + "(…)" : p.lang === "js" ? "<script>\n    " + (p.moveForm === "move" ? "robot.move(\"right\");" : "robot.right();") + "\n</script>" : robotKind ? (p.moveForm === "move" ? "robot.move(\"right\")" : "robot.right()") : "Write your program here";
    var saved = load(key);
    area.value = saved !== null ? saved : (p.start.length ? p.start.join("\n") + "\n" : "");
    function fit() { area.rows = Math.max(3, Math.min(14, area.value.split("\n").length + 1)); }
    fit();
    area.addEventListener("input", function () { keep(key, area.value); fit(); });
    /* ARROW CARDS (`cards: yes`; Dec 2026, for the classes that don't
       program): the program is a row of cards — ⬆ ⬇ ⬅ ➡, and 🔑 💡 🚪
       when the board has keys, lamps or doors — clicked in, clicked out.
       The box behind them holds the same program as JavaScript for the
       JS robot, so running and judging are a lang: js puzzle's. */
    var cardsEl = null;
    if (robotKind && p.cards) {
      var CARD = { up: ["⬆", "robot.up();", "Up"], down: ["⬇", "robot.down();", "Down"], left: ["⬅", "robot.left();", "Left"], right: ["➡", "robot.right();", "Right"],
                   pick: ["🔑", "robot.pickUp();", "Pick up the key"], light: ["💡", "robot.lightOn();", "Switch on the lamp"],
                   oup: ["🚪⬆", "robot.open(\"up\");", "Open the door above"], odown: ["🚪⬇", "robot.open(\"down\");", "Open the door below"],
                   oleft: ["🚪⬅", "robot.open(\"left\");", "Open the door to the left"], oright: ["🚪➡", "robot.open(\"right\");", "Open the door to the right"] };
      var hasAny = function (f) { return p.boards.concat(p.templates || []).some(f); };
      var palette = ["up", "down", "left", "right"];
      if (hasAny(function (b) { return b.keys.length; })) palette.push("pick");
      if (hasAny(function (b) { return b.lamps.length; })) palette.push("light");
      if (hasAny(function (b) { return b.doors.length || b.locks.length; })) palette.push("oup", "odown", "oleft", "oright");
      var deck = [];
      try { deck = (JSON.parse(load(key + ":cards") || "[]") || []).filter(function (c) { return CARD[c]; }); } catch (e) { deck = []; }
      cardsEl = el("div", "pz-cards");
      var pal = el("div", "pz-card-palette"), prog = el("div", "pz-card-program");
      cardsEl.appendChild(el("div", "puzzle-order-head", "Cards: click one to add it"));
      cardsEl.appendChild(pal);
      cardsEl.appendChild(el("div", "puzzle-order-head", "Your program"));
      cardsEl.appendChild(prog);
      var clearCards = el("button", "btn puzzle-order-btn pz-cards-clear", "Clear the cards");
      clearCards.type = "button";
      cardsEl.appendChild(clearCards);
      var syncCards = function () {
        area.value = "<script>\n" + deck.map(function (c) { return CARD[c][1]; }).join("\n") + "\n</script>\n";
        keep(key + ":cards", JSON.stringify(deck));
        prog.textContent = "";
        deck.forEach(function (c, n) {
          var b = el("button", "pz-card is-in", CARD[c][0]);
          b.type = "button";
          b.title = (n + 1) + ". " + CARD[c][2] + " (click to take it out)";
          b.setAttribute("aria-label", b.title);
          b.addEventListener("click", function () { deck.splice(n, 1); syncCards(); });
          prog.appendChild(b);
        });
        if (!deck.length) prog.appendChild(el("span", "dim small", "No cards yet."));
      };
      palette.forEach(function (c) {
        var b = el("button", "pz-card", CARD[c][0]);
        b.type = "button"; b.title = CARD[c][2]; b.setAttribute("aria-label", CARD[c][2]);
        b.addEventListener("click", function () { if (deck.length < 60) deck.push(c); syncCards(); });
        pal.appendChild(b);
      });
      clearCards.addEventListener("click", function () { deck = []; syncCards(); });
      syncCards();
    }
    /* Paste and drop are ALLOWED here, unlike a Try It box (the teacher,
       Nov 2026: "lets allow copy and paste in the puzzle input boxes"): the
       puzzle is working out what to write, not typing a line, and copying
       a finished line down is how anyone would do it. */
    area.addEventListener("keydown", function (e) {
      if (e.key === "Tab" && !e.shiftKey) {
        e.preventDefault();
        var a = area.selectionStart, b = area.selectionEnd;
        area.value = area.value.slice(0, a) + "    " + area.value.slice(b);
        area.selectionStart = area.selectionEnd = a + 4;
        keep(key, area.value);
      } else if (e.key === "Enter" && !e.ctrlKey && !e.metaKey && !e.shiftKey) {
        // A loop's body: keep the line's indent, one more after a colon, as the editor does.
        var at = area.selectionStart, line = area.value.slice(area.value.lastIndexOf("\n", at - 1) + 1, at);
        var pad = (/^\s*/.exec(line) || [""])[0] + (/:\s*$/.test(line) ? "    " : "");
        if (!pad) return;
        e.preventDefault();
        area.value = area.value.slice(0, at) + "\n" + pad + area.value.slice(area.selectionEnd);
        area.selectionStart = area.selectionEnd = at + 1 + pad.length;
        keep(key, area.value); fit();
      } else if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
        e.preventDefault();
        start();
      }
    });
    var bar = el("div", "puzzle-bar");
    var go = el("button", "btn btn-run puzzle-run", "▶ Run");
    go.type = "button";
    var reset = el("button", "btn puzzle-reset", "↺ Robot back to start");
    reset.type = "button";
    bar.appendChild(go);
    bar.appendChild(reset);
    /* 💡 Hint: the puzzle's hint: lines, one a press, after HINT_AFTER runs
       that didn't solve it — a nudge when stuck, never at the start, where
       it would be read instead of thinking. Only the newest is shown (as the
       tests' hint card does); what's been opened stays opened after a
       reload. Free: puzzles are practice. Each one opened is posted for the
       teacher's Puzzle progress (💡 on the cell). */
    var hints = p.hints || [], opened = Math.min(+(load(key + ":hints") || 0), hints.length), tries = 0;
    var hintBtn = el("button", "btn puzzle-hint-btn", "💡 Hint");
    hintBtn.type = "button";
    hintBtn.hidden = true;
    bar.appendChild(hintBtn);
    var hintEl = el("p", "puzzle-hint");
    hintEl.hidden = true;
    function showHint() {
      if (!opened) { hintEl.hidden = true; return; }
      hintEl.hidden = false;
      hintEl.textContent = "💡 " + (hints.length > 1 ? "Hint " + opened + " of " + hints.length + ": " : "") + hints[opened - 1];
    }
    function hintOffer() {
      hintBtn.hidden = !(opened < hints.length && tries >= HINT_AFTER && !wrap.hasAttribute("data-solved-now"));
      hintBtn.textContent = opened ? "💡 Another hint" : "💡 Hint";
    }
    hintBtn.addEventListener("click", function () {
      if (opened >= hints.length) return;
      opened++;
      keep(key + ":hints", String(opened));
      report("hint");
      showHint();
      hintOffer();
    });
    showHint();
    var screen = el("div", "try-out puzzle-screen");
    screen.hidden = true;
    var said = el("p", "puzzle-say");
    said.setAttribute("aria-live", "polite");
    var done = el("p", "puzzle-done", wrap.hasAttribute("data-solved") ? "💎 Solved!" : "");
    if (orderEl) { side.appendChild(orderEl); area.hidden = true; go.textContent = "▶ Check"; }
    if (cardsEl) { side.appendChild(cardsEl); area.hidden = true; }
    if (clickView) { area.hidden = true; go.textContent = "▶ Check"; go.hidden = !!clickView.live; }
    if (traceEl) { side.appendChild(traceEl); area.hidden = true; go.textContent = "▶ Check"; }
    side.appendChild(area);
    /* The editor's colors and automatic indenting (code_box.js; Dec 2026,
       the teacher). Only a box that's typed in: the cards, order, click
       and trace kinds hide it and write it themselves. */
    if (!area.hidden && window.IDECodeBox) {
      var boxMode = isJs || matchKind === "page" ? "htmlmixed" : matchKind === "php" ? "application/x-httpd-php" : matchKind === "sql" ? "text/x-sql" : "python";
      window.IDECodeBox.color(area, { mode: boxMode, paste: true, onCheck: function () { start(); } });
    }
    side.appendChild(bar);
    side.appendChild(screen);
    side.appendChild(said);
    side.appendChild(hintEl);
    wrap.appendChild(boardsEl);
    wrap.appendChild(side);
    // The robot's commands, on the right (THE ROBOT'S KEY). Not with arrow cards: the cards are the commands.
    if (robotKind && !p.cards) wrap.appendChild(drawKey(robotKey(p, p.moveForm)));
    wrap.appendChild(done);

    function solvedNow() {
      keep(key + ":solved", "1");
      report("solved");
      wrap.setAttribute("data-solved-now", "");   // solved this visit: no hint button to offer
      hintOffer();
      if (!wrap.hasAttribute("data-solved")) { wrap.setAttribute("data-solved", ""); announce(wrap); }
    }
    function output(text, error) {
      screen.textContent = "";
      screen.appendChild(el("span", "try-out-head", isJs ? "Console:\n" : "Output:\n"));
      screen.appendChild(document.createTextNode(text || ""));
      if (error) screen.appendChild(el("span", "try-out-err", (text && !/\n$/.test(text) ? "\n" : "") + error));
    }

    /* One press of Run. `run` is a number per press: whatever an older run
       was still doing (an answer typed, a step played) is dropped. */
    var run = 0, at = p.robot, answers = [], prompts = [], code = "", notes = [];
    function start() {
      run++;
      report("run");
      tries++;
      hintOffer();
      code = area.value;
      views.forEach(function (v) { v.reset(); });
      said.textContent = "";
      said.className = "puzzle-say";
      done.textContent = "";              // "Solved" from an earlier visit: this run says for itself
      screen.hidden = false;
      var S = window.IDESnippets;
      if (mineFig) mineFig.hidden = true;
      if (matchKind === "order" || matchKind === "steps") { screen.hidden = true; return matchOrder(run); }
      if (clickView) { screen.hidden = true; return verdictSay(clickView.check()); }
      if (matchKind === "trace") { screen.hidden = true; return matchTrace(); }
      if (matchKind === "php" && !window.PhpRuntime) { screen.textContent = "PHP can't run on this page: it runs in a PHP lesson's own editor."; return; }
      if ((plug || matchKind === "sql" || matchKind === "objects" || matchKind === "data" || matchKind === "output" || matchKind === "cases" || matchKind === "grid" || matchKind === "train" || matchKind === "lights" || matchKind === "conveyor" || matchKind === "launch") && (!S || !S.run)) { screen.textContent = (matchKind === "sql" ? "SQL" : "Python") + " can't run on this page."; return; }
      if (!isJs && !matchKind && (!S || !(chartKind ? S.chart : robotKind ? S.drive : S.ask))) { screen.textContent = "Python can't run on this page."; return; }
      screen.textContent = matchKind === "page" ? "Drawing your page…" : matchKind === "php" ? "Starting PHP… the first time takes a few seconds."
        : isJs ? "Running…" : "Starting Python… the first time takes a few seconds.";
      if (matchKind === "order") return matchOrder(run);
      if (matchKind === "page" || matchKind === "php") matchPage(run);
      else if (matchKind === "sql") matchSql(run);
      else if (matchKind === "objects") matchObjects(run);
      else if (matchKind === "data") matchData(run);
      else if (matchKind === "output") matchOutput(run);
      else if (matchKind === "cases") matchCases(run);
      else if (matchKind === "grid") matchGrid(run);
      else if (matchKind === "train") matchTrain(run);
      else if (matchKind === "lights") matchLights(run);
      else if (matchKind === "conveyor") matchConveyor(run);
      else if (matchKind === "launch") matchLaunch(run);
      else if (plug) matchPlug(run);
      else if (chartKind) draw(run);
      else if (robotKind) drive(run);
      else { answers = []; prompts = []; notes = []; at = p.robot; next(run); }
    }

    // ------------------------------------------------ PAGES (html, php)
    function loaded(f, html) {
      return new Promise(function (resolve) {
        f.onload = function () { f.onload = null; resolve(f.contentDocument); };
        f.srcdoc = html;
      });
    }
    function verdictSay(v) {
      said.textContent = blankSay(v.say);
      said.className = "puzzle-say" + (v.solved ? " is-solved" : " is-not");
      if (v.solved) solvedNow();
    }
    function matchPage(mine) {
      var made = matchKind === "php"
        // "<?php ?>" first: PhpRuntime.snippet reads code that doesn't start with it as all PHP.
        ? window.PhpRuntime.snippet("<?php ?>" + code).then(function (r) { return { html: r.text || "", error: phpError(r.error) }; })
        : Promise.resolve({ html: code, error: "" });
      made.then(function (r) {
        if (mine !== run) return null;
        screen.hidden = !r.error;
        if (r.error) output("", r.error);
        mineFig.hidden = false;
        var want = targetFrame.contentDocument && targetFrame.contentDocument.readyState === "complete" && targetFrame.contentDocument.body
          ? Promise.resolve(targetFrame.contentDocument) : loaded(targetFrame, p.target);
        return Promise.all([want, loaded(mineFrame, r.html)]).then(function (docs) {
          if (mine !== run) return;
          verdictSay(r.error ? judgePage({}, {}, r.error) : judgePage(snapshot(docs[0]), snapshot(docs[1]), ""));
        });
      });
    }

    // ------------------------------------------------ SQL
    function matchSql(mine) {
      window.IDESnippets.run(sqlProgram(p.setup, code)).then(function (r) {
        if (mine !== run) return;
        var got = sqlAnswer(r);
        screen.hidden = true;
        mineTableEl.textContent = "";
        if (got.result) mineTableEl.appendChild(drawTable(got.result.cols, got.result.rows));
        mineFig.hidden = !got.result;
        verdictSay(judgeTable(p, got.result, got.error));
      });
    }

    // ------------------------------------------------ TRACE
    function matchTrace() {
      if (!traceRows) { said.textContent = "The table isn't ready yet: wait a moment, then Check."; said.className = "puzzle-say"; return; }
      var typed = traceInputs.map(function (row) { return row.map(function (x) { return x.value; }); });
      traceInputs.forEach(function (row, r) { row.forEach(function (x, c) {
        x.classList.toggle("is-wrong", !!x.value.trim() && !sameTyped(x.value, traceRows[r][c]));
      }); });
      verdictSay(judgeTrace(p, traceRows, typed));
    }

    // ------------------------------------------------ PLUG KINDS
    function matchPlug(mine) {
      var cases = plug.cases(p);   // random ones drawn afresh: a different case every Run
      plugView.show(cases);
      window.IDESnippets.run(plugProgram(code, p.solution, cases, plug.py)).then(function (r) {
        if (mine !== run) return;
        var got = plugAnswer(r);
        output(got.printed, got.rows ? "" : got.error);
        screen.hidden = !got.printed && !(got.error && !got.rows);
        var v = plug.judge(p, cases, got, code);
        if (!got.rows || solutionBroken(got)) return verdictSay(v);
        wrap.setAttribute("data-marks", JSON.stringify(v.marks || []));
        plugView.play(cases, got, v, function () { if (mine === run) verdictSay(v); }, function () { return mine === run; });
      });
    }

    // ------------------------------------------------ LAUNCH
    function matchLaunch(mine) {
      field.clear();
      window.IDESnippets.run(launchProgram(code)).then(function (r) {
        if (mine !== run) return;
        var got = launchAnswer(r);
        output(got.printed, got.error);
        screen.hidden = !got.printed && !got.error;
        var v = judgeLaunch(p, got);
        if (got.error) return verdictSay(v);
        field.fly(got.shots, function () { if (mine === run) verdictSay(v); });
      });
    }

    // ------------------------------------------------ CONVEYOR
    function matchConveyor(mine) {
      Object.keys(binEls).forEach(function (k) { binEls[k].classList.remove("is-wrong"); });
      if (!p.drawn) {
        // Every crate back on the belt.
        crateEls.forEach(function (ce) { ce.classList.remove("is-ok", "is-no", "is-moving"); beltEl.appendChild(ce); });
        return sortCrates(mine);
      }
      /* Crates drawn afresh (random:): new ones on the belt, the old ones
         out of the bins, and the solution run first to say where each goes. */
      p.crates = conveyorCrates(p);
      crateEls.forEach(function (ce) { ce.remove(); });
      crateEls = p.crates.map(function (c) { var ce = drawCrate(p, c); beltEl.appendChild(ce); return ce; });
      window.IDESnippets.run(conveyorProgram(p.solution, p.fields, p.crates)).then(function (r) {
        if (mine !== run) return;
        var sol = conveyorAnswer(r), why = sol.error;
        (sol.rows || []).forEach(function (x, i) {
          if (why) return;
          if (x.error) why = x.error;
          else if (x.sent.length !== 1 || p.bins.indexOf(x.sent[0]) < 0) why = "it sent the crate with " + crateName(p, p.crates[i]) + " to " + (x.sent.join(", ") || "nowhere");
          else p.crates[i].bin = x.sent[0];
        });
        if (why) { screen.hidden = true; return verdictSay({ solved: false, say: "This puzzle can't check your program: the puzzle's solution: " + why + "." }); }
        sortCrates(mine);
      });
    }
    function sortCrates(mine) {
      window.IDESnippets.run(conveyorProgram(code, p.fields, p.crates)).then(function (r) {
        if (mine !== run) return;
        var got = conveyorAnswer(r);
        var printed = (got.rows || []).map(function (x) { return x.printed; }).join("");
        output(printed, got.error);
        screen.hidden = !printed && !got.error;
        var v = judgeConveyor(p, got), i = 0;
        (function play() {
          if (mine !== run) return;
          if (got.error || i >= p.crates.length) { wrap.setAttribute("data-marks", JSON.stringify(v.marks)); verdictSay(v); return; }
          var ce = crateEls[i], rr = got.rows[i], to = rr && rr.sent.length === 1 ? binEls[rr.sent[0]] : null;
          ce.classList.add(v.marks[i] === "ok" ? "is-ok" : "is-no");
          // Sent to a real bin: it drops in there; anywhere else, it stays on the belt marked ✗.
          if (to) { to.appendChild(ce); if (v.marks[i] !== "ok") to.classList.add("is-wrong"); }
          i++;
          setTimeout(play, 450);
        })();
      });
    }

    // ------------------------------------------------ LIGHTS
    function matchLights(mine) {
      var R = p.frames[0].length, C = p.frames[0][0].length;
      window.IDESnippets.run(lightsProgram(code, R, C)).then(function (r) {
        if (mine !== run) return;
        var got = lightsAnswer(r);
        output(got.printed, got.error);
        screen.hidden = !got.printed && !got.error;
        var v = judgeLights(p, got), frames = got.frames || [], i = 0;
        // Played up to the first wrong frame (or the end), that one outlined against the target.
        var stopAt = v.solved ? frames.length - 1 : Math.min(frames.length - 1, v.frame === undefined ? frames.length - 1 : v.frame);
        mineFig.hidden = !frames.length;
        (function play() {
          if (mine !== run) return;
          if (i > stopAt) { mineFig.setAttribute("data-frames", String(frames.length)); verdictSay(v); return; }
          var last = i === stopAt;
          mineLightsEl.textContent = "";
          mineLightsEl.appendChild(drawLights(frames[i], last && !v.solved ? p.frames[i] : null));
          mineFrameCap.textContent = "Your show · frame " + (i + 1) + " of " + frames.length;
          i++;
          setTimeout(play, 700);
        })();
      });
    }

    // ------------------------------------------------ TRAIN
    function matchTrain(mine) {
      // Shown from the start (the train they begin with); a run hides every puzzle's figure first.
      mineFig.hidden = false;
      mineTrainEl.textContent = "";
      mineTrainEl.appendChild(drawTrain(p.trainStart, null, null));
      trainOpEl.textContent = "";
      window.IDESnippets.run(trainProgram(code, p.trainStart)).then(function (r) {
        if (mine !== run) return;
        var got = trainAnswer(r);
        output(got.printed, got.error);
        screen.hidden = !got.printed && !got.error;
        var steps = got.steps || [], i = 0, prev = p.trainStart;
        var pace = Math.max(250, Math.min(700, Math.floor(6000 / Math.max(1, steps.length))));
        (function play() {
          if (mine !== run) return;
          if (i >= steps.length) {
            var last = got.replaced && got.final ? got.final : steps.length ? steps[steps.length - 1].cars : p.trainStart;
            mineTrainEl.textContent = "";
            mineTrainEl.appendChild(drawTrain(last, p.target, null));
            mineFig.setAttribute("data-cars", JSON.stringify(last));
            var v = judgeTrain(p, got);
            verdictSay(v);
            return;
          }
          var cars = steps[i].cars, fresh = {};
          // New here: a car that wasn't at this place before.
          cars.forEach(function (c, k) { if (prev[k] !== c) fresh[k] = true; });
          mineTrainEl.textContent = "";
          mineTrainEl.appendChild(drawTrain(cars, null, fresh));
          trainOpEl.textContent = steps[i].op;
          prev = cars;
          i++;
          setTimeout(play, pace);
        })();
      });
    }

    // ------------------------------------------------ GRID
    function matchGrid(mine) {
      window.IDESnippets.run(gridProgram(code, p.target.length, p.target[0].length)).then(function (r) {
        if (mine !== run) return;
        var got = gridAnswer(r);
        output(got.printed, got.error);
        screen.hidden = !got.printed && !got.error;
        mineGridEl.textContent = "";
        if (got.cells) { mineGridEl.appendChild(drawGrid(got.cells, p.target)); mineFig.hidden = false; }
        verdictSay(judgeGrid(p, got.cells, got.error));
      });
    }

    // ------------------------------------------------ ORDER
    /* Judged on the order (no Python needed); then, where Python is, what
       they built is run (input: answering) so they see what it does. */
    function matchOrder(mine) {
      var built = orderEl._built(), v = judgeOrder(p, built);
      verdictSay(v);
      var S = window.IDESnippets;
      if (p.steps) return;   // steps aren't code: nothing to run
      if (!built.length || built.some(function (b) { return b.extra; }) || !S || !S.run) return;
      if (!orderRuns(p, orderCode(built, p))) return;
      screen.hidden = false;
      screen.textContent = "Running what you built…";
      S.run(orderCode(built, p), p.inputs || null).then(function (r) {
        if (mine !== run) return;
        output(r.text, (r.error || "").replace(/asked for more answers than this check gives/, "asked more questions than this puzzle answers"));
      });
    }

    // ------------------------------------------------ CASES
    function matchCases(mine) {
      window.IDESnippets.run(casesProgram(code, p.target)).then(function (r) {
        if (mine !== run) return;
        var got = casesAnswer(r);
        casesEl.textContent = "";
        casesEl.appendChild(drawCases(p, got.rows));
        screen.hidden = !(!got.rows && got.error);
        if (!got.rows) output("", got.error);
        verdictSay(judgeCases(p, got.rows, got.rows ? "" : got.error));
      });
    }

    // ------------------------------------------------ OUTPUT
    function matchOutput(mine) {
      window.IDESnippets.run(code, p.inputs || null).then(function (r) {
        if (mine !== run) return;
        var err = r.error || "";
        // More questions than the puzzle answers: say it in the puzzle's words.
        if (/asked for more answers than this check gives/.test(err))
          err = "your program asked input() more questions than this puzzle answers (it answers " + (p.inputs || []).length + ": " + (p.inputs || []).join(", ") + ")";
        if (/needs someone to type/.test(err)) err = "this puzzle gives input() no answers, so your program can't ask any questions";
        var v = judgeOutput(p, r.text, err);
        mineOutEl.textContent = "";
        mineOutEl.appendChild(drawOutput(outLines(r.text), v.solved ? null : { line: v.line, col: v.col }));
        mineFig.hidden = false;
        screen.hidden = !err;
        if (err) output("", err);
        verdictSay(v);
      });
    }

    // ------------------------------------------------ DATA
    function matchData(mine) {
      var names = p.target.map(function (v) { return v.name; });
      window.IDESnippets.run(dataProgram(code, names)).then(function (r) {
        if (mine !== run) return;
        var got = dataAnswer(r);
        output(got.printed, got.error);
        screen.hidden = !got.printed && !got.error;
        mineObjsEl.textContent = "";
        p.target.forEach(function (w) {
          if (got.vars && Object.prototype.hasOwnProperty.call(got.vars, w.name)) mineObjsEl.appendChild(drawData(w.name, got.vars[w.name], w.value));
        });
        if (got.vars && !mineObjsEl.children.length) mineObjsEl.appendChild(el("p", "dim small", "None of the target's variables yet."));
        mineFig.hidden = !got.vars;
        verdictSay(judgeData(p, got.vars, got.error));
      });
    }

    // ------------------------------------------------ OBJECTS
    function matchObjects(mine) {
      window.IDESnippets.run(objectsProgram(code)).then(function (r) {
        if (mine !== run) return;
        var got = objectsAnswer(r);
        // What the program printed shows too, as Run would; the error with it.
        output(got.printed, got.error);
        screen.hidden = !got.printed && !got.error;
        mineObjsEl.textContent = "";
        (got.objects || []).forEach(function (o) {
          var w = p.target.filter(function (t) { return t.name === o.name; })[0];
          var attrs = Object.keys(o.attrs).map(function (n) { return { name: n, value: o.attrs[n] }; });
          mineObjsEl.appendChild(drawObject(o, attrs, w || { cls: "", attrs: [] }));
        });
        if (got.objects && !got.objects.length) mineObjsEl.appendChild(el("p", "dim small", "No objects yet."));
        mineFig.hidden = !got.objects;
        verdictSay(judgeObjects(p, got.objects, got.error));
      });
    }

    // ------------------------------------------------ CHARTS
    function draw(mine) {
      window.IDESnippets.chart(code).then(function (r) {
        if (mine !== run) return;
        output(r.text, r.error);
        screen.hidden = !r.text && !r.error;
        if (r.chart && r.chart.png) { mineImg.src = "data:image/png;base64," + r.chart.png; mineFig.hidden = false; }
        var v = judgeChart(p, r.chart, r.error);
        said.textContent = blankSay(v.say);
        said.className = "puzzle-say" + (v.solved ? " is-solved" : " is-not");
        if (v.solved) solvedNow();
      });
    }

    // ------------------------------------------------ COMMANDS
    /* Every board's run, one after another in the worker, then all of them
       played back together, a step every `pace` ms — quicker for a long
       program, so a 200-step loop doesn't take a minute to watch. */
    function drive(mine) {
      if (p.templates) { p.boards = robotBoards(p); views = drawViews(); }
      var runs = [];
      var chain = Promise.resolve();
      p.boards.forEach(function (b) {
        chain = chain.then(function () {
          if (mine !== run) return null;
          var board = { grid: b.grid, at: b.robot, only: p.only };
          if (isJs) {
            var js = scriptsOf(code);
            if (!js.length) { runs.push({ text: "", error: "", trace: { events: [], left: b.gems.length }, noScript: true }); return null; }
            return driveJs(js.join("\n"), board).then(function (r) { runs.push(r); });
          }
          return window.IDESnippets.drive(code, board, p.inputs).then(function (r) { runs.push(r); });
        });
      });
      chain.then(function () {
        if (mine !== run) return;
        // What it printed, and the error: the first board that went wrong, else the first.
        var shown = runs.filter(function (r) { return r.error; })[0] || runs[0];
        output(shown.text, (many && shown.error ? "Board " + (runs.indexOf(shown) + 1) + ": " : "") + shown.error);
        // A robot program usually prints nothing: no empty Output box then.
        screen.hidden = !shown.text && !shown.error;
        var longest = Math.max.apply(null, runs.map(function (r) { return r.trace ? r.trace.events.length : 0; }));
        var pace = Math.max(40, Math.min(320, Math.floor(9000 / Math.max(1, longest))));
        var i = 0;
        (function play() {
          if (mine !== run) return;
          if (i >= longest) return finish(mine, runs);
          runs.forEach(function (r, k) {
            var e = r.trace && r.trace.events[i];
            if (!e) return;
            var v = views[k], here = e.at[0] + "," + e.at[1];
            // A bubble stays while the robot stands still, and goes when it moves on.
            if (!e.say && v.bubble && (v.bubble.style.getPropertyValue("--r") != e.at[0] || v.bubble.style.getPropertyValue("--c") != e.at[1])) v.bubble.hidden = true;
            v.place(e.at, !!e.bump);
            if (e.gem && v.gems[here]) v.gems[here].classList.add("is-got");
            if (e.light && v.lamps[here]) v.lamps[here].classList.add("is-on");
            if (e.open && v.doors[e.open[0] + "," + e.open[1]]) v.doors[e.open[0] + "," + e.open[1]].classList.add("is-open");
            if (e.key && v.keys[here]) v.keys[here].classList.add("is-got");
            if (e.coin && v.coins[here]) v.coins[here].classList.add("is-got");
            if (e.press) { v.gates.forEach(function (x) { x.classList.add("is-open"); }); v.switches.forEach(function (x) { x.classList.add("is-pressed"); }); }
            if (e.say !== undefined) v.say(e.at, e.say);
          });
          i++;
          setTimeout(play, pace);
        })();
      });
    }
    function finish(mine, runs) {
      if (mine !== run) return;
      var v = judge(p, code, runs);
      said.textContent = blankSay(v.say);
      said.className = "puzzle-say" + (v.solved ? " is-solved" : " is-not");
      if (v.solved) solvedNow();
    }

    // ------------------------------------------------ ANSWERS
    function next(mine) {
      window.IDESnippets.ask(code, answers.slice()).then(function (r) {
        if (mine !== run) return;
        output(r.text, "");
        if (r.asking !== null) return question(mine, r.asking);
        if (r.error) output(r.text, r.error);
        var v = verdict(p, at, prompts.some(function (q) { return norm(q) === norm(p.ask); }), r.error);
        said.textContent = blankSay(notes.concat([v.say]).join("  "));
        said.className = "puzzle-say" + (v.solved ? " is-solved" : " is-not");
        if (v.solved) solvedNow();
      });
    }
    /* The program is waiting at input(prompt): the prompt, and a field on
       the same line for the answer, as the console would have it. */
    function question(mine, prompt) {
      if (answers.length >= MAX_ANSWERS) {
        said.textContent = "That's " + MAX_ANSWERS + " questions, and it's still asking. Is it in a loop that never ends?";
        said.className = "puzzle-say is-not";
        return;
      }
      var line = el("span", "puzzle-ask");
      line.appendChild(document.createTextNode(prompt));
      var answer = el("input", "puzzle-answer");
      answer.type = "text";
      answer.setAttribute("autocapitalize", "off");
      answer.setAttribute("autocomplete", "off");
      answer.spellcheck = false;
      answer.setAttribute("aria-label", "Your answer");
      line.appendChild(answer);
      screen.appendChild(line);
      said.textContent = norm(prompt) === norm(p.ask) ? "Type right, left, up or down, then press Enter." : "Type an answer and press Enter.";
      said.className = "puzzle-say";
      answer.addEventListener("keydown", function (e) {
        if (e.key !== "Enter" || mine !== run) return;
        e.preventDefault();
        var a = answer.value;
        answer.disabled = true;
        var s = step(p, at, prompt, a);
        // Said once a run: a prompt with no space squashes the answer against it.
        if (s.heard && !/\s$/.test(prompt) && !notes.length) notes.push("Tip: end the question with a space, or the answer is squashed against it.");
        at = s.at;
        views[0].place(at, s.bump);
        answers.push(a);
        prompts.push(prompt);
        said.textContent = s.say;
        // The robot's move shows before the next question does.
        setTimeout(function () { if (mine === run) next(mine); }, s.say ? 700 : 300);
      });
      // Into the answer, without scrolling the slide away from the board.
      try { answer.focus({ preventScroll: true }); } catch (e) { answer.focus(); }
    }

    go.addEventListener("click", start);
    if (chartKind || matchKind) reset.textContent = "↺ Clear";
    if (orderEl || clickView) reset.textContent = "↺ Start over";
    if (traceEl) reset.hidden = true;
    reset.addEventListener("click", function () {
      if (orderEl) orderEl._reset();
      if (clickView) clickView.reset();
      if (mineFig) mineFig.hidden = true;
      if (mineTrainEl) { mineFig.hidden = false; mineTrainEl.textContent = ""; mineTrainEl.appendChild(drawTrain(p.trainStart, null, null)); trainOpEl.textContent = ""; }
      if (plug) plugView.show(plugFirst);
      if (p.templates) { p.boards = p.templates.slice(); views = drawViews(); }
      run++;
      at = p.robot;
      views.forEach(function (v) { v.reset(); });
      screen.hidden = true;
      said.textContent = "";
      said.className = "puzzle-say";
    });
    return wrap;
  }

  /* Every ```puzzle block under root, drawn. One that can't be read stays
     the code block it was, with the reason under it for the teacher. */
  function renderBlocks(root) {
    Array.prototype.forEach.call(root.querySelectorAll("pre > code.language-puzzle"), function (code) {
      var pre = code.parentNode, text = code.textContent, box;
      try { box = build(parse(text), text); }
      catch (e) {
        var why = el("p", "puzzle-broken small", "This puzzle can't be drawn: " + (e && e.message || e));
        pre.parentNode.insertBefore(why, pre.nextSibling);
        return;
      }
      pre.parentNode.replaceChild(box, pre);
    });
  }

  return { renderBlocks: renderBlocks, notes: function (text) { NOTES = String(text || ""); }, _robotKey: robotKey, _moveForm: moveForm, turtleDrawing: turtleDrawing, turtleTarget: turtleTarget, judgeDrawing: judgeDrawing, _turtleFinal: turtleFinal, _hash: hash, _scriptsOf: scriptsOf, _judgeChart: judgeChart, _judgeTable: judgeTable, _orderRuns: orderRuns,
           _judgeObjects: judgeObjects, _objectsProgram: objectsProgram, _pyText: pyText,
           _judgeData: judgeData, _dataProgram: dataProgram, _liftImports: liftImports, _judgeOutput: judgeOutput,
           _judgeCases: judgeCases, _casesProgram: casesProgram, _judgeOrder: judgeOrder, _seededShuffle: seededShuffle,
           _judgeGrid: judgeGrid, _gridProgram: gridProgram, _judgeTrain: judgeTrain, _trainProgram: trainProgram, _judgeLights: judgeLights, _lightsProgram: lightsProgram, _judgeConveyor: judgeConveyor, _conveyorProgram: conveyorProgram, _judgeLaunch: judgeLaunch, _flight: flight, _judgeTrace: judgeTrace, _traceProgram: traceProgram, _sameTyped: sameTyped,
           _judgePage: judgePage, _sqlProgram: sqlProgram, _parse: parse, _step: step, _distance: distance, _verdict: verdict,
           _judge: judge, _codeLines: codeLines,
           _judgeHome: judgeHome, _bitRounds: bitRounds, _plugs: PLUGS, _jsRobotWorkerSrc: jsRobotWorker.toString(), _plugProgram: plugProgram, _plugAnswer: plugAnswer, _drawRandom: drawRandom, _robotBoards: robotBoards, _conveyorCrates: conveyorCrates };
})();
