/* The Pinyin section: #/pinyin (initials), /finals, /tones and /quiz.
   Every sound is a recording (audio-cmn), joined into packs under audio/pinyin/;
   index.json says where each clip is. It is loaded before app.js and uses its
   helpers only when a page is opened.
   tools/stamp.py writes AUDIO_VERSION. */
const AUDIO_VERSION = "dcc7fa91ab";

const PY_TABS = ["initials", "finals", "tones", "quiz"];
const PY_GROUPS = [["lips", "pyGrpLips"], ["tip", "pyGrpTip"], ["back", "pyGrpBack"], ["front", "pyGrpFront"], ["curl", "pyGrpCurl"], ["flat", "pyGrpFlat"]];
const PY_FINAL_GROUPS = [["simple", "pyGrpSimple"], ["compound", "pyGrpCompound"], ["nasal-n", "pyGrpNasalN"], ["nasal-ng", "pyGrpNasalNg"], ["special", "pyGrpSpecial"]];
const PY_MARKS = ["ˉ", "ˊ", "ˇ", "ˋ"];
const PY_CONTOURS = [[5, 5], [3, 5], [2, 1, 4], [5, 1]];
const PY_QUIZ_KEY = "pinyin-quiz-v1";
const PY_ROUND = 10;

/* ---------- sound ---------- */

let pyIndexLoad = null;
let pyIndex = null; // clip name -> [pack, offset, length]
const pyPackLoads = new Map();
const pyPacks = new Map(); // pack name -> bytes
const pyURLs = new Map(); // clip name -> blob address
let pyPlayer = null;
let pyStatus = null; // where "could not load" is said on the page on screen
let pyKeys = null; // keys of the page on screen

async function pyFetch(file) {
  const res = await fetch(`audio/pinyin/${file}?v=${AUDIO_VERSION}`);
  if (!res.ok) throw new Error(res.status + " " + file);
  return res;
}

function pyLoadIndex() {
  if (!pyIndexLoad) {
    pyIndexLoad = pyFetch("index.json").then((r) => r.json()).then((index) => (pyIndex = index));
    pyIndexLoad.catch(() => (pyIndexLoad = null));
  }
  return pyIndexLoad;
}

function pyLoadPack(name) {
  if (!pyPackLoads.has(name)) {
    const load = pyFetch(name + ".mp3").then((r) => r.arrayBuffer()).then((bytes) => pyPacks.set(name, bytes));
    load.catch(() => pyPackLoads.delete(name));
    pyPackLoads.set(name, load);
  }
  return pyPackLoads.get(name);
}

// Fetches the packs that hold these clips, so that a later tap plays at once.
async function pyPreload(clips) {
  await pyLoadIndex();
  await Promise.all([...new Set(clips.filter((c) => pyIndex[c]).map((c) => pyIndex[c][0]))].map(pyLoadPack));
}

function pyStart(clip) {
  if (!pyURLs.has(clip)) {
    const [pack, offset, length] = pyIndex[clip];
    pyURLs.set(clip, URL.createObjectURL(new Blob([pyPacks.get(pack).slice(offset, offset + length)], { type: "audio/mpeg" })));
  }
  if (!pyPlayer) pyPlayer = new Audio();
  pyPlayer.src = pyURLs.get(clip);
  const playing = pyPlayer.play();
  if (playing) playing.catch(() => { /* another tap cut this one off */ });
}

// text: what the browser's own voice reads if the recording cannot be had
function pyPlay(clip, text) {
  if (pyStatus) pyStatus.textContent = "";
  // no waiting when the pack is here: iPhones only play straight from a tap
  if (pyIndex && pyIndex[clip] && pyPacks.has(pyIndex[clip][0])) return pyStart(clip);
  const fail = () => {
    if (text && say(text)) return;
    if (pyStatus) pyStatus.textContent = t("pyAudioFail");
  };
  if (pyStatus) pyStatus.textContent = t("pyAudioLoading");
  pyPreload([clip]).then(() => {
    if (pyStatus) pyStatus.textContent = "";
    if (pyIndex[clip]) pyStart(clip);
    else fail();
  }, fail);
}

