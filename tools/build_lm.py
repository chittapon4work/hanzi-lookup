#!/usr/bin/env python3
"""Build the sentence input model in data/ime/ (used by ime.js).

    python tools/build.py        # dictionary data first (keeps data/ime)
    python tools/build_lm.py     # then this

Steps
  1. Word list: CC-CEDICT words of 1-4 characters whose readings are plain
     pinyin syllables; readings of single characters are weighted with the
     Unihan kHanyuPinlu counts.
  2. Held-out sentences: 200 dev + 200 test sentences with reviewed pinyin
     from Tatoeba go to tools/ime-testset.tsv. They (and any sentence with the
     same characters) are never used for training.
  3. Training text: Tatoeba, Common Voice sentence lists and two Leipzig
     corpora, cut into words with a dictionary Viterbi segmenter (jieba word
     frequencies first, then the model's own counts).
  4. Model: word unigram + bigram with absolute discounting and backoff,
     pruned to a size budget and written in a compact text form.

Downloads go to raw/ime/ (not in git). --from-counts reuses the counts of the
last run (for tuning the model without cutting the text again).
"""

import argparse
import bz2
import collections
import gzip
import hashlib
import json
import math
import multiprocessing as mp
import random
import re
import shutil
import subprocess
import sys
import tarfile
import time
import urllib.request
import zipfile
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
import build  # noqa: E402  (shared helpers: CC-CEDICT and HSK loaders, paths)

ROOT = build.ROOT
RAW = build.RAW
IME_RAW = RAW / "ime"
OUT = build.DATA / "ime"
TESTSET = ROOT / "tools" / "ime-testset.tsv"
COUNTS = IME_RAW / "counts.npz"

LEIPZIG = "https://downloads.wortschatz-leipzig.de/corpora"
CV = "https://raw.githubusercontent.com/common-voice/common-voice/5c3af468d1480b984b585c29069efae1315c387c/server/data/zh-CN"
JIEBA = "https://raw.githubusercontent.com/fxsjy/jieba/v0.42.1"
SOURCES = {
    "jieba-dict.txt": JIEBA + "/jieba/dict.txt",
    "jieba-LICENSE": JIEBA + "/LICENSE",
    "cmn_transcriptions.tsv.bz2": build.TATOEBA + "/cmn/cmn_transcriptions.tsv.bz2",
    "cv-wiki.zh-cn.txt": CV + "/wiki.zh-cn.txt",
    "cv-cn.txt": CV + "/cn.txt",
    "cv-sentence-collector.txt": CV + "/sentence-collector.txt",
    "zho_news_2020_300K.tar.gz": LEIPZIG + "/zho_news_2020_300K.tar.gz",
    "zho-cn_web_2015_1M.tar.gz": LEIPZIG + "/zho-cn_web_2015_1M.tar.gz",
}

# Training corpora: name -> weight. Tatoeba is closest to what people type.
CORPORA = {"tatoeba": 30.0, "cv": 3.0, "news": 0.3, "web": 0.3}

MAXLEN = 4                 # longest word in characters
UNK_COST = 25.0            # cost of a character that is not in the word list
BETA = 0.2                 # weight of jieba frequencies in the unigram
DISCOUNT = 0.75
BIGRAMS = 600_000          # bigrams kept after pruning (tuned on the dev set)
PART_BYTES = 600_000       # bytes per bigram file
SECOND_READING = 1.2       # (used by ime.js) penalty of a word's other readings

