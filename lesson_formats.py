"""Lesson formats (/teacher/formats; Dec 2026, the teacher: "the version we
have for intro and the version we have for hardware and the version we have
for intro to inf systems ... its a lot to keep track of ... all these
version numbers which have seemed to lost meaning").

The number on a tutorial's title (" v21") grew with every change to ANY
class's format, so it said when a lesson was made, not what it is, and
Hardware's v21 was not Intro's v21. Now each family of classes has one NAMED
format, written once as a recipe in ~/markdownNotes/CLAUDE.md, and each
class is set to one of them. A tutorial still ends its title with the
format's tag (" v23", " v23ADV"), which is how this page tells, per class,
which lessons are on its format, which are on an older one, and which carry
no tag at all (a quiz, a project, a material, or a lesson from before tags).

Changing a format is editing FORMATS here (its tag and recipe) and the
recipe in CLAUDE.md, together: the page then shows every lesson left behind.
"""
import re

#: id -> what the page says. `tag` is what a tutorial on the format ends its
#: title with; `recipe` is the one line the page shows; `where` names the
#: recipe in ~/markdownNotes/CLAUDE.md.
FORMATS = {
    "intro": {"name": "Intro", "tag": "v23",
              "recipe": "Cards, recap and lecture scenes, Try Its with guesses, a drag puzzle and three puzzles, "
                        "Coding Exercise 1 halfway and 2 at the end, exit ticket, challenge one level up. "
                        "Intro to Inf Sys too (since 2026-12-31), keeping its easy mode and the Pitt units' order.",
              "where": "CLAUDE.md §3, the v23 row"},
    "advanced": {"name": "Advanced", "tag": "v23ADV",
                 "recipe": "Intro's v23 with more coding and less multiple choice: cards, every scene, every Try It, "
                           "ONE drag puzzle or puzzle, one predict, at least three coding exercises, exit ticket, challenge.",
                 "where": "CLAUDE.md §3, the v23ADV row"},
    "hardware": {"name": "Hardware", "tag": "v21",
                 "recipe": "The handheld build lessons: cards, scenes, click puzzles, all self-graded, 15 slides at most.",
                 "where": "CLAUDE.md §10"},
    "none": {"name": "Not tracked", "tag": "",
             "recipe": "Templates, old periods and anything not taught from tutorials.",
             "where": ""},
}
ORDER = ["intro", "advanced", "hardware", "none"]

# A title's tag: " v23" or " v23ADV" at its very end. Letters after the number
# make a different tag (v23 is not v23ADV), so they're read as part of it.
TAG = re.compile(r"\s(v\d+[A-Za-z]*)\s*$")


def tag_of(title):
    """The format tag a tutorial's title ends with, or ""."""
    m = TAG.search(str(title or ""))
    return m.group(1) if m else ""


def guess(class_name):
    """The format a class is on until the teacher picks one: from its name."""
    n = str(class_name or "").lower()
    if n.startswith("template") or not n.strip():
        return "none"
    if "programming 1" in n or "prog 1" in n or "web design 2" in n or "web 2" in n:
        return "advanced"
    if "hardware" in n:
        return "hardware"
    # Intro to Inf Sys is taught in the Intro format (2026-12-31, the
    # teacher), keeping its easy mode: it had a format of its own, v20.
    if "inf sys" in n or "information systems" in n:
        return "intro"
    if "intro to prog" in n or "100 days" in n or "web design 1" in n:
        return "intro"
    return "none"


def status(fmt, title):
    """Where a tutorial stands against its class's format: "current" (its
    tag is the format's), "older" (another tag), "untagged" (none)."""
    t = tag_of(title)
    if not t:
        return "untagged"
    want = FORMATS.get(fmt, FORMATS["none"])["tag"]
    return "current" if want and t == want else "older"