/* ---------- small parts ---------- */

const pyText = (obj) => (obj && (obj[LANG] || obj.en)) || "";
// meanings have no Chinese column; keep the first one, the cells are narrow
const pyGloss = (obj) => (LANG === "zh" ? "" : pyText(obj).split(/[;,；，(（]/)[0].trim());

function pySvg(tag, attrs, ...children) {
  const node = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const [k, v] of Object.entries(attrs || {})) node.setAttribute(k, v);
  for (const c of children) if (c) node.append(c);
  return node;
}

const pySound = (clip, label, text, cls) => el("button", { type: "button", class: "py-sound " + (cls || ""),
  "aria-label": t("pyPlay", { py: label }), onclick: () => pyPlay(clip, text) }, icon("speaker"), " ", el("span", {}, label));

function pyExample(item) {
  return el("p", { class: "py-example" },
    el("a", { href: wordLink(item.ex) }, zh(item.ex)), el("span", { class: "py-example-py" }, item.exPy),
    el("span", { class: "muted" }, pyGloss(item.gloss)),
    pySound(item.exAudio, item.exPy, item.ex));
}

// A side view of the mouth, looking left: the tongue and the place it works with.
const PY_TONGUES = {
  rest: "M30 72 C38 62 58 58 74 62 C88 66 94 76 96 90 L34 90 Z",
  lips: "M30 72 C38 62 58 58 74 62 C88 66 94 76 96 90 L34 90 Z",
  tip: "M36 44 C40 48 46 58 62 60 C82 62 94 72 96 90 L40 90 C38 74 30 56 36 44 Z",
  back: "M30 74 C40 68 54 66 62 52 C70 40 86 40 90 52 C96 64 96 78 96 90 L34 90 Z",
  front: "M28 66 C36 60 40 40 54 36 C70 32 90 60 96 90 L34 90 Z",
  curl: "M46 38 C40 40 36 54 46 60 C62 64 88 58 96 90 L40 90 C36 72 30 34 46 38 Z",
  flat: "M28 56 C36 52 48 60 66 62 C84 64 94 76 96 90 L34 90 Z",
};
const PY_SPOTS = { lips: [14, 56], tip: [37, 40], back: [79, 39], front: [55, 31], curl: [46, 34], flat: [28, 54], f: [24, 58] };

function pyMouth(initial) {
  const [x, y] = PY_SPOTS[initial.id === "f" ? "f" : initial.group];
  return pySvg("svg", { class: "py-mouth", viewBox: "0 0 112 96", "aria-hidden": "true", focusable: "false" },
    // nose side and upper lip, gum ridge, hard and soft palate, throat
    pySvg("path", { class: "py-wall", d: "M8 30 C10 42 8 48 14 52 C18 54 20 50 22 46 C26 40 32 40 38 40 C46 26 70 22 82 36 C90 40 100 46 100 62 L100 92" }),
    pySvg("path", { class: "py-wall", d: "M22 92 C20 80 10 74 12 66 C13 60 18 59 22 61" }),
    pySvg("path", { class: "py-tooth", d: "M22 45 L25 56 L29 44 Z" }),
    pySvg("path", { class: "py-tooth", d: "M25 76 L27 66 L31 74 Z" }),
    pySvg("path", { class: "py-tongue", d: PY_TONGUES[initial.group] }),
    pySvg("circle", { class: "py-spot", cx: x, cy: y, r: 6 }));
}

// Pitch on the five steps of Chao's scale, 5 high.
function pyContour(n) {
  const points = PY_CONTOURS[n];
  const step = 60 / (points.length - 1);
  const y = (v) => 52 - (v - 1) * 11;
  return pySvg("svg", { class: "py-pitch", viewBox: "0 0 72 60", "aria-hidden": "true", focusable: "false" },
    ...[1, 2, 3, 4, 5].map((v) => pySvg("line", { class: "py-gridline", x1: 2, x2: 70, y1: y(v), y2: y(v) })),
    pySvg("path", { class: "py-contour", pathLength: 100, d: points.map((v, i) => `${i ? "L" : "M"}${6 + i * step} ${y(v)}`).join(" ") }));
}

