/* The worker snippets.js runs notes' Python in — its own Pyodide, so a
 * snippet never shares a namespace with the student's program, and a loop
 * that never ends is stopped by ending this worker (snippets.js does that).
 *
 * Each run gets a fresh namespace. Output is sent back as it's printed, so
 * a slow loop shows its lines as they come. Packages a snippet imports
 * (random is built in; numpy isn't) are fetched the first time.
 */
// A MODULE worker (snippets.js starts it with type: "module"), loading
// Pyodide's ES module build. A classic worker's importScripts of pyodide.js
// failed with a NetworkError though the same file fetched fine, and
// Python never started; the module build loads.
import { loadPyodide } from "https://cdn.jsdelivr.net/pyodide/v314.0.6/full/pyodide.mjs";
var PYODIDE = "https://cdn.jsdelivr.net/pyodide/v314.0.6/full/";

var current = 0;
var started = loadPyodide({ indexURL: PYODIDE }).then(function (py) {
  py.setStdout({ batched: function (s) { postMessage({ type: "out", id: current, text: s + "\n" }); } });
  py.setStderr({ batched: function (s) { postMessage({ type: "out", id: current, text: s + "\n", err: true }); } });
  postMessage({ type: "ready" });
  return py;
}, function (e) {
  postMessage({ type: "failed", message: String(e && e.message || e) });
});

// No one can type into a snippet's input(): say so, instead of hanging.
var SETUP = [
  "def input(prompt=''):",
  "    raise RuntimeError('input() needs someone to type, and code in the notes can\\'t ask. Try this in main.py instead.')",
].join("\n");

var GIVEN = [
  "def input(prompt=''):",
  "    if not _given:",
  "        raise RuntimeError('input() asked for more answers than this check gives.')",
  "    answer = _given.pop(0)",
  "    print(str(prompt) + answer)",
  "    return answer",
].join("\n");

/* A puzzle on the slide (puzzle.js): input() takes the answers typed so far,
   and the first question past them ENDS the run, its prompt kept in
   _asking — the page shows it, waits for the student's answer, and runs the
   program again with one more answer. Raised as BaseException, not an
   Exception, so a student's `except:` can't swallow it... a bare `except:`
   still can, which only means that run ends as if it had finished.
   The waiting prompt is NOT printed here: stdout is sent a line at a time,
   and a line with no end yet would come out at the start of the next run. */
var ASKING = [
  "class _PyIDEAsk(BaseException):",
  "    pass",
  "_asking = None",
  "def input(prompt=''):",
  "    global _asking",
  "    if not _given:",
  "        _asking = str(prompt)",
  "        raise _PyIDEAsk()",
  "    answer = _given.pop(0)",
  "    print(str(prompt) + answer)",
  "    return answer",
].join("\n");

/* A robot puzzle (puzzle.js, a ```puzzle with no `ask:`): the program
   drives `robot` itself — robot.right(), robot.move("up", 2) — and asks it
   about the board — robot.is_wall("right"), robot.sees_gem("down"),
   robot.gems_left() — so the robot has to be simulated HERE, in Python, as
   the program runs: an `if` needs its answer before the next line. Every
   step is recorded in _events, and the page plays them back afterwards.
   A bump (a wall, the edge) is a step that goes nowhere: the program goes
   on, as CodeCombat's hero does, and the page shows the bump.
   The step cap is there because a `while` that never ends usually moves
   the robot every time round: stopped at MAX_STEPS it says so in a
   sentence, before the worker's time limit would end it saying nothing
   about the robot. Its events up to an error are kept (_pyide_robot is a
   second name, so a program that reuses the name `robot` can't lose them). */
