#!/usr/bin/env python3
"""Build the Pinyin page (#/pinyin): data/pinyin.json and the sound packs in audio/pinyin/.
Standard library only.

    python tools/build_pinyin.py

Inputs:
  tools/pinyin-src/pinyin-data.json    initials, finals, tone sets and quiz pairs, with clip names
  tools/pinyin-src/pinyin-texts.tsv    "how to say it" for every initial and final, th/en/ru/fr/zh
  data/hsk/*.json                      meanings of the example words
  hugolpz/audio-cmn at AUDIO_COMMIT    human recordings (CC BY-SA), downloaded to tools/pinyin-src/clips/
                                       (not committed) on first use
A pack is the original MP3 files joined byte for byte; audio/pinyin/index.json says where each
clip is. Afterwards the version numbers are stamped.
"""
import csv
import json
import sys
import urllib.parse
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SRC = Path(__file__).resolve().parent / "pinyin-src"
CLIPS = SRC / "clips"
OUT = ROOT / "audio" / "pinyin"
AUDIO_COMMIT = "f759a0f18f27690742957619e1248ed91e9b3f2c"
BASE = f"https://raw.githubusercontent.com/hugolpz/audio-cmn/{AUDIO_COMMIT}/24k-abr/"
LANGS = ["th", "en", "ru", "fr", "zh"]
# meanings for words that are not HSK words, or whose first HSK sense is not the one meant here
GLOSS = {
    "波": ("คลื่น", "wave", "волна", "vague"), "翁": ("ชายชรา", "old man", "старик", "vieil homme"),
    "吗": ("คำถามท้ายประโยค", "question particle", "вопросительная частица", "particule interrogative"),
    "姨": ("น้า, ป้า", "aunt", "тётя", "tante"), "屋": ("บ้าน, ห้อง", "house, room", "дом, комната", "maison, pièce"),
    "意": ("ความหมาย, ความคิด", "meaning, idea", "смысл, идея", "sens, idée"),
    "麻": ("ป่าน; ชา", "hemp; numb", "конопля; онемение", "chanvre ; engourdi"),
    "谢": ("ขอบคุณ", "to thank", "благодарить", "remercier"), "春": ("ฤดูใบไม้ผลิ", "spring", "весна", "printemps"),
    "衣": ("เสื้อผ้า", "clothing", "одежда", "vêtement"), "椅": ("เก้าอี้", "chair", "стул", "chaise"),
    "物": ("สิ่งของ", "thing", "вещь", "chose"),
    "拔": ("ถอน", "to pull out", "вырывать", "arracher"), "把": ("กำ, จับ", "to hold", "держать", "tenir"),
}


def clip_bytes(folder, name):
    path = CLIPS / folder / f"cmn-{name}.mp3"
    if not path.exists():
        path.parent.mkdir(parents=True, exist_ok=True)
        url = BASE + folder + "/" + urllib.parse.quote(path.name)
        with urllib.request.urlopen(url, timeout=60) as res:
            body = res.read()
        if not (body[:3] == b"ID3" or (body[:1] == b"\xff" and body[1] & 0xE0 == 0xE0)):
            sys.exit(f"not an MP3 file: {url}")
        path.write_bytes(body)
    return path.read_bytes()


def meanings():
    found = {}
    for f in sorted((ROOT / "data" / "hsk").glob("*.json")):
        for row in json.loads(f.read_text(encoding="utf-8")):
            found.setdefault(row[0], {"th": row[3], "en": row[2], "ru": row[4], "fr": row[5]})
    return found


def main():
    data = json.loads((SRC / "pinyin-data.json").read_text(encoding="utf-8"))
    with (SRC / "pinyin-texts.tsv").open(encoding="utf-8", newline="") as f:
        texts = {r["key"]: {k: r[k] for k in LANGS} for r in csv.DictReader(f, delimiter="\t", quoting=csv.QUOTE_NONE)}
    hsk = meanings()

    def gloss(word):
        if word in GLOSS:
            return dict(zip(["th", "en", "ru", "fr"], GLOSS[word]))
        g = hsk.get(word)
        if not g or not g["en"]:
            sys.exit(f"no meaning for {word}: add it to GLOSS")
        return {k: v or g["en"] for k, v in g.items()}

    for kind, key in (("i", "initials"), ("f", "finals")):
        for item in data[key]:
            item["how"] = texts.pop(f"{kind}:{item['id']}")
            item["gloss"] = gloss(item["ex"])
    assert not texts, list(texts)
    for s in data["tones"]:
        s["gloss"] = [gloss(ch) for ch in s["chars"]]
    neutral_py = {"妈妈": "māma", "爸爸": "bàba", "哥哥": "gēge", "桌子": "zhuōzi", "朋友": "péngyou", "吗": "ma"}
    data["neutral"] = [{"w": w, "py": neutral_py[w], "gloss": gloss(w)} for w in data["neutral"]]

    # which clips each pack holds; a clip is stored once, in the first pack that needs it
    initials = [c for i in data["initials"] for c in (i["teach"], i["exAudio"])] + [s["teach"] for s in data["semi"]]
    finals = [c for f in data["finals"] for c in f["tones"] + [f["exAudio"]]]
    tones = [c for s in data["tones"] for c in s["audio"]]
    words = [n["w"] for n in data["neutral"]]
    quiz = [base + tone for a, b, ts in data["quiz"]["initialPairs"] + data["quiz"]["finalPairs"]
            for base in (a, b) for tone in ts]
    packs = {"initials": [("syllabs", c) for c in initials], "finals": [("syllabs", c) for c in finals],
             "tones": [("syllabs", c) for c in tones] + [("hsk", w) for w in words],
             "quiz": [("syllabs", c) for c in quiz]}
    OUT.mkdir(parents=True, exist_ok=True)
    index, seen = {}, set()
    for pack, wanted in packs.items():
        blob = bytearray()
        for folder, name in wanted:
            if name in seen:
                continue
            seen.add(name)
            body = clip_bytes(folder, name)
            index[name] = [pack, len(blob), len(body)]
            blob += body
        (OUT / f"{pack}.mp3").write_bytes(blob)
        print(f"{pack}: {sum(1 for v in index.values() if v[0] == pack)} clips, {len(blob) // 1024} KB")
    for name, obj, path in (("index", index, OUT / "index.json"), ("data", data, ROOT / "data" / "pinyin.json")):
        path.write_text(json.dumps(obj, ensure_ascii=False, separators=(",", ":")), encoding="utf-8", newline="\n")
    print(f"data/pinyin.json: {(ROOT / 'data' / 'pinyin.json').stat().st_size} bytes, {len(index)} clips")
    sys.path.insert(0, str(Path(__file__).parent))
    from build import stamp_version
    print("data version", stamp_version())


if __name__ == "__main__":
    main()
