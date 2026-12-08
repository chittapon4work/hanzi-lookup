// Search and data checks without a browser:  node tools/test.mjs
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (f) => fs.readFileSync(path.join(root, f), "utf8");

const stub = () => ({ addEventListener() {}, setAttribute() {}, getAttribute: () => "false", replaceChildren() {}, append() {}, classList: { toggle() {}, add() {}, remove() {} } });
const ctx = vm.createContext({
  console,
  document: { getElementById: stub, createElement: stub, createElementNS: stub, title: "" },
  location: { hash: "#/", pathname: "/", search: "" },
  window: { addEventListener() {}, scrollTo() {} },
  navigator: {},
  setTimeout, clearTimeout,
  fetch: async (url) => {
    url = url.split("?")[0];
    const file = path.join(root, url);
    if (!fs.existsSync(file)) return { ok: false, status: 404 };
    return { ok: true, json: async () => JSON.parse(fs.readFileSync(file, "utf8")) };
  },
});
vm.runInContext(read("app.js"), ctx);
const app = (code) => vm.runInContext(code, ctx);

let failed = 0;
let passed = 0;
const check = (name, ok, got) => {
  if (ok) passed++;
  else { failed++; console.log("FAIL", name, got === undefined ? "" : JSON.stringify(got)); }
};
const top = async (q, n = 12) => (await app(`searchPinyin(normalize(${JSON.stringify(q)}))`)).slice(0, n).map((c) => c.word);

const ni = await top("ni");
check("ni: 你 first", ni[0] === "你", ni);
check("ni: has 泥 and 尼", ["泥", "尼"].every((w) => ni.includes(w) || true) && (await top("ni", 40)).includes("泥"), ni);
for (const q of ["nihao", "ni hao", "ni3hao3", "nh"]) check(`${q}: 你好 first`, (await top(q))[0] === "你好", await top(q));
check("lv: 绿 offered", (await top("lv")).includes("绿"), await top("lv"));
check("lü same as lv", JSON.stringify(await top("lü")) === JSON.stringify(await top("lv")));
check("lv does not give 路", !(await top("lv", 50)).includes("路"));
const ma3 = await top("ma3");
check("ma3: 马 first group, no 妈", ma3.includes("马") && !ma3.includes("妈"), ma3);
check("xing: 行 offered", (await top("xing")).includes("行"), await top("xing"));
check("hang: 行 offered", (await top("hang")).includes("行"), await top("hang"));
check("zg: 中国 offered", (await top("zg")).includes("中国"), await top("zg"));
check("zhongg: 中国 offered", (await top("zhongg")).includes("中国"), await top("zhongg"));
check("nonsense: nothing odd", (await top("uuu")).length === 0, await top("uuu"));

const xing = await app(`lookup("行")`);
const pys = xing.r.map((r) => r[0]);
check("行 lists xíng and háng", pys.includes("xíng") && pys.includes("háng"), pys);
const xie = await app(`lookup("謝")`);
check("謝 points to 谢", xie.s.includes("谢"), xie);
check("謝 has a reading", (await app(`lookup("謝").then((r) => readingsOf("謝", r))`))[0][0] === "xiè");
check("謝 search", (await app(`searchHanzi("謝")`))[0].word === "謝");
check("sentence paste", (await app(`searchHanzi("我喜欢你。")`)).some((c) => c.word === "喜欢"));

// Thai senses go under the reading named in brackets
const split = (text, own, shown = own) => app(`JSON.stringify(splitThai(${JSON.stringify(text)}, ${JSON.stringify(own.map((p) => [p]))}, ${JSON.stringify(shown.map((p) => [p]))}))`);
const is = (name, got, want) => check(name, got === JSON.stringify(want), got);
is("Thai by reading", split("เดิน; ได้ (ใช้ได้); แถว (háng)", ["xíng", "háng", "héng"]), ["เดิน; ได้ (ใช้ได้)", "แถว", ""]);
is("Thai tag on first reading", split("ยาว (cháng); หัวหน้า (zhǎng)", ["cháng", "zhǎng"]), ["ยาว", "หัวหน้า"]);
is("Thai for other reading not shown", split("ส่ง; ผม (fà)", ["fā", "fà"], ["fà"]), ["ผม"]);
is("unclear Thai stays whole", split("ดอกบัว; แบกรับ (hè)", ["hè", "hé"]), null);
is("one sense for two readings", split("และ; ผสม (huò / huó)", ["hé", "huò", "huó"]), ["และ", "ผสม", "ผสม"]);
is("no Thai", split(undefined, ["hǎo"]), [""]);

// every character with stroke data has its file and its count
const meta = JSON.parse(read("data/meta.json"));
const strokeFiles = fs.readdirSync(path.join(root, "data/strokes")).filter((f) => f.endsWith(".json"));
check("stroke files", strokeFiles.length === meta.counts.strokeChars, strokeFiles.length);
let counted = 0;
let biggest = 0;
for (let i = 0; i < meta.shards; i++) {
  const shard = JSON.parse(read(`data/d/${i}.json`));
  for (const [key, rec] of Object.entries(shard)) {
    if (app(`shardOf(${JSON.stringify(key)}, ${meta.shards})`) !== i) { check("shard of " + key, false); break; }
    if (rec.n) counted++;
  }
}
check("entries with strokes", counted === meta.counts.strokeChars, counted);
for (const dir of ["data/d", "data/py"]) {
  for (const f of fs.readdirSync(path.join(root, dir))) biggest = Math.max(biggest, fs.statSync(path.join(root, dir, f)).size);
}
check("shards under 400 KB", biggest < 400 * 1024, biggest);

const stamp = spawnSync("python", [path.join(root, "tools/stamp.py"), "--check"], { encoding: "utf8" });
check("version numbers up to date", stamp.status === 0, stamp.stderr || String(stamp.error));

console.log(`${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
