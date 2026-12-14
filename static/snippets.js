/* Code in the notes that runs — the same file in PyIDE, WebIDE and FlaskIDE.
 *
 * A teacher writes, in an assignment's notes:
 *
 *     ```python run            a box of code with ▶ Run under it
 *     ```python predict        the student says what it will print, and
 *                              must get it RIGHT (buildPredict, below)
 *     ```html run              a page (WebIDE): Run shows it in a frame
 *     ```sql predict           the student types the rows the last query
 *                              gives back, and must get them RIGHT (the
 *                              same buildPredict; `# setup:` lines hold
 *                              the tables, run but not shown)
 *     ```php predict           the student types what the page shows, a
 *                              line each (tags out), and must be RIGHT;
 *                              run by PhpRuntime.snippet where php.js is
 *     ```html predict          with `# choice:` lines: the student picks
 *                              what the page will show, and must pick
 *                              RIGHT (buildPick, below); without them,
 *                              the same as ```html run
 *
 * notes.js joins the second word onto the language (language-python-run),
 * and calls renderBlocks on everything it draws, where this file is loaded.
 * Elsewhere — a class page's preview — the blocks stay code to read.
 *
 * THE CODE IS THE STUDENT'S TO CHANGE: try a different number, run it
 * again. Reset puts the teacher's version back. What's typed survives the
 * notes being drawn again (a live page redraws them when the teacher
 * types) because it's kept here by the block's original text.
 *
 * PYTHON RUNS IN A WORKER OF ITS OWN, with its own Pyodide, never the
 * page's: a snippet's variables can't leak into the student's program or
 * the other way round, and a `while True:` in a snippet is stopped after
 * TIME_LIMIT by ending the worker — the page never freezes. The first Run
 * loads Python (a few seconds); after that each run is a fresh namespace in
 * the same worker. input() can't be answered there, so it says so plainly.
 *
 * HTML RUNS IN A SANDBOXED FRAME, allow-scripts without allow-same-origin,
 * exactly as WebIDE's own preview does (runner.js says why): the snippet's
 * JavaScript runs, but it has a null origin and can't touch this page.
 */