/* ---------- the panel under (or beside) the two charts ---------- */

function pyChart() {
  const chart = el("div", { class: "py-chart" });
  const sheet = el("div", { class: "py-sheet", "aria-live": "polite", hidden: true });
  const split = el("div", { class: "py-split" }, chart, sheet);
  let current = null; // the cell whose panel is open
  const close = () => {
    sheet.hidden = true;
    split.classList.remove("open");
    if (!current) return;
    current.classList.remove("current");
    current.setAttribute("aria-expanded", "false");
    if (sheet.contains(document.activeElement)) current.focus();
    current = null;
  };
  const cell = (label, sub, show) => {
    const button = el("button", { type: "button", class: "py-cell", "aria-label": `${label}, ${sub}`, "aria-expanded": "false" },
      el("strong", {}, label), el("span", {}, sub));
    button.addEventListener("click", () => {
      close();
      current = button;
      button.classList.add("current");
      button.setAttribute("aria-expanded", "true");
      sheet.replaceChildren(el("button", { type: "button", class: "py-close", "aria-label": t("pyClose"), onclick: close }, el("span", { "aria-hidden": "true" }, "×")), ...show().filter(Boolean));
      sheet.hidden = false;
      sheet.scrollTop = 0;
      split.classList.add("open");
      // the panel must not sit on the cell that was tapped
      const under = button.getBoundingClientRect().bottom - sheet.getBoundingClientRect().top;
      if (under > 0 && sheet.getBoundingClientRect().left < button.getBoundingClientRect().right) window.scrollBy(0, under + 8);
    });
    return button;
  };
  pyKeys = (e) => { if (e.key === "Escape") close(); };
  return { split, chart, cell };
}

/* ---------- initials ---------- */

// the half of each pair said with a puff of air
const PY_ASPIRATED = ["p", "t", "k", "q", "ch", "c"];

function pyInitials(data, body) {
  const byId = Object.fromEntries(data.initials.map((i) => [i.id, i]));
  const { split, chart, cell } = pyChart();
  const toneOfClip = (clip) => Number(clip.slice(-1));
  const panel = (i) => {
    pyPlay(i.teach, i.ex);
    const tone = toneOfClip(i.teach);
    const other = i.pair && byId[i.pair];
    return [
      el("h3", { class: "py-sheet-title" }, i.id),
      el("p", { class: "py-sheet-row" }, pySound(i.teach, i.teachPy, i.ex),
        tone === 1 ? null : el("span", { class: "muted" }, t("pyTone" + tone)),
        [i.id, i.pair].some((id) => PY_ASPIRATED.includes(id)) ? el("span", { class: "badge" }, t(PY_ASPIRATED.includes(i.id) ? "pyAspirated" : "pyUnaspirated")) : null),
      el("div", { class: "py-how" }, el("p", {}, pyText(i.how)), pyMouth(i)),
      pyExample(i),
      other ? el("p", { class: "py-sheet-row" }, el("span", {}, t("pyCompare", { x: other.id })),
        pySound(i.teach, i.teachPy, i.ex), pySound(other.teach, other.teachPy, other.ex)) : null,
    ];
  };
  for (const [group, key] of PY_GROUPS) {
    chart.append(el("h3", { class: "py-group" }, t(key)),
      el("div", { class: "py-grid" }, data.initials.filter((i) => i.group === group).map((i) => cell(i.id, i.teachPy, () => panel(i)))));
  }
  chart.append(el("p", { class: "muted" }, t("pySemi")),
    el("p", { class: "py-sheet-row" }, data.semi.map((s) => pySound(s.teach, `${s.id} · ${s.exPy}`, s.ex))),
    el("p", { class: "muted" }, t("pyTeachNote")));
  body.append(split);
  return data.initials.flatMap((i) => [i.teach, i.exAudio]).concat(data.semi.map((s) => s.teach));
}

/* ---------- finals ---------- */

