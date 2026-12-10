/* A lesson downloaded for offline use (the library's ⬇ Offline lessons;
 * "Downloading the library" in app.py; Dec 2026, the teacher: other
 * teachers want the lessons "but don't want to use the whole ide").
 *
 * The page is a file on the teacher's computer, opened from disk: no
 * server, no sign-in, nothing posted anywhere. It draws the notes as a
 * student's own reading does (lesson.js), with these differences:
 *   - ▶ Play is on (`animate:`), but no slide is ever LOCKED: a card that
 *     grades the editor's main.py can't pass here, where there is no
 *     editor, and would hold the rest of the lesson for good.
 *   - Questions can't be answered: their keys were taken out (quiz.redact)
 *     and are in the lesson's own answer-key file instead, so these slides
 *     can be handed to students.
 *   - Python (predictions, puzzles, Try It boxes) runs when there's
 *     internet: Pyodide comes from the CDN (snippets.js's worker from a
 *     data: address, try_preview.js on the page); everything else works
 *     with none.
 *   - Go to slide is always there, as in the teacher's Student preview.
 */
(function () {
  "use strict";

  var O = window.OFFLINE || {};
  var N = window.PyIDENotes;
  var $ = function (id) { return document.getElementById(id); };

  N.setQuizContext({
    assignment: "", signedIn: false, viewOnly: true,
    viewOnlyNote: O.hasKey ? "Offline copy: the answers are in this lesson's answer key."
                           : "Offline copy: answers aren't checked here."
  });
  if (window.IDESnippets) window.IDESnippets.configure({ teacher: false });

  var free = false;
  var slides = N.slideView($("lesson-body"), {
    animate: function () { return !free; },
    locked: function () { return false; },
    key: "offline:" + (O.title || location.pathname)
  });

  // Go to slide: straight to any slide, every slide whole from then on.
  (function jumpList() {
    var jump = $("offline-jump");
    if (!jump) return;
    var cut = N.slides(O.notes || "");
    var first = document.createElement("option");
    first.value = ""; first.textContent = "slide…";
    jump.appendChild(first);
    cut.forEach(function (t, i) {
      var lines = String(t).split("\n").map(function (l) { return l.trim(); })
        .filter(function (l) { return l && !/^:::/.test(l); });
      var head = lines.filter(function (l) { return /^#{1,6}\s/.test(l); })[0];
      var name = (head ? head.replace(/^#+\s*/, "") : (lines[0] || "")).replace(/[`*_]/g, "");
      var o = document.createElement("option");
      o.value = String(i);
      o.textContent = (i + 1) + ". " + (name.length > 48 ? name.slice(0, 47) + "…" : name);
      jump.appendChild(o);
    });
    $("offline-jump-wrap").hidden = cut.length < 2;
    jump.addEventListener("change", function () {
      if (jump.value === "") return;
      var i = +jump.value;
      jump.value = "";
      free = true;
      slides.show(O.notes);      // shown again, so ▶ Play lets every slide show whole
      slides.go(i);
    });
  })();

  (function themeSwitch() {
    var btn = $("theme"), glyph = $("theme-glyph");
    if (!btn) return;
    function isDark() {
      var set = document.documentElement.getAttribute("data-theme");
      if (set) return set === "dark";
      return !(window.matchMedia && window.matchMedia("(prefers-color-scheme: light)").matches);
    }
    function apply(name, remember) {
      document.documentElement.setAttribute("data-theme", name);
      glyph.textContent = name === "light" ? "☾" : "☀";
      btn.title = name === "light" ? "Switch to dark" : "Switch to light (easier to read on a projector)";
      if (remember) { try { localStorage.setItem("pyide-theme", name); } catch (e) { /* not kept */ } }
    }
    apply(isDark() ? "dark" : "light", false);
    btn.addEventListener("click", function () { apply(isDark() ? "light" : "dark", true); });
  })();

  function typing(e) {
    var t = e.target || {};
    return /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName || "") || !!t.isContentEditable;
  }
  slides.show(O.notes || "");
  document.addEventListener("keydown", function (e) {
    if (typing(e)) return;
    // As the slide bar's ◀ ▶ (notes.js step): → plays the next part first.
    if (e.key === "ArrowRight") slides.step(1);
    if (e.key === "ArrowLeft") slides.step(-1);
  });
})();
