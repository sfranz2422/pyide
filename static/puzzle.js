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

  /* One board's rows -> the board, or throws saying what's wrong with it. */
  function board(rows, n, many) {
    var b = { grid: rows, robot: null, gems: [] }, at = many ? "Board " + n + " " : "The board ";
    var cols = rows[0].length;
    rows.forEach(function (row, r) {
      if (row.length !== cols) throw new Error((many ? "Board " + n + ", row " : "Row ") + (r + 1) + " has " + row.length + " squares, not " + cols + ".");
      row.forEach(function (cell, c) {
        var k = cell.toUpperCase();
        if (k === "R") { if (b.robot) throw new Error(at + "has two robots."); b.robot = [r, c]; }
        else if (k === "G") b.gems.push([r, c]);
        else if (k !== "#" && k !== ".") throw new Error("“" + cell + "” isn't a square: use R, G, # or .");
        row[c] = k;
      });
    });
    if (!b.robot) throw new Error(at + "has no robot (R).");
    if (!b.gems.length) throw new Error(at + "has no gem (G).");
    b.rows = rows.length;
    b.cols = cols;
    return b;
  }

  /* The block's text -> the puzzle, or throws saying what's wrong with it. */
  function parse(text) {
    var p = { ask: null, start: [], boards: [], maxLines: 0 }, rows = [], groups = [];
    String(text || "").split("\n").forEach(function (line) {
      var m;
      if ((m = /^\s*ask:\s?(.*)$/i.exec(line))) { p.ask = m[1].trim(); return; }
      if ((m = /^\s*max\s+lines:\s*(\d+)\s*$/i.exec(line))) { p.maxLines = +m[1]; return; }
      // code: keeps its indentation after "code: ", as a tests block's does.
      if ((m = /^\s*code:\s?(.*)$/i.exec(line))) { p.start.push(m[1].replace(/\s+$/, "")); return; }
      // A blank line ends a board: the next rows are another.
      if (!line.trim()) { if (rows.length) { groups.push(rows); rows = []; } return; }
      rows.push(line.trim().split(/\s+/));
    });
    if (rows.length) groups.push(rows);
    if (!groups.length) throw new Error("A puzzle needs a board: rows of R, G, # and .");
    groups.forEach(function (g, i) { p.boards.push(board(g, i + 1, groups.length > 1)); });
    if (p.ask !== null) {
      if (!p.ask) throw new Error("ask: needs the question the robot answers to.");
      if (p.boards.length > 1) throw new Error("A puzzle with ask: has one board.");
      if (p.boards[0].gems.length > 1) throw new Error("A puzzle with ask: has one gem.");
    }
    // The first board's, for the answers kind (one board) and the node tests.
    var b = p.boards[0];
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

  /* COMMANDS: what a finished run means. `runs`, one per board, are what
     snippets.js drive resolved: {error, trace: {events, left}}. */
  function judge(p, code, runs) {
    var many = p.boards.length > 1, says = [], solved = true;
    var n = codeLines(code);
    if (p.maxLines && n > p.maxLines) {
      solved = false;
      says.push("Your program is " + n + " lines, and this puzzle allows " + p.maxLines +
        ". A loop can do the same line again and again.");
    }
    runs.forEach(function (run, i) {
      var on = many ? "Board " + (i + 1) + ": " : "";
      var t = run && run.trace, left = t ? t.left : p.boards[i].gems.length;
      if (run && run.error) { solved = false; says.push(on + "your program stopped with an error, so the robot stopped too. Fix the line it names."); }
      else if (!t || !t.events.length) { solved = false; says.push(on + "the robot didn't move. Tell it where to go, like robot.right()."); }
      else if (left > 0) { solved = false; says.push(on + "the program ended with " + left + " gem" + (left === 1 ? "" : "s") + " still to get."); }
    });
    var cleared = function (r) { return r && !r.error && r.trace && r.trace.events.length && r.trace.left === 0; };
    if (solved) says = [many ? "💎 Solved! The same program got every gem on every board." : "💎 Solved! The robot got every gem."];
    // Right on one board, wrong on another: a path learned by heart. Say what's wanted.
    else if (many && runs.some(cleared) && !runs.every(cleared))
      says.push("One program has to work on every board: the robot can ask about the board, like robot.is_wall(\"right\").");
    return { solved: solved, say: says.join("  ") };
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

  /* One board on the page: its squares, its gems, its robot. */
  function drawBoard(b, label) {
    var view = { el: el("div", "puzzle-board"), gems: {}, b: b };
    view.el.style.setProperty("--puzzle-cols", b.cols);
    view.el.style.setProperty("--puzzle-rows", b.rows);
    if (label) view.el.setAttribute("aria-label", label);
    b.grid.forEach(function (row, r) {
      row.forEach(function (k, c) {
        var cell = el("div", "puzzle-cell" + (k === "#" ? " is-wall" : ""));
        if (k === "G") { var g = el("span", "puzzle-gem", "💎"); view.gems[r + "," + c] = g; cell.appendChild(g); }
        else if (k === "#") cell.appendChild(el("span", "puzzle-wall", "🧱"));
        view.el.appendChild(cell);
      });
    });
    view.robot = el("div", "puzzle-robot", "🤖");
    view.robot.setAttribute("aria-label", "the robot");
    view.el.appendChild(view.robot);
    view.place = function (at, bump) {
      view.robot.style.setProperty("--r", at[0]);
      view.robot.style.setProperty("--c", at[1]);
      view.robot.classList.remove("is-bump");
      if (bump) { void view.robot.offsetWidth; view.robot.classList.add("is-bump"); }
    };
    view.reset = function () {
      view.place(b.robot);
      Object.keys(view.gems).forEach(function (k) { view.gems[k].classList.remove("is-got"); });
    };
    view.reset();
    return view;
  }

  function build(p, source) {
    var key = "pyide-puzzle:" + location.pathname + ":" + hash(String(source).trim());
    var robotKind = p.ask === null;
    var wrap = el("div", "puzzle" + (robotKind ? " puzzle-commands" : ""));
    wrap.setAttribute("data-puzzle", "");
    if (load(key + ":solved")) wrap.setAttribute("data-solved", "");

    var boardsEl = el("div", "puzzle-boards");
    var many = p.boards.length > 1;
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
    var area = el("textarea", "try-code puzzle-code");
    area.spellcheck = false;
    area.setAttribute("autocapitalize", "off");
    area.setAttribute("autocomplete", "off");
    area.setAttribute("aria-label", "Your program");
    area.placeholder = robotKind ? "robot.right()" : "Write your program here";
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
      screen.appendChild(el("span", "try-out-head", "Output:\n"));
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
      if (!S || !(robotKind ? S.drive : S.ask)) { screen.textContent = "Python can't run on this page."; return; }
      screen.textContent = "Starting Python… the first time takes a few seconds.";
      if (robotKind) drive(run);
      else { answers = []; prompts = []; notes = []; at = p.robot; next(run); }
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
          return window.IDESnippets.drive(code, { grid: b.grid, at: b.robot }).then(function (r) { runs.push(r); });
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
            views[k].place(e.at, !!e.bump);
            if (e.gem && views[k].gems[e.at[0] + "," + e.at[1]]) views[k].gems[e.at[0] + "," + e.at[1]].classList.add("is-got");
          });
          i++;
          setTimeout(play, pace);
        })();
      });
    }
    function finish(mine, runs) {
      if (mine !== run) return;
      var v = judge(p, code, runs);
      said.textContent = v.say;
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
        said.textContent = notes.concat([v.say]).join("  ");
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
    reset.addEventListener("click", function () {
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

  return { renderBlocks: renderBlocks, _parse: parse, _step: step, _distance: distance, _verdict: verdict,
           _judge: judge, _codeLines: codeLines };
})();
