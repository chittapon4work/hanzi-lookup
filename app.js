"use strict";

const HAN = /[㐀-鿿豈-﫿〇\u{20000}-\u{3ffff}]/u;
const BAR_LIMIT = 30;
const ALL_LIMIT = 200;

const $ = (id) => document.getElementById(id);
const input = $("q");
const main = $("main");

/* ---------- small helpers ---------- */

function el(tag, attrs, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (k.startsWith("on")) node.addEventListener(k.slice(2), v);
    else if (v !== false && v != null) node.setAttribute(k, v === true ? "" : v);
  }
  for (const c of children.flat(Infinity)) {
    if (c != null && c !== false) node.append(c);
  }
  return node;
}

const zh = (text, cls, lang) => el("span", { class: "zh " + (cls || ""), lang: lang || "zh-CN" }, text);
const wordLink = (word) => "#/w/" + encodeURIComponent(word);

/* ---------- data loading ---------- */

const cache = new Map();

function getJSON(url) {
  if (!cache.has(url)) {
    // the version keeps the browser from answering with a file of another release
    const version = globalThis.DATA_VERSION;
    const p = fetch(version ? `${url}?v=${version}` : url).then((r) => {
      if (!r.ok) throw new Error(r.status + " " + url);
      return r.json();
    });
    p.catch(() => cache.delete(url));
    cache.set(url, p);
  }
  return cache.get(url);
}

let metaPromise;
const meta = () => (metaPromise ||= getJSON("data/meta.json"));

/* Same function as shard_of() in tools/build.py */
function shardOf(word, n) {
  let h = 0;
  for (const ch of word) h = (h * 31 + ch.codePointAt(0)) % 1000003;
  return h % n;
}

async function lookup(word) {
  const m = await meta();
  const shard = await getJSON(`data/d/${shardOf(word, m.shards)}.json`);
  return Object.prototype.hasOwnProperty.call(shard, word) ? shard[word] : null;
}

const strokeURL = (ch) => `data/strokes/${ch.codePointAt(0).toString(16)}.json`;

/* Readings of a word; a traditional form takes them from its simplified entry. */
async function readingsOf(word, rec) {
  if (rec && rec.r && rec.r.length) return rec.r;
  const out = [];
  for (const simp of (rec && rec.s) || []) {
    const s = await lookup(simp);
    for (const r of (s && s.r) || []) {
      if (r[1].includes(word)) out.push(r);
    }
  }
  return out;
}

/* ---------- pinyin matching ---------- */

