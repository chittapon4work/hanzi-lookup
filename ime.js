/* Sentence pinyin input for Hanzi lookup.
 *
 * Turns pinyin typed without spaces ("woxiangqushitang") into the most likely
 * sentence (我想去食堂) with a word bigram model, and lists candidates for the
 * first word. Model files are in data/ime/ (made by tools/build_lm.py).
 * No DOM here: app.js calls HanziIME.load(fetchJSON) and HanziIME.decode(text).
 */
(function (root) {
  "use strict";

  const C = {
    abbr: 1.5,              // nats for a syllable typed as its initial only (zg -> 中国)
    part: 0.5,              // nats for the half-typed last syllable
    erhua: 0.25,            // nats for 儿 typed as "er" where it is said "r" (naer -> 哪儿); more
                            // loses 现在有点儿, less turns 一万二 into 以玩儿
    end: 0.5,               // weight of "the sentence ends here"
    k: 20,                  // words kept per span of input
    kFirst: 60,             // ... for spans that start the input
    userU: 1.0,             // bonus per ln(1 + times picked)
    userB: 1.5,
  };
  const STORE_KEY = "ime-user-v1";
  const MAX_USER = 3000;

  let M = null;             // model
  let loading = null;
  let store = null;         // localStorage-like object
  let user = { u: {}, b: {} };

  // ------------------------------------------------------------ loading

  function load(fetchJSON) {
    if (!loading) {
      loading = (async () => {
        const info = await fetchJSON("data/ime/info.json");
        const files = ["chars", "words"].map((n) => fetchJSON(`data/ime/${n}.json`));
        for (let k = 0; k < info.parts; k++) files.push(fetchJSON(`data/ime/bi-${k}.json`));
        const [chars, words, ...parts] = await Promise.all(files);
        M = build(info, chars, words, parts);
        return M;
      })();
      loading.catch(() => { loading = null; });
    }
    return loading;
  }

  function build(info, charsJSON, wordsJSON, parts) {
    const t0 = Date.now();
    const SYM = new Int16Array(128).fill(-1);
    for (let i = 0; i < info.alphabet.length; i++) SYM[info.alphabet.charCodeAt(i)] = i;
    const steps = info.steps;

    // syllables (sorted, so every prefix is a range of ids)
    const syl = info.syllables;
    const sylId = new Map(syl.map((s, i) => [s, i]));
    for (const [a, b] of [["lue", "lve"], ["nue", "nve"], ["jv", "ju"], ["qv", "qu"], ["xv", "xu"], ["yv", "yu"]]) {
      sylId.set(a, sylId.get(b));
    }
    const prefix = new Map();
    syl.forEach((s, i) => {
      for (let L = 1; L <= s.length; L++) {
        const p = s.slice(0, L);
        const r = prefix.get(p);
        if (r) r[1] = i + 1; else prefix.set(p, [i, i + 1]);
      }
    });
    for (const [a, b] of [["lue", "lve"], ["nue", "nve"], ["jv", "ju"], ["qv", "qu"], ["xv", "xu"], ["yv", "yu"]]) {
      prefix.set(a, prefix.get(b));
    }

    // characters: readings in order, standalone penalty or -1 (only inside words)
    const charRead = new Map();
    for (const str of charsJSON) {
      const ch = String.fromCodePoint(str.codePointAt(0));
      const list = [];
      let i = ch.length;
      while (i < str.length) {
        let j = i;
        while (str.charCodeAt(j) >= 97 && str.charCodeAt(j) <= 122) j++;
        const s = sylId.get(str.slice(i, j));
        const tone = str.charCodeAt(j) - 48;
        const p = str[j + 1] === "!" ? -1 : SYM[str.charCodeAt(j + 1)] * steps.pen;
        list.push([s, tone, p]);
        i = j + 2;
      }
      charRead.set(ch, list);
    }

    // words: id 0 is the sentence boundary
    const words = [""];
    const uniList = [-info.end.q * steps.uni];
    const specs = [null];
    for (const g of wordsJSON) {
      const items = g.split(" ");
      const lp = -Number(items[0]) * steps.uni;
      for (let k = 1; k < items.length; k++) {
        const it = items[k];
        const c = it.indexOf(":");
        words.push(c < 0 ? it : it.slice(0, c));
        specs.push(c < 0 ? null : it.slice(c + 1));
        uniList.push(lp);
      }
    }
    const V = words.length;
    const uni = Float32Array.from(uniList);
    const wordId = new Map();
    for (let i = 1; i < V; i++) wordId.set(words[i], i);

    // entries = (word, reading); sorted by syllables for prefix search
    const eWord = [], eSyl = [], eTone = [], ePen = [];
    for (let w = 1; w < V; w++) {
      const cs = Array.from(words[w]);
      if (cs.length === 1) {
        for (const [s, t, p] of charRead.get(cs[0]) || []) {
          if (p < 0 || s === undefined) continue;
          eWord.push(w); ePen.push(p);
          eSyl.push(s + 1, 0, 0, 0); eTone.push(t, 0, 0, 0);
        }
        continue;
      }
      const sp = specs[w] ? specs[w].split(",") : ["0".repeat(cs.length)];
      sp.forEach((code, k) => {
        const ss = [0, 0, 0, 0], tt = [0, 0, 0, 0];
        for (let i = 0; i < cs.length; i++) {
          const r = charRead.get(cs[i])[parseInt(code[i], 36)];
          ss[i] = r[0] + 1; tt[i] = r[1];
        }
        eWord.push(w); ePen.push(k ? steps.second : 0);
        eSyl.push(...ss); eTone.push(...tt);
      });
    }
    const n = eWord.length;
    const order = new Int32Array(n);
    const key = (i) => ((eSyl[4 * i] * 512 + eSyl[4 * i + 1]) * 512 + eSyl[4 * i + 2]) * 512 + eSyl[4 * i + 3];
    if (n < 131072) {
      const keys = new Float64Array(n);
      for (let i = 0; i < n; i++) keys[i] = key(i) * 131072 + i;
      keys.sort();
      for (let i = 0; i < n; i++) order[i] = keys[i] % 131072;
    } else {
      const idx = Array.from({ length: n }, (_, i) => i);
      const ks = idx.map(key);
      idx.sort((a, b) => ks[a] - ks[b] || a - b);
      order.set(idx);
    }
    const S = [0, 1, 2, 3].map(() => new Uint16Array(n));
    const T = new Uint8Array(4 * n);
    const EW = new Int32Array(n), EP = new Float32Array(n);
    for (let r = 0; r < n; r++) {
      const i = order[r];
      for (let d = 0; d < 4; d++) { S[d][r] = eSyl[4 * i + d]; T[4 * r + d] = eTone[4 * i + d]; }
      EW[r] = eWord[i]; EP[r] = ePen[i];
    }
    // the usual reading of each word
    const best = new Int32Array(V).fill(-1);
    for (let r = 0; r < n; r++) {
      if (best[EW[r]] < 0 || EP[r] < EP[best[EW[r]]]) best[EW[r]] = r;
    }

    // bigrams: rows of (next word, -ln P), backoff per word
    const NB = info.counts.bigrams;
    const rowStart = new Int32Array(V), rowEnd = new Int32Array(V);
    const alpha = new Float32Array(V);
    const bW = new Int32Array(NB), bQ = new Uint8Array(NB);
    const LP = new Float32Array(91);
    for (let i = 0; i < 91; i++) LP[i] = -i * steps.bi;
    let cnt = 0;
    for (const s of parts) {
      let i = 0, w1 = -1;
      const len = s.length;
      while (i < len) {
        let v = 0, c;
        while ((c = SYM[s.charCodeAt(i++)]) >= 45) v = v * 45 + (c - 45);
        w1 += v * 45 + c + 1;
        alpha[w1] = steps.alpha[0] - SYM[s.charCodeAt(i++)] * steps.alpha[1];
        rowStart[w1] = cnt;
        let w2 = -1;
        while (i < len && s.charCodeAt(i) !== 32) {
          v = 0;
          while ((c = SYM[s.charCodeAt(i++)]) >= 45) v = v * 45 + (c - 45);
          w2 += v * 45 + c + 1;
          bW[cnt] = w2;
          bQ[cnt++] = SYM[s.charCodeAt(i++)];
        }
        rowEnd[w1] = cnt;
        i++;
      }
    }
    return {
      info, syl, sylId, prefix, words, wordId, uni, S, T, EW, EP, n, best,
      rowStart, rowEnd, alpha, bW, bQ, LP, buildMs: Date.now() - t0,
    };
  }

  // ------------------------------------------------------------ model lookups

  /** ln P(w2 | w1) with backoff */
  function lp(w1, w2) {
    const k = findPair(w1, w2);
    return k >= 0 ? M.LP[M.bQ[k]] : M.alpha[w1] + M.uni[w2];
  }

  function findPair(w1, w2) {
    let lo = M.rowStart[w1], hi = M.rowEnd[w1];
    const bW = M.bW;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (bW[mid] < w2) lo = mid + 1; else hi = mid;
    }
    return lo < M.rowEnd[w1] && bW[lo] === w2 ? lo : -1;
  }

  function lowerBound(a, lo, hi, v) {
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (a[mid] < v) lo = mid + 1; else hi = mid;
    }
    return lo;
  }

  // ------------------------------------------------------------ user words

  function setStore(s) {
    store = s;
    try {
      const v = JSON.parse((s && s.getItem(STORE_KEY)) || "null");
      if (v && v.u && v.b) user = v;
    } catch (e) { /* ignore broken data */ }
  }

  function save() {
    const trim = (o) => {
      const ks = Object.keys(o);
      if (ks.length > MAX_USER) {
        ks.sort((a, b) => o[a] - o[b]);
        for (const k of ks.slice(0, ks.length - MAX_USER)) delete o[k];
      }
    };
    trim(user.u); trim(user.b);
    try { if (store) store.setItem(STORE_KEY, JSON.stringify(user)); } catch (e) { /* full or private */ }
  }

  /** Remember a picked sentence or word sequence (array of strings). */
  function learn(seq, prev) {
    const ws = seq.filter((w) => w);
    if (!ws.length) return;
    let p = prev || "";
    for (const w of ws) {
      user.u[w] = Math.min(50, (user.u[w] || 0) + 1);
      user.b[p + " " + w] = Math.min(50, (user.b[p + " " + w] || 0) + 1);
      p = w;
    }
    save();
  }

  function forget() {
    user = { u: {}, b: {} };
    save();
  }

  function userBigrams() {
    // word id -> [[next id, bonus]]
    const out = new Map();
    for (const k in user.b) {
      const sp = k.indexOf(" ");
      const a = sp === 0 ? 0 : M.wordId.get(k.slice(0, sp));
      const b = M.wordId.get(k.slice(sp + 1));
      if (a === undefined || b === undefined) continue;
      if (!out.has(a)) out.set(a, []);
      out.get(a).push([b, C.userB * Math.log1p(user.b[k])]);
    }
    return out;
  }

  // ------------------------------------------------------------ input

  function normalize(q) {
    return String(q).toLowerCase().replace(/u:|ü/g, "v").replace(/[\s\-_.·’‘`]+/g, "'");
  }

  const INITIALS = new Set("b p m f d t n l g k h j q x zh ch sh r z c s y w".split(" "));

  function isLetter(c) { return c >= 97 && c <= 122; }

  function skipSep(s, i) {
    while (s.charCodeAt(i) === 39) i++;
    return i;
  }

  /** Units of typing at each position: full syllables, initials, the half-typed end. */
  function units(s, abbr) {
    const n = s.length;
    const out = new Array(n + 1);
    for (let i = 0; i < n; i++) {
      if (!isLetter(s.charCodeAt(i))) continue;
      const list = [];
      for (let L = 1; L <= 6 && i + L <= n; L++) {
        if (!isLetter(s.charCodeAt(i + L - 1))) break;
        const t = s.slice(i, i + L);
        const pr = M.prefix.get(t);
        if (!pr) break;
        let e = i + L;
        const id = M.sylId.get(t);
        let tone = 0;
        const dc = s.charCodeAt(e);
        if (dc >= 49 && dc <= 53) { tone = dc - 48; e++; }
        const end = skipSep(s, e);
        if (id !== undefined) list.push({ lo: id, hi: id + 1, end, tone, pen: 0, inner: t === "r" });
        // 儿化 typed as a syllable of its own (naer -> 哪儿), as 9-key keyboards allow
        if (t === "er" && (!tone || tone === 2 || tone === 5) && M.sylId.has("r")) {
          const r = M.sylId.get("r");
          list.push({ lo: r, hi: r + 1, end, tone: 0, pen: C.erhua, inner: true });
        }
        if (end === n && !tone) {
          const lo = id !== undefined ? id + 1 : pr[0];
          if (lo < pr[1]) list.push({ lo, hi: pr[1], end, tone: 0, pen: C.part });
        } else if (abbr && (id === undefined || t === "r") && INITIALS.has(t)) {
          const nc = s.charCodeAt(i + L);
          if (tone || !isLetter(nc) || !M.prefix.has(t + s[i + L])) {
            list.push({ lo: pr[0], hi: pr[1], end, tone, pen: C.abbr });
          }
        }
      }
      out[i] = list;
    }
    return out;
  }

  /** Initials are only read as such when the input is not plain full syllables. */
  function needsAbbr(s) {
    const n = s.length;
    const U = units(s, false);
    const reach = new Uint8Array(n + 1);
    const start = skipSep(s, 0);
    reach[start] = 1;
    for (let i = start; i < n; i++) {
      if (!reach[i] || !U[i]) continue;
      for (const u of U[i]) if (!u.pen && !u.inner) reach[u.end] = 1;
    }
    if (reach[n]) return false;
    for (let i = start; i < n; i++) {
      if (reach[i] && M.prefix.has(s.slice(i))) return false;
    }
    return true;
  }

  // ------------------------------------------------------------ lattice

  function lattice(s) {
    const n = s.length;
    const U = units(s, needsAbbr(s));
    const start = skipSep(s, 0);
    const active = new Uint8Array(n + 1);
    active[start] = 1;
    const edges = new Array(n + 1);        // start -> [{j, w, c, k}]
    const ub = C.userU;
    const S = M.S, T = M.T, EW = M.EW, EP = M.EP;
    const tones = [0, 0, 0, 0];

    for (let i = start; i < n; i++) {
      if (!active[i] || !U[i]) continue;
      const best = new Map();              // end * 2^21 + word -> [cost, entry]
      const emit = (j, k, pen) => {
        for (let d = 0; d < 4; d++) if (tones[d] && T[4 * k + d] !== tones[d]) return;
        const w = EW[k];
        const key = j * 2097152 + w;
        let c = EP[k] + pen;
        const old = best.get(key);
        if (!old || c < old[0]) best.set(key, [c, k]);
      };
      const walk = (lo, hi, d, pos, pen) => {
        if (d > 0) {
          if (d === 4) { for (let k = lo; k < hi; k++) emit(pos, k, pen); return; }
          const e = lowerBound(S[d], lo, hi, 1);
          for (let k = lo; k < e; k++) emit(pos, k, pen);
          lo = e;
        }
        if (lo >= hi || pos >= n || !U[pos]) return;
        const Sd = S[d];
        for (const u of U[pos]) {
          if (u.inner && d === 0) continue;
          let a = lowerBound(Sd, lo, hi, u.lo + 1);
          const b = lowerBound(Sd, a, hi, u.hi + 1);
          tones[d] = u.tone;
          while (a < b) {
            const r = lowerBound(Sd, a, b, Sd[a] + 1);
            walk(a, r, d + 1, u.end, pen + u.pen);
            a = r;
          }
          tones[d] = 0;
        }
      };
      walk(0, M.n, 0, i, 0);

      // keep the K most likely words of each span
      const spans = new Map();
      for (const [key, [c, k]] of best) {
        const j = Math.floor(key / 2097152), w = key % 2097152;
        const bonus = user.u[M.words[w]] ? ub * Math.log1p(user.u[M.words[w]]) : 0;
        const e = { j, w, c: c - bonus, k };
        if (!spans.has(j)) spans.set(j, []);
        spans.get(j).push(e);
      }
      const list = [];
      const K = i === start ? C.kFirst : C.k;
      for (const [j, es] of spans) {
        es.sort((x, y) => (M.uni[y.w] - y.c) - (M.uni[x.w] - x.c));
        for (const e of es.slice(0, K)) list.push(e);
        active[j] = 1;
      }
      edges[i] = list;
    }
    return { s, n, start, edges };
  }

  // ------------------------------------------------------------ search

  /**
   * Best sentence and first-word candidates.
   * opts.prev: the word before the input (for text that continues a sentence).
   */
  function decode(text, opts) {
    if (!M) return null;
    opts = opts || {};
    const s = normalize(text);
    if (!/^[a-z1-5']*[a-z][a-z1-5']*$/.test(s) || s.length > 120) return null;
    const t0 = Date.now();
    const L = lattice(s);
    const { n, start, edges } = L;
    const ctx = opts.prev ? M.wordId.get(opts.prev) || 0 : 0;
    const ubi = userBigrams();
    const uni = M.uni, alpha = M.alpha, bW = M.bW, bQ = M.bQ, LP = M.LP;
    const rowStart = M.rowStart, rowEnd = M.rowEnd;

    const next = new Array(n + 1);   // position -> {ids, val, edge, M, Medge}
    const memo = new Array(n + 1);   // position -> Map(word -> [value, edge])
    const all = [];                  // edges by index

    function cont(j, w) {
      let m = memo[j];
      if (!m) m = memo[j] = new Map();
      const hit = m.get(w);
      if (hit) return hit;
      let res;
      if (j === n) {
        let v = C.end * lp(w, 0);
        const ux = ubi.get(w);
        if (ux) for (const [b, bonus] of ux) if (b === 0) v += C.end * bonus;
        res = [v, -1];
      } else {
        const nx = next[j];
        if (!nx) {
          res = [-Infinity, -1];
        } else {
          let best = alpha[w] + nx.M, arg = nx.Medge;
          const a = rowStart[w], b = rowEnd[w];
          const ids = nx.ids, nl = ids.length;
          if (b > a) {
            if (b - a <= nl * 4) {
              // walk both sorted lists
              let p = a, q = 0;
              while (p < b && q < nl) {
                const x = bW[p], y = ids[q];
                if (x < y) p++;
                else if (x > y) q++;
                else {
                  const v = LP[bQ[p]] + nx.val[q];
                  if (v > best) { best = v; arg = nx.edge[q]; }
                  p++; q++;
                }
              }
            } else {
              let lo = a;
              for (let q = 0; q < nl; q++) {
                const y = ids[q];
                let hi = b;
                while (lo < hi) {
                  const mid = (lo + hi) >> 1;
                  if (bW[mid] < y) lo = mid + 1; else hi = mid;
                }
                if (lo >= b) break;
                if (bW[lo] === y) {
                  const v = LP[bQ[lo]] + nx.val[q];
                  if (v > best) { best = v; arg = nx.edge[q]; }
                }
              }
            }
          }
          const ux = ubi.get(w);
          if (ux) {
            for (const [y, bonus] of ux) {
              const q = lowerBound(ids, 0, nl, y);
              if (q < nl && ids[q] === y) {
                const v = lp(w, y) + bonus + nx.val[q];
                if (v > best) { best = v; arg = nx.edge[q]; }
              }
            }
          }
          res = [best, arg];
        }
      }
      m.set(w, res);
      return res;
    }

    for (let i = n - 1; i >= start; i--) {
      const es = edges[i];
      if (!es || !es.length) continue;
      const byWord = new Map();
      for (const e of es) {
        const v = -e.c + cont(e.j, e.w)[0];
        if (v === -Infinity) continue;
        e.B = v;
        e.idx = all.length;
        all.push(e);
        const old = byWord.get(e.w);
        if (!old || v > old.B) byWord.set(e.w, e);
      }
      if (!byWord.size) continue;
      const ws = Array.from(byWord.keys()).sort((x, y) => x - y);
      const ids = Int32Array.from(ws);
      const val = new Float64Array(ws.length), edge = new Int32Array(ws.length);
      let Mv = -Infinity, Me = -1;
      ws.forEach((w, q) => {
        const e = byWord.get(w);
        val[q] = e.B; edge[q] = e.idx;
        const v = uni[w] + e.B;
        if (v > Mv) { Mv = v; Me = e.idx; }
      });
      next[i] = { ids, val, edge, M: Mv, Medge: Me };
    }

    const nx0 = next[start];
    if (!nx0) return { input: s, words: [], first: [], ms: Date.now() - t0 };

    const path = (e0) => {
      const out = [];
      let e = all[e0];
      while (e) {
        out.push(piece(e));
        if (e.j === n) break;
        e = all[cont(e.j, e.w)[1]];
      }
      return out;
    };
    const piece = (e) => ({ w: M.words[e.w], py: reading(e.k), end: e.j });

    // first words, ranked by the best sentence they start
    const first = [];
    for (let q = 0; q < nx0.ids.length; q++) {
      const w = nx0.ids[q];
      let v = lp(ctx, w) + nx0.val[q];
      const ux = ubi.get(ctx);
      if (ux) for (const [b, bonus] of ux) if (b === w) v += bonus;
      first.push({ q, score: v });
    }
    first.sort((a, b) => b.score - a.score);
    const top = first[0];
    const words = path(nx0.edge[top.q]);
    const cands = first.slice(0, opts.limit || 40).map((f) => {
      const e = all[nx0.edge[f.q]];
      return { w: M.words[e.w], py: reading(e.k), end: e.j, score: f.score };
    });
    const alts = first.slice(1, opts.alternatives || 3).map((f) => path(nx0.edge[f.q]).map((p) => p.w).join(""));
    return { input: s, words, sentence: words.map((p) => p.w).join(""), first: cands, alts, score: top.score, ms: Date.now() - t0 };
  }

  /** Chinese text split into words, the most frequent split; each with its usual reading. */
  function segment(text) {
    const cs = Array.from(String(text));
    if (!M) return cs.length ? [{ w: cs.join(""), py: "" }] : [];
    const n = cs.length;
    const cost = new Float64Array(n + 1).fill(Infinity);
    const from = new Int32Array(n + 1);
    cost[0] = 0;
    for (let i = 0; i < n; i++) {
      for (let L = 1; L <= 4 && i + L <= n; L++) {
        const w = M.wordId.get(cs.slice(i, i + L).join(""));
        if (w === undefined && L > 1) continue;
        const c = cost[i] + (w === undefined ? 25 : -M.uni[w]);
        if (c < cost[i + L]) { cost[i + L] = c; from[i + L] = i; }
      }
    }
    const out = [];
    for (let j = n; j > 0; j = from[j]) {
      const w = cs.slice(from[j], j).join("");
      const id = M.wordId.get(w);
      out.push({ w, py: id !== undefined && M.best[id] >= 0 ? reading(M.best[id]) : "" });
    }
    return out.reverse();
  }

  function reading(k) {
    const out = [];
    for (let d = 0; d < 4; d++) {
      const s = M.S[d][k];
      if (!s) break;
      out.push(M.syl[s - 1] + M.T[4 * k + d]);
    }
    return out.join(" ");
  }

  // ------------------------------------------------------------ pinyin with tone marks

  const MARKS = { a: "āáǎà", e: "ēéěè", i: "īíǐì", o: "ōóǒò", u: "ūúǔù", v: "ǖǘǚǜ" };

  function mark(numbered) {
    return numbered.split(" ").map((x) => {
      const m = /^([a-z]+)([1-5])$/.exec(x);
      if (!m) return x;
      let body = m[1];
      const tone = +m[2];
      if (body === "r") return "r";
      let i;
      if (body.includes("a")) i = body.indexOf("a");
      else if (body.includes("e")) i = body.indexOf("e");
      else if (body.includes("ou")) i = body.indexOf("o");
      else {
        i = -1;
        for (let k = 0; k < body.length; k++) if ("iouv".includes(body[k])) i = k;
      }
      if (tone < 5 && i >= 0) body = body.slice(0, i) + MARKS[body[i]][tone - 1] + body.slice(i + 1);
      return body.replace(/v/g, "ü");
    }).join(" ");
  }

  root.HanziIME = {
    load, decode, learn, forget, setStore, normalize, mark, segment, config: C,
    get ready() { return !!M; },
    get model() { return M; },
    has(word) { return !!M && M.wordId.has(word); },
  };
})(typeof self !== "undefined" ? self : globalThis);
