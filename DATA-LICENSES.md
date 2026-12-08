# Data and third-party licences

The project's own source files are MIT (see `LICENSE`). The data and bundled
files below keep their own licences.

## Licence of the published site

The site includes [HanziLookupJS](https://github.com/gugray/HanziLookupJS) for
handwriting search, which is GPL-3.0. The published site as a whole (with
HanziLookupJS) is therefore distributed under
[GPL-3.0](licenses/HanziLookupJS-GPL-3.0.txt), while the project's own source
files remain MIT. The data files keep the licences listed below.

## Files

| Files | Source | Licence |
| --- | --- | --- |
| `data/strokes/*.json`, `icons/*.png` | [hanzi-writer-data](https://github.com/chanind/hanzi-writer-data), derived from [Make Me a Hanzi](https://github.com/skishore/makemeahanzi) and fonts by Arphic Technology | [Arphic Public License](data/strokes/ARPHICPL.TXT) |
| `data/d/*.json`, `data/py/*.json`, `data-src/*.json` | [CC-CEDICT](https://www.mdbg.net/chinese/dictionary?page=cc-cedict) (MDBG and contributors), modified; Thai and Russian meanings are machine-assisted translations made for this project from CC-CEDICT senses (Russian not checked by a native speaker); `data-src/fr.json` holds French meanings for words that CFDICT lacks, also machine-assisted translations made for this project | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/). These files are shared under the same licence. |
| French meanings inside `data/d/*.json` (fields `frd` and `frx`) | CFDICT, le dictionnaire chinois-français libre, par [Chine Informations](https://chine.in/mandarin/dictionnaire/CFDICT/), fondateur David Houstin. Modified: reorganised by CC-CEDICT reading, measure-word notes and malformed lines left out | [CC BY-SA 3.0](https://creativecommons.org/licenses/by-sa/3.0/). Changes are shared under the same licence. |
| example sentences and translations inside `data/d/*.json` (each carries its Tatoeba sentence number) | [Tatoeba](https://tatoeba.org) and its contributors | [CC BY 2.0 FR](https://creativecommons.org/licenses/by/2.0/fr/) |
| radical field inside `data/d/*.json` | Make Me a Hanzi `dictionary.txt` (from Unihan and CJKlib) | [LGPL 3.0 or later](https://www.gnu.org/licenses/lgpl-3.0.html) |
| HSK 3.0 (2021) levels | [ivankra/hsk30](https://github.com/ivankra/hsk30), Copyright (c) 2023 ivankra | [MIT](licenses/hsk30-MIT.txt) |
| list of the 3,500 level-1 characters of 通用规范汉字表 | `kTGH` field of [Unicode Unihan](https://www.unicode.org/charts/unihan.html) | [Unicode License](https://www.unicode.org/license.txt) |
| `vendor/hanzi-writer.min.js` | [Hanzi Writer](https://github.com/chanind/hanzi-writer), Copyright (c) 2014 David Chanin | [MIT](vendor/hanzi-writer-LICENSE.txt) |
| `vendor/hanzilookup.js` | [HanziLookupJS](https://github.com/gugray/HanziLookupJS) by Gabor L Ugray, commit `b21124f`. Modified: library source files joined, jQuery drawing UI left out | [GPL-3.0](licenses/HanziLookupJS-GPL-3.0.txt) |
| `vendor/mmah.json` | handwriting data from HanziLookupJS (`dist/mmah.json`, unchanged), derived from [Make Me a Hanzi](https://github.com/skishore/makemeahanzi) and fonts by Arphic Technology | [Arphic Public License](licenses/mmah-ARPHICPL.txt) |
