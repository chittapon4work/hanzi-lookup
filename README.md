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

## Versions and updates

After changing `index.html`, `app.js`, `style.css` or `sw.js`, run
`python tools/stamp.py` and commit the result (the build runs it by itself, and
`node tools/test.mjs` fails if it was forgotten). It gives the code a new
version number, so a returning visitor gets the new page, code and data
together: the service worker installs them, then the page reloads once, or
shows a "new version" button if it is already in use.

## Thai meanings

Edit `data-src/th.json` (key: simplified word or character, value: Thai
meaning), or merge a TSV file with the columns `word` and `thai`:

```
python tools/merge_th.py path/to/th-filled.tsv
```

Then run `python tools/build.py` again and commit `data-src/th.json` and
`data/`. The merge can be repeated with a newer file, and the build never
overwrites existing values.

The entry page shows Thai above the English CC-CEDICT meaning. Separate senses
with `;`. End a sense with its pinyin in brackets, such as `แถว (háng)`, to show
it under that reading; senses without one go under the first reading. If some
senses have no pinyin while the first reading is also named, the whole line is
shown above the readings. Words
without Thai show English only.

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
