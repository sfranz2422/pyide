/* PyIDE — rendered markdown notes.
 *
 * A .md file in a project is class notes: it renders in the right pane rather
 * than opening as text. The markdown source is only editable while authoring a
 * new project, so a student opening a shared link (or forking it) sees the
 * notes but cannot edit them or trip over a tab full of raw markdown.
 *
 * Everything a student could author gets sanitized before it reaches the page.
 * This is the only place in the app where stored content becomes HTML rather
 * than text, so it is the only place injection is possible.
 */

window.PyIDENotes = (function () {
  "use strict";

  var MARKED = "https://cdnjs.cloudflare.com/ajax/libs/marked/15.0.7/marked.min.js";
  var PURIFY = "https://cdnjs.cloudflare.com/ajax/libs/dompurify/3.2.4/purify.min.js";

  var loading = null;

  function loadScript(src) {
    return new Promise(function (resolve, reject) {
      var s = document.createElement("script");
      s.src = src;
      s.onload = resolve;
      s.onerror = function () { reject(new Error("could not load " + src)); };
      document.head.appendChild(s);
    });
  }

  /* Fetched the first time notes are shown, not at page load — a project
     without notes never pays for them. */
  function ensureRenderer() {
    if (window.marked && window.DOMPurify) return Promise.resolve();
    if (!loading) {
      loading = Promise.all([loadScript(MARKED), loadScript(PURIFY)])
        .catch(function (e) { loading = null; throw e; });
    }
    return loading;
  }

  function isMarkdown(name) {
    return /\.(md|markdown)$/i.test(name);
  }

  /* Links open in a new tab so a student never loses their work by navigating
     away, and rel=noopener keeps the opened page from touching this one. */
  function hardenLinks(root) {
    var links = root.querySelectorAll("a[href]");
    Array.prototype.forEach.call(links, function (a) {
      a.setAttribute("target", "_blank");
      a.setAttribute("rel", "noopener noreferrer");
    });
  }

  /* DOMPurify's html profile already drops <script>, event handlers such as
     onerror, javascript: hrefs, <iframe>, <object> and <meta>. Two things it
     permits that class notes have no use for, and that a student could misuse
     in a project they share on to a classmate:

       forms  — a convincing fake "school login" posting to another site
       style  — position:fixed can cover the whole editor

     Everything notes actually need (headings, lists, tables, code, links,
     images with width) is unaffected. Drop FORBID_ATTR to allow inline CSS. */
  var SANITIZE = {
    USE_PROFILES: { html: true },
    FORBID_TAGS: ["form", "input", "button", "textarea", "select", "option",
                  "label", "fieldset"],
    FORBID_ATTR: ["style"]
  };

  /* A TEACHER'S OWN WORDS on a class page — descriptions, which only the
     class's teacher can write (the server refuses anyone else) — are let
     have <iframe> (a YouTube player, Google Slides, a form) and inline
     style (a table coloured the way they want). Never for notes: students
     write those too, and the reasons above are about them. Scripts and
     event handlers are still taken out here; DOMPurify never lets them by. */
  var TRUSTED = {
    USE_PROFILES: { html: true },
    ADD_TAGS: ["iframe"],
    ADD_ATTR: ["allow", "allowfullscreen", "frameborder", "referrerpolicy",
               "loading", "scrolling"],
    FORBID_TAGS: SANITIZE.FORBID_TAGS
  };

  // ----------------------------------------------------------- themes
  /* A deck's look, picked by its author with one line at the very top:

         theme: chalkboard

     Markdown has no colours or themes of its own, and inline style is
     taken out of notes (SANITIZE, above) because students write notes too.
     So a theme is only a NAME from this list: it becomes a class, and every
     colour lives in style.css. Nothing a student types can reach CSS.

     Each theme sets the same variables the page's own palette does (--text,
     --accent, --line, ...), on the notes alone, so headings, code, quiz
     cards and links all follow it without a rule each. A theme is its own
     background, so it looks the same whether the page is light or dark.

     The line is taken out before the notes are cut into slides — in
     slides(), which the teacher's "3/5", the lesson editor's cursor and
     every student's viewer all go through, so none of them can count it
     differently. A name not on the list is left in, as text, so a typo
     shows on the slide instead of silently doing nothing. */
  var THEMES = ["ocean", "sunset", "forest", "chalkboard", "arcade",
                "notebook", "space",
                // The seasons, for the year's calendar.
                "halloween", "fall", "thanksgiving", "winter", "christmas", "spring", "summer"];
  // The ones whose headings use a display face (themeFonts).
  var FONT_THEMES = ["chalkboard", "arcade", "notebook", "halloween", "thanksgiving", "christmas"];
  var THEME_LINE = /^[ \t]*theme[ \t]*:[ \t]*([a-z]+)[ \t]*$/i;

  /* `animate: words` (or `animate: type`) beside the theme line: the notes
     are played a section at a time for students (slideView, below). The
     names it takes, and what each means. A speed may follow —
     `animate: words slow` — or stand alone, `animate: slow`, meaning words.

     The first speed, 70 ms a word, was far too quick to read along with:
     about 850 words a minute. "normal" is now a little faster than reading
     aloud, and "slow" is reading aloud. */
  var ANIMATE_LINE = /^[ \t]*animate[ \t]*:[ \t]*([a-z]+)(?:[ \t]+([a-z]+))?[ \t]*$/i;
  var ANIMATIONS = { words: "words", word: "words", reveal: "words", on: "words", yes: "words", "true": "words",
                     type: "type", typewriter: "type", typing: "type" };
  // ms a word, a letter, and a block (code, a question, a picture) takes to come in.
  // A pause (`^`) waits `pause` ms a caret.
  var SPEEDS = { slow: { word: 450, letter: 80, block: 700, pause: 1500 },
                 normal: { word: 250, letter: 45, block: 450, pause: 1000 },
                 fast: { word: 120, letter: 22, block: 260, pause: 600 } };

  /* `locked: yes` beside them: on a slide with tests, the next slide waits
     until every test on it passes (slideView) — where the page asks for it,
     a student's own editor. `locked: no` is a header line too, and says so. */
  var LOCKED_LINE = /^[ \t]*locked[ \t]*:[ \t]*(yes|no|on|off|true|false)[ \t]*$/i;

  /* `quiz: yes` beside them makes the notes a quiz (the teacher, Nov 2026):
     everything works as before, but a student is never told how a tests
     card's check or a question went — checks_in_notes.js keeps the card's
     marks to itself, and the server leaves right/wrong out of an answer's
     reply (quiz.py's is_quiz reads this header exactly as takeHeader does;
     test_quiz_mode.py holds them together). The lock (`locked: yes`) is
     off in a quiz: it would say a check had passed by opening the slide. */
  var QUIZ_LINE = /^[ \t]*quiz[ \t]*:[ \t]*(yes|no|on|off|true|false)[ \t]*$/i;

  /* {animate, speed} from an `animate:` line, or null when it isn't one
     notes.js knows — a typo stays on the slide as text. */
  function readAnimate(line) {
    var a = line.match(ANIMATE_LINE);
    if (!a) return null;
    var first = a[1].toLowerCase(), second = (a[2] || "").toLowerCase();
    if (SPEEDS[first] && !second) return { animate: "words", speed: first };
    if (!ANIMATIONS[first] || (second && !SPEEDS[second])) return null;
    return { animate: ANIMATIONS[first], speed: second || "normal" };
  }

  /* {theme, animate, body}: the notes' header lines — `theme:` and
     `animate:`, the first one or two lines with anything on them, in either
     order — and the notes without them. A line naming something unknown
     isn't a header line: it stays in, as text, so a typo shows on the slide
     instead of silently doing nothing. Taken out before the notes are cut
     into slides (slides()), so no count can differ between anyone. */
  function takeHeader(md) {
    var text = String(md || ""), theme = "", animate = "", speed = "", locked = null, quiz = null;
    for (var k = 0; k < 4; k++) {
      var m = text.match(/^\s*([^\n]*)\n?/);
      var line = m ? m[1].replace(/\r$/, "") : "";
      var t = line.match(THEME_LINE), a = readAnimate(line), l = line.match(LOCKED_LINE), z = line.match(QUIZ_LINE);
      if (t && !theme && THEMES.indexOf(t[1].toLowerCase()) >= 0) theme = t[1].toLowerCase();
      else if (a && !animate) { animate = a.animate; speed = a.speed; }
      else if (l && locked === null) locked = /^(yes|on|true)$/i.test(l[1]);
      else if (z && quiz === null) quiz = /^(yes|on|true)$/i.test(z[1]);
      else break;
      text = text.slice(m[0].length);
    }
    return { theme: theme, animate: animate, speed: speed, locked: !!locked, quiz: !!quiz, body: text };
  }

  /* {name, body}: the theme the notes ask for ("" for none), and the notes
     without their header lines (takeHeader). */
  function takeTheme(md) {
    var h = takeHeader(md);
    return { name: h.theme, body: h.body };
  }

  /* Headings in a few themes use a display face. Fetched the first time
     such a theme is shown, so notes without one never pay for it; until
     it arrives (or if it never does) the heading is in the page's own
     font, which is only plainer. */
  var fontsAsked = false;
  function themeFonts() {
    if (fontsAsked) return;
    fontsAsked = true;
    var link = document.createElement("link");
    link.rel = "stylesheet";
    link.href = "https://fonts.googleapis.com/css2?family=Caveat:wght@600;700" +
                "&family=Patrick+Hand&family=Press+Start+2P&family=Creepster" +
                "&family=Mountains+of+Christmas:wght@700&family=Berkshire+Swash&display=swap";
    document.head.appendChild(link);
  }

  function setTheme(node, name) {
    if (!node) return;
    node.className = node.className.replace(/(^|\s)(slide-themed|slide-theme-[a-z]+)(?=\s|$)/g, " ")
                                   .replace(/\s+/g, " ").trim();
    if (!name) return;
    node.className = (node.className + " slide-themed slide-theme-" + name).trim();
    if (FONT_THEMES.indexOf(name) >= 0) themeFonts();
  }

  /* options.theme, when given, is the deck's theme for a slide that no
     longer has the line (slideView). Without it the notes' own line
     decides, so notes shown whole are themed by the same one line. */
  function render(target, source, options) {
    var rules = options && options.trusted ? TRUSTED : SANITIZE;
    var theme = options && typeof options.theme === "string" ? options.theme : null;
    if (theme === null) {
      var picked = takeTheme(source);
      theme = picked.name;
      source = picked.body;
    }
    // A section divider (`...`) is never shown: where notes aren't played
    // a section at a time — live, the projector — it's just a seam.
    source = pauseLines(popMarks(levelMarks(sections(source || "").join("\n\n"))));
    return ensureRenderer().then(function () {
      setTheme(target, theme);
      var dirty = window.marked.parse(runFences(source || ""), { breaks: true });
      // A checklist's boxes as placeholders: the sanitizer takes every
      // <input> out (SANITIZE), so a task list arrived as a list of bare
      // items. A span with a data- attribute survives, and enhanceTasks
      // makes it a real checkbox after, in the DOM, never through HTML.
      dirty = dirty.replace(/<input\b[^>]*type="checkbox"[^>]*>/g, function (tag) {
        return '<span class="task-box" data-done="' + (/\bchecked\b/.test(tag) ? "1" : "0") + '"></span>';
      });
      var clean = window.DOMPurify.sanitize(dirty, rules);
      target.innerHTML = clean;
      wrapPops(target);
      wrapLevels(target);
      markPauses(target);
      hardenLinks(target);
      enhanceQuizzes(target);
      tryColumns(target);
      enhanceTasks(target);
      enhanceCards(target);
      enhanceScenes(target);
      enhanceLevels(target);
      applyLevels(target);
      copyButtons(target);
      if (target.querySelector(".level-part")) {
        loadLevels().then(function () {
          applyLevels(target);
          levelEvent(target);
        });
      }
      return true;
    }).catch(function (e) {
      target.textContent =
        "The notes could not be displayed (" + e.message + ").";
      return false;
    });
  }

  /* Notes cut into slides for a live lesson: a `---` line on its own ends
     one slide and starts the next, and nothing else does. Headings are just
     headings — a slide can hold a `##` and a `###` under it, or have none.

     It cut at every `## ` heading once, and only trimmed the `---` rules
     off the edges. Notes written as a deck, with a `---` between slides,
     then ended slides in the wrong places: a slide whose own heading was a
     `###` was glued onto the slide before it, and a slide holding two `##`
     sections was cut in half. The `---` is what the author drew; it is the
     only thing that decides.

     Every `---` counts, including one straight under a line of text, which
     an ordinary markdown viewer would read as underlining that line into a
     heading. In notes written as slides it is a divider far more often than
     a heading, and a slide that runs past the line drawn under it is the
     bug this was rewritten for.

     Fenced code is skipped over, because `---` is also a line of output.
     Without that a slide whose example printed a divider would be cut in
     half in front of the class with no sign of why.

     Returns [] for notes with no `---` at all — one slide is not slides, and
     the caller then sends the notes whole, as it always did. */
  function slides(md) {
    var lines = takeTheme(String(md || "").replace(/\r\n?/g, "\n")).body.split("\n");
    var out = [], cur = [], fence = null, cuts = 0;
    lines.forEach(function (ln) {
      var f = ln.match(/^ {0,3}(`{3,}|~{3,})/);
      if (f) {
        if (fence === null) fence = f[1];
        else if (f[1].charAt(0) === fence.charAt(0)
                 && f[1].length >= fence.length) fence = null;
      } else if (fence === null && /^ {0,3}-{3,}\s*$/.test(ln)) {
        out.push(cur);
        cur = [];
        cuts++;
        return;                               // the rule itself is not shown
      }
      cur.push(ln);
    });
    out.push(cur);
    if (!cuts) return [];

    return out.map(function (s) {
      while (s.length && !s[0].trim()) s.shift();
      while (s.length && !s[s.length - 1].trim()) s.pop();
      return s.join("\n");
    }).filter(function (s) { return s.trim(); });
  }

  /* A PAUSE while a section plays: `^` with a space (or the line's end) on
     each side waits about a second before the words after it come in; `^^`
     twice as long. Never shown — where notes are shown whole it's hidden,
     and it means nothing — and never read inside code, where ^ is Python's
     XOR (write `^` in backticks to show one).

     A line with only carets on it joins the end of the line before (or the
     start of the line after, under a blank line): left as a line of its
     own, markdown makes it an empty paragraph, a gap on the slide. */
  var PAUSE = /(^|\s)(\^+)(?=\s|$)/g;
  var PAUSE_LINE = /^ {0,3}(\^+)\s*$/;
  function pauseLines(md) {
    var lines = String(md || "").split("\n"), fence = null, out = [], carry = "";
    lines.forEach(function (ln) {
      var f = ln.match(/^ {0,3}(`{3,}|~{3,})/);
      if (f) {
        if (fence === null) fence = f[1];
        else if (f[1].charAt(0) === fence.charAt(0) && f[1].length >= fence.length) fence = null;
      } else if (fence === null) {
        var p = ln.match(PAUSE_LINE);
        if (p) {
          var before = out.length ? out[out.length - 1] : "";
          if (before.trim() && !/^ {0,3}(`{3,}|~{3,})|%%POP|%%LEVEL/.test(before)) out[out.length - 1] = before.replace(/\s+$/, "") + " " + p[1];
          else carry += p[1];
          return;
        }
        // Not onto a :::pop (or :::level) marker: that would stop it being
        // one, and the marker showed on the slide as %%LEVELEND%%.
        if (carry && ln.trim() && ln.indexOf("%%POP") < 0 && ln.indexOf("%%LEVEL") < 0) {
          var indent = ln.match(/^\s*(?:[-*+] |\d+[.)] |#{1,6} |> )?/)[0];
          ln = indent + carry + " " + ln.slice(indent.length);
          carry = "";
        }
      }
      out.push(ln);
    });
    return out.join("\n");
  }
  /* Each pause in the drawn notes as an empty span.reveal-pause (CSS hides
     it), its length in data-beats, for animateIn to wait at. */
  function markPauses(root) {
    var walk = document.createTreeWalker(root, 4), hits = [];
    for (var n = walk.nextNode(); n; n = walk.nextNode()) {
      if (n.nodeValue.indexOf("^") >= 0 && !(n.parentNode.closest && n.parentNode.closest("code, pre, textarea, .quiz"))) hits.push(n);
    }
    hits.forEach(function (n) {
      var text = n.nodeValue, frag = document.createDocumentFragment(), last = 0, m;
      PAUSE.lastIndex = 0;
      while ((m = PAUSE.exec(text))) {
        var at = m.index + m[1].length;
        frag.appendChild(document.createTextNode(text.slice(last, at)));
        var span = el("span", "reveal-pause");
        span.setAttribute("data-beats", String(m[2].length));
        frag.appendChild(span);
        last = at + m[2].length;
      }
      if (!last) return;
      frag.appendChild(document.createTextNode(text.slice(last)));
      n.parentNode.replaceChild(frag, n);
    });
  }

  /* A slide cut into the sections it's played in: a line with only `...`
     on it ends one section and starts the next. Never inside fenced code,
     where `...` is a line of output (or Python's Ellipsis). A slide with no
     divider is one section. */
  var SECTION = /^ {0,3}\.\.\.\s*$/;
  function sections(md) {
    var out = [], cur = [], fence = null;
    String(md || "").replace(/\r\n?/g, "\n").split("\n").forEach(function (ln) {
      var f = ln.match(/^ {0,3}(`{3,}|~{3,})/);
      if (f) {
        if (fence === null) fence = f[1];
        else if (f[1].charAt(0) === fence.charAt(0) && f[1].length >= fence.length) fence = null;
      } else if (fence === null && SECTION.test(ln)) {
        out.push(cur.join("\n"));
        cur = [];
        return;
      }
      cur.push(ln);
    });
    out.push(cur.join("\n"));
    out = out.filter(function (x) { return x.trim(); });
    return out.length ? out : [""];
  }

  /* What the teacher wraps to make it stand out:

         :::pop
         Press ✔ Check my work on the card below.
         :::

     around anything — a sentence, a paragraph, a code block. Nothing pops
     by itself: the teacher chooses. Played a section at a time, it arrives
     whole with a little pop; shown whole, it's a highlighted box.

     The marker lines become paragraphs of a word no one writes, the
     markdown is rendered as it always is, and wrapPops then gathers what's
     between each pair into a div — so what's inside is ordinary markdown,
     code fences included. Never inside fenced code, where `:::` could be
     anything. A pop left open ends where its section does. */
  var POP_OPEN = /^ {0,3}:::\s*pop(\s+editor)?\s*$/i, POP_CLOSE = /^ {0,3}:::\s*$/;
  var POP_START = "%%POPSTART%%", POP_END = "%%POPEND%%";
  /* `:::pop editor` (v10 lessons, Nov 2026, the teacher's request): the same
     box on the slide, and its words ALSO shown in a bubble in the student's
     editor, under their last line, while it's the step they're on — the
     slide says "type title = "Mohawk"" and so does the place they type.
     The box is marked .to-editor here; slideView works out which one is
     current (editorTip) and says so with an "ide-editor-tip" event, and the
     editor page draws the bubble (app.js). */
  var POP_START_ED = "%%POPSTARTEDITOR%%";
  /* LECTURE SLIDES (Dec 2026, the teacher: students "progress on their own
     … a modified teacher lecture … before the actual tutorial page"). A
     slide whose first line is `:::lecture` is the teacher's lecture for the
     Step after it, in the lecture's look (.is-lecture on the slide), played
     a section at a time like any slide. `:::say` … `:::` is what the teacher
     would SAY: shown as a caption with a 🔊 that reads it aloud, and with
     "Read to me" on, read as its part plays (speak(), the browser's own
     voice — free, nothing recorded). Lecture slides are never hidden: the
     class and the teacher must count the same slides (live pins by number),
     so live, the teacher presents them or moves past. */
  var LECTURE_LINE = /^ {0,3}:::\s*lecture\s*$/i, LECTURE_MARK = "%%LECTURE%%";
  var SAY_OPEN = /^ {0,3}:::\s*say\s*$/i, SAY_START = "%%SAYSTART%%";
  function isLecture(md) {
    var first = String(md || "").split("\n").filter(function (l) { return l.trim(); })[0] || "";
    return LECTURE_LINE.test(first);
  }
  function popMarks(md) {
    var fence = null;
    return String(md).split("\n").map(function (ln) {
      var f = ln.match(/^ {0,3}(`{3,}|~{3,})/);
      if (f) {
        if (fence === null) fence = f[1];
        else if (f[1].charAt(0) === fence.charAt(0) && f[1].length >= fence.length) fence = null;
        return ln;
      }
      if (fence !== null) return ln;
      if (LECTURE_LINE.test(ln)) return "\n" + LECTURE_MARK + "\n";
      if (SAY_OPEN.test(ln)) return "\n" + SAY_START + "\n";
      var pm = ln.match(POP_OPEN);
      if (pm) return "\n" + (pm[1] ? POP_START_ED : POP_START) + "\n";
      if (POP_CLOSE.test(ln)) return "\n" + POP_END + "\n";
      return ln;
    }).join("\n");
  }
  function wrapPops(root) {
    var marks = Array.prototype.filter.call(root.querySelectorAll("p"), function (p) {
      var t = p.textContent.trim();
      return t === POP_START || t === POP_START_ED || t === SAY_START || t === POP_END;
    });
    marks.forEach(function (mark) {
      var t = mark.textContent.trim();
      if (!mark.parentNode || (t !== POP_START && t !== POP_START_ED && t !== SAY_START)) return;
      var box = el("div", t === SAY_START ? "say-box" : t === POP_START_ED ? "pop-box to-editor" : "pop-box");
      mark.parentNode.insertBefore(box, mark);
      var node = mark.nextSibling;
      while (node && !(node.nodeType === 1 && node.tagName === "P" && node.textContent.trim() === POP_END)) {
        var after = node.nextSibling;
        box.appendChild(node);
        node = after;
      }
      if (node) node.remove();
      mark.remove();
    });
    // A closing marker with nothing open: gone, not shown as text. The
    // lecture mark too: the slide's look, never words on it.
    Array.prototype.forEach.call(root.querySelectorAll("p"), function (p) {
      var t = p.textContent.trim();
      if (t === POP_END) p.remove();
      else if (t === LECTURE_MARK) p.remove();
    });
    // A caption's 🔊: read it aloud, now.
    Array.prototype.forEach.call(root.querySelectorAll(".say-box"), function (box) {
      if (box.querySelector(".say-btn")) return;
      var b = el("button", "say-btn", "🔊");
      b.type = "button";
      b.title = "Read this aloud";
      b.setAttribute("aria-label", "Read this aloud");
      b.addEventListener("click", function () { speak([box]); });
      box.insertBefore(b, box.firstChild);
    });
  }

  /* Reading captions aloud: the browser's own voice (speechSynthesis), one
     caption after another; a new reading, or a slide turned, stops the last.
     Silent where there's no voice (an old browser, node). */
  function sayText(box) {
    var c = box.cloneNode(true);
    Array.prototype.forEach.call(c.querySelectorAll(".say-btn"), function (b) { b.remove(); });
    return c.textContent.replace(/\s+/g, " ").trim();
  }
  function hush() { try { if (window.speechSynthesis) window.speechSynthesis.cancel(); } catch (e) { /* no voice */ } }
  function speak(boxes) {
    var synth = window.speechSynthesis;
    if (!synth || typeof window.SpeechSynthesisUtterance !== "function") return false;
    hush();
    boxes.forEach(function (box) {
      var t = sayText(box);
      if (!t) return;
      var u = new window.SpeechSynthesisUtterance(t);
      u.rate = 0.95;
      box.classList.add("is-speaking");
      u.onend = u.onerror = function () { box.classList.remove("is-speaking"); };
      synth.speak(u);
    });
    return true;
  }
  var READ_KEY = "pyide-read-aloud";
  function readOn() { try { return localStorage.getItem(READ_KEY) === "1"; } catch (e) { return false; } }

  // ------------------------------------------------------- the slide viewer
  /* Notes are always shown as slides when they have them — in the editor,
     on a shared link and on the class's page in a live lesson — with ◀ ▶
     under them so anyone can move through at their own pace. Notes with no
     `---` (slides() returns []) are shown whole, as they always were.

     ONE VIEWER, so the three places cannot drift apart in how they cut or
     number. It owns a bar it puts straight after `body`, outside the part
     that scrolls, so the arrows stay put on a long slide.

       show(md, i) the notes, whole. Stays on the same slide number unless
                   given `i`, so the author editing a slide, or the teacher
                   typing during a lesson, does not throw the reader back to
                   the start.
       go(i)       to slide i (from 0), clamped.
       onMove(fn)  told when the READER moved, never when go() was called —
                   so the editor can tell a click from its own snapping.

     slideView(body, {animate: true, key}) is a student's own reading: notes
     that say `animate:` are played a section at a time (below), and `key`
     names where their progress is kept. Without it — live, the teacher's
     preview, the projector — the same notes show whole.

     Re-renders only when what is on screen would change. A live page calls
     show() once a second; rendering that often would replace a link, or a
     question's half-typed answer, under the student's hand. */
  var PINNED_WHY = "Your teacher is moving the slides";
  /* The student's own slide view (their editor, a lesson's link), for
     hints.js's 📺 Rewatch the scene. Never live or the teacher's: there the
     slides aren't the student's to move. */
  var rewatchView = null;

  function slideView(body, opts) {
    var bar = document.createElement("div");
    bar.className = "slide-nav";
    bar.hidden = true;
    var prev = el("button", "btn slide-btn", "◀");
    prev.type = "button";
    prev.title = "Previous slide";
    var pos = el("span", "slide-pos");
    pos.setAttribute("aria-live", "polite");
    var next = el("button", "btn slide-btn", "▶");
    /* 🔊 Read to me: on a student's own reading of notes that have
       captions (`:::say`), each caption is read aloud as its part plays.
       Kept per browser. Never live or on the teacher's screen: there the
       teacher is the voice. */
    var readBtn = el("button", "btn slide-read", "🔊 Read to me");
    readBtn.type = "button";
    readBtn.hidden = true;
    readBtn.addEventListener("click", function () {
      var on = !readOn();
      try { localStorage.setItem(READ_KEY, on ? "1" : "0"); } catch (e) { /* this visit only */ }
      paintRead();
      if (on) speak(Array.prototype.slice.call(body.querySelectorAll(".say-box")));
      else hush();
    });
    function paintRead() {
      readBtn.classList.toggle("is-on", readOn());
      readBtn.setAttribute("aria-pressed", readOn() ? "true" : "false");
      readBtn.textContent = readOn() ? "🔊 Reading to you" : "🔊 Read to me";
    }
    next.type = "button";
    next.title = "Next slide";
    // ◀, the place, ▶ — then Read to me, last, so the arrows keep their places.
    bar.appendChild(prev);
    bar.appendChild(pos);
    bar.appendChild(next);
    bar.appendChild(readBtn);
    var ownReading = !!(opts && opts.animate);
    // A lecture slide's look on the slide's body, and Read to me where it means something.
    var lastSlide = null;
    function lectureLook(text) {
      body.classList.toggle("is-lecture", isLecture(text));
      // A scene's ⏭ Skip is the teacher's (their editor, the assignment's preview), never a student's.
      if (body.setAttribute && body.removeAttribute) { if (skippable()) body.setAttribute("data-skippable", ""); else body.removeAttribute("data-skippable"); }
      readBtn.hidden = !ownReading || !/^ {0,3}:::\s*say\s*$/im.test(String(md || ""));
      paintRead();
      var here = at + "\n" + text;
      if (lastSlide !== null && lastSlide !== here && lastSlide.split("\n")[0] !== String(at)) hush();   // a slide turned: stop reading the last
      lastSlide = here;
    }
    function readNew(node) { if (ownReading && readOn()) { var b = Array.prototype.slice.call(node.querySelectorAll(".say-box")); if (b.length) speak(b); } }
    body.parentNode.insertBefore(bar, body.nextSibling);

    var md = null, cut = [], at = 0, drawn = null, moved = null, theme = "";

    /* PINNED TO THE TEACHER'S SLIDE (`pin(i)`, the live pages, Nov 2026, the
       teacher's choice). While a lesson is on the air, a student is held on
       the slide the teacher is on: no arrows, no keys, no Check my work
       jumping to a card on another slide — every way of moving goes through
       go() or step(), and both stay put. The teacher moving is the only
       thing that moves them. It used to be free, snapping back only when the
       teacher moved; the teacher wants the class kept on their slide. pin(-1)
       lets go: the lesson ended, or the teacher isn't on a slide. Nothing
       here is kept in the browser, so a reload is pinned by the next poll. */
    var pinned = -1;

    /* PLAYED A SECTION AT A TIME (`animate:` in the notes, and only where
       the page asks — a student reading their notes; never live, never the
       teacher's own preview). The slide starts empty with ▶ Play above it;
       each press plays the next section (`...` divides them) word by word
       or as a typewriter, and Play comes back when it's done. The next
       slide's arrow waits until every section of this one has been played.
       Slides already played show whole, and going back and forward again
       replays nothing: how far they've got (`reached`) is kept in this
       browser, per page. */
    var player = opts && opts.animate ? opts : null;
    // Whether to play now (a function: the teacher's editor stops playing
    // while they're live), and whether Skip is offered (the teacher's own
    // preview, to edit a slide without sitting through it).
    function wanted() { return !!player && (typeof player.animate === "function" ? player.animate() : !!player.animate); }
    function skippable() { return !!player && (typeof player.skip === "function" ? player.skip() : !!player.skip); }
    var playing = null;    // the section being played: {finish}
    var mode = "";                         // "words" or "type", when playing
    var speed = "";                        // "slow", "normal" or "fast"
    var reached = { slide: 0, played: 0 }; // the furthest slide, and its sections played
    var busy = false;
    var playBar = null, play = null, hint = null, skip = null, replay = null, moreBox = null;

    /* LOCKED UNTIL ITS CHECKS PASS (`locked: yes` in the notes, and only
       where the page asks — the student's own editor; never the teacher's
       preview, never live, where the teacher moves the slides). On a slide
       with a tests card (checks_in_notes.js), the next slide's arrow waits
       until every check on it passes, as GameIDE's tutorials do. A slide
       once passed stays open — going back and forward again asks nothing,
       and neither does a reload: how far they've got (`unlocked`, the
       first slide not yet passed) is kept in this browser, per page. */
    var lockOpt = opts && opts.locked !== undefined ? opts : null;
    /* What the lock holds a slide for: a ```tests block, until every check
       passes, and a ```python predict block, until the prediction is RIGHT
       (snippets.js marks the box data-predicted; a wrong one never shows
       the output, so there's nothing to copy). Before predict boxes held
       anything, a student skipped straight past them to the typing, and
       predicting was the point of the step. */
    // A bonus check (```tests bonus, v11) never holds anyone: it's optional.
    // ```tests try (a Try It step typed on the slide) holds like any card.
    var TESTS_FENCE = /^ {0,3}(`{3,}|~{3,})[ \t]*tests([ \t]+exercise([ \t]+(easy|medium|master))?|[ \t]+try)?[ \t]*$/im;
    // An ```html predict holds only with choices (a pick), but taking any as holding errs safe.
    var PREDICT_FENCE = /^ {0,3}(`{3,}|~{3,})[ \t]*(py(thon)?|html|sql|php)[ \t]+predict[ \t]*$/im;
    var CARDS_FENCE = /^ {0,3}(`{3,}|~{3,})[ \t]*cards[ \t]*$/im;
    // A ```puzzle (puzzle.js) holds until it's solved.
    var PUZZLE_FENCE = /^ {0,3}(`{3,}|~{3,})[ \t]*puzzle[ \t]*$/im;
    var HOLDS = ".tests-card[data-checks]:not([data-passed])";
    // ...but never a bonus check (```tests bonus, v11): it's optional.
    function heldCard() {
      return Array.prototype.filter.call(body.querySelectorAll(HOLDS), function (c) {
        if (c.hasAttribute("data-bonus")) return false;
        // Another level's card (inside a level box not shown) is not theirs to pass.
        for (var n = c.parentNode; n && n !== body; n = n.parentNode)
          if (n.classList && n.classList.contains("level-part") && n.hidden) return false;
        return true;
      })[0] || null;
    }
    var UNPREDICTED = ".snippet[data-predict]:not([data-predicted])";
    /* And a ```cards block, until every card has been turned over once
       (data-seen, set by enhanceCards). Students skipped Words to Know
       without reading a card; the teacher wanted them turned first. */
    var UNFLIPPED = ".flip-card:not([data-seen])";
    /* And a ```puzzle (puzzle.js), until the robot has the gem: the
       puzzle is the slide's practice, as a prediction is. */
    var UNSOLVED = ".puzzle[data-puzzle]:not([data-solved])";
    /* And a ```scene, until it has played through once or been skipped to
       its end (data-seen, enhanceScenes): it's the lecture for what's next. */
    var UNWATCHED = ".scene[data-scene]:not([data-seen])";
    /* And a ```guess before a Try It step, until it's right (enhanceGuesses).
       The step's own card would hold the slide anyway; this says why. */
    var GUESS_FENCE = /^ {0,3}(`{3,}|~{3,})[ \t]*guess[ \t]*$/im;
    var UNGUESSED = ".try-guess:not([data-guessed])";
    function waiting() {
      return !!(heldCard() || body.querySelector(UNGUESSED) || body.querySelector(UNPREDICTED) || body.querySelector(UNFLIPPED)
        || body.querySelector(UNSOLVED) || body.querySelector(UNWATCHED));
    }
    /* Why the way on is held, in the three places it's said: the arrow's
       title, Play's title, and the line beside Play. */
    function holdWhy() {
      if (body.querySelector(UNGUESSED)) return ["Make your guess first",
        "Make your guess above first", "Make your guess above to go on"];
      if (body.querySelector(UNPREDICTED)) return ["Get this slide's prediction right first",
        "Get the prediction above right first", "Get the prediction above right to go on"];
      if (body.querySelector(UNFLIPPED)) return ["Turn over every card first",
        "Turn over every card above first", "Turn over every card to go on"];
      if (body.querySelector(UNWATCHED)) return ["Watch the scene first",
        "Watch the scene above first", "Watch the scene (▶ Play) to go on"];
      if (body.querySelector(UNSOLVED)) return ["Solve the puzzle first",
        "Solve the puzzle above first", "Get the robot to the gem to go on"];
      // A step's card hidden because the bubble says it (editorTip): point
      // at the editor, not at a check the slide doesn't show.
      var open1 = heldCard();
      if (open1 && open1.classList.contains("for-editor") && body.classList.contains("editor-tips-on"))
        return ["Finish the step in your editor first", "Finish the step in your editor first",
                "Finish the step in your editor (✔ Check my work in the pop-up) to go on"];
      return ["Pass this slide's checks first", "Pass the check above first", "Pass the check above to go on"];
    }
    function lockWanted() { return !!lockOpt && (typeof lockOpt.locked === "function" ? lockOpt.locked() : !!lockOpt.locked); }
    var lockOn = false;
    var unlocked = 0;
    function lockKey() { return "pyide-unlocked:" + ((opts && opts.key) || location.pathname); }
    function loadUnlocked() {
      try { return Math.max(0, Number(localStorage.getItem(lockKey())) || 0); } catch (e) { return 0; }
    }
    function saveUnlocked() {
      try { localStorage.setItem(lockKey(), String(unlocked)); } catch (e) { /* this visit only */ }
    }
    // This slide has checks not yet passed, and it's where they have to be passed.
    function checksHold() {
      return lockOn && cut.length > 0 && at >= unlocked && waiting();
    }
    /* The arrows, from everything that can hold the way on: a slide still
       playing (animate:), and checks not yet passed (locked:). */
    /* THE EDITOR'S GUIDE BUBBLE (`:::pop editor`, editorTips in the page's
       options: the student's own editor only). The current step is the first
       .to-editor box on the slide whose tests card — the first one after it —
       hasn't passed; once they all have, the last one, passed, so the bubble
       can say ✓ and go. A box with no card after it stays current until the
       slide changes. Worked out again whenever the arrows are (every part
       played, every check, every slide), and said only when it changes. */
    var tipSaid = "";      // nothing said yet: a page without the bubble never hears a word
    var quizOn = false;    // `quiz: yes`: a step is done once CHECKED, as nobody's told it passed
    function tipsWanted() {
      var t = opts && opts.editorTips;
      return !!t && (typeof t === "function" ? t() : true);
    }
    function editorTip() {
      var tip = null;
      /* Where the bubble is drawn, the step is said ONLY there: the slide
         keeps the explanations and the check card, and the `:::pop editor`
         boxes are hidden on it (style.css, .editor-tips-on) — students were
         looking in two places at once (the teacher, Nov 2026). Wherever
         there's no bubble (the teacher's preview, the projector while live,
         a page with no editor) the step shows on the slide as any pop. */
      var on = tipsWanted();
      if (body.classList) body.classList.toggle("editor-tips-on", on);
      if (on) {
        var boxes = body.querySelectorAll(".pop-box.to-editor");
        var cards = body.querySelectorAll(".tests-card[data-checks]");
        /* The steps: each box with the tests card after it. Boxes checked by
           the same card are ONE step, said together (a coding exercise has a
           few directions and one card): the first box would otherwise stay
           current until the card passed, and the rest would never be seen.
           A box with no card after it (a challenge, never checked) is a step
           of its own, current until the slide changes. Every step's card is
           marked .for-editor — said in the bubble, so hidden on the slide
           (style.css), but kept in the page: the lock and the bubble's Check
           my work both read it. A later step's card is hidden too, or it
           would show while an earlier step is still being typed. */
        var steps = [];
        Array.prototype.forEach.call(boxes, function (box) {
          var card = null;
          for (var j = 0; j < cards.length; j++) {
            if (box.compareDocumentPosition(cards[j]) & 4) { card = cards[j]; break; }   // FOLLOWING
          }
          if (card && card.classList) card.classList.add("for-editor");
          var last = steps[steps.length - 1];
          if (last && card && last.card === card) last.boxes.push(box);
          else steps.push({ boxes: [box], card: card });
        });
        for (var i = 0; i < steps.length; i++) {
          var card = steps[i].card;
          var passed = !!card && (card.hasAttribute("data-passed")
                                  || (quizOn && card.hasAttribute("data-checked")));
          tip = { html: steps[i].boxes.map(function (b) { return b.innerHTML; }).join(""),
                  passed: passed, slide: at, step: i, card: card, quiz: quizOn };
          if (!passed) break;
        }
      }
      var said = tip ? tip.slide + "/" + tip.step + "/" + tip.passed + "/" + tip.html : "";
      if (said === tipSaid || typeof document.dispatchEvent !== "function") return;
      tipSaid = said;
      var ev;
      try { ev = new CustomEvent("ide-editor-tip", { detail: tip }); }
      catch (e) { ev = document.createEvent("CustomEvent"); ev.initCustomEvent("ide-editor-tip", false, false, tip); }
      document.dispatchEvent(ev);
    }
    function arrows() {
      editorTip();
      var hold = checksHold();
      body.classList.toggle("tests-locking", hold);
      if (!cut.length) return;
      /* While this slide has parts still to play (animate:), the arrow
         plays the next one, as ▶ Play more does: students looked for the
         way on at the arrow, found it greyed out, and missed Play at the
         top of the slide. It turns the slide only once everything's played. */
      var more = unfinished();
      next.disabled = busy || hold || (!more && at >= cut.length - 1);
      next.title = hold ? holdWhy()[0] : more ? "Play the next part of this slide" : "Next slide";
      if (pinned >= 0) {
        next.disabled = prev.disabled = true;
        next.title = prev.title = PINNED_WHY;
      } else {
        prev.title = "Previous slide";
      }
      // Time to move on: the arrow pulses (style.css, .is-ready).
      next.classList.toggle("is-ready", !!mode && !next.disabled && !more);
    }
    // Checks run, a prediction right, a card turned over: all say so with
    // this event (it bubbles), and the arrows and Play are painted again.
    body.addEventListener("ide-checks", function () {
      // Passed only once the slide has played through: a card passed
      // halfway (animate:) mustn't open the cards still to come.
      if (lockOn && cut.length && at >= unlocked && !waiting() && !unfinished()) {
        unlocked = at + 1;
        saveUnlocked();
      }
      if (playBar) paintPlayer(); else arrows();
    });

    if (player) {
      playBar = el("div", "reveal-bar");
      playBar.hidden = true;
      play = el("button", "btn btn-primary reveal-play", "▶ Play");
      play.type = "button";
      skip = el("button", "btn reveal-skip", "⏭ Skip");
      skip.type = "button";
      skip.title = "Show the part playing now at once — or, between parts, the whole slide";
      replay = el("button", "btn reveal-replay", "↺ Replay");
      replay.type = "button";
      replay.title = "Play this slide again from the start";
      hint = el("span", "reveal-hint dim small");
      /* ▶ Play more sits at the BOTTOM of what's played so far, where the
         student is reading (placeMore), not in the bar over the slide —
         they finished a part, looked down for what next, and kept pressing
         the arrow instead. The bar keeps the teacher's Skip and Replay. */
      moreBox = el("div", "reveal-more");
      moreBox.appendChild(play);
      moreBox.appendChild(hint);
      playBar.appendChild(skip);
      playBar.appendChild(replay);
      body.parentNode.insertBefore(playBar, body);
      play.addEventListener("click", playNext);
      skip.addEventListener("click", skipAhead);
      replay.addEventListener("click", replaySlide);
    }
    function revealKey() { return "pyide-reveal:" + (player.key || location.pathname); }
    function loadReached() {
      try {
        var got = JSON.parse(localStorage.getItem(revealKey()) || "null");
        if (got && got.slide >= 0 && got.played >= 0) return { slide: got.slide, played: got.played };
      } catch (e) { /* none kept */ }
      return { slide: 0, played: 0 };
    }
    function saveReached() {
      try { localStorage.setItem(revealKey(), JSON.stringify(reached)); } catch (e) { /* this visit only */ }
    }
    // The pages played: the slides, or the notes whole when they have none.
    function pages() { return cut.length ? cut : [takeHeader(md).body]; }
    function sectionsHere() { return sections(pages()[at]); }
    function shownHere() {
      return at < reached.slide ? sectionsHere().length : at === reached.slide ? reached.played : 0;
    }
    // This slide still has sections to play: the way on waits.
    function unfinished() { return !!mode && at >= reached.slide && shownHere() < sectionsHere().length; }

    function paintPlayer() {
      if (!playBar) return;
      var total = sectionsHere().length, shown = shownHere();
      setTheme(playBar, theme);
      var more = mode && at === reached.slide && shown < total;
      /* TYPED BEFORE MORE PLAYS (`locked: yes` with `animate:`): a part
         with a tests card or a prediction holds ▶ Play until it passes, as
         a slide's holds its arrow. Students were pressing Play and Next
         past every "Type this" without typing it; a small tests block
         right after the code now makes them do the step before the next. */
      var held = more && checksHold();
      play.hidden = !more || busy;            // not while a part is playing in above it
      play.disabled = busy || held;
      play.title = held ? holdWhy()[1] : "";
      // Its turn: it pulses (style.css, .is-ready) so it's seen.
      play.classList.toggle("is-ready", !play.hidden && !play.disabled);
      skip.hidden = !skippable() || !(busy || more);
      replay.hidden = !skippable() || !mode || busy || !shown;
      // The bar over the slide only holds the teacher's buttons now.
      playBar.hidden = !mode || (skip.hidden && replay.hidden);
      play.textContent = shown ? "▶ Play more" : "▶ Play";
      // Held with nothing left to play (cards to turn, a check at the end)
      // says why too: "Done — on to the next slide" beside a greyed arrow
      // sent students hunting for a way on.
      hint.textContent = busy ? "" : held || checksHold()
        ? holdWhy()[2]
        : more
        ? (total > 1 ? "Part " + (shown + 1) + " of " + total : "")
        : at < reached.slide || shown >= total ? (cut.length && at < cut.length - 1 ? "Done — on to the next slide ▶" : "Done") : "";
      if (cut.length) prev.disabled = at <= 0 || busy;
      placeMore();
      arrows();
    }

    /* Play and its line, kept last in the slide, under the newest part,
       and scrolled into sight when it's their turn (only ever down, and
       only inside the notes: the page itself never jumps). */
    function placeMore() {
      if (!moreBox) return;
      moreBox.hidden = !mode;
      if (!mode) { if (moreBox.parentNode) moreBox.remove(); return; }
      if (moreBox.parentNode !== body || moreBox.nextSibling) body.appendChild(moreBox);
      if (busy || !moreBox.getBoundingClientRect || !body.getBoundingClientRect) return;
      var b = body.getBoundingClientRect(), m = moreBox.getBoundingClientRect();
      if (m.bottom > b.bottom) body.scrollTop += m.bottom - b.bottom + 12;
    }

    function drawPlayed() {
      var secs = sectionsHere(), shown = Math.min(shownHere(), secs.length);
      var key = "play\n" + theme + "\n" + at + "\n" + shown + "\n" + pages()[at];
      paintPlayer();
      lectureLook(pages()[at]);
      if (key === drawn) return Promise.resolve(true);
      var turned = drawn !== null;
      drawn = key;
      setTheme(body, theme);
      body.textContent = "";
      if (!shown) body.appendChild(el("p", "reveal-start dim", "Press ▶ Play to start this slide."));
      var parts = secs.slice(0, shown).map(function (sec) {
        var part = el("div", "reveal-part");
        body.appendChild(part);
        return render(part, sec, { theme: "" });
      });
      return Promise.all(parts).then(function () {
        if (turned) body.scrollTop = 0;
        placeMore();                      // under the parts drawn just now
        arrows();                         // a tests card played in, or there already
        return true;
      });
    }

    function playNext() {
      var secs = sectionsHere();
      if (busy || !mode || at !== reached.slide || reached.played >= secs.length || checksHold()) return;
      busy = true;
      var sec = secs[reached.played];
      reached.played += 1;
      saveReached();
      var start = body.querySelector(".reveal-start");
      if (start) start.remove();
      var part = el("div", "reveal-part");
      body.appendChild(part);
      drawn = "play\n" + theme + "\n" + at + "\n" + reached.played + "\n" + pages()[at];
      paintPlayer();
      playing = {};
      var ctl = playing;
      lectureLook(pages()[at]);
      render(part, sec, { theme: "" }).then(function () {
        readNew(part);                    // its captions read as it plays in, with Read to me on
        return animateIn(part, mode, body, ctl, speed);
      }).then(function () {
        if (playing === ctl) playing = null;
        busy = false;
        paintPlayer();
      });
    }

    /* The teacher's Skip: the part playing now, at once; between parts, the
       whole of this slide — so the next slide is open to them. */
    function skipAhead() {
      if (!mode || !skippable()) return;
      if (busy) {
        if (playing && playing.finish) playing.finish();
        return;
      }
      if (at !== reached.slide) return;
      reached.played = sectionsHere().length;
      saveReached();
      drawPlayed();
    }

    /* The teacher's preview only: this slide unplayed again, so a slide
       they've changed can be watched again. Without it a slide once played
       showed whole for good — moving the cursor back to edit it, the
       teacher could never see their change play. */
    function replaySlide() {
      if (!mode || !skippable() || busy) return;
      reached = { slide: at, played: 0 };
      saveReached();
      drawPlayed();
    }

    /* Reading slides full width (opts.wide; the teacher, Nov 2026: "make
       the notes take up the whole screen until the warmup slide is
       reached ... this will allow us to increase font sizes"). A slide is
       for reading when it comes before the first slide with work in
       main.py: a tests card that grades it (not a ```tests try, typed on
       the slide) or a `:::pop editor` step — a warm-up, an exercise or a
       challenge. Notes with no such slide are reading to the end, every
       slide wide, WHEN the slides hold work of their own: a question
       (```quiz), a Try It (```tests try), a puzzle or a prediction (Dec
       2026, the teacher: an Inf Sys quiz of questions only "is not
       displaying full screen"; a review with only Try Its had lost it
       before). Slides with none of that are an assignment's instructions
       for main.py with no tests (the teacher gives those), so the editor
       stays — wide would hide it for good. Notes with no `---` aren't
       slides (`cut` is empty), so a README is never wide either (`at <
       first`, 0 < 0). The page is told with an "ide-notes-wide" event, and
       does the widening.
       AFTER the first work slide, a slide goes wide again when it holds no
       work in main.py but does hold work or teaching of its own: a Try It,
       a puzzle, a prediction, a question, a lecture or a scene (`ownWork`;
       Dec 2026, the teacher: v23 lessons put Coding Exercise 1 halfway, and
       every slide after it, Step 3's teaching and Puzzle 3 included, stayed
       split, the editor taking two thirds of the screen from slides that
       never use it). A slide of plain words there keeps the editor: it may
       be an exercise's directions running onto a second slide. */
    var WORK = /^ {0,3}(`{3,}|~{3,})[ \t]*tests([ \t]+(exercise|bonus)\b[^\n]*)?[ \t]*$|^\s*:::\s*pop\s+editor\b/im;
    var ON_SLIDE = /^ {0,3}(`{3,}|~{3,})[ \t]*(quiz|puzzle|tests[ \t]+try|\w+[ \t]+predict)\b/im;
    var LECTURE = /^\s*:::\s*lecture\b|^ {0,3}(`{3,}|~{3,})[ \t]*scene\b/im;
    function ownWork(text) { return !WORK.test(text) && (ON_SLIDE.test(text) || LECTURE.test(text)); }
    var wideSaid = null;
    function wideOn() {
      var o = opts && opts.wide;
      return typeof o === "function" ? !!o() : !!o;
    }
    function announceWide() {
      var first = -1;
      for (var i = 0; i < cut.length; i++) if (WORK.test(cut[i])) { first = i; break; }
      if (first < 0 && cut.some(function (c) { return ON_SLIDE.test(c); })) first = cut.length;
      var wide = wideOn() && first > 0 && (at < first || (at < cut.length && ownWork(cut[at])));
      if (wide === wideSaid || typeof document.dispatchEvent !== "function") return;
      wideSaid = wide;
      var ev;
      try { ev = new CustomEvent("ide-notes-wide", { detail: { wide: wide } }); }
      catch (e) { ev = document.createEvent("CustomEvent"); ev.initCustomEvent("ide-notes-wide", false, false, { wide: wide }); }
      document.dispatchEvent(ev);
    }

    function draw() {
      announceWide();
      if (mode) return drawPlayed();
      var text = cut.length ? cut[at] : takeTheme(md).body;
      setTheme(bar, theme);       // the arrows under a themed deck match it
      bar.hidden = !cut.length;
      if (cut.length) {
        pos.textContent = (at + 1) + " / " + cut.length;
        prev.disabled = at <= 0 || pinned >= 0;
      }
      arrows();
      // The theme is part of what is on screen: changing only the theme
      // line must redraw, though no slide's text changed.
      var key = theme + "\n" + text;
      lectureLook(text);
      if (key === drawn) return Promise.resolve(true);
      var turned = drawn !== null && drawn.slice(drawn.indexOf("\n") + 1) !== text, fresh = turned || drawn === null;
      drawn = key;
      return render(body, text, { theme: theme }).then(function (ok) {
        if (turned) body.scrollTop = 0;   // a new slide starts at its top
        arrows();                         // its tests card is there now
        if (fresh) readNew(body);         // a slide come to, not one redrawn
        return ok;
      });
    }

    function paintBar() {
      if (!mode) return;
      setTheme(bar, theme);
      bar.hidden = !cut.length;
      if (cut.length) {
        pos.textContent = (at + 1) + " / " + cut.length;
        prev.disabled = at <= 0 || busy || pinned >= 0;
      }
      paintPlayer();
    }

    function go(i) {
      if (!cut.length) return Promise.resolve(true);
      if (pinned >= 0) i = pinned;          // whoever asked: the teacher's slide
      at = Math.max(0, Math.min(cut.length - 1, i));
      paintBar();
      return draw();
    }

    function step(by) {
      if (!cut.length || busy) return;   // pinned: go() holds them
      if (by > 0 && unfinished()) { playNext(); return; }   // checksHold is playNext's own guard
      if (by > 0 && checksHold()) return;
      // Through, so this slide holds nothing any more — checks or none.
      if (lockOn && by > 0 && at >= unlocked) {
        unlocked = at + 1;
        saveUnlocked();
      }
      var was = at;
      // Onto the slide after the furthest one reached: it's the new furthest, unplayed.
      if (mode && by > 0 && at === reached.slide && at + 1 < cut.length) {
        reached = { slide: at + 1, played: 0 };
        saveReached();
      }
      go(at + by);
      if (at !== was && moved) moved(at);
    }
    prev.addEventListener("click", function () { step(-1); });
    next.addEventListener("click", function () { step(1); });

    /* REWATCH THE SCENE (Dec 2026, the teacher: a student "can't see the
       final hint (show code) until they rewatch the scene"). hints.js asks
       before offering the code: the lecture slide that taught this step is
       the nearest one at or before it with a scene. rewatch(done) goes
       there and puts a bar over the slide — "↩ Back to my step", greyed
       out until a scene on it has been played to its end (scene-done) —
       which brings them back and calls done. Moving away by the arrows
       instead just leaves it unwatched. */
    function lectureBefore() {
      if (!ownReading || pinned >= 0 || !cut.length) return -1;
      for (var i = at; i >= 0; i--) if (isLecture(cut[i]) && /^ {0,3}(`{3,}|~{3,})[ \t]*scene[ \t]*$/im.test(cut[i])) return i;
      return -1;
    }
    function rewatch(done) {
      var to = lectureBefore(), from = at;
      if (to < 0) return false;
      Promise.resolve(go(to)).then(function () {
        if (at !== to) return;
        var strip = el("div", "rewatch-bar");
        strip.appendChild(el("span", "rewatch-say", "📺 Watch the scene again to the end, then go back to your step."));
        var back = el("button", "btn rewatch-back", "↩ Back to my step");
        back.type = "button";
        back.disabled = true;
        strip.appendChild(back);
        body.insertBefore(strip, body.firstChild);
        body.addEventListener("scene-done", function ready() {
          body.removeEventListener("scene-done", ready);
          back.disabled = false;
          back.classList.add("is-ready");
          strip.querySelector(".rewatch-say").textContent = "✓ Watched. Your step is waiting.";
        });
        back.addEventListener("click", function () {
          Promise.resolve(go(from)).then(function () { if (moved) moved(at); if (done) done(); });
        });
      });
      return true;
    }
    var api = {
      rewatch: rewatch,
      canRewatch: function () { return lectureBefore() >= 0; },
      show: function (text, i) {
        md = text || "";
        noteTryOrder(md);
        // The robot puzzles' key writes moves as this lesson does (puzzle.js THE ROBOT'S KEY).
        if (window.IDEPuzzle && window.IDEPuzzle.notes) window.IDEPuzzle.notes(md);
        var head = takeHeader(md);
        theme = head.theme;
        var wasMode = mode;
        mode = wanted() ? head.animate : "";
        speed = head.speed;
        var wasLock = lockOn;
        lockOn = lockWanted() && head.locked && !head.quiz;
        quizOn = head.quiz;
        if (window.IDENotesChecks && window.IDENotesChecks.setQuiz) window.IDENotesChecks.setQuiz(quizOn);
        if (lockOn && !wasLock) unlocked = loadUnlocked();
        var c = slides(md);
        // One slide is not slides, as everywhere else.
        cut = c.length >= 2 ? c : [];
        if (mode) {
          if (!wasMode) {
            // Opened where they got to: the furthest slide, as far as they'd played it.
            reached = loadReached();
            reached.slide = Math.min(reached.slide, pages().length - 1);
            at = reached.slide;
          }
          reached.played = Math.min(reached.played, sections(pages()[reached.slide]).length);
        } else if (wasMode) {
          drawn = null;
        }
        if (typeof i === "number") {
          if (!mode) at = i;
          else if (skippable()) {
            // The teacher's preview following their cursor: straight to that
            // slide, unplayed if it's past the furthest they'd reached.
            at = Math.max(0, Math.min(i, pages().length - 1));
            if (at > reached.slide) {
              reached = { slide: at, played: 0 };
              saveReached();
            }
          }
        }
        at = Math.max(0, Math.min(at, cut.length - 1));
        paintBar();
        return draw();
      },
      go: go,
      /* What the slide bar's ◀ ▶ do (by -1 or 1): ▶ plays the slide's next
         part first and is held by the lock, where go() is neither. For a
         page's arrow keys (offline_lesson.js): lesson.js's → calls go(),
         which turned the slide with its parts unplayed and its ▶ Play hidden. */
      step: step,
      /* Turns to slide i if the reader may go there: back, always; ahead,
         only as far as the lock (`locked: yes`) and the player (`animate:`)
         have let them. Check my work turns to a failing check this way
         (checks_in_notes.js), and must never skip them past a held slide.
         True when it turned. */
      reach: function (i) {
        if (!cut.length || i < 0 || i >= cut.length || i === at || pinned >= 0) return false;
        if (i > at && mode && i > reached.slide) return false;
        // Held only by a slide on the way that has checks, a prediction or cards
        // and isn't passed: one with neither holds nothing, as its own arrow doesn't.
        for (var j = Math.max(at, unlocked); lockOn && j < i; j++)
          if (TESTS_FENCE.test(cut[j]) || PREDICT_FENCE.test(cut[j]) || CARDS_FENCE.test(cut[j]) || PUZZLE_FENCE.test(cut[j]) || GUESS_FENCE.test(cut[j])) return false;
        go(i);
        if (moved) moved(at);
        return true;
      },
      /* Hold the reader on slide i (from 0), or let go with -1. */
      pin: function (i) {
        var was = pinned;
        pinned = typeof i === "number" && i >= 0 ? i : -1;
        if (pinned === was) return Promise.resolve(true);
        if (pinned >= 0 && cut.length && at !== Math.min(pinned, cut.length - 1)) {
          var turned = go(pinned);
          if (moved) moved(at);
          return turned;
        }
        if (cut.length) prev.disabled = at <= 0 || busy || pinned >= 0;
        arrows();
        return Promise.resolve(true);
      },
      pinned: function () { return pinned; },
      at: function () { return at; },
      count: function () { return cut.length; },
      onMove: function (fn) { moved = fn; },
      bar: bar
    };
    if (ownReading) rewatchView = api;
    return api;
  }

  /* One section, played into view: word by word ("words") or letter by
     letter ("type"). A code block, a question, a table or a picture comes
     in whole, and so does what the teacher wrapped in :::pop, with its pop.
     Hidden with visibility, not display, so nothing jumps as it appears.
     Someone whose computer asks for reduced motion gets the section at
     once. Resolves when it's all in — or at once, everything shown, when
     `ctl.finish()` is called (the teacher's Skip). */
  var TEXT_BLOCKS = { P: 1, H1: 1, H2: 1, H3: 1, H4: 1, H5: 1, H6: 1, UL: 1, OL: 1, BLOCKQUOTE: 1, DL: 1 };

  function animateIn(part, how, scroller, ctl, speed) {
    var still = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (still) return Promise.resolve();
    var ms = SPEEDS[speed] || SPEEDS.normal;
    var WORD_MS = ms.word, CHAR_MS = ms.letter, BLOCK_MS = ms.block;
    var steps = [];   // [element, delay, after?]
    function hide(node) { node.classList.add("reveal-hidden"); }
    function splitText(node) {
      Array.prototype.slice.call(node.childNodes).forEach(function (child) {
        if (child.nodeType === 3) {
          // Array.from, not split(""): split cuts an emoji in half, and the
          // two halves drew as "\uFFFD\uFFFD Copy to editor" (Dec 2026).
          var bits = how === "type" ? Array.from(child.nodeValue) : child.nodeValue.split(/(\s+)/);
          var frag = document.createDocumentFragment();
          bits.forEach(function (bit) {
            if (!bit) return;
            if (how !== "type" && /^\s+$/.test(bit)) { frag.appendChild(document.createTextNode(bit)); return; }
            var span = el("span", "reveal-bit", bit);
            hide(span);
            frag.appendChild(span);
            steps.push([span, how === "type" ? (/\s/.test(bit) ? 0 : CHAR_MS) : WORD_MS]);
          });
          child.parentNode.replaceChild(frag, child);
        } else if (child.nodeType === 1) {
          if (child.classList.contains("reveal-pause")) {
            steps.push([child, ms.pause * (Number(child.getAttribute("data-beats")) || 1)]);
          } else if (/^(IMG|INPUT|IFRAME|SVG)$/i.test(child.tagName)) {
            hide(child);
            steps.push([child, BLOCK_MS]);
          } else {
            splitText(child);
          }
        }
      });
    }
    // The section's blocks, inside however many wrappers the rendering made.
    function blocks(node) {
      var out = [];
      Array.prototype.forEach.call(node.children, function (c) {
        if (c.classList.contains("reveal-part")) out = out.concat(blocks(c));
        else out.push(c);
      });
      return out;
    }
    blocks(part).forEach(function (block) {
      if (TEXT_BLOCKS[block.tagName]) {
        splitText(block);
      } else {
        hide(block);
        steps.push([block, BLOCK_MS, block.classList.contains("pop-box") ? "reveal-pop" : ""]);
      }
    });
    return new Promise(function (resolve) {
      var i = 0, timer = null, over = false;
      if (ctl) ctl.finish = function () {
        if (over) return;
        over = true;
        clearTimeout(timer);
        Array.prototype.forEach.call(part.querySelectorAll(".reveal-hidden"), function (n) { n.classList.remove("reveal-hidden"); });
        resolve();
      };
      function nextStep() {
        if (over) return;
        if (i >= steps.length) { over = true; return resolve(); }
        var s = steps[i++];
        timer = setTimeout(function () {
          s[0].classList.remove("reveal-hidden");
          if (s[2]) s[2].split(" ").forEach(function (c) { if (c) s[0].classList.add(c); });
          // Keep what's appearing in view, a word now and then.
          if (scroller && (i % 8 === 0 || s[1] === BLOCK_MS || s[2])) {
            var r = s[0].getBoundingClientRect(), box = scroller.getBoundingClientRect();
            if (r.bottom > box.bottom) scroller.scrollTop += r.bottom - box.bottom + 24;
          }
          nextStep();
        }, s[1]);
      }
      nextStep();
    });
  }

  // ------------------------------------------------- questions in the notes
  /* A ```quiz block is a question (quiz.py has the format, and why). By the
     time a student's page has one, the server has taken the answer key out
     and put an `id:` line in, so what arrives here can be shown but not
     marked: every answer goes to /api/quiz/answer and the server says right
     or wrong. A block that still HAS its key is the teacher's own copy — the
     editor, or the "Class sees" pane — and is shown as a preview with the
     answer behind a button, because that screen is often on the projector.

     parseQuiz must read a block exactly as quiz.parse does. test_quiz.py
     runs both on the same blocks. */
  var FENCE = /^ {0,3}(`{3,}|~{3,})(.*)$/;

  /* The Try It steps (```tests try) in the notes being shown, in order, by
     their text (trimmed). checks_in_notes.js asks which one comes before a
     box's, so an empty box starts with that step's code wherever it is —
     v14 puts each step on a slide of its own (the teacher, Nov 2026: "the
     difficulty will be carrying over the previous editor box text into the
     next slide"; "it just applies to the try it slides bc those are all
     related code"). */
  var tryOrder = [], tryStarts = [];
  /* A ```try-start block before a Try It step is what that step's box
     starts with, instead of the step before's code (the teacher, Nov 2026,
     for the JavaScript unit: the first box starts with the lesson's starter
     page, and students type the JavaScript inside its <script>). Never
     drawn on the slide (enhanceQuizzes takes it out). */
  function noteTryOrder(md) {
    var out = [], starts = [], start = null, lines = String(md || "").replace(/\r\n?/g, "\n").split("\n"), i = 0;
    while (i < lines.length) {
      var f = FENCE.exec(lines[i]);
      var isTry = f && /^\s*tests\s+try\s*$/i.test(f[2]), isStart = f && /^\s*try-start\s*$/i.test(f[2]);
      if (isTry || isStart) {
        var body = [], fence = f[1];
        i++;
        while (i < lines.length) {
          var g = FENCE.exec(lines[i]);
          if (g && g[1][0] === fence[0] && g[1].length >= fence.length && !g[2].trim()) break;
          body.push(lines[i]);
          i++;
        }
        if (isStart) start = body.join("\n");
        else { out.push(body.join("\n").trim()); starts.push(start); start = null; }
      }
      i++;
    }
    tryOrder = out;
    tryStarts = starts;
  }
  /* What this step's box starts with, when the notes give one (```try-start). */
  function tryStart(text) {
    var at = tryOrder.indexOf(String(text || "").trim());
    return at < 0 ? null : tryStarts[at];
  }
  /* The step before this one's text: null for the first step, undefined
     when this step isn't in the notes being shown (then the page guesses). */
  function tryBefore(text) {
    var at = tryOrder.indexOf(String(text || "").trim());
    if (at < 0) return undefined;
    return at === 0 ? null : tryOrder[at - 1];
  }
  var CHOICE = /^[-*+]\s+\[([ xX])\]\s+(.*)$/;
  var ANSWER = /^answer\s*:\s*(.*)$/i;
  var POINTS = /^points?\s*:\s*(\d{1,4}(?:\.\d{1,2})?)\s*$/i;
  var QID = /^id\s*:\s*([0-9a-f]{12})\s*$/;
  var LONG = /^type\s*:\s*(long|essay)\s*$/i;
  var TYPE = /^type\s*:\s*(blanks?|fill|match|matching|order|parsons|bug|sort|groups?|predict)\s*$/i;
  var PAIR = /^[-*+]\s+(.+?)\s+->\s+(.+)$/;
  var MATCHL = /^match\s*:\s*(.+)$/i;
  var OPTION = /^option\s*:\s*(.+)$/i;
  var BLANK = /\[\[([^\[\]\n]*)\]\]/g;
  var ITEM = /^[-*+] (.*)$/;
  var LINEQ = /^(?:line|item)\s*:\s?(.*)$/i;
  var GROUP = /^group\s*:\s*(.+)$/i;
  var BUGQ = /^bugs?\s*:\s*([\d,\s]+)$/i;
  var KINDS = { blank: "blank", blanks: "blank", fill: "blank", match: "match", matching: "match",
                order: "order", parsons: "order", bug: "bug", sort: "sort", group: "sort", groups: "sort",
                predict: "predict" };

  /* quiz.py's _fnv and scramble, exactly: the shuffled order of an order or
     sort question is part of its id, so the teacher's preview must shuffle
     the way the server will. FNV-1a over UTF-8, not SHA-1, because the
     browser has no synchronous SHA-1. */
  function fnv(text) {
    var bytes = new TextEncoder().encode(text), h = 0x811c9dc5;
    for (var i = 0; i < bytes.length; i++) h = Math.imul(h ^ bytes[i], 0x01000193) >>> 0;
    return h >>> 0;
  }
  function scramble(things) {
    var idx = things.map(function (_, i) { return i; });
    var keys = things.map(function (t, i) { return fnv(i + "\0" + t); });
    idx.sort(function (a, b) { return keys[a] - keys[b] || a - b; });
    var out = idx.map(function (i) { return things[i]; });
    var mixed = things.some(function (t) { return t !== things[0]; });
    if (mixed && out.every(function (t, i) { return t === things[i]; })) out = out.slice(1).concat(out.slice(0, 1));
    return out;
  }
  /* The language of the first fenced code in a prompt: the word after the fence. */
  function codeLang(prompt) {
    var m = String(prompt || "").match(/^ {0,3}(?:`{3,}|~{3,})\s*([\w+-]*)/m);
    return m ? m[1] : "";
  }
  /* The lines of the first fenced code in a prompt (quiz.py, code_lines). */
  function codeLines(prompt) {
    var inner = null, found = null, lines = String(prompt || "").split("\n");
    for (var i = 0; i < lines.length; i++) {
      var f = lines[i].match(FENCE);
      if (f) {
        if (inner === null) { inner = f[1]; found = []; continue; }
        if (f[1].charAt(0) === inner.charAt(0) && f[1].length >= inner.length) return found;
      } else if (inner !== null) found.push(lines[i]);
    }
    return found || [];
  }

  function parseQuiz(body) {
    var lines = String(body || "").replace(/\r\n?/g, "\n").split("\n");
    var q = { id: "", prompt: "", choices: [], correct: [], answers: [],
              points: 1 };
    var prompt = [], inner = null, long = false, typed = "";
    var lefts = [], rights = [], options = [];
    var ordered = [], shownItems = [], groups = [], itemGroups = [], bugs = [];
    lines.forEach(function (ln) {
      var s = ln.trim(), m;
      var f = ln.match(FENCE);
      if (f) {
        if (inner === null) inner = f[1];
        else if (f[1].charAt(0) === inner.charAt(0)
                 && f[1].length >= inner.length) inner = null;
        prompt.push(ln);
        return;
      }
      if (inner !== null) { prompt.push(ln); return; }
      // Lines and items before choices, as quiz.parse: `- [1, 2]` is code.
      var bare = ln.replace(/^\s+/, "");
      if (typed === "order" || typed === "sort") {
        if ((m = bare.match(ITEM)) && m[1].trim()) {
          if (typed === "order") ordered.push(m[1].replace(/\s+$/, ""));
          else { shownItems.push(m[1].trim()); itemGroups.push(groups.length ? groups[groups.length - 1] : ""); }
          return;
        }
        if ((m = bare.match(LINEQ)) && m[1].trim()) {
          shownItems.push(typed === "order" ? m[1].replace(/\s+$/, "") : m[1].trim());
          itemGroups.push(null);
          return;
        }
      }
      if (typed === "sort" && (m = s.match(GROUP))) { groups.push(m[1].trim()); return; }
      if (typed === "bug" && (m = s.match(BUGQ))) {
        m[1].split(/[,\s]+/).forEach(function (b) { if (b) bugs.push(b); });
        return;
      }
      if ((m = s.match(CHOICE))) {
        q.choices.push(m[2].trim());
        if (m[1] !== " ") q.correct.push(m[2].trim());
      } else if ((m = s.match(ANSWER))) {
        if (m[1].trim()) q.answers.push(m[1].trim());
      } else if ((m = s.match(POINTS))) {
        q.points = parseFloat(m[1]);
      } else if ((m = s.match(QID))) {
        q.id = m[1];
      } else if (LONG.test(s)) {
        long = true;
      } else if ((m = s.match(TYPE))) {
        typed = KINDS[m[1].toLowerCase()];
      } else if (typed === "match" && (m = s.match(PAIR))) {
        lefts.push(m[1].trim());
        rights.push(m[2].trim());
      } else if (typed === "match" && (m = s.match(MATCHL))) {
        lefts.push(m[1].trim());
      } else if (typed === "match" && (m = s.match(OPTION))) {
        options.push(m[1].trim());
      } else {
        prompt.push(ln);
      }
    });
    while (prompt.length && !prompt[0].trim()) prompt.shift();
    while (prompt.length && !prompt[prompt.length - 1].trim()) prompt.pop();
    q.prompt = prompt.join("\n");
    q.options = [];
    // A long response is marked by hand: no key, so none is kept (quiz.parse).
    if (long) {
      q.choices = []; q.correct = []; q.answers = [];
      q.kind = "long";
    } else if (typed === "blank") {
      // Each [[...]] is a blank and its key; [[]] is one already redacted.
      q.choices = []; q.correct = [];
      q.answers = [];
      q.prompt.replace(BLANK, function (_, b) {
        q.answers.push(b.split("|").map(function (a) { return a.trim(); })
                        .filter(function (a) { return a; }));
        return _;
      });
      q.kind = "blank";
    } else if (typed === "match") {
      // As quiz.parse: the right for each left, and every right and option
      // sorted, so neither order nor place gives a pair away.
      q.choices = lefts; q.correct = rights; q.answers = [];
      q.options = rights.concat(options).filter(function (o, i, all) {
        return all.indexOf(o) === i;
      }).sort();
      q.kind = "match";
    } else if (typed === "order") {
      q.answers = [];
      if (ordered.length) { q.choices = scramble(ordered); q.correct = ordered; }
      else { q.choices = shownItems.slice(); q.correct = []; }
      q.kind = "order";
    } else if (typed === "sort") {
      q.answers = groups;
      if (itemGroups.some(function (g) { return g; })) {
        var pairs = [];
        shownItems.forEach(function (it, i) { if (itemGroups[i]) pairs.push([it, itemGroups[i]]); });
        var shuffled = scramble(pairs.map(function (p) { return p[0]; }));
        q.correct = shuffled.map(function (it) {
          for (var k = 0; k < pairs.length; k++) {
            if (pairs[k][0] === it) return pairs.splice(k, 1)[0][1];
          }
          return "";
        });
        q.choices = shuffled;
      } else { q.choices = shownItems.slice(); q.correct = []; }
      q.kind = "sort";
    } else if (typed === "predict") {
      // A short answer about the question's code (quiz.parse): answer: is what it prints.
      q.choices = []; q.correct = [];
      q.kind = "predict";
    } else if (typed === "bug") {
      q.choices = []; q.answers = [];
      q.correct = bugs.map(function (b) { return b.replace(/^0+/, "") || "0"; });
      q.kind = "bug";
    } else {
      q.kind = q.choices.length ? "choice" : "text";
    }
    q.hasKey = q.kind === "blank"
      ? q.answers.some(function (a) { return a.length; })
      : q.kind === "match" ? rights.length > 0
      : q.kind === "order" || q.kind === "sort" || q.kind === "bug" ? q.correct.length > 0
      : !!(q.correct.length || q.answers.length);
    return q;
  }

  /* Where answers go, set by the page: the assignment's slug, and whether
     anyone is signed in. No assignment means nowhere to record an answer. */
  var quizCtx = { assignment: "", signedIn: false, viewOnly: false };
  var mine = null;            // promise of {qid: result}, fetched once
  var answered = {};          // qid -> {response, correct, earned, points}
  var pending = {};           // qid -> what is typed or picked, not yet sent
  var widgetCount = 0;

  function setQuizContext(ctx) {
    quizCtx = { assignment: (ctx && ctx.assignment) || "",
                signedIn: !!(ctx && ctx.signedIn),
                viewOnly: !!(ctx && ctx.viewOnly),
                // What a view-only question says under it (an offline lesson: its answer key).
                viewOnlyNote: (ctx && ctx.viewOnlyNote) || "",
                // A teacher's student preview: the level picked there.
                previewLevel: (ctx && ctx.previewLevel) || "" };
    mine = null;
    answered = {};
    levelLoad = null;
    myLevel = "";
  }

  // ---------------------------------------------------------------- levels
  /* LEVELS (v11 lessons, Nov 2026, the teacher's request). An exercise and
     its ★ Challenge are written three times — Easy (the v10wb blanks),
     Medium (fewer hints), Master (write it yourself) — each with its own
     variables, values and tests ("or they will just copy from a neighbor"):

         :::level easy            (or :::level challenge easy)
         …what an easy student sees, its tests included…
         :::end

     The TEACHER decides each student's level, behind the scenes, in the
     class's gradebook (the teacher: "i shouldn't show or allow students to
     pick their level ... let me just do this behind the scenes"): one level
     for the exercise and the challenge both; Easy until set. A student sees
     only that level's boxes and nothing about levels at all — no choice, no
     suggestion. The server says which (/api/level); before it answers the
     boxes stay hidden, so nobody sees the wrong one. Signed out, Easy.
     Where the teacher is looking (no assignment on the page: their editor,
     the library, PresMaker) a small bar over the boxes switches the view
     between levels; nothing is saved. An old lesson's ```level block (the
     choice slide this replaced) draws nothing. */
  var LEVELS = ["easy", "medium", "master"];
  var LEVEL_NAMES = { easy: "Easy", medium: "Medium", master: "Master" };
  var LEVEL_OPEN = /^ {0,3}:::\s*level(?:\s+(exercise|challenge))?\s+(easy|medium|master)\s*$/i;
  var LEVEL_CLOSE = /^ {0,3}:::\s*end\s*$/i;
  var LEVEL_START = "%%LEVELSTART%%", LEVEL_END = "%%LEVELEND%%";
  var myLevel = "";              // the server's answer for this student ("" until it comes)
  var levelLoad = null;          // promise of it
  var levelTeacher = null;       // the page's: () => true where the teacher is looking
  var preview = "easy";          // what a teacher is looking at

  function levelMarks(md) {
    var fence = null;
    return String(md).split("\n").map(function (ln) {
      var f = ln.match(/^ {0,3}(`{3,}|~{3,})/);
      if (f) {
        if (fence === null) fence = f[1];
        else if (f[1].charAt(0) === fence.charAt(0) && f[1].length >= fence.length) fence = null;
        return ln;
      }
      if (fence !== null) return ln;
      var m = ln.match(LEVEL_OPEN);
      if (m) return "\n" + LEVEL_START + ":" + (m[1] || "exercise").toLowerCase() + ":" + m[2].toLowerCase() + "\n";
      if (LEVEL_CLOSE.test(ln)) return "\n" + LEVEL_END + "\n";
      return ln;
    }).join("\n");
  }

  function wrapLevels(root) {
    var marks = Array.prototype.filter.call(root.querySelectorAll("p"), function (p) {
      var t = p.textContent.trim();
      return t.indexOf(LEVEL_START + ":") === 0 || t === LEVEL_END;
    });
    marks.forEach(function (mark) {
      var t = mark.textContent.trim();
      if (!mark.parentNode || t === LEVEL_END) return;
      var bits = t.split(":");
      var box = el("div", "level-part");
      box.setAttribute("data-for", bits[1]);
      box.setAttribute("data-level", bits[2]);
      box.hidden = true;                       // until we know whose it is
      mark.parentNode.insertBefore(box, mark);
      var node = mark.nextSibling;
      while (node && !(node.nodeType === 1 && node.tagName === "P" &&
                       (node.textContent.trim() === LEVEL_END || node.textContent.trim().indexOf(LEVEL_START + ":") === 0))) {
        var after = node.nextSibling;
        box.appendChild(node);
        node = after;
      }
      if (node && node.textContent.trim() === LEVEL_END) node.remove();
      mark.remove();
    });
    Array.prototype.forEach.call(root.querySelectorAll("p"), function (p) {
      if (p.textContent.trim() === LEVEL_END) p.remove();
    });
  }

  function levelMode() {
    if (levelTeacher && levelTeacher()) return "teacher";
    if (!quizCtx.assignment || quizCtx.viewOnly) return "teacher";   // the library, PresMaker, a view-only link
    return quizCtx.signedIn ? "student" : "local";
  }

  function loadLevels() {
    // A teacher's student preview shows the level they picked there.
    if (quizCtx.previewLevel && LEVELS.indexOf(quizCtx.previewLevel) >= 0) {
      myLevel = quizCtx.previewLevel;
      return Promise.resolve(myLevel);
    }
    var mode = levelMode();
    if (mode !== "student") {
      if (mode === "local") myLevel = "easy";
      return Promise.resolve(myLevel);
    }
    if (!levelLoad) {
      levelLoad = fetch("/api/level/" + encodeURIComponent(quizCtx.assignment))
        .then(function (r) { return r.ok ? r.json() : null; })
        .then(function (d) { myLevel = d && LEVELS.indexOf(d.level) >= 0 ? d.level : "easy"; return myLevel; })
        .catch(function () { levelLoad = null; myLevel = "easy"; return myLevel; });
    }
    return levelLoad;
  }

  /* The level whose boxes show: the teacher's view, or the student's level
     ("" until the server has said). The exercise and the challenge share it. */
  function shownLevel() {
    return levelMode() === "teacher" ? preview : myLevel;
  }

  function levelEvent(node) {
    var ev;
    try { ev = new CustomEvent("ide-checks", { bubbles: true }); }
    catch (e) { ev = document.createEvent("Event"); ev.initEvent("ide-checks", true, false); }
    (node || document).dispatchEvent(ev);
  }

  function applyLevels(root) {
    root = root || document;
    var lv = shownLevel(), teacher = levelMode() === "teacher";
    Array.prototype.forEach.call(root.querySelectorAll(".level-part"), function (box) {
      box.hidden = lv !== box.getAttribute("data-level");
      // The teacher's switcher, once, over the first box of each group.
      var prev = box.previousElementSibling;
      var first = !(prev && (prev.classList.contains("level-part") || prev.classList.contains("level-view")));
      if (teacher && first) {
        var bar = el("div", "level-view small");
        bar.appendChild(el("span", "level-view-label", "Teacher view: "));
        LEVELS.forEach(function (l) {
          var b = el("button", "btn small level-view-btn" + (l === lv ? " is-on" : ""), LEVEL_NAMES[l]);
          b.type = "button";
          b.setAttribute("data-level", l);
          b.addEventListener("click", function () { preview = l; applyEverywhere(); });
          bar.appendChild(b);
        });
        bar.appendChild(el("span", "dim", " Each student sees only the level you set for them in the gradebook."));
        box.parentNode.insertBefore(bar, box);
      } else if (teacher && prev && prev.classList.contains("level-view")) {
        Array.prototype.forEach.call(prev.querySelectorAll(".level-view-btn"), function (b) {
          b.classList.toggle("is-on", b.getAttribute("data-level") === lv);
        });
      }
    });
  }
  function applyEverywhere() {
    applyLevels(document);
    // Told from inside each viewer (the event bubbles up to it): a box
    // that just appeared may hold a card the slide's lock must see.
    Array.prototype.forEach.call(document.querySelectorAll(".level-part"), function (n) { levelEvent(n); });
  }

  /* A ```level block (the choice slide from before levels were the
     teacher's): nothing to show. */
  function enhanceLevels(root) {
    Array.prototype.forEach.call(root.querySelectorAll("pre > code.language-level"), function (code) {
      code.parentNode.remove();
    });
  }

  /* {exercise, challenge}: the level showing now ("" before the server has
     said). autograde.js runs only the tests of that level. */
  function shownLevels() {
    var lv = shownLevel();
    return { exercise: lv, challenge: lv };
  }

  /* Copy to editor (Nov 2026, the teacher's request, "especially in the web
     design class"): under the code with blanks in an Easy or Medium box
     (Medium added at the teacher's request), a button that puts that code,
     blanks and all, into the student's editor, so the exercise is filling
     the blanks rather than retyping a dozen lines of HTML around them. Only
     code that HAS blanks, and never Master: Master writes it from the jobs
     in words, which a button would answer. Only where the page
     registered a copier (setCopier: the student's own editor), so a lesson
     page, the library or a view-only link has no button that does nothing.
     The file is the one the box's direction names (`script.js`), if any. */
  var copier = null;           // {copy({code, file}), on()} from the page
  var FILE_NAME = /^[\w./-]+\.(py|html?|css|js|sql|php|txt|csv|json)$/i;
  /* Not only level boxes: code with blanks anywhere on a slide gets the
     button, except in a Master box. A quiz's coding question has no level
     boxes (the teacher, Nov 2026: "if the coding questions on exams are
     medium or easy level they should have that button"), and neither does
     a lesson's warm-up, which the teacher expected the button on too (Inf
     Sys Day 6's warm-up, Nov 2026). A Master-style question is jobs in
     words with no blanks, so it still gets none. A blank is three or more
     underscores: the warm-ups were written with `___`, the exercises with
     `_____`, and only the longer one used to count. */
  var COPY_BLANK = /_{3,}/;   // not BLANK: that name is the [[blank]] questions' (above), and reusing it broke them
  function copyButtons(root) {
    if (!copier || !copier.on()) return;
    Array.prototype.forEach.call((root || document).querySelectorAll("pre > code"), function (code) {
      var pre = code.parentNode;
      if (/language-(text|output|plain|tests|quiz)/.test(code.className || "")) return;
      /* ```php inside (Dec 2026, Web Design 2's v21 PHP lessons): a piece
         that goes INSIDE code already there (a variable in the PHP at the
         top, a badge inside a loop). Copy to editor puts code at the end of
         the page, where that piece would print as text or break the page,
         so it gets no button; the words say where it goes. */
      if (/language-\w+-inside\b/.test(code.className || "")) return;
      if (!COPY_BLANK.test(code.textContent)) return;
      var lv = pre.closest(".level-part");
      if (lv && !/^(easy|medium)$/.test(lv.getAttribute("data-level") || "")) return;
      if (pre.closest(".quiz, .snippet, .tests-card")) return;
      var next = pre.nextElementSibling;
      if (next && next.classList.contains("copy-to-editor")) return;
      var box = lv || root || document, file = "";
      // The file named last BEFORE this code: "In `index.html` … Then in
      // `style.css`:" are two pieces for two files in one box.
      Array.prototype.forEach.call(box.querySelectorAll("code"), function (c) {
        if (c.closest("pre") || !(c.compareDocumentPosition(pre) & Node.DOCUMENT_POSITION_FOLLOWING)) return;
        var t = c.textContent.trim();
        if (FILE_NAME.test(t)) file = t;
      });
      var wrap = el("p", "copy-to-editor");
      var btn = el("button", "btn small copy-to-editor-btn", "📋 Copy to editor");
      btn.type = "button";
      btn.title = file ? "Puts this code, blanks and all, into " + file + " — then fill in every _____"
                       : "Puts this code, blanks and all, into your editor — then fill in every _____";
      btn.addEventListener("click", function () {
        var said = copier && copier.copy({ code: code.textContent.replace(/\n$/, ""), file: file });
        btn.textContent = said === false ? "Open your editor first" : typeof said === "string" ? said : "✓ In your editor — fill in the blanks";
        setTimeout(function () { btn.textContent = "📋 Copy to editor"; }, 2500);
      });
      wrap.appendChild(btn);
      pre.parentNode.insertBefore(wrap, pre.nextSibling);
    });
  }
  function setCopier(c) {
    copier = c && typeof c.copy === "function" ? { copy: c.copy, on: c.on || function () { return true; } } : null;
    copyButtons(document);
  }

  function setLevelTeacher(fn) {
    levelTeacher = typeof fn === "function" ? fn : null;
    applyLevels(document);
  }

  function loadMine() {
    if (!mine) {
      mine = fetch("/api/quiz/" + encodeURIComponent(quizCtx.assignment) + "/mine")
        .then(function (r) { return r.ok ? r.json() : { answers: {} }; })
        .then(function (d) {
          Object.keys(d.answers || {}).forEach(function (k) {
            answered[k] = d.answers[k];
          });
        })
        .catch(function () { mine = null; });
    }
    return mine;
  }

  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  }

  function md(target, text, inline) {
    var html = inline ? window.marked.parseInline(text || "")
                      : window.marked.parse(text || "", { breaks: true });
    target.innerHTML = window.DOMPurify.sanitize(html, SANITIZE);
    hardenLinks(target);
  }

  function pointsText(p) { return p + (p === 1 ? " point" : " points"); }

  /* ```python run (and `predict`, and WebIDE's ```html run): the words
     after the language are lost by the markdown renderer, which keeps only
     the first, so they're joined onto it here (python-run) and the code
     comes out with class language-python-run for the runner to find. Only
     the opening fence's line changes; nothing inside any fence does. */
  function runFences(md) {
    var fence = null;
    return String(md).split("\n").map(function (ln) {
      var f = ln.match(FENCE);
      if (!f) return ln;
      if (fence === null) {
        fence = f[1];
        var w = f[2].trim().split(/\s+/);
        if (w.length === 3 && /^tests$/i.test(w[0]) && /^(exercise|bonus)$/i.test(w[1]) && /^(easy|medium|master)$/i.test(w[2]))
          return ln.slice(0, ln.indexOf(f[1]) + f[1].length) + w.join("-").toLowerCase();
        if (w.length === 2 && (/^(python|py|html)$/i.test(w[0]) && /^(run|predict)$/i.test(w[1]) ||
                              /^(sql|php)$/i.test(w[0]) && /^predict$/i.test(w[1]) ||
                              /^(php|python|html|javascript|js|css|sql)$/i.test(w[0]) && /^inside$/i.test(w[1]) ||
                              /^tests$/i.test(w[0]) && /^(exercise|bonus|try)$/i.test(w[1])))
          return ln.slice(0, ln.indexOf(f[1]) + f[1].length) + w[0].toLowerCase() + "-" + w[1].toLowerCase();
        return ln;
      }
      if (f[1].charAt(0) === fence.charAt(0) && f[1].length >= fence.length && !f[2].trim()) fence = null;
      return ln;
    }).join("\n");
  }

  // ------------------------------------------------------------ checklists
  /* `- [ ] Make the player move` in notes is a box to tick. What's ticked
     is kept in this browser, per page (the assignment, or else the page's
     address) and per item — a student's own record of how far they got,
     not something marked: nothing is sent anywhere. An item the notes
     write as `- [x]` starts ticked. Keyed by the item's words AND its
     place, so two items reading "Test it" are two boxes. */
  function taskKey(text, n) {
    return "pyide-task:" + (quizCtx.assignment || location.pathname) + ":" + fnv(text) + ":" + n;
  }
  function enhanceTasks(root) {
    var seen = {};
    Array.prototype.forEach.call(root.querySelectorAll("span.task-box"), function (spot) {
      var item = spot.closest("li") || spot.parentNode;
      var text = (item.textContent || "").trim();
      var n = seen[text] = (seen[text] || 0) + 1;
      var key = taskKey(text, n);
      var box = el("input", "task-check");
      box.type = "checkbox";
      box.setAttribute("aria-label", text || "Done");
      var stored = null;
      try { stored = localStorage.getItem(key); } catch (e) { stored = null; }
      box.checked = stored === null ? spot.dataset.done === "1" : stored === "1";
      item.classList.add("task-item");
      item.classList.toggle("is-done", box.checked);
      box.addEventListener("change", function () {
        item.classList.toggle("is-done", box.checked);
        try { localStorage.setItem(key, box.checked ? "1" : "0"); } catch (e) { /* this visit only */ }
      });
      spot.parentNode.replaceChild(box, spot);
    });
  }

  // ------------------------------------------------------------ flip cards
  /* A ```cards block: one card per line, `front -> back` (a leading `- `
     is fine). Each card shows its front; a click or a tap turns it over.
     Both sides go through the inline markdown renderer, so `code` and
     **bold** work and nothing else does. No answers are kept: a card is
     for practising, not marking. */
  function parseCards(text) {
    return String(text || "").split("\n").map(function (ln) {
      var m = ln.trim().replace(/^[-*+]\s+/, "").match(/^(.+?)\s+->\s+(.+)$/);
      return m ? { front: m[1].trim(), back: m[2].trim() } : null;
    }).filter(Boolean);
  }
  function enhanceCards(root) {
    Array.prototype.forEach.call(root.querySelectorAll("pre > code.language-cards"), function (code) {
      var cards = parseCards(code.textContent);
      if (!cards.length) return;
      var grid = el("div", "flip-cards");
      cards.forEach(function (c) {
        var card = button("flip-card", undefined, "Click to turn it over");
        var front = el("span", "flip-front");
        var back = el("span", "flip-back");
        md(front, c.front, true);
        md(back, c.back, true);
        card.appendChild(front);
        card.appendChild(back);
        card.setAttribute("aria-pressed", "false");
        card.addEventListener("click", function () {
          var on = !card.classList.contains("is-flipped");
          card.classList.toggle("is-flipped", on);
          card.setAttribute("aria-pressed", String(on));
          /* Turned over once is enough for `locked: yes` (slideView's
             UNFLIPPED), turned back or not. The event is the one a passed
             check sends, so the slide viewer looks again. */
          if (!card.hasAttribute("data-seen")) {
            card.setAttribute("data-seen", "");
            var ev;
            try { ev = new CustomEvent("ide-checks", { bubbles: true }); }
            catch (e) { ev = document.createEvent("Event"); ev.initEvent("ide-checks", true, false); }
            card.dispatchEvent(ev);
          }
        });
        grid.appendChild(card);
      });
      code.parentNode.parentNode.replaceChild(grid, code.parentNode);
    });
  }

  /* SCENES (```scene; Dec 2026, the teacher: "i just want cloud boxes and
     talk boxes above the characters heads, with animation code being typed
     to explain a concept" — no voice, no story). A little stage: the
     characters stand at the bottom, a board above them, and the script
     plays a beat at a time:

         Robo: Every answer from input() goes into a box.    a talk box over Robo
         Ava thinks: Can I open the box twice?                a thought cloud over Ava
         code: rider = input("Rider name: ")                  typed onto the board
         output: Rider name: Jett                             shown under the code
         board: ATX: up to 7 slots                            words on the board (no code)
         clear                                                the board wiped

     The first name is on the left, the next on the right. A name that is
     Robo or Robot is the robot (the puzzles' star); any other name a
     student. ▶ Play / ⏸ Pause, ↺ Replay and ⏭ Skip to the end; played
     through once (or skipped), a `locked: yes` slide lets them on
     (data-seen, as the cards do). No sound, by the teacher's choice. */
  /* A guess (Dec 2026, the teacher chose it from a list of ways to make
     learning stick: "students answer during the scene"). The scene stops
     and the class commits to what happens next BEFORE it's shown — a
     prediction, the strongest thing a scene can ask for:

         code: print("Hi" + rider)
         guess: What will this print?
         - [ ] Hi Jett
         - [x] HiJett
         hint: + adds nothing between the two strings
         output: HiJett

     `- [x]` choices to pick from, or `answer:` lines (any one right) for a
     box to type in; `hint:` lines come out one per wrong try. It goes on
     only once it's right (as a prediction holds its slide), so `locked:`
     still means the scene was watched to the end. The lines under a guess
     belong to it, and only there: anywhere else `answer: …` would be a
     character named "answer" saying something, as it always was. */
  function parseScene(text) {
    var beats = [], names = [];
    String(text || "").split("\n").forEach(function (ln) {
      var t = ln.replace(/\s+$/, ""), m, last = beats[beats.length - 1];
      if (!t.trim() || /^\s*#/.test(t)) return;
      if ((m = /^\s*guess:\s*(.+)$/i.exec(t))) { beats.push({ kind: "guess", text: m[1], choices: [], answers: [], hints: [] }); return; }
      if (last && last.kind === "guess") {
        if ((m = /^\s*-\s*\[( |x|X)\]\s*(.+)$/.exec(t))) { last.choices.push({ text: m[2], right: m[1] !== " " }); return; }
        if ((m = /^\s*answer:\s?(.*)$/i.exec(t))) { last.answers.push(m[1]); return; }
        if ((m = /^\s*hint:\s*(.+)$/i.exec(t))) { last.hints.push(m[1]); return; }
      }
      if (/^\s*clear\s*$/i.test(t)) { beats.push({ kind: "clear" }); return; }
      /* The camera and the cuts (Dec 2026, the teacher, shown a NINJIO
         episode: "can we make our scripts more movie like?"). Parsed before
         a character's line: `zoom: board` would otherwise be someone named
         Zoom saying "board".
           zoom: board | output | Ava    the camera pushes in on it
           wide                          and pulls back out
           card: Two hours earlier…      a black title card between shots
           room: arcade                  a cut to another room
           enter: Leo / exit: Kai        a character walks on or off */
      if (/^\s*wide\s*$/i.test(t)) { beats.push({ kind: "wide" }); return; }
      if ((m = /^\s*zoom:\s*(.+?)\s*$/i.exec(t))) { beats.push({ kind: "zoom", on: m[1] }); return; }
      if ((m = /^\s*card:\s*(.+)$/i.exec(t))) { beats.push({ kind: "card", text: m[1] }); return; }
      if ((m = /^\s*room:\s*(.+?)\s*$/i.exec(t))) { beats.push({ kind: "room", name: m[1].toLowerCase() }); return; }
      if ((m = /^\s*(enter|exit):\s*([A-Za-z][\w.'-]*(?: [A-Za-z][\w.'-]*)?)\s*$/i.exec(t))) {
        var mover = m[2].trim();
        if (names.indexOf(mover) < 0) names.push(mover);
        beats.push({ kind: m[1].toLowerCase(), who: mover });
        return;
      }
      if ((m = /^\s*code:\s?(.*)$/i.exec(t))) { beats.push({ kind: "code", text: m[1] }); return; }
      // board: — words, not code, written on the board the same way (a class that doesn't program).
      if ((m = /^\s*board:\s?(.*)$/i.exec(t))) { beats.push({ kind: "board", text: m[1] }); return; }
      if ((m = /^\s*output:\s?(.*)$/i.exec(t))) { beats.push({ kind: "output", text: m[1] }); return; }
      // What the student TYPES at an input() prompt (Dec 2026, the teacher: typed answers and
      // printed output looked the same, and what went into a file wasn't shown at all).
      // input: goes on the end of the last output line, the prompt, in green with ⏎.
      if ((m = /^\s*input:\s?(.*)$/i.exec(t))) { beats.push({ kind: "input", text: m[1] }); return; }
      // A file, drawn as a sheet of paper beside the output: `file team.txt: Ava` writes a line
      // on it (the sheet appears the first time), `wipe team.txt` is "w" starting it over, and
      // `read team.txt` (or `read team.txt: Ava`, one line) lights up what a read takes.
      // Parsed before a character's line, or `file team.txt: Ava` is someone named "file team.txt".
      if ((m = /^\s*file\s+([\w.\/-]+):\s?(.*)$/i.exec(t))) { beats.push({ kind: "file", name: m[1], text: m[2] }); return; }
      if ((m = /^\s*wipe\s+([\w.\/-]+)\s*$/i.exec(t))) { beats.push({ kind: "wipe", name: m[1] }); return; }
      if ((m = /^\s*read\s+([\w.\/-]+?)(?::\s?(.*))?\s*$/i.exec(t))) { beats.push({ kind: "read", name: m[1], text: m[2] == null ? null : m[2] }); return; }
      // `Ava (confused): …` asks for a pose by name (SCENE_POSES); thinks: is the thought cloud.
      if ((m = /^\s*([A-Za-z][\w.'-]*(?: (?!thinks\b)[A-Za-z][\w.'-]*)?)(\s+thinks)?(?:\s*\((talk|point|think|confused|happy|shocked)\))?:\s*(.+)$/i.exec(t))) {
        var who = m[1].trim();
        if (names.indexOf(who) < 0) names.push(who);
        beats.push({ kind: m[2] ? "think" : "talk", who: who, text: m[4], pose: m[3] ? m[3].toLowerCase() : null });
        return;
      }
      beats.push({ kind: "bad", text: t });
    });
    // A guess nobody can get right would hold the scene, and the slide, for good: said instead.
    beats = beats.map(function (b) {
      if (b.kind !== "guess") return b;
      if (b.choices.length ? b.choices.some(function (c) { return c.right; }) : b.answers.length) return b;
      return { kind: "bad", text: "guess: " + b.text,
               why: b.choices.length ? "A guess needs one choice marked right, - [x]: "
                                     : "A guess needs - [x] / - [ ] choices or an answer: line under it: " };
    });
    // A zoom on nothing in the scene, or a room with no picture, is said, not silently ignored.
    beats = beats.map(function (b) {
      if (b.kind === "zoom" && !/^(board|code|output|terminal)$/i.test(b.on) &&
          !names.some(function (n) { return n.toLowerCase() === b.on.toLowerCase(); }))
        return { kind: "bad", text: "zoom: " + b.on, why: "zoom: needs board, output or the name of someone in the scene: " };
      if (b.kind === "room" && SCENE_ROOMS.indexOf(b.name) < 0)
        return { kind: "bad", text: "room: " + b.name, why: "room: needs one of " + SCENE_ROOMS.join(", ") + ": " };
      return b;
    });
    // The robot always stands on the left, whoever speaks first: it changed
    // sides from one slide to the next otherwise.
    names.sort(function (x, y) { return (/^robo(t)?$/i.test(y) ? 1 : 0) - (/^robo(t)?$/i.test(x) ? 1 : 0); });
    return { beats: beats, names: names.slice(0, 2) };
  }
  // The cast, drawn: the robot, or a student (hair and shirt by their place).
  function actorSvg(name, n) {
    if (/^robo(t)?$/i.test(name)) {
      return '<svg viewBox="0 0 100 130" aria-hidden="true"><line x1="50" y1="6" x2="50" y2="20" stroke="#5b6b7a" stroke-width="4"/>' +
        '<circle cx="50" cy="6" r="6" fill="#f5a623"/><rect x="18" y="20" width="64" height="50" rx="14" fill="#9fb4c7" stroke="#5b6b7a" stroke-width="3"/>' +
        '<rect x="26" y="30" width="48" height="28" rx="8" fill="#1f2d3a"/><circle cx="40" cy="44" r="6" fill="#6ee7f7"/><circle cx="60" cy="44" r="6" fill="#6ee7f7"/>' +
        '<rect x="28" y="74" width="44" height="42" rx="10" fill="#7f98ad" stroke="#5b6b7a" stroke-width="3"/><circle cx="50" cy="92" r="7" fill="#f5a623"/>' +
        '<rect x="8" y="80" width="14" height="30" rx="7" fill="#9fb4c7"/><rect x="78" y="80" width="14" height="30" rx="7" fill="#9fb4c7"/></svg>';
    }
    var hair = ["#5a3825", "#e0b84f", "#1f1f1f"][n % 3], shirt = ["#3b82f6", "#e5484d", "#3fb950"][n % 3];
    return '<svg viewBox="0 0 100 130" aria-hidden="true"><rect x="26" y="70" width="48" height="56" rx="16" fill="' + shirt + '"/>' +
      '<circle cx="50" cy="42" r="26" fill="#f2c9a0"/><path d="M24 40 Q26 12 50 14 Q76 12 76 40 Q70 26 50 26 Q32 26 24 40Z" fill="' + hair + '"/>' +
      '<circle cx="41" cy="44" r="3.5" fill="#222"/><circle cx="59" cy="44" r="3.5" fill="#222"/><path d="M41 55 Q50 62 59 55" stroke="#222" stroke-width="3" fill="none" stroke-linecap="round"/></svg>';
  }
  /* The cast's pictures (static/scene/<who>-<pose>.webp; the teacher's
     Gemini art, cut out by tools/build_scene_art.py). A pose a character
     has no picture for takes the nearest one it has; a name with no
     pictures at all is drawn (actorSvg), as is anyone where the pictures
     can't be loaded (PresMaker's own copy). */
  // The cast with pictures (static/scene/<name>-<pose>.webp, tools/build_scene_art.py). Maya, Leo,
  // Priya, Kai and Lily joined Ava and Sam in Dec 2026 (the teacher: "not just one boy and one girl").
  var STUDENT_POSES = ["talk", "think", "confused", "happy"];
  var SCENE_POSES = { robo: ["talk", "point", "think", "happy"], ava: STUDENT_POSES, sam: STUDENT_POSES,
                      maya: STUDENT_POSES, leo: STUDENT_POSES, priya: STUDENT_POSES, kai: STUDENT_POSES, lily: STUDENT_POSES };
  // The rooms with a picture (static/scene/bg-<name>.webp), for room:.
  var SCENE_ROOMS = ["classroom", "arcade", "space", "fall", "winter", "christmas"];
  var SCENE_NEAR = { shocked: ["confused", "think", "talk"], think: ["think", "confused", "talk"], confused: ["confused", "think", "talk"], point: ["point", "talk"], happy: ["happy", "talk"], talk: ["talk"] };
  var SCENE_BASE = (function () {
    // Guarded: the tests load this file with no page at all.
    var me = typeof document !== "undefined" && document.currentScript && document.currentScript.src;
    return me ? me.replace(/notes\.js(\?.*)?$/, "") : "/static/";
  })();
  function castOf(name) {
    var k = /^robo(t)?$/i.test(name) ? "robo" : String(name).toLowerCase();
    return SCENE_POSES[k] ? k : null;
  }
  function poseSrc(cast, pose) {
    var have = SCENE_POSES[cast], want = SCENE_NEAR[pose] || [pose, "talk"];
    for (var i = 0; i < want.length; i++) if (have.indexOf(want[i]) >= 0) return SCENE_BASE + "scene/" + cast + "-" + want[i] + ".webp";
    return SCENE_BASE + "scene/" + cast + "-talk.webp";
  }
  /* The board's code in color, as the editor colors it (Dec 2026, the
     teacher: "highlighted the way the students would see in the editor").
     One line at a time, so a line being typed is colored as it grows — a
     half-typed string is still a string. CodeMirror isn't on every page a
     scene is (a lesson's), so this is a small tokenizer of its own; the
     colors are the editor's dark theme's (material-darker), which is what
     the dark board looks like. Python, JavaScript (by its words, for the
     whole scene) and HTML (a line starting with <). */
  var HI_PY_KW = /^(False|None|True|and|as|assert|async|await|break|class|continue|def|del|elif|else|except|finally|for|from|global|if|import|in|is|lambda|nonlocal|not|or|pass|raise|return|try|while|with|yield)$/;
  var HI_PY_BI = /^(print|input|len|int|float|str|range|list|dict|set|tuple|type|sum|min|max|abs|round|sorted|open|isinstance|enumerate|zip|bool|self)$/;
  var HI_SQL_KW = /^(SELECT|FROM|WHERE|AND|OR|NOT|IN|IS|NULL|AS|ON|JOIN|INNER|LEFT|ORDER|BY|ASC|DESC|LIMIT|GROUP|HAVING|DISTINCT|INSERT|INTO|VALUES|CREATE|TABLE|PRIMARY|KEY|FOREIGN|REFERENCES|INTEGER|TEXT|REAL|UPDATE|SET|DELETE|DROP|ALTER|LIKE|BETWEEN|UNIQUE|DEFAULT|CHECK)$/i;
  var HI_SQL_BI = /^(COUNT|SUM|AVG|MIN|MAX|ROUND|LENGTH|UPPER|LOWER)$/i;
  var HI_JS_KW = /^(let|const|var|function|return|if|else|for|while|do|of|in|new|class|this|true|false|null|undefined|break|continue|switch|case|default|typeof|async|await|try|catch|throw)$/;
  var HI_JS_BI = /^(console|document|window|alert|prompt|Math|JSON|parseInt|parseFloat|Number|String|Array)$/;
  // PHP (Dec 2026, Web Design 2's PHP lessons got scenes): its own words; a
  // $variable is drawn as a property is, so it stands out from the HTML around it.
  var HI_PHP_KW = /^(echo|print|if|else|elseif|foreach|as|for|while|do|function|return|match|default|include|require|include_once|require_once|true|false|null|new|class|public|private|fn|and|or|not|isset|empty|array)$/i;
  var HI_PHP_BI = /^(count|strlen|strtoupper|strtolower|ucfirst|number_format|round|str_repeat|implode|explode|in_array|array_sum|date|htmlspecialchars|var_dump|print_r)$/;
  function hiEsc(t) { return String(t).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;"); }
  function hiSpan(cls, t) { return t ? '<span class="hi-' + cls + '">' + hiEsc(t) + "</span>" : ""; }
  function sceneLang(beats) {
    var code = beats.filter(function (b) { return b.kind === "code"; }).map(function (b) { return b.text; }).join("\n");
    // SQL first: its statements end with ; too, and the board said
    // script.js over a SELECT and colored it as JavaScript (Dec 2026).
    /* PHP before the rest: `$deal = 39.99;` ends in ; as JavaScript does, and
       the board said script.js over index.php's code (Dec 2026). */
    if (/<\?(php|=)|(^|[^\w{$])\$[A-Za-z_]\w*|^\s*echo\b/m.test(code)) return "php";
    // Python's own `from flask import Flask` starts with FROM too: taken out first, or a
    // Flask scene's board said query.sql and colored its import as SQL (Dec 2026).
    var sqlish = code.replace(/^\s*from\s+[\w.]+\s+import\b.*$/gim, "");
    if (/^\s*(SELECT|INSERT|CREATE|UPDATE|DELETE|DROP|ALTER|FROM|WHERE|ORDER BY|INNER JOIN)\b/im.test(sqlish)) return "sql";
    return /\b(let|const|var|function|console\.|document\.|alert\()|=>|;\s*$/m.test(code) ? "js" : "py";
  }
  function hiLine(text, lang) {
    if (lang === "php" && /<\?|\?>/.test(text)) return hiPhpMixed(text);
    if (/^\s*</.test(text)) return hiHtml(text);
    var out = "", i = 0, n = text.length, js = lang === "js" || lang === "php", sql = lang === "sql", php = lang === "php", prev = "", m;
    if (sql) js = true;   // strings and numbers as JavaScript reads them; words and comments its own
    while (i < n) {
      var c = text[i], rest = text.slice(i);
      if (sql ? rest.slice(0, 2) === "--" : (!js && c === "#") || (js && rest.slice(0, 2) === "//")) { out += hiSpan("comment", rest); break; }
      if (js && !sql && c === "`") {
        // A template literal: its words a string, each ${…} code again.
        var j = i + 1, part = "`";
        while (j < n && text[j] !== "`") {
          if (text[j] === "$" && text[j + 1] === "{") {
            out += hiSpan("string", part); part = "";
            var k = text.indexOf("}", j);
            var inner = k < 0 ? text.slice(j + 2) : text.slice(j + 2, k);
            out += hiSpan("punct", "${") + hiLine(inner, "js") + (k < 0 ? "" : hiSpan("punct", "}"));
            j = k < 0 ? n : k + 1;
            continue;
          }
          part += text[j++];
        }
        if (j < n) { part += "`"; j++; }
        out += hiSpan("string", part);
        i = j; prev = "x"; continue;
      }
      // A string: "…" or '…' (Python's may have an f, r or b in front), to its end or the line's.
      if ((m = (js ? /^("([^"\\]|\\.)*("|$)|'([^'\\]|\\.)*('|$))/ : /^([fFrRbB]{0,2})("([^"\\]|\\.)*("|$)|'([^'\\]|\\.)*('|$))/).exec(rest))
          && !(m[1] && /[\w$]/.test(text[i - 1] || ""))) {
        out += hiSpan("string", m[0]); i += m[0].length; prev = "x"; continue;
      }
      if ((m = /^\d+(\.\d+)?/.exec(rest)) && !/[\w$]/.test(text[i - 1] || "")) { out += hiSpan("number", m[0]); i += m[0].length; prev = "x"; continue; }
      if ((m = /^[A-Za-z_$][\w$]*/.exec(rest))) {
        var w = m[0], after = text.slice(i + w.length);
        var cls = php ? (w.charAt(0) === "$" ? "property" : HI_PHP_KW.test(w) ? "keyword" : HI_PHP_BI.test(w) ? "builtin"
                         : prev === "function" ? "def" : /^\s*\(/.test(after) ? "call" : "")
                : sql ? (HI_SQL_KW.test(w) ? "keyword" : HI_SQL_BI.test(w) ? "builtin" : "")
                : (js ? HI_JS_KW : HI_PY_KW).test(w) ? "keyword"
                : prev === "def" || prev === "class" || prev === "function" ? "def"
                : (js ? HI_JS_BI : HI_PY_BI).test(w) ? "builtin"
                : /^\s*\(/.test(after) ? "call"
                : text[i - 1] === "." ? "property" : "";
        out += cls ? hiSpan(cls, w) : hiEsc(w);
        i += w.length; prev = w; continue;
      }
      if (/[=+\-*\/<>!%&|]/.test(c)) { out += hiSpan("operator", c); i++; continue; }
      if (!/\s/.test(c)) prev = c;
      out += hiEsc(c); i++;
    }
    return out;
  }
  /* A PHP line with its tags on it: `<h2>Hi, <?= $name ?>!</h2>`. The HTML
     outside the tags is drawn as HTML, the code inside them as PHP, and the
     tags themselves as brackets. hiHtml alone read `<?= $name ?>` as one
     odd tag and colored the code as an attribute. */
  function hiPhpMixed(text) {
    // A line that starts in PHP (`$x = 1; ?>`) has no opening tag on it.
    var out = "", re = /<\?(?:php\b|=)?|\?>/g, at = 0, inPhp = !/^\s*</.test(text), m;
    while ((m = re.exec(text))) {
      var piece = text.slice(at, m.index);
      out += inPhp ? hiLine(piece, "php") : hiHtml(piece);
      out += hiSpan("bracket", m[0]);
      inPhp = m[0] !== "?>";
      at = m.index + m[0].length;
    }
    var rest = text.slice(at);
    return out + (inPhp ? hiLine(rest, "php") : hiHtml(rest));
  }
  function hiHtml(text) {
    return text.replace(/(<!--[\s\S]*?(?:-->|$))|(<\/?)([\w-]*)([^>]*)(>?)|([^<]+)/g, function (all, com, open, tag, attrs, close, plain) {
      if (com) return hiSpan("comment", com);
      if (plain) return hiEsc(plain);
      var a = attrs.replace(/([\w-]+)(=?)("[^"]*"?|'[^']*'?)?|([^\w"']+)/g, function (x, name, eq, val, other) {
        if (other) return hiEsc(other);
        return hiSpan("attribute", name) + hiEsc(eq) + (val ? hiSpan("string", val) : "");
      });
      return hiSpan("bracket", open) + hiSpan("tag", tag) + a + hiSpan("bracket", close);
    });
  }

  function enhanceScenes(root) {
    Array.prototype.forEach.call(root.querySelectorAll("pre > code.language-scene"), function (code) {
      var sc = parseScene(code.textContent);
      if (!sc.beats.length) return;
      var lang = sceneLang(sc.beats);
      var wrap = el("div", "scene");
      wrap.setAttribute("data-scene", "");
      var stage = el("div", "scene-stage"), board = el("div", "scene-board");
      var codeEl = el("pre", "scene-code"), outEl = el("pre", "scene-out");
      // With code AND something it prints, types or writes, the board is laid out like the
      // editor: the code on the left, the output as a terminal on the right and each file as
      // a sheet of paper under it. A scene of code alone, or board: words, keeps the one board.
      var has = function (k) { return sc.beats.some(function (b) { return k.indexOf(b.kind) >= 0; }); };
      var split = has(["code"]) && has(["output", "input", "file", "wipe", "read"]);
      var filesEl = null, sheets = {};
      if (split) {
        board.classList.add("is-split");
        var codePane = el("div", "scene-pane scene-pane-code"), side = el("div", "scene-side"), term = el("div", "scene-pane scene-term");
        // A Flask project's Python is app.py (the editor's and the Flask live page's body
        // say ide-flaskide): "main.py" over a route was a file the student doesn't have (Dec 2026).
        var flask = document.body && document.body.classList.contains("ide-flaskide");
        codePane.appendChild(el("div", "scene-pane-tab", lang === "js" ? "script.js" : lang === "sql" ? "query.sql" : lang === "php" ? "index.php" : flask ? "app.py" : "main.py"));
        codePane.appendChild(codeEl);
        term.appendChild(el("div", "scene-pane-tab", "Output"));
        term.appendChild(outEl);
        side.appendChild(term);
        if (has(["file", "wipe", "read"])) { filesEl = el("div", "scene-files"); side.appendChild(filesEl); }
        board.appendChild(codePane);
        board.appendChild(side);
      } else {
        board.appendChild(codeEl);
        board.appendChild(outEl);
      }
      /* The code pane is as wide as the scene's longest code: line from the
         start (Dec 2026, the teacher: "the left panel gets bigger to
         accommodate the text"). A hidden line holding it sets the width; it
         goes back in whenever the code is cleared. Not a .scene-code-line,
         so ties and the camera never see it. */
      var sizer = null;
      if (split) {
        var longest = "";
        sc.beats.forEach(function (b) { if (b.kind === "code" && b.text.length > longest.length) longest = b.text; });
        // Drawn from an attribute (::before), so the board's text stays only what's been typed.
        sizer = el("span", "scene-code-sizer");
        sizer.setAttribute("data-w", longest);
        sizer.setAttribute("aria-hidden", "true");
      }
      function clearCode() { codeEl.textContent = ""; if (sizer) codeEl.appendChild(sizer); }
      function sheet(name) {
        if (sheets[name]) return sheets[name];
        var box = el("div", "scene-sheet"), page = el("pre", "scene-sheet-page");
        box.appendChild(el("div", "scene-sheet-name", "📄 " + name));
        box.appendChild(page);
        (filesEl || board).appendChild(box);
        return (sheets[name] = { el: box, page: page });
      }
      function unread() {
        Array.prototype.forEach.call(board.querySelectorAll(".scene-file-line.is-read"), function (l) { l.classList.remove("is-read"); });
      }
      /* The camera (zoom:/wide): the board and the floor sit in one box that
         is scaled and moved, so pushing in on the board or a face is one
         transform, and the stage's overflow: hidden is the frame. */
      var cam = el("div", "scene-cam");
      stage.appendChild(cam);
      cam.appendChild(board);
      // The characters stand on a floor of their own under the board, so a
      // bubble never covers the board's code (it did in a narrow notes pane).
      var floor = el("div", "scene-floor");
      cam.appendChild(floor);
      // A title card (card:) and the black flash of a cut (room:), over the whole frame.
      var cardEl = el("div", "scene-card");
      cardEl.hidden = true;
      stage.appendChild(cardEl);
      var cutEl = el("div", "scene-cut");
      stage.appendChild(cutEl);
      var actors = {};
      sc.names.forEach(function (name, i) {
        // is-student: drawn taller than the robot (the teacher: "the student needs to be a little taller, their proportion is off").
        var a = el("div", "scene-actor " + (i ? "is-right" : "is-left") + (/^robo(t)?$/i.test(name) ? " is-robo" : " is-student"));
        var bubble = el("div", "scene-bubble");
        bubble.hidden = true;
        var fig = el("div", "scene-figure");
        var cast = castOf(name), img = null;
        if (cast) {
          img = el("img", "scene-art");
          img.alt = "";
          img.src = poseSrc(cast, "talk");
          img.onerror = function () { fig.innerHTML = actorSvg(name, i); fig.classList.remove("has-art"); };
          fig.classList.add("has-art");
          fig.appendChild(img);
          // Every pose fetched now, so a change of pose mid-scene never flickers.
          SCENE_POSES[cast].forEach(function (p) { var pre = new Image(); pre.src = SCENE_BASE + "scene/" + cast + "-" + p + ".webp"; });
        } else fig.innerHTML = actorSvg(name, i);
        a.appendChild(bubble);
        a.appendChild(fig);
        a.appendChild(el("span", "scene-name", name));
        floor.appendChild(a);
        actors[name] = { el: a, bubble: bubble, cast: cast, img: img, fig: fig };
      });
      // Who starts off the stage: anyone whose first beat is enter:.
      var offAtStart = sc.names.filter(function (n) {
        for (var i = 0; i < sc.beats.length; i++) {
          var b = sc.beats[i];
          if (b.who === n && /^(talk|think|enter|exit)$/.test(b.kind)) return b.kind === "enter";
        }
        return false;
      });
      function offstage(name, off) { if (actors[name]) actors[name].el.classList.toggle("is-offstage", off); }
      /* Aiming: measured with the camera put back for a moment (a rect read
         through a transform is the transformed one), then the new transform
         set, which the CSS transition moves to. The frame is never left with
         an empty edge: the move is clamped to the scaled box. */
      var camOn = null;
      function camTarget(on) {
        if (/^(board|code)$/i.test(on)) return board.querySelector(".scene-pane-code") || board;
        if (/^(output|terminal)$/i.test(on)) return board.querySelector(".scene-term") || outEl;
        for (var k in actors) if (k.toLowerCase() === String(on).toLowerCase()) return actors[k].el;
        return null;
      }
      function aim(on, instant) {
        camOn = on;
        var keep = cam.style.transform;
        cam.style.transition = "none";
        cam.style.transform = "none";
        var target = on && camTarget(on);
        var to = "none";
        /* What is still to come on the board this shot (up to the next
           clear, zoom: or wide), put in for the measuring only: hidden,
           but taking its room, and out again before anything is painted.
           Framed on what was typed so far, a zoom: right after a clear or
           a short line like `<body>` pushed in tight, and the long line
           typed next ran off the right of the frame until its beat ended
           (Dec 2026, the teacher: "the zoom feature … is cutting off the
           code", Web Design 1's review). */
        var probes = [];
        if (target && !target.classList.contains("scene-actor")) {
          for (var p = at; p < sc.beats.length; p++) {
            var nb = sc.beats[p];
            if (/^(clear|zoom|wide)$/.test(nb.kind)) break;
            if (nb.kind !== "code" && nb.kind !== "output") continue;
            var probe = el("span", (nb.kind === "code" ? "scene-code-line" : "scene-out-line") + " scene-probe", nb.text);
            probe.style.visibility = "hidden";
            (nb.kind === "code" ? codeEl : outEl).appendChild(probe);
            probes.push(probe);
          }
        }
        if (target) {
          var c = cam.getBoundingClientRect(), r = target.getBoundingClientRect();
          var x = r.left - c.left, y = r.top - c.top, w = r.width, h = r.height;
          var actor = target.classList.contains("scene-actor");
          if (actor) { y = Math.max(0, y - 95); h += 95; x -= 60; w += 120; }   // their bubble too
          else {
            /* The code or the output: framed on its TEXT, never cropped. The
               board and its panes are wider than what's written on them, so
               framing the box left no zoom at all, and letting a close-up
               crop the sides cut an error message off mid-word. */
            var left = Infinity, right = -Infinity;
            Array.prototype.forEach.call(target.querySelectorAll(".scene-code-line, .scene-out-line, .scene-file-line, .scene-pane-tab"), function (l) {
              if (!l.textContent) return;
              var rg = document.createRange();
              rg.selectNodeContents(l);
              var q = rg.getBoundingClientRect();
              if (q.width) { left = Math.min(left, q.left - c.left); right = Math.max(right, q.right - c.left); }
            });
            if (right > left) { x = left - 14; w = right - left + 28; }
          }
          var W = c.width, H = c.height;
          // A guess up over the floor: frame it in what's left above the panel.
          if (!guessEl.hidden && guessEl.offsetHeight) H = Math.max(80, Math.min(H, guessEl.offsetTop - 8));
          if (W && H && w && h) {
            var s = Math.max(1, Math.min(1.9, 0.92 * H / h, (actor ? 0.92 : 0.98) * W / w));
            var tx = Math.min(0, Math.max(W - s * W, W / 2 - s * (x + w / 2)));
            var ty = Math.min(0, Math.max(c.height - s * c.height, H / 2 - s * (y + h / 2)));
            to = "translate(" + tx.toFixed(1) + "px, " + ty.toFixed(1) + "px) scale(" + s.toFixed(3) + ")";
          }
        }
        probes.forEach(function (pr) { if (pr.parentNode) pr.parentNode.removeChild(pr); });
        cam.style.transform = keep;
        void cam.offsetWidth;
        cam.style.transition = instant || still ? "none" : "";
        cam.style.transform = to;
        wrap.classList.toggle("is-zoomed", to !== "none");
      }
      function room(name, instant) {
        if (name) stage.style.setProperty("--scene-art", 'url("' + SCENE_BASE + "scene/bg-" + name + '.webp")');
        else stage.style.removeProperty("--scene-art");
        if (!instant) { cutEl.classList.remove("is-on"); void cutEl.offsetWidth; cutEl.classList.add("is-on"); }
      }
      wrap.appendChild(stage);
      // A guess's question and its choices (or box), under the stage: over it, it would cover the board they need to read.
      /* The guess sits ON the stage, over the floor where the characters
         stand, with the board left in sight above it (Dec 2026, the teacher:
         "the kids have to scroll to see the question"; under the stage, it
         was below the fold on a Chromebook). The camera frames the code in
         what's left above it (aim). */
      var guessEl = el("div", "scene-guess");
      guessEl.hidden = true;
      stage.appendChild(guessEl);
      var asking = false;
      var bar = el("div", "scene-bar");
      var playBtn = button("btn scene-play", "▶ Play", "Play the scene");
      var replayBtn = button("btn scene-replay", "↺ Replay", "Play it again from the start");
      var skipBtn = button("btn scene-skip", "⏭ Skip to the end", "Show the whole scene");
      bar.appendChild(playBtn); bar.appendChild(replayBtn); bar.appendChild(skipBtn);
      wrap.appendChild(bar);
      // A line still being typed when ⏸ was pressed: ▶ finishes it before going on (it was left cut off).
      var pendingType = null;
      /* A talk box or thought cloud waits for a click before the scene goes
         on (Dec 2026, the teacher: "a mandatory click before saying the next
         line"): ▶ Play becomes Next ▶, and a click on the stage does the same. */
      var waiting = false;
      var over = false;   // played to its end (or skipped there); see paint's `paused`
      var at = 0, playing = false, timer = null, still = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      // Played to its end, every time (seen() is the first time only): a 📺 Rewatch listens for it (slideView rewatch).
      function ended() {
        var ev;
        try { ev = new CustomEvent("scene-done", { bubbles: true }); }
        catch (e) { ev = document.createEvent("Event"); ev.initEvent("scene-done", true, false); }
        wrap.dispatchEvent(ev);
      }
      function seen() {
        if (wrap.hasAttribute("data-seen")) return;
        wrap.setAttribute("data-seen", "");
        var ev;
        try { ev = new CustomEvent("ide-checks", { bubbles: true }); }
        catch (e) { ev = document.createEvent("Event"); ev.initEvent("ide-checks", true, false); }
        wrap.dispatchEvent(ev);
      }
      function paint() {
        /* `paused`: ⏸ while the LAST beat was still typing or in its pause
           after (at is already past it, `over` not yet set). It was "at the end" to paint, so Play hid and the scene
           could never finish — never seen, so `locked:` held the slide. */
        var paused = !playing && !over && at >= sc.beats.length;
        playBtn.textContent = waiting ? "Next ▶" : playing ? "⏸ Pause" : paused ? "▶ Keep going" : at >= sc.beats.length ? "▶ Play" : at ? "▶ Keep going" : "▶ Play";
        playBtn.classList.toggle("is-ready", waiting);
        wrap.classList.toggle("is-waiting", waiting);
        // The letterbox: black bars while the scene rolls, as a film's.
        wrap.classList.toggle("is-rolling", playing || waiting || asking);
        // While a guess is up the answer is the only way on: no Play to press past it.
        playBtn.hidden = asking || (at >= sc.beats.length && !playing && !waiting && !paused);
        wrap.classList.toggle("is-asking", asking);
        replayBtn.hidden = !at;
        skipBtn.hidden = at >= sc.beats.length || !canSkip();
        wrap.setAttribute("data-beat", String(at));
      }
      function pose(a, p) {
        if (!a || !a.cast || !a.img || !a.fig.classList.contains("has-art")) return;
        var src = poseSrc(a.cast, p);
        if (a.img.getAttribute("src") !== src) a.img.setAttribute("src", src);
        a.el.setAttribute("data-pose", p);
      }
      function everyone(p) { Object.keys(actors).forEach(function (k) { pose(actors[k], p); }); }
      function reset() {
        clearCode(); outEl.textContent = "";
        Object.keys(actors).forEach(function (k) { actors[k].bubble.hidden = true; actors[k].el.classList.remove("is-talking"); });
        everyone("talk");
        asking = false; guessEl.hidden = true; guessEl.textContent = ""; stage.classList.remove("is-guessing");
        over = false;
        cardEl.hidden = true; cardEl.classList.remove("is-on");
        room(null, true);
        sc.names.forEach(function (n) { offstage(n, offAtStart.indexOf(n) >= 0); });
        aim(null, true);
      }
      // The robot points while the board is written on (the teacher's art: "robo pointing up at the board").
      function teacherPoints() { Object.keys(actors).forEach(function (k) { if (actors[k].cast === "robo") pose(actors[k], "point"); }); }
      /* Tied words (Dec 2026, the teacher: "make both toDenver in the code
         and toDenver in the speech/thinking bubble pop at the same time"):
         text in `backticks` in a talk box or thought cloud that is ALSO on
         the board — a code:, output: or board: line — lights up in both
         places at once, and stays lit while that bubble is up. Only what the
         teacher marked: matching plain words would light "the" and "city"
         everywhere. Text that isn't on the board does nothing (a typo can't
         break a scene). Exact, capitals included. */
      function untie() {
        Array.prototype.forEach.call(board.querySelectorAll(".scene-tie"), function (s) {
          var p = s.parentNode;
          while (s.firstChild) p.insertBefore(s.firstChild, s);
          p.removeChild(s);
          p.normalize();
        });
      }
      // Every place `word` is on this line, wrapped — across the colored
      // tokens' spans too (`${miles}` is three of them): the line's text
      // nodes read as one string, and each hit's piece of each node wrapped.
      function tieIn(line, word, instant) {
        var texts = [], full = "", n, walk = document.createTreeWalker(line, 4 /* NodeFilter.SHOW_TEXT */);
        while ((n = walk.nextNode())) { texts.push({ node: n, at: full.length }); full += n.nodeValue; }
        var parts = [], found = 0;
        for (var i = full.indexOf(word); i >= 0; i = full.indexOf(word, i + word.length)) {
          var mine = [], taken = false;
          texts.forEach(function (t) {
            var a = Math.max(i, t.at) - t.at, z = Math.min(i + word.length, t.at + t.node.nodeValue.length) - t.at;
            if (a >= z) return;
            if (t.node.parentNode.closest(".scene-tie")) taken = true;   // already lit by a longer tied word
            mine.push({ t: t, a: a, z: z });
          });
          if (!taken) { parts = parts.concat(mine); found++; }
        }
        // Last piece first: splitText keeps a node's text before the cut, so
        // the earlier pieces' offsets in it stay right.
        parts.sort(function (x, y) { return x.t.at - y.t.at || x.a - y.a; }).reverse().forEach(function (p) {
          var mid = p.t.node.splitText(p.a);
          mid.splitText(p.z - p.a);
          var s = el("span", "scene-tie" + (instant ? "" : " is-new"));
          mid.parentNode.replaceChild(s, mid);
          s.appendChild(mid);
        });
        return found;
      }
      function tie(bubble, instant) {
        var lines = board.querySelectorAll(".scene-code-line, .scene-out-line, .scene-file-line");
        var words = Array.prototype.filter.call(bubble.querySelectorAll("code"), function (c) { return c.textContent.trim(); });
        // Longest first, so `${miles}` is lit whole before `miles` could take part of it.
        words.sort(function (x, y) { return y.textContent.trim().length - x.textContent.trim().length; }).forEach(function (c) {
          var w = c.textContent.trim(), hit = 0;
          Array.prototype.forEach.call(lines, function (l) { if (l.textContent.indexOf(w) >= 0) hit += tieIn(l, w, instant); });
          if (hit) c.className = "scene-tie" + (instant ? "" : " is-new");
        });
      }
      function say(b, instant) {
        Object.keys(actors).forEach(function (k) { actors[k].el.classList.remove("is-talking"); actors[k].bubble.hidden = true; });
        untie();
        hideGuess();   // the last guess's ✓ stays up through its output, then goes
        var a = actors[b.who] || actors[sc.names[1]] || actors[sc.names[0]];
        if (!a) return;
        // Someone talking off the stage walks on; the camera on someone else, or the board, pulls back so the line is seen.
        a.el.classList.remove("is-offstage");
        if (camOn && camTarget(camOn) !== a.el) aim(null, instant);
        a.fig.classList.remove("is-shocked");
        if (b.pose === "shocked" && !instant) { void a.fig.offsetWidth; a.fig.classList.add("is-shocked"); }
        var shape = b.kind === "think" ? "is-think" : "is-talk";   // a thought cloud or a talk box
        a.bubble.className = "scene-bubble " + shape;
        md(a.bubble, b.text, true);
        tie(a.bubble, instant);
        a.bubble.hidden = false;
        pose(a, b.pose || (b.kind === "think" ? "think" : "talk"));
        if (!instant) { void a.bubble.offsetWidth; a.bubble.classList.add("is-new"); a.el.classList.add("is-talking"); }
      }
      /* A guess: the scene stops until it's answered right (parseScene's
         guess). Wrong tries are marked and give the next hint, never the
         answer; right, everyone's pleased and the scene goes on by itself,
         usually to the output: line that shows it. Spaces at the ends and
         runs of spaces don't count in a typed answer; capitals do, as in a
         prediction — "HiJett" against "Hi Jett" is the whole point. */
      // The panel gone, the camera has the whole frame again.
      function hideGuess() {
        if (guessEl.hidden) return;
        guessEl.hidden = true;
        stage.classList.remove("is-guessing");
        if (camOn) aim(camOn);
      }
      function ask(b) {
        Object.keys(actors).forEach(function (k) { actors[k].el.classList.remove("is-talking"); actors[k].bubble.hidden = true; });
        untie();
        everyone("think");
        asking = true; playing = false;
        guessEl.hidden = false;
        tie(guessPanel(guessEl, b, {
          look: "Look at the board again.",
          open: function () { return asking; },
          right: function () {
            everyone("happy");
            // Playing again at once (⏸ works in the pause), so ▶ can't start a second step() beside the timer's.
            asking = false; playing = true;
            paint();
            timer = setTimeout(step, still ? 300 : 900);
          }
        }), still);
        stage.classList.add("is-guessing");
        if (camOn) aim(camOn, still);   // the code into the part of the frame the panel leaves
        /* On a Chromebook the stage alone is taller than what's below the
           slide's heading, so its bottom, and the question, can still be
           under the fold: scrolled just far enough to show it ("nearest"
           never scrolls a question already in sight, and the board is
           right above it). */
        if (guessEl.scrollIntoView) {
          try { guessEl.scrollIntoView({ block: "nearest", behavior: still ? "auto" : "smooth" }); } catch (e) { guessEl.scrollIntoView(false); }
        }
        paint();
      }
      // One beat: shown, then `done` after the time it takes to read or type it.
      function beat(b, instant, done) {
        if (b.kind === "guess") { ask(b); return; }
        if (b.kind === "zoom" || b.kind === "wide") { aim(b.kind === "zoom" ? b.on : null, instant); return done(instant ? 0 : 1000); }
        if (b.kind === "room") { room(b.name, instant); return done(instant ? 0 : 900); }
        if (b.kind === "enter" || b.kind === "exit") {
          var mv = actors[b.who];
          if (mv && b.kind === "exit") { mv.bubble.hidden = true; mv.el.classList.remove("is-talking"); }
          offstage(b.who, b.kind === "exit");
          return done(instant ? 0 : 800);
        }
        if (b.kind === "card") {
          cardEl.textContent = "";
          md(cardEl, b.text, true);
          cardEl.hidden = false;
          void cardEl.offsetWidth;
          cardEl.classList.add("is-on");
          // Long enough to read; with reduced motion nothing moves on its own, so it waits for Next ▶ as a line does.
          if (instant && playing) { waiting = true; playing = false; paint(); return; }
          return done(instant ? 0 : Math.max(1800, 1000 + 280 * b.text.split(/\s+/).length));
        }
        if (b.kind === "clear") {
          clearCode(); outEl.textContent = "";
          Object.keys(sheets).forEach(function (k) { sheets[k].el.remove(); delete sheets[k]; });
          return done(instant ? 0 : 400);
        }
        if (b.kind === "output") {
          var o = el("span", "scene-out-line" + (instant ? "" : " is-new") + (/^(Traceback|\w*Error\b)/.test(b.text) ? " is-error" : ""), b.text);
          outEl.appendChild(o);
          return done(instant ? 0 : 1100);
        }
        if (b.kind === "input") {
          // On the prompt's line when it's waiting for one (the last line, nothing typed on it yet).
          var at0 = outEl.lastElementChild;
          if (!at0 || at0.querySelector(".scene-typed")) { at0 = el("span", "scene-out-line"); outEl.appendChild(at0); }
          var typed = el("span", "scene-typed" + (instant ? "" : " is-new"), b.text);
          if (at0.textContent) at0.appendChild(document.createTextNode(" "));   // an output: line loses its trailing space
          at0.appendChild(typed);
          return done(instant ? 0 : 1100);
        }
        if (b.kind === "file") {
          unread();
          var sh = sheet(b.name), fl = el("span", "scene-file-line" + (instant ? "" : " is-new"), b.text);
          sh.page.appendChild(fl);
          return done(instant ? 0 : 1100);
        }
        if (b.kind === "wipe") {
          var sw = sheet(b.name);
          sw.page.textContent = "";
          if (!instant) { sw.el.classList.remove("is-wiped"); void sw.el.offsetWidth; sw.el.classList.add("is-wiped"); }
          return done(instant ? 0 : 900);
        }
        if (b.kind === "read") {
          unread();
          var sr = sheet(b.name);
          Array.prototype.forEach.call(sr.page.children, function (l) {
            if (b.text == null || l.textContent === b.text) l.classList.add("is-read");
          });
          return done(instant ? 0 : 1100);
        }
        if (b.kind === "code" || b.kind === "board") {
          teacherPoints();
          var line = el("span", (b.kind === "board" ? "scene-code-line scene-text-line" : "scene-code-line") + " is-typing", "");
          codeEl.appendChild(line);
          // code: lines colored as the editor colors them (hiLine); board: lines are words.
          var show = function (t) { if (b.kind === "code") line.innerHTML = hiLine(t, lang); else line.textContent = t; };
          if (instant) { show(b.text); line.classList.remove("is-typing"); return done(0); }
          var i = 0;
          (function type() {
            if (!wrap.isConnected) return;
            if (!playing) { pendingType = type; return; }
            show(b.text.slice(0, ++i));
            // Kept as what's still to do, so a ⏸ (which cancels the timer) can be picked up here.
            if (i < b.text.length) { pendingType = type; timer = setTimeout(type, 38); return; }
            pendingType = null;
            line.classList.remove("is-typing");
            done(500);
          })();
          return;
        }
        if (b.kind === "bad") return done(0);
        say(b, instant);
        if (playing) { waiting = true; playing = false; paint(); return; }   // until Next ▶
        done(0);
      }
      function step() {
        if (!playing || !wrap.isConnected) return;
        if (at >= sc.beats.length) {
          playing = false;
          cardEl.classList.remove("is-on"); cardEl.hidden = true;
          aim(null);   // the last shot is the whole stage
          Object.keys(actors).forEach(function (k) { actors[k].el.classList.remove("is-talking"); });
          everyone("happy");   // the end of a scene: everyone pleased with it
          over = true;
          paint(); seen(); ended(); return;
        }
        var b = sc.beats[at++];
        if (b.kind !== "card" && !cardEl.hidden) { cardEl.classList.remove("is-on"); cardEl.hidden = true; }
        paint();
        beat(b, still, function (wait) {
          // The board grew under a zoom: the camera follows it.
          if (camOn && /^(code|board|output|input|file|wipe|read)$/.test(b.kind)) aim(camOn);
          timer = setTimeout(step, wait);
        });
      }
      function showAll() {
        clearTimeout(timer); playing = false; waiting = false; pendingType = null; reset();
        var lastTalk = null;
        sc.beats.forEach(function (b) {
          if (b.kind === "talk" || b.kind === "think") lastTalk = b;
          else if (b.kind !== "guess" && b.kind !== "card" && b.kind !== "zoom") beat(b, true, function () {});   // skipped to the end: nothing to guess
        });
        aim(null, true);
        if (lastTalk) say(lastTalk, true);
        everyone("happy");
        at = sc.beats.length; over = true;
        paint(); seen(); ended();
      }
      function next() { waiting = false; playing = true; paint(); step(); }
      stage.addEventListener("click", function () { if (waiting) next(); });
      playBtn.addEventListener("click", function () {
        if (waiting) { next(); return; }
        if (playing) { playing = false; clearTimeout(timer); paint(); return; }   // pendingType: the line, if one was typing
        if (over) { at = 0; reset(); pendingType = null; }
        playing = true;
        paint();
        if (pendingType) { var go = pendingType; pendingType = null; go(); }
        else step();
      });
      replayBtn.addEventListener("click", function () { clearTimeout(timer); pendingType = null; waiting = false; at = 0; reset(); playing = true; paint(); step(); });
      skipBtn.addEventListener("click", showAll);
      /* ⏭ Skip only where the teacher reads (the slide viewer marks it,
         data-skippable): students watched nothing and skipped to the end
         (Dec 2026, the teacher: "kids can skip the movie now, we don't want
         to allow that"). They can still pause and replay. */
      var canSkip = function () { return !!(wrap.closest && wrap.closest("[data-skippable]")); };
      // A line it can't read is said under the stage, for whoever wrote it.
      sc.beats.filter(function (b) { return b.kind === "bad"; }).forEach(function (b) {
        wrap.appendChild(el("p", "scene-bad small", (b.why || "This line isn't a scene line (Name: words, Name thinks: words, code:, board:, output:, guess:, clear, zoom:, wide, card:, room:, enter:, exit:): ") + b.text));
      });
      reset();
      code.parentNode.parentNode.replaceChild(wrap, code.parentNode);
      paint();   // after it's on the slide: canSkip looks at where it sits
    });
  }

  /* A guess's panel — the question, its choices (or a box to type in), and
     what's said back — built into `box`: a scene's (ask) and a Try It
     step's (enhanceGuesses), so the two can't come to behave differently.
     `b` is parseScene's guess. A wrong try is crossed out and brings the
     next hint, never the answer; `on.right()` once it's right. Returns the
     question's element. */
  function sameGuess(a, b) { return String(a).replace(/\s+/g, " ").trim() === String(b).replace(/\s+/g, " ").trim(); }
  function guessPanel(box, b, on) {
    box.textContent = "";
    box.className = "scene-guess";
    box.appendChild(el("div", "scene-guess-label", "🤔 Your guess"));
    var q = el("div", "scene-guess-q");
    md(q, b.text, true);
    box.appendChild(q);
    var said = el("p", "scene-guess-said"), tries = 0, controls = [], done = false;
    function open() { return !done && (!on.open || on.open()); }
    function wrong() {
      var h = b.hints[Math.min(++tries, b.hints.length) - 1];
      said.className = "scene-guess-said is-wrong";
      said.textContent = "";
      md(said, "Not quite. " + (h || on.look), true);
    }
    function right() {
      done = true;
      said.className = "scene-guess-said is-right";
      said.textContent = "✓ Right!";
      box.classList.add("is-done");
      controls.forEach(function (c) { c.disabled = true; });
      on.right();
    }
    if (b.choices.length) {
      var list = el("div", "scene-guess-choices");
      b.choices.forEach(function (c) {
        var btn = button("btn scene-guess-choice", "");
        md(btn, c.text, true);
        btn.addEventListener("click", function (e) {
          e.stopPropagation();
          if (!open()) return;
          if (c.right) { btn.classList.add("is-right"); right(); }
          else { btn.classList.add("is-wrong"); btn.disabled = true; wrong(); }
        });
        controls.push(btn);
        list.appendChild(btn);
      });
      box.appendChild(list);
    } else {
      var row = el("div", "scene-guess-row");
      var field = el("input", "scene-guess-box");
      field.type = "text"; field.spellcheck = false; field.autocomplete = "off";
      field.setAttribute("aria-label", "Your guess");
      var check = button("btn scene-guess-check", "Check my guess");
      var go = function () {
        if (!open() || !field.value.trim()) return;
        if (b.answers.some(function (a) { return sameGuess(a, field.value); })) right(); else { wrong(); field.select(); }
      };
      check.addEventListener("click", go);
      field.addEventListener("keydown", function (e) { if (e.key === "Enter") { e.preventDefault(); go(); } });
      controls.push(field, check);
      row.appendChild(field); row.appendChild(check);
      box.appendChild(row);
    }
    box.appendChild(said);
    // Right already, an earlier visit: shown answered, saying nothing to anyone.
    if (on.already) {
      done = true;
      box.classList.add("is-done");
      said.className = "scene-guess-said is-right";
      said.textContent = "✓ Right!";
      controls.forEach(function (c, i) { c.disabled = true; if (b.choices[i] && b.choices[i].right) c.classList.add("is-right"); });
      if (!b.choices.length) controls[0].value = b.answers[0];
    }
    return q;
  }

  /* A GUESS BEFORE A TRY IT STEP (```guess, v21; the teacher, Dec 2026:
     "have the students guess the output like we do in the scripts, no
     penalty for missing"). Written in the step's :::pop, after the code and
     before "It should print …", the way a scene's guess is:

         ```guess
         What will it print?
         - [ ] `False`
         - [x] `True`
         hint: Are the two numbers the same?
         ```

     Until it's right, the rest of its pop ("It should print `True`.") and
     the box it's typed in are not shown: the step's check is listed right
     under the box as "prints True", and ▶ Run would say it too. Practice:
     nothing is posted, nothing counted. That it was right is kept in this
     browser, with the step's own words in the key, as two steps can ask the
     same True-or-False. A guess with no right choice holds nobody. */
  var GUESS_KEY = "pyide-guess:";
  function guessKey(text) {
    var h = 0;
    for (var i = 0; i < text.length; i++) h = (h * 31 + text.charCodeAt(i)) | 0;
    return GUESS_KEY + location.pathname + ":" + (h >>> 0).toString(36);
  }
  function enhanceGuesses(root) {
    Array.prototype.forEach.call(root.querySelectorAll("pre > code.language-guess"), function (code) {
      var pre = code.parentNode, pop = pre.closest ? pre.closest(".pop-box") : null;
      var text = code.textContent.trim(), b = parseScene(/^guess:/i.test(text) ? text : "guess: " + text).beats[0];
      if (!b || b.kind !== "guess") {
        pre.replaceWith(el("p", "scene-bad small", ((b && b.why) || "A guess needs a question: ") + text));
        return;
      }
      var key = guessKey(text + "\n" + (pop ? pop.textContent : "")), seen = false;
      try { seen = localStorage.getItem(key) === "1"; } catch (e) { /* private window: asked again */ }
      var box = el("div");
      guessPanel(box, b, {
        look: "Read the code again.",
        already: seen,
        right: function () {
          try { localStorage.setItem(key, "1"); } catch (e) { /* this visit only */ }
          box.setAttribute("data-guessed", "");
          gateGuesses(box);
          var ev;
          try { ev = new CustomEvent("ide-checks", { bubbles: true }); }
          catch (e) { ev = document.createEvent("Event"); ev.initEvent("ide-checks", true, false); }
          box.dispatchEvent(ev);          // the slide viewer looks at its lock again
        }
      });
      box.classList.add("try-guess");
      box.setAttribute("data-guess", "");
      if (seen) box.setAttribute("data-guessed", "");
      pre.replaceWith(box);
    });
    gateGuesses(root);
  }
  /* What waits for a guess: the rest of its pop, and the next Try It box.
     The whole page, in order, and not just `root`: a slide played a part at
     a time draws the guess and the box in two renders, either one first. */
  function gateGuesses(root) {
    var all = root.getRootNode ? root.getRootNode() : document, holding = false;
    if (!all.querySelectorAll) return;
    Array.prototype.forEach.call(all.querySelectorAll(".try-guess, .try-step"), function (n) {
      if (n.classList.contains("try-step")) { holdStep(n, holding); holding = false; return; }
      holding = !n.hasAttribute("data-guessed");
      if (!n.parentNode.classList.contains("pop-box")) return;
      for (var after = n.nextElementSibling; after && !after.classList.contains("try-guess"); after = after.nextElementSibling)
        after.classList.toggle("guess-wait", holding);
    });
  }

  /* A Try It box while its guess is unanswered. It shows the code so far,
     read only (Dec 2026, the teacher: Web 1's guess asked about an #id from
     the step before, and with the box hidden nobody could see that code to
     answer it); its check, ▶ Run and output stay hidden, because the card
     lists what it should print and Run would show it. A box with nothing
     before it (the first step) is hidden whole, as every held box was. */
  function holdStep(step, holding) {
    var area = step.querySelector(".try-code"), cm = area && area._cm;
    if (holding && area && !area.value) {
      area.dispatchEvent(new Event("focus"));     // checks_in_notes.js: the step before's code
      if (area.value) area.dispatchEvent(new Event("input"));
    }
    step.classList.toggle("guess-hold", holding);
    step.classList.toggle("guess-wait", holding && !(area && area.value));
    if (area) area.readOnly = holding;
    if (cm) cm.setOption("readOnly", holding ? "nocursor" : false);
  }

  /* A Try It step's directions beside its box (Dec 2026, the teacher: with a
     long box, typing at its end took "Type this" off the screen, and students
     scrolled up and down between them). The step's :::pop and its box are
     put side by side in a .try-pair, the directions on the left, staying in
     sight (sticky) while the box scrolls; a narrow pane stacks them, as
     before (style.css, a container query). Only when the box comes straight
     after its pop — on the slide, or as the first thing in the next played
     part — so nothing between them is moved. */
  function tryColumns(root) {
    if (!root || !root.querySelectorAll) return;
    var scope = root.classList && root.classList.contains("reveal-part") ? root.parentNode : root;
    function before(node) {
      var p = node.previousElementSibling;
      while (p && /\b(reveal-pause|reveal-start|reveal-more|reveal-bar)\b/.test(p.className)) p = p.previousElementSibling;
      if (p || !node.parentNode || !node.parentNode.classList.contains("reveal-part")) return p;
      var part = node.parentNode.previousElementSibling;
      while (part && !part.classList.contains("reveal-part")) part = part.previousElementSibling;
      return part ? part.lastElementChild : null;
    }
    Array.prototype.forEach.call(root.querySelectorAll(".try-step"), function (step) {
      if (step.parentNode && step.parentNode.classList.contains("try-pair-grid")) return;
      var pop = before(step);
      if (!pop || !pop.classList.contains("pop-box") || !scope.contains(pop)) return;
      var pair = el("div", "try-pair"), grid = el("div", "try-pair-grid");
      pop.parentNode.insertBefore(pair, pop);
      pair.appendChild(grid);
      grid.appendChild(pop);
      grid.appendChild(step);
      var cm = step.querySelector(".try-code") && step.querySelector(".try-code")._cm;
      if (cm) cm.refresh();
    });
  }

  function enhanceQuizzes(root) {
    // A ```tests block, as the list of what the code will be checked on —
    // where autograde.js is loaded (the editor, the live page); elsewhere
    // it stays the code block it was, which still says the same. A web
    // project's page loads WebIDE's (web/autograde.js) instead: without it
    // here, a web lesson's tests stayed a bare code block with no ✔ Check.
    var tests = window.PyIDETests || window.WebIDETests;
    if (tests) {
      try { tests.renderBlocks(root); } catch (e) { /* left as code */ }
    }
    // A ```try-start block is the start of a Try It box (noteTryOrder), never shown.
    /* A ```solution block is the teacher's answer to what's above it
       (answer_key.py), shown on the key page only: never on a slide, the
       teacher's own included. Students never get it at all (quiz.redact). */
    Array.prototype.forEach.call(root.querySelectorAll("pre > code.language-solution"), function (c) {
      c.parentNode.parentNode.removeChild(c.parentNode);
    });
    Array.prototype.forEach.call(root.querySelectorAll("pre > code.language-try-start"), function (c) {
      c.parentNode.parentNode.removeChild(c.parentNode);
    });
    /* "It should print …" (or show, or draw) in a step's box, big and in its own
       colour, as in the editor's bubble (editor_tip.js markExpect; the
       teacher, Nov 2026: students weren't paying attention to it). Here,
       not in one grammar's autograde.js, so every IDE's slides get it. */
    Array.prototype.forEach.call(root.querySelectorAll(".pop-box p"), function (p) {
      if (/should (print|show|draw)/i.test(p.textContent)) p.classList.add("says-expect");
    });
    // ```lab blocks, where lab_notes.js is loaded (an A+ lab's page): the
    // ticket's tasks for that step, ticked as the machine passes them.
    if (window.PyIDELabNotes) {
      try { window.PyIDELabNotes.renderBlocks(root); } catch (e) { /* left as code */ }
    }
    // ```python run blocks, where snippets.js is loaded (the editor and the
    // live page); elsewhere they stay code to read.
    if (window.IDESnippets) {
      try { window.IDESnippets.renderBlocks(root); } catch (e) { /* left as code */ }
    }
    /* The code to type in a step's box, in the editor's colors (Dec 2026,
       the teacher: "the try it boxes that tell you what to type should also
       be code colored"). Code in the box's words and code blocks — never in
       its "It should print" line or a ```text output (markExpect's), never
       a run or predict block, which snippets.js has made its own by
       now) and the scene board's tokenizer (hiLine), one line at a time.
       Only spans are added, so its text — what Copy to editor and the
       bubble read — is unchanged. Its colors follow the slide's light or
       dark (light-dark() in style.css). */
    Array.prototype.forEach.call(root.querySelectorAll(".pop-box p code, .pop-box li code, .pop-box pre > code"), function (c) {
      var p = c.parentNode;
      // Code in a sentence too ("`crop = …`, then `print(crop)`"), but never what it should print.
      if (p.closest(".says-expect")) return;
      if (/language-(text|output|plain)/.test(c.className) || c.querySelector("*")) return;
      var text = c.textContent.replace(/\n$/, "");
      var lang = sceneLang([{ kind: "code", text: text }]);
      c.innerHTML = text.split("\n").map(function (l) { return hiLine(l, lang); }).join("\n");
      c.classList.add("hi-code");
    });
    // ```puzzle blocks (puzzle.js), where it's loaded beside snippets.js,
    // whose worker runs them; elsewhere they stay the board as text.
    if (window.IDEPuzzle && window.IDESnippets) {
      try { window.IDEPuzzle.renderBlocks(root); } catch (e) { /* left as code */ }
    }
    enhanceGuesses(root);      // after the code's colors, which aren't for its choices
    var codes = root.querySelectorAll("pre > code.language-quiz");
    /* One at a time, each on its own: a question that cannot be built stays
       on the page as the code block it came in, and the rest of the notes
       still show. Without this one bad question threw out of render() and
       the whole pane said "could not be displayed". */
    Array.prototype.forEach.call(codes, function (code) {
      try {
        code.parentNode.replaceWith(buildQuiz(parseQuiz(code.textContent)));
      } catch (e) { /* left as the code block it was */ }
    });
  }

  function buildQuiz(q) {
    var n = ++widgetCount;
    var box = el("div", "quiz");
    // For the teacher's editor, which finds its own copy of a question by
    // this to put the class's answer count on it (app.js, "answers, counted").
    box.quizPrompt = q.prompt;
    var head = el("div", "quiz-head");
    head.appendChild(el("span", "quiz-label",
                        { long: "Long response", blank: "Fill in the blank",
                          match: "Matching", order: "Put in order", bug: "Find the bug",
                          sort: "Sort into groups", predict: "Predict the output" }[q.kind] || "Question"));
    head.appendChild(el("span", "quiz-points dim", pointsText(q.points)));
    box.appendChild(head);
    var prompt = el("div", "quiz-prompt");
    var inputs = [];
    if (q.kind === "blank") {
      // Each blank becomes a marker the markdown leaves alone, and then a
      // box in its place — inside a code block too, which is where a blank
      // in a line of code wants to be.
      var at = 0;
      md(prompt, q.prompt.replace(BLANK, function () { return "%%BLANK" + (at++) + "%%"; }));
      inputs = fillBlanks(prompt);
    } else {
      md(prompt, q.prompt);
    }
    box.appendChild(prompt);

    if (q.kind === "long") return buildLong(q, box);

    // The three that aren't boxes to type in or pick from: a widget that
    // says what's chosen (get), shows a response (set), and is locked or not.
    var custom = q.kind === "order" ? orderWidget(q)
      : q.kind === "sort" ? sortWidget(q)
      : q.kind === "bug" ? bugWidget(q, prompt) : null;

    if (q.kind === "blank") {
      // made above, in the prompt
    } else if (custom) {
      if (custom.node) box.appendChild(custom.node);
    } else if (q.kind === "match") {
      var rows = el("div", "quiz-match");
      q.choices.forEach(function (left, i) {
        var row = el("label", "quiz-match-row");
        var term = el("span", "quiz-match-left");
        md(term, left, true);
        var pick = el("select", "field quiz-match-pick");
        pick.setAttribute("aria-label", "Match for " + left);
        var none = el("option", "", "Choose…");
        none.value = "";
        pick.appendChild(none);
        q.options.forEach(function (o) {
          var opt = el("option", "", o);
          opt.value = o;
          pick.appendChild(opt);
        });
        row.appendChild(term);
        row.appendChild(pick);
        rows.appendChild(row);
        inputs.push(pick);
      });
      box.appendChild(rows);
    } else if (q.kind === "choice") {
      var list = el("div", "quiz-choices");
      q.choices.forEach(function (c) {
        var label = el("label", "quiz-choice");
        var radio = el("input");
        radio.type = "radio";
        radio.name = "quiz-" + n;
        radio.value = c;
        label.appendChild(radio);
        var span = el("span");
        md(span, c, true);
        label.appendChild(span);
        list.appendChild(label);
        inputs.push(radio);
      });
      box.appendChild(list);
    } else if (q.kind === "predict") {
      // A box with room for a few lines: output is often more than one.
      var guess = el("textarea", "field quiz-text quiz-predict");
      guess.rows = 3;
      guess.maxLength = 2000;
      guess.placeholder = "What will it print?";
      guess.setAttribute("aria-label", "What it will print");
      box.appendChild(guess);
      inputs.push(guess);
    } else {
      var field = el("input", "field quiz-text");
      field.type = "text";
      field.maxLength = 2000;
      field.placeholder = "Your answer";
      field.setAttribute("aria-label", "Your answer");
      box.appendChild(field);
      inputs.push(field);
    }
    var foot = el("div", "quiz-foot");
    box.appendChild(foot);
    // Predict: the code, run — once there's nothing left to give away.
    var runIt = q.kind === "predict" ? predictRun(q, box) : null;
    function disable() {
      inputs.forEach(function (i) { i.disabled = true; });
      if (custom) custom.enable(false);
    }

    // The teacher's own copy, key and all.
    if (q.hasKey) {
      disable();
      box.classList.add("quiz-preview");
      var show = el("button", "btn quiz-show", "Show answer");
      show.type = "button";
      var key = el("span", "quiz-key small");
      key.hidden = true;
      // Through the inline renderer, like the choices, so `3` reads as code
      // and not as a 3 between two backticks.
      md(key, q.kind === "choice" ? "Answer: " + q.correct.join(" or ")
        : q.kind === "blank" ? "Answers: " + q.answers.map(function (a) {
            return a.join(" or ");
          }).join(" · ")
        : q.kind === "match" || q.kind === "sort" ? q.choices.map(function (l, i) {
            return l + " → " + (q.correct[i] || "?");
          }).join("; ")
        : q.kind === "order" ? "In order, shown above."
        : q.kind === "bug" ? "The bug is on line " + q.correct.join(" or ") + "."
        : "Accepted: " + q.answers.join(" · "), true);
      show.addEventListener("click", function () {
        key.hidden = !key.hidden;
        show.textContent = key.hidden ? "Show answer" : "Hide answer";
        if (custom) custom.showKey(!key.hidden);
        Array.prototype.forEach.call(box.querySelectorAll(".quiz-choice"),
          function (lab, i) {
            lab.classList.toggle("quiz-is-key",
              !key.hidden && q.correct.indexOf(q.choices[i]) !== -1);
          });
      });
      foot.appendChild(show);
      foot.appendChild(key);
      if (runIt) runIt.show(true);
      // The same test quiz.parse makes before it gives a question an id.
      var usable = q.prompt.trim() && q.points > 0 && (
        q.kind === "text" ? q.answers.length
        : q.kind === "blank" ? q.answers.length && q.answers.every(function (a) { return a.length; })
        : q.kind === "match" ? q.choices.length >= 2 && q.correct.length === q.choices.length
        : q.kind === "order" ? q.correct.length >= 2 && q.correct.some(function (c) { return c !== q.correct[0]; })
        : q.kind === "sort" ? q.answers.length >= 2 && q.choices.length >= 2
            && q.correct.every(function (c) { return q.answers.indexOf(c) >= 0; })
        : q.kind === "predict" ? q.answers.length && codeLines(q.prompt).length
        : q.kind === "bug" ? codeLines(q.prompt).length >= 2 && q.correct.length
            && q.correct.every(function (c) { return /^\d+$/.test(c) && +c >= 1 && +c <= codeLines(q.prompt).length; })
        : q.choices.length >= 2 && q.correct.length);
      if (!usable) {
        foot.appendChild(el("span", "quiz-warn small",
          q.kind === "blank" ? "Not answerable yet: every [[blank]] needs an answer inside it."
          : q.kind === "match" ? "Not answerable yet: it needs two or more lines like - left -> right, each with a right."
          : q.kind === "order" ? "Not answerable yet: it needs two or more - lines, written in the right order."
          : q.kind === "sort" ? "Not answerable yet: it needs two or more group: lines, each with - items under it."
          : q.kind === "bug" ? "Not answerable yet: it needs code in a ~~~ fence and a bug: line naming one of its lines."
          : q.kind === "predict" ? "Not answerable yet: it needs code in a ~~~ fence and an answer: line with what it prints."
          : "Not answerable yet: it needs a question, two or more choices with one marked [x], or an answer: line."));
      }
      return box;
    }

    if (!q.id) {
      disable();
      foot.appendChild(el("span", "dim small",
        "This question isn't ready yet — your teacher hasn't marked its answer."));
      return box;
    }
    box.dataset.qid = q.id;
    // A class's view-only link: the question as students see it, unanswerable
    // — whoever is looking, signed in or not, is not one of the class.
    if (quizCtx.viewOnly) {
      disable();
      foot.appendChild(el("span", "dim small", quizCtx.viewOnlyNote || "View only: answers aren't recorded here."));
      return box;
    }
    if (!quizCtx.assignment) {
      disable();
      foot.appendChild(el("span", "dim small",
        "Answers are only recorded on an assignment, so this one can't be answered here."));
      return box;
    }
    if (!quizCtx.signedIn) {
      disable();
      var a = el("a", "", "Sign in");
      a.href = "/login?next=" + encodeURIComponent(location.pathname);
      foot.appendChild(a);
      foot.appendChild(document.createTextNode(" to answer this question."));
      foot.classList.add("small");
      return box;
    }

    // A student's question. Locked until we know whether they answered it.
    var send = el("button", "btn btn-primary quiz-send", "Submit answer");
    send.type = "button";
    var note = el("span", "quiz-result small dim", "One try.");
    foot.appendChild(send);
    foot.appendChild(note);
    disable();
    send.disabled = true;

    var many = q.kind === "blank" || q.kind === "match";
    if (custom) custom.onChange(function () { pending[q.id] = current(); });
    function current() {
      if (custom) return custom.get();
      if (many) return JSON.stringify(inputs.map(function (i) { return i.value.trim(); }));
      if (q.kind === "text" || q.kind === "predict") return inputs[0].value;
      var on = inputs.filter(function (i) { return i.checked; })[0];
      return on ? on.value : "";
    }
    // Typing or picking survives the notes being re-rendered under it — the
    // teacher editing the notes mid-question would otherwise wipe it.
    inputs.forEach(function (i) {
      var typed = q.kind === "text" || q.kind === "blank" || q.kind === "predict";
      i.addEventListener(typed ? "input" : "change", function () {
        pending[q.id] = current();
      });
      // Enter sends a one-line answer; a prediction's box takes new lines.
      if (typed && q.kind !== "predict") {
        i.addEventListener("keydown", function (e) {
          if (e.key === "Enter") { e.preventDefault(); send.click(); }
        });
      }
    });
    function restore(value) {
      if (custom) { custom.set(value); return; }
      if (many) {
        var got = [];
        try { got = JSON.parse(value || "[]"); } catch (e) { got = []; }
        inputs.forEach(function (i, k) { i.value = (got && got[k]) || ""; });
        return;
      }
      if (q.kind === "text" || q.kind === "predict") inputs[0].value = value || "";
      else inputs.forEach(function (i) { i.checked = i.value === value; });
    }

    box.paint = function () {
      var got = answered[q.id];
      if (!got) {
        restore(pending[q.id]);
        inputs.forEach(function (i) { i.disabled = false; });
        if (custom) custom.enable(true);
        send.disabled = false;
        return;
      }
      restore(got.response);
      disable();
      send.hidden = true;
      if (runIt) runIt.show(false);
      if (got.hidden) {
        // A quiz (`quiz: yes`): the server said only that it was kept.
        box.classList.add("quiz-saved");
        note.className = "quiz-result small";
        note.textContent = "✓ Answer saved — your teacher will see how you did.";
        return;
      }
      var partly = !got.correct && got.earned > 0;
      box.classList.toggle("quiz-right", !!got.correct);
      box.classList.toggle("quiz-partial", partly);
      box.classList.toggle("quiz-wrong", !got.correct && !partly);
      note.className = "quiz-result small";
      note.textContent = (got.correct
        ? "✓ Correct — " + pointsText(got.points)
        : partly ? "◐ Partly right — " + got.earned + " of " + pointsText(got.points)
        : "✗ Not quite — 0 of " + pointsText(got.points))
        + (got.practice ? " (your own question, so not recorded)" : "");
    };

    send.addEventListener("click", function () {
      var value = current();
      if (custom && !custom.filled()) {
        note.textContent = q.kind === "sort" ? "Put every item in a group first." : "Click the line with the bug first.";
        return;
      }
      if (many && inputs.some(function (i) { return !i.value.trim(); })) {
        note.textContent = q.kind === "blank" ? "Fill in every blank first." : "Match every item first.";
        return;
      }
      if (!value.trim()) {
        note.textContent = q.kind === "text" || q.kind === "predict" ? "Type an answer first." : "Pick an answer first.";
        return;
      }
      send.disabled = true;
      note.textContent = "Checking…";
      fetch("/api/quiz/answer", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ assignment: quizCtx.assignment,
                               question: q.id, response: value })
      }).then(function (r) {
        return r.json().then(function (d) { return { ok: r.ok, d: d }; });
      }).then(function (out) {
        if (!out.ok) {
          send.disabled = false;
          note.textContent = out.d.error || "That didn't go through. Try again.";
          return;
        }
        answered[q.id] = out.d;
        delete pending[q.id];
        paintAll(q.id);
        announceTurnIn(out.d);
        announceXp(out.d);
      }).catch(function () {
        send.disabled = false;
        note.textContent = "No connection — your answer wasn't sent. Try again.";
      });
    });

    /* Usable at once, then corrected when the student's earlier answers
       arrive. It used to wait for them, disabled: on a busy server that
       took seconds, and every click a student made meanwhile — on a bug
       line, a choice — did nothing and said nothing (Nov 2026: "kids are
       clicking and the click doesn't work"). Anything picked in the wait is
       kept (pending), and a question they had already answered is locked
       with its result when the answers come; answering it again in the gap
       changes nothing, since the server keeps the first answer. */
    box.paint();
    loadMine().then(function () { box.paint(); });
    return box;
  }

  // ------------------------------------------- order, sort and find the bug
  /* Each is {node, get, set, enable, filled, onChange, showKey}. get() is
     the response as the server takes it (quiz.py): the lines in the
     student's order as JSON; each item's group as JSON, "" for unsorted;
     the bug's line number. Every one works by click (or tap) as well as by
     dragging, because a Chromebook's trackpad drag is a fight and a phone
     has no drag at all. */
  function button(cls, text, title) {
    var b = el("button", cls, text);
    b.type = "button";
    if (title) b.title = title;
    return b;
  }

  function orderWidget(q) {
    var list = el("ol", "quiz-order");
    var order = q.choices.slice(), enabled = false, changed = function () {};
    function move(from, to) {
      if (to < 0 || to >= order.length || from === to) return;
      order.splice(to, 0, order.splice(from, 1)[0]);
      draw();
      changed();
    }
    function draw() {
      list.textContent = "";
      order.forEach(function (line, i) {
        var row = el("li", "quiz-order-row");
        row.draggable = enabled;
        // textContent, so a line's own indentation is kept (white-space: pre).
        row.appendChild(el("code", "quiz-order-line", line));
        var up = button("quiz-order-btn", "▲", "Move up");
        var down = button("quiz-order-btn", "▼", "Move down");
        up.disabled = !enabled || i === 0;
        down.disabled = !enabled || i === order.length - 1;
        up.addEventListener("click", function () { move(i, i - 1); });
        down.addEventListener("click", function () { move(i, i + 1); });
        row.addEventListener("dragstart", function (e) { e.dataTransfer.setData("text/plain", String(i)); });
        row.addEventListener("dragover", function (e) { if (enabled) e.preventDefault(); });
        row.addEventListener("drop", function (e) {
          e.preventDefault();
          var from = Number(e.dataTransfer.getData("text/plain"));
          if (!isNaN(from)) move(from, i);
        });
        row.appendChild(up);
        row.appendChild(down);
        list.appendChild(row);
      });
    }
    draw();
    return {
      node: list,
      get: function () { return JSON.stringify(order); },
      set: function (v) {
        var got = null;
        try { got = JSON.parse(v || "null"); } catch (e) { got = null; }
        order = Array.isArray(got) && got.length === q.choices.length ? got.slice() : q.choices.slice();
        draw();
      },
      enable: function (on) { enabled = on; draw(); },
      filled: function () { return true; },
      onChange: function (fn) { changed = fn; },
      showKey: function (on) { order = (on ? q.correct : q.choices).slice(); draw(); }
    };
  }

  function sortWidget(q) {
    var wrap = el("div", "quiz-sort");
    // Each group's column is at least as wide as the longest item, so the
    // groups sit side by side only when every item fits in one. Code has no
    // spaces to wrap at: with a fixed 150px column, `print(lamp.get_brightness())`
    // ran out of its group and over the next one (Programming 1's quiz, Dec
    // 2026). Counted in characters (about .62em each in the code font, plus the
    // chip's and the group's padding), as a hidden slide can't be measured.
    var longest = Math.max.apply(null, q.choices.map(function (c) { return String(c).replace(/[`*_]/g, "").length; }).concat([0]));
    wrap.style.setProperty("--sort-col", "calc(" + longest + " * .62em + 52px)");
    var placed = q.choices.map(function () { return ""; });
    var picked = -1, enabled = false, changed = function () {};
    function put(i, group) {
      placed[i] = group;
      picked = -1;
      draw();
      changed();
    }
    function draw() {
      wrap.textContent = "";
      [""].concat(q.answers).forEach(function (group) {
        // The tray, once it's empty and the question can't change, says nothing.
        if (!group && !enabled && placed.every(function (g) { return g; })) return;
        var zone = el("div", group ? "quiz-sort-group" : "quiz-sort-tray");
        zone.appendChild(el("div", "quiz-sort-head", group || "Not sorted yet"));
        var holder = el("div", "quiz-sort-items");
        q.choices.forEach(function (item, i) {
          if (placed[i] !== group) return;
          var chip = button("quiz-sort-item" + (picked === i ? " is-picked" : ""), undefined,
                            enabled ? "Click it, then click the group it belongs in" : "");
          md(chip, item, true);
          chip.disabled = !enabled;
          chip.draggable = enabled;
          chip.addEventListener("click", function (e) {
            e.stopPropagation();
            // With another item picked, a click on an item in a different
            // group puts it there: a group's box fills with items, and a
            // click aimed at the box landed on one of them and only changed
            // which was picked.
            if (picked >= 0 && picked !== i && placed[picked] !== placed[i]) return put(picked, placed[i]);
            picked = picked === i ? -1 : i;
            draw();
          });
          chip.addEventListener("dragstart", function (e) { e.dataTransfer.setData("text/plain", String(i)); });
          holder.appendChild(chip);
        });
        zone.appendChild(holder);
        zone.classList.toggle("is-target", enabled && picked >= 0);
        zone.addEventListener("click", function () { if (enabled && picked >= 0) put(picked, group); });
        zone.addEventListener("dragover", function (e) { if (enabled) e.preventDefault(); });
        zone.addEventListener("drop", function (e) {
          e.preventDefault();
          var i = Number(e.dataTransfer.getData("text/plain"));
          if (enabled && !isNaN(i)) put(i, group);
        });
        wrap.appendChild(zone);
      });
    }
    draw();
    return {
      node: wrap,
      get: function () { return JSON.stringify(placed); },
      set: function (v) {
        var got = null;
        try { got = JSON.parse(v || "null"); } catch (e) { got = null; }
        placed = Array.isArray(got) && got.length === q.choices.length
          ? got.map(function (g) { return q.answers.indexOf(g) >= 0 ? g : ""; })
          : q.choices.map(function () { return ""; });
        draw();
      },
      enable: function (on) { enabled = on; draw(); },
      filled: function () { return placed.every(function (g) { return g; }); },
      onChange: function (fn) { changed = fn; },
      showKey: function (on) {
        placed = on ? q.correct.slice() : q.choices.map(function () { return ""; });
        draw();
      }
    };
  }

  /* The question's code, already rendered in the prompt, swapped for a
     button per line: the student clicks the one that's wrong. */
  function bugWidget(q, prompt) {
    var lines = codeLines(q.prompt);
    var box = el("div", "quiz-bug");
    var chosen = "", enabled = false, keyShown = false, changed = function () {};
    function draw() {
      box.textContent = "";
      lines.forEach(function (line, i) {
        var n = String(i + 1);
        var b = button("quiz-bug-line" + (chosen === n ? " is-picked" : "")
                       + (keyShown && q.correct.indexOf(n) >= 0 ? " quiz-is-key" : ""));
        b.disabled = !enabled;
        b.setAttribute("aria-label", "Line " + n + ": " + line);
        b.appendChild(el("span", "quiz-bug-num", n));
        b.appendChild(el("code", "quiz-bug-code", line || " "));
        b.addEventListener("click", function () { chosen = n; draw(); changed(); });
        box.appendChild(b);
      });
    }
    var pre = prompt.querySelector("pre");
    if (pre) pre.parentNode.replaceChild(box, pre);
    draw();
    return {
      node: pre ? null : box,
      get: function () { return chosen; },
      set: function (v) { chosen = /^\d+$/.test(String(v || "")) ? String(v) : ""; draw(); },
      enable: function (on) { enabled = on; draw(); },
      filled: function () { return !!chosen; },
      onChange: function (fn) { changed = fn; },
      showKey: function (on) { keyShown = on; draw(); }
    };
  }

  /* A predict question's ▶ Run it: the code in the question, run where the
     page has the snippet runner (snippets.js), with what it printed under
     it. Shown to a student only once they've answered — before, it would be
     the answer — and in the teacher's preview, where it also offers the
     output as the question's answer: line, ready to paste. */
  function predictRun(q, box) {
    var wrap = el("div", "quiz-predict-run");
    wrap.hidden = true;
    var btn = el("button", "btn quiz-run", "▶ Run it");
    btn.type = "button";
    var copy = el("button", "linkbtn quiz-copy-answer", "Copy as the answer: line");
    copy.type = "button";
    copy.hidden = true;
    var said = el("span", "dim small");
    var out = el("pre", "snippet-out");
    out.hidden = true;
    wrap.appendChild(btn);
    wrap.appendChild(copy);
    wrap.appendChild(said);
    wrap.appendChild(out);
    box.insertBefore(wrap, box.querySelector(".quiz-foot"));
    var printed = "", forTeacher = false;
    btn.addEventListener("click", function () {
      btn.disabled = true;
      said.textContent = "Running…";
      // The fence says which language: ~~~js runs as JavaScript (WebIDE),
      // ~~~php as PHP (php.js, a PHP site's lessons), anything else as Python.
      var lang = codeLang(q.prompt);
      var js = /^(js|javascript)$/i.test(lang);
      var run = /^php$/i.test(lang) ? window.PhpRuntime.snippet : js ? window.IDESnippets.runJs : window.IDESnippets.run;
      run(codeLines(q.prompt).join("\n")).then(function (r) {
        btn.disabled = false;
        said.textContent = "";
        printed = r.text;
        out.hidden = false;
        out.textContent = r.text || (r.error ? "" : "(It printed nothing.)");
        if (r.error) out.appendChild(el("span", "snippet-err", (r.text ? "\n" : "") + r.error));
        copy.hidden = !forTeacher || !r.text.trim();
      });
    });
    copy.addEventListener("click", function () {
      var line = "answer: " + printed.replace(/\s+/g, " ").trim();
      var done = function () { said.textContent = "Copied — paste it into the question."; };
      if (navigator.clipboard) navigator.clipboard.writeText(line).then(done, function () { said.textContent = line; });
      else said.textContent = line;
    });
    return {
      show: function (teacher) {
        if (!window.IDESnippets || !window.IDESnippets.run) return;
        // PHP's code needs PHP: a page without php.js has no Run it for it,
        // rather than one that runs PHP as Python.
        if (/^php$/i.test(codeLang(q.prompt)) && !(window.PhpRuntime && window.PhpRuntime.snippet)) return;
        forTeacher = teacher;
        wrap.hidden = false;
        btn.title = teacher ? "Run the question's code" : "See what it really prints";
      }
    };
  }

  /* The blanks in a rendered prompt: every %%BLANKn%% marker in its text,
     code included, replaced by a box, in order. A marker the markdown
     broke up (it never should) is simply left as text, and the question
     then has fewer boxes than blanks — which the server marks as empty. */
  function fillBlanks(root) {
    var found = [], walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    var nodes = [];
    while (walker.nextNode()) nodes.push(walker.currentNode);
    nodes.forEach(function (node) {
      var parts = node.nodeValue.split(/%%BLANK(\d+)%%/);
      if (parts.length < 2) return;
      var frag = document.createDocumentFragment();
      parts.forEach(function (part, i) {
        if (i % 2 === 0) { if (part) frag.appendChild(document.createTextNode(part)); return; }
        var box = el("input", "field quiz-blank");
        box.type = "text";
        box.maxLength = 300;
        box.setAttribute("aria-label", "Blank " + (Number(part) + 1));
        box.dataset.blank = part;
        frag.appendChild(box);
      });
      node.parentNode.replaceChild(frag, node);
    });
    Array.prototype.forEach.call(root.querySelectorAll("input.quiz-blank"), function (b) {
      found[Number(b.dataset.blank)] = b;
    });
    return found.filter(Boolean);
  }

  // --------------------------------------------------- long responses
  /* A long response: a box to write in, with a small toolbar — bold,
     italic, underline and two kinds of list — and no key. The teacher marks
     it by hand on the assignment's page; until then the student is told it
     is waiting, never right or wrong.

     What is sent is the box's HTML, cut down to those few tags and NO
     attributes (LONG_RULES). The server cuts it down again (quiz.clean_html)
     because a request need not come from this page, and both are needed for
     the same reason: the answer is drawn as markup on the teacher's screen.

     Pasting goes in as plain text. Pasted from Google Docs or Word, a
     paragraph brings a page of spans and styles that the cleaning would
     strip anyway — and until then the box would look formatted in ways the
     teacher will never see.

     What is typed is kept in this browser until it is sent, as well as in
     `pending`: a paragraph lost to a closed tab or a dead Chromebook
     battery is the failure worth guarding against here. */
  var LONG_RULES = {
    ALLOWED_TAGS: ["p", "div", "br", "b", "strong", "i", "em", "u", "ul", "ol", "li"],
    ALLOWED_ATTR: []
  };
  var LONG_MAX = 20000;

  function cleanLong(html) {
    return window.DOMPurify ? window.DOMPurify.sanitize(html || "", LONG_RULES) : "";
  }

  function longKey(qid) { return "pyide-long:" + quizCtx.assignment + ":" + qid; }
  function longLoad(qid) {
    try { return localStorage.getItem(longKey(qid)) || ""; } catch (e) { return ""; }
  }
  function longStore(qid, html) {
    try {
      if (html) localStorage.setItem(longKey(qid), html);
      else localStorage.removeItem(longKey(qid));
    } catch (e) { /* private window: pending still holds it for this page */ }
  }

  var LONG_TOOLS = [
    ["bold", "B", "Bold"], ["italic", "I", "Italic"], ["underline", "U", "Underline"],
    ["insertUnorderedList", "• List", "Bulleted list"],
    ["insertOrderedList", "1. List", "Numbered list"]
  ];

  function buildLong(q, box) {
    box.classList.add("quiz-long");
    var bar = el("div", "quiz-long-bar");
    var area = el("div", "quiz-long-box");
    area.setAttribute("role", "textbox");
    area.setAttribute("aria-multiline", "true");
    area.setAttribute("aria-label", "Your answer");
    area.dataset.placeholder = "Write your answer here.";
    LONG_TOOLS.forEach(function (t) {
      var b = el("button", "quiz-tool quiz-tool-" + t[0], t[1]);
      b.type = "button";
      b.title = t[2];
      // mousedown, not click: a click moves focus to the button first and
      // the selection the student made is gone before the command runs.
      b.addEventListener("mousedown", function (e) {
        e.preventDefault();
        if (area.contentEditable !== "true") return;
        area.focus();
        document.execCommand(t[0], false, null);
        changed();
      });
      bar.appendChild(b);
    });
    var foot = el("div", "quiz-foot");
    box.appendChild(bar);
    box.appendChild(area);
    box.appendChild(foot);

    function editable(on) {
      area.contentEditable = on ? "true" : "false";
      box.classList.toggle("quiz-long-locked", !on);
    }
    editable(false);

    // The teacher's own copy: no id yet, and nothing to reveal.
    if (!q.id) {
      box.classList.add("quiz-preview");
      foot.appendChild(el("span", "dim small",
        "Students write their answer here. You mark it on the assignment's page."));
      if (!(q.prompt.trim() && q.points > 0)) {
        foot.appendChild(el("span", "quiz-warn small",
          "Not answerable yet: it needs a question and points above 0."));
      }
      return box;
    }
    box.dataset.qid = q.id;
    if (quizCtx.viewOnly) {
      foot.appendChild(el("span", "dim small", quizCtx.viewOnlyNote || "View only: answers aren't recorded here."));
      return box;
    }
    if (!quizCtx.assignment) {
      foot.appendChild(el("span", "dim small",
        "Answers are only recorded on an assignment, so this one can't be answered here."));
      return box;
    }
    if (!quizCtx.signedIn) {
      var a = el("a", "", "Sign in");
      a.href = "/login?next=" + encodeURIComponent(location.pathname);
      foot.appendChild(a);
      foot.appendChild(document.createTextNode(" to answer this question."));
      foot.classList.add("small");
      return box;
    }

    var send = el("button", "btn btn-primary quiz-send", "Turn in answer");
    send.type = "button";
    send.disabled = true;
    var note = el("span", "quiz-result small dim",
                  "One try — once it's turned in it can't be changed.");
    foot.appendChild(send);
    foot.appendChild(note);

    function changed() {
      var html = area.textContent.trim() ? cleanLong(area.innerHTML) : "";
      pending[q.id] = html;
      longStore(q.id, html);
      if (html.length > LONG_MAX) note.textContent = "That's too long to turn in — make it shorter.";
    }
    area.addEventListener("input", changed);
    area.addEventListener("paste", function (e) {
      var text = (e.clipboardData || window.clipboardData).getData("text/plain");
      e.preventDefault();
      document.execCommand("insertText", false, text);
    });
    area.addEventListener("keydown", function (e) {
      if ((e.ctrlKey || e.metaKey) && /^[biu]$/i.test(e.key)) {
        e.preventDefault();
        document.execCommand({ b: "bold", i: "italic", u: "underline" }[e.key.toLowerCase()]);
        changed();
      }
    });

    box.paint = function () {
      var got = answered[q.id];
      if (!got) {
        if (!area.innerHTML) area.innerHTML = cleanLong(pending[q.id] || longLoad(q.id));
        editable(true);
        send.disabled = false;
        return;
      }
      area.innerHTML = cleanLong(got.response);
      editable(false);
      bar.hidden = true;
      send.hidden = true;
      longStore(q.id, "");
      note.className = "quiz-result small";
      note.textContent = got.hidden ? "✓ Turned in — your teacher will see how you did."
        : got.graded
        ? "Marked — " + got.earned + " of " + pointsText(got.points)
        : "✓ Turned in — your teacher will mark it.";
      box.classList.toggle("quiz-marked", !!got.graded);
    };

    send.addEventListener("click", function () {
      var value = area.textContent.trim() ? cleanLong(area.innerHTML) : "";
      if (!value) { note.textContent = "Write an answer first."; return; }
      if (value.length > LONG_MAX) { note.textContent = "That's too long to turn in — make it shorter."; return; }
      if (!confirm("Turn in this answer? You can't change it afterwards.")) return;
      send.disabled = true;
      note.textContent = "Sending…";
      fetch("/api/quiz/answer", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ assignment: quizCtx.assignment,
                               question: q.id, response: value })
      }).then(function (r) {
        return r.json().then(function (d) { return { ok: r.ok, d: d }; });
      }).then(function (out) {
        if (!out.ok) {
          send.disabled = false;
          note.textContent = out.d.error || "That didn't go through. Try again.";
          return;
        }
        answered[q.id] = out.d;
        delete pending[q.id];
        paintAll(q.id);
        announceTurnIn(out.d);
        announceXp(out.d);
      }).catch(function () {
        send.disabled = false;
        note.textContent = "No connection — your answer wasn't sent. It's kept here; try again.";
      });
    });

    box.paint();   // usable at once, as a question is (buildQuiz says why)
    loadMine().then(function () { box.paint(); });
    return box;
  }

  /* XP the answer earned (app.py, _quiz_xp), shown the way a run's is.
     Only where the page has xp.js; the answer never depends on it. */
  function announceXp(reply) {
    if (reply && reply.xp > 0 && window.PyIDEXP) window.PyIDEXP.toast("+" + reply.xp + " XP");
  }

  /* Answering a question turns the work in (the server's _auto_turn_in).
     Each page has its own Turn in button and status — the editor's, the
     lesson's, the live page's — so this only says it happened, and each
     page listens for "pyide:turnedin" and updates its own. */
  function announceTurnIn(reply) {
    if (!reply || !reply.turned_in_at) return;
    try {
      document.dispatchEvent(new CustomEvent("pyide:turnedin",
                                             { detail: { when: reply.turned_in_at } }));
    } catch (e) { /* an old browser: the button just says what it said */ }
  }

  /* The same question can be on the page twice — the live page shows the
     notes in their own pane and again in the mirror when the teacher opens
     the .md — and answering one must lock both. */
  function paintAll(qid) {
    Array.prototype.forEach.call(document.querySelectorAll(".quiz[data-qid]"),
      function (box) {
        if (box.dataset.qid === qid && box.paint) box.paint();
      });
  }

  return {
    tryBefore: tryBefore,
    tryStart: tryStart,
    parseCards: parseCards, parseScene: parseScene,
    _enhanceCards: enhanceCards,
    runFences: runFences,
    scramble: scramble,
    cleanLong: cleanLong,
    isMarkdown: isMarkdown,
    slides: slides,
    takeTheme: takeTheme,
    takeHeader: takeHeader, SPEEDS: SPEEDS, pauseLines: pauseLines,
    popMarks: popMarks,
    sections: sections,
    THEMES: THEMES,
    hiLine: hiLine,
    render: render,
    ensureRenderer: ensureRenderer,
    parseQuiz: parseQuiz,
    setQuizContext: setQuizContext,
    setLevelTeacher: setLevelTeacher,
    setCopier: setCopier,
    shownLevels: shownLevels,
    levelMarks: levelMarks,
    _levels: function () { return { level: myLevel, preview: preview }; },
    slideView: slideView,
    // hints.js: 📺 Rewatch the scene before the code (slideView rewatch).
    canRewatch: function () { return !!rewatchView && rewatchView.canRewatch(); },
    rewatch: function (done) { return !!rewatchView && rewatchView.rewatch(done); }
  };
})();
