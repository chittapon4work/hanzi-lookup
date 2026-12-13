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

Vulgar and offensive words, senses and example sentences are filtered out of
`data/` (`tools/vulgar.py`), so the data below is modified in that way too.

| Files | Source | Licence |
| --- | --- | --- |
| `img/` | Artwork generated using AI image generation for this project | [MIT](LICENSE), the project's own licence |
| `vendor/hw/rec.onnx`, `vendor/hw/labels.json` | PP-OCRv6 tiny by [PaddlePaddle](https://huggingface.co/PaddlePaddle/PP-OCRv6_tiny_rec_onnx); labels derived from the model's inference configuration | [Apache-2.0](licenses/PaddleOCR-Apache-2.0.txt) |
| `vendor/hw/ort.wasm.bundle.min.mjs`, `vendor/hw/ort-wasm-simd-threaded.wasm` | [ONNX Runtime Web](https://github.com/microsoft/onnxruntime), Microsoft Corporation | [MIT](licenses/onnxruntime-web-MIT.txt) |
| `vendor/hw/hsk.json` | Character levels derived from the HSK 3.0 word lists | [MIT](licenses/hsk30-MIT.txt) |
| `data/strokes/*.json`, `icons/*.png` | [hanzi-writer-data](https://github.com/chanind/hanzi-writer-data), derived from [Make Me a Hanzi](https://github.com/skishore/makemeahanzi) and fonts by Arphic Technology | [Arphic Public License](data/strokes/ARPHICPL.TXT) |
| `data/d/*.json`, `data/py/*.json`, `data-src/*.json` | [CC-CEDICT](https://www.mdbg.net/chinese/dictionary?page=cc-cedict) (MDBG and contributors), modified; Thai and Russian meanings are machine-assisted translations made for this project from CC-CEDICT senses (Russian not checked by a native speaker); `data-src/fr.json` holds French meanings for words that CFDICT lacks, also machine-assisted translations made for this project | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/). These files are shared under the same licence. |
| French meanings inside `data/d/*.json` (fields `frd` and `frx`) | CFDICT, le dictionnaire chinois-français libre, par [Chine Informations](https://chine.in/mandarin/dictionnaire/CFDICT/), fondateur David Houstin. Modified: reorganised by CC-CEDICT reading, measure-word notes and malformed lines left out | [CC BY-SA 3.0](https://creativecommons.org/licenses/by-sa/3.0/). Changes are shared under the same licence. |
| example sentences and translations inside `data/d/*.json` (each carries its Tatoeba sentence number); Thai translations with translation number 0, kept in `data-src/th-sentences.json`, are machine-assisted translations made for this project from those sentences, not checked by a native speaker | [Tatoeba](https://tatoeba.org) and its contributors | [CC BY 2.0 FR](https://creativecommons.org/licenses/by/2.0/fr/) |
| radical field inside `data/d/*.json` | Make Me a Hanzi `dictionary.txt` (from Unihan and CJKlib) | [LGPL 3.0 or later](https://www.gnu.org/licenses/lgpl-3.0.html) |
| HSK 3.0 (2021) levels | [ivankra/hsk30](https://github.com/ivankra/hsk30), Copyright (c) 2023 ivankra | [MIT](licenses/hsk30-MIT.txt) |
| list of the 3,500 level-1 characters of 通用规范汉字表 | `kTGH` field of [Unicode Unihan](https://www.unicode.org/charts/unihan.html) | [Unicode License](https://www.unicode.org/license.txt) |
| `data/ime/*.json` (sentence model) | words and readings from [CC-CEDICT](https://www.mdbg.net/chinese/dictionary?page=cc-cedict), modified; word and word-pair counts from the texts in the rows below | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/). These files are shared under the same licence. |
| counts in `data/ime/*.json`; `tools/ime-testset.tsv` (held-out test sentences, each with its Tatoeba number) | [Tatoeba](https://tatoeba.org) and its contributors | [CC BY 2.0 FR](https://creativecommons.org/licenses/by/2.0/fr/) |
| counts in `data/ime/*.json` | [Leipzig Corpora Collection](https://wortschatz.uni-leipzig.de/en/download/Chinese): `zho_news_2020_300K` and `zho-cn_web_2015_1M`. D. Goldhahn, T. Eckart, U. Quasthoff: Building Large Monolingual Dictionaries at the Leipzig Corpora Collection: From 100 to 200 Languages. LREC 2012 | [CC BY](https://wortschatz.uni-leipzig.de/en/usage) (no version stated) |
| counts in `data/ime/*.json` | [Common Voice](https://github.com/common-voice/common-voice) `server/data/zh-CN` sentence lists (commit `5c3af468`) | [CC0](https://creativecommons.org/publicdomain/zero/1.0/) |
| word frequencies used to cut the texts into words (not shipped) | [jieba](https://github.com/fxsjy/jieba) v0.42.1 `dict.txt`, Copyright (c) 2013 Sun Junyi | [MIT](licenses/jieba-MIT.txt) |
| reading weights of single characters in `data/ime/*.json` | `kHanyuPinlu` field of [Unicode Unihan](https://www.unicode.org/charts/unihan.html) | [Unicode License](https://www.unicode.org/license.txt) |
| `audio/pinyin/*` | [audio-cmn](https://github.com/hugolpz/audio-cmn), commit `f759a0f18f27690742957619e1248ed91e9b3f2c`: syllables recorded by Chen Wang, words by Yue Tan. Modified: the original MP3 files joined into packs | CC BY-SA (no version stated). The packs are shared under the same licence. |
| chat practice: not stored in this repository, fetched by the learner's browser | [WebLLM](https://github.com/mlc-ai/web-llm) 0.2.89 from jsDelivr; [Qwen3-0.6B](https://huggingface.co/Qwen/Qwen3-0.6B) and [Qwen2.5-0.5B-Instruct](https://huggingface.co/Qwen/Qwen2.5-0.5B-Instruct) by the Qwen team, converted for WebLLM by mlc-ai, from Hugging Face | [Apache-2.0](licenses/WebLLM-Apache-2.0.txt) |
| `vendor/hanzi-writer.min.js` | [Hanzi Writer](https://github.com/chanind/hanzi-writer), Copyright (c) 2014 David Chanin | [MIT](vendor/hanzi-writer-LICENSE.txt) |
| `vendor/hanzilookup.js` | [HanziLookupJS](https://github.com/gugray/HanziLookupJS) by Gabor L Ugray, commit `b21124f`. Modified: library source files joined, jQuery drawing UI left out | [GPL-3.0](licenses/HanziLookupJS-GPL-3.0.txt) |
| `vendor/mmah.json` | handwriting data from HanziLookupJS (`dist/mmah.json`, unchanged), derived from [Make Me a Hanzi](https://github.com/skishore/makemeahanzi) and fonts by Arphic Technology | [Arphic Public License](licenses/mmah-ARPHICPL.txt) |
