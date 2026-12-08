#!/usr/bin/env python3
"""Draw icons/*.png (the character 字) from the stroke data. Needs Pillow.

Only needed to change the icons; the PNG files are committed.
    python tools/make_icons.py      (after tools/build.py)
"""
import json
import re
from pathlib import Path

from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parent.parent
RED, WHITE = (179, 38, 30), (255, 255, 255)


def polygon(path):
    """Flatten the SVG path commands used by the stroke data (M L Q C Z)."""
    tokens = re.findall(r"[MLQCZ]|-?\d+(?:\.\d+)?", path)
    points, i, cmd = [], 0, None
    while i < len(tokens):
        if tokens[i].isalpha():
            cmd = tokens[i]
            i += 1
        if cmd == "Z":
            continue
        n = {"M": 1, "L": 1, "Q": 2, "C": 3}[cmd]
        ctrl = [(float(tokens[i + 2 * k]), float(tokens[i + 2 * k + 1])) for k in range(n)]
        i += 2 * n
        if n == 1:
            points.append(ctrl[0])
            continue
        pts = [points[-1]] + ctrl
        for step in range(1, 17):
            t = step / 16
            level = pts
            while len(level) > 1:
                level = [((1 - t) * a[0] + t * b[0], (1 - t) * a[1] + t * b[1]) for a, b in zip(level, level[1:])]
            points.append(level[0])
    return points


def main():
    strokes = json.loads((ROOT / "data" / "strokes" / f"{ord('字'):x}.json").read_text(encoding="utf-8"))["strokes"]
    big = 2048
    img = Image.new("RGB", (big, big), RED)
    draw = ImageDraw.Draw(img)
    scale = big * 0.66 / 1024          # inside the safe zone of maskable icons
    off = (big - 1024 * scale) / 2
    for s in strokes:                  # data coordinates: y axis up, top at 900
        draw.polygon([(off + x * scale, off + (900 - y) * scale) for x, y in polygon(s)], fill=WHITE)
    (ROOT / "icons").mkdir(exist_ok=True)
    for name, size in (("icon-192.png", 192), ("icon-512.png", 512), ("apple-touch-icon.png", 180)):
        img.resize((size, size), Image.LANCZOS).save(ROOT / "icons" / name, optimize=True)


if __name__ == "__main__":
    main()
