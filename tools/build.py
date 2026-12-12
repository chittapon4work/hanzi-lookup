#!/usr/bin/env python3
"""Build everything under data/ from open sources. Standard library only.

    python tools/build.py              # download missing sources, then build
    python tools/build.py --refresh    # download all sources again first
    python tools/build.py --components-only   # only data/parts.json (character parts) and raw/components-todo.tsv
"""
import argparse
import bz2
import collections
import csv
import gzip
import hashlib
import json
import math
import re
import shutil
import subprocess
import sys
import tarfile
import urllib.request
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
RAW = ROOT / "raw"
DATA = ROOT / "data"
SRC = ROOT / "data-src"
VENDOR = ROOT / "vendor"

TATOEBA = "https://downloads.tatoeba.org/exports/per_language"
HSK = "https://raw.githubusercontent.com/ivankra/hsk30/master"
NPM = "https://registry.npmjs.org"
SOURCES = {
    "cedict.txt.gz": "https://www.mdbg.net/chinese/export/cedict/cedict_1_0_ts_utf-8_mdbg.txt.gz",
    "Unihan.zip": "https://www.unicode.org/Public/UCD/latest/ucd/Unihan.zip",
    "hsk30.csv": HSK + "/hsk30.csv",
    "hsk30-chars.csv": HSK + "/hsk30-chars.csv",
    "hsk30-LICENSE": HSK + "/LICENSE",
    "mmh-dictionary.txt": "https://raw.githubusercontent.com/skishore/makemeahanzi/master/dictionary.txt",
    "cmn_sentences.tsv.bz2": TATOEBA + "/cmn/cmn_sentences.tsv.bz2",
    "cmn-tha_links.tsv.bz2": TATOEBA + "/cmn/cmn-tha_links.tsv.bz2",
    "cmn-eng_links.tsv.bz2": TATOEBA + "/cmn/cmn-eng_links.tsv.bz2",
    "tha_sentences.tsv.bz2": TATOEBA + "/tha/tha_sentences.tsv.bz2",
    "eng_sentences.tsv.bz2": TATOEBA + "/eng/eng_sentences.tsv.bz2",
    "cmn-rus_links.tsv.bz2": TATOEBA + "/cmn/cmn-rus_links.tsv.bz2",
    "cmn-fra_links.tsv.bz2": TATOEBA + "/cmn/cmn-fra_links.tsv.bz2",
    "rus_sentences.tsv.bz2": TATOEBA + "/rus/rus_sentences.tsv.bz2",
    "fra_sentences.tsv.bz2": TATOEBA + "/fra/fra_sentences.tsv.bz2",
    # the offered download only (CC BY-SA 3.0); the online dictionary is not free to reuse
    "cfdict.u8": "https://chine.in/assets/cfdict/cfdict.u8",
    "hanzi-writer-3.7.3.tgz": NPM + "/hanzi-writer/-/hanzi-writer-3.7.3.tgz",
    "hanzi-writer-data-2.0.1.tgz": NPM + "/hanzi-writer-data/-/hanzi-writer-data-2.0.1.tgz",
}

DETAIL_SHARDS = 128
PY_PART_LIMIT = 300_000          # bytes per pinyin index file
EXAMPLES_PER_WORD = 3            # for each interface language
# interface language -> Tatoeba code
TATOEBA_LANGS = {"th": "tha", "en": "eng", "ru": "rus", "fr": "fra"}
# languages with their own meanings in data-src/<lang>.json (English is CC-CEDICT)
MEANING_LANGS = ("th", "ru", "fr")

HAN = re.compile(r"[㐀-鿿豈-﫿\U00020000-\U0003ffff〇]")
HAN_ONLY = re.compile(r"^(?:%s)+$" % HAN.pattern)

# Most usual reading of common characters that have several readings. Used to
# order readings and to guess the pinyin of example sentences.
PREFERRED = dict(p.split(":") for p in (
    "的:de5 了:le5 着:zhe5 地:de5 得:de5 长:chang2 行:xing2 还:hai2 都:dou1 要:yao4 为:wei4 和:he2 "
    "吗:ma5 呢:ne5 啊:a5 吧:ba5 大:da4 没:mei2 看:kan4 好:hao3 只:zhi3 个:ge4 过:guo4 会:hui4 觉:jue2 "
    "种:zhong3 重:zhong4 少:shao3 当:dang1 给:gei3 相:xiang1 把:ba3 与:yu3 干:gan4 应:ying1 教:jiao1 "
    "发:fa1 难:nan2 间:jian1 中:zhong1 分:fen1 那:na4 哪:na3 说:shuo1 什:shen2 么:me5 这:zhe4 一:yi1 "
    "不:bu4 乐:le4 便:bian4 数:shu4 什么:shen2me5 谁:shei2 着急:zhao2ji2 差:cha4 场:chang3 处:chu4 "
    "更:geng4 将:jiang1 量:liang4 没有:mei2you3 难道:nan2dao4 似:si4 调:diao4 吐:tu3 系:xi4 血:xue4"
).split())

# Everyday expressions that are not entries of the HSK word list but should
# still come first in the candidate bar (for example nh -> 你好).
EVERYDAY = "你好 您好 早上好 晚上好 晚安 再见 谢谢 不客气 对不起 没关系 请问".split()


# ---------------------------------------------------------------- helpers

def log(msg):
    print(msg, flush=True)


def download(refresh):
    RAW.mkdir(exist_ok=True)
    for name, url in SOURCES.items():
        path = RAW / name
        if path.exists() and not refresh:
            continue
        log(f"download {name}")
        req = urllib.request.Request(url, headers={"User-Agent": "hanzi-lookup-build"})
        tmp = path.with_suffix(path.suffix + ".part")
        with urllib.request.urlopen(req, timeout=300) as res, open(tmp, "wb") as out:
            shutil.copyfileobj(res, out)
        tmp.replace(path)


def write_json(path, obj):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(obj, ensure_ascii=False, separators=(",", ":")),
                    encoding="utf-8", newline="\n")


def data_version():
    """Digest of the data files (meta.json and version.js are left out)."""
    digest = hashlib.sha256()
    for path in sorted(DATA.rglob("*")):
        rel = path.relative_to(DATA).as_posix()
        if path.is_file() and rel not in ("meta.json", "version.js"):
            digest.update(rel.encode())
            digest.update(path.read_bytes())
    return digest.hexdigest()[:10]


def write_version(meta):
    """Write meta.json and version.js with a fresh data version, then stamp the code."""
    meta["version"] = data_version()
    write_json(DATA / "meta.json", meta)
    (DATA / "version.js").write_text(f'self.DATA_VERSION = "{meta["version"]}";\n', encoding="utf-8", newline="\n")
    subprocess.run([sys.executable, str(Path(__file__).with_name("stamp.py"))], check=True)
    return meta["version"]