# Plain pinyin syllables, v = ü. "r" is the erhua 儿 inside words.
SYLLABLES = sorted(set("""
a ai an ang ao ba bai ban bang bao bei ben beng bi bian biao bie bin bing bo bu
ca cai can cang cao ce cen ceng cha chai chan chang chao che chen cheng chi chong
chou chu chua chuai chuan chuang chui chun chuo ci cong cou cu cuan cui cun cuo
da dai dan dang dao de dei den deng di dia dian diao die ding diu dong dou du duan
dui dun duo e ei en eng er fa fan fang fei fen feng fo fou fu ga gai gan gang gao
ge gei gen geng gong gou gu gua guai guan guang gui gun guo ha hai han hang hao he
hei hen heng hong hou hu hua huai huan huang hui hun huo ji jia jian jiang jiao jie
jin jing jiong jiu ju juan jue jun ka kai kan kang kao ke kei ken keng kong kou ku
kua kuai kuan kuang kui kun kuo la lai lan lang lao le lei leng li lia lian liang
liao lie lin ling liu lo long lou lu luan lun luo lv lve ma mai man mang mao me mei
men meng mi mian miao mie min ming miu mo mou mu na nai nan nang nao ne nei nen
neng ni nian niang niao nie nin ning niu nong nou nu nuan nun nuo nv nve o ou pa
pai pan pang pao pei pen peng pi pian piao pie pin ping po pou pu qi qia qian qiang
qiao qie qin qing qiong qiu qu quan que qun ran rang rao re ren reng ri rong rou ru
rua ruan rui run ruo sa sai san sang sao se sen seng sha shai shan shang shao she
shei shen sheng shi shou shu shua shuai shuan shuang shui shun shuo si song sou su
suan sui sun suo ta tai tan tang tao te tei teng ti tian tiao tie ting tong tou tu
tuan tui tun tuo wa wai wan wang wei wen weng wo wu xi xia xian xiang xiao xie xin
xing xiong xiu xu xuan xue xun ya yan yang yao ye yi yin ying yo yong you yu yuan
yue yun za zai zan zang zao ze zei zen zeng zha zhai zhan zhang zhao zhe zhei zhen
zheng zhi zhong zhou zhu zhua zhuai zhuan zhuang zhui zhun zhuo zi zong zou zu zuan
zui zun zuo r
""".split()))
SYLL_SET = set(SYLLABLES)

# 91 JSON-safe one-byte symbols (no space, quote or backslash).
ALPHABET = "".join(chr(c) for c in range(35, 127) if c != 92)
assert len(ALPHABET) == 91
TERM = 45                  # varint: symbols 0-44 end a number, 45-89 continue

HAN = build.HAN
RUN = re.compile(f"(?:{HAN.pattern})+")
log = build.log


# ---------------------------------------------------------------- helpers

def download(refresh):
    IME_RAW.mkdir(parents=True, exist_ok=True)
    for name, url in SOURCES.items():
        path = IME_RAW / name
        if path.exists() and not refresh:
            continue
        log(f"download {name}")
        req = urllib.request.Request(url, headers={"User-Agent": "hanzi-lookup-build"})
        tmp = path.with_suffix(path.suffix + ".part")
        with urllib.request.urlopen(req, timeout=600) as res, open(tmp, "wb") as out:
            shutil.copyfileobj(res, out)
        tmp.replace(path)


def varint(n):
    digits = [n % TERM]
    n //= TERM
    while n:
        digits.append(TERM + n % TERM)
        n //= TERM
    return "".join(ALPHABET[d] for d in reversed(digits))


def sym(level):
    return ALPHABET[max(0, min(90, int(level)))]


MARKED = {}
for base, marks in build.TONE_MARKS.items():
    for tone, ch in enumerate(marks, 1):
        MARKED[ch] = (base, tone)


def unmark(s):
    """'lǜ' -> 'lv4', 'de' -> 'de5'."""
    tone, out = 5, []
    for ch in s.lower():
        if ch in MARKED:
            ch, tone = MARKED[ch]
        out.append(ch)
    return "".join(out).replace("ü", "v") + str(tone)


def cedict_reading(py):
    """'Bei3 jing1' -> ('bei3', 'jing1'); None if not plain pinyin."""
    out = []
    for s in py.lower().replace("u:", "v").split():
        m = re.fullmatch(r"([a-z]+)([1-5])", s)
        if not m or m.group(1) not in SYLL_SET:
            return None
        out.append(s)
    return tuple(out)