var ROBOT = [
  "class _PyIDERobot:",
  "    _WAYS = {'right': (0, 1), 'r': (0, 1), 'left': (0, -1), 'l': (0, -1),",
  "             'up': (-1, 0), 'u': (-1, 0), 'down': (1, 0), 'd': (1, 0)}",
  "    MAX_STEPS = 500",
  "    def __init__(self, grid, at):",
  "        self._grid = grid",
  "        self._at = (at[0], at[1])",
  "        self._gems = set((r, c) for r, row in enumerate(grid) for c, k in enumerate(row) if k == 'G')",
  // Lamps (L) to switch on where the robot stands, doors (D) shut until
  // opened from the square beside them (Dec 2026, the teacher: moves like
  // "turn light on, open door").
  "        self._lamps = set((r, c) for r, row in enumerate(grid) for c, k in enumerate(row) if k == 'L')",
  "        self._lit = set()",
  "        self._doors = set((r, c) for r, row in enumerate(grid) for c, k in enumerate(row) if k == 'D')",
  // Keys (K) picked up with pick_up(), locked doors (X) that open() only
  // with a key, switches (S) that open every gate (=) when stepped on, and
  // coins (C) collected by stepping on them (Dec 2026, the teacher: lean
  // into the robot, "similar to ozaria").
  "        self._keys = set((r, c) for r, row in enumerate(grid) for c, k in enumerate(row) if k == 'K')",
  "        self._locks = set((r, c) for r, row in enumerate(grid) for c, k in enumerate(row) if k == 'X')",
  "        self._gates = set((r, c) for r, row in enumerate(grid) for c, k in enumerate(row) if k == '=')",
  "        self._switches = set((r, c) for r, row in enumerate(grid) for c, k in enumerate(row) if k == 'S')",
  "        self._coins = set((r, c) for r, row in enumerate(grid) for c, k in enumerate(row) if k == 'C')",
  "        self._carry = 0",
  "        self._got_coins = 0",
  "        self._events = []",
  "        self._only = None",
  "    def _allow(self, name):",
  "        if self._only is not None and name not in self._only:",
  "            raise RuntimeError('in this puzzle the robot only does ' + ', '.join('robot.' + n + '()' for n in self._only))",
  "    def __repr__(self):",
  "        return '<the robot>'",
  "    def _way(self, way):",
  "        if isinstance(way, str) and way.strip().lower() in self._WAYS:",
  "            return self._WAYS[way.strip().lower()]",
  "        raise ValueError(\"the robot knows 'right', 'left', 'up' and 'down', not \" + repr(way))",
  "    def _count(self, steps):",
  "        if isinstance(steps, bool) or not isinstance(steps, int):",
  "            raise TypeError('the number of steps must be a whole number, like 3, not ' + repr(steps))",
  "        if steps < 0:",
  "            raise ValueError('the robot can\\'t take ' + str(steps) + ' steps')",
  "        return steps",
  "    def _free(self, r, c):",
  "        if r < 0 or c < 0 or r >= len(self._grid) or c >= len(self._grid[0]):",
  "            return 'edge'",
  "        if self._grid[r][c] == '#':",
  "            return 'wall'",
  "        if (r, c) in self._doors:",
  "            return 'door'",
  "        if (r, c) in self._locks:",
  "            return 'locked'",
  "        return 'gate' if (r, c) in self._gates else ''",
  "    def _tick(self):",
  "        if len(self._events) >= self.MAX_STEPS:",
  "            raise RuntimeError('the robot has taken ' + str(self.MAX_STEPS) + ' steps. Is a loop running forever?')",
  "    def _walk(self, d, steps):",
  "        for _ in range(self._count(steps)):",
  "            self._tick()",
  "            r, c = self._at[0] + d[0], self._at[1] + d[1]",
  "            bump = self._free(r, c)",
  "            if bump:",
  "                self._events.append({'at': list(self._at), 'bump': bump})",
  "                continue",
  "            self._at = (r, c)",
  "            got = (r, c) in self._gems",
  "            self._gems.discard((r, c))",
  "            e = {'at': [r, c], 'gem': got}",
  "            if (r, c) in self._coins:",
  "                self._coins.discard((r, c))",
  "                self._got_coins += 1",
  "                e['coin'] = True",
  "            if (r, c) in self._switches and self._gates:",
  "                self._gates = set()",
  "                e['press'] = True",
  "            self._events.append(e)",
  "    def right(self, steps=1):",
  "        self._allow('right')",
  "        self._walk((0, 1), steps)",
  "    def left(self, steps=1):",
  "        self._allow('left')",
  "        self._walk((0, -1), steps)",
  "    def up(self, steps=1):",
  "        self._allow('up')",
  "        self._walk((-1, 0), steps)",
  "    def down(self, steps=1):",
  "        self._allow('down')",
  "        self._walk((1, 0), steps)",
  "    def move(self, way, steps=1):",
  "        self._allow('move')",
  "        self._walk(self._way(way), steps)",
  "    def follow(self, order):",
  "        self._allow('follow')",
  "        if not hasattr(order, 'way') or not hasattr(order, 'steps'):",
  "            raise AttributeError('robot.follow() needs an object with a .way and a .steps attribute, not ' + repr(order))",
  "        self._walk(self._way(order.way), order.steps)",
  "    def is_wall(self, way):",
  "        self._allow('is_wall')",
  "        d = self._way(way)",
  "        r, c = self._at[0] + d[0], self._at[1] + d[1]",
  "        return self._free(r, c) in ('wall', 'edge', 'gate')",
  "    def is_door(self, way):",
  "        self._allow('is_door')",
  "        d = self._way(way)",
  "        at = (self._at[0] + d[0], self._at[1] + d[1])",
  "        return at in self._doors or at in self._locks",
  "    def on_lamp(self):",
  "        self._allow('on_lamp')",
  "        return self._at in self._lamps and self._at not in self._lit",
  "    def light_on(self):",
  "        self._allow('light_on')",
  "        self._tick()",
  "        if self._at in self._lamps and self._at not in self._lit:",
  "            self._lit.add(self._at)",
  "            self._events.append({'at': list(self._at), 'light': True})",
  "        else:",
  "            self._events.append({'at': list(self._at), 'bump': 'nolamp'})",
  "    def open(self, way):",
  "        self._allow('open')",
  "        self._tick()",
  "        d = self._way(way)",
  "        r, c = self._at[0] + d[0], self._at[1] + d[1]",
  "        if (r, c) in self._doors:",
  "            self._doors.discard((r, c))",
  "            self._events.append({'at': list(self._at), 'open': [r, c]})",
  "        elif (r, c) in self._locks and self._carry:",
  "            self._locks.discard((r, c))",
  "            self._carry -= 1",
  "            self._events.append({'at': list(self._at), 'open': [r, c], 'unlock': True})",
  "        elif (r, c) in self._locks:",
  "            self._events.append({'at': list(self._at), 'bump': 'locked'})",
  "        else:",
  "            self._events.append({'at': list(self._at), 'bump': 'nodoor'})",
  "    def pick_up(self):",
  "        self._allow('pick_up')",
  "        self._tick()",
  "        if self._at in self._keys:",
  "            self._keys.discard(self._at)",
  "            self._carry += 1",
  "            self._events.append({'at': list(self._at), 'key': True})",
  "        else:",
  "            self._events.append({'at': list(self._at), 'bump': 'nokey'})",
  "    def has_key(self):",
  "        self._allow('has_key')",
  "        return self._carry > 0",
  "    def coins(self):",
  "        self._allow('coins')",
  "        return self._got_coins",
  "    def say(self, *words):",
  "        self._allow('say')",
  "        self._tick()",
  "        self._events.append({'at': list(self._at), 'say': ' '.join(str(w) for w in words)[:80]})",
  "    def sees_gem(self, way):",
  "        self._allow('sees_gem')",
  "        d = self._way(way)",
  "        r, c = self._at[0] + d[0], self._at[1] + d[1]",
  "        while not self._free(r, c):",
  "            if (r, c) in self._gems:",
  "                return True",
  "            r, c = r + d[0], c + d[1]",
  "        return False",
  "    def gems_left(self):",
  "        self._allow('gems_left')",
  "        return len(self._gems)",
  "def _pyide_trace():",
  "    import json",
  "    r = _pyide_robot",
  "    return json.dumps({'events': r._events, 'left': len(r._gems), 'dark': len(r._lamps - r._lit), 'end': list(r._at),",
  "                       'coins': r._got_coins, 'coinsLeft': len(r._coins)})",
].join("\n");