function pyFinals(data, body) {
  const { split, chart, cell } = pyChart();
  const panel = (f) => {
    pyPlay(f.tones[0], f.ex);
    return [
      el("h3", { class: "py-sheet-title" }, f.id),
      f.alone.replace("v", "ü") === f.id.replace("v", "ü") ? null
        : el("p", { class: "muted" }, t("pyAlone", { py: f.alone.replace("v", "ü") })),
      el("div", { class: "py-tonerow" }, f.tones.map((clip, n) => pySound(clip, markSyllable(clip), f.ex, "py-t" + (n + 1)))),
      el("p", {}, pyText(f.how)),
      pyExample(f),
    ];
  };
  for (const [group, key] of PY_FINAL_GROUPS) {
    chart.append(el("h3", { class: "py-group" }, t(key)),
      el("div", { class: "py-grid" }, data.finals.filter((f) => f.group === group).map((f) => cell(f.id, markSyllable(f.tones[0]), () => panel(f)))));
  }
  chart.append(el("details", { class: "py-fold" }, el("summary", {}, t("pyRulesTitle")),
    el("ul", {}, ["pyRuleYW", "pyRuleShort", "pyRuleU", "pyRuleI"].map((key) => el("li", {}, t(key))))));
  body.append(split);
  return data.finals.flatMap((f) => [...f.tones, f.exAudio]);
}

/* ---------- tones ---------- */

function pyTones(data, body) {
  const first = data.tones[0];
  body.append(el("p", {}, t("pyTonesLead")),
    el("div", { class: "py-tonecards", role: "group", "aria-label": t("pyPitchLabel") }, first.audio.map((clip, n) => {
      const card = el("button", { type: "button", class: "py-tonecard py-t" + (n + 1), "aria-label": `${t("pyTone" + (n + 1))}, ${first.py[n]}` },
        el("span", { class: "py-mark", "aria-hidden": "true" }, PY_MARKS[n]), pyContour(n),
        el("strong", {}, first.py[n]), el("span", { class: "py-tonename" }, t("pyTone" + (n + 1))));
      card.addEventListener("click", () => {
        card.classList.remove("playing");
        void card.offsetWidth; // start the line again
        card.classList.add("playing");
        pyPlay(clip, first.chars[n]);
      });
      return card;
    })),
    el("p", { class: "muted" }, t("pyPitchLabel")));
  const word = (clip, chars, py, gloss, tone) => el("button", { type: "button", class: "py-word py-t" + tone,
    "aria-label": t("pyPlay", { py }), onclick: () => pyPlay(clip, chars) },
    zh(chars), el("span", { class: "py-word-py" }, py), el("span", { class: "py-word-gloss" }, pyGloss(gloss)));
  for (const set of data.tones) {
    body.append(el("div", { class: "py-set" }, set.audio.map((clip, n) => word(clip, set.chars[n], set.py[n], set.gloss[n], n + 1))));
  }
  const fold = (title, ...content) => el("details", { class: "py-fold" }, el("summary", {}, t(title)), ...content);
  const sample = (chars, py) => el("li", {}, el("a", { href: wordLink(chars) }, zh(chars)), " " + py);
  body.append(
    fold("pyMarkTitle", el("p", {}, t("pyMarkRule"))),
    fold("pyNeutralTitle", el("p", {}, t("pyTone5")),
      el("div", { class: "py-set three" }, data.neutral.map((w) => word(w.w, w.w, w.py, w.gloss, 5)))),
    fold("pySandhiTitle",
      el("p", {}, t("pySandhi3")), el("ul", {}, sample("你好", "nǐ hǎo → ní hǎo")),
      el("p", {}, t("pySandhiBu")), el("ul", {}, sample("不是", "bú shì")),
      el("p", {}, t("pySandhiYi")), el("ul", {}, sample("一个", "yí ge"), sample("一起", "yìqǐ"))));
  return data.tones.flatMap((s) => s.audio).concat(data.neutral.map((w) => w.w));
}

/* ---------- practice by ear ---------- */

// A question: the clip played and the clips to choose from (one of them is it).
// In "tones" the choices are the four tones of one syllable.
function pyQuestion(mode, quiz, pick = Math.random) {
  const any = (list) => list[Math.floor(pick() * list.length)];
  if (mode === "tones") {
    const base = any(quiz.tonePool);
    const options = [1, 2, 3, 4].map((n) => base + n);
    return { c: any(options), o: options };
  }
  const [a, b, tones] = any(mode === "initials" ? quiz.initialPairs : quiz.finalPairs);
  const tone = any(tones);
  const options = [a + tone, b + tone];
  return { c: any(options), o: options };
}