def unihan_fields(fields):
    out = collections.defaultdict(dict)
    with zipfile.ZipFile(RAW / "Unihan.zip") as z:
        for name in z.namelist():
            with z.open(name) as fh:
                for line in fh:
                    if not line.startswith(b"U+"):
                        continue
                    cp, field, value = line.decode("utf-8").rstrip("\n").split("\t", 2)
                    if field in fields:
                        out[field][chr(int(cp[2:], 16))] = value
    return out


def han_key(text):
    """Characters only, 他/她/它 alike: used to keep held-out text out of training."""
    return "".join(HAN.findall(text)).translate(str.maketrans("她它妳", "他他你"))


# ---------------------------------------------------------------- lexicon

def load_lexicon():
    cedict, _ = build.load_cedict()
    hsk = build.load_hsk()
    uni = unihan_fields({"kHanyuPinlu", "kMandarin", "kTGH"})
    tgh = set(uni["kTGH"])

    simp_chars = {c for w in cedict for c in w}
    trad_only = {c for es in cedict.values() for e in es for c in e["trad"]
                 if HAN.match(c) and c not in simp_chars}

    pinlu = {}
    for ch, value in uni["kHanyuPinlu"].items():
        counts = {}
        for m in re.finditer(r"(\S+?)\((\d+)\)", value):
            r = unmark(m.group(1))
            if r[:-1] in SYLL_SET:
                counts[r] = counts.get(r, 0) + int(m.group(2))
        if counts:
            pinlu[ch] = counts

    words = {}                       # word -> list of reading tuples, best first
    char_alone = collections.defaultdict(dict)   # char -> reading -> prior weight
    for simp, entries in cedict.items():
        n = len(simp)
        if n > MAXLEN or not build.HAN_ONLY.match(simp):
            continue
        rs = []
        for k, e in enumerate(entries):
            r = cedict_reading(e["py"])
            if r and len(r) == n:
                rs.append((r, e["py"][:1].isupper(), k))
        if not rs:
            continue
        pref = build.PREFERRED.get(simp)
        hsk_r = hsk.get(simp, (0, set()))[1]
        rs.sort(key=lambda x: ("".join(x[0]) != pref, "".join(x[0]) not in hsk_r, x[1], x[2]))
        uniq = list(dict.fromkeys(r for r, _, _ in rs))
        # verb + 着 (穿着 chuān zhe): CC-CEDICT often has only the noun reading
        if n == 2 and simp[1] == "着" and all(r[1] != "zhe5" for r in uniq):
            uniq.append((uniq[0][0], "zhe5"))
        if n == 1:
            for r, cap, _ in rs:
                w = 10.0 if r[0] == pref else (1.0 if cap else 3.0)
                char_alone[simp][r[0]] = max(char_alone[simp].get(r[0], 0), w)
        words[simp] = uniq

    # characters of the standard list that CC-CEDICT does not have
    for ch in tgh:
        if ch not in words and ch in uni["kMandarin"]:
            r = unmark(uni["kMandarin"][ch].split()[0])
            if r[:-1] in SYLL_SET:
                words[ch] = [(r,)]
                char_alone[ch][r] = 3.0

    # standalone reading penalties of single characters
    char_pen = {}
    for ch, priors in char_alone.items():
        # kHanyuPinlu counts traditional texts too (著 zhe): keep only the
        # syllables that CC-CEDICT gives this simplified character
        bases = {r[:-1] for r in priors}
        counts = {r: c for r, c in pinlu.get(ch, {}).items() if r[:-1] in bases}
        readings = list(priors)
        if counts:
            readings += [r for r in counts if r not in priors]
            weights = {r: counts.get(r, 0) + 0.5 for r in readings}
        else:
            weights = priors
        total = sum(weights.values())
        char_pen[ch] = {r: -math.log(weights[r] / total) for r in readings}
        words[ch] = [(r,) for r in sorted(readings, key=lambda r: char_pen[ch][r])]

    jieba = {}
    with open(IME_RAW / "jieba-dict.txt", encoding="utf-8") as fh:
        for line in fh:
            parts = line.split()
            if len(parts) >= 2:
                jieba[parts[0]] = jieba.get(parts[0], 0) + int(parts[1])

    # traditional -> simplified, for training text in traditional characters
    t2s_char = {}
    for ch in {e["trad"] for es in cedict.values() for e in es if len(e["trad"]) == 1}:
        cands = {simp for simp, es in cedict.items() if len(simp) == 1 for e in es if e["trad"] == ch}
        if ch in cedict:
            cands.add(ch)
        best = max(sorted(cands), key=lambda c: jieba.get(c, 0))
        if best != ch:
            t2s_char[ch] = best
    t2s_word = {}
    for simp, es in cedict.items():
        if not 2 <= len(simp) <= MAXLEN or not build.HAN_ONLY.match(simp):
            continue
        for e in es:
            t = e["trad"]
            if len(t) != len(simp) or t in t2s_word and jieba.get(t2s_word[t], 0) >= jieba.get(simp, 0):
                continue
            if "".join(t2s_char.get(c, c) for c in t) != simp:
                t2s_word[t] = simp

    return {"words": words, "char_pen": char_pen, "jieba": jieba, "hsk": hsk,
            "tgh": tgh, "trad_only": trad_only, "t2s": (t2s_char, t2s_word)}


