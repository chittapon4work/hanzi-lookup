"use strict";

/* Draw a character to search for it. Two matchers look at the drawing and their lists are
   merged (hwmatch.js): HanziLookupJS (vendor/hanzilookup.js, GPL-3.0), which follows the strokes
   in order, and a shape matcher that ignores the order. Common (HSK) characters move up a little.
   The PP-OCRv6 tiny model (PaddleOCR, Apache-2.0), run by onnxruntime-web (MIT), also reads the
   drawing as a picture once it is loaded; its list is merged in too.
   The data is loaded when the pad first opens; the model (about 8 MB) after it, in the background.
   The service worker keeps both, so the pad works offline afterwards. */

// written by tools/stamp.py
const HW_VERSION = "462ae24d15";
const HW_LIMIT = 10;
const HW_SIZE = 256; // the coordinates that the matcher expects

const pad = $("pad");
const canvas = $("pad-canvas");
const ink = canvas.getContext("2d");
let strokes = []; // what the matcher gets: whole numbers in the 256 box
let stroke = null;
let inks = []; // the same strokes as they are drawn: exact positions, every sample the device gave
let inkNow = null;
let matcher = null;
let shapes = null; // the shape matcher, built from the same data a slice at a time
let levels = null; // character -> HSK level
let model = null; // { ort, session, labels } once the picture model is ready
let modelState = ""; // "", "loading", "ready" or "failed"
let modelRun = Promise.resolve(); // one reading at a time
let asked = 0; // the newest drawing; older answers are dropped
let known = null; // the characters HanziLookupJS has, the only ones the model may offer
let loading = false;
let status = "";

function padStrings() {
  $("draw").setAttribute("aria-label", t("draw"));
  $("draw").setAttribute("title", t("draw"));
  $("pad-cands").setAttribute("aria-label", t("drawChoices"));
  canvas.setAttribute("aria-label", t("drawHint"));
  $("pad-undo").setAttribute("aria-label", t("undo"));
  $("pad-undo").setAttribute("title", t("undo"));
  $("pad-clear").replaceChildren(icon("clear"), " " + t("clear"));
  $("pad-close").replaceChildren(icon("stop-close"), " " + t("close"));
  showStatus(status);
}

// the line above the pad when there is no candidate to show
function showStatus(key) {
  status = key;
  $("pad-status").replaceChildren(...(key === "drawFail" ? [icon("brush-draw"), " "] : []), key ? t(key) : "");
  $("pad-status").hidden = !key;
}

function loadMatcher() {
  if (matcher || loading) return;
  loading = true;
  showStatus("drawLoading");
  const done = (ok) => {
    loading = false;
    if (ok) matcher = new HanziLookup.Matcher("mmah");
    else return showStatus("drawFail");
    recognise();
    buildShapes();
  };
  loadLevels();
  try {
    HanziLookup.init("mmah", `vendor/mmah.json?v=${HW_VERSION}`, done);
  } catch (err) {
    console.warn(err);
    done(false);
  }
}

function loadLevels() {
  try {
    fetch(`vendor/hw/hsk.json?v=${HW_VERSION}`).then((r) => (r.ok ? r.json() : null)).then((list) => {
      if (!list) return;
      levels = new Map();
      list.forEach((chars, i) => { for (const ch of chars) levels.set(ch, i + 1); });
      recognise();
    }, () => {});
  } catch (err) { /* without levels the lists are only not re-ordered */ }
}

// about 9,000 shapes: a slice per frame, so the pad keeps drawing meanwhile
function buildShapes() {
  const data = HanziLookup.data && HanziLookup.data.mmah;
  if (shapes || !data) return;
  shapes = new HwMatch.Shapes(data);
  const step = () => {
    if (shapes.build(400)) recognise();
    else setTimeout(step, 0);
  };
  step();
}

// HanziLookupJS on the stroke corners; it throws on a drawing it cannot take, which shows nothing
function engine(drawn) {
  let out = [];
  try {
    matcher.match(new HanziLookup.AnalyzedCharacter(HwMatch.smooth(drawn)), HwMatch.DEPTH,
      (found) => { out = found.map((m) => [m.character, m.score]); });
  } catch (err) {
    console.warn(err);
  }
  return out;
}

