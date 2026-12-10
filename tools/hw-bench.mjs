// Handwriting lookup benchmark.
//
//   node tools/hw-bench.mjs [--engine tools/hw-engine-hanzilookup.mjs] [--chars 300] [--samples 2]
//                           [--seed 1] [--tweaks] [--md out.md] [--json out.json]
//   node tools/hw-bench.mjs --engine tools/hw-engine-site.mjs [--model]   what the pad does now
//
// Makes synthetic "drawn" characters from the stroke medians the site already has
// (data/strokes/<hex>.json, Make Me a Hanzi), with learner-like noise and mistakes,
// runs them through an engine and reports top-1 / top-5 / top-10 per kind of drawing.
// An engine is a module with load(root, options) -> { name, match(strokes, limit), subset?(chars) };
// see tools/hw-engine-hanzilookup.mjs. With --tweaks it also tries cheap changes around the
// engine (no app change) and reports what each one gains.
//
// Caveat: mmah.json (the matcher's data) and the medians both come from Make Me a Hanzi,
// so clean drawings are easier than real ones; the noise and mistakes are what is measured.
import { readFileSync, writeFileSync, existsSync, readdirSync } from "node:fs";
import { join, dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const args = Object.fromEntries(process.argv.slice(2).reduce((a, x, i, all) => {
  if (x.startsWith("--")) a.push([x.slice(2), all[i + 1] && !all[i + 1].startsWith("--") ? all[i + 1] : true]);
  return a;
}, []));
const N_CHARS = +(args.chars || 300);
const SAMPLES = +(args.samples || 2);
const SEED = +(args.seed || 1);
const DEPTH = 50; // how deep we ask the engine, so re-ranking has something to work with
const enginePath = resolve(args.engine || join(root, "tools/hw-engine-hanzilookup.mjs"));

// ---------- seeded random ----------
export function rng(seed) {
  let s = seed >>> 0 || 1;
  const next = () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; };
  next.range = (a, b) => a + (b - a) * next();
  next.int = (a, b) => Math.floor(next.range(a, b + 1));
  next.gauss = () => { let u = 0, v = 0; while (!u) u = next(); while (!v) v = next(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); };
  return next;
}
const hashStr = (str) => [...str].reduce((h, c) => Math.imul(h ^ c.codePointAt(0), 16777619) >>> 0, 2166136261);

// ---------- data ----------
const strokeFile = (ch) => join(root, "data/strokes", ch.codePointAt(0).toString(16) + ".json");
// medians are in a 1024 box with y going up from a baseline at 900 (HanziWriter's frame)
const medians = (ch) => JSON.parse(readFileSync(strokeFile(ch), "utf8")).medians.map((s) => s.map(([x, y]) => [x / 4, (900 - y) / 4]));

function hskLevels() {
  const level = new Map();
  for (const f of readdirSafe(join(root, "data/hsk"))) {
    const n = +f.split("-")[0];
    for (const row of JSON.parse(readFileSync(join(root, "data/hsk", f), "utf8")))
      for (const ch of row[0]) if (/\p{Script=Han}/u.test(ch) && !(level.get(ch) <= n)) level.set(ch, n);
  }
  return level;
}
function readdirSafe(dir) { return existsSync(dir) ? readdirSync(dir).filter((f) => /^\d+-/.test(f) && f.endsWith(".json")).sort() : []; }

function sample(list, n, seed) {
  const r = rng(seed), a = [...list];
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a.slice(0, n);
}

