// Units that fold, on a class's page: the teacher's list (a heading is a
// tr.group-row) and the students' stream (a section.stream-group). Each
// heading gets a ▾ that hides what sits under it, up to the next heading,
// and how many items that is ("6 items"). Nothing is moved or re-made: the
// rows are only given a class, so the teacher's drag-to-reorder, which reads
// the rows in order and sends them all, works the same on a folded unit (a
// group dragged by its heading carries its folded rows with it).
//
// Folded or not is kept per browser, per page and per heading title, in
// localStorage: it's how this person likes to look at the page, not
// something the class shares. A renamed heading opens again, which is fine.
(function () {
  "use strict";
  function store(key, v) {
    try { if (v === undefined) return localStorage.getItem(key); if (v) localStorage.setItem(key, "1"); else localStorage.removeItem(key); }
    catch (e) { return null; }   // storage off: folding still works for this visit
  }

  // opts: list (the element whose children are headings and items), head
  // (selector of a heading), title(head) its words, mount(head) where the
  // button goes (first), words(head) what a click also folds, place(head,
  // count) where "N items" goes.
  function attach(opts) {
    var list = opts.list;
    if (!list) return;
    var prefix = "pyide-unit-folded:" + location.pathname + ":";

    function membersOf(head) {
      var out = [], n = head.nextElementSibling;
      while (n && !n.matches(opts.head)) { out.push(n); n = n.nextElementSibling; }
      return out;
    }
    function paint() {
      Array.prototype.forEach.call(list.querySelectorAll(":scope > " + opts.head), function (head) {
        var btn = head.querySelector(".unit-fold");
        // Its name read once, before the arrow and "N items" go in: read
        // after, the student's heading is "▶Unit 13 items", which changes
        // with the count, so a fold was never found again after a reload.
        if (!head.dataset.unitName) head.dataset.unitName = opts.title(head).trim();
        var name = head.dataset.unitName;
        if (!btn) {
          btn = document.createElement("button");
          btn.type = "button";
          btn.className = "unit-fold";
          btn.innerHTML = '<span class="unit-caret" aria-hidden="true"></span>';
          var mount = opts.mount(head);
          mount.insertBefore(btn, mount.firstChild);
          var count = document.createElement("span");
          count.className = "unit-count";
          opts.place(head, count);
          var flip = function (e) {
            e.preventDefault(); e.stopPropagation();
            store(prefix + name, !head.classList.contains("is-folded") ? 1 : 0);
            paint();
          };
          btn.addEventListener("click", flip);
          // The heading's words fold it too: the arrow alone is a small target.
          var words = opts.words(head);
          words.classList.add("unit-words");
          words.addEventListener("click", flip);
        }
        var folded = !!store(prefix + name);
        var items = membersOf(head);
        head.classList.toggle("is-folded", folded);
        btn.setAttribute("aria-expanded", folded ? "false" : "true");
        btn.title = (folded ? "Show" : "Hide") + " what's in " + name;
        head.querySelector(".unit-count").textContent = items.length + (items.length === 1 ? " item" : " items");
        items.forEach(function (n) { n.classList.toggle("unit-folded", folded); });
      });
    }
    paint();
    // The teacher's page moves rows around (drag, keyboard): count and fold
    // again whenever its rows change, or a row dragged into a folded unit
    // would stay showing and the counts would be the old ones.
    new MutationObserver(function (changes) {
      if (changes.some(function (c) { return c.type === "childList"; })) paint();
    }).observe(list, { childList: true });
  }

  window.IDEUnitFold = { attach: attach };
  document.addEventListener("DOMContentLoaded", function () {
    attach({   // the teacher's class page
      list: document.querySelector(".class-list tbody"),
      head: "tr.group-row",
      title: function (h) { return h.dataset.title || ""; },
      mount: function (h) { return h.querySelector(".group-title").parentNode; },
      words: function (h) { return h.querySelector(".group-title"); },
      place: function (h, count) { h.querySelector(".group-title").insertAdjacentElement("afterend", count); }
    });
    attach({   // the students' class page (and its view-only link)
      list: document.querySelector(".stream"),
      head: "section.stream-group",
      title: function (h) { return (h.querySelector(".stream-heading") || {}).textContent || ""; },
      mount: function (h) { return h.querySelector(".stream-heading"); },
      words: function (h) { return h.querySelector(".stream-heading"); },
      place: function (h, count) { h.querySelector(".stream-heading").appendChild(count); }
    });
  });
})();