window.IDESnippets = (function () {
  "use strict";

  var TIME_LIMIT = 10000;        // ms a Python snippet may run before it's stopped
  var LOAD_LIMIT = 60000;        // ms its imports (pandas, matplotlib…) may take to fetch first
  var OUTPUT_MAX = 20000;        // characters of output shown
  var here = document.currentScript && document.currentScript.src;
  /* A lesson downloaded for offline use (the library's Offline lessons, app.py
     "Downloading the library") is opened from disk, where Chrome refuses a
     worker from a file and a module worker from a blob; one from a data:
     address runs, Python fetched from the CDN when there's internet. That
     page sets IDE_SNIPPET_WORKER to it (assets/snippet_worker_data.js). */
  var WORKER = window.IDE_SNIPPET_WORKER ||
    (here ? here.replace(/snippets\.js(\?.*)?$/, "snippet_worker.js") : "/static/snippet_worker.js");

  var edited = {};               // original code -> what the student has made of it
  var predicted = {};            // original code -> their prediction
  /* What the page tells this file (configure): claim(code) is called when a
     prediction is right on its first try — on an assignment's page (the
     editor, the live page, a lesson) it's posted for XP; teacher puts a "Show the output" link on every predict
     box, so whoever writes or presents the notes is never held by one. */
  var page = { claim: null, teacher: false };
  var worker = null, ready = null, nextId = 1, waiting = {};

  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  }

  // ------------------------------------------------------------ the worker
  function startWorker() {
    worker = new Worker(WORKER, { type: "module" });
    ready = new Promise(function (resolve, reject) {
      worker.onmessage = function (e) {
        var d = e.data || {};
        if (d.type === "ready") return resolve();
        if (d.type === "failed") return reject(new Error(d.message));
        var job = waiting[d.id];
        if (!job) return;
        if (d.type === "started") arm(d.id, TIME_LIMIT, "Stopped: it was still running after " + TIME_LIMIT / 1000 + " seconds. Is there a loop that never ends?");
        else if (d.type === "out") job.write(d.text, d.err);
        else if (d.type === "done") {
          clearTimeout(job.timer);
          delete waiting[d.id];
          job.done(d.error || "", d.asking, d.trace, d.chart, d.drawing);
        }
      };
      worker.onerror = function () { reject(new Error("Python couldn't start.")); };
    });
    ready.catch(function () { worker = null; });
  }

  /* Ends the worker (a runaway loop, or a failed start): the next Run
     starts a new one, which loads Python again. */
  function stopWorker() {
    if (worker) worker.terminate();
    worker = null;
    Object.keys(waiting).forEach(function (id) {
      clearTimeout(waiting[id].timer);
      delete waiting[id];
    });
  }

  // A job's time limit, set again when it moves from fetching packages to running.
  function arm(id, ms, said) {
    var job = waiting[id];
    if (!job) return;
    clearTimeout(job.timer);
    job.timer = setTimeout(function () {
      stopWorker();
      job.done(said);
    }, ms);
  }

  /* ONE JOB AT A TIME. The worker sends each line printed to the job it
     started last (snippet_worker.js `current`), so two jobs at once — two
     SQL puzzles on a slide each reading their tables as they're drawn —
     had one's output arrive as the other's, and the first said "the query
     couldn't run". Until puzzles, a student's click only ever ran one. */
  var queue = Promise.resolve();
  function runPython(code, write, done, inputs, files, ask, robot, chart) {
    queue = queue.then(function () {
      return new Promise(function (next) {
        runNow(code, write, function () { next(); done.apply(null, arguments); }, inputs, files, ask, robot, chart);
      });
    });
  }

  /* TURTLE. Code that says turtle takes turtle.py with it (turtle_src.js,
     made by tools/build_pi.py), loaded the first time it's needed: 40 KB no
     other lesson should fetch. If it can't load, the run goes on and
     `import turtle` says it isn't there. */
  var turtleSrc = null;
  function turtleFor(code) {
    if (!/\bturtle\b|_pyide_turtle_new/.test(code)) return Promise.resolve(null);
    if (!turtleSrc) turtleSrc = new Promise(function (resolve) {
      if (window.IDETurtleSrc) return resolve(window.IDETurtleSrc);
      var s = document.createElement("script");
      s.src = here ? here.replace(/snippets\.js(\?.*)?$/, "turtle_src.js$1") : "/static/turtle_src.js";
      s.onload = function () { resolve(window.IDETurtleSrc || null); };
      s.onerror = function () { turtleSrc = null; resolve(null); };   // tried again next time
      document.head.appendChild(s);
    });
    return turtleSrc;
  }

  function runNow(code, write, done, inputs, files, ask, robot, chart) {
    if (!worker) startWorker();
    var id = nextId++, turtle = null;
    Promise.all([ready, turtleFor(code)]).then(function (got) {
      turtle = got[1];
      waiting[id] = { write: write, done: done, timer: null };
      /* The clock starts again when the worker says the code itself has
         started ("started", after its imports are fetched): pandas and
         matplotlib take seconds to fetch on a school Chromebook the first
         time, and that counted as the program "still running". LOAD_LIMIT
         covers the fetch, so a fetch that never ends still ends the run. */
      arm(id, LOAD_LIMIT, "Stopped: Python's packages were still loading after " + LOAD_LIMIT / 1000 + " seconds. Check the internet connection and try again.");
      worker.postMessage({ id: id, code: code, inputs: inputs || null, files: files || null, ask: !!ask, robot: robot || null, chart: !!chart, turtle: turtle });
    }, function (e) {
      done("Python couldn't load here (" + e.message + "). Check the internet connection and try again.");
    });
  }

  // ------------------------------------------------------------- one block
  function same(a, b) {
    var norm = function (t) { return String(t).replace(/\s+/g, " ").trim().toLowerCase(); };
    return norm(a) === norm(b);
  }

  function build(code, kind) {
    var original = code.textContent.replace(/\n$/, "");
    var box = el("div", "snippet snippet-" + kind);
    var area = el("textarea", "snippet-code");
    area.spellcheck = false;
    area.setAttribute("aria-label", "Code you can change and run");
    area.value = edited[original] !== undefined ? edited[original] : original;
    function fit() { area.rows = Math.max(2, Math.min(24, area.value.split("\n").length)); }
    fit();
    area.addEventListener("input", function () { edited[original] = area.value; fit(); });
    // Tab indents, as in the editor, instead of leaving the box.
    area.addEventListener("keydown", function (e) {
      if (e.key === "Tab" && !e.shiftKey) {
        e.preventDefault();
        var a = area.selectionStart, b = area.selectionEnd;
        area.value = area.value.slice(0, a) + "    " + area.value.slice(b);
        area.selectionStart = area.selectionEnd = a + 4;
        edited[original] = area.value;
      } else if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
        e.preventDefault();
        run.click();
      }
    });
    box.appendChild(area);

    var bar = el("div", "snippet-bar");
    var run = el("button", "btn btn-primary snippet-run", "▶ Run");
    run.type = "button";
    run.title = "Run this code (Ctrl+Enter)";
    var reset = el("button", "linkbtn snippet-reset", "Reset");
    reset.type = "button";
    reset.title = "Put the code back as the notes have it";
    var status = el("span", "snippet-status dim small");
    bar.appendChild(run);
    bar.appendChild(reset);
    bar.appendChild(status);
    box.appendChild(bar);

    var out = kind === "html" ? el("iframe", "snippet-frame") : el("pre", "snippet-out");
    out.hidden = true;
    if (kind === "html") {
      out.setAttribute("sandbox", "allow-scripts");
      out.setAttribute("title", "What this page looks like");
    }
    box.appendChild(out);

    reset.addEventListener("click", function () {
      area.value = original;
      delete edited[original];
      fit();
    });

    run.addEventListener("click", function () {
      if (run.disabled) return;
      if (kind === "html") {
        out.hidden = false;
        out.srcdoc = area.value;
        status.textContent = "";
        return;
      }
      var text = "";
      out.hidden = false;
      out.textContent = "";
      run.disabled = true;
      status.textContent = worker ? "Running…" : "Loading Python… the first time takes a few seconds.";
      runPython(area.value, function (chunk, err) {
        if (text.length >= OUTPUT_MAX) return;
        status.textContent = "Running…";
        text += chunk;
        var span = el("span", err ? "snippet-err" : "", chunk);
        out.appendChild(span);
      }, function (error, asking, trace, chart, drawing) {
        run.disabled = false;
        var pic = drawing && window.IDEPuzzle && window.IDEPuzzle.turtleDrawing ? window.IDEPuzzle.turtleDrawing(drawing) : null;
        var had = box.querySelector(".pz-turtle-shown");
        if (had) had.remove();
        if (pic) box.appendChild(pic);
        if (error) out.appendChild(el("span", "snippet-err", (text && !/\n$/.test(text) ? "\n" : "") + error));
        if (!text && !error && !pic) out.appendChild(el("span", "dim", "(It ran, and printed nothing.)"));
        if (!text && !error && pic) out.hidden = true;
        if (text.length >= OUTPUT_MAX) out.appendChild(el("span", "dim", "\n… (more output than fits here)"));
        status.textContent = "";
      });
    });
    return box;
  }

  // ------------------------------------------------------- a prediction
  /* ```python predict: the student types what the code will print, and
     has to get it RIGHT to see it run. The teacher's call (Nov 2026):
     predicting first is the step's whole point, and a box that ran on any
     guess was passed by typing "x" — or by pressing Enter, which ran it
     with the first line of a two-line prediction. So:

       * the guess is a box of lines; Enter is a new line, and only the
         button (or Ctrl+Enter) checks it
       * the code can't be changed until the guess is right — before, a
         student could edit the example to print("x") and predict "x"
       * a wrong guess NEVER shows the output (it would be copied): each
         line of the guess is marked ✓ or ✗, and the next hint is shown
       * right: the output, ✓, the code opens up to try changes, and the
         box is data-predicted — what `locked: yes` waits for (notes.js)

     HINTS are Python comments in the block, `# hint: ...`, one a line:
     taken out of the code shown and run, and given one more after each
     wrong guess. A comment, so the block is still plain Python and needs
     nothing new in PresMaker.

     Capitals count (S and s are different answers in a strings lesson);
     extra spaces and blank lines don't. A guess right on the FIRST try
     calls page.claim, once — XP, paid by the server once per block. How
     many tries is kept in this browser, so a reload doesn't make a fourth
     guess a first one; a page could still lie, which takes at most the
     small XP once per block (app.py, predict_xp). */
  var HINT = /^\s*#\s*hint\s*:\s*(.*)$/i;
  function splitHints(text) {
    var code = [], hints = [];
    String(text).split("\n").forEach(function (ln) {
      var m = ln.match(HINT);
      if (m) { if (m[1].trim()) hints.push(m[1].trim()); } else code.push(ln);
    });
    return { code: code.join("\n").replace(/\s+$/, ""), hints: hints };
  }
  // Output as lines to compare: spaces squeezed, blank lines gone, capitals kept.
  function outLines(text) {
    return String(text).replace(/\r/g, "").split("\n")
      .map(function (l) { return l.replace(/\s+/g, " ").trim(); })
      .filter(function (l) { return l !== ""; });
  }
  function hashOf(s) {
    var h = 5381;
    for (var i = 0; i < s.length; i++) h = ((h * 33) ^ s.charCodeAt(i)) >>> 0;
    return h.toString(36);
  }
  /* ```sql predict (Nov 2026, the Intro to Information Systems database
     unit): SQL can't be predicted by a Python block, and a pick would show
     the result in its choices. `# setup:` lines are the tables the query
     reads — run first, never shown, because the slide already shows the
     table as a table and the CREATE/INSERT lines would bury the one query
     the step is about. A block about CREATE or INSERT just leaves them in.

     It runs as Python in the same worker: SQLite in memory, a fresh
     database every run, each statement found with complete_statement (a
     semicolon inside a string isn't the end, as flask.js splits them), and
     every row a SELECT gives back printed on a line, " | " between values,
     NULL for a missing one — what the student types, the bars optional. */
  var SETUP = /^\s*#\s*setup\s*:\s?(.*)$/i;
  function splitSetup(text) {
    var setup = [], code = [];
    String(text).split("\n").forEach(function (ln) {
      var m = ln.match(SETUP);
      if (m) setup.push(m[1]); else code.push(ln);
    });
    return { setup: setup.join("\n"), code: code.join("\n").replace(/^\s+|\s+$/g, "") };
  }
  function sqlProgram(setup, code) {
    return [
      "import sqlite3 as _s, json as _j",
      "_db = _s.connect(':memory:')",
      "def _go(text, show):",
      "    buf = ''",
      "    for line in (text + '\\n').split('\\n'):",
      "        buf += line + '\\n'",
      "        if not _s.complete_statement(buf):",
      "            continue",
      "        try:",
      "            cur = _db.execute(buf)",
      "        except _s.Error as e:",
      "            raise RuntimeError('SQL said: ' + str(e)) from None",
      "        buf = ''",
      "        if show and cur.description:",
      "            for row in cur.fetchall():",
      "                print(' | '.join('NULL' if v is None else str(v) for v in row))",
      "    if buf.strip() and not all(l.strip().startswith('--') for l in buf.strip().split('\\n')):",
      "        raise RuntimeError('SQL said: a statement is missing its ; at the end')",
      "_go(_j.loads(" + JSON.stringify(JSON.stringify(setup)) + "), False)",
      "_go(_j.loads(" + JSON.stringify(JSON.stringify(code)) + "), True)"
    ].join("\n");
  }

  /* ```php predict (Nov 2026, FlaskIDE's PHP lessons): what a PHP page
     shows is HTML, so it's compared as a reader sees it — a line for each
     <br>, paragraph, heading, list item, row or div; the tags out; &amp;
     and the like turned back into what they show. A student types
     "Celeste $19.99", never "<p>Celeste $19.99</p>". */
  var ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", copy: "©", hellip: "…", mdash: "—" };
  function pageLines(html) {
    return String(html)
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<\/(p|h[1-6]|li|tr|div|ul|ol|table|section|header|footer|article|nav|main)\s*>/gi, "\n")
      .replace(/<[^>]*>/g, "")
      .replace(/&(#\d+|#x[0-9a-f]+|[a-z]+);/gi, function (m, e) {
        if (e.charAt(0) === "#") {
          return String.fromCodePoint(/^#x/i.test(e) ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10));
        }
        return ENTITIES.hasOwnProperty(e.toLowerCase()) ? ENTITIES[e.toLowerCase()] : m;
      });
  }

  // Kept here too, so a box drawn again asks nothing even where storage is refused.
  var states = {};
  function stateKey(code) { return "pyide-predict:" + location.pathname + ":" + hashOf(code); }
  function loadState(code) {
    if (states[code]) return states[code];
    var st = null;
    try { st = JSON.parse(localStorage.getItem(stateKey(code))); } catch (e) { /* none kept */ }
    return (states[code] = st && typeof st.tries === "number" ? st : { tries: 0, right: false });
  }
  function saveState(code, st) {
    states[code] = st;
    try { localStorage.setItem(stateKey(code), JSON.stringify(st)); } catch (e) { /* this visit only */ }
  }
  function tellLock(box) {
    var ev;
    try { ev = new CustomEvent("ide-checks", { bubbles: true }); }
    catch (e) { ev = document.createEvent("Event"); ev.initEvent("ide-checks", true, false); }
    box.dispatchEvent(ev);
  }

  // PresMaker (window.PM — the Mac app and the library's editor) is a
  // teacher's page without asking; its page is generated, not ours to edit.
  function teacher() { return page.teacher || !!window.PM; }

  /* A wrong guess opens the big hint card (hints.js predictCard) where the
     page has it — the editor and the class's live page — instead of the
     small list under the box: the same card the tests' hints use (the
     teacher, Nov 2026). The hints so far, each wrong guess adding one as
     before, and once they're all out and it's still wrong, Show me the
     answer. Not for the teacher (Show the output is theirs), and a page
     without hints.js (a lesson's slides) keeps the list. */
  function hintCard() {
    return !!(window.IDEHints && window.IDEHints.predictCard) && !teacher();
  }
  function openHintCard(o) {
    if (!hintCard()) return;
    window.IDEHints.predictCard(o);
  }

  /* A prediction's code in the editor's colors (Dec 2026, the teacher:
     "the predict exercises should use colored text also"), drawn by
     code_box.js as a Try It box is. The textarea stays the truth: what's
     run, Reset and the tests read and set its value, and code_box.js keeps
     CodeMirror in step (a value set here is sent as `input`). Read only
     until the prediction is right, as the textarea was: `lock` sets both.
     Where code_box.js or CodeMirror isn't on the page (a lesson's slides,
     the answer key), the plain textarea, as before. */
  function colorCode(area, mode, onRun) {
    if (!window.IDECodeBox) return null;
    var cm = null;
    try { cm = window.IDECodeBox.color(area, { mode: mode, paste: true, onCheck: onRun }); } catch (e) { cm = null; }
    if (cm) cm.getWrapperElement().classList.add("snippet-cm");
    return cm;
  }
  function lock(area, locked) {
    area.readOnly = locked;
    if (area._cm) {
      area._cm.setOption("readOnly", locked);
      area._cm.getWrapperElement().classList.toggle("is-locked", locked);
    }
  }
  function setCode(area, text) {
    area.value = text;
    area.dispatchEvent(new Event("input"));
  }

  function buildPredict(codeEl, lang) {
    var sql = lang === "sql", php = lang === "php";
    var parts = splitHints(codeEl.textContent.replace(/\n$/, ""));
    // `original` keeps a SQL block's setup lines: it is the block as the
    // server reads it (xp.predict_code), so a claim still matches.
    var original = parts.code, hints = parts.hints;
    var setup = sql ? splitSetup(original) : { setup: "", code: original };
    var shown = setup.code;
    var st = loadState(original);
    var box = el("div", "snippet snippet-" + (lang || "python") + " snippet-predict");
    // Which prediction this is, for the class's chart under it (live_class.js
    // matches the teacher's copy and the class's by it).
    box.predictCode = original;
    box.setAttribute("data-predict", "");

    var area = el("textarea", "snippet-code");
    area.spellcheck = false;
    area.value = shown;
    area.rows = Math.max(2, Math.min(24, shown.split("\n").length));
    box.appendChild(area);
    colorCode(area, sql ? "text/x-sql" : php ? "application/x-httpd-php" : "python",
      function () { if (st.right) run.click(); });

    var ask = el("label", "snippet-ask small", sql
      ? "🤔 What will it give back? Type each row on its own line."
      : php ? "🤔 What will the page show? Type each line of it."
      : "🤔 What will it print? Type every line it prints.");
    box.appendChild(ask);
    var guess = el("textarea", "field snippet-guess");
    guess.spellcheck = false;
    guess.setAttribute("aria-label", "Your prediction");
    guess.placeholder = sql ? "One line for each row, its values with spaces between"
      : php ? "One line for each line the page shows" : "One line for each line it prints";
    guess.value = predicted[original] || "";
    function fitGuess() { guess.rows = Math.max(2, Math.min(12, guess.value.split("\n").length + 1)); }
    fitGuess();
    box.appendChild(guess);

    var bar = el("div", "snippet-bar");
    var check = el("button", "btn btn-primary snippet-run", "✔ Check my prediction");
    check.type = "button";
    var run = el("button", "btn btn-primary snippet-run", "▶ Run");
    run.type = "button";
    var reset = el("button", "linkbtn snippet-reset", "Reset");
    reset.type = "button";
    var show = el("button", "linkbtn snippet-show", "Show the output");
    show.type = "button";
    show.title = "Teachers only: the output, without predicting";
    var status = el("span", "snippet-status small");
    [check, run, reset, show, status].forEach(function (b) { bar.appendChild(b); });
    box.appendChild(bar);

    var marks = el("div", "snippet-marks");
    marks.hidden = true;
    box.appendChild(marks);
    var hintList = el("ul", "snippet-hints");
    hintList.hidden = true;
    box.appendChild(hintList);
    var out = el("pre", "snippet-out");
    out.hidden = true;
    box.appendChild(out);

    function paintHints() {
      hintList.textContent = "";
      var n = Math.min(st.right ? 0 : st.tries, hints.length);
      for (var i = 0; i < n; i++) hintList.appendChild(el("li", "", "💡 " + hints[i]));
      hintList.hidden = n === 0 || hintCard();          // the card has them
    }
    var lastWant = "";
    function showCard() {
      var n = Math.min(st.tries, hints.length);
      openHintCard({
        title: "Not yet: some lines aren't right",
        why: "The lines marked ✗ under the box are the ones to fix. Capitals count; spaces don't.",
        hints: hints.slice(0, n),
        canReveal: st.tries > hints.length,
        shown: !!st.shown, answer: lastWant, answerLabel: "What it prints",
        more: hints.length > n ? "Guess again for the next hint." : "",
        onReveal: function () { st.shown = true; saveState(original, st); showCard(); }
      });
    }
    // Locked until right: the code is read only, and there is only Check.
    function paint() {
      lock(area, !st.right);
      area.title = st.right ? "Change it and run it again" : "Predict it first; then you can change it";
      guess.readOnly = st.right;
      check.hidden = st.right;
      check.disabled = !guess.value.trim();
      run.hidden = reset.hidden = !st.right;
      show.hidden = !teacher() || st.right;
      if (st.right) box.setAttribute("data-predicted", "");
      else box.removeAttribute("data-predicted");
      paintHints();
    }

    function runIt(code, then) {
      var text = "", seen = [];
      status.className = "snippet-status small dim";
      if (php) {
        // PHP runs in php.js's own worker, never the student's site.
        if (!window.PhpRuntime || !window.PhpRuntime.snippet) {
          status.textContent = "";
          then("", "PHP couldn't load here: this page has no PHP to run it with.", []);
          return;
        }
        status.textContent = "Running… the first time loads PHP, a few seconds.";
        window.PhpRuntime.snippet(code).then(function (r) {
          status.textContent = "";
          var shownText = pageLines(r && r.text || "");
          then(shownText, r && r.error || "", shownText ? [[shownText, false]] : []);
        }, function (e) {
          status.textContent = "";
          then("", "PHP couldn't load here (" + (e && e.message || e) + ").", []);
        });
        return;
      }
      status.textContent = worker ? "Running…" : "Loading Python… the first time takes a few seconds.";
      runPython(sql ? sqlProgram(setup.setup, code) : code, function (chunk, err) {
        if (text.length >= OUTPUT_MAX) return;
        text += chunk;
        seen.push([chunk, err]);
      }, function (error) {
        status.textContent = "";
        then(text, error, seen);
      });
    }
    function showOut(seen, error) {
      // The SQL program's own line number means nothing to a student.
      if (sql && error) error = String(error).replace(/^Line \d+: RuntimeError: /, "");
      out.textContent = "";
      seen.forEach(function (s) { out.appendChild(el("span", s[1] ? "snippet-err" : "", s[0])); });
      if (error) out.appendChild(el("span", "snippet-err", "\n" + error));
      if (!seen.length && !error) out.appendChild(el("span", "dim", "(It ran, and printed nothing.)"));
      out.hidden = false;
    }
    // A row is read as its values: " | " between them is how a result is
    // shown, and typing it or not is the same answer.
    function rowLines(t) {
      return outLines(sql ? String(t).replace(/\|/g, " ") : t);
    }
    function markLines(want, got) {
      marks.textContent = "";
      var n = Math.max(want.length, got.length);
      for (var i = 0; i < n; i++) {
        var ok = i < got.length && got[i] === want[i];
        var row = el("div", "snippet-mark " + (ok ? "is-right" : "is-wrong"));
        row.appendChild(el("span", "snippet-mark-sign", ok ? "✓" : "✗"));
        row.appendChild(el("code", "", i < got.length ? got[i] : "(a line is missing here)"));
        marks.appendChild(row);
      }
      if (got.length > want.length) marks.appendChild(el("div", "dim small", "It prints fewer lines than that."));
      marks.hidden = false;
    }

    guess.addEventListener("input", function () { predicted[original] = guess.value; fitGuess(); paint(); });
    guess.addEventListener("keydown", function (e) {
      // Enter is a new line: a prediction is often more than one.
      if ((e.ctrlKey || e.metaKey) && e.key === "Enter") { e.preventDefault(); check.click(); }
    });
    area.addEventListener("keydown", function (e) {
      if (st.right && (e.ctrlKey || e.metaKey) && e.key === "Enter") { e.preventDefault(); run.click(); }
    });

    check.addEventListener("click", function () {
      if (check.disabled || st.right) return;
      check.disabled = true;
      runIt(shown, function (text, error, seen) {
        check.disabled = false;
        if (/^(Python|PHP) couldn't load|^Stopped:/.test(error || "")) {
          // Not their guess's fault: no try counted.
          status.className = "snippet-status small is-wrong";
          status.textContent = error;
          return;
        }
        if (error) {
          // An example that stops with an error has nothing fair to
          // predict; never hold a student on the teacher's mistake.
          st.right = true;
          saveState(original, st);
          showOut(seen, error);
          status.className = "snippet-status small dim";
          status.textContent = "This example stops with an error. Look at what it says.";
          paint();
          tellLock(box);
          return;
        }
        var want = rowLines(text), got = rowLines(guess.value);
        var right = want.length === got.length && want.every(function (l, i) { return l === got[i]; });
        var first = st.tries === 0;
        st.tries += 1;
        // A live lesson charts the class's first guesses (live_class.js).
        if (first && page.onGuess) { try { page.onGuess(original, guess.value, right); } catch (e) { /* a bonus */ } }
        if (right) {
          st.right = true;
          saveState(original, st);
          marks.hidden = true;
          showOut(seen, "");
          status.className = "snippet-status small is-right";
          status.textContent = first ? "✓ Right on the first try!" : "✓ Right!";
          paint();
          tellLock(box);
          // The big card says so too, as a passing check does (the teacher, Nov 2026).
          openHintCard({ pass: true, title: first ? "Right on the first try!" : "Right!",
                         why: "That's exactly what it prints." });
          if (first && page.claim) { try { page.claim(original); } catch (e) { /* XP is a bonus */ } }
          return;
        }
        saveState(original, st);
        markLines(want, got);
        status.className = "snippet-status small is-wrong";
        status.textContent = "Not yet. Fix the lines marked ✗ and check again.";
        paint();
        lastWant = String(text).replace(/\s+$/, "");
        showCard();
      });
    });

    run.addEventListener("click", function () {
      if (!st.right) return;
      run.disabled = true;
      runIt(area.value, function (text, error, seen) { run.disabled = false; showOut(seen, error); });
    });
    reset.addEventListener("click", function () { setCode(area, shown); });
    show.addEventListener("click", function () {
      runIt(shown, function (text, error, seen) { showOut(seen, error); });
    });

    if (st.right) {
      // Shown again after it was right: the output's back, nothing to redo.
      status.className = "snippet-status small is-right";
      status.textContent = "✓ You predicted this one.";
    }
    paint();
    return box;
  }

  // ------------------------------------------------ an HTML prediction
  /* ```html predict with `# choice:` lines (Nov 2026): a page can't be
     predicted by typing what it prints, so the student PICKS what it will
     show from the teacher's choices, and must pick right to go on — the
     same rules as buildPredict: a wrong pick is marked ✗ and the next
     `# hint:` comes out, the answer is never shown, the code is read only
     until it's right, then the page itself appears (that's the reveal) and
     the box is data-predicted for `locked: yes`. First try right claims XP.

         ```html predict
         <input type="checkbox"> Gravy
         # choice: a box you can tick, next to Gravy
         # choice: a round button next to Gravy
         # answer: a box you can tick, next to Gravy
         # hint: checkbox: think of a to-do list
         ```

     `# answer:` names one of the choices (added to them if it isn't). The
     lines are taken out of the code shown and rendered, as hints are, and
     xp.py pick_code reads a block alike (or no claim would ever match).
     A ```html predict block with no choices is the plain ```html run box
     it always was, so older notes don't change.

     `# show: page` (Nov 2026, Intro to Information Systems): the PAGE is
     shown from the start, in place of the code, and the student picks
     what it shows. Those lessons ask about a screen ("an app that solves
     no real need"), not about tags, and a class that has never read HTML
     was being asked to read <h3> and <button> to get to the question. The
     same rules otherwise: right to go on, hints, XP on the first try. It is
     taken out like the other lines, so the block's key (and a student's
     saved state, and xp.py's claim) is the same with it or without.

     `# ask: What is wrong with these buttons?` (Nov 2026, the teacher's
     catch) is the question the box asks, in place of "Which one is this?".
     Without it, a shown page made every pick "describe what you see":
     picks written to be predicted from the tags ("two buttons that both
     say OK") were answered by looking, and the real question — what's
     wrong with it, is it UI or UX — was never asked. Taken out like the
     others, so it doesn't move the key either. */
  var PICK_LINE = /^\s*#\s*(choice|answer|hint|show|ask)\s*:\s*(.*)$/i;
  function splitPick(text) {
    var code = [], choices = [], hints = [], answer = "", show = false, ask = "";
    String(text).split("\n").forEach(function (ln) {
      var m = ln.match(PICK_LINE);
      if (!m) { code.push(ln); return; }
      var k = m[1].toLowerCase(), v = m[2].trim();
      if (!v) return;
      if (k === "choice") choices.push(v);
      else if (k === "hint") hints.push(v);
      else if (k === "show") show = show || /^page$/i.test(v);
      else if (k === "ask") ask = v;
      else answer = v;
    });
    if (answer && choices.indexOf(answer) < 0) choices.push(answer);
    return { code: code.join("\n").replace(/\s+$/, ""), choices: choices, answer: answer, hints: hints, page: show, ask: ask };
  }

  var pickCount = 0;
  function buildPick(parts) {
    var original = parts.code, hints = parts.hints, choices = parts.choices;
    var st = loadState(original);
    if (!st.no) st.no = [];               // the wrong picks so far, by their words
    var asPage = !!parts.page;
    var box = el("div", "snippet snippet-html snippet-predict snippet-pick" + (asPage ? " is-page" : ""));
    box.predictCode = original;
    box.setAttribute("data-predict", "");

    var area = el("textarea", "snippet-code");
    area.spellcheck = false;
    area.value = original;
    area.rows = Math.max(2, Math.min(24, original.split("\n").length));
    // The page in a frame: under the bar after a right pick, or — `# show:
    // page` — at the top from the start, where the code would have been,
    // and the code never shown at all.
    var frame = el("iframe", "snippet-frame");
    frame.setAttribute("sandbox", "allow-scripts");
    frame.setAttribute("title", "What this page looks like");
    frame.hidden = true;
    if (asPage) {
      // A little browser window round the page, so it reads as a screen
      // the class is being shown, not as part of the slide.
      var win = el("div", "pick-window");
      var bar0 = el("div", "pick-window-bar");
      bar0.setAttribute("aria-hidden", "true");
      bar0.appendChild(el("span", "pick-window-dots"));
      bar0.appendChild(el("span", "pick-window-url"));
      win.appendChild(bar0);
      win.appendChild(frame);
      box.appendChild(win);
    } else {
      box.appendChild(area);
      colorCode(area, "htmlmixed", function () { if (st.right) run.click(); });
    }

    box.appendChild(el("div", "snippet-ask small", parts.ask ? "🤔 " + parts.ask
                                                   : asPage ? "🤔 Which one is this? Pick one."
                                                   : "🤔 What will this page show? Pick one."));
    var list = el("div", "snippet-choices");
    var name = "pick" + (++pickCount), picked = -1, rows = [];
    choices.forEach(function (text, i) {
      var row = el("label", "snippet-choice");
      var radio = el("input");
      radio.type = "radio";
      radio.name = name;
      radio.value = String(i);
      var sign = el("span", "snippet-choice-sign");
      row.appendChild(radio);
      row.appendChild(el("span", "snippet-choice-text", text));
      row.appendChild(sign);
      radio.addEventListener("change", function () { picked = i; paint(); });
      list.appendChild(row);
      rows.push({ row: row, radio: radio, sign: sign, text: text });
    });
    box.appendChild(list);

    var bar = el("div", "snippet-bar");
    var check = el("button", "btn btn-primary snippet-run", asPage ? "✔ Check my answer" : "✔ Check my prediction");
    check.type = "button";
    var run = el("button", "btn btn-primary snippet-run", "▶ Run");
    run.type = "button";
    var reset = el("button", "linkbtn snippet-reset", "Reset");
    reset.type = "button";
    var show = el("button", "linkbtn snippet-show", "Show the answer");
    show.type = "button";
    show.title = "Teachers only: the right choice and the page, without predicting";
    var status = el("span", "snippet-status small");
    [check, run, reset, show, status].forEach(function (b) { bar.appendChild(b); });
    box.appendChild(bar);

    var hintList = el("ul", "snippet-hints");
    hintList.hidden = true;
    box.appendChild(hintList);
    if (!asPage) box.appendChild(frame);

    function showPage(code) {
      frame.hidden = false;
      // Shown first, the page is the question, so it's sized to fit: a
      // tall phone wireframe cut off at a fixed height would hide half of
      // what the choices are about. The frame has no same-origin, so the
      // page reports its own height (FIT_SCRIPT, below).
      frame.srcdoc = asPage ? code + FIT_SCRIPT : code;
    }
    function paint() {
      rows.forEach(function (r) {
        var wrong = st.no.indexOf(r.text) >= 0, right = st.right && r.text === parts.answer;
        r.row.className = "snippet-choice" + (wrong ? " is-wrong" : "") + (right ? " is-right" : "");
        r.sign.textContent = wrong ? "✗" : right ? "✓" : "";
        r.radio.disabled = st.right || wrong;
        if (right) r.radio.checked = true;
      });
      lock(area, !st.right);
      area.title = st.right ? "Change it and run it again" : "Predict it first; then you can change it";
      check.hidden = st.right;
      check.disabled = picked < 0 || st.no.indexOf(choices[picked]) >= 0;
      run.hidden = reset.hidden = !st.right || asPage;   // no code shown to change
      show.hidden = !teacher() || st.right;
      if (st.right) box.setAttribute("data-predicted", "");
      else box.removeAttribute("data-predicted");
      hintList.textContent = "";
      var n = st.right ? 0 : Math.min(st.tries, hints.length);
      for (var i = 0; i < n; i++) hintList.appendChild(el("li", "", "💡 " + hints[i]));
      if (hintCard()) n = 0;                             // the card has them
      hintList.hidden = n === 0;
    }

    check.addEventListener("click", function () {
      if (check.disabled || st.right || picked < 0) return;
      var first = st.tries === 0;
      st.tries += 1;
      if (first && page.onGuess) {
        try { page.onGuess(original, choices[picked], choices[picked] === parts.answer); } catch (e) { /* a bonus */ }
      }
      if (choices[picked] === parts.answer) {
        st.right = true;
        saveState(original, st);
        status.className = "snippet-status small is-right";
        status.textContent = first ? "✓ Right on the first try!" : "✓ Right!";
        paint();
        if (!asPage) showPage(original);
        tellLock(box);
        openHintCard({ pass: true, title: first ? "Right on the first try!" : "Right!", why: "That's the one." });
        if (first && page.claim) { try { page.claim(original); } catch (e) { /* XP is a bonus */ } }
        return;
      }
      st.no.push(choices[picked]);
      saveState(original, st);
      picked = -1;
      status.className = "snippet-status small is-wrong";
      status.textContent = hints.length ? "Not that one. Read the hint, then pick again." : "Not that one. Pick again.";
      paint();
      showPickCard();
    });
    function showPickCard() {
      var n = Math.min(st.tries, hints.length);
      openHintCard({
        title: "Not that one",
        why: "Pick again: the one you picked is crossed out.",
        hints: hints.slice(0, n),
        canReveal: st.tries > hints.length,
        shown: !!st.shown, answer: parts.answer, answerLabel: "The answer",
        more: hints.length > n ? "Pick again for the next hint." : "",
        onReveal: function () { st.shown = true; saveState(original, st); showPickCard(); }
      });
    }
    run.addEventListener("click", function () { if (st.right) showPage(area.value); });
    reset.addEventListener("click", function () { setCode(area, original); });
    show.addEventListener("click", function () {
      rows.forEach(function (r) {
        if (r.text === parts.answer) { r.row.className += " is-answer"; r.sign.textContent = "← the answer"; }
      });
      showPage(original);
    });

    if (st.right) {
      status.className = "snippet-status small is-right";
      status.textContent = asPage ? "✓ You answered this one." : "✓ You predicted this one.";
      showPage(original);
    } else if (asPage) showPage(original);
    paint();
    return box;
  }

  /* A `# show: page` frame's height. The page is sandboxed without
     same-origin, so this side can't measure it: a line added to the page
     says how tall it is, and the frame it came from (matched by its
     window, so no other frame can size it) takes that height.
     It measures the body's own box, not documentElement.scrollHeight:
     these pages have no <!doctype>, and in that (quirks) mode that is the
     frame's height, so a page taller than the frame reported the frame
     and kept its scroll bar. Sent again whenever the body changes size. */
  var FIT_SCRIPT = "<script>(function(){function t(){var b=document.body;if(!b)return;" +
    "var m=parseFloat(getComputedStyle(b).marginBottom)||0;" +
    "parent.postMessage({pyidePickHeight:Math.max(b.scrollHeight,b.getBoundingClientRect().bottom)+m},'*')}" +
    "addEventListener('load',t);if(window.ResizeObserver)new ResizeObserver(t).observe(document.body);t()})()<\/script>";
  if (typeof window !== "undefined" && window.addEventListener && typeof document !== "undefined") {
    window.addEventListener("message", function (e) {
      var h = e.data && e.data.pyidePickHeight;
      if (typeof h !== "number" || !document.querySelectorAll) return;
      Array.prototype.forEach.call(document.querySelectorAll(".snippet-pick.is-page .snippet-frame"), function (f) {
        if (f.contentWindow === e.source) f.style.height = Math.max(60, Math.min(640, Math.ceil(h) + 4)) + "px";
      });
    });
  }

  var KINDS = [
    ["code.language-python-run, code.language-py-run", "python"],
    ["code.language-python-predict, code.language-py-predict", "predict"],
    ["code.language-sql-predict", "sqlpredict"],
    ["code.language-php-predict", "phppredict"],
    ["code.language-html-run, code.language-html-predict", "html"]
  ];

  function renderBlocks(root) {
    KINDS.forEach(function (k) {
      Array.prototype.forEach.call(root.querySelectorAll(k[0]), function (code) {
        var pre = code.parentNode;
        if (!pre || pre.tagName !== "PRE") return;
        var made;
        if (k[1] === "predict") made = buildPredict(code);
        else if (k[1] === "sqlpredict") made = buildPredict(code, "sql");
        else if (k[1] === "phppredict") made = buildPredict(code, "php");
        else if (k[1] === "html" && /(^|\s)language-html-predict(\s|$)/.test(code.className)) {
          // With choices, a pick; without, the Run box it always was.
          var parts = splitPick(code.textContent.replace(/\n$/, ""));
          made = parts.choices.length && parts.answer ? buildPick(parts) : build(code, "html");
        } else made = build(code, k[1]);
        pre.parentNode.replaceChild(made, pre);
      });
    });
  }

  /* JavaScript, for WebIDE's predict questions: run in a frame sandboxed as
     an html block is (scripts, no same origin), with console.log sent back
     line by line. What it logged, or the error, comes back the way run()'s
     does; a page that never finishes is given up on after TIME_LIMIT. */
  function runJs(code) {
    return new Promise(function (resolve) {
      var token = "js" + Math.random().toString(36).slice(2);
      var frame = document.createElement("iframe");
      frame.setAttribute("sandbox", "allow-scripts");
      frame.style.display = "none";
      var text = "", finished = false;
      function finish(error) {
        if (finished) return;
        finished = true;
        window.removeEventListener("message", heard);
        clearTimeout(timer);
        frame.remove();
        resolve({ text: text, error: error || "" });
      }
      function heard(e) {
        var d = e.data || {};
        if (e.source !== frame.contentWindow || d.token !== token) return;
        if (d.type === "log" && text.length < OUTPUT_MAX) text += d.text + "\n";
        else if (d.type === "error") finish(d.text);
        else if (d.type === "done") finish("");
      }
      var timer = setTimeout(function () {
        finish("Stopped: it was still running after " + TIME_LIMIT / 1000 + " seconds. Is there a loop that never ends?");
      }, TIME_LIMIT);
      window.addEventListener("message", heard);
      var t = JSON.stringify(token);
      frame.srcdoc = "<script>(function(){var T=" + t + ";function send(type,text){parent.postMessage({token:T,type:type,text:text},'*');}"
        + "console.log=function(){send('log',Array.prototype.map.call(arguments,function(a){return typeof a==='string'?a:JSON.stringify(a);}).join(' '));};"
        + "window.onerror=function(m,s,l){send('error','Line '+(l||'?')+': '+m);return true;};})();<\/script>"
        + "<script>" + String(code).replace(/<\/script/gi, "<\\/script") + "\n<\/script>"
        + "<script>parent.postMessage({token:" + t + ",type:'done'},'*');<\/script>";
      document.body.appendChild(frame);
    });
  }

  /* A question's code, run (notes.js: a `type: predict` question once it's
     answered, and the teacher's preview): what it printed and any error. */
  /* `inputs`, when given, answer input() in turn, each shown after its
     prompt as if typed (a Try It box on the slide runs with its test's
     inputs, checks_in_notes.js). */
  function run(code, inputs, files) {
    return new Promise(function (resolve) {
      var text = "";
      runPython(code, function (chunk) {
        if (text.length < OUTPUT_MAX) text += chunk;
      }, function (error, asking, trace, chart, drawing) {
        resolve({ text: text, error: error || "", drawing: drawing || null });
      }, inputs, files);
    });
  }

  /* A puzzle's run (puzzle.js): input() takes `answers` in turn, and the
     first question past them ends the run — resolved with `asking`, its
     prompt, so the page can wait for the student's answer and run it again
     with one more. `asking` is null when the program ran to its end. */
  function ask(code, answers) {
    return new Promise(function (resolve) {
      var text = "";
      runPython(code, function (chunk) {
        if (text.length < OUTPUT_MAX) text += chunk;
      }, function (error, asking) {
        resolve({ text: text, error: error || "", asking: typeof asking === "string" ? asking : null });
      }, answers || [], null, true);
    });
  }

  /* A robot puzzle's run (puzzle.js): the program drives `robot` on
     `board` ({grid: rows of "R"/"G"/"#"/".", at: [row, col]}) to its end,
     and resolves what it printed, any error, and `trace` — {events: every
     step, left: gems not collected} — as far as it got. */
  function drive(code, board, inputs) {
    return new Promise(function (resolve) {
      var text = "";
      runPython(code, function (chunk) {
        if (text.length < OUTPUT_MAX) text += chunk;
      }, function (error, asking, trace) {
        resolve({ text: text, error: error || "", trace: trace || null });
      }, inputs || null, null, false, board);
    });
  }

  /* A chart puzzle's run (puzzle.js): what it printed, any error, and
     `chart` — the last figure's {bars: [{label, height}], lines: [{x, y}],
     png} — or null when it drew nothing. */
  function chart(code) {
    return new Promise(function (resolve) {
      var text = "";
      runPython(code, function (chunk) {
        if (text.length < OUTPUT_MAX) text += chunk;
      }, function (error, asking, trace, figure) {
        resolve({ text: text, error: error || "", chart: figure || null });
      }, null, null, false, null, true);
    });
  }

  /* The page says who's reading (teacher: a Show the output link) and how
     a first-try prediction is paid (claim). */
  function configure(o) {
    o = o || {};
    if ("claim" in o) page.claim = o.claim;
    // A live lesson's: told each first guess, right or not (live_class.js).
    if ("onGuess" in o) page.onGuess = o.onGuess;
    if ("teacher" in o) page.teacher = !!o.teacher;
    // An assignment's page: a first-try prediction is posted for its XP.
    if ("assignment" in o) {
      page.claim = o.assignment && o.signedIn && !o.viewOnly ? function (code) { claimXp(o.assignment, code); } : null;
      // A puzzle's runs and solves, for the teacher's 🧩 Puzzle progress (puzzle.js report).
      page.puzzle = o.assignment && o.signedIn && !o.viewOnly ? o.assignment : null;
    }
  }
  /* Never waited on by the student: progress is the teacher's view, and a
     failed post costs nothing but a count. But one after another, never two
     at once: a Run that solves posts "run" then "solved" a moment apart, and
     sent together the solve could land first and be kept as solved in one
     run fewer than it took (it did, in the test). */
  var puzzlePosts = typeof Promise !== "undefined" ? Promise.resolve() : null;
  function puzzleProgress(key, event) {
    if (!page.puzzle || !puzzlePosts || typeof fetch === "undefined") return;
    var body = JSON.stringify({ assignment: page.puzzle, key: key, event: event });
    puzzlePosts = puzzlePosts.then(function () {
      return fetch("/api/puzzle/progress", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: body
      }).catch(function () {});
    });
  }
  /* The server pays once per block per student, and only for a block
     that's really in the assignment's notes (app.py, predict_xp). */
  function claimXp(assignment, code) {
    fetch("/api/predict/xp", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ assignment: assignment, code: code })
    }).then(function (r) { return r.ok ? r.json() : null; })
      .then(function (d) {
        if (d && d.xp > 0 && window.PyIDEXP) window.PyIDEXP.toast("+" + d.xp + " XP · predicted it on the first try");
      })
      .catch(function () {});
  }

  return { renderBlocks: renderBlocks, run: run, ask: ask, drive: drive, chart: chart, runJs: runJs, configure: configure, puzzleProgress: puzzleProgress, _splitPick: splitPick,
           TIME_LIMIT: TIME_LIMIT, _same: same, _splitHints: splitHints, _outLines: outLines,
           _splitSetup: splitSetup, _sqlProgram: sqlProgram, _pageLines: pageLines };
})();