/* A chart puzzle (puzzle.js, `chart: bar|line`): the program draws with
   matplotlib (or pandas' .plot), and the puzzle compares what it drew with
   the target. So matplotlib draws into memory here (Agg: a worker has no
   page to draw on, and Pyodide's own backend wants one), every figure from
   an earlier run is closed first — matplotlib outlives a run's namespace in
   this worker — and Agg's "FigureCanvasAgg is non-interactive, and thus
   cannot be shown" warning on plt.show() is hushed, or every chart would
   print it (once per worker: Python shows a warning once per line, which
   is how a test that looked at the second chart run missed it). Afterwards
   CHART_READ reads the last figure: a PNG of it,
   its bars (each bar's height and the label under it), its lines
   (x and y as the program gave them, words staying words). The page shows
   the PNG beside the target. */
var CHART_SETUP = [
  "import os, sys, warnings",
  "os.environ['MPLBACKEND'] = 'Agg'",
  "warnings.filterwarnings('ignore', message='.*non-interactive.*')",
  "if 'matplotlib.pyplot' in sys.modules:",
  "    import matplotlib.pyplot as _plt",
  "    _plt.switch_backend('Agg')",
  "    _plt.close('all')",
  "    del _plt",
].join("\n");
var CHART_READ = [
  "def _pyide_chart():",
  "    import sys, json",
  "    if 'matplotlib.pyplot' not in sys.modules:",
  "        return json.dumps(None)",
  "    import matplotlib.pyplot as plt, io, base64",
  "    from matplotlib.patches import Rectangle",
  "    nums = plt.get_fignums()",
  "    if not nums:",
  "        return json.dumps(None)",
  "    fig = plt.figure(nums[-1])",
  "    buf = io.BytesIO()",
  "    fig.savefig(buf, format='png', dpi=60)",
  "    out = {'bars': [], 'lines': [], 'png': base64.b64encode(buf.getvalue()).decode()}",
  "    def val(v):",
  "        try:",
  "            return float(v)",
  "        except (TypeError, ValueError):",
  "            return str(v)",
  "    for ax in fig.axes[:1]:",
  "        ticks = [(float(t), l.get_text()) for t, l in zip(ax.get_xticks(), ax.get_xticklabels())]",
  "        for p in ax.patches:",
  "            if not isinstance(p, Rectangle):",
  "                continue",
  "            mid = p.get_x() + p.get_width() / 2",
  "            near = [l for t, l in ticks if abs(t - mid) < 1e-6]",
  "            out['bars'].append({'label': near[0] if near else '', 'height': float(p.get_height())})",
  "        for line in ax.get_lines():",
  "            out['lines'].append({'x': [val(v) for v in line.get_xdata()], 'y': [val(v) for v in line.get_ydata()]})",
  "    plt.close('all')",
  "    return json.dumps(out)",
].join("\n");

