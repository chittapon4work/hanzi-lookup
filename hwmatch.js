"use strict";

/* Handwriting helpers with no page or library code in them, so that
   tools/hw-bench.mjs can test exactly what the site runs.
   - smooth(): keeps only the corner points of each stroke (Ramer-Douglas-Peucker).
     Slow or shaky drawing gives a point every pixel, and HanziLookupJS reads the
     small steps between them as extra strokes.
   - Shapes: an order-free second matcher. It compares which directions of ink lie
     where, so stroke order and joined strokes matter little. Its templates are built
     from the HanziLookupJS data (mmah.json) that the pad already loads.
   - fuse(): merges ranked lists (reciprocal rank) with a small bonus for common characters.
   - picture() / readModel(): the drawing as the 48 x 48 picture the PP-OCRv6 model
     reads, and its output as ranked characters. */
(function (root) {
  const SMOOTH = 8; // units of the 256 box a point may stray before it counts as a corner

  function rdp(p, eps) {
    if (p.length < 3) return p;
    const [ax, ay] = p[0], [bx, by] = p[p.length - 1], len = Math.hypot(bx - ax, by - ay);
    let far = 0, at = 0;
    for (let i = 1; i < p.length - 1; i++) {
      const d = len ? Math.abs((bx - ax) * (ay - p[i][1]) - (ax - p[i][0]) * (by - ay)) / len
        : Math.hypot(p[i][0] - ax, p[i][1] - ay);
      if (d > far) { far = d; at = i; }
    }
    return far > eps ? [...rdp(p.slice(0, at + 1), eps).slice(0, -1), ...rdp(p.slice(at), eps)] : [p[0], p[p.length - 1]];
  }
  const smooth = (strokes) => strokes.map((s) => rdp(s, SMOOTH));

  // ---- order-free shape matcher: 8 x 8 cells, 4 line directions ----
  const G = 8, DIRS = 4, DIM = G * G * DIRS;
  function addLine(f, x0, y0, x1, y1) { // unit-square coordinates; the direction ignores which end is first
    const dx = x1 - x0, dy = y1 - y0, len = Math.hypot(dx, dy);
    if (len < 1e-6) return;
    let a = Math.atan2(dy, dx);
    if (a < 0) a += Math.PI;
    if (a >= Math.PI) a -= Math.PI;
    const oa = a / Math.PI * DIRS, o0 = Math.floor(oa) % DIRS, w1 = oa - Math.floor(oa), o1 = (o0 + 1) % DIRS;
    const n = Math.max(1, Math.ceil(len / 0.02)), w = len / n;
    for (let i = 0; i < n; i++) {
      const t = (i + 0.5) / n, gx = (x0 + dx * t) * G - 0.5, gy = (y0 + dy * t) * G - 0.5;
      const cx = Math.round(gx), cy = Math.round(gy);
      for (let yy = cy - 2; yy <= cy + 2; yy++) {
        for (let xx = cx - 2; xx <= cx + 2; xx++) {
          if (xx < 0 || yy < 0 || xx >= G || yy >= G) continue;
          const k = Math.exp(-((xx - gx) ** 2 + (yy - gy) ** 2) / 0.98) * w, b = (yy * G + xx) * DIRS;
          f[b + o0] += k * (1 - w1);
          f[b + o1] += k * w1;
        }
      }
    }
  }
  function finish(f) {
    let s = 0;
    for (let i = 0; i < DIM; i++) { f[i] = Math.sqrt(f[i]); s += f[i] * f[i]; }
    s = Math.sqrt(s) || 1;
    for (let i = 0; i < DIM; i++) f[i] /= s;
    return f;
  }
  // the drawing's bounding box, centred in a unit square
  function frame(strokes) {
    let l = Infinity, r = -Infinity, t = Infinity, b = -Infinity;
    for (const s of strokes) for (const [x, y] of s) { l = Math.min(l, x); r = Math.max(r, x); t = Math.min(t, y); b = Math.max(b, y); }
    const side = Math.max(r - l, b - t) || 1;
    return strokes.map((s) => s.map(([x, y]) => [(x - l + (side - (r - l)) / 2) / side, (y - t + (side - (b - t)) / 2) / side]));
  }
  function features(strokes, f = new Float32Array(DIM)) {
    for (const s of frame(strokes)) for (let i = 1; i < s.length; i++) addLine(f, s[i - 1][0], s[i - 1][1], s[i][0], s[i][1]);
    return finish(f);
  }

  /* In the data a line's centre is placed in the whole square, but its length is measured
     against the character's own box: small characters such as 口 would come out too long.
     The box side that fits its own lines, found by a few rounds. */
  function boxSide(sub, n, off) {
    let side = 1;
    for (let round = 0; round < 8; round++) {
      let l = Infinity, r = -Infinity, t = Infinity, b = -Infinity;
      for (let k = 0; k < n; k++) {
        const d = sub[off + k * 3] / 256 * 2 * Math.PI, len = sub[off + k * 3 + 1] / 255 * Math.SQRT2 * side, c = sub[off + k * 3 + 2];
        const cx = (c >> 4) / 15, cy = (c & 15) / 15, hx = Math.abs(Math.cos(d) * len / 2), hy = Math.abs(Math.sin(d) * len / 2);
        l = Math.min(l, cx - hx); r = Math.max(r, cx + hx); t = Math.min(t, cy - hy); b = Math.max(b, cy + hy);
      }
      side = Math.max(r - l, b - t) || 1;
    }
    return side;
  }

  /* data: HanziLookupJS data after HanziLookup.init (substrokes decoded).
     Built a slice at a time, so the page stays responsive. */
  function Shapes(data) {
    const chars = data.chars, sub = data.substrokes, table = new Float32Array(chars.length * DIM), names = [];
    let built = 0;
    this.ready = () => built === chars.length;
    this.build = (count = Infinity) => {
      const end = Math.min(chars.length, built + count);
      for (; built < end; built++) {
        const [ch, , n, off] = chars[built], lines = [], side = boxSide(sub, n, off);
        for (let k = 0; k < n; k++) {
          const d = sub[off + k * 3] / 256 * 2 * Math.PI, len = sub[off + k * 3 + 1] / 255 * Math.SQRT2 * side, c = sub[off + k * 3 + 2];
          const cx = (c >> 4) / 15, cy = (c & 15) / 15, hx = Math.cos(d) * len / 2, hy = -Math.sin(d) * len / 2;
          lines.push([[cx - hx, cy - hy], [cx + hx, cy + hy]]);
        }
        names.push(ch);
        features(lines, table.subarray(built * DIM, (built + 1) * DIM));
      }
      return this.ready();
    };
    // best first: [[character, score], ...]
    this.match = (strokes, limit) => {
      const q = features(strokes), best = new Map();
      for (let i = 0; i < built; i++) {
        let s = 0;
        const o = i * DIM;
        for (let k = 0; k < DIM; k++) s += q[k] * table[o + k];
        if (s > (best.get(names[i]) ?? -1)) best.set(names[i], s);
      }
      return [...best].sort((a, b) => b[1] - a[1]).slice(0, limit);
    };
  }

  // ---- merging ----
  // HSK level 1 gets the full bonus, each level up a little less; other characters none
  const bonus = (levels, ch) => {
    const l = levels && levels.get(ch);
    return l === undefined ? 0 : 1 - (Math.min(l, 8) - 1) * 0.08;
  };
  /* lists: [[ [character, score], ... ], weight] pairs, each best first.
     Reciprocal-rank fusion, plus hsk * bonus. Returns characters best first. */
  function fuse(lists, hsk, levels) {
    const score = new Map(), K = 5;
    for (const [list, w] of lists) list.forEach(([ch], i) => score.set(ch, (score.get(ch) || 0) + w / (K + i)));
    return [...score].map(([ch, v]) => [ch, v + hsk * bonus(levels, ch)]).sort((a, b) => b[1] - a[1]);
  }

  // ---- the picture model ----
  const SIDE = 48, PEN = 3;
  // black lines on white as the model expects: each pixel 1 - 2 * ink, the same in all 3 channels
  function picture(strokes) {
    let l = Infinity, r = -Infinity, t = Infinity, b = -Infinity;
    for (const s of strokes) for (const [x, y] of s) { l = Math.min(l, x); r = Math.max(r, x); t = Math.min(t, y); b = Math.max(b, y); }
    const side = Math.max(r - l, b - t) || 1, m = SIDE * 0.1, k = (SIDE - 2 * m) / side;
    const X = (x) => (x - l + (side - (r - l)) / 2) * k + m, Y = (y) => (y - t + (side - (b - t)) / 2) * k + m;
    const ink = new Float32Array(SIDE * SIDE);
    for (const s of strokes) {
      for (let i = 1; i < s.length; i++) {
        const ax = X(s[i - 1][0]), ay = Y(s[i - 1][1]), bx = X(s[i][0]), by = Y(s[i][1]), dx = bx - ax, dy = by - ay, L = dx * dx + dy * dy;
        for (let y = Math.max(0, Math.floor(Math.min(ay, by) - PEN)); y <= Math.min(SIDE - 1, Math.ceil(Math.max(ay, by) + PEN)); y++) {
          for (let x = Math.max(0, Math.floor(Math.min(ax, bx) - PEN)); x <= Math.min(SIDE - 1, Math.ceil(Math.max(ax, bx) + PEN)); x++) {
            const u = L ? Math.max(0, Math.min(1, ((x + 0.5 - ax) * dx + (y + 0.5 - ay) * dy) / L)) : 0;
            const d = Math.hypot(x + 0.5 - ax - u * dx, y + 0.5 - ay - u * dy), v = Math.max(0, Math.min(1, PEN / 2 + 0.5 - d));
            if (v > ink[y * SIDE + x]) ink[y * SIDE + x] = v;
          }
        }
      }
    }
    const out = new Float32Array(3 * SIDE * SIDE);
    for (let i = 0; i < SIDE * SIDE; i++) out[i] = out[SIDE * SIDE + i] = out[2 * SIDE * SIDE + i] = 1 - 2 * ink[i];
    return out;
  }
  /* out: the model's [1, steps, classes] scores; labels: its class names; keep(ch): which to show.
     A character's score is its best over the steps. */
  function readModel(out, dims, labels, keep, limit) {
    const steps = dims[1], classes = dims[2], best = new Float32Array(classes);
    for (let s = 0; s < steps; s++) for (let c = 1; c < classes; c++) if (out[s * classes + c] > best[c]) best[c] = out[s * classes + c];
    const top = [];
    for (let c = 1; c < classes && c < labels.length; c++) {
      if (!keep(labels[c])) continue;
      if (top.length < limit || best[c] > top[top.length - 1][1]) {
        let k = top.length;
        while (k && top[k - 1][1] < best[c]) k--;
        top.splice(k, 0, [labels[c], best[c]]);
        if (top.length > limit) top.pop();
      }
    }
    return top;
  }

  // how the site ranks: the first list without the model, the second with it
  const DEPTH = 50;
  const withoutModel = (engine, shape, levels) => fuse([[engine, 0.5], [shape, 0.5]], 0.02, levels);
  const withModel = (model, step1, levels) => fuse([[model, 0.55], [step1, 0.45]], 0.005, levels);

  root.HwMatch = { smooth, rdp, Shapes, fuse, picture, readModel, withoutModel, withModel, DEPTH, SIDE };
  if (typeof module === "object" && module.exports) module.exports = root.HwMatch;
})(typeof self !== "undefined" ? self : globalThis);
