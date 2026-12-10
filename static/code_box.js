/* A code box with the editor's colors and automatic indenting: a Try It
   step's box (checks_in_notes.js) and a puzzle's (puzzle.js). One file so
   the two can't drift; where it isn't loaded, or the page has no
   CodeMirror, each box stays a plain textarea. */
(function () {
  "use strict";
  /* CODE COLORS AND INDENTING IN A BOX (Dec 2026, the teacher: "add code
     colors like the editor has to the try it exercises and include
     automatic indentation"). A CodeMirror drawn over the textarea, in the
     page editor's own theme, in the mode of what's typed (a page, PHP, SQL,
     else Python). THE TEXTAREA STAYS THE TRUTH: everything here, hints.js
     and the tests read and set .try-code's value, caret and focus, so the
     two are kept in step both ways — a change in CodeMirror is written to
     the textarea and sent as its `input`; a value set on the textarea and
     sent as `input` is put in CodeMirror; focusing either runs the
     textarea's focus (the step before's code put in). A Try It box takes a
     paste of its own copied text only (`paste: "own"`, below) and no drop;
     a puzzle's takes both (`paste: true`). A puzzle says its mode (`mode`: a JavaScript puzzle's box is a
     page, PHP and SQL matches theirs) since its box often starts empty. Where the page has no CodeMirror (PresMaker's preview), the
     plain textarea, as before. */
  function tryMode(code) {
    if (/<\?php/i.test(code)) return "application/x-httpd-php";
    if (/^\s*</.test(code) || (document.body && document.body.classList.contains("ide-webide"))) return "htmlmixed";
    if (/^\s*(SELECT|INSERT|CREATE|UPDATE|DELETE|DROP|ALTER)\b/im.test(code)) return "text/x-sql";
    return "python";
  }
  function pageTheme() {
    var c = document.querySelector(".CodeMirror:not(.try-cm)");
    try { if (c && c.CodeMirror) return c.CodeMirror.getOption("theme"); } catch (e) { /* none */ }
    // A page with no editor of its own (the samples page): the site's light or dark look.
    var look = document.documentElement.getAttribute("data-theme") || "";
    return /light/.test(look) ? "default" : "material-darker";
  }
  /* COPY AND PASTE INSIDE A STUDENT'S OWN BOX (Dec 2026, the teacher: "give
     the kids the ability to copy and paste WITHIN their own box in the try
     it exercises. they still shouldn't be able to copy and paste from the
     type this box"). A box that allows it (`paste: "own"`, the Try It box)
     takes a paste only when it is exactly what was last copied or cut FROM
     THAT BOX. Every copy or cut on the page is seen here first (capture), so
     copying the slide's code afterwards forgets the box's: the clipboard
     can't be read on a paste, only what is being pasted, and this is what
     tells their own typing from the step's code. A speed bump, as the
     refusal always was: the page can't stop a determined student. */
  var lastCopy = null;   // { box, text }: the last copy or cut, if it was from an own-paste box
  function same(a, b) {
    var n = function (s) { return String(s).replace(/\r/g, "").replace(/\n+$/, ""); };
    return n(a) === n(b);
  }
  function ownCopy(box, text) { return !!lastCopy && lastCopy.box === box && same(lastCopy.text, text); }
  function copied(e) {
    var t = e.target && e.target.closest ? e.target : (e.target && e.target.parentNode);
    var box = t && t.closest ? t.closest("[data-own-paste]") : null;
    lastCopy = null;
    if (!box) return;
    var text = null, cm = box.CodeMirror;
    if (cm) {
      // Nothing selected: CodeMirror copies (or cuts) the cursor's whole line.
      text = cm.somethingSelected() ? cm.getSelection() : cm.getLine(cm.getCursor().line) + "\n";
    } else if (typeof box.selectionStart === "number") {
      text = box.value.slice(box.selectionStart, box.selectionEnd);
    }
    if (text) lastCopy = { box: box, text: text };
  }
  if (typeof document !== "undefined" && document.addEventListener) {
    document.addEventListener("copy", copied, true);
    document.addEventListener("cut", copied, true);
  }

  function color(area, opts) {
    opts = opts || {};
    var onCheck = opts.onCheck || function () {};
    var fixed = opts.mode ? function () { return opts.mode; } : tryMode;
    var CM = window.CodeMirror;
    if (!CM || !CM.fromTextArea || !area.parentNode) return null;
    var syncing = false;
    var cm = CM.fromTextArea(area, {
      mode: fixed(area.value), theme: pageTheme(), indentUnit: 4, tabSize: 4, indentWithTabs: false,
      smartIndent: true, electricChars: true, lineWrapping: false, viewportMargin: Infinity,
      extraKeys: {
        "Tab": function (c) { if (c.somethingSelected()) c.indentSelection("add"); else c.replaceSelection("    "); },
        "Shift-Tab": "indentLess",
        "Ctrl-Enter": function () { onCheck(); }, "Cmd-Enter": function () { onCheck(); }
      }
    });
    var box = cm.getWrapperElement();
    box.classList.add("try-cm");
    // The box's own placeholder ("robot.right()" in a puzzle), its first line.
    if (area.placeholder) box.style.setProperty("--try-ph", JSON.stringify(area.placeholder.split("\n")[0]));
    function empty() { box.classList.toggle("is-empty", !cm.getValue()); }
    function fromArea() {
      if (area.value === cm.getValue()) return;
      // The caret first: setValue moves CodeMirror's to the start, and its
      // cursorActivity writes that back to the textarea (the JavaScript
      // unit's caret above </script> was lost).
      var at = area.selectionEnd;
      syncing = true;
      cm.setValue(area.value);
      cm.setCursor(cm.posFromIndex(at == null ? area.value.length : at));
      syncing = false;
      cm.setOption("mode", fixed(area.value));
      empty();
    }
    cm.on("change", function () {
      if (syncing) return;
      area.value = cm.getValue();
      var mode = fixed(area.value);
      if (mode !== cm.getOption("mode")) cm.setOption("mode", mode);
      empty();
      area.dispatchEvent(new Event("input"));
    });
    cm.on("cursorActivity", function () {
      try { area.selectionStart = cm.indexFromPos(cm.getCursor("from")); area.selectionEnd = cm.indexFromPos(cm.getCursor("to")); } catch (e) { /* hidden */ }
    });
    if (opts.paste === "own") box.setAttribute("data-own-paste", "");
    if (opts.paste !== true) {
      cm.on("beforeChange", function (c, ch) {
        if (ch.origin === "drop") return ch.cancel();
        if (ch.origin === "paste" && !(opts.paste === "own" && ownCopy(box, ch.text.join("\n")))) ch.cancel();
      });
      cm.on("drop", function (c, e) { e.preventDefault(); });
    }
    area.addEventListener("input", fromArea);
    var opening = false;
    function opened() {
      if (opening) return;
      opening = true;
      var theme = pageTheme();
      if (theme !== cm.getOption("theme")) cm.setOption("theme", theme);
      area.dispatchEvent(new Event("focus"));   // the step before's code, when this box is empty
      fromArea();
      opening = false;
    }
    cm.on("focus", opened);
    area.focus = function () { opened(); cm.focus(); };
    // A box drawn on a slide not yet shown measures nothing: draw it again once it's in sight.
    if (window.IntersectionObserver) {
      new IntersectionObserver(function (seen) { if (seen.some(function (s) { return s.isIntersecting; })) cm.refresh(); }).observe(box);
    }
    empty();
    area._cm = cm;
    return cm;
  }

  window.IDECodeBox = { color: color, mode: tryMode, ownCopy: ownCopy };
})();