// ---------- geometry ----------
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const pathLen = (s) => s.reduce((t, p, i) => t + (i ? dist(s[i - 1], p) : 0), 0);
function resample(s, step = 2) {
  const out = [s[0]];
  let carry = 0;
  for (let i = 1; i < s.length; i++) {
    const [a, b] = [s[i - 1], s[i]], d = dist(a, b);
    let t = step - carry;
    while (t <= d) { out.push([a[0] + (b[0] - a[0]) * t / d, a[1] + (b[1] - a[1]) * t / d]); t += step; }
    carry = d - (t - step);
  }
  const last = s[s.length - 1];
  if (dist(out[out.length - 1], last) > 0.5) out.push(last);
  return out;
}
// the sharpest corner of a stroke: index and turning angle in degrees
function corner(s) {
  const r = resample(s, 4);
  let best = { i: -1, angle: 0 };
  for (let i = 2; i < r.length - 2; i++) {
    const a = Math.atan2(r[i][1] - r[i - 2][1], r[i][0] - r[i - 2][0]);
    const b = Math.atan2(r[i + 2][1] - r[i][1], r[i + 2][0] - r[i][0]);
    let d = Math.abs(a - b) * 180 / Math.PI; if (d > 180) d = 360 - d;
    if (d > best.angle) best = { i, angle: d, pts: r };
  }
  return best;
}

// ---------- mistakes (on the clean medians, before noise) ----------
export const VARIANTS = {
  correct: (st) => st,
  swap1: (st, r) => { // two neighbouring strokes in the wrong order
    if (st.length < 2) return null;
    const i = r.int(0, st.length - 2), a = [...st]; [a[i], a[i + 1]] = [a[i + 1], a[i]]; return a;
  },
  swap2: (st, r) => { // two such swaps
    if (st.length < 4) return null;
    const a = [...st], i = r.int(0, st.length - 4), j = r.int(i + 2, st.length - 2);
    [a[i], a[i + 1]] = [a[i + 1], a[i]]; [a[j], a[j + 1]] = [a[j + 1], a[j]]; return a;
  },
  join: (st) => { // two strokes drawn without lifting the pen (口 in 2 strokes, 横 + 折 as one)
    if (st.length < 2) return null;
    let bi = 0, bd = Infinity;
    for (let i = 0; i < st.length - 1; i++) { const d = dist(st[i][st[i].length - 1], st[i + 1][0]); if (d < bd) { bd = d; bi = i; } }
    return [...st.slice(0, bi), [...st[bi], ...st[bi + 1]], ...st.slice(bi + 2)];
  },
  split: (st) => { // a turning stroke (横折, 竖弯钩 …) drawn as two
    let bi = -1, bc = null;
    st.forEach((s, i) => { const c = corner(s); if (c.angle >= 70 && (!bc || c.angle > bc.angle)) { bi = i; bc = c; } });
    if (bi < 0) return null;
    const p = bc.pts;
    return [...st.slice(0, bi), p.slice(0, bc.i + 1), p.slice(bc.i), ...st.slice(bi + 1)];
  },
  missing: (st, r) => { // one stroke forgotten
    if (st.length < 2) return null;
    const i = r.int(0, st.length - 1); return st.filter((_, k) => k !== i);
  },
  extra: (st, r) => { // one small stray stroke
    const all = st.flat(), xs = all.map((p) => p[0]), ys = all.map((p) => p[1]);
    const x = r.range(Math.min(...xs), Math.max(...xs)), y = r.range(Math.min(...ys), Math.max(...ys));
    const len = r.range(6, 14), ang = r.range(0, 2 * Math.PI);
    const extra = [[x, y], [x + len * Math.cos(ang), y + len * Math.sin(ang)]];
    const a = [...st]; a.splice(r.int(0, st.length), 0, extra); return a;
  },
};

