#!/usr/bin/env python3
"""Keep vulgar and offensive words out of the site's data.

    python tools/vulgar.py       filter the data already built in data/
    (tools/build.py and tools/build_lm.py run this by themselves)

What goes:
  - words with at least half of their senses marked vulgar by CC-CEDICT
  - the hand list below (words CC-CEDICT does not mark)
  - words left with no meaning once their vulgar senses are dropped
  - the example sentences that use a removed word
Words with an ordinary meaning too (日, 干, 靠 ...) stay and lose only the vulgar
senses. Single characters keep their page. tools/vulgar-words.txt lists what
was removed; a later build reads it again, so nothing comes back.
Running it twice changes nothing.
"""
import collections
import json
import re
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import build  # noqa: E402

DATA = build.DATA
LIST = Path(__file__).resolve().parent / "vulgar-words.txt"

# CC-CEDICT labels: "(vulgar)", "(vulgar, offensive)", "(taboo curse)", "(curse word)", "(expletive)" ...
# Some plain swearing has no label ("fuck!"), so those words count too.
SENSE = re.compile(r"\([^()]*\b(?:vulgar|offensive|taboo curse|curse word|multipurpose curse|expletive)\b[^()]*\)"
                   r"|\b(?:fuck\w*|motherfucker|cunt|asshole|dickhead)\b", re.I)
# a sense that only points to another word: "variant of 肏你媽|肏你妈[cào nǐ mā]"
REF = re.compile(r"^(?:\([^()]*\) )?(?:(?:euphemistic|old|erhua) )?(?:variant of|alternative (?:form )?(?:of|for)|see) "
                 r"([^\[ ]+)\[")
POINTS = re.compile(r"\b(?:variant of|see|same as|alternative|euphemistic|substitute|equivalent)\b", re.I)

# Also used in an ordinary way: the word stays, its vulgar senses go.
KEEP = set("鸡儿 雞兒 滚开 滾開 靠腰 坑爹 洨".split())
# Ordinary words the owner wants kept, though every sense CC-CEDICT gives them is
# marked vulgar: they stay with these meanings instead.
REWRITE = {"你妈": ["your mom"], "狗吃屎": ["to fall flat on one's face"]}
# Insults and slurs CC-CEDICT does not mark (or not in half of their senses).
HAND = set("王八蛋 婊子 贱货 賤貨 混蛋 浑蛋 渾蛋 黑鬼 黄祸 黃禍 虫豸 蟲豸 淫穴 小婊砸 绿茶婊 綠茶婊 圣母婊 聖母婊".split())
# every word that contains one of these goes too
INSIDE = "王八蛋 婊子 贱货 賤貨 混蛋 浑蛋 渾蛋 黑鬼".split()
# characters that make a sentence vulgar on their own
CHARS = "屄肏"
# In a sentence these are nearly always plain "your mum" (你妈会开车吗？), so
# they do not count there; the insults built on them are caught by name.
ORDINARY = {"你妈", "你媽"}
INSULTS = ("你妈杂种",)
FRENCH = {"baiser", "niquer", "bite", "bite (argot)", "bracquemart", "queue", "va te faire foutre",
          "fous le camp !", "WTF", "merde", "chatte (vagin)", "vagin", "vulve"}


def fnv(word):
    """A short mark for a removed word, so the site can say "not found" without
    carrying the word itself. Same function as wordMark() in app.js."""
    h = 2166136261
    for ch in word:
        h = ((h ^ ord(ch)) * 16777619) & 0xFFFFFFFF
    return f"{h:08x}"


def read(path):
    return json.loads(path.read_text(encoding="utf-8"))


def senses(rec):
    return [d for r in rec.get("r") or [] for d in r[2]]


def marked_words(records):
    """Words with at least half of their senses vulgar."""
    done = {}

    def vulgar(word):
        if word in done:
            return done[word]
        done[word] = False  # stops circles of references
        rec = records.get(word) or {}
        all_senses = senses(rec)
        if all_senses:
            marked = 0
            for d in all_senses:
                ref = REF.match(d)
                marked += bool(SENSE.search(d) or (
                    ref and "euphemis" not in d and vulgar(ref.group(1).split("|")[-1])))
            done[word] = marked * 2 >= len(all_senses)
        else:  # a traditional form: as its simplified entries
            done[word] = bool(rec.get("s")) and all(vulgar(s) for s in rec["s"])
        return done[word]

    return {w for w in records if vulgar(w)}


