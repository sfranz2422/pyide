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

GROUPS = ["Starting out", "Decisions", "Loops", "Functions", "Strings", "Lists, objects and data", "Files", "Boss levels", "No code: Hardware and Inf Sys", "Web pages", "Databases"]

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
    dict(id="blanks", group="Starting out", title="Drag the pieces into the blanks", icon="🧲",
         good="New syntax, early in a lesson: drag each piece into its blank (or click it, then the blank). Pieces that don't belong are mixed in, so = and == have to be told apart.",
         block='```puzzle\nmatch: blanks\ntarget:\nday = input("Day? ")\n[[if]] day [[==]] "friday"[[:]]\n'
               '    print("Almost the weekend!")\n[[else]]:\n    print("Not yet.")\nextra:\n=\nelif\n;\n```',
         blanks=["if", "==", ":", "else"]),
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
    dict(id="keys", group="Starting out", title="Keys and locked doors", icon="🔑",
         good="Commands in order: pick up the key, unlock the door from beside it, then go round to the gem. Walking into the lock first is said.",
         block="```puzzle\nR . K\n# # X\nG . .\n```",
         answer='robot.right(2)\nrobot.pick_up()\nrobot.open("down")\nrobot.down(2)\nrobot.left(2)\n'),
    dict(id="switch", group="Starting out", title="A switch, a gate and coins", icon="🔘",
         good="Sequencing: the switch opens the gate, but only once the robot has stepped on it, and every coin counts.",
         block="```puzzle\nR C C S\n= # # #\nG C C .\n```",
         answer="robot.right(3)\nrobot.left(3)\nrobot.down(2)\nrobot.right(2)\n"),
    dict(id="robot", group="Loops", title="Robot commands, few lines", icon="🤖",
         good="for loops: max lines: makes a loop the only way down a long corridor.",
         block="```puzzle\nmax lines: 2\nR . . . . G\n```",
         answer="for step in range(5):\n    robot.right()\n"),
    dict(id="define", group="Functions", title="Teach the robot a move", icon="🪜",
         good="Functions: the path repeats and the lines are few, so def stair(): is the way through.",
         block="```puzzle\ndefine: stair\nmax lines: 6\nR . # # #\n# . . # #\n# # . . #\n# # # . G\n```",
         answer="def stair():\n    robot.right()\n    robot.down()\n\nfor i in range(3):\n    stair()\nrobot.right()\n"),
    dict(id="turtle", group="Loops", title="Match the drawing (turtle)", icon="🐢",
         good="Loops: the turtle has to draw the target, on a grid that shows how long each side is. Flipped, too big, turned or one side short each get their own hint. max lines: 5 makes the loop the only way.",
         block="```puzzle\nmatch: turtle\nmax lines: 5\nhint: A square has 4 sides that are the same, so the loop runs 4 times.\nhint: Each time around: forward(100), then left(90), both indented.\n"
               "code: import turtle\ncode: t = turtle.Turtle()\ncode: for i in range(_____):\ncode:     t.forward(_____)\ncode:     t.left(90)\n"
               "target:\nimport turtle\nt = turtle.Turtle()\nfor i in range(4):\n    t.forward(100)\n    t.left(90)\n```",
         answer="import turtle\nt = turtle.Turtle()\nfor i in range(4):\n    t.forward(100)\n    t.left(90)\n"),
    dict(id="turtle-define", group="Functions", title="Draw with your own function (turtle)", icon="🐢",
         good="Functions with a parameter: one square(size) draws all three squares. define: makes them write it, and the colors have to match too.",
         block="```puzzle\nmatch: turtle\ndefine: square\ncode: import turtle\ncode: t = turtle.Turtle()\ncode: t.color(\"blue\")\ntarget:\nimport turtle\nt = turtle.Turtle()\nt.color(\"blue\")\n"
               "for size in [40, 80, 120]:\n    for i in range(4):\n        t.forward(size)\n        t.left(90)\n```",
         answer="import turtle\nt = turtle.Turtle()\nt.color(\"blue\")\ndef square(size):\n    for i in range(4):\n        t.forward(size)\n        t.left(90)\nsquare(40)\nsquare(80)\nsquare(120)\n"),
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
    dict(id="file", group="Files", title="A notepad: add to a file", icon="📝",
         good="Writing files: the file is a notepad page. \"w\" wipes it, \"a\" adds under what's there, and every fo.write() types onto it, with each \\n shown as ↵. Here the team is already in the file, so only \"a\" keeps them.",
         block='```puzzle\nmatch: file\nfile: team.txt\ncode: with open("team.txt", "_____") as fo:\ncode:     fo.write("Sam\\n")\nstart:\nAva\nBen\ntarget:\nAva\nBen\nSam\n```',
         answer='with open("team.txt", "a") as fo:\n    fo.write("Sam\\n")\n'),
    dict(id="file-read", group="Files", title="A notepad: read a file", icon="📖",
         good="Reading files: readline() lights up the line it takes, ↵ and all, so the program has to .strip() it before printing.",
         block='```puzzle\nmatch: file\nfile: snacks.txt\ncode: with open("snacks.txt", "r") as fo:\ncode:     first = fo.readline()\ncode:     second = fo.readline()\nstart:\nchips\npopcorn\napples\nprints:\nFirst: chips\nSecond: popcorn\n```',
         answer='with open("snacks.txt", "r") as fo:\n    first = fo.readline()\n    second = fo.readline()\nprint(f"First: {first.strip()}")\nprint(f"Second: {second.strip()}")\n'),
    # ------------------------------------------- Dec 2026: the newer kinds
    dict(id="scale", group="Decisions", title="Balance scales", icon="⚖️",
         good="True, False and the comparison signs: weigh(age >= 13) puts it on a scale, and each row's scale has to say what the target says (13 is the row that catches > for >=).",
         block="```puzzle\nmatch: scale\nfields: age\ncode: weigh(age _____ 13)\ntarget:\n15 -> True\n13 -> True\n12 -> False\n```",
         answer="weigh(age >= 13)\n"),
    dict(id="letters", group="Strings", title="Letter tiles", icon="🔤",
         good="Indexes and slices: each letter wears its index (and its negative one), the letters the code reads light up, and the screen has to say the target.",
         block="```puzzle\nmatch: letters\nword: OCEAN\ncode: print(word[_____])\ntarget: CEA\n```",
         answer="print(word[1:4])\n"),
    dict(id="street", group="Lists, objects and data", title="A street of houses", icon="🚲",
         good="Looping over a list: the cart rides past every house as the loop does, and deliver(house) leaves a package. Only the even houses ordered one.",
         block="```puzzle\nmatch: street\ngiven: houses = 8, 55, 27, 14, 86, 25\ncode: for house in houses:\ntarget: 8, 14, 86\n```",
         answer="for house in houses:\n    if house % 2 == 0:\n        deliver(house)\n"),
    dict(id="stream", group="Loops", title="One at a time", icon="🎣",
         good="The biggest so far, counting, a flag: the items go by one at a time and the variables are signs that change as they do.",
         block="```puzzle\nmatch: stream\ngiven: fish = 12, 48, 41, 7, 30\nwatch: biggest, smallest\ncode: biggest = fish[0]\ncode: smallest = fish[0]\ntarget: biggest = 48, smallest = 7\n```",
         answer="biggest = fish[0]\nsmallest = fish[0]\nfor f in fish:\n    if f > biggest:\n        biggest = f\n    if f < smallest:\n        smallest = f\n"),
    dict(id="kitchen", group="Functions", title="A kitchen of orders", icon="🥪",
         good="The order of steps, then a function with a parameter: add(\"ham\") and serve(), and with define: one make_sandwich(filling) for every order.",
         block="```puzzle\nmatch: kitchen\ndefine: make_sandwich\nmax lines: 7\ntarget:\nbread, ham, bread\nbread, cheese, bread\nbread, tomato, bread\n```",
         answer="def make_sandwich(filling):\n    add(\"bread\")\n    add(filling)\n    add(\"bread\")\n    serve()\n\nfor order in orders:\n    make_sandwich(order[1])\n"),
    dict(id="tank", group="Boss levels", title="Fill the tank (a new size every Run)", icon="🪣",
         good="while loops: three tanks, a different size every Run, so a counted loop fills only the one it was counted for. Stop when it's full.",
         block="```puzzle\nmatch: tank\nsize: 20-50\nbucket: 3\nrandom: 3\ncount: yes\n```",
         answer="buckets = 0\nwhile not is_full():\n    carry()\n    buckets = buckets + 1\nprint(buckets)\n"),
    dict(id="random", group="Boss levels", title="A board that changes", icon="❔",
         good="Any robot puzzle: each ? is a gem or nothing, drawn again every Run, three boards at a time, so the robot has to look.",
         block="```puzzle\nrandom: 3\nmax lines: 6\nR . . . .\n# ? ? ? ?\n```",
         answer="for step in range(4):\n    robot.right()\n    if robot.sees_gem(\"down\"):\n        robot.down()\n        robot.up()\n"),
    dict(id="bossword", group="Boss levels", title="Any word", icon="🔤",
         good="Letter tiles with a word drawn every Run (solution: is the teacher's program, never shown): word[4] gets OCEAN's last letter and no other word's.",
         block="```puzzle\nmatch: letters\nword: {OCEAN|PLANET|ROBOT|GALAXY|MOON}\nrandom: 3\ncode: print(word[_____])\nsolution:\nprint(word[-1])\n```",
         answer="print(word[-1])\n"),
    # ------------------------------- Dec 2026: clicked, not typed (no code)
    dict(id="steps", group="No code: Hardware and Inf Sys", title="Steps in order", icon="🪜",
         good="Any process: installing RAM, the boot process, the design cycle, how a web page loads. Click the steps into order; one doesn't belong.",
         block="```puzzle\nmatch: steps\ntarget:\nShut down the computer\nUnplug the power cord\nPut on an anti-static wrist strap\n"
               "Open the case\nPush the RAM slot's clips open\nLine up the notch and press the stick in\nClose the case and power on\n"
               "extra:\nTouch the gold pins to check them\n```",
         order=True),
    dict(id="label", group="No code: Hardware and Inf Sys", title="Label the picture", icon="🏷️",
         good="The parts of a motherboard (or any diagram): click a label, then its spot. One label belongs nowhere.",
         block="```puzzle\nmatch: label\nimage: /static/lab/img/board-atx.jpg\ntarget:\n57, 32 -> CPU socket\n81, 31 -> RAM slots\n"
               "94, 29 -> 24-pin power\n39, 59 -> PCIe x16 slot\n25, 67 -> CMOS battery\nextra:\nPower supply\n```",
         place=[["CPU socket", 0], ["RAM slots", 1], ["24-pin power", 2], ["PCIe x16 slot", 3], ["CMOS battery", 4]]),
    dict(id="labeltext", group="No code: Hardware and Inf Sys", title="Label the parts of a URL", icon="🔗",
         good="Label the picture, made of text: the pieces of a URL (or an email address, a file path) are the spots.",
         block="```puzzle\nmatch: label\ntext: https:// | www.example.com | /shop/cart\ntarget:\nhttps:// -> protocol\n"
               "www.example.com -> domain name\n/shop/cart -> path\nextra:\nIP address\n```",
         place=[["protocol", 0], ["domain name", 1], ["path", 2]]),
    dict(id="sort", group="No code: Hardware and Inf Sys", title="Sort into bins", icon="🗂️",
         good="Any class: input or output, sensor or actuator, UI or UX, hardware or software. Click a card, then its bin.",
         block="```puzzle\nmatch: sort\nbins: Input, Output, Storage\ntarget:\nkeyboard -> Input\nmicrophone -> Input\n"
               "monitor -> Output\nprinter -> Output\nSSD -> Storage\nUSB flash drive -> Storage\n```",
         sort=[["keyboard", "Input"], ["microphone", "Input"], ["monitor", "Output"], ["printer", "Output"], ["SSD", "Storage"], ["USB flash drive", "Storage"]]),
    dict(id="spot", group="No code: Hardware and Inf Sys", title="Spot the problems", icon="🔍",
         good="HCI and accessibility: click what's wrong with this sign-up form. Each problem found says why it's a problem.",
         block="```puzzle\nmatch: spot\ntarget:\n<h2 style=\"color:#c8c8c8\" data-flaw=\"Light gray on white is too hard to read.\">Create your account</h2>\n"
               "<p><input placeholder=\"Email\"></p>\n<p><input type=\"password\" data-flaw=\"No label: once you type, nothing says what this box is for.\"></p>\n"
               "<p><button style=\"font-size:9px;padding:1px 3px\" data-flaw=\"The button is far too small to tap.\">OK</button></p>\n```",
         spot=True),
    dict(id="bits", group="No code: Hardware and Inf Sys", title="Bit switches", icon="💡",
         good="Bits and bytes: flip the switches to make each number; a letter in quotes is its character code.",
         block="```puzzle\nmatch: bits\ntarget: 13, \"A\"\n```",
         bits=True),
    dict(id="cards", group="No code: Hardware and Inf Sys", title="The robot with arrow cards", icon="🃏",
         good="Algorithms without typing: the program is a row of cards. Keys and locked doors work as they do in code.",
         block="```puzzle\ncards: yes\nR . K\n# # X\nG . .\n```",
         cards=["Right", "Right", "Pick up the key", "Open the door below", "Down", "Down", "Left", "Left"]),
    dict(id="home", group="No code: Hardware and Inf Sys", title="Smart-home rules", icon="🏠",
         good="IoT: sensors and actuators. Make WHEN … THEN … rules, and the day plays out: the fan only when it's hot.",
         block="```puzzle\nmatch: home\nactions: alarm on\ntarget:\n7:00 motion = yes -> lights on\n9:00 motion = no -> lights off\n"
               "14:00 temperature = 88 -> fan on\n18:00 temperature = 72 -> nothing\n```",
         rules=[["motion", "is", "yes", "lights on"], ["motion", "is", "no", "lights off"], ["temperature", "is above", "80", "fan on"]]),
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
