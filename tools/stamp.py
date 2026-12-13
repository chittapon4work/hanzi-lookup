"""Write version numbers into index.html, sw.js, handwriting.js and pinyin.js.

    python tools/stamp.py          after any change to the app
    python tools/stamp.py --check  fail if the numbers are out of date

The app version is a hash of the app files and the data version. Pages load
their code as app.js?v=<version>, so old code and new files never mix.
tools/build.py runs this by itself.
"""
import hashlib
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
CODE = ["index.html", "sw.js", "i18n.js", "ime.js", "app.js", "style.css", "manifest.webmanifest",
        "vendor/hanzi-writer.min.js", "icons/icon-192.png",
        "hwmatch.js", "handwriting.js", "vendor/hanzilookup.js", "pinyin.js", "chat.js", "chat-worker.js"]
ASSET = re.compile(r'((?:src|href)="(?:i18n\.js|ime\.js|app\.js|pinyin\.js|chat\.js|hwmatch\.js|handwriting\.js|style\.css|vendor/hanzi-writer\.min\.js|vendor/hanzilookup\.js|data/version\.js))(?:\?v=\w*)?"')
CONSTANT = re.compile(r'^(const (APP_VERSION|DATA_VERSION|HW_VERSION|AUDIO_VERSION) = ")\w*(";)$', re.M)


def read(name):
    return (ROOT / name).read_bytes().replace(b"\r\n", b"\n")


def main():
    # the handwriting data: mmah.json and the files in vendor/hw (HSK levels, the picture model)
    hw = hashlib.sha256(read("vendor/mmah.json"))
    for f in sorted((ROOT / "vendor/hw").glob("*")):
        if f.is_file():
            hw.update(f.name.encode() + f.read_bytes())
    hand = hw.hexdigest()[:10]
    pad = CONSTANT.sub(lambda m: m[1] + hand + m[3], read("handwriting.js").decode("utf-8"))
    # the pinyin recordings keep their own cache, like the handwriting data
    sounds = hashlib.sha256()
    for f in sorted((ROOT / "audio/pinyin").glob("*")):
        sounds.update(f.name.encode() + read(f"audio/pinyin/{f.name}") if f.suffix == ".json" else f.name.encode() + f.read_bytes())
    audio = sounds.hexdigest()[:10]
    player = CONSTANT.sub(lambda m: m[1] + audio + m[3], read("pinyin.js").decode("utf-8"))
    data = json.loads(read("data/meta.json"))["version"]
    page = ASSET.sub(r'\1"', read("index.html").decode("utf-8"))
    worker = CONSTANT.sub(r"\1\3", read("sw.js").decode("utf-8"))
    filled = {"index.html": page.encode(), "sw.js": worker.encode(), "handwriting.js": pad.encode(), "pinyin.js": player.encode()}

    digest = hashlib.sha256(data.encode())
    for name in CODE:
        body = filled.get(name)
        digest.update(name.encode() + (read(name) if body is None else body))
    for path in sorted((ROOT / "img").rglob("*")):
        if path.is_file():
            digest.update(path.relative_to(ROOT).as_posix().encode() + path.read_bytes())
    app = digest.hexdigest()[:10]

    def asset(m):
        return f'{m[1]}?v={data if m[1].endswith("data/version.js") else app}"'

    versions = {"APP_VERSION": app, "DATA_VERSION": data, "HW_VERSION": hand, "AUDIO_VERSION": audio}
    wanted = {
        "index.html": ASSET.sub(asset, page),
        "sw.js": CONSTANT.sub(lambda m: m[1] + versions[m[2]] + m[3], worker),
        "handwriting.js": pad,
        "pinyin.js": player,
    }
    stale = [name for name, text in wanted.items() if read(name) != text.encode("utf-8")]
    if "--check" in sys.argv:
        if stale:
            sys.exit(f"out of date: {', '.join(stale)}. Run: python tools/stamp.py")
        return
    for name in stale:
        (ROOT / name).write_text(wanted[name], encoding="utf-8", newline="\n")
    print(f"app version {app}, data version {data}")


if __name__ == "__main__":
    main()