// ---------- fair set: so a matcher built from the same strokes cannot just recognise its own templates ----------
// the whole character goes through a smooth random warp, each stroke is rebuilt from a few jittered
// control points (corners kept, everything else re-drawn as a curve), then turned, stretched and moved on its own
function catmull(pts, step = 2) {
  const out = [];
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[Math.max(0, i - 1)], p1 = pts[i], p2 = pts[i + 1], p3 = pts[Math.min(pts.length - 1, i + 2)];
    const n = Math.max(2, Math.ceil(dist(p1, p2) / step));
    for (let k = 0; k < n; k++) {
      const t = k / n, t2 = t * t, t3 = t2 * t;
      out.push([0, 1].map((j) => 0.5 * (2 * p1[j] + (-p0[j] + p2[j]) * t + (2 * p0[j] - 5 * p1[j] + 4 * p2[j] - p3[j]) * t2 + (-p0[j] + 3 * p1[j] - 3 * p2[j] + p3[j]) * t3)));
    }
  }
  out.push(pts[pts.length - 1]);
  return out;
}
export function distort(st, r) {
  const all = st.flat(), xs = all.map((p) => p[0]), ys = all.map((p) => p[1]);
  const S = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys), 30);
  const waves = [0, 1].map(() => Array.from({ length: 3 }, () => ({ a: r.range(-1, 1), fx: r.range(-1.5, 1.5) * 2 * Math.PI / S, fy: r.range(-1.5, 1.5) * 2 * Math.PI / S, ph: r.range(0, 7) })));
  const A = 0.045 * S;
  const warp = ([x, y]) => [0, 1].map((j) => [x, y][j] + A * waves[j].reduce((t, w) => t + w.a * Math.sin(w.fx * x + w.fy * y + w.ph), 0) / 1.5);
  return st.map((stroke) => {
    const rs = resample(stroke, 2);
    if (rs.length < 3) return rs.map(warp);
    // control points: both ends, sharp corners, and 1-3 points between
    const idx = new Set([0, rs.length - 1]);
    for (let i = 2; i < rs.length - 2; i++) {
      const a = Math.atan2(rs[i][1] - rs[i - 2][1], rs[i][0] - rs[i - 2][0]), b = Math.atan2(rs[i + 2][1] - rs[i][1], rs[i + 2][0] - rs[i][0]);
      let d = Math.abs(a - b) * 180 / Math.PI; if (d > 180) d = 360 - d;
      if (d > 50 && ![...idx].some((j) => Math.abs(j - i) < 4)) idx.add(i);
    }
    const extra = r.int(1, 3);
    for (let k = 1; k <= extra; k++) idx.add(Math.round((rs.length - 1) * k / (extra + 1)));
    let ctrl = [...idx].sort((a, b) => a - b).map((i) => rs[i]).map(([x, y]) => [x + r.gauss() * 0.025 * S, y + r.gauss() * 0.025 * S]);
    let p = catmull(ctrl).map(warp);
    const mx = p.reduce((t, q) => t + q[0], 0) / p.length, my = p.reduce((t, q) => t + q[1], 0) / p.length;
    const th = r.range(-7, 7) * Math.PI / 180, sc = r.range(0.85, 1.15), sx = r.gauss() * 0.03 * S, sy = r.gauss() * 0.03 * S;
    return p.map(([x, y]) => { const u = (x - mx) * sc, v = (y - my) * sc; return [mx + u * Math.cos(th) - v * Math.sin(th) + sx, my + u * Math.sin(th) + v * Math.cos(th) + sy]; });
  });
}
const FAIR = Boolean(args.fair);
const prep = (st, r) => (FAIR ? distort(st, r) : st);