def clean_sense(d, gone):
    """The sense without vulgar content, or None if nothing should be shown."""
    if SENSE.search(d) or d == "WTF":
        return None
    # 尼玛 "alternative for 你妈" stands in for the swear, not for "your mom"
    if POINTS.search(d) and "你妈[" in d:
        return None

    def names_gone(text):
        return any(part in gone or (len(part) == 1 and part in CHARS)
                   for ref in re.findall(r"([^\s\[\]()\"]+)\[", text) for part in ref.split("|"))

    if not names_gone(d):
        return d
    rest = re.sub(r"\s*\((?:[^()]|\([^()]*\))*\)", lambda m: "" if names_gone(m[0]) else m[0], d).strip()
    if rest and not names_gone(rest):
        # nothing but a label such as "(slang)" left
        return None if POINTS.match(rest) or re.fullmatch(r"(?:\([^()]*\)\s*)+", rest) else rest
    if "author of" in d:  # a book title stays in English
        return re.sub(r"\s*[^\s\[\]()\"]+\[[^\]]*\]", "", d)
    return None


def clean_french(value):
    if isinstance(value, str):
        return ", ".join(g for g in value.split(", ") if g not in FRENCH)
    if isinstance(value, dict):
        return {k: v for k, v in ((k, clean_french(v)) for k, v in value.items()) if v}
    if isinstance(value, list):
        out = []
        for item in value:
            if isinstance(item, str):
                if item not in FRENCH:
                    out.append(item)
            elif isinstance(item, list) and len(item) == 2:  # [reading, meanings]
                kept = clean_french(item[1])
                if kept:
                    out.append([item[0], kept])
            else:
                out.append(item)
        return out
    return value


def find_removed(records, listed):
    """Every word to remove, given the entries and the list of earlier removals."""
    gone = (set(listed) | (marked_words(records) - KEEP) | HAND) - set(REWRITE)
    gone = {w for w in gone if len(w) > 1}
    gone |= {w for w in records if any(part in w for part in INSIDE)}
    while True:
        more = set()
        for word, rec in records.items():
            if word in gone or len(word) == 1:
                continue
            all_senses = senses(rec)
            if all_senses:
                if word not in KEEP and word not in REWRITE and all(clean_sense(d, gone) is None for d in all_senses):
                    more.add(word)
            elif rec.get("s") and all(s in gone for s in rec["s"]):
                more.add(word)
        # the traditional spellings of a removed word
        for word in gone:
            for reading in (records.get(word) or {}).get("r") or []:
                for trad in reading[1]:
                    other = records.get(trad) or {}
                    if trad not in gone and not senses(other) and all(s in gone for s in other.get("s", [])):
                        more.add(trad)
        if not more:
            return gone
        gone |= more


def has_removed(text, gone, words):
    """Does the sentence use a removed word? 你妈妈 does not use 你妈: a match
    that an ordinary longer word cuts into does not count."""
    if any(c in text for c in CHARS) or any(x in text for x in INSULTS):
        return True
    for n in range(2, min(len(text), max(map(len, gone))) + 1):
        for i in range(len(text) - n + 1):
            if text[i:i + n] not in gone or text[i:i + n] in ORDINARY:
                continue
            crossed = any(text[a:b] in words
                          for a in range(max(0, i - 3), i + n)
                          for b in range(max(a + 2, i + 1), min(len(text), a + 4) + 1)
                          if (a < i < b and b != i + n) or (i <= a < i + n < b))
            if not crossed:
                return True
    return False


