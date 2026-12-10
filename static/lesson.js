/* A lesson, as a student sees it: the notes full screen, as slides, with the
 * questions in them answerable (lesson.html; "Lessons" in app.py).
 *
 * TWO WAYS IN, ONE DIFFERENCE. From the assignment link the student moves
 * through the slides at their own pace. From the live link the page asks
 * the lesson's row once a second and holds the student on the teacher's
 * slide while the lesson is on the air (slideView's pin — the same rule
 * as the notes pane in a coding lesson, live.js); they can't read ahead,
 * and the teacher moving is what moves them. Ended, they're free again.
 *
 * Nothing here holds the answer key. The notes arrive with it taken out,
 * and every answer is marked by the server (notes.js, /api/quiz).
 */
(function () {
  "use strict";

  var L = window.LESSON || {};
  var N = window[(L.ns || "PyIDE") + "Notes"];
  var $ = function (id) { return document.getElementById(id); };

  N.setQuizContext({ assignment: L.slug, signedIn: L.signedIn, viewOnly: L.viewOnly });
  if (window.IDESnippets) window.IDESnippets.configure({ assignment: L.slug, signedIn: L.signedIn, viewOnly: L.viewOnly });
  // At their own pace (the assignment link), `animate:` notes play a
  // section at a time; following a live lesson they never do. `locked: yes`
  // holds them there too, and for the same reason never live, where the
  // teacher moves the slides: it wasn't passed here once, so a lesson's cards
  // and predictions silently held nobody, whatever its notes said.
  /* The teacher's Student preview has Go to slide, as a coding lesson's does
     (app.js previewJump): picking one turns the locks off — no holds, every
     slide whole (`free`) — and goes there. */
  var free = false;
  var slides = N.slideView($("lesson-body"), { animate: function () { return !L.live && !L.viewOnly && !free; },
                                               locked: function () { return !L.live && !L.viewOnly && !free; }, key: L.slug });
  (function previewJump() {
    var jump = $("preview-jump");
    if (!L.teacherPreview || !jump) return;
    var cut = N.slides(L.notes || "");
    var first = document.createElement("option");
    first.value = ""; first.textContent = "slide…";
    jump.appendChild(first);
    cut.forEach(function (t, i) {
      var lines = String(t).split("\n").map(function (l) { return l.trim(); }).filter(function (l) { return l && !/^:::/.test(l); });
      var head = lines.filter(function (l) { return /^#{1,6}\s/.test(l); })[0];
      var name = (head ? head.replace(/^#+\s*/, "") : /^(```|~~~)quiz/.test(lines[0] || "") ? "Question" : (lines[0] || "")).replace(/[`*_]/g, "");
      var o = document.createElement("option");
      o.value = String(i);
      o.textContent = (i + 1) + ". " + (name.length > 48 ? name.slice(0, 47) + "…" : name);
      jump.appendChild(o);
    });
    $("preview-jump-wrap").hidden = cut.length < 2;
    jump.addEventListener("change", function () {
      if (jump.value === "") return;
      var i = +jump.value;
      jump.value = "";
      free = true;
      $("preview-free").hidden = false;
      slides.show(L.notes);           // shown again: the viewer drops its lock and its Play
      slides.go(i);
    });
  })();

  // ------------------------------------------------------------ theme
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
      if (remember) { try { localStorage.setItem(L.themeKey, name); } catch (e) {} }
    }
    apply(isDark() ? "dark" : "light", false);
    btn.addEventListener("click", function () { apply(isDark() ? "light" : "dark", true); });
  })();

  // ---------------------------------------------------------- turn in
  var turnBtn = $("lesson-turnin"), turned = $("lesson-turned");
  // Answering a question turns the lesson in (notes.js, _auto_turn_in).
  document.addEventListener("pyide:turnedin", function (e) {
    if (!turnBtn) return;
    turned.textContent = "Turned in " + ((e.detail && e.detail.when) || "");
    turnBtn.textContent = "Turn in again";
  });
  if (turnBtn) {
    turnBtn.addEventListener("click", function () {
      turnBtn.disabled = true;
      fetch(L.turnInUrl, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" })
        .then(function (r) { return r.json().then(function (d) { return { ok: r.ok, d: d }; }); })
        .then(function (out) {
          turnBtn.disabled = false;
          if (!out.ok) { turned.textContent = out.d.error || "Not turned in"; return; }
          turned.textContent = "Turned in " + out.d.submitted_at;
          turnBtn.textContent = "Turn in again";
        })
        .catch(function () {
          turnBtn.disabled = false;
          turned.textContent = "Not turned in — check your connection";
        });
    });
  }

  /* Whether a key is someone typing an answer, which the slide keys must
     leave alone. A long response's box is a contenteditable <div>, not an
     input: checking tag names alone, ← and → in the middle of a paragraph
     turned the slide and took the half-written answer off the screen. */
  function typing(e) {
    var t = e.target || {};
    return /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName || "") || !!t.isContentEditable;
  }

  // ------------------------------------------------ at their own pace
  if (!L.live) {
    slides.show(L.notes);
    // ← and → move through the slides, unless they are typing an answer —
    // as the slide bar's ◀ ▶ do (slideView's step): → plays the slide's next
    // part first and is held by the lock. It called go(), which turned the
    // slide with its parts unplayed, past a locked slide, and left the next
    // slide's ▶ Play hidden (Dec 2026).
    document.addEventListener("keydown", function (e) {
      if (typing(e)) return;
      if (e.key === "ArrowRight") slides.step(1);
      if (e.key === "ArrowLeft") slides.step(-1);
    });
    return;
  }

  // ------------------------------------------------- following live
  var state = $("live-state"), back = $("lesson-back");
  var seen = -1, teacherSlide = null, teacherAt = -1;
  var waiting = false, misses = 0;

  function setState(text, kind) {
    state.textContent = text;
    state.className = "chip live-chip" + (kind ? " live-" + kind : "");
  }

  /* "Back to the teacher's slide", while a student is on another one. */
  function paintBack() {
    var away = teacherAt >= 0 && slides.count() > 0 && slides.pinned() < 0 && slides.at() !== teacherAt;
    back.hidden = !away;
    back.textContent = away ? "Back to the teacher's slide (" + (teacherAt + 1) + ")" : "";
  }
  slides.onMove(paintBack);
  back.addEventListener("click", function () {
    if (teacherAt >= 0) slides.go(teacherAt);
    paintBack();
  });
  document.addEventListener("keydown", function (e) {
    if (typing(e)) return;
    var was = slides.at();
    if (e.key === "ArrowRight") slides.step(1);    // pinned while on the air: step holds them as go did
    if (e.key === "ArrowLeft") slides.step(-1);
    if (slides.at() !== was) paintBack();
  });

  /* Only a MOVE re-draws: the teacher typing on a slide mustn't. */
  function apply(data) {
    if (typeof data.notes !== "string") return;
    var slide = typeof data.slide === "string" ? data.slide : "";
    var jump;
    if (slide !== teacherSlide) {
      teacherSlide = slide;
      var m = slide.match(/^(\d+)\/(\d+)$/);
      teacherAt = m ? parseInt(m[1], 10) - 1 : -1;
      if (teacherAt >= 0) jump = teacherAt;
    }
    // Before the teacher has sent anything, the lesson as saved.
    slides.show(data.notes || L.notes, jump);
    // Held on the teacher's slide while on the air; free once it ends
    // (slideView's pin, the same as live.js).
    slides.pin(data.ended ? -1 : teacherAt);
    paintBack();
  }

  apply({ notes: "", slide: L.slide, ended: L.ended || L.waiting });

  // ENDED_MS: an ended lesson keeps checking, so teaching it again brings
  // the class along without a reload (the same as live.js).
  var POLL_MS = 1000, WAITING_MS = 15000, ENDED_MS = 5000, pace = POLL_MS;
  /* The teacher's laser pointer, on the slide in front of the student (only
     when it is the slide pointed at), and asked for faster while it is lit
     — as in live.js, which has why. */
  var LASER_MS = 250, pointerSeq = -1;
  var laser = window.LiveLaser.student({
    slides: { body: $("lesson-body"), at: function () { return slides.at(); } }
  });
  function takePointer(data) {
    if (typeof data.pointer_seq !== "number") return;
    pointerSeq = data.pointer_seq;
    laser.show(data.pointer || "", data.pointer_path || "");
  }
  function livePace() { return laser.lit() ? LASER_MS : POLL_MS; }
  var moving = false;      // sent on to another link; this page is done
  function poll() {
    fetch("/api/live/" + encodeURIComponent(L.live) + "?v=" + seen + "&p=" + pointerSeq, { cache: "no-store" })
      .then(function (res) {
        if (res.status === 304) { misses = 0; waiting = false; pace = livePace(); setState("Live", "on"); return null; }
        if (res.status === 404) { setState("Lesson not found", "off"); throw new Error("gone"); }
        if (!res.ok) throw new Error("HTTP " + res.status);
        return res.json();
      })
      .then(function (data) {
        misses = 0;
        if (!data) return;
        if (data.pointer_only) { takePointer(data); pace = livePace(); return; }
        // An older link for this assignment: on to its lesson (live_poll).
        if (data.moved) {
          moving = true;
          location.replace("/live/" + encodeURIComponent(data.moved));
          return;
        }
        if (data.ended && data.waiting) { waiting = true; pace = WAITING_MS; setState("Not started yet", "wait"); return; }
        waiting = false;
        seen = data.version;
        apply(data);
        takePointer(data);
        if (data.ended) {
          // The slides stay and stop following, but it keeps asking.
          pace = ENDED_MS;
          setState("Lesson ended", "off");
          return;
        }
        pace = livePace();
        setState("Live", "on");
      })
      .catch(function (err) {
        if (err && err.message === "gone") return;
        misses += 1;
        if (misses >= 3) setState("Reconnecting…", "wait");
      })
      .finally(function () {
        var t = state.textContent;
        if (t === "Lesson not found" || moving) return;
        setTimeout(poll, pace);
      });
  }
  poll();
})();