// ---------- learner noise ----------
export const NOISE = {
  // step: units the finger moves between two pointermove events (60–120 Hz, a stroke takes ~0.2–0.5 s)
  normal: { scale: [0.62, 0.95], aspect: 0.12, slant: 0.12, rot: 4, shift: 4, sscale: 0.08, wobble: 1.8, jitter: 0.6, ends: 0.1, hook: 0.2, step: [3, 8] },
  loose: { scale: [0.5, 0.98], aspect: 0.22, slant: 0.22, rot: 8, shift: 10, sscale: 0.18, wobble: 4, jitter: 1, ends: 0.2, hook: 0.35, step: [3, 8] },
  // drawn slowly, or with a mouse: almost every pixel becomes a point
  slow: { scale: [0.62, 0.95], aspect: 0.12, slant: 0.12, rot: 4, shift: 4, sscale: 0.08, wobble: 1.8, jitter: 0.6, ends: 0.1, hook: 0.2, step: [1, 1.5] },
};
export function draw(st, r, n) {
  const all = st.flat(), xs = all.map((p) => p[0]), ys = all.map((p) => p[1]);
  const cx = (Math.min(...xs) + Math.max(...xs)) / 2, cy = (Math.min(...ys) + Math.max(...ys)) / 2;
  const size = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys), 30);
  const s = r.range(...n.scale) * 256 / size * (size / 230); // most characters fill ~230 of 256 in the medians
  const ax = 1 + r.range(-n.aspect, n.aspect), k = r.range(-n.slant, n.slant), th = r.range(-n.rot, n.rot) * Math.PI / 180;
  const room = Math.max(0, 128 - size * s / 2 - 6);
  const ox = 128 + r.range(-room, room) * 0.6, oy = 128 + r.range(-room, room) * 0.6;
  const g = ([x, y]) => {
    let u = (x - cx) * s * ax, v = (y - cy) * s;
    u += k * v;
    return [ox + u * Math.cos(th) - v * Math.sin(th), oy + u * Math.sin(th) + v * Math.cos(th)];
  };
  return st.map((stroke) => {
    let p = stroke.map(g);
    // the stroke as a whole a little off and a little the wrong size
    const sx = r.gauss() * n.shift / 2, sy = r.gauss() * n.shift / 2, ss = 1 + r.range(-n.sscale, n.sscale);
    const mx = p.reduce((t, q) => t + q[0], 0) / p.length, my = p.reduce((t, q) => t + q[1], 0) / p.length;
    p = p.map(([x, y]) => [mx + (x - mx) * ss + sx, my + (y - my) * ss + sy]);
    // sloppy ends: overshoot or stop short, sometimes a little hook
    if (p.length >= 2) {
      const L = pathLen(p);
      const endFix = (pts) => {
        const e = r.range(-n.ends, n.ends) * L, [a, b] = [pts[pts.length - 2], pts[pts.length - 1]], d = dist(a, b) || 1;
        if (e > 0) pts.push([b[0] + (b[0] - a[0]) / d * e, b[1] + (b[1] - a[1]) / d * e]);
        else if (e < 0 && pathLen(pts) + e > 6) { const rs = resample(pts, 1); pts = rs.slice(0, Math.max(2, rs.length + Math.round(e))); }
        return pts;
      };
      p = endFix(p); p = endFix(p.reverse()).reverse();
      if (r() < n.hook) { const b = p[p.length - 1], ang = r.range(0, 2 * Math.PI), l = r.range(3, 8); p.push([b[0] + l * Math.cos(ang), b[1] + l * Math.sin(ang)]); }
    }
    // a hand is not a ruler: slow wobble plus small jitter, sampled like pointer events
    // handwriting.js keeps one point per pointermove event (not the coalesced ones), so the gap
    // between points is how far the finger moves in one event: a few units in the 256 box
    const rs = resample(p, 1), f1 = r.range(0.5, 2), f2 = r.range(2, 5), ph1 = r.range(0, 7), ph2 = r.range(0, 7);
    const gap = r.range(...n.step), keep = [0];
    for (let i = 1, next = gap * r.range(0.7, 1.3); i < rs.length; i++) if (i >= next) { keep.push(i); next = i + gap * r.range(0.7, 1.3); }
    if (keep[keep.length - 1] !== rs.length - 1) keep.push(rs.length - 1);
    const out = [];
    keep.forEach((i) => {
      const [x, y] = rs[i];
      const t = i / Math.max(1, rs.length - 1);
      const w = n.wobble * (0.7 * Math.sin(2 * Math.PI * f1 * t + ph1) + 0.3 * Math.sin(2 * Math.PI * f2 * t + ph2));
      const a = rs[Math.min(i + 1, rs.length - 1)], b = rs[Math.max(i - 1, 0)], d = dist(a, b) || 1;
      const nx = -(a[1] - b[1]) / d, ny = (a[0] - b[0]) / d;
      // what handwriting.js gives the matcher: whole numbers in the 256 box, no repeats
      const q = [Math.round(Math.max(0, Math.min(255, x + nx * w + r.gauss() * n.jitter))), Math.round(Math.max(0, Math.min(255, y + ny * w + r.gauss() * n.jitter)))];
      const last = out[out.length - 1];
      if (!last || last[0] !== q[0] || last[1] !== q[1]) out.push(q);
    });
    if (out.length === 1) out.push([out[0][0] + 2, out[0][1] + 2]); // a tap, as handwriting.js does
    return out;
  });
}