def stamp_version():
    """Used by build_lm.py after it rewrote data/ime/."""
    return write_version(json.loads((DATA / "meta.json").read_text(encoding="utf-8")))


def filter_vulgar():
    """Every build ends here: see tools/vulgar.py."""
    subprocess.run([sys.executable, "-X", "utf8", str(Path(__file__).with_name("vulgar.py"))], check=True)


def shard_of(word):
    """Same function as shardOf() in app.js."""
    h = 0
    for ch in word:
        h = (h * 31 + ord(ch)) % 1000003
    return h % DETAIL_SHARDS


TONE_MARKS = {"a": "āáǎà", "e": "ēéěè", "i": "īíǐì", "o": "ōóǒò", "u": "ūúǔù", "ü": "ǖǘǚǜ"}


def mark_syllable(syl):
    m = re.match(r"^([A-Za-zü:]+)([1-5])$", syl)
    if not m:
        return syl
    body = m.group(1).replace("u:", "ü").replace("U:", "Ü")
    tone = int(m.group(2))
    if tone == 5:
        return body
    low = body.lower()
    if "a" in low:
        i = low.index("a")
    elif "e" in low:
        i = low.index("e")
    elif "ou" in low:
        i = low.index("o")
    else:
        vowels = [k for k, c in enumerate(low) if c in "iouü"]
        if not vowels:
            return body
        i = vowels[-1]
    mark = TONE_MARKS[low[i]][tone - 1]
    if body[i].isupper():
        mark = mark.upper()
    return body[:i] + mark + body[i + 1:]


def pretty(numbered):
    return " ".join(mark_syllable(s) for s in numbered.split())


def index_syllables(numbered):
    """'Lu:4 se4' -> ['lv4', 'se4'] ; punctuation is dropped."""
    out = []
    for s in numbered.lower().replace("u:", "v").split():
        if re.match(r"^[a-z]+[1-5]?$", s):
            out.append(s)
    return out


def squash(numbered):
    return "".join(index_syllables(numbered))


# ---------------------------------------------------------------- sources

CEDICT_LINE = re.compile(r"^(\S+) (\S+) \[([^\]]*)\] /(.*)/\s*$")


def load_cedict():
    """simplified -> list of {py, trad, defs, cl}"""
    words = collections.defaultdict(list)
    version = ""
    with gzip.open(RAW / "cedict.txt.gz", "rt", encoding="utf-8") as fh:
        for line in fh:
            if line.startswith("#"):
                if line.startswith("#! date="):
                    version = line.strip().split("=", 1)[1]
                continue
            m = CEDICT_LINE.match(line)
            if not m:
                continue
            trad, simp, py, body = m.groups()
            if not HAN.search(simp):
                continue
            defs, cls = [], []
            for d in body.split("/"):
                if d.startswith("CL:"):
                    for item in d[3:].split(","):
                        cm = re.match(r"^([^\[|]+)(?:\|([^\[]+))?\[([^\]]+)\]", item)
                        if cm:
                            cls.append([cm.group(2) or cm.group(1), pretty(cm.group(3))])
                else:
                    # show readings inside definitions with tone marks
                    defs.append(re.sub(r"\[([A-Za-z0-9: ,·]+)\]",
                                       lambda x: "[" + pretty(x.group(1)) + "]", d))
            words[simp].append({"py": py, "trad": trad, "defs": defs, "cl": cls})
    return words, version


# Readings that CC-CEDICT gives differently from 现代汉语词典 (7th edition)
PINYIN_FIXES = {"太阳": ("tai4 yang5", "tai4 yang2"), "刚刚": ("gang1 gang5", "gang1 gang1")}


def fix_readings(words):
    for word, (old, new) in PINYIN_FIXES.items():
        for e in words.get(word, []):
            if e["py"] == old:
                e["py"] = new


CFDICT_LINE = re.compile(r"^(\S+)\s+(\S+)\s+\[([^\]]*)\]\s*/(.*)/\s*$")


def load_cfdict():
    """simplified -> list of (numbered pinyin, French glosses)"""
    words = collections.defaultdict(list)
    skipped = 0
    with open(RAW / "cfdict.u8", encoding="utf-8-sig") as fh:
        for line in fh:
            if line.startswith("#") or not line.strip():
                continue
            m = CFDICT_LINE.match(line)
            if not m:
                skipped += 1
                continue
            _, simp, py, body = m.groups()
            glosses = [" ".join(g.split()) for g in body.split("/")]
            glosses = [g for g in glosses if g and not g.startswith("CL:")]
            if glosses:
                words[simp].append((py, glosses))
    return words, skipped


def same_but_neutral(a, b):
    """Same syllables; tones may differ only where one side is neutral."""
    x, y = index_syllables(a), index_syllables(b)
    return len(x) == len(y) and all(
        s == t or (s.rstrip("12345") == t.rstrip("12345") and "5" in (s[-1], t[-1])) for s, t in zip(x, y))


def french_by_reading(entries, readings):
    """Put CFDICT entries under the CC-CEDICT readings of a word. Returns
    ({reading: glosses}, [[reading, glosses] that CC-CEDICT does not have])."""
    own, other = {}, {}
    for py, glosses in entries:
        key = index_syllables(py)
        found = [r for r in readings if index_syllables(r) == key]
        found = found or [r for r in readings if same_but_neutral(r, py)]
        if not found and len(readings) == 1:
            found = readings
        if found:
            capital = py[:1].isupper()
            target = next((r for r in found if r[:1].isupper() == capital), found[0])
            group = own.setdefault(pretty(target), [])
        else:
            group = other.setdefault(pretty(py), [])
        group.extend(g for g in glosses if g not in group)
    return own, [[py, glosses] for py, glosses in other.items()]


def load_hsk():
    """word -> (level 1..7, set of squashed readings). 7 means HSK 7-9."""
    out = {}

    def add(word, level, readings):
        word = re.sub(r"[0-9…]", "", word)
        if not word or not HAN_ONLY.match(word):
            return
        old = out.get(word)
        if old:
            out[word] = (min(old[0], level), old[1] | readings)
        else:
            out[word] = (level, set(readings))

    with open(RAW / "hsk30.csv", encoding="utf-8-sig", newline="") as fh:
        for row in csv.DictReader(fh):
            level = int(row["Level"].split("-")[0])
            if row["Variants"]:
                items = [v for v in json.loads(row["Variants"]) if not v.get("Example")]
            else:
                items = [row]
            for it in items:
                readings = {squash(x) for x in re.findall(r"\[([^\]]+)\]", it.get("CEDICT") or "")}
                add(it.get("Simplified", ""), level, readings)
    return out


