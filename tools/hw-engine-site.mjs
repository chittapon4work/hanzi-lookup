// Engine adapter for tools/hw-bench.mjs: the draw pad as it is now, with the same code (hwmatch.js).
//   without --model: HanziLookupJS on the smoothed strokes + the shape matcher + HSK, merged
//   with --model:    the same list merged with the PP-OCRv6 tiny model (vendor/hw), run by the
//                    onnxruntime-web build the site ships, in Node. In Node that build also wants the
//                    package's ort-wasm-simd-threaded.mjs, which the site does not need: set
//                    ORT_WEB_DIST to the dist folder of onnxruntime-web 1.31.1 (npm pack onnxruntime-web@1.31.1).
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import vm from "node:vm";

export async function load(root, { model = false } = {}) {
  const ctx = vm.createContext({ console, Number, Math });
  vm.runInContext(readFileSync(join(root, "vendor/hanzilookup.js"), "utf8") + "\n;this.HanziLookup = HanziLookup;", ctx);
  const HL = ctx.HanziLookup;
  const data = JSON.parse(readFileSync(join(root, "vendor/mmah.json"), "utf8"));
  data.substrokes = HL.decodeCompact(data.substrokes);
  HL.data.mmah = data;
  const H = createRequire(import.meta.url)(join(root, "hwmatch.js"));
  let t = performance.now();
  const shapes = new H.Shapes(data);
  shapes.build();
  const buildMs = performance.now() - t;
  const levels = new Map();
  JSON.parse(readFileSync(join(root, "vendor/hw/hsk.json"), "utf8")).forEach((chars, i) => { for (const ch of chars) levels.set(ch, i + 1); });
  const matcher = new HL.Matcher("mmah");
  const engine = (s) => {
    let out = [];
    try { matcher.match(new HL.AnalyzedCharacter(H.smooth(s)), H.DEPTH, (f) => { out = f.map((m) => [m.character, m.score]); }); } catch { out = []; }
    return out;
  };
  const step1 = (s) => H.withoutModel(engine(s), shapes.match(s, H.DEPTH), levels);
  const chars = data.chars.map((c) => c[0]);
  const as = (list, limit) => list.slice(0, limit).map(([ch, score]) => ({ ch, score }));
  if (!model) return { name: `site step 1 (shape build ${buildMs.toFixed(0)} ms)`, chars, match: (s, limit = 10) => as(step1(s), limit) };

  const ort = await import(pathToFileURL(join(root, "vendor/hw/ort.wasm.bundle.min.mjs")).href);
  ort.env.wasm.numThreads = 1;
  if (process.env.ORT_WEB_DIST) ort.env.wasm.wasmPaths = pathToFileURL(process.env.ORT_WEB_DIST).href.replace(/\/?$/, "/");
  t = performance.now();
  const session = await ort.InferenceSession.create(readFileSync(join(root, "vendor/hw/rec.onnx")));
  const loadMs = performance.now() - t;
  const labels = JSON.parse(readFileSync(join(root, "vendor/hw/labels.json"), "utf8"));
  const known = new Set(chars);
  const keep = (ch) => known.has(ch);
  const input = session.inputNames[0];
  return {
    name: `site step 1 + PP-OCRv6 tiny (onnxruntime-web in Node, model load ${loadMs.toFixed(0)} ms)`,
    chars,
    async match(s, limit = 10) {
      const out = await session.run({ [input]: new ort.Tensor("float32", H.picture(s), [1, 3, H.SIDE, H.SIDE]) });
      const o = out[session.outputNames[0]];
      return as(H.withModel(H.readModel(o.data, o.dims, labels, keep, H.DEPTH), step1(s), levels), limit);
    },
  };
}
