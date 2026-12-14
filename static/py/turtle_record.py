"""A turtle whose drawing is kept instead of shown: the snippet worker's.

The editor's `import turtle` (static/py/pi/turtle.py) draws on the page as
it goes, taking turns with it (_pyide_pi). The worker that runs puzzles and
the Try It boxes has no page, so `import turtle` there was a
ModuleNotFoundError. This gives it the SAME turtle.py, with _pyide_pi
replaced by one that writes each drawing command down, so a drawing in a
puzzle can't come to differ from the same code in the editor.

Not a module: tools/build_pi.py puts this file's text, and turtle.py's, in
static/turtle_src.js, which snippets.js loads the first time some code says
turtle. A new one for every run, or a program would start with the last
one's turtles, colors and speed.
"""


def _pyide_turtle_new(limit=6000):
    """`import turtle`, fresh; returns the list its drawing goes into."""
    import json
    import sys
    import types
    ops = []

    def r(v):
        return round(v, 2) if isinstance(v, float) else v

    class Page:
        def turtleOp(self, text):
            op = json.loads(text)
            if op[0] == "turtle":               # where it is now: only the latest matters
                op = ["at", op[1], op[2], op[3], op[4], op[5], op[7]]
                if ops and ops[-1][0] == "at" and ops[-1][1] == op[1]:
                    ops.pop()
            elif op[0] == "stamp":
                op = ["stamp", op[1], op[2], op[3], op[4], op[7]]
            elif op[0] == "fill":
                op[2] = [[r(x), r(y)] for x, y in op[2]]
            elif op[0] in ("title", "listen", "size"):
                return
            ops.append([r(v) for v in op])
            if len(ops) > limit:
                raise RuntimeError("the turtle drew %d things: is a loop running forever?" % limit)

        def turtleEvents(self):
            return "[]"

    page = Page()
    turns = types.ModuleType("_pyide_pi")
    turns.pi = lambda: page
    turns.breathe = lambda force=False: None
    turns.sleep = turns.wait_until = turns.after_turn = lambda what=None: None
    mod = types.ModuleType("turtle")
    sys.modules["_pyide_pi"], sys.modules["turtle"] = turns, mod
    exec(compile(_PYIDE_TURTLE, "turtle.py", "exec"), mod.__dict__)
    mod.Turtle._instant = lambda self: True     # a line whole, not a frame at a time
    mod._Screen.mainloop = mod._Screen.done = lambda self: None   # no keys or clicks to wait for
    circle = mod.Turtle.circle

    def marked(self, *args, **kwargs):          # a circle is many short lines: said as one
        ops.append(["circle", self._id])
        try:
            return circle(self, *args, **kwargs)
        finally:
            ops.append(["circled", self._id])
    mod.Turtle.circle = marked
    return ops