# ---------------------------------------------------------------- held-out sentences

def tatoeba_sentences():
    out = {}
    for row in build.read_tsv_bz2("cmn_sentences.tsv.bz2"):
        if len(row) >= 3:
            out[int(row[0])] = row[2]
    return out


def make_testset(sentences, trad_only):
    cands, seen = [], set()
    with bz2.open(IME_RAW / "cmn_transcriptions.tsv.bz2", "rt", encoding="utf-8") as fh:
        for line in fh:
            row = line.rstrip("\n").split("\t")
            if len(row) < 5 or row[2] != "Latn" or not row[3]:
                continue
            sid = int(row[0])
            text = sentences.get(sid)
            if not text or re.search(r"[A-Za-z0-9Ａ-Ｚａ-ｚ０-９]", text):
                continue
            han = "".join(HAN.findall(text))
            if not 4 <= len(han) <= 20 or any(c in trad_only for c in han):
                continue
            sy = re.findall(r"([a-zü:v]+)([1-5])", row[4].lower())
            sy = [(b.replace("u:", "v").replace("ü", "v"), t) for b, t in sy]
            if len(sy) != len(han) or any(b not in SYLL_SET for b, _ in sy):
                continue
            key = han_key(han)
            if key in seen:
                continue
            seen.add(key)
            cands.append((sid, han, " ".join(b + t for b, t in sy)))
    cands.sort()
    pick = random.Random(20261208).sample(cands, 400)
    with open(TESTSET, "w", encoding="utf-8", newline="\n") as out:
        out.write("# Held-out sentences for tools/eval_ime.mjs. Text and pinyin from Tatoeba"
                  " (CC BY 2.0 FR, https://tatoeba.org/eng/sentences/show/<id>).\n")
        out.write("set\tid\ttext\tpinyin\n")
        for k, (sid, han, py) in enumerate(pick):
            out.write(f"{'dev' if k < 200 else 'test'}\t{sid}\t{han}\t{py}\n")
    log(f"test set: {len(cands)} candidates, wrote {TESTSET.name}")


def read_testset():
    rows = []
    with open(TESTSET, encoding="utf-8") as fh:
        for line in fh:
            if line.startswith("#") or line.startswith("set\t"):
                continue
            s, sid, han, py = line.rstrip("\n").split("\t")
            rows.append((s, int(sid), han, py))
    return rows


# ---------------------------------------------------------------- training text

