"""The teacher's puzzle samples (/teacher/puzzles; Dec 2026, the teacher:
"make a page where i can demo a sample all of the puzzles. just a teacher
page"). One working ```puzzle of every kind static/puzzle.js draws, each
with what it's for and an ANSWER the page can fill in and run, so a kind
can be shown solved in front of a class without typing.

The answers are not decoration: test_puzzle_demos_browser.py fills every
one in and presses Run in Chrome, and fails on an answer that doesn't
solve its puzzle. A sample changed here without its answer would show the
class a puzzle "solved" by code that fails, which is worse than no button.

`answer` is the whole box (a box starts with its code: lines, and filling
replaces them). Kinds with no box to type in say how they're answered:
`order` clicks the target's lines in order (read from the block itself),
`cells` is a trace's table a row at a time, and `ask` is what is typed at
each input() question after `answer` runs.
"""

GROUPS = ["Starting out", "Decisions", "Loops", "Functions", "Lists, objects and data", "Web pages", "Databases"]

DEMOS = [
    # ------------------------------------------------------------ Starting out
    dict(id="output", group="Starting out", title="Output to match", icon="🖨",
         good="print, input() and f-strings: the printout has to match exactly, every space counts.",
         block='```puzzle\nmatch: output\ninput: Ava\ncode: name = input("Name? ")\ntarget:\n'
               'Name? Ava\nHello, Ava!\nWelcome to class.\n```',
         answer='name = input("Name? ")\nprint(f"Hello, {name}!")\nprint("Welcome to class.")\n'),
    dict(id="order", group="Starting out", title="Put the lines in order", icon="🧩",
         good="Any new structure, before students type it: no typing, just the order (and one line that doesn't belong).",
         block='```puzzle\nmatch: order\ninput: Ava\ntarget:\nname = input("Name? ")\nif name == "Ava":\n'
               '    print("Hi, Ava!")\nelse:\n    print("Who are you?")\nextra:\nif name = "Ava":\n```',
         order=True),
    dict(id="ask", group="Starting out", title="Steer the robot with input()", icon="🤖",
         good="input(): every question the program asks moves the robot one square, so the number of input() lines is the puzzle.",
         block="```puzzle\nask: Which way?\nR . . G\n```",
         answer='input("Which way? ")\ninput("Which way? ")\ninput("Which way? ")\n',
         ask=["right", "right", "right"]),
    # --------------------------------------------------------------- Decisions
    dict(id="cases", group="Decisions", title="A table of cases", icon="✅",
         good="if / elif / else and functions: every row is one input or call, and turns green when the code gets it right.",
         block='```puzzle\nmatch: cases\ncode: score = int(input("Score? "))\ntarget:\n'
               'input 95 -> prints only You passed!\ninput 70 -> prints only You passed!\ninput 69 -> prints only Try again\n```',
         answer='score = int(input("Score? "))\nif score >= 70:\n    print("You passed!")\nelse:\n    print("Try again")\n'),
    dict(id="boards", group="Decisions", title="One program, two boards", icon="🤖",
         good="if statements: the same program has to solve both boards, so a memorized path fails and the robot has to look.",
         block="```puzzle\nR G\n\nR\nG\n```",
         answer='if robot.sees_gem("right"):\n    robot.right()\nelse:\n    robot.down()\n'),
    dict(id="moves", group="Decisions", title="Lamps, doors and the flag", icon="💡",
         good="Commands and if statements: switch on the lamp, open the door, finish on the flag, and say something when you get there.",
         block="```puzzle\nR . L\n# D #\n. . F\n```",
         answer='robot.right(2)\nrobot.light_on()\nrobot.left()\nrobot.open("down")\nrobot.down(2)\nrobot.right()\nrobot.say("Lights on!")\n'),
    # ------------------------------------------------------------------- Loops
    dict(id="robot", group="Loops", title="Robot commands, few lines", icon="🤖",
         good="for loops: max lines: makes a loop the only way down a long corridor.",
         block="```puzzle\nmax lines: 2\nR . . . . G\n```",
         answer="for step in range(5):\n    robot.right()\n"),
    dict(id="define", group="Functions", title="Teach the robot a move", icon="🪜",
         good="Functions: the path repeats and the lines are few, so def stair(): is the way through.",
         block="```puzzle\ndefine: stair\nmax lines: 6\nR . # # #\n# . . # #\n# # . . #\n# # # . G\n```",
         answer="def stair():\n    robot.right()\n    robot.down()\n\nfor i in range(3):\n    stair()\nrobot.right()\n"),
    dict(id="grid", group="Loops", title="Paint the grid", icon="🎨",
         good="Nested loops and 2D lists: paint(row, col, colour), counting from 0, until the picture matches.",
         block="```puzzle\nmatch: grid\ntarget:\nR R R R R\nB B B B B\nR R R R R\n```",
         answer='for row in range(ROWS):\n    for col in range(COLS):\n        if row == 1:\n'
                '            paint(row, col, "blue")\n        else:\n            paint(row, col, "red")\n'),
    dict(id="trace", group="Loops", title="Trace it", icon="🔍",
         good="Variables and loops: fill in what each variable holds every time the marked line has run.",
         block="```puzzle\nmatch: trace\nwatch: n, total\nafter: 3\ntarget:\ntotal = 0\nfor n in [2, 5, 3]:\n"
               "    total = total + n\nprint(total)\n```",
         cells=[["2", "2"], ["5", "7"], ["3", "10"]]),
    dict(id="conveyor", group="Decisions", title="A sorting line", icon="📦",
         good="if / elif / else and and / or: every crate runs the program once, and send() drops it in a bin.",
         block="```puzzle\nmatch: conveyor\nfields: color, weight\ntarget:\nred, 3 -> left\nblue, 7 -> right\nred, 12 -> trash\n```",
         answer='if weight > 10:\n    send("trash")\nelif color == "red":\n    send("left")\nelse:\n    send("right")\n'),
    dict(id="launch", group="Starting out", title="Hit the target", icon="🎯",
         good="Variables and numbers, no formulas: change the angle and the power until the ball lands on the target (over the wall).",
         block="```puzzle\nmatch: launch\nwall: 5, 4\ntarget: 12\ncode: angle = 45\ncode: power = 10\ncode: launch(angle, power)\n```",
         answer="angle = 65\npower = 12.4\nlaunch(angle, power)\n"),
    dict(id="lights", group="Loops", title="A light show", icon="✨",
         good="Loops and nested loops: light squares, show() a frame, and match the animation frame by frame.",
         block="```puzzle\nmatch: lights\ntarget:\nY . . .\n\n. Y . .\n\n. . Y .\n\n. . . Y\n```",
         answer='for col in range(COLS):\n    clear()\n    light(0, col, "yellow")\n    show()\n'),
    # ------------------------------------------------- Lists, objects and data
    dict(id="data", group="Lists, objects and data", title="Data to match", icon="📋",
         good="Lists and dictionaries (and pandas tables): the variables the program leaves are drawn beside the target.",
         block='```puzzle\nmatch: data\ncode: scores = [3, 5]\ntarget:\nscores = [3, 5, 8]\nbest = 8\n'
               'ages = {"Ava": 15, "Ben": 16}\n```',
         answer='scores = [3, 5]\nscores.append(8)\nbest = max(scores)\nages = {"Ava": 15, "Ben": 16}\n'),
    dict(id="train", group="Lists, objects and data", title="Train cars", icon="🚂",
         good="Lists: append, insert, pop and remove played out car by car, each car's index under it.",
         block="```puzzle\nmatch: train\nstart: red, blue, black\ntarget: red, green, blue, yellow\n```",
         answer='train.insert(1, "green")\ntrain.pop()\ntrain.append("yellow")\n'),
    dict(id="objects", group="Lists, objects and data", title="Objects to match", icon="🐾",
         good="Classes and objects: each object is a card, its attributes a row, until they match the target's.",
         block='```puzzle\nmatch: objects\ncode: class Pet:\ncode:     def __init__(self, name):\n'
               'code:         self.name = name\ncode:         self.energy = 10\ncode:\ncode:     def play(self, minutes):\n'
               'code:         self.energy = self.energy - minutes\ncode:\ntarget:\nrex = Pet(name="Rex", energy=6)\n'
               'luna = Pet(name="Luna", energy=10)\n```',
         answer='class Pet:\n    def __init__(self, name):\n        self.name = name\n        self.energy = 10\n\n'
                '    def play(self, minutes):\n        self.energy = self.energy - minutes\n\n'
                'rex = Pet("Rex")\nrex.play(4)\nluna = Pet("Luna")\n'),
    dict(id="chart", group="Lists, objects and data", title="A chart to match", icon="📊",
         good="pandas and matplotlib: the chart has to match the target bar for bar.",
         block='```puzzle\nchart: bar\ntarget: Mon 3, Tue 5, Wed 2\ncode: import pandas as pd\n'
               'code: import matplotlib.pyplot as plt\ncode: df = pd.DataFrame({"day": ["Mon", "Tue", "Wed"], "shows": [_____, _____, _____]})\n'
               'code: plt.bar(df["day"], df["shows"])\ncode: plt.show()\n```',
         answer='import pandas as pd\nimport matplotlib.pyplot as plt\n'
                'df = pd.DataFrame({"day": ["Mon", "Tue", "Wed"], "shows": [3, 5, 2]})\n'
                'plt.bar(df["day"], df["shows"])\nplt.show()\n'),
    # --------------------------------------------------------------- Web pages
    dict(id="page", group="Web pages", title="A page to match", icon="🖼",
         good="HTML and CSS: elements, words and styles compared, however they're written.",
         block='```puzzle\nmatch: page\ncode: <h1>Menu</h1>\ntarget:\n<h1 style="color: firebrick">Menu</h1>\n'
               '<ul><li>Tea</li><li>Cake</li></ul>\n```',
         answer='<h1 style="color: firebrick">Menu</h1>\n<ul>\n  <li>Tea</li>\n  <li>Cake</li>\n</ul>\n'),
    dict(id="js", group="Web pages", title="The robot in JavaScript", icon="🤖",
         good="JavaScript: the box is a page, and only what's inside its <script> runs the robot.",
         block="```puzzle\nlang: js\ncode: <h1>Robot Run</h1>\nR . .\n# # .\nG . .\n```",
         answer="<h1>Robot Run</h1>\n<script>\nrobot.right(2);\nrobot.down(2);\nrobot.left(2);\n</script>\n"),
    # --------------------------------------------------------------- Databases
    dict(id="sql", group="Databases", title="A query result to match", icon="🗃",
         good="SQL: students see the tables and write the query whose result matches the target.",
         block="```puzzle\nmatch: sql\nsetup:\nCREATE TABLE snacks (name TEXT, price INTEGER);\n"
               "INSERT INTO snacks VALUES ('Popcorn', 3), ('Nachos', 5), ('Pretzel', 6);\n"
               "target:\nname | price\nNachos | 5\nPretzel | 6\n```",
         answer="SELECT name, price FROM snacks WHERE price > 4;\n"),
    dict(id="php", group="Databases", title="A PHP page to match", icon="🐘",
         good="PHP: the page the student's PHP prints is compared with the target page.",
         block="```puzzle\nmatch: php\ntarget:\n<h1>Menu</h1>\n<p>2 items</p>\n```",
         answer='<h1>Menu</h1>\n<?php\n$count = 2;\necho "<p>$count items</p>";\n?>\n'),
]
