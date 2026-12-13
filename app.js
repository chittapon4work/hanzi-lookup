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

const icon = (name) => el("img", { class: "ui-icon", src: "img/icons/icon-" + name + ".webp", width: "64", height: "64", alt: "", "aria-hidden": "true" });
const artwork = (name, width, height, cls = "") => el("img", { class: "art " + cls, src: "img/" + name + ".webp", width, height, alt: "", "aria-hidden": "true", loading: name === "hero" ? "eager" : "lazy" });

const zh = (text, cls, lang) => el("span", { class: "zh " + (cls || ""), lang: lang || "zh-CN" }, text);
const wordLink = (word) => "#/w/" + encodeURIComponent(word);

/* ---------- speaking: the browser's own Chinese voice, no outside service ---------- */

// zh-CN first, then any other Chinese voice; never a voice for another language
function pickVoice(voices) {
  const zhVoices = Array.from(voices || []).filter((v) => /^zh([-_]|$)/i.test(v.lang || ""));
  return zhVoices.find((v) => /^zh[-_]cn$/i.test(v.lang)) || zhVoices[0] || null;
}

function chineseVoice() {
  try {
    return globalThis.speechSynthesis ? pickVoice(globalThis.speechSynthesis.getVoices()) : null;
  } catch (e) { return null; }
}

// Slow is the default; the choice is kept in this browser
const RATES = { slow: 0.7, normal: 0.9 };
const SPEEDKEY = "hanzi-voice-speed";
let voiceSpeed = "slow";
try { voiceSpeed = localStorage.getItem(SPEEDKEY) === "normal" ? "normal" : "slow"; } catch (e) { /* storage turned off */ }

function say(text) {
  const voice = chineseVoice();
  if (!voice || typeof SpeechSynthesisUtterance === "undefined") return false;
  const u = new SpeechSynthesisUtterance(text);
  u.voice = voice;
  u.lang = voice.lang;
  u.rate = RATES[voiceSpeed];
  globalThis.speechSynthesis.cancel();
  globalThis.speechSynthesis.speak(u);
  return true;
}

const speakButtons = new Set();
const speedToggles = new Set();

// Chrome fills the voice list late: look again when it changes and a little after the start
function showSpeakButtons() {
  const has = Boolean(chineseVoice());
  for (const b of speakButtons) {
    if (b.isConnected === false) speakButtons.delete(b);
    else b.hidden = !has;
  }
  for (const b of speedToggles) {
    if (b.isConnected === false) speedToggles.delete(b);
    else b.hidden = !has;
  }
}

// small "Slow" / "Normal" button next to the speaker on the word and sentence pages
function speedToggle() {
  const label = () => t(voiceSpeed === "slow" ? "speedSlow" : "speedNormal");
  const b = el("button", { type: "button", class: "speed", "aria-pressed": voiceSpeed === "slow" ? "true" : "false",
    hidden: !chineseVoice(), onclick: () => {
      voiceSpeed = voiceSpeed === "slow" ? "normal" : "slow";
      try { localStorage.setItem(SPEEDKEY, voiceSpeed); } catch (e) { /* storage turned off */ }
      for (const x of speedToggles) { x.textContent = label(); x.setAttribute("aria-pressed", voiceSpeed === "slow" ? "true" : "false"); }
    } }, label());
  speedToggles.add(b);
  return b;
}

function speakButton(text) {
  const b = el("button", { type: "button", class: "speak", "aria-label": t("speak"), title: t("speak"),
    hidden: !chineseVoice(), onclick: () => say(text) }, icon("speaker"));
  speakButtons.add(b);
  return b;
}

try {
  if (globalThis.speechSynthesis && globalThis.speechSynthesis.addEventListener) {
    globalThis.speechSynthesis.addEventListener("voiceschanged", showSpeakButtons);
  }
} catch (e) { /* no speech on this device */ }
for (const ms of [500, 2500]) {
  const timer = setTimeout(showSpeakButtons, ms);
  if (timer && timer.unref) timer.unref(); // tests: do not keep the process waiting
}

/* ---------- data loading ---------- */

const cache = new Map();

function getJSON(url) {
  if (!cache.has(url)) {
    // the version keeps the browser from answering with a file of another release
    const version = globalThis.DATA_VERSION;
    const p = fetch(version ? `${url}?v=${version}` : url).then((r) => {
      // the service worker's answer when the site no longer has this page's data
      if (r.status === 409) return newVersion();
      if (!r.ok) throw new Error(r.status + " " + url);
      return r.json();
    });
    p.catch(() => cache.delete(url));
    cache.set(url, p);
  }
  return cache.get(url);
}

/* ---------- moving to a new version ---------- */

const KEPT = "update-q"; // what was typed, carried over the reload
const RELOADED = "update-at";
let replaced = false; // a new service worker has taken over this page
let switching = null;

function reloadForUpdate() {
  try {
    if (input.value !== synced) sessionStorage.setItem(KEPT, input.value);
  } catch (e) { /* storage turned off */ }
  location.reload();
}

/* Waits for the new service worker (a reload before that would bring the old
   page back), then reloads. Never settles if it reloads, so no error shows. */