// ---------- tweaks: built around any engine, the app is not changed ----------
function mergeMax(lists) {
  const best = new Map();
  for (const list of lists) for (const m of list) if (!best.has(m.ch) || best.get(m.ch) < m.score) best.set(m.ch, m.score);
  return [...best].map(([ch, score]) => ({ ch, score })).sort((a, b) => b.score - a.score);
}
// the drawing with the closest two strokes joined (n-1) and the sharpest turning stroke split (n+1)
function strokeCountAlternatives(drawn) {
  const alts = [];
  if (drawn.length >= 2) alts.push(VARIANTS.join(drawn));
  const sp = VARIANTS.split(drawn); if (sp) alts.push(sp.map((s) => s.map(([x, y]) => [Math.round(x), Math.round(y)])));
  if (drawn.length >= 2) { // without its shortest stroke (a stray mark)
    let si = 0; drawn.forEach((s, i) => { if (pathLen(s) < pathLen(drawn[si])) si = i; });
    alts.push(drawn.filter((_, i) => i !== si));
  }
  return alts;
}
// keep a point only once the pen is `min` units away from the last kept one (ends always kept):
// pixel steps from slow drawing otherwise read as many tiny turns
export function thin(drawn, min = 5) {
  return drawn.map((s) => {
    const out = [s[0]];
    for (let i = 1; i < s.length - 1; i++) if (dist(s[i], out[out.length - 1]) >= min) out.push(s[i]);
    const end = s[s.length - 1];
    if (dist(end, out[out.length - 1]) < min / 2 && out.length > 1) out.pop();
    out.push(end);
    return out;
  });
}
const TWEAKS = {
  baseline: (eng, drawn) => eng.match(drawn, DEPTH),
  // E: thin the points before matching
  thinPoints: (eng, drawn) => eng.match(thin(drawn), DEPTH),
  // A: a looser matcher (wider stroke-count window), an option the engine already has
  looser: (eng, drawn, ctx) => ctx.loose.match(drawn, DEPTH),
  // B: also look the drawing up as n-1 and n+1 strokes (and without a stray mark), keep each character's best score
  strokeCount: (eng, drawn) => mergeMax([eng.match(drawn, DEPTH), ...strokeCountAlternatives(drawn).map((d) => eng.match(d, DEPTH))]),
  // C: order-tolerant second pass: every neighbour swap of the drawing, scored on the first pass's 50 best
  orderFree: (eng, drawn) => {
    const first = eng.match(drawn, DEPTH);
    if (!eng.subset || drawn.length < 2) return first;
    const sub = eng.subset(first.map((m) => m.ch));
    const lists = [first];
    for (let i = 0; i < drawn.length - 1; i++) { const a = [...drawn]; [a[i], a[i + 1]] = [a[i + 1], a[i]]; lists.push(sub.match(a, DEPTH)); }
    sub.free();
    return mergeMax(lists);
  },
  // D: re-rank the list so common (low HSK level) characters move up a few places
  hskRerank: (eng, drawn, ctx) => rerank(eng.match(drawn, DEPTH), ctx.level),
  // E + B + C + D together
  combined: (eng, drawn, ctx) => {
    drawn = thin(drawn);
    const first = mergeMax([eng.match(drawn, DEPTH), ...strokeCountAlternatives(drawn).map((d) => eng.match(d, DEPTH))]).slice(0, DEPTH);
    let list = first;
    if (eng.subset && drawn.length >= 2) {
      const sub = eng.subset(first.map((m) => m.ch)), lists = [first];
      for (let i = 0; i < drawn.length - 1; i++) { const a = [...drawn]; [a[i], a[i + 1]] = [a[i + 1], a[i]]; lists.push(sub.match(a, DEPTH)); }
      sub.free();
      list = mergeMax(lists);
    }
    return rerank(list, ctx.level);
  },
};
const HSK_BONUS = { 1: 3, 2: 3, 3: 2, 4: 2, 5: 1, 6: 1 };
function rerank(list, level) {
  return list.map((m, i) => ({ ...m, key: i - (HSK_BONUS[level.get(m.ch)] || 0) - (i === 0 ? 0.5 : 0) }))
    .sort((a, b) => a.key - b.key);
}