def load_hsk_chars():
    with open(RAW / "hsk30-chars.csv", encoding="utf-8-sig", newline="") as fh:
        return {r["Hanzi"]: int(r["Level"].split("-")[0]) for r in csv.DictReader(fh)}


def load_standard_level1():
    """The 3,500 level-1 characters of 通用规范汉字表 (2013), from Unihan kTGH."""
    chars = {}
    with zipfile.ZipFile(RAW / "Unihan.zip") as z:
        for name in z.namelist():
            with z.open(name) as fh:
                for line in fh:
                    if b"\tkTGH\t" not in line:
                        continue
                    cp, _, value = line.decode("utf-8").rstrip().split("\t")
                    for v in value.split():
                        n = int(v.split(":")[1])
                        if n <= 3500:
                            chars[n] = chr(int(cp[2:], 16))
    assert len(chars) == 3500, f"expected 3500 level-1 characters, got {len(chars)}"
    return [chars[i] for i in range(1, 3501)]


def read_tsv_bz2(name):
    with bz2.open(RAW / name, "rt", encoding="utf-8") as fh:
        for line in fh:
            yield line.rstrip("\n").split("\t")


# ---------------------------------------------------------------- strokes

def build_strokes():
    """Per-character stroke files in Hanzi Writer format, plus the library."""
    out = DATA / "strokes"
    out.mkdir(parents=True)
    counts = {}
    with tarfile.open(RAW / "hanzi-writer-data-2.0.1.tgz") as tf:
        for member in tf:
            name = member.name.split("/")[-1]
            if member.name == "package/ARPHICPL.TXT":
                (out / "ARPHICPL.TXT").write_bytes(tf.extractfile(member).read())
            if not name.endswith(".json") or len(name) != 6:
                continue
            ch = name[0]
            blob = tf.extractfile(member).read()
            counts[ch] = len(json.loads(blob)["strokes"])
            (out / f"{ord(ch):x}.json").write_bytes(blob)
    VENDOR.mkdir(exist_ok=True)
    with tarfile.open(RAW / "hanzi-writer-3.7.3.tgz") as tf:
        for member, target in (("package/dist/hanzi-writer.min.js", "hanzi-writer.min.js"),
                               ("package/LICENSE", "hanzi-writer-LICENSE.txt")):
            blob = tf.extractfile(member).read()
            if target.endswith(".js"):
                blob = re.sub(rb"\n?//# sourceMappingURL=\S+\s*$", b"\n", blob)
            (VENDOR / target).write_bytes(blob)
    return counts


def load_radicals():
    out = {}
    with open(RAW / "mmh-dictionary.txt", encoding="utf-8") as fh:
        for line in fh:
            row = json.loads(line)
            if row.get("radical"):
                out[row["character"]] = row["radical"]
    return out


# ---------------------------------------------------------------- components

# Ideographic description characters of Make Me a Hanzi and how many parts each takes.
IDS_ARITY = {c: 3 if c in "⿲⿳" else 2 for c in "⿰⿱⿲⿳⿴⿵⿶⿷⿸⿹⿺⿻"}

# Radical forms used inside characters: form -> (the character it stands for, its Chinese name).
RADICAL_FORMS = {
    "氵": ("水", "三点水"), "亻": ("人", "单人旁"), "彳": ("", "双人旁"),
    "忄": ("心", "竖心旁"), "扌": ("手", "提手旁"), "讠": ("言", "言字旁"),
    "纟": ("糸", "绞丝旁"), "钅": ("金", "金字旁"), "饣": ("食", "食字旁"),
    "艹": ("艸", "草字头"), "宀": ("", "宝盖头"), "辶": ("辵", "走之旁"),
    "犭": ("犬", "反犬旁"), "衤": ("衣", "衣字旁"), "礻": ("示", "示字旁"),
    "阝": ("阜/邑", "耳刀旁"), "刂": ("刀", "立刀旁"), "灬": ("火", "四点底"),
    "罒": ("网", "四字头"), "攵": ("攴", "反文旁"), "牜": ("牛", "牛字旁"),
    "疒": ("", "病字旁"), "冫": ("", "两点水"), "亠": ("", "京字头"),
    "廴": ("", "建之旁"), "爫": ("爪", "爪字头"), "丷": ("", "八字头"),
    "⺌": ("小", "小字头"), "冖": ("", "秃宝盖"), "勹": ("", "包字头"),
    "印": ("", "单耳旁"), "耂": ("老", "老字头"), "⺮": ("竹", "竹字头"),
    "歺": ("歹", "歹字旁"), "覀": ("西", "西字头"), "⻳": ("网", "四字头"), "⺗": ("心", "心字底"), "⺈": ("刀", "刀字头"), "⺊": ("卜", "卜字头"), "⺀": ("", "点"), "纚": ("糸", "绞丝旁"),
    "氺": ("水", "水字底"), "⺼": ("肉", "肉字旁"), "肑": ("", "肉字旁"),
}


def parse_ids(seq):
    """First-level parts of an ideographic description sequence: a list with a
    character for a plain part, "" for an unknown part (？), None for a part that
    is itself a description. Returns (operator, parts), or None when unusable."""
    pos = 0

    def node():
        nonlocal pos
        ch = seq[pos]
        pos += 1
        if ch in IDS_ARITY:
            return (ch, [node() for _ in range(IDS_ARITY[ch])])
        return "" if ch == "？" else ch

    try:
        tree = node()
    except IndexError:
        return None
    if pos != len(seq) or isinstance(tree, str):
        return None
    return tree[0], [None if isinstance(p, tuple) else p for p in tree[1]]


def is_radical_form(ch):
    return ch in RADICAL_FORMS or "⺀" <= ch <= "⿟"


def load_decompositions():
    out = {}
    with open(RAW / "mmh-dictionary.txt", encoding="utf-8") as fh:
        for line in fh:
            row = json.loads(line)
            out[row["character"]] = row
    return out


_SHARD_CACHE = {}


def data_record(word):
    """The built entry of a word, read from data/d."""
    i = shard_of(word)
    if i not in _SHARD_CACHE:
        _SHARD_CACHE[i] = json.loads((DATA / "d" / f"{i}.json").read_text(encoding="utf-8"))
    return _SHARD_CACHE[i].get(word)


def char_frequency():
    """How often each character is written in the Tatoeba sentences."""
    freq = collections.Counter()
    for row in read_tsv_bz2("cmn_sentences.tsv.bz2"):
        freq.update(c for c in row[2] if HAN.match(c))
    return freq


