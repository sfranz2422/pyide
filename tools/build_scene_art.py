#!/usr/bin/env python3
"""The scene cast's pictures (notes.js ```scene), from the teacher's Gemini art.

    python3 tools/build_scene_art.py ~/Downloads/scene_characters

Each picture is cut out of its background — plain white, or the gray-and-white
checkerboard Gemini paints when asked for no background — by flooding in from
the edges through anything light and gray, so the dark outline stops it and
whites inside a character (eyes, a shirt's print) are kept. Then cropped to
the character, shrunk to 360px tall and saved as static/scene/<name>.webp.

Which picture is which is the MAP below (Gemini names its files by hash).
"""
import os, sys
from collections import deque
from PIL import Image

MAP = {
    "Gemini_Generated_Image_60hpbv60hpbv60hp.jpeg": "robo-talk",
    "Gemini_Generated_Image_fpadyefpadyefpad.jpeg": "robo-point",
    "Gemini_Generated_Image_r8lgh5r8lgh5r8lg.jpeg": "robo-think",
    "Gemini_Generated_Image_gaxy0pgaxy0pgaxy.jpeg": "robo-happy",
    "Gemini_Generated_Image_bb4vb7bb4vb7bb4v.jpeg": "ava-talk",
    "Gemini_Generated_Image_y30y7jy30y7jy30y.jpeg": "ava-think",
    "Gemini_Generated_Image_7wbgnu7wbgnu7wbg.jpeg": "ava-confused",
    "Gemini_Generated_Image_bpfenvbpfenvbpfe.jpeg": "ava-happy",
    "Gemini_Generated_Image_pzd45qpzd45qpzd4.jpeg": "sam-talk",
    "Gemini_Generated_Image_3criw93criw93cri.jpeg": "sam-think",
    "Gemini_Generated_Image_kc1e1ckc1e1ckc1e.jpeg": "sam-confused",
    "Gemini_Generated_Image_brs7hqbrs7hqbrs7.jpeg": "sam-happy",
}
# Later students came as ONE picture of four poses in a 2×2 grid (Dec 2026):
# talking top left, thinking top right, confused bottom left, happy bottom right.
GRIDS = {
    "Gemini_Generated_Image_xhfsavxhfsavxhfs.jpeg": "maya",
    "Gemini_Generated_Image_yndg2vyndg2vyndg.jpeg": "leo",
    "Gemini_Generated_Image_kmagcjkmagcjkmag.jpeg": "priya",
    "Gemini_Generated_Image_k47o48k47o48k47o.jpeg": "kai",
    "Gemini_Generated_Image_qcyo22qcyo22qcyo.jpeg": "lily",
}
GRID_POSES = (("talk", 0, 0), ("think", 1, 0), ("confused", 0, 1), ("happy", 1, 1))
MIRROR_POSES = ("talk", "confused")
# The stage's room for a slide theme (bg-<theme>.webp; "classroom" for none):
# kept whole, 16:9, shrunk for Chromebooks.
BACKGROUNDS = {
    "Gemini_Generated_Image_y32yf0y32yf0y32y.jpeg": "classroom",
    "Gemini_Generated_Image_nf6hdrnf6hdrnf6h.jpeg": "arcade",
    "Gemini_Generated_Image_ve2iguve2iguve2i.jpeg": "space",
    "Gemini_Generated_Image_h43i6bh43i6bh43i.jpeg": "fall",
    "Gemini_Generated_Image_t334zit334zit334.jpeg": "winter",
    "Gemini_Generated_Image_cvl2sgcvl2sgcvl2.jpeg": "christmas",
}
HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(os.path.dirname(HERE), "static", "scene")


def background(px):
    r, g, b = px[:3]
    return min(r, g, b) >= 200 and max(r, g, b) - min(r, g, b) <= 18     # light and gray: white or checkerboard


