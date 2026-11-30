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
        if (job.ask) {
          ns.set("_given", py.toPy((job.inputs || []).map(String)));
          py.runPython(ASKING, { globals: ns, filename: "<setup>" });
        } else if (job.inputs && job.inputs.length) {
          ns.set("_given", py.toPy(job.inputs.map(String)));
          py.runPython(GIVEN, { globals: ns, filename: "<setup>" });
        }
        return py.runPythonAsync(job.code, { globals: ns, filename: "<exec>" });
      })
      .then(function () {
        postMessage({ type: "done", id: job.id });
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
        postMessage({ type: "done", id: job.id, error: tidy(err && err.message || err) });
      })
      .finally(function () { ns.destroy(); });
  });
};
