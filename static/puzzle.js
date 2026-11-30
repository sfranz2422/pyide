/* A puzzle on the slide: ```puzzle (Nov 2026, the teacher's pilot of a
 * CodeCombat-style box, first in the 100 Days input() lesson).
 *
 *     ```puzzle
 *     ask: Which way?
 *     R . # G
 *     . . . .
 *     ```
 *
 * The block is a little board — R the robot, G the gem, # a wall, . floor —
 * and a box for a program. ▶ Run runs it in the snippet worker (snippets.js
 * ask), and every time the program reaches input() the student types the
 * answer, as they would in main.py: `right`, `left`, `up` or `down` moves
 * the robot one square. Solved when the program ENDS with the robot on the
 * gem — so the number of input() lines is the puzzle, which is the point
 * of the lesson it was made for (one input() asks one question; the program
 * waits, then goes on).
 *
 * The robot listens only to the block's `ask:` question (compared without
 * the spaces round it or capitals), so a program that asks something else
 * is told so, and one whose prompt has no space after it is told its answer
 * will be squashed against the question — the two things the lesson's
 * prompt slides said. `code:` lines are what the box starts with.
 *
 * HOW IT WAITS: the worker can't pause Python for an answer, so each answer
 * runs the program again from the top with the answers so far, and the
 * first question past them ends the run with its prompt (snippet_worker.js
 * ASKING). That's right for the programs this is for — prints and input()s,
 * the same every time — and would replay a `random` differently each run.
 *
 * Practice: nothing is posted or graded. With `locked: yes` an unsolved
 * puzzle holds its slide (notes.js UNSOLVED), and solving it sends the
 * "ide-checks" event every other hold sends. Solved, and what was typed,
 * are kept in this browser, as a Try It box's code is.
 */