function normalize(q) {
  return q.toLowerCase().replace(/u:|ü/g, "v").replace(/[’‘`´\s-]+/g, "'")
    .replace(/[^a-z0-9']/g, "").replace(/^'+|'+$/g, "");
}

/*
 * How well does the typed text fit the syllables of a word?
 * 0 every syllable typed in full      1 full syllables, the word goes on
 * 2 last syllable half typed          3 initials only (nh)
 * 4 initials / half typed, word goes on
 * 5 the word covers only the beginning of what was typed (nihao -> 你)
 */
function match(q, sylls) {
  let best = 9;
  let used = 0;
  const found = (cls, at) => {
    if (cls < best || (cls === best && at > used)) { best = cls; used = at; }
  };
  const toneAt = (j, tone) => {
    const c = q[j];
    if (c >= "0" && c <= "9") return (c === tone || (c === "0" && tone === "5")) ? j + 1 : -1;
    return j;
  };
  const walk = (i, k, abbr, partial) => {
    if (best === 0) return;
    if (q[i] === "'") i++;
    if (i >= q.length) {
      const whole = k === sylls.length;
      if (whole) found(abbr ? 3 : partial ? 2 : 0, i);
      else found(abbr || partial ? 4 : 1, i);
      return;
    }
    if (k === sylls.length) {
      if (!abbr && !partial) found(5, i);
      return;
    }
    const s = sylls[k];
    const tone = s[s.length - 1] <= "9" ? s[s.length - 1] : "";
    const base = tone ? s.slice(0, -1) : s;
    if (q.startsWith(base, i)) {
      const j = toneAt(i + base.length, tone);
      if (j >= 0) walk(j, k + 1, abbr, partial);
    }
    const initials = /^[zcs]h/.test(base) ? [base.slice(0, 2), base[0]] : [base[0]];
    for (const ini of initials) {
      if (ini !== base && q.startsWith(ini, i)) {
        const j = toneAt(i + ini.length, tone);
        if (j >= 0) walk(j, k + 1, true, partial);
      }
    }
    const rest = q.slice(i);
    if (rest.length > 1 && rest.length < base.length && base.startsWith(rest)) walk(q.length, k + 1, abbr, true);
  };
  walk(0, 0, false, false);
  return best === 9 ? null : [best, used];
}

async function searchPinyin(q) {
  const m = await meta();
  const letter = q[0];
  if (!m.py[letter]) return [];
  const parts = await Promise.all(
    Array.from({ length: m.py[letter] }, (_, n) => getJSON(`data/py/${letter}-${n}.json`)));
  const hits = [];
  let order = 0;
  for (const part of parts) {
    for (const line of part) {
      order++;
      const sylls = line.split(" ");
      const word = sylls.shift();
      const r = match(q, sylls);
      if (r) hits.push({ word, sylls, cls: r[0], used: r[1], order });
    }
  }
  // one letter says too little to rank by fit: keep the most common first
  if (q.length === 1) for (const h of hits) h.cls = 0;
  hits.sort((a, b) => a.cls - b.cls || (a.cls === 5 ? b.used - a.used : 0) || a.order - b.order);
  const seen = new Set();
  return hits.filter((h) => !seen.has(h.word) && seen.add(h.word))
    .map((h) => ({ word: h.word, py: h.sylls.map(markSyllable).join(" ") }));
}

const MARKS = { a: "āáǎà", e: "ēéěè", i: "īíǐì", o: "ōóǒò", u: "ūúǔù", "ü": "ǖǘǚǜ" };

function markSyllable(s) {
  const m = /^([a-z]+)([1-5])?$/.exec(s);
  if (!m) return s;
  const body = m[1].replace("v", "ü");
  const tone = Number(m[2] || 5);
  if (tone === 5) return body;
  let i = body.indexOf("a");
  if (i < 0) i = body.indexOf("e");
  if (i < 0) i = body.indexOf("ou");
  if (i < 0) for (let k = body.length - 1; k >= 0; k--) if ("iouü".includes(body[k])) { i = k; break; }
  return i < 0 ? body : body.slice(0, i) + MARKS[body[i]][tone - 1] + body.slice(i + 1);
}

/* Typed or pasted Chinese text: the whole text, words inside it, each character. */
async function searchHanzi(text) {
  const chars = Array.from(text).filter((c) => HAN.test(c)).slice(0, 20);
  const whole = chars.join("");
  const wanted = [whole];
  if (chars.length <= 8) {
    for (let len = Math.min(4, chars.length - 1); len >= 2; len--) {
      for (let i = 0; i + len <= chars.length; i++) wanted.push(chars.slice(i, i + len).join(""));
    }
  }
  const first = await lookup(chars[0]);
  for (const [w] of (first && first.cw) || []) if (w.startsWith(whole) && w !== whole) wanted.push(w);
  if (chars.length > 1) wanted.push(...chars);
  const out = [];
  for (const word of new Set(wanted)) {
    const rec = await lookup(word);
    const single = Array.from(word).length === 1;
    if (!rec && !single) continue;
    const readings = await readingsOf(word, rec);
    out.push({ word, py: readings.length ? readings[0][0] : "—" });
  }
  return out;
}

/* ---------- candidate bar ---------- */

let candidates = [];
let searchNo = 0;

function renderCandidates() {
  const all = $("more").getAttribute("aria-expanded") === "true";
  const list = candidates.slice(0, all ? ALL_LIMIT : BAR_LIMIT);
  const box = $("cands");
  box.classList.toggle("grid", all);
  box.replaceChildren(...list.map((c) =>
    el("a", { class: "cand", href: wordLink(c.word) },
      zh(c.word, "cand-zh"), el("span", { class: "cand-py" }, c.py))));
  box.scrollLeft = 0;
  box.scrollTop = 0;
  $("cands-row").hidden = !list.length;
  $("more").hidden = candidates.length <= 3;
}

function setExpanded(on) {
  $("more").setAttribute("aria-expanded", String(on));
  $("more").textContent = on ? "ย่อ" : "ทั้งหมด";
}

async function runSearch(openHanzi) {
  const no = ++searchNo;
  const raw = input.value.trim();
  $("clear").hidden = !raw;
  setExpanded(false);
  const isHan = HAN.test(raw);
  const q = isHan ? "" : normalize(raw);
  if (!isHan && !q) {
    candidates = [];
    renderCandidates();
    if (raw) message("พิมพ์พินอินด้วยตัวอักษร a–z หรือวางอักษรจีน");
    else if (!location.hash.startsWith("#/w/")) route();
    return;
  }
  try {
    const found = isHan ? await searchHanzi(raw) : await searchPinyin(q);
    if (no !== searchNo) return;
    candidates = found;
    renderCandidates();
    if (!found.length) message(`ไม่พบคำที่ตรงกับ “${raw}”`);
    else if (isHan && openHanzi) open(found[0].word, true);
    else if (!location.hash.startsWith("#/w/")) {
      message("แตะตัวเลือกด้านบน หรือกด Enter เพื่อเปิดคำแรก");
    }
  } catch (err) {
    if (no === searchNo) message("โหลดข้อมูลไม่ได้ ตรวจอินเทอร์เน็ตแล้วลองใหม่ (คำที่ยังไม่เคยเปิดจะใช้แบบออฟไลน์ไม่ได้)");
    console.warn(err);
  }
}

function message(text) {
  stopWriter();
  routeNo++;
  main.replaceChildren(el("p", { class: "hint" }, text));
}

// true while the page being opened was chosen from the search box
let fromSearch = false;
let synced = "";

// After a link, back or forward, the old query no longer fits the page.
function syncSearchBox(word) {
  if (word) input.value = synced = word;
  else if (synced && input.value === synced) input.value = synced = "";
  else return;
  searchNo++;
  candidates = [];
  $("clear").hidden = !word;
  setExpanded(false);
  renderCandidates();
}

function open(word, replace) {
  fromSearch = true;
  const hash = wordLink(word);
  if (location.hash === hash) return route();
  if (replace && location.hash.startsWith("#/w/")) {
    history.replaceState(null, "", hash);
    return route();
  }
  location.hash = hash;
}

/* ---------- stroke order ---------- */

let writer = null;

function stopWriter() {
  if (writer) {
    try { writer.cancelQuiz(); writer.pauseAnimation(); } catch (e) { /* already gone */ }
    writer = null;
  }
}

function gridSVG(size) {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("width", size);
  svg.setAttribute("height", size);
  svg.setAttribute("viewBox", "0 0 100 100");
  svg.classList.add("guides");
  for (const [x1, y1, x2, y2] of [[0, 0, 100, 100], [100, 0, 0, 100], [50, 0, 50, 100], [0, 50, 100, 50]]) {
    const line = document.createElementNS(ns, "line");
    Object.entries({ x1, y1, x2, y2 }).forEach(([k, v]) => line.setAttribute(k, v));
    svg.append(line);
  }
  return svg;
}

function strokeSection(chars) {
  const tabs = el("div", { class: "tabs", role: "tablist" });
  const stage = el("div", { class: "stage" });
  const info = el("p", { class: "stroke-info" });
  const status = el("p", { class: "stroke-status", "aria-live": "polite" });
  const buttons = el("div", { class: "buttons" });
  const section = el("section", { class: "card strokes" }, el("h2", {}, "ลำดับขีด"),
    chars.length > 1 ? tabs : null, stage, info, buttons, status);
  let current = 0;
  let drawn = null; // character and size of the writer on screen
  const fit = () => Math.max(220, Math.min(320, section.clientWidth - 32));

  async function show(ch) {
    const mine = ++current;
    drawn = null;
    stopWriter();
    stage.replaceChildren();
    buttons.replaceChildren();
    status.textContent = "";
    info.textContent = "";
    const rec = await lookup(ch);
    if (mine !== current || !section.isConnected) return;
    const facts = [];
    if (rec && rec.n) facts.push(`จำนวนขีด ${rec.n}`);
    if (rec && rec.rad) facts.push(`หมวดนำ ${rec.rad}`);
    info.textContent = facts.join(" · ");
    const missing = () => {
      stage.replaceChildren(el("p", { class: "nodata" }, zh(ch, "nodata-char"),
        el("br"), "ไม่มีข้อมูลลำดับขีดของอักษรนี้"));
      buttons.replaceChildren();
    };
    if (!rec || !rec.n) return missing();
    let data;
    try {
      data = await getJSON(strokeURL(ch));
    } catch (e) {
      if (mine === current) status.textContent = "โหลดลำดับขีดไม่ได้ ตรวจอินเทอร์เน็ตแล้วแตะอักษรอีกครั้ง";
      return;
    }
    if (mine !== current || !section.isConnected) return;

    const size = fit();
    drawn = { ch, size };
    const box = el("div", { class: "writer", lang: "zh-CN" });
    box.style.width = box.style.height = size + "px";
    box.append(gridSVG(size));
    stage.append(box);
    const dark = matchMedia("(prefers-color-scheme: dark)").matches;
    writer = HanziWriter.create(box, ch, {
      width: size, height: size, padding: 12,
      strokeColor: dark ? "#eeeae4" : "#222222",
      radicalColor: dark ? "#ff8a80" : "#b3261e",
      outlineColor: dark ? "#55504b" : "#d9d4cc",
      drawingColor: dark ? "#8ab4f8" : "#1a56db",
      drawingWidth: Math.round(size / 12),
      strokeAnimationSpeed: 1,
      delayBetweenStrokes: 250,
      charDataLoader: () => data,
    });
    const w = writer;
    let step = 0;

    const reset = () => { w.cancelQuiz(); w.pauseAnimation(); step = 0; };
    const play = () => {
      reset();
      w.resumeAnimation();
      status.textContent = "";
      w.showOutline();
      w.animateCharacter();
    };
    const one = async () => {
      w.cancelQuiz();
      w.resumeAnimation();
      if (step === 0 || step >= rec.n) {
        step = 0;
        await w.hideCharacter({ duration: 0 });
      }
      const i = step++;
      status.textContent = `ขีดที่ ${i + 1} จาก ${rec.n}`;
      w.animateStroke(i);
    };
    const practice = () => {
      reset();
      w.resumeAnimation();
      status.textContent = `เขียนขีดที่ 1 จาก ${rec.n} ด้วยนิ้วหรือเมาส์ (ผิด 2 ครั้งจะมีคำใบ้)`;
      w.quiz({
        showHintAfterMisses: 2,
        onCorrectStroke: (s) => {
          if (s.strokesRemaining) status.textContent = `ถูกต้อง เหลือ ${s.strokesRemaining} ขีด`;
        },
        onMistake: (s) => { status.textContent = `ยังไม่ถูก ลองขีดที่ ${s.strokeNum + 1} อีกครั้ง`; },
        onComplete: (s) => { status.textContent = `เขียนครบแล้ว ✓ ผิดทั้งหมด ${s.totalMistakes} ครั้ง`; },
      });
    };
    buttons.replaceChildren(
      el("button", { type: "button", class: "primary", onclick: play }, "▶ ดูการเขียน"),
      el("button", { type: "button", onclick: one }, "ทีละขีด"),
      el("button", { type: "button", onclick: practice }, "✎ ฝึกเขียน"));
    w.animateCharacter();
  }

  const select = (i) => {
    [...tabs.children].forEach((b, k) => b.setAttribute("aria-selected", String(k === i)));
    show(chars[i]);
  };
  chars.forEach((ch, i) => tabs.append(
    el("button", { type: "button", role: "tab", onclick: () => select(i) }, zh(ch))));
  // the writer has a fixed pixel size: draw it again when the card changes width
  if (window.ResizeObserver) {
    new ResizeObserver(() => {
      if (drawn && section.isConnected && fit() !== drawn.size) show(drawn.ch);
    }).observe(section);
  }
  // keep every character of the opened word available offline
  chars.forEach((ch) => lookup(ch).then((r) => r && r.n && getJSON(strokeURL(ch))).catch(() => {}));
  return { section, start: () => select(0) };
}

/* ---------- entry page ---------- */

// Words of a sentence, so that a line never breaks inside one. Punctuation stays
// with the word before it.
function words(text) {
  if (!window.Intl || !Intl.Segmenter) return Array.from(text);
  const out = [];
  for (const { segment } of new Intl.Segmenter("zh-CN", { granularity: "word" }).segment(text)) {
    if (out.length && /^[。，、！？：；”’）》…,.!?:;)]+$/.test(segment)) out[out.length - 1] += segment;
    else out.push(segment);
  }
  return out;
}

function sentence(ex) {
  const [text, pinyin, translated, lang, id] = ex;
  const line = el("p", { class: "ex-zh", lang: "zh-CN" });
  let i = 0;
  for (const word of words(text)) {
    // every character gets a cell of the same width with its pinyin centred under it
    line.append(el("span", { class: "w" }, Array.from(word).map((ch) => {
      const py = pinyin[i++] || "";
      return py ? el("span", { class: "syl" }, el("span", {}, ch), el("span", { class: "syl-py", lang: "zh-Latn" }, py)) : ch;
    })));
  }
  return el("li", {}, line,
    el("p", { class: "ex-tr", lang }, translated),
    el("p", { class: "ex-src" }, lang === "th" ? "คำแปลไทย · " : "คำแปลอังกฤษ · ",
      el("a", { href: `https://tatoeba.org/sentences/show/${id}`, target: "_blank", rel: "noopener" }, `Tatoeba #${id}`)));
}

// One Thai string per word. A part ending in "(pinyin)" belongs to that reading,
// the other parts to the first reading of the entry. Returns one text per reading shown,
// or null when a part has no pinyin although the first reading is also named: then it
// is unclear which reading the plain parts mean, and the line is shown whole.
function splitThai(text, own, readings) {
  const known = own.map((r) => r[0].toLowerCase());
  const shown = readings.map((r) => r[0]);
  const out = shown.map(() => []);
  let plain = false;
  let namedFirst = false;
  for (let part of (text || "").split(";")) {
    part = part.trim();
    if (!part) continue;
    let names = [known[0] || (shown[0] || "").toLowerCase()];
    const tag = part.match(/\s*\(([^()]+)\)$/);
    // "(háng)" or "(huò / huó)"; other brackets are part of the Thai text
    const tagged = tag ? tag[1].split("/").map((t) => t.trim().toLowerCase()) : [];
    if (tagged.length && tagged.every((t) => known.includes(t))) {
      names = tagged;
      part = part.slice(0, tag.index);
      namedFirst ||= names.includes(known[0]);
    } else {
      plain = true;
    }
    for (const py of names) {
      let i = shown.indexOf(py);
      if (i < 0) i = shown.findIndex((p) => p.toLowerCase() === py);
      if (i >= 0 && part) out[i].push(part);
    }
  }
  if (plain && namedFirst) return null;
  return out.map((parts) => parts.join("; "));
}

function meanings(word, rec, readings) {
  const split = splitThai(rec && rec.th, (rec && rec.r) || [], readings);
  const whole = split ? null : rec.th;
  const thai = split || [];
  const anyThai = Boolean(whole) || thai.some(Boolean);
  const missing = "ยังไม่มีคำแปลไทย แสดงภาษาอังกฤษ (CC-CEDICT)";
  const label = (text) => el("p", { class: "label" }, text);
  return el("section", { class: "card" }, el("h2", {}, "ความหมาย"),
    anyThai ? null : label(missing),
    whole ? [label("ไทย"), el("p", { class: "thai", lang: "th" }, whole)] : null,
    el("ol", { class: "readings" }, readings.map(([py, trads, defs], i) =>
      el("li", {},
        el("div", { class: "reading-head" }, el("span", { class: "reading-py" }, py),
          trads.some((t) => t !== word) ? zh("ตัวเต็ม " + trads.join(" / "), "trad", "zh-TW") : null),
        thai[i] ? [label("ไทย"), el("p", { class: "thai", lang: "th" }, thai[i]), label("English (CC-CEDICT)")]
          : whole ? label("English (CC-CEDICT)") : anyThai ? label(missing) : null,
        defs.length ? el("ul", { lang: "en" }, defs.map((d) => el("li", {}, d)))
          : el("p", { class: "muted" }, "ไม่มีความหมายใน CC-CEDICT")))));
}

let routeNo = 0;

async function showWord(word) {
  const no = ++routeNo;
  stopWriter();
  let rec, readings, simp = null, simpRec = null;
  try {
    rec = await lookup(word);
    readings = await readingsOf(word, rec);
    simp = rec && rec.s && rec.s.find((s) => s !== word);
    simpRec = simp ? await lookup(simp) : null;
  } catch (e) {
    if (no === routeNo) main.replaceChildren(el("p", { class: "hint" }, "โหลดคำนี้ไม่ได้ ตรวจอินเทอร์เน็ตแล้วลองใหม่"));
    return;
  }
  if (no !== routeNo) return;

  const tradOnly = Boolean(rec && rec.s && !(rec.r && rec.r.length));
  const lang = tradOnly ? "zh-TW" : "zh-CN";
  const chars = Array.from(word).filter((c) => HAN.test(c));
  // examples, usage and Thai of a traditional form come from the simplified entry
  const source = tradOnly && simpRec ? simpRec : rec || {};

  const head = el("section", { class: "head" },
    el("h1", {}, zh(word, Array.from(word).length > 4 ? "long" : "", lang)),
    readings.length ? el("p", { class: "pinyin" }, [...new Set(readings.map((r) => r[0].toLowerCase()))].join(" / ")) : null,
    rec && rec.hsk ? el("span", { class: "badge" }, "HSK " + (rec.hsk === 7 ? "7–9" : rec.hsk)) : null);

  const parts = [head];
  if (tradOnly) {
    parts.push(el("p", { class: "notice" }, zh(word, "", "zh-TW"), " เป็นอักษรตัวเต็มของ ",
      rec.s.map((s, i) => [i ? " / " : "", el("a", { href: wordLink(s) }, zh(s))])));
  } else if (simp) {
    parts.push(el("p", { class: "notice" }, zh(word), " ใช้เป็นตัวเต็มของ ",
      rec.s.map((s, i) => [i ? " / " : "", el("a", { href: wordLink(s) }, zh(s))]), " ด้วย"));
  }
  if (!readings.length) {
    parts.push(el("p", { class: "notice" }, "ไม่พบคำนี้ในพจนานุกรม"));
  }

  const strokes = chars.length ? strokeSection(chars) : null;
  if (strokes) parts.push(strokes.section);
  if (readings.length) parts.push(meanings(word, source, readings));

  if (chars.length > 1) {
    const rows = await Promise.all(chars.map(async (c) => {
      const r = await lookup(c);
      const rs = await readingsOf(c, r);
      return el("a", { class: "chip", href: wordLink(c) }, zh(c, "", lang),
        el("span", {}, rs.length ? rs.map((x) => x[0].toLowerCase()).filter((x, i, a) => a.indexOf(x) === i).join(" / ") : ""));
    }));
    if (no !== routeNo) return;
    parts.push(el("section", { class: "card" }, el("h2", {}, "อักษรในคำนี้"), el("div", { class: "chips" }, rows)));
  }

  if (source.cl || source.cw) {
    parts.push(el("section", { class: "card" }, el("h2", {}, "การใช้"),
      source.cl ? el("p", { class: "cl" }, "ลักษณนาม: ",
        source.cl.map(([c, py], i) => [i ? "、" : "", el("a", { href: wordLink(c) }, zh(c)), ` (${py})`])) : null,
      source.cw ? [el("h3", {}, "คำที่พบบ่อยซึ่งมีอักษรนี้"),
        el("div", { class: "chips" }, source.cw.map(([w, py]) =>
          el("a", { class: "chip", href: wordLink(w) }, zh(w), el("span", {}, py))))] : null));
  }

  if (source.ex) {
    parts.push(el("section", { class: "card" }, el("h2", {}, "ประโยคตัวอย่าง"),
      el("ul", { class: "examples" }, source.ex.map(sentence)),
      el("p", { class: "muted" }, "พินอินในประโยคสร้างอัตโนมัติ อักษรที่อ่านได้หลายเสียงอาจผิด และไม่ได้แสดงการเปลี่ยนวรรณยุกต์")));
  }

  main.replaceChildren(...parts);
  document.title = word + " · ค้นอักษรจีน";
  if (strokes) strokes.start();
  window.scrollTo(0, 0);
}

/* ---------- other pages ---------- */

function home() {
  const sample = (q) => el("button", { type: "button", class: "sample", onclick: () => { input.value = q; runSearch(true); } }, q);
  main.replaceChildren(el("section", { class: "card" },
    el("h2", {}, "วิธีค้น"),
    el("ul", { class: "help" },
      el("li", {}, "พิมพ์พินอิน: ", sample("ni"), sample("nihao")),
      el("li", {}, "พิมพ์เฉพาะพยัญชนะต้น: ", sample("nh")),
      el("li", {}, "ใส่เลขวรรณยุกต์ 1–5 เพื่อกรอง: ", sample("ma3")),
      el("li", {}, "พิมพ์ v แทน ü: ", sample("lv")),
      el("li", {}, "หรือวางอักษรจีน: ", sample("行")))));
}

function about() {
  const link = (href, text) => el("a", { href, target: "_blank", rel: "noopener" }, text);
  const item = (title, ...body) => el("li", {}, el("strong", {}, title), el("br"), ...body);
  main.replaceChildren(el("section", { class: "card credits" },
    el("h2", {}, "แหล่งข้อมูลและสัญญาอนุญาต"),
    el("ul", {},
      item("ลำดับขีด: Make Me a Hanzi / hanzi-writer-data",
        link("https://github.com/skishore/makemeahanzi", "Make Me a Hanzi"), ", ",
        link("https://github.com/chanind/hanzi-writer-data", "hanzi-writer-data"),
        " ได้มาจากฟอนต์ของ Arphic Technology · ",
        link("data/strokes/ARPHICPL.TXT", "Arphic Public License"),
        " · ลำดับขีดยึดตามแบบจีนแผ่นดินใหญ่"),
      item("หมวดนำ: Make Me a Hanzi dictionary.txt",
        "จากข้อมูล Unihan และ CJKlib · ", link("https://www.gnu.org/licenses/lgpl-3.0.html", "LGPL")),
      item("ภาพเคลื่อนไหวและการฝึกเขียน: Hanzi Writer",
        link("https://github.com/chanind/hanzi-writer", "chanind/hanzi-writer"), " © David Chanin · ",
        link("vendor/hanzi-writer-LICENSE.txt", "MIT")),
      item("ความหมายภาษาอังกฤษและพินอิน: CC-CEDICT",
        link("https://www.mdbg.net/chinese/dictionary?page=cc-cedict", "CC-CEDICT (MDBG)"), " · ",
        link("https://creativecommons.org/licenses/by-sa/4.0/", "CC BY-SA 4.0"),
        " · ไฟล์ข้อมูลพจนานุกรมที่ดัดแปลงในเว็บนี้เผยแพร่ต่อภายใต้ CC BY-SA 4.0"),
      item("ประโยคตัวอย่าง: Tatoeba",
        link("https://tatoeba.org", "tatoeba.org"), " และผู้ร่วมเขียน (ดูชื่อได้จากลิงก์ของแต่ละประโยค) · ",
        link("https://creativecommons.org/licenses/by/2.0/fr/", "CC BY 2.0 FR")),
      item("รายการคำ HSK 3.0 (2021)",
        link("https://github.com/ivankra/hsk30", "ivankra/hsk30"), " © 2023 ivankra · ",
        link("licenses/hsk30-MIT.txt", "MIT")),
      item("อักษรใช้บ่อย 3,500 ตัว (通用规范汉字表 ชั้นที่ 1)",
        "จากช่อง kTGH ของ ", link("https://www.unicode.org/charts/unihan.html", "Unicode Unihan"), " · ",
        link("https://www.unicode.org/license.txt", "Unicode License")),
      item("โค้ดของเว็บนี้", link("LICENSE", "MIT"))),
    el("p", { class: "muted" }, "คำแปลไทยเป็นของโครงการนี้ เผยแพร่ภายใต้ CC BY-SA 4.0 เช่นเดียวกับข้อมูลพจนานุกรม")));
}

function route() {
  const hash = location.hash;
  const searched = fromSearch;
  fromSearch = false;
  if (hash.startsWith("#/w/")) {
    let word = "";
    try { word = decodeURIComponent(hash.slice(4)); } catch (e) { /* bad link */ }
    if (word) {
      if (!searched) syncSearchBox(word);
      return showWord(word);
    }
  }
  syncSearchBox("");
  routeNo++;
  stopWriter();
  document.title = "ค้นอักษรจีน · Hanzi lookup";
  if (hash === "#/about") about();
  else home();
}

/* ---------- wiring ---------- */

let timer = 0;
input.addEventListener("input", () => {
  clearTimeout(timer);
  timer = setTimeout(() => {
    // typing pinyin returns from the entry page to the candidates
    const raw = input.value.trim();
    if (raw && !HAN.test(raw) && location.hash.startsWith("#/")) {
      history.replaceState(null, "", location.pathname + location.search);
      stopWriter();
    }
    runSearch(true);
  }, 120);
});

$("form").addEventListener("submit", async (e) => {
  e.preventDefault();
  clearTimeout(timer);
  await runSearch(false);
  if (candidates.length) {
    input.blur();
    open(candidates[0].word);
  }
});

$("cands").addEventListener("click", (e) => {
  const a = e.target.closest("a.cand");
  if (!a) return;
  setExpanded(false);
  $("cands").classList.remove("grid");
  input.blur();
  fromSearch = true;
  if (a.getAttribute("href") === location.hash) route();
});

$("more").addEventListener("click", () => {
  setExpanded($("more").getAttribute("aria-expanded") !== "true");
  renderCandidates();
});

$("clear").addEventListener("click", () => {
  input.value = "";
  location.hash = "#/";
  runSearch();
  route();
  input.focus();
});

$("home").addEventListener("click", () => {
  input.value = "";
  candidates = [];
  $("clear").hidden = true;
  setExpanded(false);
  renderCandidates();
});

window.addEventListener("hashchange", route);
route();

if ("serviceWorker" in navigator) {
  const sw = navigator.serviceWorker;
  let controlled = Boolean(sw.controller);
  let touched = false;
  for (const type of ["pointerdown", "keydown"]) {
    window.addEventListener(type, () => { touched = true; }, { once: true, capture: true });
  }
  // A new version took over: reload at once, or ask if the page is in use.
  sw.addEventListener("controllerchange", () => {
    if (!controlled) { controlled = true; return; } // first visit
    if (!touched) return location.reload();
    if (!$("update")) {
      document.body.append(el("button", { type: "button", id: "update", onclick: () => location.reload() },
        "มีรุ่นใหม่ แตะเพื่อโหลด"));
    }
  });
  window.addEventListener("load", () => sw.register("sw.js", { updateViaCache: "none" }).then((reg) => {
    // an app on the home screen can stay open for days
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible") reg.update().catch(() => {});
    });
  }).catch(console.warn));
}
