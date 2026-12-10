// Writes the small files the draw pad reads next to vendor/mmah.json:
//   vendor/hw/hsk.json     the characters of each HSK level (1 to 7, 7 = levels 7-9), lowest level a
//                          character appears in; used to move common characters up a little
//   vendor/hw/labels.json  the PP-OCRv6 tiny model's classes, from its inference.yml (only with --model)
//
//   node tools/hw-data.mjs [--model path/to/inference.yml]
// Run python tools/stamp.py afterwards: the handwriting version covers these files.
import { readFileSync, writeFileSync, readdirSync, mkdirSync } from "node:fs";
import { join, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
mkdirSync(join(root, "vendor/hw"), { recursive: true });

const level = new Map();
for (const f of readdirSync(join(root, "data/hsk")).filter((f) => /^\d+-\d+\.json$/.test(f))) {
  const n = +f.split("-")[0];
  for (const row of JSON.parse(readFileSync(join(root, "data/hsk", f), "utf8")))
    for (const ch of row[0]) if (/\p{Script=Han}/u.test(ch) && !(level.get(ch) <= n)) level.set(ch, n);
}
const levels = Array.from({ length: 7 }, (_, i) => [...level].filter(([, n]) => n === i + 1).map(([ch]) => ch).sort().join(""));
writeFileSync(join(root, "vendor/hw/hsk.json"), JSON.stringify(levels) + "\n");
console.log(`hsk.json: ${level.size} characters`);

const at = process.argv.indexOf("--model");
if (at > 0) {
  // character_dict: a YAML list, one "- x" per line; class 0 is the blank and the last one a space
  const yml = readFileSync(process.argv[at + 1], "utf8").replace(/\r\n/g, "\n");
  const start = yml.indexOf("character_dict:");
  const dict = [];
  for (const line of yml.slice(start).split("\n").slice(1)) {
    const m = line.match(/^\s*- (.*)$/);
    if (!m) break;
    let v = m[1];
    if (/^(['"]).*\1$/.test(v)) v = v[0] === "'" ? v.slice(1, -1).replace(/''/g, "'") : JSON.parse(v);
    dict.push(v);
  }
  const labels = ["", ...dict, " "];
  writeFileSync(join(root, "vendor/hw/labels.json"), JSON.stringify(labels) + "\n");
  console.log(`labels.json: ${labels.length} classes`);
}
