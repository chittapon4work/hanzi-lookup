// Accuracy and speed of the sentence input (ime.js) on tools/ime-testset.tsv.
//   node tools/eval_ime.mjs [dev|test|all] [--show N]
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const which = ["dev", "test", "all"].find((a) => args.includes(a)) || "dev";
const show = args.includes("--show") ? +args[args.indexOf("--show") + 1] : 0;
const modelDir = args.includes("--model") ? path.resolve(args[args.indexOf("--model") + 1]) : null;

const ctx = { console, Date, Math, JSON, Map, Set, Array, Object, Number, String, Promise };
ctx.self = ctx;
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(path.join(root, "ime.js"), "utf8"), ctx);
const IME = ctx.HanziIME;
const t0 = Date.now();
await IME.load(async (p) => JSON.parse(fs.readFileSync(modelDir ? path.join(modelDir, path.basename(p)) : path.join(root, p), "utf8")));
const loadMs = Date.now() - t0;
for (const a of args.filter((x) => /^--c\.\w+=/.test(x))) {
  const [k, v] = a.slice(4).split("=");
  IME.config[k] = +v;
}

const rows = fs.readFileSync(path.join(root, "tools/ime-testset.tsv"), "utf8").split("\n")
  .filter((l) => l && !l.startsWith("#") && !l.startsWith("set\t"))
  .map((l) => l.split("\t"))
  .filter((r) => which === "all" || r[0] === which);

const same = (a, b) => a === b;
const fold = (s) => s.replace(/[她它]/g, "他").replace(/妳/g, "你");

function charErrors(got, want) {
  // edit distance on characters
  const a = Array.from(got), b = Array.from(want);
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++)
    for (let j = 1; j <= b.length; j++)
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return d[a.length][b.length];
}

let exact = 0, exactFold = 0, chars = 0, errs = 0, errsFold = 0, top3 = 0;
const times = [];
const bad = [];
for (const [, id, want, py] of rows) {
  const input = py.split(" ").map((x) => x.replace(/[1-5]$/, "")).join("");
  const t = process.hrtime.bigint();
  const r = IME.decode(input);
  times.push(Number(process.hrtime.bigint() - t) / 1e6);
  const got = r ? r.sentence || "" : "";
  if (same(got, want)) exact++;
  if (fold(got) === fold(want)) exactFold++;
  if (r && [got, ...(r.alts || [])].includes(want)) top3++;
  chars += Array.from(want).length;
  errs += charErrors(got, want);
  errsFold += charErrors(fold(got), fold(want));
  if (got !== want) bad.push([id, input, want, got]);
}
times.sort((a, b) => a - b);
const pct = (x) => (100 * x).toFixed(1) + "%";
const q = (p) => times[Math.min(times.length - 1, Math.floor(p * times.length))].toFixed(1);
console.log(`set ${which}: ${rows.length} sentences, model load ${loadMs} ms (build ${IME.model.buildMs} ms)`);
console.log(`sentence top-1 ${pct(exact / rows.length)}  (他/她/它 alike ${pct(exactFold / rows.length)}), in first 3 tries ${pct(top3 / rows.length)}`);
console.log(`characters ${pct(1 - errs / chars)}  (他/她/它 alike ${pct(1 - errsFold / chars)})`);
console.log(`decode ms: median ${q(0.5)}, p90 ${q(0.9)}, max ${times[times.length - 1].toFixed(1)}`);
for (const ex of ["woxiangqushitang", "jintiantianqihenhao"]) {
  const r = IME.decode(ex);
  console.log(`${ex} -> ${r.sentence}  [${r.first.slice(0, 6).map((c) => c.w).join(" ")}]`);
}
for (const b of bad.slice(0, show)) console.log(b.join("\t"));