def cut(path, box=None):
    im = Image.open(path).convert("RGB")
    if box:
        im = im.crop(box)
    im = im.resize((900, 900), Image.LANCZOS)
    w, h = im.size
    px = im.load()
    clear = bytearray(w * h)
    q = deque()
    for x in range(w):
        q.append((x, 0)); q.append((x, h - 1))
    for y in range(h):
        q.append((0, y)); q.append((w - 1, y))
    while q:
        x, y = q.popleft()
        i = y * w + x
        if clear[i] or not background(px[x, y]):
            continue
        clear[i] = 1
        if x > 0: q.append((x - 1, y))
        if x < w - 1: q.append((x + 1, y))
        if y > 0: q.append((x, y - 1))
        if y < h - 1: q.append((x, y + 1))
    out = im.convert("RGBA")
    op = out.load()
    for y in range(h):
        for x in range(w):
            if clear[y * w + x]:
                op[x, y] = (255, 255, 255, 0)
    # Only the figure: a 2×2 grid's quarter can carry a sliver of the next
    # pose at its edge, which getbbox would count, shrinking the figure.
    # The longest run of rows (then columns) with something in them is it.
    def band(filled):
        best, start = (0, len(filled)), None
        runs = []
        for i, f in enumerate(list(filled) + [False]):
            if f and start is None:
                start = i
            elif not f and start is not None:
                runs.append((start, i)); start = None
        return max(runs, key=lambda r: r[1] - r[0]) if runs else best
    alpha = out.getchannel("A").point(lambda v: 255 if v > 40 else 0)
    ap = alpha.load()
    rows = [sum(1 for x in range(w) if ap[x, y]) > 2 for y in range(h)]
    top, bottom = band(rows)
    cols = [sum(1 for y in range(top, bottom) if ap[x, y]) > 2 for x in range(w)]
    left, right = band(cols)
    out = out.crop((left, top, right, bottom))
    scale = 360 / out.size[1]
    return out.resize((max(1, round(out.size[0] * scale)), 360), Image.LANCZOS)


if __name__ == "__main__":
    src = os.path.expanduser(sys.argv[1] if len(sys.argv) > 1 else "~/Downloads/scene_characters")
    os.makedirs(OUT, exist_ok=True)
    for name, pose in MAP.items():
        img = cut(os.path.join(src, name))
        img.save(os.path.join(OUT, pose + ".webp"), "WEBP", quality=88, method=6)
        print(pose, img.size, os.path.getsize(os.path.join(OUT, pose + ".webp")))
    for name, who in GRIDS.items():
        w, h = Image.open(os.path.join(src, name)).size
        for pose, col, row in GRID_POSES:
            img = cut(os.path.join(src, name), (col * w // 2, row * h // 2, (col + 1) * w // 2, (row + 1) * h // 2))
            # A student stands on the right, facing Robo (Ava and Sam face
            # left). Gemini drew these five's talking and confused poses
            # facing right — Kai gestured off the stage (Dec 2026, the
            # teacher) — so those two are mirrored. Their thinking and happy
            # poses already face Robo (a thumbs-up on his side, as Sam's):
            # mirrored, Kai's face turned away and his thumb pointed off the
            # stage (the teacher).
            if pose in MIRROR_POSES:
                img = img.transpose(Image.FLIP_LEFT_RIGHT)
            img.save(os.path.join(OUT, "%s-%s.webp" % (who, pose)), "WEBP", quality=88, method=6)
            print(who, pose, img.size, os.path.getsize(os.path.join(OUT, "%s-%s.webp" % (who, pose))))
    for name, theme in BACKGROUNDS.items():
        im = Image.open(os.path.join(src, name)).convert("RGB")
        w, h = im.size
        th = round(w * 9 / 16)
        if th < h:                          # taller than 16:9: keep the bottom (the floor)
            im = im.crop((0, h - th, w, h))
        im = im.resize((1280, round(1280 * im.size[1] / im.size[0])), Image.LANCZOS)
        out = os.path.join(OUT, "bg-%s.webp" % theme)
        im.save(out, "WEBP", quality=80, method=6)
        print("bg", theme, im.size, os.path.getsize(out))
