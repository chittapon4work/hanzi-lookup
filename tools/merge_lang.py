"""Merge a TSV of meanings into data-src/<lang>.json.

    python tools/merge_lang.py th path/to/th-filled.tsv
    python tools/merge_lang.py ru path/to/ru-filled.tsv
    python tools/merge_lang.py fr path/to/fr-filled.tsv
    python tools/build.py

The first line of the file is: word<TAB><lang> (or "meaning", or "thai" for th).
Safe to run again with a newer file: rows with text replace the old value, empty
rows change nothing. Words that are not keys of the JSON file are reported and
skipped.
"""
import json
import sys
from pathlib import Path

SRC = Path(__file__).resolve().parent.parent / "data-src"
COLUMNS = {"th": ("th", "thai"), "ru": ("ru", "russian"), "fr": ("fr", "french")}


def main():
    if len(sys.argv) != 3 or sys.argv[1] not in COLUMNS:
        sys.exit(__doc__)
    lang = sys.argv[1]
    target = SRC / f"{lang}.json"
    meanings = json.loads(target.read_text(encoding="utf-8"))
    lines = Path(sys.argv[2]).read_text(encoding="utf-8-sig").splitlines()
    header = lines[0].split("\t")[:2] if lines else []
    if len(header) != 2 or header[0] != "word" or header[1] not in (*COLUMNS[lang], "meaning"):
        sys.exit(f"The first line must be: word<TAB>{lang}")
    added = changed = same = 0
    skipped = []
    for number, line in enumerate(lines[1:], 2):
        if not line.strip():
            continue
        cells = [c.strip() for c in line.split("\t")]
        if len(cells) != 2 or cells[0] not in meanings:
            skipped.append((number, cells[0]))
            continue
        word, value = cells
        if not value or meanings[word] == value:
            same += 1
            continue
        if meanings[word]:
            changed += 1
        else:
            added += 1
        meanings[word] = value
    target.write_text(json.dumps(meanings, ensure_ascii=False, indent=0) + "\n", encoding="utf-8", newline="\n")
    filled = sum(1 for v in meanings.values() if v.strip())
    print(f"added {added}, changed {changed}, unchanged or empty {same}, skipped {len(skipped)}")
    print(f"{target.name} now has meanings for {filled} of {len(meanings)} words")
    for number, word in skipped[:20]:
        print(f"  skipped line {number}: {ascii(word)}")


if __name__ == "__main__":
    main()