def corpus_lines(name, skip_ids):
    if name == "tatoeba":
        for sid, text in tatoeba_sentences().items():
            if sid not in skip_ids:
                yield text
    elif name == "cv":
        for f in ("cv-wiki.zh-cn.txt", "cv-cn.txt", "cv-sentence-collector.txt"):
            with open(IME_RAW / f, encoding="utf-8") as fh:
                yield from fh
    else:
        archive = {"news": "zho_news_2020_300K", "web": "zho-cn_web_2015_1M"}[name]
        with tarfile.open(IME_RAW / f"{archive}.tar.gz", "r:gz") as t:
            for m in t:
                if m.name.endswith("-sentences.txt"):
                    fh = t.extractfile(m)
                    for raw in fh:
                        line = raw.decode("utf-8", "replace")
                        yield line.split("\t", 1)[-1]
                    break


_W = {}


def _init(costs, ids, trad_only, t2s, exclude):
    _W.update(costs=costs, ids=ids, trad_only=trad_only, t2s=t2s, exclude=exclude, size=len(ids) + 1)


def to_simplified(run, t2s):
    chars, words = t2s
    out, i, n = [], 0, len(run)
    while i < n:
        for L in range(min(MAXLEN, n - i), 1, -1):
            w = words.get(run[i:i + L])
            if w:
                out.append(w)
                i += L
                break
        else:
            out.append(chars.get(run[i], run[i]))
            i += 1
    return "".join(out)


def _segment(run, costs):
    n = len(run)
    best = [0.0] + [math.inf] * n
    back = [0] * (n + 1)
    for i in range(n):
        b = best[i]
        for j in range(i + 1, min(n, i + MAXLEN) + 1):
            c = costs.get(run[i:j])
            if c is None:
                if j > i + 1:
                    continue
                c = UNK_COST
            if b + c < best[j]:
                best[j] = b + c
                back[j] = i
    out, j = [], n
    while j > 0:
        i = back[j]
        out.append(run[i:j])
        j = i
    out.reverse()
    return out


def _count(lines):
    costs, ids, trad_only, exclude = _W["costs"], _W["ids"], _W["trad_only"], _W["exclude"]
    uni = collections.Counter()
    bi = collections.Counter()
    used = 0
    for line in lines:
        runs = RUN.findall(line)
        if not runs:
            continue
        if any(c in trad_only for r in runs for c in r):
            runs = [to_simplified(r, _W["t2s"]) for r in runs]
        han = "".join(runs)
        if any(c in trad_only for c in han) or han_key(han) in exclude:
            continue
        used += 1
        for run in runs:
            prev = 0
            for w in _segment(run, costs):
                cur = ids.get(w, -1)
                if cur >= 0:
                    uni[cur] += 1
                    if prev >= 0:
                        bi[(prev << 20) | cur] += 1
                prev = cur
            uni[0] += 1
            if prev >= 0:
                bi[prev << 20] += 1
    size = _W["size"]
    u = np.zeros(size, np.int64)
    if uni:
        k = np.fromiter(uni.keys(), np.int64, len(uni))
        u[k] = np.fromiter(uni.values(), np.int64, len(uni))
    bk = np.fromiter(bi.keys(), np.int64, len(bi))
    bc = np.fromiter(bi.values(), np.int64, len(bi))
    return used, u, bk, bc


def _batches(it, size=4000):
    batch = []
    for x in it:
        batch.append(x)
        if len(batch) == size:
            yield batch
            batch = []
    if batch:
        yield batch


def reduce_pairs(keys, counts):
    if not keys:
        return np.zeros(0, np.int64), np.zeros(0, np.float64)
    k = np.concatenate(keys)
    c = np.concatenate(counts).astype(np.float64)
    uk, inv = np.unique(k, return_inverse=True)
    return uk, np.bincount(inv, weights=c)


def count_corpora(vocab, costs, lex, exclude, skip_ids, workers):
    """Cut every corpus into words; returns name -> (sentences, unigram, bigram keys, counts)."""
    ids = {w: i + 1 for i, w in enumerate(vocab)}
    out = {}
    with mp.Pool(workers, initializer=_init, initargs=(costs, ids, lex["trad_only"], lex["t2s"], exclude)) as pool:
        for name in CORPORA:
            t0 = time.time()
            used, uni, keys, cnts = 0, np.zeros(len(vocab) + 1, np.int64), [], []
            for n, u, bk, bc in pool.imap_unordered(_count, _batches(corpus_lines(name, skip_ids))):
                used += n
                uni += u
                keys.append(bk)
                cnts.append(bc)
            bk, bc = reduce_pairs(keys, cnts)
            out[name] = (used, uni, bk, bc)
            log(f"  {name}: {used} sentences, {int(uni[1:].sum())} words, "
                f"{len(bk)} word pairs ({time.time() - t0:.0f} s)")
    return out


