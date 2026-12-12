# Hanzi lookup (ค้นอักษรจีน)

A static web app to look up how to write Chinese characters: pinyin input with
candidates, stroke-order animation and writing practice, readings, meanings and
example sentences. Interface in Thai, English, Russian and French. No server,
no framework.

## Build from scratch

Needs Python 3.10 or newer, standard library only. One command:

```
python tools/build.py
```

It downloads the sources into `raw/` (not in git, about 83 MB) and writes
`data/`, `vendor/`, `licenses/`, new keys in `data-src/*.json` and
`raw/th-todo.tsv`. Use `--refresh` to download newer sources. `data/` is
committed so that GitHub Pages needs no build step.

The sentence model in `data/ime/` has its own build, run after the one above
(it also needs `numpy`):

```
python tools/build_lm.py
```

It downloads its text sources into `raw/ime/` (about 540 MB with the work
files), cuts them into words and writes `data/ime/`. `--from-counts` reuses the
word counts of the last run, to try other settings (`--bigrams`, `--w-<corpus>`)
in about a minute. `--out <dir>` writes a test model elsewhere.

## Vulgar words

The site leaves out vulgar and offensive words. `tools/vulgar.py` runs at the
end of both builds: words with at least half of their senses marked vulgar by
CC-CEDICT, and a hand list in that file, are removed, together with the example
sentences that use them. Words with an ordinary meaning too lose only the
vulgar senses, and single characters keep their page. `tools/vulgar-words.txt`
lists what was removed; `data/meta.json` holds only a mark of each, so the
search can say "not found". To filter data that is already built:

```
python tools/build.py --filter-only
```

A longer sentence typed in Chinese or pinyin that contains such a word is still
shown, character by character.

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

After changing `index.html`, `i18n.js`, `app.js`, `style.css` or `sw.js`, run
`python tools/stamp.py` and commit the result (the build runs it by itself, and
`node tools/test.mjs` fails if it was forgotten). It gives the code a new
version number, so a returning visitor gets the new page, code and data
together: the service worker installs them, then the page reloads once, or
shows a "new version" button if it is already in use.

## Languages

The header switches between Thai, English, Russian and French. It changes the
interface and the meaning language, and is remembered on the device; a first
visit follows the device language (th, ru, fr, otherwise English). All interface
texts are in `i18n.js`, one table per language with the same keys.

## Thai, Russian and French meanings

Edit `data-src/th.json`, `ru.json` or `fr.json` (key: simplified word or
character, value: meaning), or merge a TSV file with the columns `word` and the
language code:

```
python tools/merge_lang.py th path/to/th-filled.tsv
python tools/merge_lang.py ru path/to/ru-filled.tsv
```

Then run `python tools/build.py` again and commit `data-src/` and `data/`. The
merge can be repeated with a newer file, and the build never overwrites existing
values.

The entry page shows the chosen language above the English CC-CEDICT meaning
(English alone when English is chosen). Separate senses with `;`. End a sense
with its pinyin in brackets, such as `แถว (háng)`, to show it under that reading;
senses without one go under the first reading. If some senses have no pinyin
while the first reading is also named, the whole line is shown above the
readings. Words without a meaning in the chosen language show English with a
note.

`data-src/th-sentences.json` (key: Tatoeba sentence number, value: Thai) holds
machine-assisted translations of example sentences that had no Thai one. A
Tatoeba translation wins over it, and the page labels the machine ones.

Russian differs in one point: a tag also covers the untagged senses before it,
back to the previous tag. A tag that differs from a dictionary reading only in
tone, such as `(bo)`, stays visible under the reading spelled the same.

## Typing whole sentences

Pinyin typed without spaces is turned into a sentence (`woxiangqushitang` →
我想去食堂), as phone keyboards for Chinese do. `ime.js` does it in the browser:

- it splits the letters into every possible run of syllables (also `xi'an`
  against `xian`, initials only, and an unfinished last syllable);
- it finds the most likely words with a word bigram model (Viterbi search over
  all CC-CEDICT words that fit);