def build_components(common, char_freq=None):
    """data/parts.json for the entry page, and raw/components-todo.tsv for translators.

    parts.json: character -> [description sequence, type, semantic part, sound part],
    type p = gives meaning and sound, i = joined ideas, g = picture, "" = unknown.
    The TSV has one row per component found as a first-level part of a common character
    (the 3,500 level-1 characters of 通用规范汉字表 and HSK 1-4)."""
    dec = load_decompositions()
    char_freq = char_freq or char_frequency()
    hsk_chars = load_hsk_chars()
    parts_json, users, role = {}, collections.defaultdict(list), collections.defaultdict(collections.Counter)
    with_parts = 0
    for ch in common:
        row = dec.get(ch)
        if not row:
            continue
        et = row.get("etymology") or {}
        parsed = parse_ids(row.get("decomposition", ""))
        kind = {"pictophonetic": "p", "ideographic": "i", "pictographic": "g"}.get(et.get("type"), "")
        parts_json[ch] = [row["decomposition"], kind, et.get("semantic", ""), et.get("phonetic", "")]
        if not parsed or not any(parsed[1]):
            continue
        with_parts += 1
        for comp in dict.fromkeys(p for p in parsed[1] if p):
            users[comp].append(ch)
            if comp == et.get("semantic"):
                role[comp]["semantic"] += 1
            if comp == et.get("phonetic"):
                role[comp]["phonetic"] += 1
    write_json(DATA / "parts.json", parts_json)

    def english(rec):
        for r in (rec or {}).get("r", []):
            for d in r[2]:
                if not d.startswith("see also") and not d.startswith("variant of"):
                    return re.sub(r"\s*\(CL:[^)]*\)", "", d)[:90]
        return ""

    def key(ch):
        return (-char_freq.get(ch, 0), hsk_chars.get(ch, 9), ch)

    rows = [["component", "radical_form", "stands_for", "name_zh", "pinyin", "english_now", "thai_now",
             "n_common_chars", "examples", "as_meaning_part", "as_sound_part", "radical_of",
             "meaning_th", "usage_th", "meaning_en", "usage_en", "meaning_ru", "usage_ru", "meaning_fr", "usage_fr"]]
    n_radical = 0
    for comp in sorted(users, key=lambda c: (-len(users[c]), c)):
        stands, name = RADICAL_FORMS.get(comp, ("", ""))
        own = data_record(comp)
        base = data_record(stands) if len(stands) == 1 else None
        d = dec.get(comp, {})
        pinyin = (d.get("pinyin") or [""])[0] or (((own or {}).get("r") or [[""]])[0][0])
        if not pinyin and base:
            pinyin = base["r"][0][0] if base.get("r") else ""
        thai = ((base or {}).get("th") or "") or (own or {}).get("th") or ""
        english_now = (english(base) if base else "") or english(own) or d.get("definition", "")
        radical = is_radical_form(comp)
        n_radical += radical
        examples = [c for c in sorted(users[comp], key=key) if c != comp][:5]
        radical_of = sum(1 for c in users[comp] if dec.get(c, {}).get("radical") == comp)
        rows.append([comp, "1" if radical else "0", stands, name, pinyin, english_now, thai,
                     str(len(users[comp])), " ".join(examples),
                     str(role[comp]["semantic"]), str(role[comp]["phonetic"]), str(radical_of)] + [""] * 8)
    with open(RAW / "components-todo.tsv", "w", encoding="utf-8", newline="\n") as fh:
        for row in rows:
            fh.write("\t".join(c.replace("\t", " ").replace("\n", " ") for c in row) + "\n")
    texts = load_component_texts()
    langs = write_component_files(rows[1:], texts)
    return {"components": len(rows) - 1, "radical_forms": n_radical, "common": len(common),
            "with_parts": with_parts, "in_parts_json": len(parts_json), "with_text": len(texts),
            "text_source": str(COMPONENT_TEXT_FILE) if texts else None, "comp_files": langs}


# The translators' text for each component: meaning_ and usage_ in th/en/ru/fr. Used when the file exists
# (raw/ first, then the shared folder); a component without text still gets its card (part, pinyin, role).
COMPONENT_TEXT_NAMES = ["components-filled.tsv", "components-sample.tsv"]
COMPONENT_TEXT_DIRS = [RAW, Path.home() / "OpenBot" / "Shared" / "hanzi-lookup"]
COMPONENT_TEXT_FILE = None


def load_component_texts():
    """component -> {column: text} from the first components-filled.tsv (else the sample) found."""
    global COMPONENT_TEXT_FILE
    for name in COMPONENT_TEXT_NAMES:
        for folder in COMPONENT_TEXT_DIRS:
            path = folder / name
            if path.exists():
                COMPONENT_TEXT_FILE = path
                out = {}
                with open(path, encoding="utf-8", newline="") as fh:
                    header = fh.readline().rstrip("\r\n").split("\t")
                    for line in fh:
                        cells = line.rstrip("\r\n").split("\t")
                        cells += [""] * (len(header) - len(cells))
                        row = dict(zip(header, cells))
                        out[row["component"]] = row
                return out
    return {}


def write_component_files(rows, texts):
    """data/comp-<lang>.json: component -> [stands for, Chinese name, pinyin, entry to open, meaning, usage]."""
    out = {lang: {} for lang in ("th", "en", "ru", "fr")}
    for row in rows:
        comp, _, stands, name, pinyin = row[:5]
        link = comp if data_record(comp) else (stands if len(stands) == 1 and data_record(stands) else "")
        text = texts.get(comp, {})
        for lang in out:
            out[lang][comp] = [stands, name, pinyin, link, text.get("meaning_" + lang, "").strip(), text.get("usage_" + lang, "").strip()]
    for lang, table in out.items():
        write_json(DATA / f"comp-{lang}.json", table)
    return sorted(out)


# ---------------------------------------------------------------- segmentation

class Segmenter:
    def __init__(self, cedict):
        self.to_simp = {}
        for simp, entries in cedict.items():
            for e in entries:
                if e["trad"] != simp:
                    self.to_simp.setdefault(e["trad"], simp)
        self.words = set(cedict)
        simp_chars = set("".join(cedict))
        self.trad_only = {c for t in self.to_simp for c in t if c not in simp_chars}
        self.freq = None

    def lookup(self, piece):
        if piece in self.words:
            return piece
        return self.to_simp.get(piece)

    def cut(self, text):
        """Return [(surface, simplified word or None)]."""
        n = len(text)
        best = [(0.0, None, None)] * (n + 1)
        total = sum(self.freq.values()) + len(self.words) if self.freq else 0
        for i in range(n - 1, -1, -1):
            choice = None
            for j in range(i + 1, min(n, i + 8) + 1):
                piece = text[i:j]
                word = self.lookup(piece)
                if word is None and j > i + 1:
                    continue
                if self.freq is None:        # first pass: fewest words
                    score = -1.0 if word else -2.0
                else:                        # second pass: most probable
                    score = math.log((self.freq.get(word, 0) + 0.5) / total) if word else -25.0
                score += best[j][0]
                if choice is None or score >= choice[0]:
                    choice = (score, j, word)
            best[i] = choice
        out, i = [], 0
        while i < n:
            _, j, word = best[i]
            out.append((text[i:j], word))
            i = j
        return out