// The heavy imports a program makes, done before its clock starts (see "started").
var PRELOAD = [
  "def _pyide_preload(code):",
  "    from pyodide.code import find_imports",
  "    for name in find_imports(code):",
  "        if name in ('numpy', 'pandas'):",
  "            __import__(name)",
  "        elif name == 'matplotlib':",
  "            import matplotlib.pyplot",
].join("\n");

/* What a beginner needs from a traceback: the line in their snippet and
   what went wrong — "Line 3: NameError: name 'x' is not defined" — not
   Pyodide's own frames above it. */
function tidy(message) {
  var text = String(message || "");
  var lines = text.trim().split("\n").filter(function (l) { return l.trim(); });
  var last = lines.length ? lines[lines.length - 1].trim() : text;
  var at = null, re = /File "<exec>", line (\d+)/g, m;
  while ((m = re.exec(text))) at = m[1];
  return (at ? "Line " + at + ": " : "") + last;
}

onmessage = function (e) {
  var job = e.data || {};
  started.then(function (py) {
    current = job.id;
    var ns = py.globals.get("dict")();
    // A robot puzzle's steps, as far as the program got (ROBOT): null otherwise.
    // A chart puzzle's figure, as CHART_READ reads it: null otherwise, or when nothing was drawn.
    function chart() {
      if (!job.chart) return null;
      try { py.runPython(CHART_READ, { globals: ns }); return JSON.parse(py.runPython("_pyide_chart()", { globals: ns })); }
      catch (e) { return null; }
    }
    // What a turtle drew, as far as the program got: null when it drew nothing.
    function drawing() {
      if (!job.turtle) return null;
      try { return JSON.parse(py.runPython("import json; json.dumps(_pyide_drawing if any(o[0] not in ('reset', 'at') for o in _pyide_drawing) else None)", { globals: ns })); }
      catch (e) { return null; }
    }
    function trace() {
      if (!job.robot) return null;
      try { return JSON.parse(py.runPython("_pyide_trace()", { globals: ns })); } catch (e) { return null; }
    }
    return py.loadPackagesFromImports(job.code, { messageCallback: function () {}, errorCallback: function () {} })
      .catch(function () { /* the import itself will say what's missing */ })
      .then(function () {
        py.runPython(SETUP, { globals: ns, filename: "<setup>" });
        // The project's data files (a Try It box on the slide: pd.read_csv
        // reads the project's netflix_data.csv), written where the code runs.
        if (job.files) {
          try { py.FS.mkdirTree("/try"); } catch (e) { /* there already */ }
          Object.keys(job.files).forEach(function (name) {
            if (name.indexOf("/") >= 0 || /\.(md|py)$/i.test(name)) return;
            py.FS.writeFile("/try/" + name, String(job.files[name]));
          });
          py.runPython("import os; os.chdir('/try')");
        }
        // Answers given (a Try It box runs with its test's inputs): input()
        // takes them in turn and shows each after its prompt, as typed.
        if (job.chart) py.runPython(CHART_SETUP, { globals: ns, filename: "<setup>" });
        if (job.robot) {
          py.runPython(ROBOT, { globals: ns, filename: "<setup>" });
          ns.set("_board", py.toPy(job.robot.grid));
          ns.set("_start", py.toPy(job.robot.at));
          py.runPython("_pyide_robot = robot = _PyIDERobot(_board, _start)\ndel _board, _start", { globals: ns, filename: "<setup>" });
          // `commands:` in the block: the only commands this puzzle allows (robot.follow(), for objects).
          if (job.robot.only && job.robot.only.length) {
            ns.set("_only", py.toPy(job.robot.only));
            py.runPython("_pyide_robot._only = list(_only)\ndel _only", { globals: ns, filename: "<setup>" });
          }
        }
        /* `import turtle` (turtle_src.js, sent by snippets.js when the code
           says turtle): a fresh one that keeps its drawing, sent back with
           "done". A puzzle's program asks for its own (_pyide_turtle_new). */
        if (job.turtle) {
          py.runPython(job.turtle, { globals: ns, filename: "<setup>" });
          py.runPython("_pyide_drawing = _pyide_turtle_new()", { globals: ns, filename: "<setup>" });
        }
        if (job.ask) {
          ns.set("_given", py.toPy((job.inputs || []).map(String)));
          py.runPython(ASKING, { globals: ns, filename: "<setup>" });
        } else if (job.inputs && job.inputs.length) {
          ns.set("_given", py.toPy(job.inputs.map(String)));
          py.runPython(GIVEN, { globals: ns, filename: "<setup>" });
        }
        /* The big libraries are IMPORTED here too, before the clock starts:
           fetched isn't loaded. On a school Chromebook `import pandas` took
           6.7 s and pyplot 3+ s more (the live site, Nov 2026), so a chart
           puzzle and the pandas predicts ran out of their 10 s while still
           importing, never reaching a line of the student's code. Only these
           libraries, and only when the code imports them: nothing of the
           student's runs before "started". */
        if (/\b(numpy|pandas|matplotlib)\b/.test(job.code)) {
          py.runPython(PRELOAD, { globals: ns, filename: "<setup>" });
          ns.set("_pyide_code", job.code);
          try { py.runPython("_pyide_preload(_pyide_code)\ndel _pyide_code", { globals: ns, filename: "<setup>" }); }
          catch (e) { /* the student's own import will say what's wrong */ }
        }
        // Packages are in: from here the page's TIME_LIMIT is the program's own (snippets.js arm).
        postMessage({ type: "started", id: job.id });
        return py.runPythonAsync(job.code, { globals: ns, filename: "<exec>" });
      })
      .then(function () {
        postMessage({ type: "done", id: job.id, trace: trace(), chart: chart(), drawing: drawing() });
      }, function (err) {
        // A puzzle's program stopped at a question (ASKING): not an error.
        var asking = null;
        if (job.ask) {
          try { asking = ns.get("_asking"); } catch (e) { asking = null; }
          if (asking !== null && asking !== undefined && /_PyIDEAsk/.test(String(err && err.message || err))) {
            postMessage({ type: "done", id: job.id, asking: String(asking) });
            return;
          }
        }
        postMessage({ type: "done", id: job.id, error: tidy(err && err.message || err), trace: trace(), chart: chart(), drawing: drawing() });
      })
      .finally(function () { ns.destroy(); });
  });
};