def weighted(counts, weights):
    uni = sum(weights[n] * counts[n][1].astype(np.float64) for n in counts)
    bk, bc = reduce_pairs([counts[n][2] for n in counts],
                          [counts[n][3] * weights[n] for n in counts])
    return uni, bk, bc


# ---------------------------------------------------------------- model

def unigram(vocab, c1, jieba):
    """Smoothed unigram over [boundary] + vocab (natural log probabilities)."""
    j = np.array([0.0] + [float(jieba.get(w, 0)) for w in vocab])
    scale = c1[1:].sum() / max(j.sum(), 1.0)
    u = c1 + BETA * scale * j + 0.05
    return np.log(u / u.sum())


def bigram_model(lp_uni, bk, bc, keep):
    """Absolute discounting with backoff, pruned to `keep` pairs.
    Returns (keys, -ln P, ln alpha per word)."""
    V = len(lp_uni)
    w1 = (bk >> 20).astype(np.int64)
    w2 = (bk & 0xFFFFF).astype(np.int64)
    ctx = np.bincount(w1, weights=bc, minlength=V)
    p_bi = np.maximum(bc - DISCOUNT, 0.1 * bc) / ctx[w1]
    p_uni = np.exp(lp_uni)

    def alphas(mask):
        s_bi = np.bincount(w1[mask], weights=p_bi[mask], minlength=V)
        s_uni = np.bincount(w1[mask], weights=p_uni[w2[mask]], minlength=V)
        a = (1.0 - s_bi) / np.maximum(1.0 - s_uni, 1e-9)
        return np.log(np.clip(a, 1e-9, None))

    full = np.ones(len(bk), bool)
    la = alphas(full)
    gain = bc * (np.log(p_bi) - (la[w1] + lp_uni[w2]))
    order = np.argsort(-gain, kind="stable")
    keep = min(keep, int((gain > 0).sum()))
    mask = np.zeros(len(bk), bool)
    mask[order[:keep]] = True
    la = alphas(mask)
    # a kept pair must not score below its own backoff estimate
    mask &= np.log(p_bi) > la[w1] + lp_uni[w2]
    la = alphas(mask)
    return bk[mask], -np.log(p_bi[mask]), la