function newVersion() {
  switching ||= (async () => {
    // once in 30 s at most, so a half-published site cannot cause a reload loop
    if (Date.now() - Number(sessionStorage.getItem(RELOADED)) < 30000) throw new Error("still the old version");
    const sw = navigator.serviceWorker;
    const reg = await sw.getRegistration();
    if (!replaced) {
      await reg.update();
      const next = reg.installing || reg.waiting || (reg.active !== sw.controller && reg.active);
      if (next) {
        await new Promise((done, fail) => {
          const look = () => {
            if (next.state === "activated") done();
            else if (next.state === "redundant") fail(new Error("the new version did not install"));
          };
          next.addEventListener("statechange", look);
          look();
        });
      } else if (!replaced) throw new Error("no new version yet");
    }
    sessionStorage.setItem(RELOADED, String(Date.now()));
    reloadForUpdate();
    return new Promise(() => {});
  })();
  switching.catch(() => { switching = null; });
  return switching;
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

/* Words the build leaves out (vulgar or offensive, see tools/vulgar.py).
   data/meta.json carries a mark of each, never the word itself. */
function wordMark(word) { // same as fnv() in tools/vulgar.py
  let h = 2166136261;
  for (const ch of word) h = Math.imul(h ^ ch.codePointAt(0), 16777619) >>> 0;
  return h.toString(16).padStart(8, "0");
}
let removedMarks;
async function isRemoved(word) {
  removedMarks ||= new Set((await meta()).blocked);
  return removedMarks.has(wordMark(word));
}
const anyRemoved = async (words) => (await Promise.all(words.map(isRemoved))).includes(true);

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
    // 儿化 typed as a syllable of its own, as 9-key keyboards allow: naer -> 哪儿 (na3 r5)
    if (base === "r" && k > 0 && q.startsWith("er", i)) {
      const c = q[i + 2];
      const j = !(c >= "0" && c <= "9") ? i + 2 : "025".includes(c) ? i + 3 : -1;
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
    .map((h) => ({ word: h.word, py: h.sylls.map(markSyllable).join(" "), whole: h.cls < 5 }));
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

/* ---------- tone changes of 不 and 一 ---------- */

// Only what is shown changes: the data and the search keep the dictionary tones.
// The same rules are in tools/build.py for the example sentences.
const NUMERALS = "〇零一二三四五六七八九";
// words that end in 一, which keeps yī there also inside a longer entry
const YI_FINAL = ("统一 統一 唯一 惟一 专一 專一 单一 單一 划一 劃一 独一 獨一 之一 同一 均一 纯一 純一 万一 萬一 " +
  "星期一 周一 週一 礼拜一 禮拜一 初一").split(" ");

function toneOf(syllable) {
  const mark = syllable.normalize("NFD").match(/[\u0304\u0301\u030c\u0300]/);
  return mark ? "\u0304\u0301\u030c\u0300".indexOf(mark[0]) + 1 : 5;
}

/* Does 一 at chars[i] keep its first tone (numbers, dates, ordinals, word end)? */
function yiKeeps(chars, i) {
  const prev = chars[i - 1] || "";
  const next = chars[i + 1] || "";
  const rest = chars.slice(i + 1, i + 3).join("");
  const head = chars.slice(0, i + 1).join("");
  if (!next || !HAN.test(next)) return true;
  if (prev && (NUMERALS + "十第").includes(prev)) return true;
  if ((NUMERALS + "十月号號").includes(next)) return true;
  if ((prev === "月" && next === "日") || rest === "年级" || rest === "年級") return true;
  // 三万一千 is a number, not the word 万一
  return !"百千万萬亿億".includes(next) && YI_FINAL.some((w) => head.endsWith(w));
}

/* 儿化 is written as one syllable: "nǎ r" -> "nǎr". A real 儿 is spelled ér, and
   the "r" reading of 儿 by itself has no letter before it. */
const erhua = (py) => py.replace(/(?<=\p{L}) r(?!\p{L})/gu, "r");

/* The cells of an example sentence: for each word a list of [text, pinyin]. A
   suffix 儿 shares the cell of the character before it, also across words. */
function sentenceCells(parts, pinyin) {
  let i = 0;
  let last = null;
  return parts.map((word) => {
    const cells = [];
    for (const ch of word) {
      const py = pinyin[i++] || "";
      if (py === "r" && last && last[1]) {
        last[0] += ch;
        last[1] += "r";
      } else {
        last = [ch, py];
        cells.push(last);
      }
    }
    return cells;
  });
}

/* The pinyin of a word, one syllable per character, as it is said. */
function sandhi(word, py) {
  const chars = Array.from(word);
  const sylls = py.split(" ");
  // punctuation may or may not have a place of its own in the pinyin
  const at = sylls.length === chars.length ? chars.map((c, i) => i)
    : chars.map((c, i) => (HAN.test(c) ? i : -1)).filter((i) => i >= 0);
  if (at.length !== sylls.length) return py;
  const byChar = [];
  at.forEach((i, k) => { byChar[i] = sylls[k]; });
  return at.map((i, k) => {
    const s = sylls[k];
    const next = byChar[i + 1];
    const tone = next && HAN.test(chars[i + 1]) ? toneOf(next) : 0;
    if (chars[i] === "不" && /^bù$/i.test(s)) return tone === 4 ? s[0] + "ú" : s;
    if (chars[i] !== "一" || !/^yī$/i.test(s) || !tone || yiKeeps(chars, i)) return s;
    if (tone === 4 || "个個".includes(chars[i + 1])) return s[0] + "í";
    return tone < 4 ? s[0] + "ì" : s;
  }).join(" ");
}

/* Typed or pasted Chinese text: the whole text, words inside it, each character. */
async function searchHanzi(text) {
  const chars = Array.from(text).filter((c) => HAN.test(c)).slice(0, 20);
  const whole = chars.join("");
  if (await anyRemoved([text.trim(), whole])) return [];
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
  box.replaceChildren(...list.map((c, i) => {
    const body = [zh(c.word, "cand-zh"), el("span", { class: "cand-py" }, erhua(sandhi(c.word, c.py)))];
    // a word for the start of a typed sentence goes into the box (see takeWord)
    if (c.rest !== undefined) return el("button", { type: "button", class: "cand", "data-i": i }, body);
    return el("a", { class: c.words ? "cand sent" : "cand", href: c.href || wordLink(c.word), "data-i": i,
      "aria-label": c.words ? `${t("sentence")}: ${c.word}` : null }, body);
  }));
  markCurrent();
  box.scrollLeft = 0;
  box.scrollTop = 0;
  $("cands-row").hidden = !list.length;
  $("more").hidden = candidates.length <= 3;
}

/* The highlighted candidate is the entry shown below; while none is shown, it is
   the first one, which Enter opens. */
function markCurrent() {
  const plain = (hash) => { try { return decodeURIComponent(hash); } catch (e) { return hash; } };
  const shown = onPage() ? plain(location.hash) : "";
  Array.from($("cands").children).forEach((chip, i) => {
    const on = shown ? plain(chip.getAttribute("href") || "") === shown : i === 0;
    chip.classList.toggle("current", on);
    if (on && shown) chip.setAttribute("aria-current", "true");
    else chip.removeAttribute("aria-current");
  });
}

function setExpanded(on) {
  $("more").setAttribute("aria-expanded", String(on));
  $("more").textContent = t(on ? "less" : "all");
}

/* ---------- whole sentences typed in pinyin (model and decoder: ime.js) ---------- */

const sentenceLink = (words) => "#/s/" + encodeURIComponent(words.join(" "));
const onPage = () => /^#\/[ws]\//.test(location.hash); // a word or sentence is shown
const markAll = (py) => py.split(" ").map(markSyllable).join(" ");
const sentencePinyin = new Map(); // sentence link -> pinyin of each word, as decoded
let imeLoading = null;

/* The sentence model (about 1.7 MB) loads when pinyin is first typed. */
function startIME() {
  const ime = globalThis.HanziIME;
  if (!ime || ime.ready || imeLoading) return;
  try { ime.setStore(localStorage); } catch (e) { /* storage turned off */ }
  imeLoading = ime.load(getJSON).then(() => {
    if (input.value.trim() && !onPage()) runSearch(false);
  }, (err) => {
    console.warn(err);
    setTimeout(() => { imeLoading = null; }, 30000);
  });
}

/* Chinese already in the box, then pinyin (我想qushitang): [Chinese, pinyin]. */
function splitTyped(raw) {
  const m = /[a-zü][a-z0-9ü:'’ -]*$/i.exec(raw);
  const han = m ? raw.slice(0, m.index).trim() : "";
  return HAN.test(han) && !/[a-z]/i.test(han) ? [han, m[0]] : null;
}

/* When the pinyin reads as two words or more: the sentence first, then words
   that can start it. Picking one of those puts it into the box. */
function sentenceCandidates(found, q, han) {
  const ime = globalThis.HanziIME;
  if (!ime || !ime.ready) return found;
  const before = han ? ime.segment(han) : [];
  const res = ime.decode(q, { prev: before.length ? before[before.length - 1].w : "", limit: 30 });
  if (!res || !res.words.length || before.length + res.words.length < 2) return found;
  const parts = [...before, ...res.words];
  const words = parts.map((p) => p.w);
  // the dictionary has it as one word (nh -> 你好): the word list as before
  if (!han && found.some((c) => c.whole && c.word === words.join(""))) return found;
  const href = sentenceLink(words);
  const py = parts.map((p) => (p.py ? markAll(p.py) : ""));
  if (sentencePinyin.size > 300) sentencePinyin.clear();
  sentencePinyin.set(href, py);
  return [
    { word: words.join(""), py: py.join(" "), href, words },
    ...(han ? [] : found.filter((c) => c.whole)),
    ...res.first.map((f) => ({ word: f.w, py: markAll(f.py), han, before, rest: res.input.slice(f.end).replace(/^'+/, "") })),
  ];
}

/* A word picked for the start of the sentence: the rest stays pinyin. */
function takeWord(c) {
  globalThis.HanziIME.learn([c.word], c.before.length ? c.before[c.before.length - 1].w : "");
  input.value = c.han + c.word + c.rest;
  if (c.rest) {
    input.focus();
    return runSearch(false);
  }
  // all written: show the sentence (or the word)
  input.blur();
  if (!c.before.length) return open(c.word);
  const words = [...c.before.map((p) => p.w), c.word];
  const href = sentenceLink(words);
  sentencePinyin.set(href, [...c.before.map((p) => (p.py ? markAll(p.py) : "")), c.py]);
  fromSearch = true;
  location.hash = href;
}

/* A picked sentence or typed word teaches the model what this user writes. */
function learnPick(c) {
  const ime = globalThis.HanziIME;
  if (ime && ime.ready && (c.words || !HAN.test(input.value))) ime.learn(c.words || [c.word]);
}

async function runSearch(openHanzi) {
  const no = ++searchNo;
  const raw = input.value.trim();
  $("clear").hidden = !raw;
  setExpanded(false);
  const typed = splitTyped(raw);
  const isHan = HAN.test(raw) && !typed;
  const q = isHan ? "" : normalize(typed ? typed[1] : raw);
  if (q) startIME();
  if (!isHan && !q) {
    candidates = [];
    renderCandidates();
    if (raw) message(t("typeLatin"));
    else if (!onPage()) route();
    return;
  }
  try {
    let found = isHan ? await searchHanzi(raw) : sentenceCandidates(await searchPinyin(q), q, typed ? typed[0] : "");
    // the sentence model can still spell a removed word out of single characters
    const removed = await Promise.all(found.map((c) => isRemoved(c.word)));
    found = found.filter((c, i) => !removed[i]);
    if (no !== searchNo) return;
    candidates = found;
    renderCandidates();
    if (!found.length) message(t("noMatch", { q: raw }), true);
    else if (isHan && openHanzi) open(found[0].word, true);
    else if (!onPage()) {
      message(t("tapCandidate"));
    }
  } catch (err) {
    if (no === searchNo) message(t("loadFail"));
    console.warn(err);
  }
}

function message(text, noResult = false) {
  stopWriter();
  routeNo++;
  main.replaceChildren(noResult ? el("div", { class: "empty-result" }, artwork("not-found", 600, 600), el("p", { class: "hint" }, text)) : el("p", { class: "hint" }, text));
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

/* The board takes touches only while practising; otherwise a swipe on it
   scrolls the page (see .writer in style.css). */
function setScrollLock(box, on) {
  box.classList.toggle("practicing", on);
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

/* Static "stroke by stroke" boxes from the stroke data that the animation already loaded.
   Box i: strokes before i grey, stroke i in the accent colour, strokes after i faint;
   the last box shows the finished character. */
const SVGNS = "http://www.w3.org/2000/svg";
function strokeBox(paths, i) {
  const svg = document.createElementNS(SVGNS, "svg");
  svg.setAttribute("viewBox", "0 0 1024 1024");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("focusable", "false");
  const g = document.createElementNS(SVGNS, "g");
  g.setAttribute("transform", "scale(1,-1) translate(0,-900)"); // the data has y pointing up
  paths.forEach((d, k) => {
    const p = document.createElementNS(SVGNS, "path");
    p.setAttribute("d", d);
    p.setAttribute("class", i >= paths.length ? "sg-done" : k < i ? "sg-before" : k === i ? "sg-now" : "sg-after");
    g.append(p);
  });
  svg.append(g);
  return svg;
}

const GRIDKEY = "hanzi-grid";
let gridOpen = true;
try { gridOpen = localStorage.getItem(GRIDKEY) !== "0"; } catch (e) { /* storage turned off */ }

function strokeGrid(paths, pick) {
  const n = paths.length;
  const list = el("div", { class: "sgrid" });
  paths.forEach((d, i) => list.append(el("button", { type: "button", class: "sbox",
    "aria-label": t("strokeOf", { i: i + 1, n }), onclick: () => pick(i) },
    strokeBox(paths, i), el("span", {}, t("strokeNo", { i: i + 1 })))));
  list.append(el("button", { type: "button", class: "sbox done", "aria-label": t("strokeDone"), onclick: () => pick(n) },
    strokeBox(paths, n), el("span", {}, t("strokeDone"))));
  return list;
}

function strokeSection(chars) {
  const tabs = el("div", { class: "tabs", role: "tablist" });
  const stage = el("div", { class: "stage" });
  const info = el("p", { class: "stroke-info" });
  const status = el("p", { class: "stroke-status", "aria-live": "polite" });
  const buttons = el("div", { class: "buttons" });
  const gridBody = el("div", { class: "sgrid-body" });
  const gridToggle = el("button", { type: "button", class: "sgrid-toggle" });
  const showGrid = (open) => {
    gridBody.hidden = !open;
    gridToggle.setAttribute("aria-expanded", String(open));
    gridToggle.replaceChildren(el("span", {}, t("strokeGrid")), icon(open ? "chevron-up" : "chevron-down"));
  };
  gridToggle.onclick = () => {
    gridOpen = gridBody.hidden;
    try { localStorage.setItem(GRIDKEY, gridOpen ? "1" : "0"); } catch (e) { /* storage turned off */ }
    showGrid(gridOpen);
  };
  showGrid(gridOpen);
  const gridPart = el("div", { class: "sgrid-part", hidden: true }, gridToggle, gridBody);
  const section = el("section", { class: "card strokes" }, el("h2", {}, t("strokeOrder")),
    chars.length > 1 ? tabs : null, stage, info, buttons, status, gridPart,
    el("p", { class: "strokes-link" }, el("a", { href: "#/strokes" }, icon("brush-draw"), " " + t("strokesTitle"))));
  let current = 0;
  let drawn = null; // character and size of the writer on screen
  // the card padding grows on wide screens, so measure it instead of assuming 16px a side
  const pad = () => {
    const cs = typeof getComputedStyle === "function" ? getComputedStyle(section) : null;
    const p = cs ? (parseFloat(cs.paddingLeft) || 0) + (parseFloat(cs.paddingRight) || 0) : 0;
    return p || 32;
  };
  const fit = () => Math.max(220, Math.min(320, section.clientWidth - pad()));

  async function show(ch) {
    const mine = ++current;
    drawn = null;
    stopWriter();
    stage.replaceChildren();
    buttons.replaceChildren();
    status.textContent = "";
    info.textContent = "";
    gridPart.hidden = true;
    gridBody.replaceChildren();
    const rec = await lookup(ch);
    if (mine !== current || !section.isConnected) return;
    const facts = [];
    if (rec && rec.n) facts.push(t("strokeCount", { n: rec.n }));
    if (rec && rec.rad) facts.push(t("radical", { r: rec.rad }));
    info.textContent = facts.join(" · ");
    const missing = () => {
      stage.replaceChildren(el("p", { class: "nodata" }, zh(ch, "nodata-char"),
        el("br"), t("noStrokes")));
      buttons.replaceChildren();
    };
    if (!rec || !rec.n) return missing();
    let data;
    try {
      data = await getJSON(strokeURL(ch));
    } catch (e) {
      if (mine === current) status.textContent = t("strokeLoadFail");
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
      strokeAnimationSpeed: 0.5,
      delayBetweenStrokes: 600,
      strokeHighlightSpeed: 0.5, // the hint after mistakes in practice mode
      charDataLoader: () => data,
    });
    const w = writer;
    let step = 0;

    // Strokes that are already written are kept as a plain SVG layer on top of the writer, so that
    // "strokes 1..i-1" appear at once without any animation. HanziWriter has no call for that.
    const base = document.createElementNS(SVGNS, "svg");
    base.setAttribute("viewBox", `0 0 ${size} ${size}`);
    base.setAttribute("aria-hidden", "true");
    base.setAttribute("focusable", "false");
    base.classList.add("sbase");
    const baseG = document.createElementNS(SVGNS, "g");
    const k = (size - 24) / 1024; // padding 12 on each side, as given to the writer
    baseG.setAttribute("transform", `translate(12 12) scale(${k}) scale(1 -1) translate(0 -900)`);
    baseG.setAttribute("fill", dark ? "#eeeae4" : "#222222");
    base.append(baseG);
    box.append(base);
    let onScreen = -1; // strokes 1..onScreen are on screen for sure; -1 when not known
    const showBase = (n) => {
      baseG.replaceChildren(...data.strokes.slice(0, n).map((d) => {
        const path = document.createElementNS(SVGNS, "path");
        path.setAttribute("d", d);
        return path;
      }));
    };
    // draw stroke i after the ones before it: nothing is cleared when they are already there
    const drawStroke = async (i, mine) => {
      if (onScreen !== i) {
        w.hideCharacter({ duration: 0 });
        showBase(i);
      }
      onScreen = -1;
      step = i + 1;
      status.textContent = t("strokeOf", { i: i + 1, n: rec.n });
      await w.animateStroke(i);
      if (mine === picked) onScreen = i + 1;
    };

    let practiceButton = null;
    const practising = (on) => {
      setScrollLock(box, on);
      practiceButton.replaceChildren(icon(on ? "stop-close" : "pencil-practise"), " " + t(on ? "stopPractice" : "practice"));
      practiceButton.setAttribute("aria-pressed", String(on));
    };
    let picked = 0; // counts taps on the boxes, so an older tap stops when a newer one comes
    const reset = () => { picked++; w.cancelQuiz(); w.pauseAnimation(); step = 0; practising(false); onScreen = -1; showBase(0); };
    const play = () => {
      reset();
      w.resumeAnimation();
      status.textContent = "";
      w.showOutline();
      w.animateCharacter();
    };
    const one = () => {
      const mine = ++picked;
      w.cancelQuiz();
      practising(false);
      w.resumeAnimation();
      return drawStroke(step === 0 || step >= rec.n ? 0 : step, mine);
    };
    const pickStroke = (i) => {
      if (i >= rec.n) { play(); return Promise.resolve(); } // the last box: the whole animation
      const mine = ++picked;
      w.cancelQuiz();
      practising(false);
      w.resumeAnimation();
      return drawStroke(i, mine);
    };
    gridBody.replaceChildren(strokeGrid(data.strokes, pickStroke));
    gridPart.hidden = false;
    const practice = () => {
      if (box.classList.contains("practicing")) { // second tap: stop
        play();
        return;
      }
      reset();
      practising(true);
      w.resumeAnimation();
      status.textContent = t("practiceStart", { n: rec.n });
      w.quiz({
        showHintAfterMisses: 2,
        onCorrectStroke: (s) => {
          if (s.strokesRemaining) status.textContent = t("practiceRight", { n: s.strokesRemaining });
        },
        onMistake: (s) => { status.textContent = t("practiceWrong", { i: s.strokeNum + 1 }); },
        onComplete: (s) => {
          practising(false);
          status.replaceChildren(icon("check-done"), " " + t("practiceDone", { n: s.totalMistakes }));
        },
      });
    };
    practiceButton = el("button", { type: "button", "aria-pressed": "false", onclick: practice }, icon("pencil-practise"), " " + t("practice"));
    buttons.replaceChildren(
      el("button", { type: "button", class: "primary", onclick: play }, icon("play"), " " + t("play")),
      el("button", { type: "button", onclick: one }, t("step")),
      practiceButton);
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

/* The sentences chosen at build time for a language (up to 3), each with its
   translation in that language, or else in English. */
function examplesFor(rec, lang) {
  // Chinese: the sentences chosen for English, without a translation line
  const bare = lang === "zh";
  return (((rec && rec.xl) || {})[bare ? "en" : lang] || []).map((i) => {
    const [text, pinyin, translations, id] = rec.ex[i];
    if (bare) return { text, pinyin, id, lang: null, translated: null };
    const used = translations[lang] ? lang : "en";
    // translation id 0 marks a machine translation (data-src/th-sentences.json)
    const [translated, translationId] = translations[used];
    return { text, pinyin, id, lang: used, translated, machine: !translationId };
  });
}

function sentence({ text, pinyin, id, lang, translated, machine }) {
  const line = el("p", { class: "ex-zh", lang: "zh-CN" });
  for (const cells of sentenceCells(words(text), pinyin)) {
    if (!cells.length) continue;
    // every character gets a cell of the same width with its pinyin centred under it
    line.append(el("span", { class: "w" }, cells.map(([ch, py]) =>
      py ? el("span", { class: Array.from(ch).length > 1 ? "syl er" : "syl" }, el("span", {}, ch),
        el("span", { class: "syl-py", lang: "zh-Latn" }, py)) : ch)));
  }
  return el("li", {}, el("div", { class: "ex-line" }, line, speakButton(text)),
    translated ? el("p", { class: "ex-tr", lang }, translated) : null,
    el("p", { class: "ex-src" }, translated ? t(machine ? "translationMachine" : lang === LANG ? "translation" : "translationFallback") + " · " : null,
      el("a", { href: `https://tatoeba.org/sentences/show/${id}`, target: "_blank", rel: "noopener" }, `Tatoeba #${id}`)));
}

// Thai, Russian and French meanings: one string per word and language, senses
// separated by ";". "(pinyin)" at the end of a sense says which reading it is:
//   Thai, French: it covers that sense only; plain senses are of the first reading.
//   Russian: it also covers the plain senses before it, back to the last tag.
// Returns one text per reading shown, or null when plain senses are left for the
// first reading although it is also named: then it is unclear which reading they
// mean, and the line is shown whole.
const GROUP_TAGS = new Set(["ru"]);

// pinyin without tones, to recognise a neutral-tone form such as (bo) for bó
const toneless = (py) => py.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

function splitSenses(text, own, readings, grouped) {
  const known = own.map((r) => r[0].toLowerCase());
  const shown = readings.map((r) => r[0]);
  const out = shown.map(() => []);
  const first = known[0] || (shown[0] || "").toLowerCase();
  const indexOf = (py) => {
    const i = shown.indexOf(py);
    return i >= 0 ? i : shown.findIndex((p) => p.toLowerCase() === py);
  };
  const add = (py, senses) => {
    const i = indexOf(py);
    if (i >= 0) out[i].push(...senses.filter(Boolean));
  };
  let waiting = []; // plain senses before a tag (grouped style)
  let plain = false;
  let namedFirst = false;
  for (let part of (text || "").split(";")) {
    part = part.trim();
    if (!part) continue;
    const tag = part.match(/\s*\(([^()]+)\)$/);
    // "(háng)" or "(huò / huó)"; other brackets are part of the meaning
    const tagged = tag ? tag[1].split("/").map((x) => x.trim().toLowerCase()) : [];
    if (tagged.length && tagged.every((x) => known.includes(x))) {
      namedFirst ||= tagged.includes(known[0]);
      const senses = [...waiting, part.slice(0, tag.index)];
      for (const py of tagged) add(py, senses);
    } else {
      // a form that is not in the dictionary stays visible, under the reading
      // spelled the same, preferably one that has no meaning yet
      const same = tag ? known.filter((k) => toneless(k) === toneless(tag[1])) : [];
      if (same.length) {
        add(same.find((k) => indexOf(k) >= 0 && !out[indexOf(k)].length) || same[0], [...waiting, part]);
      } else if (grouped) {
        waiting.push(part);
        continue;
      } else {
        plain = true;
        add(first, [part]);
      }
    }
    waiting = [];
  }
  if (waiting.length) {
    plain = true;
    add(first, waiting);
  }
  if (plain && namedFirst) return null;
  return out.map((parts) => parts.join("; "));
}

/* What to show of a record in one language: `own` holds that language's text per
   reading, `whole` a line that cannot be split. English has neither, because the
   CC-CEDICT list is always shown. */
function meaningPlan(rec, readings, lang) {
  // French without a text of its own: the CFDICT lists, already split by reading.
  // `extra` holds readings that CC-CEDICT does not have.
  if (lang === "fr" && rec && !rec.fr && (rec.frd || rec.frx)) {
    const lists = rec.frd || {};
    const own = readings.map((r) => lists[r[0]] || "");
    // a traditional form shows only some readings: no extras of other forms then
    const extra = rec.r && rec.r.length === readings.length ? rec.frx || [] : [];
    return { own, whole: null, extra, any: extra.length > 0 || own.some(Boolean) };
  }
  const text = lang === "en" ? "" : (rec && rec[lang]) || "";
  const split = splitSenses(text, (rec && rec.r) || [], readings, GROUP_TAGS.has(lang));
  const own = split || readings.map(() => "");
  const whole = split ? null : text;
  return { own, whole, any: Boolean(whole) || own.some(Boolean) };
}

function meanings(word, rec, readings) {
  const { own, whole, extra, any } = meaningPlan(rec, readings, LANG);
  const english = LANG === "en" || LANG === "zh"; // no Chinese definitions: the CC-CEDICT list
  const label = (text) => el("p", { class: "label" }, text);
  const cfdict = (glosses) => el("ul", { class: "own", lang: "fr" }, glosses.map((g) => el("li", {}, g)));
  const ownText = (text) => Array.isArray(text) ? [label("Français (CFDICT)"), cfdict(text)]
    : [label(LANG_NAMES[LANG]), el("p", { class: "own", lang: LANG }, text)];
  const cedict = () => label("English (CC-CEDICT)");
  return el("section", { class: "card meanings" }, el("h2", {}, t("meaning")),
    english ? cedict() : any ? null : label(t("noMeaning")),
    whole ? ownText(whole) : null,
    el("ol", { class: "readings" }, readings.map(([py, trads, defs], i) =>
      el("li", {},
        el("div", { class: "reading-head" }, el("span", { class: "reading-py" }, erhua(py)),
          trads.some((x) => x !== word) ? el("span", { class: "trad" }, t("traditional", { forms: "" }),
            zh(trads.join(" / "), "", "zh-TW")) : null),
        own[i] ? [ownText(own[i]), cedict()]
          : whole ? cedict() : !english && any ? label(t("noMeaning")) : null,
        defs.length ? el("ul", { lang: "en" }, defs.map((d) => el("li", {}, d.replace(/\[[^\]]*\]/g, erhua))))
          : el("p", { class: "muted" }, t("noEnglish"))))),
    (extra || []).map(([py, glosses]) => [el("div", { class: "reading-head" }, el("span", { class: "reading-py" }, erhua(py))),
      label("Français (CFDICT)"), cfdict(glosses)]));
}

// The interface can be Chinese, but the dictionary has no Chinese definitions:
// its texts are then the English ones, and are marked as English.
const dataLang = () => (LANG === "zh" ? "en" : LANG);
const foreign = () => (LANG === "zh" ? "en" : null);

const HSK_CHUNK = 500; // words per data/hsk file, same as tools/build.py
/* ---------- parts of a character: 很 = 彳 + 艮 ---------- */

const IDS_ARITY = { "⿲": 3, "⿳": 3 };
for (const c of "⿰⿱⿴⿵⿶⿷⿸⿹⿺⿻") IDS_ARITY[c] = 2;

// First-level parts of an ideographic description sequence, or null when one is unknown or itself a description.
function firstLevelParts(seq) {
  const chars = Array.from(seq || "");
  const arity = IDS_ARITY[chars[0]];
  if (!arity || chars.length !== arity + 1) return null;
  const list = chars.slice(1);
  return list.every((c) => !IDS_ARITY[c]) && list.some((c) => c !== "？") ? list : null; // ？ = a part nobody has named
}

// The parts card of one character; null when its parts are unknown or the data cannot be loaded.
async function partsSection(ch) {
  let table, texts;
  try {
    [table, texts] = await Promise.all([getJSON("data/parts.json"), getJSON(`data/comp-${dataLang()}.json`)]);
  } catch (e) {
    return null;
  }
  const row = table[ch];
  const list = row && firstLevelParts(row[0]);
  if (!list || !list.every((p) => p === "？" || texts[p])) return null;
  const card = (p) => {
    if (p === "？") return el("div", { class: "part-card unknown" }, el("span", { class: "part-head" }, zh("？")));
    const [stands, name, pinyin, link, meaning, usage] = texts[p];
    const role = p === row[2] ? "partsMeaningTag" : p === row[3] ? "partsSoundTag" : "";
    const kids = [
      el("span", { class: "part-head" }, zh(p),
        pinyin ? el("span", { class: "part-py" }, pinyin) : null,
        role ? el("span", { class: "part-tag " + (role === "partsSoundTag" ? "sound" : "meaning") }, t(role)) : null),
      stands || name ? el("span", { class: "part-form" }, [stands ? t("partsStandsFor", { c: stands }) : "", stands && name ? " · " : "", name]) : null,
      meaning ? el("span", { class: "part-meaning", lang: foreign() }, meaning) : null,
      usage ? el("span", { class: "part-usage", lang: foreign() }, usage) : null,
    ];
    return link ? el("a", { class: "part-card", href: wordLink(link), "aria-label": t("partsOpen", { c: link }) }, kids)
      : el("div", { class: "part-card" }, kids);
  };
  return el("section", { class: "card parts" }, el("h2", {}, t("partsTitle")),
    el("p", { class: "parts-formula" }, zh(ch), " = ", list.map((p, i) => [i ? " + " : "", zh(p)])),
    el("div", { class: "part-cards" }, list.map(card)));
}

let routeNo = 0;

async function showWord(word) {
  const no = ++routeNo;
  stopWriter();
  let rec, readings, simp = null, simpRec = null;
  try {
    if (await isRemoved(word)) {
      if (no === routeNo) message(t("noMatch", { q: word }), true);
      return;
    }
    rec = await lookup(word);
    readings = await readingsOf(word, rec);
    simp = rec && rec.s && rec.s.find((s) => s !== word);
    simpRec = simp ? await lookup(simp) : null;
  } catch (e) {
    if (no === routeNo) main.replaceChildren(el("p", { class: "hint" }, t("wordLoadFail")));
    return;
  }
  if (no !== routeNo) return;

  const tradOnly = Boolean(rec && rec.s && !(rec.r && rec.r.length));
  const lang = tradOnly ? "zh-TW" : "zh-CN";
  const chars = Array.from(word).filter((c) => HAN.test(c));
  // examples, usage and meanings of a traditional form come from the simplified entry
  const source = tradOnly && simpRec ? simpRec : rec || {};

  const head = el("section", { class: "head" },
    el("h1", {}, zh(word, Array.from(word).length > 4 ? "long" : "", lang)),
    el("p", { class: "pinyin" },
      readings.length ? [...new Set(readings.map((r) => erhua(sandhi(word, r[0].toLowerCase()))))].join(" / ") : null,
      readings.length ? " " : null, speakButton(word), speedToggle()),
    word === "不" || word === "一" ? el("p", { class: "muted tone-note" }, t(word === "不" ? "noteBu" : "noteYi")) : null,
    rec && rec.hsk ? el("a", { class: "badge", href: "#/hsk/" + rec.hsk, "aria-label": t("hskOpenLevel", { n: rec.hsk === 7 ? "7–9" : rec.hsk }) },
      "HSK " + (rec.hsk === 7 ? "7–9" : rec.hsk)) : null);

  const parts = [head];
  if (tradOnly) {
    parts.push(el("p", { class: "notice" }, zh(word, "", "zh-TW"), ` ${t("isTraditionalOf")} `,
      rec.s.map((s, i) => [i ? " / " : "", el("a", { href: wordLink(s) }, zh(s))])));
  } else if (simp) {
    parts.push(el("p", { class: "notice" }, zh(word), ` ${t("alsoTraditionalOf")} `,
      rec.s.map((s, i) => [i ? " / " : "", el("a", { href: wordLink(s) }, zh(s))])));
  }
  if (!readings.length) {
    parts.push(el("div", { class: "empty-result" }, artwork("not-found", 600, 600), el("p", { class: "notice" }, t("notFound"))));
  }

  const strokes = chars.length ? strokeSection(chars) : null;
  if (strokes) parts.push(strokes.section);
  if (readings.length) parts.push(meanings(word, source, readings));

  if (chars.length > 1) {
    const rows = await Promise.all(chars.map(async (c) => {
      const r = await lookup(c);
      const rs = await readingsOf(c, r);
      return el("span", { class: "chip-say" }, el("a", { class: "chip", href: wordLink(c) }, zh(c, "", lang),
        el("span", {}, rs.length ? rs.map((x) => x[0].toLowerCase()).filter((x, i, a) => a.indexOf(x) === i).join(" / ") : "")),
        speakButton(c));
    }));
    if (no !== routeNo) return;
    parts.push(el("section", { class: "card chars" }, el("h2", {}, t("charsInWord")), el("div", { class: "chips" }, rows)));
  }

  // the parts card is loaded after the page is shown, so it never delays the entry
  const holder = Array.from(word).length === 1 && chars.length === 1 ? el("div", { hidden: true }) : null;
  if (holder) parts.push(holder);

  if (source.cl || source.cw) {
    parts.push(el("section", { class: "card usage" }, el("h2", {}, t("usage")),
      source.cl ? el("p", { class: "cl" }, t("measureWords") + " ",
        source.cl.map(([c, py], i) => [i ? "、" : "", el("a", { href: wordLink(c) }, zh(c)), ` (${erhua(py)})`])) : null,
      source.cw ? [el("h3", {}, t("commonWords")),
        el("div", { class: "chips" }, source.cw.map(([w, py]) =>
          el("a", { class: "chip", href: wordLink(w) }, zh(w), el("span", {}, erhua(sandhi(w, py))))))] : null));
  }

  const examples = examplesFor(source, LANG);
  if (examples.length) {
    parts.push(el("section", { class: "card examples-card" }, el("h2", {}, t("examples")),
      el("ul", { class: "examples" }, examples.map(sentence)),
      el("p", { class: "muted" }, t("pinyinNote"))));
  }

  // wide screens: strokes, characters and parts on one side, meanings and examples on the other.
  // On a phone both columns are display: contents and CSS order keeps the one-column order.
  const cls = (p) => (p && (p.className || (p.getAttribute && p.getAttribute("class")))) || "";
  const has = (p, ...names) => cls(p).split(" ").some((c) => names.includes(c));
  const isSide = (p) => p === holder || has(p, "strokes", "chars");
  const isTop = (p) => has(p, "head", "notice");
  const cols = el("div", { class: "entry-cols" },
    el("div", { class: "entry-side" }, parts.filter((p) => !isTop(p) && isSide(p))),
    el("div", { class: "entry-body" }, parts.filter((p) => !isTop(p) && !isSide(p))));
  main.replaceChildren(...parts.filter(isTop), cols);
  document.title = word + " · " + t("appName");
  if (strokes) strokes.start();
  if (holder) {
    partsSection(word).then((section) => {
      if (!section || no !== routeNo) return;
      if (holder.replaceWith) holder.replaceWith(section);
    });
  }
  window.scrollTo(0, 0);
}

/* A sentence from the pinyin box: every word and character opens its entry. */
async function showSentence(words, link) {
  const no = ++routeNo;
  stopWriter();
  try {
    if (await anyRemoved([words.join(""), ...words])) {
      if (no === routeNo) message(t("noMatch", { q: words.join("") }), true);
      return;
    }
  } catch (e) { /* offline without the data: the lookup below reports it */ }
  if (no !== routeNo) return;
  let pinyin = sentencePinyin.get(link);
  if (!pinyin) {
    // opened from a link or the history: the first dictionary reading
    try {
      // unspaced Chinese (#/s/我不要) is cut into words as the sentence IME does
      let said = [];
      if (words.length === 1 && Array.from(words[0]).length > 1) {
        startIME();
        await imeLoading;
        const ime = globalThis.HanziIME;
        if (ime && ime.ready) {
          const seg = ime.segment(words[0]);
          words = seg.map((p) => p.w);
          said = seg.map((p) => (p.py ? markAll(p.py) : ""));
        }
      }
      pinyin = await Promise.all(words.map(async (w, i) => {
        if (said[i]) return said[i];
        const rs = await readingsOf(w, await lookup(w));
        return rs.length ? rs[0][0].toLowerCase() : "";
      }));
    } catch (e) {
      if (no === routeNo) main.replaceChildren(el("p", { class: "hint" }, t("wordLoadFail")));
      return;
    }
    if (no !== routeNo) return;
  }
  // one syllable per character, as said in the whole sentence
  const text = words.join("");
  const sylls = words.flatMap((w, i) => {
    const n = Array.from(w).length;
    const own = pinyin[i] ? pinyin[i].split(" ") : [];
    return Array.from({ length: n }, (_, k) => (own.length === n ? own[k] : ""));
  });
  const said = sandhi(text, sylls.join(" ")).split(" ");
  const wordPy = [];
  let at = 0;
  for (const w of words) {
    const n = Array.from(w).length;
    wordPy.push(erhua(said.slice(at, at + n).filter(Boolean).join(" ")));
    at += n;
  }
  const line = el("h1", { class: "ex-zh sent-zh", lang: "zh-CN" });
  for (const cells of sentenceCells(words, said)) {
    line.append(el("span", { class: "w" }, cells.map(([ch, py]) =>
      el("span", { class: Array.from(ch).length > 1 ? "syl er" : "syl" }, el("span", {}, ch),
        el("span", { class: "syl-py", lang: "zh-Latn" }, py)))));
  }
  const chip = (w, py) => el("a", { class: "chip", href: wordLink(w) }, zh(w), el("span", {}, py));
  const chars = new Map();
  Array.from(text).forEach((ch, i) => { if (HAN.test(ch) && !chars.has(ch)) chars.set(ch, said[i] || ""); });
  main.replaceChildren(
    el("section", { class: "head" }, line, el("p", { class: "say" }, speakButton(text), speedToggle())),
    el("section", { class: "card" }, el("h2", {}, t("wordsInSentence")),
      el("div", { class: "chips" }, words.map((w, i) => chip(w, wordPy[i])))),
    el("section", { class: "card" }, el("h2", {}, t("charsInSentence")),
      el("div", { class: "chips" }, [...chars].map(([ch, py]) => chip(ch, erhua(py))))));
  document.title = text + " · " + t("appName");
  window.scrollTo(0, 0);
}

/* ---------- other pages ---------- */

function home() {
  const feature = (key) => el("li", {}, t(key));
  const entry = (hash, zh, py) => el("a", { class: "chip", href: hash }, el("span", { class: "zh", lang: "zh-CN" }, zh), el("span", {}, py));
  main.replaceChildren(el("section", { class: "card welcome" },
    el("div", { class: "welcome-hero" }, artwork("hero", 1200, 675, "hero-art"), el("div", { class: "hero-copy" }, el("h2", {}, t("welcomeTitle")), el("p", { class: "lead" }, t("welcomeLead")))),
    el("ul", { class: "features" },
      feature("wfStrokes"), feature("wfPinyin"), feature("wfDraw"),
      feature("wfMeaning"), feature("wfExamples")),
    el("div", { class: "home-links" },
      el("a", { class: "hsk-card", href: "#/pinyin" },
        artwork("card-pinyin", 800, 400, "home-art"), el("span", {}, el("strong", {}, t("pyTitle")), el("br"), t("pyHomeText"))),
      el("a", { class: "hsk-card", href: "#/chat" },
        artwork("card-chat", 800, 400, "home-art"), el("span", {}, el("strong", {}, t("chatTitle")), el("br"), t("chatHomeText"))),
      el("a", { class: "hsk-card", href: "#/hsk" },
        artwork("card-hsk", 800, 400, "home-art"), el("span", {}, el("strong", {}, t("hskTitle")), el("br"), t("hskCardText"))),
      el("a", { class: "hsk-card", href: "#/cards" },
        artwork("card-flashcards", 800, 400, "home-art"), el("span", {}, el("strong", {}, t("cardsTitle")), el("br"), t("cardsHomeText"))),
      el("a", { class: "hsk-card", href: "#/strokes" },
        artwork("card-draw", 800, 400, "home-art"), el("span", {},el("strong", {}, t("strokesTitle")), el("br"), t("strokesHomeText")))),
    el("h3", {}, t("welcomeTry")),
    el("div", { class: "chips" },
      entry("#/w/" + encodeURIComponent("你好"), "你好", "nǐ hǎo"),
      entry("#/w/" + encodeURIComponent("我们"), "我们", "wǒmen"),
      entry("#/s/" + encodeURIComponent("我想去食堂"), "我想去食堂", "wǒ xiǎng qù shítáng")),
    el("p", { class: "sources" }, t("welcomeSources") + " ", el("a", { href: "#/about" }, t("navAbout")), LANG === "th" ? "" : LANG === "zh" ? "。" : ".")));
  document.title = t("pageTitle");
}

/* ---------- basic strokes (#/strokes) ---------- */

/* The picture of a stroke: its outline cut out of an example character at build time
   (tools/build_strokes.py), so it needs no font; a stroke without one shows its Unicode character. */
function brush(row, cls) {
  if (!row.g) return el("span", { class: cls + " brush-text", lang: "zh-CN", "aria-hidden": "true" }, row.u);
  const svg = document.createElementNS(SVGNS, "svg");
  svg.setAttribute("viewBox", row.g.vb.join(" "));
  svg.setAttribute("class", cls);
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("focusable", "false");
  const path = document.createElementNS(SVGNS, "path");
  path.setAttribute("d", row.g.d);
  svg.append(path);
  return svg;
}

const nameLine = (row) => [el("span", { class: "sn-zh", lang: "zh-CN" }, row.zh), el("span", { class: "sn-py" }, row.py)];

async function strokesPage() {
  const no = ++routeNo;
  document.title = t("strokesTitle") + " · " + t("appName");
  window.scrollTo(0, 0);
  const card = el("section", { class: "card strokes-page" }, el("h2", {}, t("strokesTitle")),
    el("p", { class: "lead" }, t("strokesLead")));
  main.replaceChildren(card);
  let data;
  try {
    data = await getJSON("data/strokes.json");
  } catch (e) {
    if (no === routeNo) card.append(el("p", { class: "hint" }, t("strokeLoadFail")));
    return;
  }
  if (no !== routeNo) return;
  const byN = Object.fromEntries(data.strokes.map((r) => [r.n, r]));
  const lis = {}; // stroke number -> its card, for the circle
  let openCard = null;

  const closeDemo = () => {
    stopWriter();
    if (!openCard) return;
    openCard.querySelector(".stroke-demo").replaceChildren();
    openCard.querySelector(".stroke-demo").hidden = true;
    openCard.querySelector(".stroke-play").setAttribute("aria-expanded", "false");
    openCard = null;
  };
  // Draws the stroke on its example character: the other strokes are only outlines, this one is written.
  async function showDemo(row, li) {
    closeDemo();
    openCard = li;
    const demo = li.querySelector(".stroke-demo");
    li.querySelector(".stroke-play").setAttribute("aria-expanded", "true");
    demo.hidden = false;
    const g = row.g;
    let chData;
    try {
      chData = await getJSON(strokeURL(g.ch));
    } catch (e) {
      if (openCard === li) demo.replaceChildren(el("p", { class: "stroke-status" }, t("strokeLoadFail")));
      return;
    }
    if (openCard !== li || no !== routeNo) return;
    const size = 160;
    const under = strokeBox(chData.strokes, g.i - 1);
    under.setAttribute("class", "demo-under");
    under.querySelector(".sg-now").setAttribute("class", "sg-after");
    const holder = el("div", { class: "demo-writer" });
    const box = el("div", { class: "demo-box", lang: "zh-CN" }, under, holder);
    box.style.width = box.style.height = size + "px";
    const again = el("button", { type: "button", class: "demo-again" }, t("strokesReplay"));
    demo.replaceChildren(box, el("p", { class: "demo-caption" }, t("strokesIn", { ch: "" }),
      el("a", { href: wordLink(g.ch), lang: "zh-CN" }, g.ch)), again);
    const dark = matchMedia("(prefers-color-scheme: dark)").matches;
    const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const w = HanziWriter.create(holder, g.ch, {
      width: size, height: size, padding: 0, showCharacter: false, showOutline: false,
      strokeColor: dark ? "#ff8a80" : "#b3261e", strokeAnimationSpeed: reduced ? 20 : 0.6,
      charDataLoader: () => chData,
    });
    writer = w;
    const play = () => { w.hideCharacter({ duration: 0 }); w.animateStroke(g.i - 1); };
    again.onclick = play;
    play();
  }
  const toggle = (row, li, forceOpen) => {
    if (!row.g) return; // 撇钩 has no example character in the stroke data to animate
    if (openCard === li && !forceOpen) return closeDemo();
    if (openCard !== li) showDemo(row, li);
  };

  // 1. the eight basic strokes in a circle
  const ring = el("ul", { class: "ring" });
  data.basic.forEach((b, i) => {
    const row = byN[b.n];
    const a = -Math.PI / 2 + (i * 2 * Math.PI) / data.basic.length;
    const item = el("li", {}, el("button", { type: "button", class: "ring-item", "aria-label": b.zh + " " + b.py,
      onclick: () => {
        const li = lis[b.n];
        toggle(row, li, true);
        li.scrollIntoView({ block: "center", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
      } },
      brush(row, "brush"), el("span", { class: "sn" }, nameLine(b))));
    item.style.left = (50 + 40 * Math.cos(a)).toFixed(2) + "%";
    item.style.top = (50 + 40 * Math.sin(a)).toFixed(2) + "%";
    ring.append(item);
  });
  ring.append(el("li", { class: "ring-mid", "aria-hidden": "true" }, el("span", { class: "sn-zh", lang: "zh-CN" }, "笔画"), el("span", { class: "sn-py" }, "bǐhuà")));
  card.append(el("h3", {}, t("strokesBasic")), ring, el("p", { class: "muted strokes-note" }, t("strokesFormNote")));

  // 2. all strokes, grouped by class
  card.append(el("h3", {}, t("strokesAll")));
  const groups = el("div", { class: "stroke-groups" });
  card.append(groups);
  data.classes.forEach((cls, ci) => {
    const list = el("ul", { class: "stroke-list" });
    data.strokes.filter((r) => r.cls === ci).forEach((row) => {
      const how = row.how[LANG] || row.how.en;
      const links = row.ex.length
        ? row.ex.map((ch) => el("span", { class: "ex-item" }, el("a", { href: wordLink(ch), lang: "zh-CN" }, ch),
          (row.exRare || []).includes(ch) ? el("small", {}, t("strokesRare")) : null))
        : [el("span", { class: "muted" }, t("strokesNoExample"))];
      const li = el("li", { class: "stroke-card", id: "stroke-" + row.n },
        el("button", { type: "button", class: "stroke-play", "aria-expanded": "false",
          "aria-label": t("strokesPlay", { name: row.zh + " " + row.py }), onclick: () => toggle(row, li) },
          brush(row, "brush"), el("span", { class: "sn" }, nameLine(row)),
          row.rare ? el("span", { class: "badge" }, t("strokesRare")) : null),
        el("p", { class: "how", lang: foreign() }, how),
        el("p", { class: "stroke-ex" }, el("span", { class: "muted" }, t("strokesExamples") + " "), links),
        el("div", { class: "stroke-demo", hidden: true, "aria-live": "polite" }));
      lis[row.n] = li;
      list.append(li);
    });
    // on wide screens a small family takes only as many columns as it has strokes
    const span = Math.max(1, Math.min(4, data.strokes.filter((r) => r.cls === ci).length));
    groups.append(el("div", { class: "stroke-group", style: "--span:" + span },
      el("h4", { class: "stroke-class" }, el("span", { lang: "zh-CN" }, cls.zh), " ", cls.py), list));
  });
}

/* ---------- HSK word lists ---------- */

const hskName = (n) => (n === 7 ? t("hskLevel7") : t("hskLevel", { n }));
// a row is [word, pinyin, English, Thai, Russian, French]: the short meaning in the page language
const hskMeaning = (row) => (LANG === "en" ? row[2] : (({ th: row[3], ru: row[4], fr: row[5] })[LANG] || "") || row[2]);

function hskPage(level) {
  const bar = (current) => el("nav", { class: "hsk-levels", "aria-label": t("hskTitle") },
    [1, 2, 3, 4, 5, 6, 7].map((n) => el("a", { class: "hsk-level" + (n === current ? " current" : ""), href: "#/hsk/" + n,
      ...(n === current ? { "aria-current": "page" } : {}) },
      el("strong", {}, hskName(n)), el("span", {}, t("hskCount", { n: ((metaNow && metaNow.hsk) || {})[n] || "" })))));
  let metaNow = null;
  const no = ++routeNo;
  document.title = (level ? hskName(level) + " · " : "") + t("hskTitle") + " · " + t("appName");
  const draw = () => {
    if (no !== routeNo) return;
    const head = [el("h2", {}, t("hskTitle")), level ? null : el("p", { class: "lead" }, t("hskLead")),
      el("p", { class: "hsk-cards-link" }, el("a", { href: "#/cards" }, icon("flashcards"), " " + t("cardsLinkText"))), bar(level)];
    const card = el("section", { class: "card hsk" }, head);
    main.replaceChildren(card);
    return card;
  };
  const fail = () => no === routeNo && main.replaceChildren(el("section", { class: "card hsk" }, el("h2", {}, t("hskTitle")), el("p", { class: "hint" }, t("hskLoadFail"))));
  meta().then((m) => {
    if (no !== routeNo) return;
    metaNow = m;
    const card = draw();
    window.scrollTo(0, 0);
    if (!level || !card) return;
    const total = (m.hsk || {})[level] || 0;
    const chunks = Math.ceil(total / HSK_CHUNK);
    const list = el("ol", { class: "hsk-words", start: "1" });
    const more = el("button", { type: "button", class: "hsk-more" });
    card.append(list, more);
    let next = 0, shown = 0, busy = false;
    const load = async () => {
      if (busy || next >= chunks || no !== routeNo) return;
      busy = true;
      more.disabled = true;
      try {
        const rows = await getJSON(`data/hsk/${level}-${next}.json`);
        if (no !== routeNo) return;
        next++;
        shown += rows.length;
        list.append(...rows.map((row) => el("li", { class: "hsk-word" + (Array.from(row[0]).length > 3 ? " long" : "") },
          el("a", { href: wordLink(row[0]) },
            el("span", { class: "zh", lang: "zh-CN" }, row[0]),
            el("span", { class: "hsk-py" }, row[1]),
            el("span", { class: "hsk-mean", lang: foreign() }, hskMeaning(row))))));
        more.hidden = next >= chunks;
        more.textContent = t("hskMore", { n: total - shown });
        more.disabled = false;
      } catch (e) {
        more.textContent = t("hskLoadFail");
        more.disabled = false;
        more.hidden = false;
      }
      busy = false;
      if (typeof IntersectionObserver === "function" && !more.hidden && no === routeNo) watch.observe(more);
    };
    const watch = typeof IntersectionObserver === "function"
      ? new IntersectionObserver((hits) => { if (hits.some((h) => h.isIntersecting)) { watch.disconnect(); load(); } }, { rootMargin: "400px" })
      : { observe() {}, disconnect() {} };
    more.onclick = load;
    load();
  }).catch(fail);
}

/* ---------- flashcards ---------- */

const CARDKEY = "hanzi-cards";        // chosen levels, mode and number of cards
const MISSKEY = "hanzi-cards-missed"; // rows of the words that were missed, kept on this device only
const MISS_MAX = 300;
const CARD_COUNTS = [10, 20, 50];
let cardKeys = null; // Space flips the card while a session is on screen

function readStore(key, fallback) {
  try { const v = JSON.parse(localStorage.getItem(key)); return v == null ? fallback : v; } catch (e) { return fallback; }
}
function writeStore(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch (e) { /* storage turned off */ }
}
const shuffled = (list) => {
  const a = list.slice();
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
};

function cardsPage() {
  const no = ++routeNo;
  document.title = t("cardsTitle") + " · " + t("appName");
  window.scrollTo(0, 0);
  cardKeys = null;
  const saved = readStore(CARDKEY, {});
  const settings = {
    levels: Array.isArray(saved.levels) && saved.levels.length ? saved.levels.filter((n) => n >= 1 && n <= 7) : [1],
    mode: [1, 2, 3].includes(saved.mode) ? saved.mode : 1,
    count: CARD_COUNTS.includes(saved.count) ? saved.count : 20,
  };
  const card = el("section", { class: "card cards" });
  main.replaceChildren(card);
  const stillHere = () => no === routeNo;
  const missedRows = () => readStore(MISSKEY, []).filter((r) => Array.isArray(r) && r.length === 6);

  const settingsScreen = () => {
    cardKeys = null;
    const levelBox = (n) => {
      const input = el("input", { type: "checkbox", value: String(n), ...(settings.levels.includes(n) ? { checked: "" } : {}) });
      input.checked = settings.levels.includes(n);
      input.addEventListener("change", () => {
        settings.levels = settings.levels.filter((x) => x !== n);
        if (input.checked) settings.levels.push(n);
        warn.hidden = true;
      });
      return el("label", { class: "pick" }, input, el("span", {}, n === 7 ? "7–9" : String(n)));
    };
    const radio = (name, value, text, current, onPick) => {
      const input = el("input", { type: "radio", name, value: String(value) });
      input.checked = current === value;
      input.addEventListener("change", () => onPick(value));
      return el("label", { class: "pick wide" }, input, el("span", {}, text));
    };
    const warn = el("p", { class: "hint", hidden: true, role: "alert" }, t("cardsPickLevel"));
    const missed = missedRows();
    card.replaceChildren(
      el("h2", {}, t("cardsTitle")),
      el("p", { class: "lead" }, t("cardsLead")),
      el("fieldset", { class: "pickset" }, el("legend", {}, t("cardsLevels")),
        el("div", { class: "picks" }, [1, 2, 3, 4, 5, 6, 7].map(levelBox))),
      el("fieldset", { class: "pickset" }, el("legend", {}, t("cardsMode")),
        el("div", { class: "picks col" }, [1, 2, 3].map((m) => radio("cmode", m, t("cardsMode" + m), settings.mode, (v) => { settings.mode = v; })))),
      el("fieldset", { class: "pickset" }, el("legend", {}, t("cardsCount")),
        el("div", { class: "picks" }, CARD_COUNTS.map((n) => radio("ccount", n, String(n), settings.count, (v) => { settings.count = v; })))),
      warn,
      el("div", { class: "card-actions" },
        el("button", { type: "button", class: "primary", onclick: () => {
          if (!settings.levels.length) { warn.hidden = false; return; }
          writeStore(CARDKEY, settings);
          start(null);
        } }, t("cardsStart")),
        missed.length ? el("button", { type: "button", onclick: () => { writeStore(CARDKEY, settings); start(missed); } },
          t("cardsStartMissed", { n: missed.length })) : null,
        missed.length ? el("button", { type: "button", class: "link", onclick: () => { writeStore(MISSKEY, []); settingsScreen(); } }, t("cardsClearMissed")) : null),
      el("p", { class: "hsk-cards-link" }, el("a", { href: "#/hsk" }, t("hskTitle"))));
  };

  const start = async (given) => {
    let rows = given;
    if (!rows) {
      card.replaceChildren(el("p", { class: "hint" }, "…"));
      try {
        const m = await meta();
        const parts = [];
        for (const level of settings.levels) {
          for (let i = 0; i < Math.ceil(((m.hsk || {})[level] || 0) / HSK_CHUNK); i++) parts.push(getJSON(`data/hsk/${level}-${i}.json`));
        }
        rows = (await Promise.all(parts)).flat();
      } catch (e) {
        if (stillHere()) card.replaceChildren(el("p", { class: "hint" }, t("cardsLoadFail")), el("button", { type: "button", onclick: settingsScreen }, t("cardsBack")));
        return;
      }
      if (!stillHere()) return;
    }
    rows = rows.filter((r) => hskMeaning(r));
    session(shuffled(rows).slice(0, settings.count), Boolean(given));
  };

  const session = (deck, isReview) => {
    const total = deck.length;
    const queue = deck.slice();
    const missedNow = new Set();
    let known = 0, flipped = false;
    const stored = () => missedRows();
    const remember = (row, ok) => {
      let list = stored().filter((r) => r[0] !== row[0]);
      if (!ok) list.unshift(row);
      else if (missedNow.has(row[0])) list.unshift(row); // missed in this round: still worth another look
      writeStore(MISSKEY, list.slice(0, MISS_MAX));
    };

    const prompt = (row) => {
      const hanzi = el("p", { class: "card-hanzi", lang: "zh-CN" }, row[0]);
      const pinyin = el("p", { class: "card-pinyin" }, row[1]);
      const meaning = el("p", { class: "card-meaning", lang: foreign() }, hskMeaning(row));
      const mode = settings.mode;
      const front = mode === 2 ? [meaning] : [hanzi];
      const back = mode === 1 ? [pinyin, meaning] : mode === 2 ? [hanzi, pinyin] : [pinyin, meaning.cloneNode(true)];
      if (mode === 3) back[1].classList.add("small");
      return { front, back };
    };

    const finish = () => {
      cardKeys = null;
      const list = deck.filter((r) => missedNow.has(r[0]));
      card.replaceChildren(
        artwork("done", 600, 600, "done-art"), el("h2", {}, t("cardsDone")),
        el("p", { class: "lead" }, t("cardsSummary", { n: total - list.length, total })),
        ...(list.length
          ? [el("h3", {}, t("cardsMissedTitle")),
             el("ul", { class: "missed-words" }, list.map((r) => el("li", {},
               el("a", { href: wordLink(r[0]) }, el("span", { class: "zh", lang: "zh-CN" }, r[0]),
                 el("span", { class: "hsk-py" }, r[1]), el("span", { class: "hsk-mean", lang: foreign() }, hskMeaning(r))))))]
          : [el("p", { class: "ok" }, icon("celebration-small"), " " + t("cardsNoMissed"))]),
        el("div", { class: "card-actions" },
          el("button", { type: "button", class: "primary", onclick: () => (isReview ? start(missedRows()) : start(null)) }, t("cardsAgain")),
          el("button", { type: "button", onclick: settingsScreen }, t("cardsBack"))));
      window.scrollTo(0, 0);
    };

    const show = () => {
      if (!stillHere()) return;
      if (!queue.length) return finish();
      const row = queue[0];
      const { front, back } = prompt(row);
      flipped = false;
      const flip = () => {
        flipped = true;
        face.replaceChildren(el("div", { class: "face-front small" }, front), el("div", { class: "face-back" }, back, speakButton(row[0])));
        face.setAttribute("aria-label", row[0]);
        actions.hidden = false;
        hint.hidden = true;
        face.classList.add("flipped");
        known1.focus();
      };
      const face = el("button", { type: "button", class: "flashcard", "aria-label": t("cardsCardLabel"), onclick: () => { if (!flipped) flip(); } },
        el("div", { class: "face-front" }, front));
      const mark = (ok) => {
        queue.shift();
        if (ok) known++;
        else { missedNow.add(row[0]); queue.splice(Math.min(queue.length, 3), 0, row); }
        remember(row, ok);
        show();
      };
      const known1 = el("button", { type: "button", class: "ok", onclick: () => mark(true) }, icon("check-done"), " " + t("cardsKnown"));
      const actions = el("div", { class: "card-actions two", hidden: true },
        el("button", { type: "button", class: "no", onclick: () => mark(false) }, icon("wrong"), " " + t("cardsUnknown")), known1);
      const hint = el("p", { class: "muted card-hint" }, t("cardsFlip"));
      const bar = el("div", { class: "progress", role: "progressbar", "aria-valuemin": "0", "aria-valuemax": String(total), "aria-valuenow": String(known) },
        el("div", { class: "progress-fill", style: `width: ${total ? Math.round((known / total) * 100) : 0}%` }));
      card.replaceChildren(
        el("div", { class: "card-top" },
          el("span", { class: "card-count" }, t("cardsProgress", { done: known, total })),
          el("button", { type: "button", class: "link", onclick: settingsScreen }, t("cardsStop"))),
        bar, face, hint, actions);
      cardKeys = (e) => {
        if (e.key !== " " || flipped) return;
        const tag = (e.target && e.target.tagName) || "";
        if (tag === "BUTTON" || tag === "A" || tag === "INPUT" || tag === "SELECT" || tag === "TEXTAREA") return;
        e.preventDefault();
        flip();
      };
    };
    show();
  };

  settingsScreen();
}

if (document.addEventListener) document.addEventListener("keydown", (e) => { if (cardKeys) cardKeys(e); });

function about() {
  const link = (href, text) => el("a", { href, target: "_blank", rel: "noopener" }, text);
  const item = (title, ...body) => el("li", {}, el("strong", {}, title), el("br"), ...body);
  main.replaceChildren(el("section", { class: "card credits" },
    el("h2", {}, t("credits")),
    el("ul", {},
      item(t("crStrokes") + ": Make Me a Hanzi / hanzi-writer-data",
        link("https://github.com/skishore/makemeahanzi", "Make Me a Hanzi"), ", ",
        link("https://github.com/chanind/hanzi-writer-data", "hanzi-writer-data"), " · ",
        link("data/strokes/ARPHICPL.TXT", "Arphic Public License"),
        ` · ${t("crStrokesNote")} · ${t("crStrokesStandard")}`),
      item(t("crRadicals") + ": Make Me a Hanzi dictionary.txt",
        t("crRadicalsNote") + " · ", link("https://www.gnu.org/licenses/lgpl-3.0.html", "LGPL")),
      item(t("crAnimation") + ": Hanzi Writer",
        link("https://github.com/chanind/hanzi-writer", "chanind/hanzi-writer"), " © David Chanin · ",
        link("vendor/hanzi-writer-LICENSE.txt", "MIT")),
      item(t("crHandwriting") + ": HanziLookupJS",
        link("https://github.com/gugray/HanziLookupJS", "gugray/HanziLookupJS"), " © Gabor L Ugray · ",
        link("licenses/HanziLookupJS-GPL-3.0.txt", "GPL-3.0"), " · ",
        link("vendor/hanzilookup.js", "hanzilookup.js")),
      item(t("crHandwritingData") + ": mmah.json (HanziLookupJS)",
        link("https://github.com/skishore/makemeahanzi", "Make Me a Hanzi"), " · ",
        link("licenses/mmah-ARPHICPL.txt", "Arphic Public License"), " · " + t("crStrokesNote")),
      item(t("crHandwriting") + ": PP-OCRv6 tiny (PaddleOCR) · onnxruntime-web",
        link("https://huggingface.co/PaddlePaddle/PP-OCRv6_tiny_rec_onnx", "PaddlePaddle/PP-OCRv6_tiny_rec_onnx"),
        " © PaddlePaddle Authors · ", link("licenses/PaddleOCR-Apache-2.0.txt", "Apache-2.0"), " · ",
        link("https://github.com/microsoft/onnxruntime", "microsoft/onnxruntime"), " © Microsoft Corporation · ",
        link("licenses/onnxruntime-web-MIT.txt", "MIT")),
      item(t("crDictionary") + ": CC-CEDICT",
        link("https://www.mdbg.net/chinese/dictionary?page=cc-cedict", "CC-CEDICT (MDBG)"), " · ",
        link("https://creativecommons.org/licenses/by-sa/4.0/", "CC BY-SA 4.0"),
        " · " + t("crDictionaryNote")),
      item(t("crFrench") + ": CFDICT",
        "CFDICT, le dictionnaire chinois-français libre, par Chine Informations, fondateur David Houstin · ",
        link("https://chine.in/mandarin/dictionnaire/CFDICT/", "chine.in"), " · ",
        link("https://creativecommons.org/licenses/by-sa/3.0/", "CC BY-SA 3.0"),
        " · " + t("crFrenchNote")),
      item(t("crExamples") + ": Tatoeba",
        link("https://tatoeba.org", "tatoeba.org"), ` · ${t("crExamplesNote")} · `,
        link("https://creativecommons.org/licenses/by/2.0/fr/", "CC BY 2.0 FR")),
      item(t("crSentence") + ": Leipzig Corpora Collection, Common Voice, jieba, Unihan",
        link("https://wortschatz.uni-leipzig.de/en/download/Chinese", "Leipzig Corpora Collection"),
        " (Goldhahn, Eckart & Quasthoff, LREC 2012) · ", link("https://wortschatz.uni-leipzig.de/en/usage", "CC BY"), " · ",
        link("https://github.com/common-voice/common-voice", "Common Voice"), " · CC0 · ",
        link("https://github.com/fxsjy/jieba", "jieba"), " © 2013 Sun Junyi · ", link("licenses/jieba-MIT.txt", "MIT"),
        ` · ${t("crSentenceNote")} · `,
        link("https://www.unicode.org/charts/unihan.html", "Unihan"), " kHanyuPinlu · ",
        link("https://www.unicode.org/license.txt", "Unicode License")),
      item(t("crHsk"),
        link("https://github.com/ivankra/hsk30", "ivankra/hsk30"), " © 2023 ivankra · ",
        link("licenses/hsk30-MIT.txt", "MIT")),
      item(t("crCommon"),
        t("crCommonNote") + " · ", link("https://www.unicode.org/charts/unihan.html", "Unicode Unihan"), " · ",
        link("https://www.unicode.org/license.txt", "Unicode License")),
      item(t("crAudio") + ": audio-cmn",
        t("crAudioNote") + " · ", link("https://github.com/hugolpz/audio-cmn", "hugolpz/audio-cmn"), " · ",
        link("https://creativecommons.org/licenses/by-sa/4.0/", "CC BY-SA")),
      item(t("crChat") + ": Qwen, WebLLM",
        link("https://huggingface.co/Qwen/Qwen3-0.6B", "Qwen3-0.6B"), ", ",
        link("https://huggingface.co/Qwen/Qwen2.5-0.5B-Instruct", "Qwen2.5-0.5B-Instruct"), " © Qwen Team · ",
        link("https://github.com/mlc-ai/web-llm", "mlc-ai/web-llm"), " (WebLLM) · ",
        link("licenses/WebLLM-Apache-2.0.txt", "Apache-2.0"), " · " + t("crChatNote")),
      item(t("crCode"), link("LICENSE", "MIT"), " · " + t("crSiteLicence") + " · ",
        link("licenses/HanziLookupJS-GPL-3.0.txt", "GPL-3.0"), " · ",
        link("https://github.com/chittapon4work/hanzi-lookup", "GitHub"))),
    el("p", { class: "muted" }, t("crOwn")),
    el("p", { class: "muted" }, t("crRussian"))));
}

function route() {
  applyFold();
  const hash = location.hash;
  const searched = fromSearch;
  fromSearch = false;
  markCurrent();
  if ($("about-link")) $("about-link").setAttribute("aria-current", hash === "#/about" ? "page" : "false");
  if (hash.startsWith("#/w/")) {
    let word = "";
    try { word = decodeURIComponent(hash.slice(4)); } catch (e) { /* bad link */ }
    if (word) {
      if (!searched) syncSearchBox(word);
      return showWord(word);
    }
  }
  if (hash.startsWith("#/s/")) {
    let words = [];
    try { words = decodeURIComponent(hash.slice(4)).split(" ").filter(Boolean); } catch (e) { /* bad link */ }
    if (words.length) {
      if (!searched) syncSearchBox(words.join(""));
      return showSentence(words, hash);
    }
  }
  syncSearchBox("");
  routeNo++;
  stopWriter();
  document.title = t("pageTitle");
  if (hash === "#/about") about();
  else if (/^#\/hsk(\/[1-7])?$/.test(hash)) hskPage(hash === "#/hsk" ? 0 : Number(hash.slice(6)));
  else if (hash === "#/cards") cardsPage();
  else if (hash === "#/strokes") strokesPage();
  else if (hash === "#/chat") chatPage();
  else if (/^#\/pinyin(\/(initials|finals|tones|quiz))?$/.test(hash)) pinyinPage(hash.split("/")[2] || "initials");
  else home();
}

/* ---------- fold the top area (title, search, chips) so the entry gets the screen ---------- */

const FOLD = "hanzi-fold";
let folded = false;
try { folded = localStorage.getItem(FOLD) === "1"; } catch (e) { /* storage turned off */ }

/* The word or sentence on show, for the thin line. */
function foldText() {
  const m = /^#\/([ws])\/(.*)$/.exec(location.hash);
  if (!m) return "";
  let text = m[2];
  try { text = decodeURIComponent(text); } catch (e) { /* bad link */ }
  return m[1] === "s" ? text.replace(/ /g, "") : text;
}

/* Folded only on an entry: the home page and the sources page keep the search box. */
function applyFold() {
  const page = onPage();
  const f = folded && page;
  $("top-body").hidden = f;
  $("fold-line").hidden = !f;
  $("fold").hidden = !page;
  $("top").classList.toggle("folded", f);
  $("fold").setAttribute("aria-expanded", String(!f));
  $("fold-arrow").replaceChildren(icon(f ? "chevron-down" : "chevron-up"));
  for (const id of ["fold", "fold-word"]) {
    $(id).setAttribute("aria-label", t(f ? "foldOpen" : "foldClose"));
    $(id).setAttribute("title", t(f ? "foldOpen" : "foldClose"));
  }
  $("fold-word").textContent = f ? foldText() : "";
}

function toggleFold() {
  folded = !(folded && onPage());
  try { localStorage.setItem(FOLD, folded ? "1" : "0"); } catch (e) { /* storage turned off */ }
  // the drawing pad is part of the top area
  if (folded && $("pad") && !$("pad").hidden && $("pad-close")) $("pad-close").click();
  applyFold();
}
$("fold").addEventListener("click", toggleFold);
$("fold-word").addEventListener("click", toggleFold);
if ($("skip")) $("skip").addEventListener("click", (e) => { e.preventDefault(); $("main").focus(); });

/* ---------- language ---------- */

// the texts that are in index.html
function applyStrings() {
  if (document.documentElement) document.documentElement.lang = LANG === "zh" ? "zh-CN" : LANG;
  const set = (id, name, value) => { const node = $(id); if (node) node.setAttribute(name, value); };
  $("home").textContent = t("appName");
  $("about-link").textContent = t("navAbout");
  if ($("skip")) $("skip").textContent = t("navSkip");
  set("lang", "aria-label", t("language"));
  set("q", "aria-label", t("searchLabel"));
  set("q", "placeholder", t("placeholder"));
  set("clear", "aria-label", t("clear"));
  set("cands", "aria-label", t("candidates"));
  set("description", "content", t("description"));
  set("app-title", "content", t("shortName"));
  setExpanded($("more").getAttribute("aria-expanded") === "true");
  if ($("update")) $("update").textContent = t("update");
  if (globalThis.padStrings) padStrings();
  applyFold();
}

function setLanguage(lang) {
  chooseLang(lang);
  applyStrings();
  // draw the current view again, keeping what is in the search box
  if (!onPage() && location.hash !== "#/about" && input.value.trim()) return runSearch(false);
  fromSearch = true;
  return route();
}

/* ---------- wiring ---------- */

let timer = 0;
input.addEventListener("input", () => {
  clearTimeout(timer);
  timer = setTimeout(() => {
    // typing pinyin returns from the entry page to the candidates
    const raw = input.value.trim();
    if (raw && (!HAN.test(raw) || splitTyped(raw)) && location.hash.startsWith("#/")) {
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
  const first = candidates[0];
  if (first) {
    input.blur();
    learnPick(first);
    if (!first.href) open(first.word);
    else if (location.hash !== first.href) { fromSearch = true; location.hash = first.href; }
  }
});

$("cands").addEventListener("click", (e) => {
  const take = e.target.closest("button.cand");
  if (take) return takeWord(candidates[take.dataset.i]);
  const a = e.target.closest("a.cand");
  if (!a) return;
  if (candidates[a.dataset.i]) learnPick(candidates[a.dataset.i]);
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
  if ($("draw").getAttribute("aria-expanded") !== "true") input.focus();
});

$("home").addEventListener("click", () => {
  input.value = "";
  candidates = [];
  $("clear").hidden = true;
  setExpanded(false);
  renderCandidates();
});

$("lang").value = LANG;
$("lang").addEventListener("change", (e) => setLanguage(e.target.value));

window.addEventListener("hashchange", route);
applyStrings();
route();
try {
  const kept = sessionStorage.getItem(KEPT);
  sessionStorage.removeItem(KEPT);
  if (kept) {
    input.value = kept;
    runSearch(false);
  }
} catch (e) { /* storage turned off */ }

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
    replaced = true;
    if (switching) return; // newVersion() reloads
    if (!touched) return reloadForUpdate();
    if (!$("update")) {
      document.body.append(el("button", { type: "button", id: "update", onclick: reloadForUpdate },
        t("update")));
    }
  });
  window.addEventListener("load", () => sw.register("sw.js", { updateViaCache: "none" }).then((reg) => {
    // an app on the home screen can stay open for days
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible") reg.update().catch(() => {});
    });
  }).catch(console.warn));
}