function matches(drawn) {
  const shape = shapes && shapes.ready() ? shapes.match(drawn, HwMatch.DEPTH) : [];
  return HwMatch.withoutModel(engine(drawn), shape, levels);
}

// loads the picture model the first time the pad opens; without it the pad still works
async function loadModel() {
  if (modelState) return;
  modelState = "loading";
  try {
    const started = performance.now();
    const base = new URL("vendor/hw/", document.baseURI).href;
    const ort = await import(`${base}ort.wasm.bundle.min.mjs?v=${HW_VERSION}`);
    ort.env.wasm.numThreads = 1; // GitHub Pages cannot turn on the browser's shared memory
    ort.env.wasm.wasmPaths = { wasm: `${base}ort-wasm-simd-threaded.wasm?v=${HW_VERSION}` };
    const [session, labels] = await Promise.all([
      ort.InferenceSession.create(`${base}rec.onnx?v=${HW_VERSION}`),
      fetch(`${base}labels.json?v=${HW_VERSION}`).then((r) => r.json()),
    ]);
    model = { ort, session, labels };
    modelState = "ready";
    console.info(`handwriting model ready in ${Math.round(performance.now() - started)} ms`);
    recognise();
  } catch (err) {
    console.warn(err);
    modelState = "failed";
  }
}

async function readPicture(drawn) {
  const { ort, session, labels } = model;
  if (!known) known = new Set(HanziLookup.data.mmah.chars.map((c) => c[0]));
  const out = await session.run({
    [session.inputNames[0]]: new ort.Tensor("float32", HwMatch.picture(drawn), [1, 3, HwMatch.SIDE, HwMatch.SIDE]),
  });
  const scores = out[session.outputNames[0]];
  return HwMatch.readModel(scores.data, scores.dims, labels, (ch) => known.has(ch), HwMatch.DEPTH);
}

function showCands(list) {
  const found = list.slice(0, HW_LIMIT).map(([ch]) => ch);
  $("pad-cands").replaceChildren(...found.map((ch) =>
    el("button", { type: "button", class: "pad-cand zh", lang: "zh-CN" }, ch)));
  $("pad-cands").scrollLeft = 0;
  showStatus(found.length ? "" : strokes.length ? "drawNone" : "drawHint");
}

function recognise() {
  if (!matcher) return;
  const id = ++asked, drawn = strokes.slice();
  const list = drawn.length ? matches(drawn) : [];
  if (!list.length || !model) return showCands(list);
  // with the model the list is shown once, when its reading is in (a few ms on a computer)
  modelRun = modelRun.then(async () => {
    if (id !== asked) return;
    let merged = list;
    try {
      merged = HwMatch.withModel(await readPicture(drawn), list, levels);
    } catch (err) {
      console.warn(err);
    }
    if (id === asked) showCands(merged);
  });
}

// a curve through the middle of each pair of samples, so corners between them are rounded off
function trace(points) {
  ink.beginPath();
  ink.moveTo(points[0][0], points[0][1]);
  for (let i = 1; i < points.length - 1; i++) {
    const [x, y] = points[i], [nx, ny] = points[i + 1];
    ink.quadraticCurveTo(x, y, (x + nx) / 2, (y + ny) / 2);
  }
  const [x, y] = points[points.length - 1];
  ink.lineTo(x, y);
  ink.stroke();
}

function paint() {
  // one canvas pixel for each screen pixel, as in a drawing app; never fewer than before
  const size = Math.min(2048, Math.max(768, Math.ceil(canvas.clientWidth * (window.devicePixelRatio || 1))));
  if (canvas.width !== size) canvas.width = canvas.height = size;
  const scale = canvas.width / HW_SIZE;
  ink.setTransform(scale, 0, 0, scale, 0, 0);
  ink.clearRect(0, 0, HW_SIZE, HW_SIZE);
  ink.strokeStyle = getComputedStyle(canvas).color;
  ink.lineWidth = 5;
  ink.lineCap = ink.lineJoin = "round";
  for (const points of inkNow ? [...inks, inkNow] : inks) trace(points);
  $("pad-undo").disabled = $("pad-clear").disabled = !strokes.length;
}

function clearPad() {
  strokes = [];
  inks = [];
  stroke = inkNow = null;
  paint();
  recognise();
}