function pyRound(mode, quiz) {
  const round = [];
  const seen = new Set();
  for (let tries = 0; round.length < PY_ROUND && tries < 200; tries++) {
    const q = pyQuestion(mode, quiz);
    if (!seen.has(q.c)) round.push(q);
    seen.add(q.c);
  }
  return round;
}

function pyMissed(mode) {
  const saved = readStore(PY_QUIZ_KEY, {});
  return Array.isArray(saved[mode]) ? saved[mode].filter((q) => q && Array.isArray(q.o) && q.o.includes(q.c)) : [];
}
function pyRemember(mode, q, right) {
  const saved = readStore(PY_QUIZ_KEY, {});
  const list = pyMissed(mode).filter((x) => x.c !== q.c);
  if (!right) list.push(q);
  writeStore(PY_QUIZ_KEY, { ...saved, [mode]: list });
}

function pyQuiz(data, body, no) {
  let mode = "tones";
  const area = el("div", { class: "py-quiz" });
  const chips = el("div", { class: "picks py-modes" });
  const all = () => [...data.quiz.tonePool.flatMap((b) => [1, 2, 3, 4].map((n) => b + n)),
    ...[...data.quiz.initialPairs, ...data.quiz.finalPairs].flatMap(([a, b, tones]) => tones.flatMap((n) => [a + n, b + n]))];
  const drawChips = () => chips.replaceChildren(...[["tones", "pyTabTones"], ["initials", "pyTabInitials"], ["finals", "pyTabFinals"]].map(([id, key]) =>
    el("button", { type: "button", class: "pick" + (id === mode ? " current" : ""), "aria-pressed": String(id === mode),
      onclick: () => { mode = id; drawChips(); start(); } }, t(key))));
  const question = () => t(mode === "tones" ? "pyQuizTone" : mode === "initials" ? "pyQuizInitial" : "pyQuizFinal");

  // the recordings are the answer key: no quiz without them
  const withSound = (go) => {
    pyKeys = null;
    area.replaceChildren(el("p", { class: "hint" }, t("pyAudioLoading")));
    pyPreload(all()).then(() => { if (no === routeNo) go(); },
      () => { if (no === routeNo) area.replaceChildren(el("p", { class: "hint" }, t("pyQuizNeedsAudio"))); });
  };

  const missedButton = () => {
    const list = pyMissed(mode);
    return list.length ? el("button", { type: "button", onclick: () => run(shuffled(list).slice(0, PY_ROUND)) }, t("pyQuizMissed", { n: list.length })) : null;
  };

  function start() {
    withSound(() => area.replaceChildren(el("p", { class: "lead" }, question()),
      el("p", { class: "card-actions" }, el("button", { type: "button", class: "py-go", onclick: () => run(pyRound(mode, data.quiz)) }, t("pyQuizStart")), missedButton())));
  }

  function run(round) {
    let at = 0;
    let right = 0;
    const ask = () => {
      const q = round[at];
      let answered = false;
      const play = () => pyPlay(q.c);
      const verdict = el("p", { class: "py-verdict", "aria-live": "polite" });
      const next = el("p", { class: "card-actions", hidden: true },
        el("button", { type: "button", onclick: () => { at++; if (at < round.length) ask(); else done(); } }, t("pyQuizNext")));
      const answers = q.o.map((option, n) => {
        const button = el("button", { type: "button", class: "py-answer" + (mode === "tones" ? " py-t" + (n + 1) : "") },
          mode === "tones" ? el("strong", {}, PY_MARKS[n] + " " + (n + 1)) : el("strong", {}, markSyllable(option)));
        button.addEventListener("click", () => {
          if (answered) return play();
          answered = true;
          const ok = option === q.c;
          if (ok) right++;
          pyRemember(mode, q, ok);
          button.classList.add(ok ? "right" : "wrong");
          answers[q.o.indexOf(q.c)].classList.add("right");
          for (const a of new Set([button, answers[q.o.indexOf(q.c)]]))
            a.append(el("span", { class: "py-tick", "aria-hidden": "true" }, a.classList.contains("right") ? "✓" : "✗"));
          verdict.replaceChildren(el("span", { "aria-hidden": "true" }, ok ? "✓" : "✗"), " ",
            ok ? `${t("pyQuizRight")} ${markSyllable(q.c)}` : t("pyQuizWas", { py: markSyllable(q.c) }));
          next.hidden = false;
        });
        return button;
      });
      pyKeys = (e) => {
        const n = Number(e.key);
        if (n >= 1 && n <= answers.length && !e.ctrlKey && !e.metaKey && !e.altKey) answers[n - 1].click();
      };
      area.replaceChildren(
        el("p", { class: "muted" }, t("pyQuizOf", { n: at + 1, total: round.length })),
        el("div", { class: "progress" }, el("div", { class: "progress-fill", style: `width:${(100 * at) / round.length}%` })),
        el("p", { class: "py-question" }, question()),
        el("button", { type: "button", class: "py-big", "aria-label": t("pyQuizReplay"), onclick: play }, icon("speaker"), el("span", {}, t("pyQuizReplay"))),
        el("div", { class: "py-answers n" + answers.length }, answers), verdict, next);
      play();
    };
    const done = () => {
      pyKeys = null;
      area.replaceChildren(el("p", { class: "py-done" }, icon("celebration-small")),
        el("p", { class: "lead" }, t("pyQuizDone", { n: right, total: round.length })),
        el("p", { class: "card-actions" }, el("button", { type: "button", onclick: () => run(pyRound(mode, data.quiz)) }, t("pyQuizNew")), missedButton()));
    };
    ask();
  }

  drawChips();
  body.append(chips, area);
  start();
  return [];
}