window.IDEPuzzle = window.IDEPuzzle || (function () {
  "use strict";

  var DIRS = {
    right: [0, 1], r: [0, 1], left: [0, -1], l: [0, -1],
    up: [-1, 0], u: [-1, 0], down: [1, 0], d: [1, 0]
  };
  var MAX_ANSWERS = 40;   // a program that asks forever (a loop) stops here

  /* The block's text -> the puzzle, or throws saying what's wrong with it. */
  function parse(text) {
    var p = { ask: "Which way?", start: [], grid: [], robot: null, gem: null };
    String(text || "").split("\n").forEach(function (line) {
      var m;
      if ((m = /^\s*ask:\s?(.*)$/i.exec(line))) { p.ask = m[1].trim(); return; }
      // code: keeps its indentation after "code: ", as a tests block's does.
      if ((m = /^\s*code:\s?(.*)$/i.exec(line))) { p.start.push(m[1].replace(/\s+$/, "")); return; }
      if (!line.trim()) return;
      p.grid.push(line.trim().split(/\s+/));
    });
    if (!p.grid.length) throw new Error("A puzzle needs a board: rows of R, G, # and .");
    var cols = p.grid[0].length;
    p.grid.forEach(function (row, r) {
      if (row.length !== cols) throw new Error("Row " + (r + 1) + " of the board has " + row.length + " squares, not " + cols + ".");
      row.forEach(function (cell, c) {
        var k = cell.toUpperCase();
        if (k === "R") { if (p.robot) throw new Error("The board has two robots."); p.robot = [r, c]; }
        else if (k === "G") { if (p.gem) throw new Error("The board has two gems."); p.gem = [r, c]; }
        else if (k !== "#" && k !== ".") throw new Error("“" + cell + "” isn't a square: use R, G, # or .");
        row[c] = k;
      });
    });
    if (!p.robot) throw new Error("The board has no robot (R).");
    if (!p.gem) throw new Error("The board has no gem (G).");
    p.rows = p.grid.length;
    p.cols = cols;
    return p;
  }

  function norm(s) { return String(s || "").trim().replace(/\s+/g, " ").toLowerCase(); }

  /* One answer to one question: where the robot ends up and what it says.
     `heard` false when the question wasn't the puzzle's (the robot didn't
     listen); a word it doesn't know, a wall and the edge leave it put. */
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

  /* What a run that ENDED means: solved, or what to do about it. */
  function verdict(p, at, asked, error) {
    if (error) return { solved: false, say: "Your program stopped with an error, so the robot stopped too. Fix the line it names and press ▶ Run again." };
    if (at[0] === p.gem[0] && at[1] === p.gem[1]) return { solved: true, say: "💎 Solved! Your program asked, waited for each answer, and the robot got the gem." };
    if (!asked) return { solved: false, say: "Your program never asked the robot anything. Ask with input(\"" + p.ask + " \")." };
    var n = distance(p, at);
    return { solved: false, say: "The program ended with the robot " + n + " step" + (n === 1 ? "" : "s") +
      " from the gem. Each input() asks ONE question, and each answer is one step. Add another input( ) line." };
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

  function build(p, source) {
    var key = "pyide-puzzle:" + location.pathname + ":" + hash(String(source).trim());
    var wrap = el("div", "puzzle");
    wrap.setAttribute("data-puzzle", "");
    if (load(key + ":solved")) wrap.setAttribute("data-solved", "");

    // The board.
    var board = el("div", "puzzle-board");
    board.style.setProperty("--puzzle-cols", p.cols);
    board.style.setProperty("--puzzle-rows", p.rows);
    p.grid.forEach(function (row) {
      row.forEach(function (k) {
        var cell = el("div", "puzzle-cell" + (k === "#" ? " is-wall" : ""));
        if (k === "G") cell.appendChild(el("span", "puzzle-gem", "💎"));
        else if (k === "#") cell.appendChild(el("span", "puzzle-wall", "🧱"));
        board.appendChild(cell);
      });
    });
    var robot = el("div", "puzzle-robot", "🤖");
    robot.setAttribute("aria-label", "the robot");
    board.appendChild(robot);
    function place(at, bump) {
      robot.style.setProperty("--r", at[0]);
      robot.style.setProperty("--c", at[1]);
      robot.classList.remove("is-bump");
      if (bump) { void robot.offsetWidth; robot.classList.add("is-bump"); }
    }
    place(p.robot);

    // The program and its run.
    var side = el("div", "puzzle-side");
    var area = el("textarea", "try-code puzzle-code");
    area.spellcheck = false;
    area.setAttribute("autocapitalize", "off");
    area.setAttribute("autocomplete", "off");
    area.setAttribute("aria-label", "Your program");
    area.placeholder = "Write your program here";
    var saved = load(key);
    area.value = saved !== null ? saved : (p.start.length ? p.start.join("\n") + "\n" : "");
    function fit() { area.rows = Math.max(3, Math.min(14, area.value.split("\n").length + 1)); }
    fit();
    area.addEventListener("input", function () { keep(key, area.value); fit(); });
    /* Paste and drop are ALLOWED here, unlike a Try It box (the teacher,
       Nov 2026: "lets allow copy and paste in the puzzle input boxes"): the
       puzzle is working out how many questions to ask, not typing a line,
       and copying a finished input() line down is how anyone would do it. */
    area.addEventListener("keydown", function (e) {
      if (e.key === "Tab" && !e.shiftKey) {
        e.preventDefault();
        var a = area.selectionStart, b = area.selectionEnd;
        area.value = area.value.slice(0, a) + "    " + area.value.slice(b);
        area.selectionStart = area.selectionEnd = a + 4;
        keep(key, area.value);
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
    wrap.appendChild(board);
    wrap.appendChild(side);
    wrap.appendChild(done);

    /* One run of the program, from the top, answer by answer. `run` is a
       number per press: an answer typed into an old run's question (they
       pressed Run again) is dropped, not added to the new run's. */
    var run = 0, at = p.robot, answers = [], prompts = [], code = "", notes = [];
    function start() {
      run++;
      code = area.value;
      answers = []; prompts = []; notes = []; at = p.robot;
      place(at);
      said.textContent = "";
      // "Solved" from an earlier visit: this run says for itself.
      done.textContent = "";
      screen.hidden = false;
      screen.textContent = window.IDESnippets && window.IDESnippets.ask ? "Starting Python… the first time takes a few seconds." : "Python can't run on this page.";
      if (window.IDESnippets && window.IDESnippets.ask) next(run);
    }
    function next(mine) {
      window.IDESnippets.ask(code, answers.slice()).then(function (r) {
        if (mine !== run) return;
        screen.textContent = "";
        screen.appendChild(el("span", "try-out-head", "Output:\n"));
        screen.appendChild(document.createTextNode(r.text));
        if (r.asking !== null) return question(mine, r.text, r.asking);
        if (r.error) screen.appendChild(el("span", "try-out-err", (r.text && !/\n$/.test(r.text) ? "\n" : "") + r.error));
        var v = verdict(p, at, prompts.some(function (q) { return norm(q) === norm(p.ask); }), r.error);
        said.textContent = notes.concat([v.say]).join("  ");
        said.className = "puzzle-say" + (v.solved ? " is-solved" : " is-not");
        if (v.solved) {
          keep(key + ":solved", "1");
          if (!wrap.hasAttribute("data-solved")) { wrap.setAttribute("data-solved", ""); announce(wrap); }
        }
      });
    }
    /* The program is waiting at input(prompt): the prompt, and a field on
       the same line for the answer, as the console would have it. */
    function question(mine, text, prompt) {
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
        place(at, s.bump);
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
      place(at);
      screen.hidden = true;
      said.textContent = "";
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

  return { renderBlocks: renderBlocks, _parse: parse, _step: step, _distance: distance, _verdict: verdict };
})();