function setPad(open) {
  if (open === !pad.hidden) return;
  pad.hidden = !open;
  $("draw").setAttribute("aria-expanded", String(open));
  if (!open) return;
  input.blur(); // keeps the phone keyboard away
  clearPad();
  loadMatcher();
  loadModel();
}

// where the pointer is in the 256 box, not rounded
function exact(e) {
  const box = canvas.getBoundingClientRect();
  const at = (v) => Math.max(0, Math.min(HW_SIZE - 1, v));
  return [at((e.clientX - box.left - canvas.clientLeft) * HW_SIZE / canvas.clientWidth),
    at((e.clientY - box.top - canvas.clientTop) * HW_SIZE / canvas.clientHeight)];
}

// for the matcher: the same position as a whole number
function point(e) {
  const [x, y] = exact(e);
  return [Math.round(x), Math.round(y)];
}

canvas.addEventListener("pointerdown", (e) => {
  if (!e.isPrimary || e.button) return;
  e.preventDefault();
  try { canvas.setPointerCapture(e.pointerId); } catch (err) { /* not a live pointer */ }
  stroke = [point(e)];
  inkNow = [exact(e)];
  paint();
});

canvas.addEventListener("pointermove", (e) => {
  if (!stroke || !e.isPrimary) return;
  // a fast finger moves several steps between two events; the browser keeps them for drawing
  const steps = e.getCoalescedEvents ? e.getCoalescedEvents() : [];
  for (const step of steps.length ? steps : [e]) {
    const q = exact(step), last = inkNow[inkNow.length - 1];
    if (Math.hypot(q[0] - last[0], q[1] - last[1]) >= 0.25) inkNow.push(q);
  }
  const p = point(e);
  const last = stroke[stroke.length - 1];
  if (p[0] !== last[0] || p[1] !== last[1]) stroke.push(p);
  paint();
});

function endStroke(e) {
  if (!stroke || !e.isPrimary) return;
  // the matcher needs two points; a tap is a short dot
  if (stroke.length === 1) {
    stroke.push([stroke[0][0] + 2, stroke[0][1] + 2]);
    inkNow.push([inkNow[0][0] + 2, inkNow[0][1] + 2]);
  }
  strokes.push(stroke);
  inks.push(inkNow);
  stroke = inkNow = null;
  paint();
  recognise();
}
canvas.addEventListener("pointerup", endStroke);
canvas.addEventListener("pointercancel", endStroke);

// A stroke belongs to the pad, not to the page. touch-action: none (style.css) stops the scroll,
// but Chrome still took a quick stroke for a fling and spent the next tap anywhere on the page on
// stopping it, so after drawing every button needed two taps. Cancelling the touches keeps the
// browser's gestures out; the pointer events above still come. (The practice board does the same.)
for (const type of ["touchstart", "touchmove"]) {
  canvas.addEventListener(type, (e) => { if (e.cancelable) e.preventDefault(); }, { passive: false });
}

$("pad-undo").addEventListener("click", () => {
  strokes.pop();
  inks.pop();
  paint();
  recognise();
});
$("pad-clear").addEventListener("click", clearPad);
window.addEventListener("resize", () => { if (!pad.hidden) paint(); });
$("pad-close").addEventListener("click", () => setPad(false));
$("draw").addEventListener("click", () => setPad(pad.hidden));

// A chosen character goes into the search box; the pad is ready for the next one.
$("pad-cands").addEventListener("click", (e) => {
  const button = e.target.closest("button.pad-cand");
  if (!button) return;
  clearTimeout(timer);
  // pinyin, or the name of the page that is open, is not part of the new word
  const keep = HAN.test(input.value) && input.value !== synced;
  const typed = splitTyped(input.value.trim()); // 我想qu: the drawn character replaces "qu"
  input.value = (keep ? (typed ? typed[0] : input.value.trim()) : "") + button.textContent;
  clearPad();
  runSearch(false);
});

// leaving for a result or typing puts the pad away
input.addEventListener("focus", () => setPad(false));
$("form").addEventListener("submit", () => setPad(false));
$("cands").addEventListener("click", (e) => { if (e.target.closest(".cand")) setPad(false); });
$("home").addEventListener("click", () => setPad(false));
$("about-link").addEventListener("click", () => setPad(false));

padStrings();