// ---------- run ----------
const rankOf = (list, ch) => { const i = list.findIndex((m) => m.ch === ch); return i < 0 ? Infinity : i + 1; };
function tally(ranks) {
  const n = ranks.length, at = (k) => ranks.filter((x) => x <= k).length / (n || 1);
  return { n, top1: at(1), top5: at(5), top10: at(10) };
}
const pct = (x) => (100 * x).toFixed(1);

async function main() {
  const t0 = Date.now();
  const { load } = await import(pathToFileURL(enginePath).href);
  // an engine that throws (HanziLookupJS does past 64 sub-strokes) shows nothing on the site: count it as a miss
  const crashes = { n: 0 };
  const safe = (e) => {
    const m = e.match.bind(e);
    const miss = () => { crashes.n++; return []; };
    e.match = (s, limit) => {
      try { const r = m(s, limit); return r && r.then ? r.catch(miss) : r; } catch { return miss(); }
    };
    if (e.subset) { const sub = e.subset.bind(e); e.subset = (list) => safe(sub(list)); }
    return e;
  };
  const eng = safe(await load(root, { model: Boolean(args.model) }));
  const level = hskLevels();
  const known = new Set(eng.chars || []);
  const usable = (ch) => existsSync(strokeFile(ch)) && (!known.size || known.has(ch));
  const pool = [...level].filter(([ch, n]) => n <= 3 && usable(ch)).map(([ch]) => ch).sort();
  let chars = sample(pool, N_CHARS, SEED);
  if (!chars.includes("我") && pool.includes("我")) chars[chars.length - 1] = "我";
  const ctx = { level, loose: args.tweaks ? safe(load(root, { looseness: 0.25 })) : null };
  const tweakNames = args.tweaks ? Object.keys(TWEAKS) : ["baseline"];

  // ranks[tweak][variant] = [rank, ...]; per character misses for the worst list
  const ranks = Object.fromEntries(tweakNames.map((t) => [t, Object.fromEntries(Object.keys(VARIANTS).map((v) => [v, []]))]));
  const perChar = new Map(), confused = new Map(), time = Object.fromEntries(tweakNames.map((t) => [t, 0]));
  for (const ch of chars) {
    const st = medians(ch);
    for (const [v, make] of Object.entries(VARIANTS)) {
      for (let k = 0; k < SAMPLES; k++) {
        const r = rng(hashStr(`${ch}|${v}|${k}|${SEED}`));
        const changed = make(prep(st, r), r);
        if (!changed) continue;
        const drawn = draw(changed, r, NOISE.normal);
        for (const t of tweakNames) {
          const s = performance.now();
          const list = await TWEAKS[t](eng, drawn, ctx);
          time[t] += performance.now() - s;
          const rk = rankOf(list, ch);
          ranks[t][v].push(rk);
          if (t === "baseline") {
            const c = perChar.get(ch) || { miss: 0, n: 0, byVariant: {} };
            c.n++; if (rk > 10) { c.miss++; c.byVariant[v] = (c.byVariant[v] || 0) + 1; }
            perChar.set(ch, c);
            if (rk !== 1 && list[0]) { const m = confused.get(ch) || {}; m[list[0].ch] = (m[list[0].ch] || 0) + 1; confused.set(ch, m); }
          }
        }
      }
    }
  }

  // the user case: 我 drawn loosely, correct order
  const wo = {};
  for (const t of tweakNames) wo[t] = [];
  const woStrokes = medians("我");
  for (let k = 0; k < 40; k++) {
    const rw = rng(hashStr(`我|loose|${k}|${SEED}`)), drawn = draw(prep(woStrokes, rw), rw, NOISE.loose);
    for (const t of tweakNames) wo[t].push(rankOf(await TWEAKS[t](eng, drawn, ctx), "我"));
  }

  // drawn slowly (or with a mouse): correct order, one drawing per character
  const slow = Object.fromEntries(tweakNames.map((t) => [t, []]));
  let slowCrash = 0;
  for (const ch of chars) {
    const rs = rng(hashStr(`${ch}|slow|${SEED}`)), drawn = draw(prep(medians(ch), rs), rs, NOISE.slow);
    for (const t of tweakNames) {
      const c0 = crashes.n;
      slow[t].push(rankOf(await TWEAKS[t](eng, drawn, ctx), ch));
      if (t === "baseline" && crashes.n > c0) slowCrash++;
    }
  }
  const woSlow = Object.fromEntries(tweakNames.map((t) => [t, []]));
  for (let k = 0; k < 40; k++) {
    const rw = rng(hashStr(`我|slowloose|${k}|${SEED}`)), drawn = draw(prep(woStrokes, rw), rw, { ...NOISE.loose, step: NOISE.slow.step });
    for (const t of tweakNames) woSlow[t].push(rankOf(await TWEAKS[t](eng, drawn, ctx), "我"));
  }

  // control: characters outside HSK, to see what re-ranking by HSK costs them
  let control = null;
  if (args.tweaks && eng.chars) {
    const outside = eng.chars.filter((ch) => !level.has(ch) && /\p{Script=Han}/u.test(ch) && usable(ch)).sort();
    const cs = sample(outside, 150, SEED + 7);
    control = Object.fromEntries(tweakNames.map((t) => [t, []]));
    for (const ch of cs) {
      const st = medians(ch);
      for (const v of ["correct", "swap1", "missing"]) {
        const r = rng(hashStr(`${ch}|ctl|${v}|${SEED}`));
        const changed = VARIANTS[v](prep(st, r), r); if (!changed) continue;
        const drawn = draw(changed, r, NOISE.normal);
        for (const t of tweakNames) control[t].push(rankOf(await TWEAKS[t](eng, drawn, ctx), ch));
      }
    }
  }

  // ---------- report ----------
  const L = [];
  L.push(`# Handwriting benchmark`, ``);
  L.push(`Engine: ${eng.name}.${FAIR ? " Fair set: every drawing warped and its strokes re-drawn first (see distort())." : ""} ${chars.length} characters from HSK 1–3 (seeded sample, seed ${SEED}), ${SAMPLES} drawings per kind, ${((Date.now() - t0) / 1000).toFixed(0)} s.`, ``);
  L.push(`## Current engine (as the site calls it)`, ``, `| Drawing | n | Top-1 | Top-5 | Top-10 |`, `|---|---:|---:|---:|---:|`);
  const allBase = [];
  for (const [v, list] of Object.entries(ranks.baseline)) { const s = tally(list); allBase.push(...list); L.push(`| ${v} | ${s.n} | ${pct(s.top1)}% | ${pct(s.top5)}% | ${pct(s.top10)}% |`); }
  const sb = tally(allBase); L.push(`| **all** | ${sb.n} | ${pct(sb.top1)}% | ${pct(sb.top5)}% | ${pct(sb.top10)}% |`, ``);
  const wb = tally(wo.baseline);
  L.push(`## 我 drawn loosely (40 drawings, correct order)`, ``, `Top-1 ${pct(wb.top1)}%, top-5 ${pct(wb.top5)}%, top-10 ${pct(wb.top10)}%. Ranks: ${wo.baseline.map((x) => (x === Infinity ? "–" : x)).join(" ")}`, ``);
  const sl = tally(slow.baseline), wsl = tally(woSlow.baseline);
  L.push(`## Drawn slowly or with a mouse (a point every 1–1.5 units, correct order)`, ``,
    `All ${sl.n} characters: top-1 ${pct(sl.top1)}%, top-5 ${pct(sl.top5)}%, top-10 ${pct(sl.top10)}%; the matcher threw (too many sub-strokes, nothing shown) on ${slowCrash}.`,
    `我 loosely and slowly (40): top-10 ${pct(wsl.top10)}%. Ranks: ${woSlow.baseline.map((x) => (x === Infinity ? "–" : x)).join(" ")}`, ``);
  if (args.tweaks) {
    L.push(`## Tweaks around the engine (no app change)`, ``, `| Tweak | Top-1 | Top-5 | Top-10 | Top-10 gain | 我 loose top-10 | Slow top-10 | 我 slow top-10 | non-HSK top-1 | non-HSK top-10 | ms per lookup |`, `|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|`);
    const lookups = allBase.length;
    const sign = (x) => (x >= 0 ? "+" : "") + pct(x);
    for (const t of tweakNames) {
      const all = Object.values(ranks[t]).flat(), s = tally(all), w = tally(wo[t]), c = control ? tally(control[t]) : null;
      L.push(`| ${t} | ${pct(s.top1)}% | ${pct(s.top5)}% | ${pct(s.top10)}% | ${t === "baseline" ? "" : sign(s.top10 - sb.top10)} | ${pct(w.top10)}% | ${pct(tally(slow[t]).top10)}% | ${pct(tally(woSlow[t]).top10)}% | ${c ? pct(c.top1) + "%" : ""} | ${c ? pct(c.top10) + "%" : ""} | ${(time[t] / lookups).toFixed(0)} |`);
    }
    L.push(``, `### Top-10 per drawing kind`, ``, `| Tweak | ${Object.keys(VARIANTS).join(" | ")} |`, `|---|${Object.keys(VARIANTS).map(() => "---:").join("|")}|`);
    for (const t of tweakNames) L.push(`| ${t} | ${Object.keys(VARIANTS).map((v) => pct(tally(ranks[t][v]).top10) + "%").join(" | ")} |`);
    L.push(``, `### Top-1 per drawing kind`, ``, `| Tweak | ${Object.keys(VARIANTS).join(" | ")} |`, `|---|${Object.keys(VARIANTS).map(() => "---:").join("|")}|`);
    for (const t of tweakNames) L.push(`| ${t} | ${Object.keys(VARIANTS).map((v) => pct(tally(ranks[t][v]).top1) + "%").join(" | ")} |`);
    L.push(``);
  }
  const worst = [...perChar].filter(([, c]) => c.miss).sort((a, b) => b[1].miss / b[1].n - a[1].miss / a[1].n || b[1].miss - a[1].miss).slice(0, 25);
  L.push(`## Worst characters (current engine, missed from the top 10)`, ``, `| Char | Strokes | Missed | Kinds missed | Most often shown first |`, `|---|---:|---:|---|---|`);
  for (const [ch, c] of worst) {
    const conf = Object.entries(confused.get(ch) || {}).sort((a, b) => b[1] - a[1])[0];
    L.push(`| ${ch} | ${medians(ch).length} | ${c.miss}/${c.n} | ${Object.entries(c.byVariant).map(([v, n]) => `${v} ${n}`).join(", ")} | ${conf ? conf[0] : ""} |`);
  }
  const md = L.join("\n") + "\n";
  process.stdout.write(md);
  if (args.md) writeFileSync(args.md, md);
  if (args.json) writeFileSync(args.json, JSON.stringify({ engine: eng.name, chars, samples: SAMPLES, seed: SEED, ranks, wo, slow, woSlow, control }, (k, v) => (v === Infinity ? null : v)));
}
if (import.meta.url === pathToFileURL(process.argv[1]).href) main();