# ---------------------------------------------------------------- sentence pinyin

NUMERALS = "〇零一二三四五六七八九"
COUNTS = NUMERALS + "十百千两几第"
PRONOUNS = ("我", "你", "您", "他", "她", "它", "我们", "你们", "他们", "她们", "咱们", "大家")
# words that end in 一, which keeps yī there also inside a longer word
YI_FINAL = ("统一 唯一 惟一 专一 单一 划一 独一 之一 同一 均一 纯一 万一 星期一 周一 礼拜一 初一").split()


def fix_polyphones(chars, tokens, out):
    """Readings that depend on the neighbours, which word lookup cannot see.
    tokens[i] is the (start, text) of the word that chars[i] belongs to."""
    for i, ch in enumerate(chars):
        if not out[i]:
            continue
        prev = chars[i - 1] if i else ""
        nxt = chars[i + 1] if i + 1 < len(chars) else ""
        before = chars[i - 2] if i > 1 else ""
        alone = len(tokens[i][1]) == 1
        # 我们一起来: cut as 一 + 起来, but it is 一起 + 来
        if ch == "一" and chars[i + 1:i + 3] == ["起", "来"] and out[i + 1] == "qi":
            out[i + 1:i + 3] = ["qǐ", "lái"]
        # 那些牛只吃草: 牛 + 只 "only", although 牛只 "cattle" is a word
        if ch == "只" and tokens[i][1] == "牛只" and nxt in ("吃", "喝"):
            out[i] = "zhǐ"
        # 照片儿, 门铃儿: 儿 that is not part of a dictionary word is the suffix "r"
        if ch in ("儿", "兒") and alone and HAN.match(prev) and not (prev == nxt == "一"):
            out[i] = "r"
        # 第四行, 两行字: a line or row, also when CC-CEDICT has the word 一行
        counted = prev and prev in COUNTS and (alone or tokens[i][1] == prev + ch)
        if ch == "行" and counted and nxt not in ("不", "吗", "动"):
            out[i] = "háng"
        # 三只猫: the measure word, not "only"
        elif ch == "只" and counted and prev != "第" and nxt not in tuple("是有能要会想好") + ("",):
            out[i] = "zhī"
        elif not alone:
            continue
        # 我得走了: "have to"
        # (not 你得处境, a common typo for 你的处境; 你得处理 is still "have to")
        elif (ch == "得" and i and tokens[i - 1][1] in PRONOUNS and nxt not in tuple("了到过的很") + ("",)
              and chars[i + 1:i + 3] != ["处", "境"]):
            out[i] = "děi"
        # 他长得很高: "look", but 时间长得很 stays
        elif ch == "长" and nxt == "得" and i and tokens[i - 1][1] in PRONOUNS:
            out[i] = "zhǎng"
        # 睡了一觉
        elif ch == "觉" and (prev in ("一", "个") and "睡" in (before, chars[i - 3] if i > 2 else "")):
            out[i] = "jiào"
        # 还书, 还钱: "give back"
        elif ch == "还" and nxt in ("书", "钱"):
            out[i] = "huán"


def tone_of(syllable):
    for tone in range(4):
        if any(marks[tone] in syllable.lower() for marks in TONE_MARKS.values()):
            return tone + 1
    return 5


def yi_keeps(chars, tokens, i):
    """Does 一 keep its first tone (numbers, dates, ordinals, word end)?"""
    prev = chars[i - 1] if i else ""
    nxt = chars[i + 1] if i + 1 < len(chars) else ""
    rest = "".join(chars[i + 1:i + 3])
    start, word = tokens[i]
    if prev and prev in NUMERALS + "十第":
        return True
    if not nxt or nxt in NUMERALS + "十月号" or rest == "年级" or (prev == "月" and nxt == "日"):
        return True
    # 另一个 is said yí ge although 另一 is a CC-CEDICT word
    if len(word) > 1 and i == start + len(word) - 1 and word != "另一":
        return True
    # 三万一千 is a number, not the word 万一
    return nxt not in "百千万亿" and any(word[:i - start + 1].endswith(w) for w in YI_FINAL)


def tone_changes(chars, tokens, out):
    """不 and 一 as they are said; same rules as sandhi() in app.js."""
    dictionary = list(out)
    for i, ch in enumerate(chars):
        tone = tone_of(dictionary[i + 1]) if i + 1 < len(chars) and dictionary[i + 1] else 0
        if ch == "不" and dictionary[i] == "bù" and tone == 4:
            out[i] = "bú"
        elif ch == "一" and dictionary[i] == "yī" and tone and not yi_keeps(chars, tokens, i):
            if tone == 4 or chars[i + 1] == "个":
                out[i] = "yí"
            elif tone < 4:
                out[i] = "yì"


# ---------------------------------------------------------------- HSK lists

HSK_CHUNK = 500   # words per file of data/hsk/<level>-<n>.json


def hsk_list_words():
    """[(level 1..7, word, tone-marked pinyin)] in the order of the official list, each word once."""
    seen, out = set(), []
    with open(RAW / "hsk30.csv", encoding="utf-8-sig", newline="") as fh:
        for row in csv.DictReader(fh):
            level = int(row["Level"].split("-")[0])
            items = [v for v in json.loads(row["Variants"]) if not v.get("Example")] if row["Variants"] else [row]
            for it in items:
                word = re.sub(r"[0-9…]", "", it.get("Simplified", ""))
                if not word or not HAN_ONLY.match(word) or word in seen:
                    continue
                seen.add(word)
                out.append((level, word, (it.get("Pinyin") or "").split("/")[0]))
    return out


def short_meaning(text, parts=2, limit=48):
    """The first meanings of a ';' separated text, cut at a word end."""
    text = re.sub(r"\s*\(CL:[^)]*\)", "", text or "")
    bits = [b.strip() for b in text.split(";") if b.strip()]
    out = "; ".join(bits[:parts])
    if len(out) > limit and parts > 1 and bits:
        out = bits[0]
    if len(out) > limit:
        cut = out[:limit]
        out = (cut.rsplit(" ", 1)[0] if " " in cut else cut).rstrip(",;( ") + "…"
    return out


def short_french(glosses, limit=48):
    out = ""
    for g in glosses[:3]:
        if len(out) + len(g) + 2 > limit and out:
            break
        out = out + ", " + g if out else g
    return out[:limit]