def apply():
    """Filter data/ in place. Returns the counts of this run."""
    count = collections.Counter()
    shards = {p: read(p) for p in sorted((DATA / "d").glob("*.json"))}
    records = {w: rec for shard in shards.values() for w, rec in shard.items()}
    listed = LIST.read_text(encoding="utf-8").split() if LIST.exists() else []
    rewritten = set()
    for word, meanings in REWRITE.items():
        for reading in (records.get(word) or {}).get("r") or []:
            if reading[2] != meanings:
                reading[2] = list(meanings)
                rewritten.add(word)
    gone = find_removed(records, listed)
    words = {w for w in records if len(w) > 1 and w not in gone}

    dropped_sentences = {}
    for path, shard in shards.items():
        changed = False
        for word in list(shard):
            rec = shard[word]
            if word in gone:
                del shard[word]
                count["words"] += 1
                count["headwords"] += bool(rec.get("r"))
                changed = True
                continue
            before = json.dumps(rec, ensure_ascii=False)
            changed |= word in rewritten
            stripped = False
            for reading in rec.get("r") or []:
                kept = [c for c in (clean_sense(d, gone) for d in reading[2]) if c is not None]
                count["senses"] += len(reading[2]) - len(kept)
                stripped |= kept != reading[2]
                reading[2] = kept
            if stripped:
                if senses(rec):
                    rec["r"] = [r for r in rec["r"] if r[2]]
                else:  # nothing ordinary left: the page shows no meaning at all
                    for key in ("th", "ru", "fr", "frd", "frx"):
                        rec.pop(key, None)
                for key in ("fr", "frd", "frx"):
                    if key in rec:
                        rec[key] = clean_french(rec[key])
                        if not rec[key]:
                            del rec[key]
            if "s" in rec:
                rec["s"] = [s for s in rec["s"] if s not in gone]
                if not rec["s"]:
                    del rec["s"]
            if "cw" in rec:
                rec["cw"] = [c for c in rec["cw"] if c[0] not in gone]
                if not rec["cw"]:
                    del rec["cw"]
            if "ex" in rec:
                keep = []
                for i, example in enumerate(rec["ex"]):
                    if has_removed(example[0], gone, words):
                        dropped_sentences[example[3]] = example[0]
                    else:
                        keep.append(i)
                if len(keep) != len(rec["ex"]):
                    renumber = {old: new for new, old in enumerate(keep)}
                    rec["ex"] = [rec["ex"][i] for i in keep]
                    rec["xl"] = {lang: [renumber[i] for i in ids if i in renumber] for lang, ids in rec.get("xl", {}).items()}
                    rec["xl"] = {lang: ids for lang, ids in rec["xl"].items() if ids}
                    if not rec["ex"]:
                        del rec["ex"], rec["xl"]
            if not rec:
                del shard[word]
                changed = True
            changed |= json.dumps(rec, ensure_ascii=False) != before
        if changed:
            build.write_json(path, shard)
    count["sentences"] = len(dropped_sentences)

    for path in sorted((DATA / "py").glob("*.json")):
        lines = read(path)
        kept = [line for line in lines if line.split(" ", 1)[0] not in gone]
        if kept != lines:
            count["pinyin index lines"] += len(lines) - len(kept)
            build.write_json(path, kept)

    meta = read(DATA / "meta.json")
    levels = collections.defaultdict(list)
    paths = sorted((DATA / "hsk").glob("*.json"), key=lambda p: [int(n) for n in p.stem.split("-")])
    for path in paths:
        levels[path.stem.split("-")[0]] += read(path)
    for level, rows in levels.items():
        kept = [r[:2] + ["; ".join(p for p in m.split("; ") if not SENSE.search(p)) for m in r[2:]]
                for r in rows if r[0] not in gone]
        if kept == rows:
            continue
        count["HSK rows"] += len(rows) - len(kept)
        for path in (DATA / "hsk").glob(f"{level}-*.json"):
            path.unlink()
        for n in range(0, len(kept), build.HSK_CHUNK):
            build.write_json(DATA / "hsk" / f"{level}-{n // build.HSK_CHUNK}.json", kept[n:n + build.HSK_CHUNK])
        meta["hsk"][level] = len(kept)

    # the sentence model refers to words by their place: a removed one leaves a "*"
    path = DATA / "ime" / "words.json"
    if path.exists():
        groups = read(path)
        out = []
        for group in groups:
            q, *items = group.split(" ")
            out.append(" ".join([q] + ["*" if item.split(":")[0] in gone else item for item in items]))
        if out != groups:
            count["sentence model words"] += sum(g.split(" ").count("*") for g in out) - sum(g.split(" ").count("*") for g in groups)
            build.write_json(path, out)

    marks = {fnv(w) for w in gone}
    clash = [w for w in words if fnv(w) in marks]
    if clash:
        sys.exit(f"vulgar.py: these words share a mark with a removed one: {clash}")
    meta["counts"]["words"] -= count["headwords"]
    meta["counts"]["cfdict"] = sum(1 for shard in shards.values() for r in shard.values() if "frd" in r or "frx" in r)
    meta["blocked"] = sorted(marks)
    LIST.write_text("".join(w + "\n" for w in sorted(gone)), encoding="utf-8", newline="\n")
    print(f"vulgar filter: {dict(count)}, {len(gone)} words on the list")
    build.write_version(meta)
    return count, dropped_sentences


if __name__ == "__main__":
    for text in sorted(apply()[1].values()):
        build.log("  dropped sentence: " + text)
