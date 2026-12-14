"""
The teacher's answer key (Dec 2026, the teacher: "I think i'm going to need
the solutions to the puzzles and exercises available to me, maybe answer key
functionality built in somewhere" — for the classes he knows least).

Two parts.

A ```solution block in the notes is the teacher's own working answer to
whatever is right above it: an exercise level's tests, a challenge level's,
a puzzle. It is never drawn on a slide (notes.js removes it) and it is taken
out of every copy of the notes a student gets (quiz.redact calls strip):
the exercise's answer in the page's source would be the exercise done. A
missed exit leaks it with no visible sign, so test_quiz.py's leak checks
look for NARWHAL, a word only a solution block holds.

build() reads a teacher's notes, keys and all, into the key page
(/teacher/<slug>/key): slide by slide, every question's answer, every
prediction, every Try It step's code, every puzzle's answer and every
level's solution — in the order the class meets them.
"""

import re

_FENCE = re.compile(r"^ {0,3}(`{3,}|~{3,})\s*([^\s`]*)(.*)$")
_SLIDE = re.compile(r"^\s*---\s*$")
_HEADING = re.compile(r"^\s{0,3}(#{1,3})\s+(.*?)\s*#*\s*$")
_LEVEL = re.compile(r"^\s*:::\s*level\s+(.*)$", re.I)
_LEVEL_END = re.compile(r"^\s*:::\s*end\s*$", re.I)
_HINT = re.compile(r"^\s*(hint|code)\s*:(.*)$", re.I)

# Puzzles nothing is typed into: their answer is already in the puzzle (a
# card's bin, the steps' order, a flaw's reason, the program a turtle's target is), so the key shows that.
CLICK_KINDS = {"sort", "label", "steps", "spot", "bits", "home", "order", "turtle"}


def _blocks(md):
    """Each fenced block, with what's around it: (info words, body lines,
    the slide's heading, the :::level box it sits in or None)."""
    heading, level, fence, info, body = "", None, None, None, []
    for line in (md or "").split("\n"):
        if fence is None:
            f = _FENCE.match(line)
            if f:
                fence, info, body = f.group(1), (f.group(2) + " " + f.group(3)).strip(), []
                continue
            if _SLIDE.match(line):
                heading, level = "", None
                continue
            # The nearest heading above: a slide can hold a Step and then its puzzle under a heading of its own.
            h = _HEADING.match(line)
            if h:
                heading = h.group(2)
            m = _LEVEL.match(line)
            if m:
                level = m.group(1).strip()
            elif _LEVEL_END.match(line):
                level = None
            continue
        f = _FENCE.match(line)
        if f and f.group(1)[0] == fence[0] and len(f.group(1)) >= len(fence) and not (f.group(2) + f.group(3)).strip():
            yield info, body, heading, level
            fence = None
            continue
        body.append(line)


def _words(info):
    return info.lower().split()


def strip(md):
    """The notes without their ```solution blocks: what a student gets."""
    if not md or "solution" not in md:
        return md
    out, fence, dropping = [], None, False
    for line in md.split("\n"):
        f = _FENCE.match(line)
        if fence is None:
            if f:
                fence = f.group(1)
                dropping = (f.group(2) + " " + f.group(3)).strip().lower().split()[:1] == ["solution"]
                if dropping:
                    # The blank line written before it goes too, so a
                    # student's copy is exactly what it was before the key.
                    if out and not out[-1].strip():
                        out.pop()
                    continue
            out.append(line)
            continue
        closing = f and f.group(1)[0] == fence[0] and len(f.group(1)) >= len(fence) and not (f.group(2) + f.group(3)).strip()
        if not dropping:
            out.append(line)
        if closing:
            fence, dropping = None, False
    return "\n".join(out)


def _code_lines(body):
    """A tests block's code: lines, in order, each line once — the code the
    hints hand out, which for a Try It step is the step."""
    seen, out = set(), []
    for line in body:
        m = _HINT.match(line)
        if m and m.group(1).lower() == "code":
            text = m.group(2)[1:] if m.group(2).startswith(" ") else m.group(2)
            if text not in seen:
                seen.add(text)
                out.append(text)
    return "\n".join(out)


_BLANK = re.compile(r"\[\[(.*?)\]\]")


