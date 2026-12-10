// Engine adapter for tools/hw-bench.mjs: the handwriting matcher the site uses today.
// It runs vendor/hanzilookup.js and vendor/mmah.json the same way handwriting.js does:
//   new HanziLookup.Matcher("mmah")  +  matcher.match(new HanziLookup.AnalyzedCharacter(strokes), limit, cb)
// with strokes as arrays of whole-number [x, y] points in a 256 box.
//
// An engine module exports  load(root, options) -> engine  where engine has:
//   name                         a label for the report
//   match(strokes, limit)        -> [{ ch, score }] best first
//   subset(chars)                (optional) the same engine limited to these characters, for re-ranking
import { readFileSync } from "node:fs";
import { join } from "node:path";
import vm from "node:vm";

export function load(root, { looseness } = {}) {
  const ctx = vm.createContext({ console, Number, Math });
  vm.runInContext(readFileSync(join(root, "vendor/hanzilookup.js"), "utf8") + "\n;this.HanziLookup = HanziLookup;", ctx, { filename: "hanzilookup.js" });
  const HL = ctx.HanziLookup;
  // what HanziLookup.init does after the download
  const data = JSON.parse(readFileSync(join(root, "vendor/mmah.json"), "utf8"));
  data.substrokes = HL.decodeCompact(data.substrokes);
  HL.data.mmah = data;
  const byChar = new Map(data.chars.map((c) => [c[0], c]));
  let n = 0;
  const make = (name, chars, loose) => {
    const matcher = new HL.Matcher(name, loose);
    return {
      name: `HanziLookupJS mmah${loose ? ` looseness ${loose}` : ""}`,
      chars,
      match(strokes, limit = 10) {
        let out = [];
        matcher.match(new HL.AnalyzedCharacter(strokes), limit, (found) => { out = found.map((m) => ({ ch: m.character, score: m.score })); });
        return out;
      },
      // a matcher over only these characters: cheap second pass over a short list
      subset(list) {
        const key = `sub${++n}`;
        HL.data[key] = { chars: list.map((c) => byChar.get(c)).filter(Boolean), substrokes: data.substrokes };
        const m = make(key, null, loose);
        return { match: (s, limit) => m.match(s, limit), free: () => { delete HL.data[key]; } };
      },
    };
  };
  return make("mmah", data.chars.map((c) => c[0]), looseness);
}
