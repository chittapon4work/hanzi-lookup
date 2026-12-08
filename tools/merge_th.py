"""Merge a Thai TSV (columns: word, thai) into data-src/th.json.

    python tools/merge_th.py path/to/th-filled.tsv
    python tools/build.py

Safe to run again with a newer file: rows with Thai text replace the old value,
empty rows change nothing. Words that are not keys of th.json are reported and
skipped.
"""
import json
import sys
from pathlib import Path

TH = Path(__file__).resolve().parent.parent / "data-src" / "th.json"


def main():
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    thai = json.loads(TH.read_text(encoding="utf-8"))
    lines = Path(sys.argv[1]).read_text(encoding="utf-8-sig").splitlines()
    if not lines or lines[0].split("\t")[:2] != ["word", "thai"]:
        sys.exit("The first line must be: word<TAB>thai")
    added = changed = same = 0
    skipped = []
    for number, line in enumerate(lines[1:], 2):
        if not line.strip():
            continue
        cells = [c.strip() for c in line.split("\t")]
        if len(cells) != 2 or cells[0] not in thai:
            skipped.append((number, cells[0]))
            continue
        word, value = cells
        if not value or thai[word] == value:
            same += 1
            continue
        if thai[word]:
            changed += 1
        else:
            added += 1
        thai[word] = value
    TH.write_text(json.dumps(thai, ensure_ascii=False, indent=0) + "\n", encoding="utf-8", newline="\n")
    filled = sum(1 for v in thai.values() if v.strip())
    print(f"added {added}, changed {changed}, unchanged or empty {same}, skipped {len(skipped)}")
    print(f"th.json now has Thai for {filled} of {len(thai)} words")
    for number, word in skipped[:20]:
        print(f"  skipped line {number}: {ascii(word)}")


if __name__ == "__main__":
    main()