def _quiz_lines(body):
    """A question as the teacher reads it, a line at a time: {"mark": "right"
    (a right choice or an answer: line), "wrong" (a wrong choice) or "",
    "parts": [(text, is_answer)]} — a blank's [[answer|other]] is its own
    part, so the page can show it as the answer. The points, the type: line
    and the ~~~ fences around code are left out."""
    out = []
    for line in body:
        s = line.strip()
        if re.match(r"^(points|type)\s*:", s, re.I) or re.match(r"^~{3,}", s):
            continue
        if re.match(r"^- \[[xX]\]", s):
            out.append({"mark": "right", "parts": [(s[5:].strip(), False)]})
        elif s.startswith("- [ ]"):
            out.append({"mark": "wrong", "parts": [(s[5:].strip(), False)]})
        elif re.match(r"^answer\s*:", s, re.I):
            out.append({"mark": "right", "parts": [(s.split(":", 1)[1].strip(), False)]})
        else:
            parts, at = [], 0
            for m in _BLANK.finditer(line):
                parts.append((line[at:m.start()], False))
                parts.append((m.group(1).replace("|", " or "), True))
                at = m.end()
            parts.append((line[at:], False))
            out.append({"mark": "", "parts": [p for p in parts if p[0]]})
    while out and not out[-1]["parts"]:
        out.pop()
    return out


def _predict(info, body):
    code = [l for l in body if not re.match(r"^\s*#\s*(hint|choice|answer|show|ask)\s*:", l, re.I)]
    answer = next((re.sub(r"^\s*#\s*answer\s*:\s*", "", l, flags=re.I) for l in body
                   if re.match(r"^\s*#\s*answer\s*:", l, re.I)), None)
    lang = (_words(info) or ["python"])[0]
    return {"kind": "predict", "lang": lang, "code": "\n".join(code).strip("\n"), "answer": answer}


def _puzzle(body):
    kind = "robot"
    for l in body:
        m = re.match(r"^\s*(match|chart)\s*:\s*(\w+)", l, re.I)
        if m:
            kind = m.group(2).lower() if m.group(1).lower() == "match" else "chart"
            break
    title = None
    return {"kind": "puzzle", "puzzle": kind, "click": kind in CLICK_KINDS,
            "text": "\n".join(l for l in body if not re.match(r"^\s*hint\s*:", l, re.I)).strip(),
            "solution": None, "title": title}


def build(md):
    """[{heading, items}] — a slide at a time, the slides with nothing to
    answer left out. An item is a question, a prediction, a Try It step, a
    puzzle or a level's tests, each with its answer when the notes have one."""
    slides, last = [], None
    for info, body, heading, level in _blocks(md):
        words = _words(info)
        first = words[0] if words else ""
        item = None
        if first == "solution":
            # The answer to whatever is right above it.
            if last is not None and last["kind"] in ("puzzle", "tests"):
                last["solution"] = "\n".join(body).strip("\n")
            else:
                item = {"kind": "solution", "label": " ".join(words[1:]), "code": "\n".join(body).strip("\n")}
        elif first == "quiz":
            item = {"kind": "quiz", "lines": _quiz_lines(body)}
        elif first == "guess":
            # A Try It step's guess (v21), its choices written as a question's are.
            item = {"kind": "quiz", "tag": "Guess", "lines": [l for l in _quiz_lines(body)
                    if not re.match(r"^\s*hint\s*:", "".join(t for t, _ in l["parts"]), re.I)]}
        elif first in ("python", "html", "js", "javascript", "sql", "php") and "predict" in words:
            item = _predict(info, body)
        elif first == "tests":
            part = "try" if "try" in words else "challenge" if "bonus" in words else "exercise" if "exercise" in words else "tests"
            lvl = next((w for w in words if w in ("easy", "medium", "master")), None)
            if not lvl and level:
                lvl = next((w for w in level.lower().split() if w in ("easy", "medium", "master")), None)
            item = {"kind": "tests", "part": part, "level": lvl, "code": _code_lines(body), "solution": None}
        elif first == "puzzle":
            item = _puzzle(body)
        if item is None:
            continue
        if not slides or slides[-1]["heading"] != heading:
            slides.append({"heading": heading, "items": []})
        slides[-1]["items"].append(item)
        last = item
    return slides


def missing(md):
    """What the key can't answer yet: code puzzles and graded levels with no
    ```solution under them. For the teacher, and for whoever writes them."""
    out = []
    for s in build(md):
        for it in s["items"]:
            if it["kind"] == "puzzle" and not it["click"] and not it["solution"]:
                out.append((s["heading"], "puzzle (%s)" % it["puzzle"]))
            if it["kind"] == "tests" and it["part"] in ("exercise", "challenge") and not it["solution"]:
                out.append((s["heading"], ("%s %s" % (it["part"], it["level"] or "")).strip()))
            # An older lesson's plain ```tests step: its hints' code is its
            # answer, so it's missing only when there's none.
            if it["kind"] == "tests" and it["part"] == "tests" and not it["solution"] and not it["code"]:
                out.append((s["heading"], "tests"))
    return out