- the first candidate is the whole sentence, which opens `#/s/<words>`: the
  sentence with pinyin, then each word and each character as a link to its
  entry. The other candidates are words for the start of the input; picking
  one puts it into the box and keeps the rest as pinyin.

Input that is one dictionary word (`nihao`, `nh`, `ma3`) keeps the usual word
list. The model loads only when pinyin is typed (1.7 MB gzipped, cached by the
service worker). Picked sentences and words are remembered on the device only
(`localStorage` key `ime-user-v1`) and are preferred next time.

Accuracy on 200 Tatoeba sentences that are not used for training:

```
node tools/eval_ime.mjs test
```

## Example sentences

At build time up to 3 sentences are chosen per word and language, those with a
Tatoeba translation in that language first, the others with the English one.

## Layout

| Path | Content |
| --- | --- |
| `index.html`, `app.js`, `i18n.js`, `style.css`, `sw.js` | the app |
| `ime.js` | sentence input: splitting pinyin, model, search, learning |
| `data/py/<letter>-<n>.json` | pinyin index, loaded by first letter |
| `data/ime/*.json` | sentence model: words with readings, characters, bigrams |
| `tools/ime-testset.tsv` | held-out sentences for `tools/eval_ime.mjs` |
| `data/d/<n>.json` | entries: readings, meanings, examples |
| `data/strokes/<codepoint>.json` | one Hanzi Writer file per character |
| `tools/` | build, test and icon scripts |

## Pinyin section

`#/pinyin` teaches initials, finals and tones and has a listening quiz
(`pinyin.js`). `tools/build_pinyin.py` writes `data/pinyin.json` and the
recordings in `audio/pinyin/`: the clips of audio-cmn, at a pinned commit,
joined into packs, with `index.json` saying where each one is. The service
worker keeps them in their own cache once a tab has been opened, so they play
offline and survive a dictionary update. The clips and the pronunciation texts
have not been checked by a teacher or a native speaker.

## Handwriting search

The ✍ button opens a drawing pad (`handwriting.js`). Matching runs in the
browser with `vendor/hanzilookup.js`; `vendor/mmah.json` is downloaded the first
time the pad opens and then kept for offline use. It works best with the usual
stroke order and direction: out-of-order or joined strokes often lower the
result or lose the character.

## French meanings

French comes from the official CFDICT download (CFDICT, le dictionnaire
chinois-français libre, par Chine Informations,
<https://chine.in/mandarin/dictionnaire/CFDICT/>, CC BY-SA 3.0), for every word
it has. A non-empty text in `data-src/fr.json` replaces it for that word. The
build writes the words that CFDICT lacks to `raw/fr-todo.tsv`.

## Known limits

- Pinyin under example sentences is generated; characters with several
  readings can be wrong. A few common patterns are corrected by rule
  (`fix_polyphones` in `tools/build.py`).
- 不 and 一 are shown as they are said (bú kèqi, yí ge, yì tiān) in word
  pinyin and example sentences; search and the meaning list keep dictionary
  tones. Third-tone changes are not marked. 一 used as an ordinal without 第
  (一楼) is not recognised.
- Candidate order is HSK 3.0 level first, then how often the word occurs in
  Tatoeba sentences. A short list of everyday greetings is placed first
  (`EVERYDAY` in `tools/build.py`).
- Stroke order follows mainland China practice, also for traditional forms.
- Sentence input gets about 6 in 10 held-out sentences fully right and about
  92% of characters. It cannot tell 他, 她 and 它 apart from pinyin and often
  picks 他; long names and rare words may come out as other words with the
  same sound. It knows only words in CC-CEDICT.

## Licences

The published site as a whole is distributed under GPL-3.0
(`licenses/HanziLookupJS-GPL-3.0.txt`), because handwriting search uses
HanziLookupJS, which is GPL-3.0. The project's own source files remain MIT
(`LICENSE`). Data: several licences, see `DATA-LICENSES.md`. The dictionary
data files are CC BY-SA 4.0. The sentence model also counts words in Tatoeba,
Common Voice and Leipzig Corpora Collection texts, cut with the jieba word list,
and takes reading weights from Unicode Unihan.
