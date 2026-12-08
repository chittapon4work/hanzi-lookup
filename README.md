# Hanzi lookup (ค้นอักษรจีน)

A static web app to look up how to write Chinese characters: pinyin input with
candidates, stroke-order animation and writing practice, readings, meanings and
example sentences. Thai user interface. No server, no framework.

## Build from scratch

Needs Python 3.10 or newer, standard library only. One command:

```
python tools/build.py
```

It downloads the sources into `raw/` (not in git, about 57 MB) and writes
`data/`, `vendor/`, `licenses/`, new keys in `data-src/th.json` and
`raw/th-todo.tsv`. Use `--refresh` to download newer sources. `data/` is
committed so that GitHub Pages needs no build step.

## Run locally

```
python -m http.server 8000
```

Open http://localhost:8000/ . All URLs are relative, so the site also works
under a sub-path such as `/hanzi-lookup/`.

## Test

```
node tools/test.mjs
```

## Thai meanings

Edit `data-src/th.json` (key: simplified word or character, value: Thai
meaning), then run `python tools/build.py` again and commit `data/`. Empty
values show the English CC-CEDICT meaning instead. Existing values are never
overwritten by the build.

## Layout

| Path | Content |
| --- | --- |
| `index.html`, `app.js`, `style.css`, `sw.js` | the app |
| `data/py/<letter>-<n>.json` | pinyin index, loaded by first letter |
| `data/d/<n>.json` | entries: readings, meanings, examples |
| `data/strokes/<codepoint>.json` | one Hanzi Writer file per character |
| `tools/` | build, test and icon scripts |

## Known limits

- Pinyin under example sentences is generated; characters with several
  readings can be wrong, and tone changes are not shown.
- Candidate order is HSK 3.0 level first, then how often the word occurs in
  Tatoeba sentences. A short list of everyday greetings is placed first
  (`EVERYDAY` in `tools/build.py`).
- Stroke order follows mainland China practice, also for traditional forms.

## Licences

Code: MIT (`LICENSE`). Data: several licences, see `DATA-LICENSES.md`. The
dictionary data files are CC BY-SA 4.0.