def build_hsk_lists(get_record):
    """data/hsk/<level>-<n>.json: rows [word, pinyin, english, thai, russian, french] and the
    per-level word count for meta.json. get_record(word) returns the built entry of a word."""
    out = DATA / "hsk"
    if out.exists():
        shutil.rmtree(out)
    levels = collections.defaultdict(list)
    for level, word, pinyin in hsk_list_words():
        rec = get_record(word) or {}
        readings = rec.get("r") or []
        reading = next((r for r in readings if r[0].replace(" ", "").lower() == "".join(pinyin.split()).lower()), None) or (readings[0] if readings else None)
        defs = [d for d in (reading[2] if reading else []) if not re.match(r"^(old |same as |see |variant of|used in |erhua |\"?[a-z ]+\"? radical|surname)", d)]
        english = short_meaning("; ".join(defs[:3]))
        fr = ""
        frd = rec.get("fr") or ""
        if isinstance(frd, str) and frd:
            fr = short_meaning(frd)
        elif rec.get("frd") and reading and rec["frd"].get(reading[0]):
            fr = short_french(rec["frd"][reading[0]])
        elif rec.get("frd"):
            fr = short_french(next(iter(rec["frd"].values())))
        levels[level].append([word, pinyin, english, short_meaning(rec.get("th", "")), short_meaning(rec.get("ru", "")), fr])
    counts = {}
    for level, rows in levels.items():
        counts[str(level)] = len(rows)
        for n in range(0, len(rows), HSK_CHUNK):
            write_json(out / f"{level}-{n // HSK_CHUNK}.json", rows[n:n + HSK_CHUNK])
    return {k: counts[k] for k in sorted(counts)}


_LIST_SHARDS = {}


def built_record(word):
    """An entry of the data/ that is already built."""
    i = shard_of(word)
    if i not in _LIST_SHARDS:
        _LIST_SHARDS[i] = json.loads((DATA / "d" / f"{i}.json").read_text(encoding="utf-8"))
    return _LIST_SHARDS[i].get(word)


# ---------------------------------------------------------------- build

