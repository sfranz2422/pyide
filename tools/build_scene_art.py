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
HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(os.path.dirname(HERE), "static", "scene")


def background(px):
    r, g, b = px[:3]
    return min(r, g, b) >= 200 and max(r, g, b) - min(r, g, b) <= 18     # light and gray: white or checkerboard


def cut(path):
    im = Image.open(path).convert("RGB")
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
    box = out.getbbox()
    out = out.crop(box)
    scale = 360 / out.size[1]
    return out.resize((max(1, round(out.size[0] * scale)), 360), Image.LANCZOS)


if __name__ == "__main__":
    src = os.path.expanduser(sys.argv[1] if len(sys.argv) > 1 else "~/Downloads/scene_characters")
    os.makedirs(OUT, exist_ok=True)
    for name, pose in MAP.items():
        img = cut(os.path.join(src, name))
        img.save(os.path.join(OUT, pose + ".webp"), "WEBP", quality=88, method=6)
        print(pose, img.size, os.path.getsize(os.path.join(OUT, pose + ".webp")))