def write_model(vocab, lex, lp_uni, keys, nlp, la, sources_info):
    """data/ime/info.json, chars.json, words.json, bi-<k>.json"""
    words, char_pen = lex["words"], lex["char_pen"]
    if OUT.exists():
        shutil.rmtree(OUT)
    OUT.mkdir(parents=True)

    # characters and their readings (index 0 = most usual)
    in_words = collections.defaultdict(set)
    for w in vocab:
        if len(w) > 1:
            for r in words[w]:
                for ch, s in zip(w, r):
                    in_words[ch].add(s)
    singles = {w for w in vocab if len(w) == 1}
    chars = sorted(set(c for w in vocab for c in w))
    char_readings, chars_out = {}, []
    for ch in chars:
        pen = char_pen.get(ch, {}) if ch in singles else {}
        alone = sorted(pen, key=lambda r: pen[r])
        rest = sorted(in_words[ch] - set(alone))
        rs = alone + rest
        char_readings[ch] = {r: i for i, r in enumerate(rs)}
        chars_out.append(ch + "".join(r + (sym(round(pen[r] / 0.25)) if r in pen else "!") for r in rs))
    assert all(len(v) <= 36 for v in char_readings.values())

    # words grouped by unigram level; spec = reading index of each character
    groups, cur_q, cur = [], None, []
    for i, w in enumerate(vocab, 1):
        q = int(round(-lp_uni[i] / 0.1))
        if len(w) > 1:
            specs = ["".join(np.base_repr(char_readings[ch][s], 36).lower() for ch, s in zip(w, r))
                     for r in words[w]]
            item = w if specs == ["0" * len(w)] else w + ":" + ",".join(specs)
        else:
            item = w
        if q != cur_q:
            if cur:
                groups.append(f"{cur_q} " + " ".join(cur))
            cur_q, cur = q, []
        cur.append(item)
    groups.append(f"{cur_q} " + " ".join(cur))

    # bigram rows: w1 delta, backoff, then (w2 delta, -lnP) pairs
    w1 = (keys >> 20).astype(np.int64)
    w2 = (keys & 0xFFFFF).astype(np.int64)
    order = np.lexsort((w2, w1))
    w1, w2, q = w1[order], w2[order], np.clip(np.round(nlp[order] / 0.2), 0, 90).astype(int)
    alpha_q = np.clip(np.round((2.0 - la) / 0.1), 0, 90).astype(int)
    starts = np.flatnonzero(np.r_[True, w1[1:] != w1[:-1]])
    ends = np.r_[starts[1:], len(w1)]
    parts, rows, size, prev_row = [], [], 0, -1
    for s, e in zip(starts, ends):
        a = int(w1[s])
        cells = [varint(a - prev_row - 1), sym(alpha_q[a])]
        prev = -1
        for k in range(s, e):
            b = int(w2[k])
            cells.append(varint(b - prev - 1) + sym(q[k]))
            prev = b
        row = "".join(cells)
        rows.append(row)
        size += len(row) + 1
        prev_row = a
        if size >= PART_BYTES:
            parts.append(" ".join(rows))
            rows, size, prev_row = [], 0, -1
    if rows:
        parts.append(" ".join(rows))
    for k, p in enumerate(parts):
        build.write_json(OUT / f"bi-{k}.json", p)

    build.write_json(OUT / "chars.json", chars_out)
    build.write_json(OUT / "words.json", groups)
    info = {
        "format": 1,
        "alphabet": ALPHABET,
        "syllables": SYLLABLES,
        "steps": {"uni": 0.1, "bi": 0.2, "alpha": [2.0, 0.1], "pen": 0.25, "second": SECOND_READING},
        "end": {"q": int(round(-lp_uni[0] / 0.1))},
        "counts": {"words": len(vocab), "chars": len(chars), "bigrams": int(len(keys))},
        "parts": len(parts),
        "sources": sources_info,
    }
    build.write_json(OUT / "info.json", info)
    return info


# ---------------------------------------------------------------- main