def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--refresh", action="store_true", help="download sources again")
    ap.add_argument("--lists-only", action="store_true",
                    help="only rebuild data/hsk/ (the word lists by HSK level) from the data already built")
    ap.add_argument("--components-only", action="store_true",
                    help="only rebuild data/parts.json and raw/components-todo.tsv from the data already built")
    ap.add_argument("--filter-only", action="store_true",
                    help="only take vulgar words out of the data already built (tools/vulgar.py)")
    args = ap.parse_args()
    if args.filter_only:
        filter_vulgar()
        return
    download(args.refresh)
    if args.components_only:
        common = list(dict.fromkeys(load_standard_level1() + [c for c, lv in load_hsk_chars().items() if lv <= 4]))
        log(str(build_components(common)))
        log("data version " + stamp_version())
        return
    if args.lists_only:
        meta = json.loads((DATA / "meta.json").read_text(encoding="utf-8"))
        meta["hsk"] = build_hsk_lists(built_record)
        log(f"HSK lists {meta['hsk']}, data version {write_version(meta)}")
        filter_vulgar()
        return

    log("dictionary and word lists")
    cedict, cedict_date = load_cedict()
    fix_readings(cedict)
    cfdict, cfdict_skipped = load_cfdict()
    hsk = load_hsk()
    # 女孩儿 is listed with the 儿 suffix; give 女孩 the same level.
    for w, (lv, _) in list(hsk.items()):
        stem = w[:-1]
        if w.endswith("儿") and len(stem) >= 2 and stem in cedict and stem not in hsk:
            hsk[stem] = (lv, set())
    # A few HSK items (车上, 能不能 …) are not CC-CEDICT headwords. Keep them
    # searchable, with no English meaning.
    def usual(ch):
        if ch in PREFERRED:
            return re.sub(r"([1-5])(?=.)", r" ", PREFERRED[ch])
        es = cedict[ch]
        return max(es, key=lambda e: (not e["py"][:1].isupper(), len(e["defs"])))["py"]

    for w in sorted(hsk):
        if w not in cedict and all(c in cedict for c in w):
            sylls = [usual(c) for c in w]
            # 不一会儿, 有劲儿: the final 儿 of these list words is the suffix "r"
            if len(w) > 1 and w.endswith("儿"):
                sylls[-1] = "r5"
            cedict[w] = [{"py": " ".join(sylls), "trad": w, "defs": [], "cl": []}]
    hsk_chars = load_hsk_chars()
    standard = load_standard_level1()
    radicals = load_radicals()
    (ROOT / "licenses").mkdir(exist_ok=True)
    shutil.copyfile(RAW / "hsk30-LICENSE", ROOT / "licenses" / "hsk30-MIT.txt")

    if DATA.exists():
        for child in DATA.iterdir():
            if child.name == "ime":          # sentence model, made by build_lm.py
                continue
            if child.is_dir():
                shutil.rmtree(child)
            else:
                child.unlink()
    log("stroke files")
    stroke_counts = build_strokes()

    log("Tatoeba sentences and word frequency")
    seg = Segmenter(cedict)
    sentences = {row[0]: row[2] for row in read_tsv_bz2("cmn_sentences.tsv.bz2")}
    runs = re.compile("(?:%s)+" % HAN.pattern)
    first = collections.Counter()
    for text in sentences.values():
        for run in runs.findall(text):
            first.update(w for _, w in seg.cut(run) if w)
    seg.freq = first
    word_freq, char_freq = collections.Counter(), collections.Counter()
    tokens_of = {}
    for sid, text in sentences.items():
        toks = []
        pos = 0
        for m in runs.finditer(text):
            if m.start() > pos:
                toks.append((text[pos:m.start()], None))
            toks.extend(seg.cut(m.group()))
            pos = m.end()
        if pos < len(text):
            toks.append((text[pos:], None))
        tokens_of[sid] = toks
        for _, w in toks:
            if w:
                word_freq[w] += 1
                char_freq.update(w)

    # ---- readings -------------------------------------------------------
    def reading_key(word, py):
        """Sort key: most usual reading first."""
        sq = squash(py)
        es = [e for e in cedict[word] if e["py"] == py]
        defs = [d for e in es for d in e["defs"]]
        minor = all(re.match(r"^(surname |variant of|old variant of|used in |\(old\)|archaic)", d) for d in defs)
        return (
            PREFERRED.get(word) != sq,
            word not in hsk or sq not in hsk[word][1],
            py[:1].isupper(),
            minor,
            -len(defs),
            py,
        )

    readings = {}
    for word, entries in cedict.items():
        pys = list(dict.fromkeys(e["py"] for e in entries))
        readings[word] = sorted(pys, key=lambda p: reading_key(word, p))

    def tier(word):
        if word in EVERYDAY:
            return 0.0
        if word in hsk:
            return float(hsk[word][0])
        if len(word) == 1 and word in hsk_chars:
            return hsk_chars[word] + 0.5
        return 9.0

    def freq(word):
        # a single character also counts when it is used inside words
        if len(word) == 1:
            return word_freq[word] * 4 + char_freq[word]
        return word_freq[word]

    def rank_key(word):
        return (tier(word), -freq(word), len(word), word)

    ranked = sorted(cedict, key=rank_key)

    # ---- example sentences ---------------------------------------------
    log("example sentences")
    translations = {}                # lang -> {cmn sentence id: (text, translation id)}
    for lang, code in TATOEBA_LANGS.items():
        links = {}
        for row in read_tsv_bz2(f"cmn-{code}_links.tsv.bz2"):
            links.setdefault(row[0], []).append(row[1])
        wanted = {t for ids in links.values() for t in ids}
        texts = {r[0]: r[2] for r in read_tsv_bz2(f"{code}_sentences.tsv.bz2") if r[0] in wanted}
        translations[lang] = {}
        for sid, ids in links.items():
            for tid in sorted(ids, key=int):
                if tid in texts:
                    translations[lang][sid] = (texts[tid], int(tid))
                    break

    # machine-translated Thai for sentences shown under HSK words; a human
    # Tatoeba translation wins, and translation id 0 marks the machine one
    machine = SRC / "th-sentences.json"
    for sid, text in json.loads(machine.read_text(encoding="utf-8")).items():
        if sid in sentences:
            translations["th"].setdefault(sid, (text, 0))

    usable = []                      # (quality key, sentence id)
    for sid, text in sentences.items():
        n = len(HAN.findall(text))
        if not 4 <= n <= 28 or re.search(r"[A-Za-z]{3,}", text):
            continue
        if any(c in seg.trad_only for c in text):
            continue
        if not any(sid in translations[lang] for lang in TATOEBA_LANGS):
            continue
        ends = text.rstrip().endswith(("。", "？", "！", ".", "?", "!", "”"))
        usable.append(((not ends, n < 5, n, int(sid)), sid))
    usable.sort()

    def pick_examples(lang):
        """Up to 3 sentences per word: those a person translated into `lang` first,
        then machine-translated ones (id 0), the rest with an English translation."""
        own, english = translations[lang], translations["en"]
        human = [sid for _, sid in usable if sid in own and own[sid][1]]
        machine = [sid for _, sid in usable if sid in own and not own[sid][1]]
        rest = [sid for _, sid in usable if sid not in own and sid in english]
        chosen = collections.defaultdict(list)
        seen_text = collections.defaultdict(set)

        def add(word, sid):
            key = re.sub(r"\W", "", sentences[sid])
            if len(chosen[word]) < EXAMPLES_PER_WORD and key not in seen_text[word]:
                seen_text[word].add(key)
                chosen[word].append(sid)

        # in each group: whole words first, then characters inside words
        for group in (human, machine, rest):
            for sid in group:
                for _, w in tokens_of[sid]:
                    if w:
                        add(w, sid)
            for sid in group:
                for ch in dict.fromkeys(sentences[sid]):
                    if ch in cedict:
                        add(ch, sid)
        return chosen

    examples = {lang: pick_examples(lang) for lang in TATOEBA_LANGS}

    def char_pinyin(sid):
        """One pinyin string (or '') for every character of the sentence."""
        out, tokens = [], []
        for surface, word in tokens_of[sid]:
            tokens += [(len(tokens), surface)] * len(surface)
            sylls = []
            if word:
                py = readings[word][0]
                sylls = [s for s in py.split() if re.match(r"^[A-Za-z:]+[1-5]$", s)]
            if word and len(sylls) == len(surface):
                out.extend(mark_syllable(s.lower()) for s in sylls)
            else:
                for ch in surface:
                    simp = ch if ch in readings else seg.to_simp.get(ch)
                    out.append(pretty(readings[simp][0]).lower() if simp in readings else "")
        chars = [c for surface, _ in tokens_of[sid] for c in surface]
        fix_polyphones(chars, tokens, out)
        tone_changes(chars, tokens, out)
        return out

    pinyin_cache = {}

    def word_examples(word):
        """The sentences of a word and, per language, which of them to show.
        A sentence carries only the translations that some language shows."""
        order, shown, by_sid = [], {}, {}
        for lang in TATOEBA_LANGS:
            for sid in examples[lang].get(word, []):
                if sid not in by_sid:
                    by_sid[sid] = {}
                    order.append(sid)
                used = lang if sid in translations[lang] else "en"
                by_sid[sid][used] = list(translations[used][sid])
                shown.setdefault(lang, []).append(order.index(sid))
        out = []
        for sid in order:
            if sid not in pinyin_cache:
                pinyin_cache[sid] = char_pinyin(sid)
            out.append([sentences[sid], pinyin_cache[sid], by_sid[sid], int(sid)])
        return out, shown

    # ---- common words containing a character ----------------------------
    containing = collections.defaultdict(list)
    for word in ranked:
        if 2 <= len(word) <= 4 and HAN_ONLY.match(word) and (word_freq[word] or word in hsk):
            if all(py[:1].isupper() for py in readings[word]):
                continue
            for ch in dict.fromkeys(word):
                if len(containing[ch]) < 60:
                    containing[ch].append(word)
    for ch, words in containing.items():
        words.sort(key=lambda w: (-(math.log(word_freq[w] + 1) + max(0, 8 - tier(w)) * 0.6), w))
        del words[12:]

    # ---- Thai, Russian and French meanings --------------------------------
    SRC.mkdir(exist_ok=True)
    hsk14 = sorted((w for w, (lv, _) in hsk.items() if lv <= 4), key=rank_key)
    todo = list(dict.fromkeys(hsk14 + standard))
    own = {}
    for lang in MEANING_LANGS:
        path = SRC / f"{lang}.json"
        values = json.loads(path.read_text(encoding="utf-8")) if path.exists() else {}
        for w in todo:
            values.setdefault(w, "")
        path.write_text(json.dumps(values, ensure_ascii=False, indent=0) + "\n", encoding="utf-8", newline="\n")
        own[lang] = values

    def trimmed_english(word):
        parts = []
        pys = readings.get(word, [])
        for py in pys:
            defs = [d for e in cedict[word] if e["py"] == py for d in e["defs"]]
            if not defs:
                parts.append((pretty(py), ""))
                continue
            main_defs = [d for d in defs if not re.match(r"^(surname |variant of|old variant of)", d)]
            if not main_defs:
                continue
            text = "; ".join(main_defs[:3])
            if len(text) > 100:
                text = text[:100].rsplit(" ", 1)[0] + " …"
            parts.append((pretty(py), text))
        if not parts and pys:
            py = pys[0]
            parts = [(pretty(py), "; ".join(d for e in cedict[word] if e["py"] == py for d in e["defs"])[:100])]
        return parts[:4]

    todo_rows = ["word\tpinyin\tenglish\tkind\thsk"]
    for w in todo:
        parts = trimmed_english(w)
        py = " / ".join(dict.fromkeys(p for p, _ in parts))
        en = parts[0][1] if len(parts) == 1 else " | ".join(f"{p}: {t}" for p, t in parts)
        level = str(hsk[w][0]) if w in hsk else ""
        todo_rows.append("\t".join([w, py, en.replace("\t", " "), "char" if len(w) == 1 else "word",
                                    "7-9" if level == "7" else level]))
    (RAW / "th-todo.tsv").write_text("\n".join(todo_rows) + "\n", encoding="utf-8", newline="\n")

    # words of the Thai list that CFDICT does not have, for translation by hand
    fr_rows = ["word\tpinyin\tenglish"]
    for w in todo:
        if w not in cfdict:
            parts = trimmed_english(w)
            en = parts[0][1] if len(parts) == 1 else " | ".join(f"{p}: {t}" for p, t in parts)
            fr_rows.append("\t".join([w, " / ".join(dict.fromkeys(p for p, _ in parts)), en.replace("\t", " ")]))
    (RAW / "fr-todo.tsv").write_text("\n".join(fr_rows) + "\n", encoding="utf-8", newline="\n")

    # ---- detail shards ---------------------------------------------------
    log("detail shards")
    records = {}

    def record(key):
        return records.setdefault(key, {})

    for word in cedict:
        rec = record(word)
        rec["r"] = []
        cls = []
        for py in readings[word]:
            es = [e for e in cedict[word] if e["py"] == py]
            trads = list(dict.fromkeys(e["trad"] for e in es))
            defs = list(dict.fromkeys(d for e in es for d in e["defs"]))
            defs.sort(key=lambda d: bool(re.match(r"^(old )?variant of", d)))
            rec["r"].append([pretty(py), trads, defs])
            cls.extend(c for e in es for c in e["cl"])
        if cls:
            rec["cl"] = [list(c) for c in dict.fromkeys(tuple(c) for c in cls)]
        if word in hsk:
            rec["hsk"] = hsk[word][0]
        for lang in MEANING_LANGS:
            if own[lang].get(word, "").strip():
                rec[lang] = own[lang][word].strip()
        # French is CFDICT, unless data-src/fr.json has its own text for the word
        if "fr" not in rec and word in cfdict:
            by_reading, other = french_by_reading(cfdict[word], readings[word])
            if by_reading:
                rec["frd"] = by_reading
            if other:
                rec["frx"] = other
        sentences_of_word, shown = word_examples(word)
        if sentences_of_word:
            rec["ex"] = sentences_of_word
            rec["xl"] = shown

    # traditional form -> simplified entries
    for word, entries in cedict.items():
        for e in entries:
            if e["trad"] != word:
                rec = record(e["trad"])
                forms = rec.setdefault("s", [])
                if word not in forms:
                    forms.append(word)
    for rec in records.values():
        if "s" in rec:
            rec["s"].sort(key=rank_key)

    for ch in set(radicals) | set(containing) | set(stroke_counts):
        if len(ch) != 1:
            continue
        rec = record(ch)
        if ch in radicals:
            rec["rad"] = radicals[ch]
        if containing.get(ch):
            rec["cw"] = [[w, pretty(readings[w][0])] for w in containing[ch]]
        if ch in stroke_counts:
            rec["n"] = stroke_counts[ch]

    shards = [dict() for _ in range(DETAIL_SHARDS)]
    for key in sorted(records):
        shards[shard_of(key)][key] = records[key]
    for i, shard in enumerate(shards):
        write_json(DATA / "d" / f"{i}.json", shard)

    log("components")
    common = list(dict.fromkeys(standard + [c for c, lv in hsk_chars.items() if lv <= 4]))
    log(str(build_components(common, char_freq)))

    # ---- pinyin index ----------------------------------------------------
    log("pinyin index")
    by_letter = collections.defaultdict(list)
    for pos, word in enumerate(ranked):
        done = set()
        for i, py in enumerate(readings[word]):
            sylls = index_syllables(py)
            if not sylls:
                continue
            text = " ".join(sylls)
            if text in done:
                continue
            done.add(text)
            # unusual readings of a word go behind the usual ones
            usual = i == 0 or (word in hsk and squash(py) in hsk[word][1])
            by_letter[text[0]].append(((0 if usual else 1, pos), f"{word} {text}"))
    parts = {}
    for letter, rows in sorted(by_letter.items()):
        rows.sort()
        chunk, size, n = [], 0, 0
        for _, line in rows:
            chunk.append(line)
            size += len(line.encode("utf-8")) + 3
            if size >= PY_PART_LIMIT:
                write_json(DATA / "py" / f"{letter}-{n}.json", chunk)
                chunk, size, n = [], 0, n + 1
        if chunk:
            write_json(DATA / "py" / f"{letter}-{n}.json", chunk)
            n += 1
        parts[letter] = n

    # ---- HSK lists -------------------------------------------------------
    log("HSK lists")
    hsk_counts = build_hsk_lists(records.get)

    # ---- version ---------------------------------------------------------
    write_version({
        "version": None, "shards": DETAIL_SHARDS, "py": parts, "cedict": cedict_date, "hsk": hsk_counts,
        "counts": {"words": len(cedict), "strokeChars": len(stroke_counts), **{lang: sum(1 for v in own[lang].values() if v.strip()) for lang in MEANING_LANGS},
                   "cfdict": sum(1 for r in records.values() if "frd" in r or "frx" in r)},
    })

    filter_vulgar()

    sizes = [p.stat().st_size for p in DATA.rglob("*.json")]
    log(f"words {len(cedict)}, stroke characters {len(stroke_counts)}, th-todo rows {len(todo)}, "
        f"words with examples {sum(1 for r in records.values() if 'ex' in r)}")
    log(f"data/ {sum(p.stat().st_size for p in DATA.rglob('*') if p.is_file()) / 1e6:.1f} MB, "
        f"largest file {max(sizes) / 1024:.0f} KB")
    log(f"words with CFDICT meanings {sum(1 for r in records.values() if 'frd' in r or 'frx' in r)}, "
        f"CFDICT lines skipped {cfdict_skipped}, French to-do rows {len(fr_rows) - 1}")
    log("to-do lists: raw/th-todo.tsv, raw/fr-todo.tsv")


if __name__ == "__main__":
    main()
