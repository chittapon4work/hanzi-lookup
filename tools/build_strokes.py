#!/usr/bin/env python3
"""Build data/strokes.json for the "Basic strokes" page (#/strokes). Standard library only.

    python tools/build_strokes.py

Inputs (checked in, so the build is reproducible):
  tools/strokes-src/strokes-research.tsv   the 33 strokes: Chinese name, pinyin, class, Unicode stroke
                                            character, example characters
  tools/strokes-src/strokes-texts.tsv      one "how to write it" sentence per stroke in th/en/ru/fr
  data/strokes/<hex>.json                  stroke outlines of the example characters (Make Me a Hanzi)
The name_th/en/ru/fr columns of the research file are ignored on purpose: the page shows Chinese names
and pinyin only. The brush shape of each stroke is cut out of one example character (GLYPH below).
Afterwards the data version is stamped, so the service worker serves the new file.
"""
import csv
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SRC = Path(__file__).resolve().parent / "strokes-src"
DATA = ROOT / "data"

CLASSES = [("横", "héng"), ("竖", "shù"), ("撇", "piě"), ("点", "diǎn"), ("折", "zhé")]
# the eight basic strokes, in the order of the circle: stroke number in the table, name, pinyin.
# 折 and 钩 never stand alone; they are shown as their typical forms 横折 (8) and 竖钩 (7).
BASIC = [(4, "点", "diǎn"), (1, "横", "héng"), (2, "竖", "shù"), (3, "撇", "piě"),
         (5, "捺", "nà"), (6, "提", "tí"), (8, "折", "zhé"), (7, "钩", "gōu")]
# (character, stroke number inside it, counted from 1) whose outline is the picture of each stroke;
# checked by eye on a sheet of all strokes of the examples. 16 has no example in the stroke data.
GLYPH = {1: ("二", 2), 2: ("十", 2), 3: ("人", 1), 4: ("六", 1), 5: ("人", 2), 6: ("打", 3), 7: ("小", 1),
         8: ("口", 2), 9: ("又", 1), 10: ("买", 1), 11: ("山", 2), 12: ("西", 5), 13: ("叫", 4), 14: ("红", 1),
         15: ("女", 1), 17: ("狗", 2), 18: ("我", 5), 19: ("凹", 2), 20: ("朵", 2), 21: ("说", 2), 22: ("月", 2),
         23: ("风", 2), 24: ("鼎", 6), 25: ("专", 3), 26: ("电", 5), 27: ("凸", 4), 28: ("及", 2), 29: ("九", 2),
         30: ("那", 5), 31: ("马", 2), 32: ("乃", 1), 33: ("心", 2)}
RARE = {16, 19, 24, 27}   # the research file asks for a "rare" label on these four
MIN_SIDE = 360            # a short stroke (a dot) is not blown up to fill its box


def flip(d):
    """The stroke data has y pointing up (baseline 900); give it y pointing down. Returns path and bbox."""
    xs, ys, out = [], [], []
    for tok in re.findall(r"[A-Za-z]|-?\d+(?:\.\d+)?", d):
        if tok.isalpha():
            out.append(tok)
            nums = []
        else:
            nums.append(float(tok))
            if len(nums) == 2:
                x, y = nums[0], 900 - nums[1]
                nums = []
                xs.append(x)
                ys.append(y)
                out.append(f"{round(x)} {round(y)}")
    return " ".join(out), (min(xs), min(ys), max(xs), max(ys))


def glyph(ch, i):
    data = json.loads((DATA / "strokes" / f"{ord(ch):x}.json").read_text(encoding="utf-8"))
    d, (x0, y0, x1, y1) = flip(data["strokes"][i - 1])
    side = max(x1 - x0, y1 - y0, MIN_SIDE) + 40
    cx, cy = (x0 + x1) / 2, (y0 + y1) / 2
    return {"ch": ch, "i": i, "d": d, "vb": [round(cx - side / 2), round(cy - side / 2), round(side), round(side)]}


def examples(text):
    """'奶 (HSK 1) 乃 (rare)' -> (['奶', '乃'], ['乃']); notes in brackets are dropped, 'rare' is kept."""
    chars, rare = [], []
    for ch, note in re.findall(r"([一-鿿])(?:\s*\(([^)]*)\))?", text):
        chars.append(ch)
        if note.strip() == "rare":
            rare.append(ch)
    return chars, rare


def main():
    research = list(csv.DictReader((SRC / "strokes-research.tsv").open(encoding="utf-8", newline=""), delimiter="\t"))
    texts = {r["order"]: r for r in csv.DictReader((SRC / "strokes-texts.tsv").open(encoding="utf-8", newline=""), delimiter="\t")}
    names = [c[0] for c in CLASSES]
    rows = []
    for r in research:
        n = int(r["order"])
        ex, ex_rare = examples(r["examples"])
        t = texts[r["order"]]
        assert r["class"] in names and r["name_zh"] == t["name_zh"], n
        assert r["unicode_char"] and ord(r["unicode_char"]) == int(r["codepoint"][2:], 16), n
        row = {"n": n, "zh": r["name_zh"], "py": r["name_pinyin"], "cls": names.index(r["class"]),
               "u": r["unicode_char"], "ex": ex, "how": {k: t["how_" + k] for k in ("th", "en", "ru", "fr")}}
        if ex_rare:
            row["exRare"] = ex_rare
        if n in RARE:
            row["rare"] = 1
        if n in GLYPH:
            row["g"] = glyph(*GLYPH[n])
        rows.append(row)
    assert [r["n"] for r in rows] == list(range(1, 34))
    out = {"classes": [{"zh": z, "py": p} for z, p in CLASSES],
           "basic": [{"n": n, "zh": z, "py": p} for n, z, p in BASIC], "strokes": rows}
    path = DATA / "strokes.json"
    path.write_text(json.dumps(out, ensure_ascii=False, separators=(",", ":")), encoding="utf-8", newline="\n")
    print(f"{path.relative_to(ROOT)}: {len(rows)} strokes, {path.stat().st_size} bytes")
    sys.path.insert(0, str(Path(__file__).parent))
    from build import stamp_version
    print("data version", stamp_version())


if __name__ == "__main__":
    main()