def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--refresh", action="store_true", help="download sources again")
    ap.add_argument("--from-counts", action="store_true", help="reuse raw/ime/counts.npz")
    ap.add_argument("--bigrams", type=int, default=BIGRAMS)
    ap.add_argument("--workers", type=int, default=max(1, (mp.cpu_count() or 2) - 1))
    for name, w in CORPORA.items():
        ap.add_argument(f"--w-{name}", type=float, default=w, help=f"weight of {name} (default {w})")
    ap.add_argument("--corpora", default=",".join(CORPORA), help="corpora to use (for quick test builds)")
    ap.add_argument("--no-stamp", action="store_true", help="do not update the data version")
    ap.add_argument("--kn", action="store_true", help="Kneser-Ney lower order")
    ap.add_argument("--out", help="write the model here instead of data/ime (for tuning)")
    args = ap.parse_args()
    if args.out:
        global OUT
        OUT = Path(args.out).resolve()
        args.no_stamp = True
    for name in list(CORPORA):
        if name not in args.corpora.split(","):
            del CORPORA[name]
    weights = {n: getattr(args, f"w_{n}") for n in CORPORA}
    t0 = time.time()

    download(args.refresh)
    log("word list")
    lex = load_lexicon()
    words, jieba, hsk = lex["words"], lex["jieba"], lex["hsk"]

    if not TESTSET.exists():
        make_testset(tatoeba_sentences(), lex["trad_only"])
    held = read_testset()
    skip_ids = {sid for _, sid, _, _ in held}
    exclude = {han_key(h) for _, _, h, _ in held}

    if args.from_counts and COUNTS.exists():
        z = np.load(COUNTS, allow_pickle=False)
        vocab = json.loads(str(z["vocab"]))
        counts = {n: (int(z[f"{n}_n"]), z[f"{n}_u"], z[f"{n}_k"], z[f"{n}_c"]) for n in CORPORA}
        log(f"counts from {COUNTS.name}: {len(vocab)} words")
    else:
        # pass 1: all candidate words, jieba frequencies
        cand = sorted(words, key=lambda w: (-jieba.get(w, 0), len(w), w))
        jtot = sum(jieba.get(w, 0) for w in cand) + 0.5 * len(cand)
        costs = {w: -math.log((jieba.get(w, 0) + 0.5) / jtot) for w in cand}
        log(f"pass 1: {len(cand)} candidate words")
        counts = count_corpora(cand, costs, lex, exclude, skip_ids, args.workers)
        c1, _, _ = weighted(counts, weights)
        everyday = set(build.EVERYDAY)
        vocab = [w for i, w in enumerate(cand, 1)
                 if c1[i] >= 2 or jieba.get(w, 0) >= 3 or w in hsk or w in everyday
                 or (len(w) == 1 and (c1[i] > 0 or w in lex["tgh"]))]
        # pass 2: kept words, costs from pass-1 counts
        cand_id = {w: i for i, w in enumerate(cand, 1)}
        lp = unigram(vocab, c1[[0] + [cand_id[w] for w in vocab]], jieba)
        costs = {w: -float(lp[i]) for i, w in enumerate(vocab, 1)}
        log(f"pass 2: {len(vocab)} words")
        counts = count_corpora(vocab, costs, lex, exclude, skip_ids, args.workers)
        z = {"vocab": np.array(json.dumps(vocab, ensure_ascii=False))}
        for n, (used, u, k, c) in counts.items():
            z.update({f"{n}_n": np.array(used), f"{n}_u": u, f"{n}_k": k, f"{n}_c": c})
        np.savez_compressed(COUNTS, **z)

    log("model")
    c1, bk, bc = weighted(counts, weights)
    if args.kn:
        # Kneser-Ney: how many different words come before w
        c1 = np.bincount(bk & 0xFFFFF, minlength=len(vocab) + 1).astype(np.float64)
    lp_uni = unigram(vocab, c1, jieba)
    # word ids by probability (0 stays the sentence boundary)
    order = np.r_[0, 1 + np.argsort(-lp_uni[1:], kind="stable")]
    remap = np.empty_like(order)
    remap[order] = np.arange(len(order))
    vocab = [vocab[i - 1] for i in order[1:]]
    lp_uni = lp_uni[order]
    bk = (remap[bk >> 20] << 20) | remap[bk & 0xFFFFF]
    keys, nlp, la = bigram_model(lp_uni, bk, bc, args.bigrams)

    sources_info = {n: {"weight": weights[n], "sentences": int(counts[n][0])} for n in CORPORA}
    info = write_model(vocab, lex, lp_uni, keys, nlp, la, sources_info)

    sizes = {p.name: (p.stat().st_size, len(gzip.compress(p.read_bytes(), 9))) for p in sorted(OUT.iterdir())}
    raw_total = sum(s for s, _ in sizes.values())
    gz_total = sum(g for _, g in sizes.values())
    log(f"data/ime: {info['counts']}, {info['parts']} bigram files, "
        f"{raw_total / 1e6:.2f} MB, {gz_total / 1e6:.2f} MB gzipped")
    for name, (s, g) in sizes.items():
        log(f"  {name:12s} {s / 1024:7.0f} KB  {g / 1024:6.0f} KB gz")

    if not args.no_stamp:
        build.stamp_version()
    log(f"done in {time.time() - t0:.0f} s")


if __name__ == "__main__":
    main()