/* ---------- the page ---------- */

async function pinyinPage(tab) {
  const no = ++routeNo;
  pyKeys = null;
  document.title = t("pyTitle") + " · " + t("appName");
  window.scrollTo(0, 0);
  const tabs = el("nav", { class: "py-tabs", "aria-label": t("pyTitle") }, PY_TABS.map((id) =>
    el("a", { class: "hsk-level" + (id === tab ? " current" : ""), href: "#/pinyin/" + id, ...(id === tab ? { "aria-current": "page" } : {}) },
      el("strong", {}, t("pyTab" + id[0].toUpperCase() + id.slice(1))), el("span", { lang: "zh-CN" }, { initials: "声母", finals: "韵母", tones: "声调", quiz: "练习" }[id]))));
  const part = (sound, name) => el("span", { class: "py-part" }, el("strong", {}, sound), el("span", { lang: "zh-CN" }, name));
  const strip = el("button", { type: "button", class: "py-strip", "aria-label": t("pyPlay", { py: "bā" }), onclick: () => pyPlay("ba1", "八") },
    part("b", "声母"), "+", part("a", "韵母"), "+", part("ˉ", "声调"), "=", part("bā", "八"));
  const status = el("p", { class: "hint py-status", "aria-live": "polite" });
  const body = el("div", {});
  pyStatus = status;
  main.replaceChildren(el("section", { class: "card py-page" },
    el("h2", {}, t("pyTitle") + " ", el("span", { lang: "zh-CN" }, "拼音")),
    el("p", { class: "lead" }, t("pyLead")), tab === "initials" ? strip : null, tabs, status, body));
  let data;
  try {
    data = await getJSON("data/pinyin.json");
  } catch (e) {
    if (no === routeNo) body.append(el("p", { class: "hint" }, t("loadFail")));
    return;
  }
  if (no !== routeNo) return;
  const draw = { initials: pyInitials, finals: pyFinals, tones: pyTones, quiz: pyQuiz }[tab];
  const clips = draw(data, body, no);
  if (tab === "initials") clips.push("ba1");
  // a tap tries again and says what is wrong
  pyPreload(clips).catch(() => {});
}

if (globalThis.document && document.addEventListener) {
  document.addEventListener("keydown", (e) => { if (pyKeys && /^#\/pinyin/.test(location.hash)) pyKeys(e); });
}
