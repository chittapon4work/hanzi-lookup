"""Write version numbers into index.html and sw.js.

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
        "vendor/hanzi-writer.min.js", "icons/icon-192.png"]
ASSET = re.compile(r'((?:src|href)="(?:i18n\.js|ime\.js|app\.js|style\.css|vendor/hanzi-writer\.min\.js|data/version\.js))(?:\?v=\w*)?"')
CONSTANT = re.compile(r'^(const (APP_VERSION|DATA_VERSION) = ")\w*(";)$', re.M)


def read(name):
    return (ROOT / name).read_bytes().replace(b"\r\n", b"\n")


def main():
    data = json.loads(read("data/meta.json"))["version"]
    page = ASSET.sub(r'\1"', read("index.html").decode("utf-8"))
    worker = CONSTANT.sub(r"\1\3", read("sw.js").decode("utf-8"))

    digest = hashlib.sha256(data.encode())
    for name in CODE:
        body = {"index.html": page.encode(), "sw.js": worker.encode()}.get(name)
        digest.update(name.encode() + (read(name) if body is None else body))
    app = digest.hexdigest()[:10]

    def asset(m):
        return f'{m[1]}?v={data if m[1].endswith("data/version.js") else app}"'

    versions = {"APP_VERSION": app, "DATA_VERSION": data}
    wanted = {
        "index.html": ASSET.sub(asset, page),
        "sw.js": CONSTANT.sub(lambda m: m[1] + versions[m[2]] + m[3], worker),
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
