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
                  "light_on", "open", "say", "is_door", "on_lamp"];
  // JavaScript's names for the same (`lang: js`): robot.isWall("right").
  var JS_NAMES = { is_wall: "isWall", sees_gem: "seesGem", gems_left: "gemsLeft", light_on: "lightOn", is_door: "isDoor", on_lamp: "onLamp" };
  var JS_LIMIT_MS = 3000;   // a JavaScript run still going after this is ended
  var MATCHES = ["page", "php", "sql", "objects", "data", "output", "cases", "order", "grid", "trace", "train", "lights", "conveyor", "launch"];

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
    if (!built.length) return no("Click the lines to build the program, in order.");
    var bad = built.filter(function (b) { return b.extra; })[0];
    if (bad) return no("“" + bad.text + "” isn't part of this program: take it out (✕).");
    for (var i = 0; i < Math.min(built.length, want.length); i++) {
      // Lines carry their own indents unless `indent: yes`: two with the same
      // words at different depths swapped are still in the wrong place.
      if (built[i].text !== want[i].text || (!p.indent && built[i].indent !== want[i].indent))
        return no("Line " + (i + 1) + ", “" + built[i].text + "”, is in the wrong place.");
      if (p.indent && built[i].indent !== want[i].indent)
        return no("Line " + (i + 1) + " needs " + (built[i].indent < want[i].indent ? "more indent: it belongs inside the line above it" : "less indent: it doesn't belong inside the line above it") + " (◀ ▶).");
    }
    if (built.length < want.length) return no("Your program needs " + (want.length - built.length) + " more line" + (want.length - built.length === 1 ? "" : "s") + ".");
    return { solved: true, say: "🧩 Solved! Every line is in its place." };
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
      var lamps = {}, lit = {}, doors = {};
      grid.forEach(function (row, r) { row.forEach(function (k, c) {
        if (k === "G") gems[r + "," + c] = true;
        if (k === "L") lamps[r + "," + c] = true;
        if (k === "D") doors[r + "," + c] = true;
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
        return doors[r + "," + c] ? "door" : "";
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
          var got = !!gems[r + "," + c];
          delete gems[r + "," + c];
          events.push({ at: [r, c], gem: got });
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
        isWall: function (w) { allow("isWall"); var dd = way(w), f = free(at[0] + dd[0], at[1] + dd[1]); return f === "wall" || f === "edge"; },
        isDoor: function (w) { allow("isDoor"); var dd = way(w); return !!doors[(at[0] + dd[0]) + "," + (at[1] + dd[1])]; },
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
          else events.push({ at: at.slice(), bump: "nodoor" });
        },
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
      postMessage({ text: logs.join("\n") + (logs.length ? "\n" : ""), error: error, trace: { events: events, left: left(), dark: dark(), end: at.slice() } });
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
    var out = [], re = /<script\b[^>]*>([\s\S]*?)<\/script\s*>/gi, m;
    while ((m = re.exec(String(page || "")))) out.push(m[1]);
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

  /* One board's rows -> the board, or throws saying what's wrong with it. */
  function board(rows, n, many) {
    var b = { grid: rows, robot: null, gems: [], lamps: [], doors: [], flag: null }, at = many ? "Board " + n + " " : "The board ";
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
        else if (k !== "#" && k !== ".") throw new Error("“" + cell + "” isn't a square: use R, G, L (a lamp), D (a door), F (the flag), # or .");
        row[c] = k;
      });
    });
    if (!b.robot) throw new Error(at + "has no robot (R).");
    if (!b.gems.length && !b.lamps.length && !b.flag) throw new Error(at + "has nothing to do: add a gem (G), a lamp (L) or the flag (F).");
    b.rows = rows.length;
    b.cols = cols;
    return b;
  }

  /* The block's text -> the puzzle, or throws saying what's wrong with it. */
  function parse(text) {
    var p = { ask: null, start: [], boards: [], maxLines: 0, only: null, lang: "python", chart: null, target: null, match: null, anyOrder: false },
        rows = [], groups = [], targetText = null, section = null, sections = {};
    String(text || "").split("\n").forEach(function (line) {
      var m;
      /* A match puzzle's sections: `setup:` or `target:` alone on a line,
         and every line after it, as it is, until the next one or the end.
         So they come last, after the `code:` lines. */
      if (section) {
        if ((m = /^\s*(setup|target|extra):\s*$/i.exec(line))) { section = m[1].toLowerCase(); sections[section] = sections[section] || []; return; }
        sections[section].push(line);
        return;
      }
      // match: page|php|sql — make the page (or the query's result) match the target.
      if ((m = /^\s*match:\s*(\S+)\s*$/i.exec(line))) {
        p.match = m[1].toLowerCase();
        if (MATCHES.indexOf(p.match) < 0) throw new Error("match: is page, php, sql, objects, data, output, cases, order, grid, trace, train, lights, conveyor or launch, not “" + m[1] + "”.");
        return;
      }
      if (p.match && (m = /^\s*(setup|target|extra):\s*$/i.exec(line))) { section = m[1].toLowerCase(); sections[section] = []; return; }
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
      /* define: stair — a function the program has to make and use: the
         robot's new move (functions lessons; Dec 2026, the teacher). */
      if ((m = /^\s*define:\s*(.*)$/i.exec(line))) {
        p.define = m[1].split(/[\s,]+/).filter(Boolean).map(function (n) { return n.replace(/\(\)$/, ""); });
        p.define.forEach(function (n) { if (!/^[A-Za-z_]\w*$/.test(n)) throw new Error("“" + n + "” in define: isn't a name a function can have."); });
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
    if ((p.match || p.chart) && p.define) throw new Error("define: is for a robot puzzle: the robot's new move.");
    if ((p.match || p.chart) && p.says !== undefined) throw new Error("says: is for a robot puzzle: what the robot has to say.");
    if (!p.match && p.inputs && (p.chart || p.ask !== null || p.lang === "js"))
      throw new Error("input: answers a Python program's input() — in a robot puzzle driven by commands, an output puzzle or an order puzzle.");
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
        p.crates = sections.target.filter(function (l) { return l.trim() && !/^\s*#/.test(l); }).map(function (l) {
          var m2 = /^(.*?)\s*->\s*(\S.*)$/.exec(l);
          if (!m2) throw new Error("“" + l.trim() + "” needs the crate's values, then -> and its bin, like: red, 3 -> left");
          var vals = answersOf(m2[1]).map(function (v) { return /^-?\d+(\.\d+)?$/.test(v) ? +v : v; });
          if (vals.length !== p.fields.length) throw new Error("“" + l.trim() + "” has " + vals.length + " value" + (vals.length === 1 ? "" : "s") + ", and fields: names " + p.fields.length + ".");
          return { vals: vals, bin: m2[2].trim().replace(/^(["'])(.*)\1$/, "$2") };
        });
        if (p.crates.length < 2) throw new Error("A conveyor's target: is at least two crates, one a line.");
        p.bins = [];
        p.crates.forEach(function (c) { if (p.bins.indexOf(c.bin) < 0) p.bins.push(c.bin); });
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
      if (p.match === "order") {
        if (sections.setup) throw new Error("setup: is for a SQL puzzle.");
        p.target = orderLines(sections.target);
        p.extra = orderLines(sections.extra || []);
        if (p.target.length < 2) throw new Error("An order puzzle's target: is the program, at least two lines.");
        return p;
      }
      if (sections.extra) throw new Error("extra: is for an order puzzle (match: order).");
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
    if (p.ask !== null) {
      if (!p.ask) throw new Error("ask: needs the question the robot answers to.");
      if (p.boards.length > 1) throw new Error("A puzzle with ask: has one board.");
      if (p.boards[0].gems.length !== 1) throw new Error("A puzzle with ask: has one gem.");
      if (p.boards[0].lamps.length || p.boards[0].doors.length || p.boards[0].flag) throw new Error("A puzzle with ask: has a gem to reach, not lamps, doors or a flag: those need robot commands.");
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
    var made = lang === "js"
      ? new RegExp("\\bfunction\\s+" + name + "\\s*\\(|\\b" + name + "\\s*=\\s*(function\\b|\\([^)]*\\)\\s*=>|\\w+\\s*=>)").test(text)
      : new RegExp("^\\s*def\\s+" + name + "\\s*\\(", "m").test(text);
    var calls = (text.match(new RegExp("\\b" + name + "\\s*\\(", "g")) || []).length;
    var declared = (text.match(new RegExp(lang === "js" ? "\\bfunction\\s+" + name + "\\s*\\(" : "\\bdef\\s+" + name + "\\s*\\(", "g")) || []).length;
    return { made: made, used: calls - declared > 0 };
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
      if (!d.made) { solved = false; says.push("This puzzle wants a new move: teach the robot " + name + "() with " + made + ", then use it."); }
      else if (!d.used) { solved = false; says.push("You made " + name + "(), but never used it: call " + name + "() to make the robot do it."); }
    });
    // A page's lines are its scripts' lines: the HTML round them is never counted.
    var n = codeLines(p.lang === "js" ? scriptsOf(code).join("\n") : code);
    if (p.maxLines && n > p.maxLines) {
      solved = false;
      says.push("Your program is " + n + " lines, and this puzzle allows " + p.maxLines +
        ". A loop can do the same line again and again.");
    }
    runs.forEach(function (run, i) {
      var on = many ? "Board " + (i + 1) + ": " : "";
      var t = run && run.trace, b = p.boards[i], left = t ? t.left : b.gems.length;
      var dark = t ? (t.dark || 0) : b.lamps.length, offFlag = b.flag && !(t && t.end && t.end[0] === b.flag[0] && t.end[1] === b.flag[1]);
      if (run && run.noScript) { solved = false; says.push(on + "nothing ran: a page runs only the JavaScript inside <script> and </script>."); }
      else if (run && run.error) { solved = false; says.push(on + "your program stopped with an error, so the robot stopped too. Fix the line it names."); }
      else if (!t || !t.events.length) { solved = false; says.push(on + "the robot didn't move. Tell it where to go, like robot.right()."); }
      else {
        var todo = [];
        if (left > 0) todo.push(left + " gem" + (left === 1 ? "" : "s") + " still to get");
        if (dark > 0) todo.push(dark + " lamp" + (dark === 1 ? "" : "s") + " still off (stand on it: robot." + (p.lang === "js" ? "lightOn" : "light_on") + "())");
        if (offFlag) todo.push("the robot not on the flag 🏁");
        if (todo.length) { solved = false; says.push(on + "the program ended with " + todo.join(", and ") + "."); }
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
      return r && !r.error && t && t.events.length && t.left === 0 && !(t.dark || 0)
        && (!b.flag || (t.end && t.end[0] === b.flag[0] && t.end[1] === b.flag[1]));
    };
    // One board: no "Board 1: " in front, so the sentence starts with a capital.
    says = says.map(function (t) { return t.charAt(0).toUpperCase() + t.slice(1); });
    if (solved) {
      var all = p.boards.reduce(function (a, b) { return { g: a.g + b.gems.length, l: a.l + b.lamps.length, f: a.f || !!b.flag }; }, { g: 0, l: 0, f: false });
      var done = [];
      if (all.g) done.push("got every gem");
      if (all.l) done.push("switched on every lamp");
      if (all.f) done.push("finished on the flag");
      if (p.says !== undefined) done.push("said “" + p.says + "”");
      var icon = all.g ? "💎" : all.l ? "💡" : "🏁";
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
  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined) n.textContent = text;
    return n;
  }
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

  /* One board on the page: its squares, its gems, its robot. */
  function drawBoard(b, label) {
    var view = { el: el("div", "puzzle-board"), gems: {}, lamps: {}, doors: {}, b: b };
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
        view.el.appendChild(cell);
      });
    });
    view.robot = el("div", "puzzle-robot", "🤖");
    view.robot.setAttribute("aria-label", "the robot");
    view.el.appendChild(view.robot);
    // What robot.say() said: a bubble over the robot, until it moves on.
    view.bubble = el("div", "puzzle-bubble");
    view.bubble.hidden = true;
    view.el.appendChild(view.bubble);
    view.say = function (at, text) {
      view.bubble.textContent = text;
      view.bubble.style.setProperty("--r", at[0]);
      view.bubble.style.setProperty("--c", at[1]);
      view.bubble.classList.toggle("is-below", at[0] === 0);
      // The board clips what's outside it: near the right edge, the bubble opens to the left.
      view.bubble.classList.toggle("is-left", at[1] >= b.cols / 2);
      view.bubble.hidden = false;
    };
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
      view.bubble.hidden = true;
    };
    view.reset();
    return view;
  }

  function build(p, source) {
    var key = "pyide-puzzle:" + location.pathname + ":" + hash(String(source).trim());
    var matchKind = p.match, chartKind = !!p.chart, robotKind = p.ask === null && !chartKind && !matchKind;
    var wrap = el("div", "puzzle" + (robotKind ? " puzzle-commands" : "") + (chartKind ? " puzzle-chart" : "") + (matchKind ? " puzzle-match puzzle-match-" + matchKind : ""));
    wrap.setAttribute("data-puzzle", "");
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
    if (matchKind === "order") {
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
      orderEl = el("div", "puzzle-order");
      var poolCol = el("div", "puzzle-order-col"), builtCol = el("div", "puzzle-order-col");
      poolCol.appendChild(el("div", "puzzle-order-head", "Lines to use"));
      builtCol.appendChild(el("div", "puzzle-order-head", "Your program"));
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
          line.title = "Add this line to your program";
          line.addEventListener("click", function () {
            orderState.pool.splice(n, 1);
            orderState.built.push({ id: id, indent: p.indent ? 0 : x.indent });
            drawOrder(); saveOrder();
          });
          poolList.appendChild(line);
        });
        if (!orderState.pool.length) poolList.appendChild(el("p", "dim small", "Every line is used."));
        orderState.built.forEach(function (b, n) {
          var x = byId[b.id], row = el("div", "puzzle-order-row");
          var code = el("code", "puzzle-order-code", x.text);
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
        if (!orderState.built.length) builtList.appendChild(el("p", "dim small", "Click a line in “Lines to use” to start."));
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
    var views = p.boards.map(function (b, i) {
      var v = drawBoard(b, many ? "Board " + (i + 1) : "");
      if (many) {
        var fig = el("figure", "puzzle-fig");
        fig.appendChild(v.el);
        fig.appendChild(el("figcaption", "puzzle-cap", "Board " + (i + 1)));
        boardsEl.appendChild(fig);
      } else boardsEl.appendChild(v.el);
      return v;
    });

    // The program and its run.
    var side = el("div", "puzzle-side");
    if (robotKind && p.maxLines) side.appendChild(el("p", "puzzle-limit", "At most " + p.maxLines + " line" + (p.maxLines === 1 ? "" : "s") + " of code."));
    // define: — the new move it wants, said before they start, not only after a run.
    if (robotKind && p.define) side.appendChild(el("p", "puzzle-limit", "Teach the robot a new move: " + p.define.map(function (n) {
      return p.lang === "js" ? "function " + n + "()" : "def " + n + "():";
    }).join(", ") + " — then use it."));
    if (robotKind && p.only) side.appendChild(el("p", "puzzle-limit", "The robot only does " + p.only.map(function (c) { return "robot." + c + "()"; }).join(", ") + "."));
    var isJs = p.lang === "js";
    var area = el("textarea", "try-code puzzle-code");
    area.spellcheck = false;
    area.setAttribute("autocapitalize", "off");
    area.setAttribute("autocomplete", "off");
    area.setAttribute("aria-label", "Your program");
    area.placeholder = matchKind === "launch" ? "angle = 45\npower = 10\nlaunch(angle, power)" : matchKind === "conveyor" ? "if " + p.fields[0] + " == …:\n    send(\"" + p.bins[0] + "\")" : matchKind === "lights" ? "light(0, 0, \"yellow\")\nshow()" : matchKind === "train" ? "train.append(\"green\")" : matchKind === "grid" ? "paint(0, 0, \"red\")" : matchKind === "cases" ? "def …" : matchKind === "output" ? "print(…)" : matchKind === "data" ? p.target[0].name + " = …" : matchKind === "objects" ? "rex = Pet(…)" : matchKind === "sql" ? "SELECT …" : matchKind === "php" ? "<?php … ?>" : matchKind === "page" ? "<h1>…</h1>" : chartKind ? "plt." + p.chart + "(…)" : p.lang === "js" ? "<script>\n    robot.right();\n</script>" : robotKind ? "robot.right()" : "Write your program here";
    var saved = load(key);
    area.value = saved !== null ? saved : (p.start.length ? p.start.join("\n") + "\n" : "");
    function fit() { area.rows = Math.max(3, Math.min(14, area.value.split("\n").length + 1)); }
    fit();
    area.addEventListener("input", function () { keep(key, area.value); fit(); });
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
    var screen = el("div", "try-out puzzle-screen");
    screen.hidden = true;
    var said = el("p", "puzzle-say");
    said.setAttribute("aria-live", "polite");
    var done = el("p", "puzzle-done", wrap.hasAttribute("data-solved") ? "💎 Solved!" : "");
    if (orderEl) { side.appendChild(orderEl); area.hidden = true; go.textContent = "▶ Check"; }
    if (traceEl) { side.appendChild(traceEl); area.hidden = true; go.textContent = "▶ Check"; }
    side.appendChild(area);
    side.appendChild(bar);
    side.appendChild(screen);
    side.appendChild(said);
    wrap.appendChild(boardsEl);
    wrap.appendChild(side);
    wrap.appendChild(done);

    function solvedNow() {
      keep(key + ":solved", "1");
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
      code = area.value;
      views.forEach(function (v) { v.reset(); });
      said.textContent = "";
      said.className = "puzzle-say";
      done.textContent = "";              // "Solved" from an earlier visit: this run says for itself
      screen.hidden = false;
      var S = window.IDESnippets;
      if (mineFig) mineFig.hidden = true;
      if (matchKind === "order") { screen.hidden = true; return matchOrder(run); }
      if (matchKind === "trace") { screen.hidden = true; return matchTrace(); }
      if (matchKind === "php" && !window.PhpRuntime) { screen.textContent = "PHP can't run on this page: it runs in a PHP lesson's own editor."; return; }
      if ((matchKind === "sql" || matchKind === "objects" || matchKind === "data" || matchKind === "output" || matchKind === "cases" || matchKind === "grid" || matchKind === "train" || matchKind === "lights" || matchKind === "conveyor" || matchKind === "launch") && (!S || !S.run)) { screen.textContent = (matchKind === "sql" ? "SQL" : "Python") + " can't run on this page."; return; }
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
      // Every crate back on the belt.
      crateEls.forEach(function (ce) { ce.classList.remove("is-ok", "is-no", "is-moving"); beltEl.appendChild(ce); });
      Object.keys(binEls).forEach(function (k) { binEls[k].classList.remove("is-wrong"); });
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
      if (!built.length || built.some(function (b) { return b.extra; }) || !S || !S.run) return;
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
    if (orderEl) reset.textContent = "↺ Start over";
    if (traceEl) reset.hidden = true;
    reset.addEventListener("click", function () {
      if (orderEl) orderEl._reset();
      if (mineFig) mineFig.hidden = true;
      if (mineTrainEl) { mineFig.hidden = false; mineTrainEl.textContent = ""; mineTrainEl.appendChild(drawTrain(p.trainStart, null, null)); trainOpEl.textContent = ""; }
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

  return { renderBlocks: renderBlocks, _scriptsOf: scriptsOf, _judgeChart: judgeChart, _judgeTable: judgeTable,
           _judgeObjects: judgeObjects, _objectsProgram: objectsProgram, _pyText: pyText,
           _judgeData: judgeData, _dataProgram: dataProgram, _liftImports: liftImports, _judgeOutput: judgeOutput,
           _judgeCases: judgeCases, _casesProgram: casesProgram, _judgeOrder: judgeOrder, _seededShuffle: seededShuffle,
           _judgeGrid: judgeGrid, _gridProgram: gridProgram, _judgeTrain: judgeTrain, _trainProgram: trainProgram, _judgeLights: judgeLights, _lightsProgram: lightsProgram, _judgeConveyor: judgeConveyor, _conveyorProgram: conveyorProgram, _judgeLaunch: judgeLaunch, _flight: flight, _judgeTrace: judgeTrace, _traceProgram: traceProgram, _sameTyped: sameTyped,
           _judgePage: judgePage, _sqlProgram: sqlProgram, _parse: parse, _step: step, _distance: distance, _verdict: verdict,
           _judge: judge, _codeLines: codeLines };
})();
