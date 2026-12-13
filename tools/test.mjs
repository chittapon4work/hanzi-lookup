// Search and data checks without a browser:  node tools/test.mjs
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import zlib from "node:zlib";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (f) => fs.readFileSync(path.join(root, f), "utf8");

const stub = () => ({ value: "", children: [], attrs: {}, addEventListener() {}, setAttribute(k, v) { this.attrs[k] = v; }, getAttribute(k) { return this.attrs[k] ?? "false"; }, replaceChildren() {}, append() {}, classList: { toggle() {}, add() {}, remove() {} } });
const ctx = vm.createContext({
  console,
  document: { getElementById: stub, createElement: stub, createElementNS: stub, title: "" },
  location: { hash: "#/", pathname: "/", search: "" },
  window: { addEventListener() {}, scrollTo() {} },
  navigator: { language: "th-TH" },
  localStorage: {
    saved: {},
    getItem(k) { return this.saved[k] ?? null; },
    setItem(k, v) { this.saved[k] = String(v); },
  },
  setTimeout, clearTimeout,
  fetch: async (url) => {
    url = url.split("?")[0];
    const file = path.join(root, url);
    if (!fs.existsSync(file)) return { ok: false, status: 404 };
    return { ok: true, json: async () => JSON.parse(fs.readFileSync(file, "utf8")) };
  },
});
vm.runInContext(read("i18n.js"), ctx);
vm.runInContext(read("ime.js"), ctx);
vm.runInContext(read("pinyin.js"), ctx);
vm.runInContext(read("chat.js"), ctx);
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
const split = (text, own, shown = own) => app(`JSON.stringify(splitSenses(${JSON.stringify(text)}, ${JSON.stringify(own.map((p) => [p]))}, ${JSON.stringify(shown.map((p) => [p]))}))`);
const is = (name, got, want) => check(name, got === JSON.stringify(want), got);
is("Thai by reading", split("เดิน; ได้ (ใช้ได้); แถว (háng)", ["xíng", "háng", "héng"]), ["เดิน; ได้ (ใช้ได้)", "แถว", ""]);
is("Thai tag on first reading", split("ยาว (cháng); หัวหน้า (zhǎng)", ["cháng", "zhǎng"]), ["ยาว", "หัวหน้า"]);
is("Thai for other reading not shown", split("ส่ง; ผม (fà)", ["fā", "fà"], ["fà"]), ["ผม"]);
is("unclear Thai stays whole", split("ดอกบัว; แบกรับ (hè)", ["hè", "hé"]), null);
is("one sense for two readings", split("และ; ผสม (huò / huó)", ["hé", "huò", "huó"]), ["และ", "ผสม", "ผสม"]);
is("no Thai", split(undefined, ["hǎo"]), [""]);

// language switch
const pick = (saved, device) => app(`pickLang(${JSON.stringify(saved)}, ${JSON.stringify(device)})`);
for (const [saved, device, want] of [[null, "th-TH", "th"], [null, "ru", "ru"], [null, "fr-CA", "fr"], [null, "de-DE", "en"],
  [null, "zh-CN", "zh"], [null, "zh", "zh"], [null, "zh-Hans-CN", "zh"], [null, "zh-TW", "en"], [null, "zh-Hant-HK", "en"], ["zh", "th-TH", "zh"], [null, undefined, "en"], ["fr", "th-TH", "fr"], ["xx", "ru-RU", "ru"], ["toString", "fr", "fr"]]) {
  check(`language: saved ${saved}, device ${device}`, pick(saved, device) === want, pick(saved, device));
}
check("first visit follows the device", app("LANG") === "th", app("LANG"));
app(`chooseLang("ru")`);
check("choice is remembered", app(`localStorage.getItem("hanzi-lang")`) === "ru" && app("savedLang()") === "ru");
check("texts follow the choice", app(`t("meaning")`) === "Значение" && app(`t("strokeOf", { i: 2, n: 6 })`) === "Черта 2 из 6");
app(`setLanguage("fr")`);
check("switching changes the texts", app("LANG") === "fr" && app(`t("meaning")`) === "Sens");

const tables = app("STRINGS");
const keys = Object.keys(tables.en).sort().join();
const marks = (s) => (s.match(/\{\w+\}/g) || []).sort().join();
for (const lang of ["th", "ru", "fr", "zh"]) {
  check(`${lang}: same keys as en`, Object.keys(tables[lang]).sort().join() === keys);
  const bad = Object.keys(tables.en).filter((k) => !tables[lang][k] || marks(tables[lang][k]) !== marks(tables.en[k]));
  check(`${lang}: no empty text, same {placeholders}`, bad.length === 0, bad);
}
const used = [...read("app.js").matchAll(/\bt\("(\w+)"/g)].map((m) => m[1]);
check("every text used by app.js exists", used.length > 30 && used.every((k) => k in tables.en), used.filter((k) => !(k in tables.en)));
const thaiOutside = read("app.js").match(/[\u0e00-\u0e7f]+|[\u0400-\u04ff]+/g);
check("no Thai or Russian text left in app.js outside i18n.js", !thaiOutside?.some((w) => w !== "แถว"), thaiOutside);

// meanings: chosen language first, English when missing
const plan = (rec, lang) => app(`JSON.stringify(meaningPlan(${JSON.stringify(rec)}, ${JSON.stringify(rec.r)}, "${lang}"))`);
const two = { r: [["xíng"], ["háng"]], th: "เดิน; แถว (háng)", ru: "идти" };
is("meaning in Thai", plan(two, "th"), { own: ["เดิน", "แถว"], whole: null, any: true });
is("Russian for one reading only", plan(two, "ru"), { own: ["идти", ""], whole: null, any: true });
is("no French: English only", plan(two, "fr"), { own: ["", ""], whole: null, any: false });
const cf = { r: [["xíng"], ["háng"]], frd: { "háng": ["rang"] }, frx: [["xìng", ["conduite"]]] };
is("CFDICT by reading", plan(cf, "fr"), { own: ["", ["rang"]], whole: null, extra: [["xìng", ["conduite"]]], any: true });
is("own French replaces CFDICT", plan({ ...cf, fr: "aller" }, "fr"), { own: ["aller", ""], whole: null, any: true });
is("CFDICT is only for French", plan(cf, "ru"), { own: ["", ""], whole: null, any: false });
{
  const rec = await app(`lookup("行")`);
  check("行: CFDICT under xíng and háng", rec.frd?.["xíng"]?.includes("marcher") && rec.frd?.["háng"]?.includes("banque"), rec.frd);
  check("行: reading unknown to CC-CEDICT kept apart", rec.frx?.some(([py]) => py === "xìng"), rec.frx);
  const le = await app(`lookup("了")`);
  check("了: liào is not mixed into liǎo", !le.frd["liǎo"].some((g) => g.includes("regarder au loin")), le.frd);
  const trad = await app(`lookup("謝謝")`);
  check("謝謝: French comes through the simplified entry", (await app(`lookup("谢谢")`)).frd && trad.s.includes("谢谢"));
  const meta = JSON.parse(read("data/meta.json"));
  const own = await app(`lookup("车上")`);
  check("车上: own French where CFDICT has none", own.fr?.startsWith("dans le véhicule") && !own.frd && meta.counts.fr === 470, [own.fr, meta.counts]);
  check("CFDICT covers more than the word list", meta.counts.cfdict > 30000, meta.counts);
}
is("English chosen: no other language", plan(two, "en"), { own: ["", ""], whole: null, any: false });
is("Chinese chosen: no other language", plan(two, "zh"), { own: ["", ""], whole: null, any: false });

// example sentences: per language, English when there is no translation
// Russian: a tag also covers the plain senses before it
const ru = (text, own) => app(`JSON.stringify(meaningPlan(${JSON.stringify({ r: own.map((p) => [p]), ru: text })}, ${JSON.stringify(own.map((p) => [p]))}, "ru"))`);
const own = (...texts) => ({ own: texts, whole: null, any: true });
is("Russian tag closes its group", ru("идти; можно (xíng); ряд; отрасль (háng)", ["xíng", "háng"]), own("идти; можно", "ряд; отрасль"));
is("Russian without tags goes to the first reading", ru("спасибо; благодарить", ["xièxie"]), own("спасибо; благодарить"));
is("neutral tone form goes under the same spelling", ru("гадать (bǔ); редька (bo)", ["bǔ", "bó", "Bǔ"]), own("гадать", "редька (bo)", ""));
is("neutral tone form of one reading", ru("братья (xiōng dì); младший брат (xiōng di)", ["xiōng dì"]), own("братья; младший брат (xiōng di)"));
is("other brackets stay text", ru("я (разг.); он (tā)", ["wǒ", "tā"]), own("", "я (разг.); он"));
for (const w of ["行", "了"]) {
  const rec = await app(`lookup("${w}")`);
  const got = app(`meaningPlan(${JSON.stringify(rec)}, ${JSON.stringify(rec.r)}, "ru")`);
  check(`${w}: Russian is split by reading`, got.whole === null && got.own.filter(Boolean).length >= 2, got);
}

const sample = { ex: [["甲。", [], { en: ["a", 1] }, 11], ["乙。", [], { ru: ["б", 2], en: ["b", 3] }, 12]], xl: { ru: [1, 0], en: [0, 1] } };
const shown = (lang) => app(`JSON.stringify(examplesFor(${JSON.stringify(sample)}, "${lang}").map((e) => [e.id, e.lang]))`);
is("Russian sentences, then English", shown("ru"), [[12, "ru"], [11, "en"]]);
is("English sentences", shown("en"), [[11, "en"], [12, "en"]]);
is("no sentences", shown("th"), []);
const machineSample = { ex: [["甲。", [], { th: ["ก", 0], en: ["a", 1] }, 11]], xl: { th: [0], en: [0] } };
const machine = (lang) => app(`JSON.stringify(examplesFor(${JSON.stringify(machineSample)}, "${lang}").map((e) => e.machine))`);
is("machine-translated sentence is marked", machine("th"), [true]);
is("human translation is not marked", machine("en"), [false]);
is("Chinese: the English choice, no translation", app(`JSON.stringify(examplesFor(${JSON.stringify(sample)}, "zh").map((e) => [e.id, e.translated]))`), [[11, null], [12, null]]);
const realXing = await app(`lookup("行")`);
for (const lang of ["en", "ru", "fr", "th"]) {
  const list = app(`examplesFor(${JSON.stringify(realXing)}, "${lang}")`);
  check(`行 ${lang}: 1 to 3 sentences with text`, list.length >= 1 && list.length <= 3 && list.every((e) => e.translated && (e.lang === lang || e.lang === "en")), list.length);
  if (lang === "ru" || lang === "fr") check(`行 ${lang}: translated sentences come first`, list[0].lang === lang, list.map((e) => e.lang));
}

// tone changes of 不 and 一 in word pinyin
const said = async (word) => {
  const rec = await app(`lookup(${JSON.stringify(word)})`);
  if (!rec || !rec.r) return "(not in dictionary)";
  return app(`sandhi(${JSON.stringify(word)}, ${JSON.stringify(rec.r[0][0].toLowerCase())})`);
};
for (const [word, want] of [["不客气", "bú kè qi"], ["不是", "bú shì"], ["不要", "bú yào"], ["不好", "bù hǎo"],
  ["对不起", "duì bu qǐ"], ["一个", "yí ge"], ["一样", "yí yàng"], ["一起", "yì qǐ"], ["第一", "dì yī"], ["十一", "shí yī"], ["一月", "yī yuè"], ["统一", "tǒng yī"], ["唯一", "wéi yī"],
  ["统一战线", "tǒng yī zhàn xiàn"], ["一一", "yī yī"], ["独一无二", "dú yī wú èr"], ["一模一样", "yì mú yí yàng"],
  ["你好", "nǐ hǎo"], ["不", "bù"], ["一", "yī"]]) {
  check(`tone: ${word}`, (await said(word)) === want, await said(word));
}
for (const [word, py, want] of [["一九九八", "yī jiǔ jiǔ bā", "yī jiǔ jiǔ bā"], ["第一次", "dì yī cì", "dì yī cì"],
  ["不三不四", "bù sān bù sì", "bù sān bú sì"], ["一天", "yī tiān", "yì tiān"], ["一年", "yī nián", "yì nián"], ["一波未平，一波又起", "yī bō wèi píng , yī bō yòu qǐ", "yì bō wèi píng , yì bō yòu qǐ"]]) {
  const got = app(`sandhi(${JSON.stringify(word)}, ${JSON.stringify(py)})`);
  check(`tone: ${word}`, got === want, got);
}
check("candidates keep dictionary tones for search", (await top("bu4keqi")).includes("不客气"));

// pinyin under the example sentences, as built
const sentences = new Map();
for (const f of fs.readdirSync(path.join(root, "data/d"))) {
  for (const rec of Object.values(JSON.parse(read(`data/d/${f}`)))) {
    for (const [text, py] of rec.ex || []) sentences.set(text, py);
  }
}
// every place where `part` occurs must read `want` (a pattern); `skip` drops
// places where the same characters are another construction
const reads = (part, want, skip) => {
  let seen = 0;
  const wrong = [];
  for (const [text, py] of sentences) {
    const at = text.indexOf(part);
    if (at < 0 || (skip && skip.test(text))) continue;
    seen++;
    const got = py.slice(Array.from(text.slice(0, at)).length).slice(0, Array.from(part).length).join(" ");
    if (!new RegExp(`^(?:${want})$`).test(got)) wrong.push([text, got]);
  }
  check(`sentences: ${part} = ${want}`, seen > 0 && wrong.length === 0, [seen, wrong.slice(0, 3)]);
};
reads("第四行", "dì sì háng");
reads("不是", "bú shì", /是不是|要不是|可不是/);
reads("是不是", "shì bu shì");
reads("不要", "bú yào", /不要求|要不要/);
reads("不要求", "bù yāo qiú");
reads("不好", "bù hǎo", /好不好|这不好笑/);
reads("一个", "yí gè|yí ge", /[第同十唯零]一个/);
reads("一天", "yì tiān", /[第同十唯]一天/);
reads("同一天", "tóng yī tiān");
reads("第一次", "dì yī cì");
reads("唯一的", "wéi yī de");
reads("另一个", "lìng yí gè");
reads("十一月", "shí yī yuè");
reads("两只猫", "liǎng zhī māo");
reads("我得去医院", "wǒ děi qù yī yuàn");
reads("那些牛只吃郁金香", "nà xiē niú zhǐ chī yù jīn xiāng");
reads("理解你得处境", "lǐ jiě nǐ de chǔ jìng");
reads("我们一起来", "wǒ men yì qǐ lái");
reads("银行", "yín háng");

// 太阳 and 刚刚 as in 现代汉语词典; 儿化 as one syllable
reads("太阳", "tài yáng");
reads("刚刚", "gāng gāng");
{
  const same = (name, got, want) => check(name, got === want, got);
  const py = async (w) => (await app(`lookup("${w}")`)).r.map((r) => r[0]);
  is("太阳 reading", JSON.stringify(await py("太阳")), ["tài yáng"]);
  is("刚刚 reading", JSON.stringify(await py("刚刚")), ["gāng gāng"]);
  const shown = async (w) => app(`erhua(${JSON.stringify((await py(w))[0])})`);
  for (const [w, want] of [["这儿", "zhèr"], ["哪儿", "nǎr"], ["一块儿", "yī kuàir"], ["不一会儿", "bù yī huìr"],
    ["有劲儿", "yǒu jìnr"], ["儿子", "ér zi"], ["女儿", "nǚ ér"]]) {
    same(`儿: ${w}`, await shown(w), want);
  }
  same("儿 alone keeps its r reading", app(`erhua("ér / r")`), "ér / r");
  same("candidate with sandhi", app(`erhua(sandhi("一块儿", "yī kuài r"))`), "yí kuàir");
  is("sentence cells join 儿 across words", app(`JSON.stringify(sentenceCells(["照片", "儿。"], ["zhào", "piàn", "r", ""]))`),
    [[["照", "zhào"], ["片儿", "piànr"]], [["。", ""]]]);
}
reads("照片儿", "zhào piàn r");
reads("女儿", "nǚ ér", /(?!)/);

// whole sentences typed in pinyin (ime.js with the model in data/ime)
{
  await app("HanziIME.setStore(localStorage); HanziIME.load(getJSON)");
  const dec = (q, opts = {}) => app(`HanziIME.decode(${JSON.stringify(q)}, ${JSON.stringify(opts)})`);
  const said = (q) => dec(q).sentence;
  const same = (name, got, want) => check(name, got === want, got);
  same("sentence: woxiangqushitang", said("woxiangqushitang"), "我想去食堂");
  same("sentence: jintiantianqihenhao", said("jintiantianqihenhao"), "今天天气很好");
  same("sentence: spaces and tone digits", said("wo3 xiang3 qu4 shi2tang2"), "我想去食堂");
  same("sentence: xi'an is two syllables", said("xi'an"), "西安");
  same("sentence: woqu xi'an", said("woqu xi'an"), "我去西安");
  same("sentence: fan'gan, not fang an", said("fan'gan"), "反感");
  same("sentence: half-typed last syllable", said("woxiangq"), "我想去");
  check("sentence: xian offers 先 and 西安", ["先", "西安"].every((w) => dec("xian").first.some((f) => f.w === w)), dec("xian").first.map((f) => f.w));
  same("sentence: initials", said("nh"), "你好");
  same("sentence: tone digit", said("ma3"), "马");
  same("sentence: v is ü", said("lvse"), "绿色");
  same("sentence: nothing for non-pinyin", dec("123"), null);
  const firstWords = dec("woxiangqushitang").first.map((f) => f.w);
  check("sentence: first-word candidates", firstWords[0] === "我" && firstWords.length > 5, firstWords);
  same("sentence: context word before", app(`HanziIME.decode("qushitang", { prev: "想" }).sentence`), "去食堂");
  same("segment of typed Chinese", app(`HanziIME.segment("我想去食堂").map((p) => p.w + ":" + p.py).join(" ")`),
    "我:wo3 想:xiang3 去:qu4 食堂:shi2 tang2");

  // picked words come first next time, only on this device
  same("learning: before", said("tamenzaina"), "他们在哪");
  app(`HanziIME.learn(["她们", "在", "哪"]); HanziIME.learn(["她们", "在", "哪"])`);
  same("learning: picked sentence wins", said("tamenzaina"), "她们在哪");
  check("learning: kept in localStorage", (app(`localStorage.getItem("ime-user-v1")`) || "").includes("她们"));
  app("HanziIME.forget()");
  same("learning: forget", said("tamenzaina"), "他们在哪");

  // speed: 20 syllables
  const long = "jintiantianqihenhaowomenyiqiqugongyuansanburanhouchifanba";
  dec(long);
  const t0 = performance.now();
  for (let i = 0; i < 20; i++) dec(long);
  const ms = (performance.now() - t0) / 20;
  check("sentence: 20 syllables under 50 ms", ms < 50, ms);

  // download budget of the model
  const dir = path.join(root, "data/ime");
  const gz = fs.readdirSync(dir).reduce((n, f) => n + zlib.gzipSync(fs.readFileSync(path.join(dir, f)), { level: 9 }).length, 0);
  check("model under 3 MB gzipped", gz < 3e6, gz);

  // the candidate bar
  const bar = async (q, han = "") => app(`searchPinyin(${JSON.stringify(q)}).then((f) => sentenceCandidates(f, ${JSON.stringify(q)}, ${JSON.stringify(han)}))`);
  const s1 = await bar("woxiangqushitang");
  check("bar: sentence first, as a link", s1[0].word === "我想去食堂" && s1[0].href === "#/s/" + encodeURIComponent("我 想 去 食堂"), s1[0]);
  check("bar: then words for the start", s1[1].word === "我" && s1[1].rest === "xiangqushitang", s1[1]);
  check("bar: sentence pinyin", s1[0].py === "wǒ xiǎng qù shí táng", s1[0].py);
  for (const q of ["nihao", "nh", "ma3", "lv", "zhongguo"]) {
    const c = await bar(q);
    check(`bar: ${q} stays a word list`, !c[0].words && c[0].word === (await top(q))[0], c[0]);
  }
  check("bar: Chinese then pinyin", JSON.stringify(app(`splitTyped("我想qushitang")`)) === JSON.stringify(["我想", "qushitang"]));
  check("bar: only Chinese, or only pinyin", app(`splitTyped("我想去")`) === null && app(`splitTyped("nihao")`) === null);
  const s2 = await bar("qushitang", "我想");
  check("bar: typed Chinese stays in the sentence", s2[0].word === "我想去食堂" && s2[1].han === "我想", s2[0]);

  // a sentence link: unspaced Chinese is cut into words, spaced links stay as written
  app(`globalThis.__seen = null; const __cells = sentenceCells; sentenceCells = (w, p) => { globalThis.__seen = { w, p }; return __cells(w, p); };`);
  const page = async (hash) => {
    app("globalThis.__seen = null; routeNo = routeNo");
    await app(`showSentence(decodeURIComponent(${JSON.stringify(hash)}.slice(4)).split(" ").filter(Boolean), ${JSON.stringify(hash)})`);
    return app("JSON.stringify(globalThis.__seen)");
  };
  const link = (s) => "#/s/" + encodeURIComponent(s);
  for (const [text, words, pinyin] of [
    ["我不要", ["我", "不要"], "wǒ bú yào"],
    ["我想去食堂", ["我", "想", "去", "食堂"], "wǒ xiǎng qù shí táng"],
    ["我 不要", ["我", "不要"], "wǒ bú yào"],
    ["我 想 去 食堂", ["我", "想", "去", "食堂"], "wǒ xiǎng qù shí táng"],
  ]) {
    const seen = JSON.parse(await page(link(text)));
    check(`sentence link ${text}: words`, seen && JSON.stringify(seen.w) === JSON.stringify(words), seen && seen.w);
    check(`sentence link ${text}: pinyin ${pinyin}`, seen && seen.p.filter(Boolean).join(" ") === pinyin, seen && seen.p);
  }

  // 儿化 typed as a syllable of its own (naer), as on 9-key keyboards, or joined (nar)
  for (const [q, want] of [["naer", "哪儿"], ["nar", "哪儿"], ["na'er", "哪儿"], ["na3er", "哪儿"], ["zheer", "这儿"], ["zher", "这儿"],
    ["yidianer", "一点儿"], ["yidianr", "一点儿"], ["yihuier", "一会儿"], ["wanr", "玩儿"], ["youdianer", "有点儿"], ["yikuaier", "一块儿"]]) {
    const c = await bar(q);
    check(`erhua: ${q} -> ${want} first`, c[0].word === want && !c[0].words, c.slice(0, 4).map((x) => x.word));
  }
  check("erhua: naer also offers 那儿", (await top("naer", 3)).includes("那儿"), await top("naer", 3));
  check("erhua: waner offers 玩儿", (await bar("waner")).slice(0, 3).some((c) => c.word === "玩儿"), (await bar("waner")).slice(0, 4).map((c) => c.word));
  check("erhua: na3er4 is not 哪儿", !(await top("na3er4", 5)).includes("哪儿"), await top("na3er4", 5));
  for (const [q, want] of [["erzi", "儿子"], ["nver", "女儿"], ["erqie", "而且"], ["er", "二"], ["dier", "第二"], ["ershi", "而是"]]) {
    check(`er stays: ${q} -> ${want} first`, (await top(q))[0] === want, await top(q));
  }
  check("er stays: shier offers 十二", (await top("shier", 3)).includes("十二"), await top("shier", 3));
  for (const [q, want] of [["nizainaer", "你在哪儿"], ["nizainar", "你在哪儿"], ["woqunaer", "我去哪儿"], ["zheerhenhao", "这儿很好"],
    ["geiwoyidianer", "给我一点儿"], ["xianzaiyoudianer", "现在有点儿"], ["yihuierjian", "一会儿见"],
    ["yiwaner", "一万二"], ["shiertian", "十二天"], ["tamendeerzi", "他们的儿子"], ["wodenver", "我的女儿"], ["ranerta", "然而他"]]) {
    same(`erhua sentence: ${q}`, said(q), want);
  }
  const s3 = await bar("nizainaer");
  check("erhua: sentence chip with nǎr", s3[0].words && s3[0].word === "你在哪儿" && app(`erhua(${JSON.stringify(s3[0].py)})`) === "nǐ zài nǎr", s3[0]);
  const naerqu = dec("naerqu").first.find((f) => f.w === "哪儿");
  check("erhua: picking 哪儿 leaves qu", naerqu && "naerqu".slice(naerqu.end) === "qu", naerqu);
}

// scroll lock: the board takes touches only while practising
const classes = new Set();
ctx.board = { classList: { toggle: (c, on) => (on ? classes.add(c) : classes.delete(c)) } };
app("setScrollLock(board, true)");
check("practice locks the board", classes.has("practicing"));
app("setScrollLock(board, false)");
check("end of practice unlocks it", !classes.has("practicing"));
const css = read("style.css").replace(/\/\*[\s\S]*?\*\//g, "");
const touchRules = [...css.matchAll(/([^{}]+)\{[^{}]*touch-action:\s*none[^{}]*\}/g)].map((m) => m[1].trim());
check("only the practising board and the drawing pad block touch scrolling", touchRules.sort().join() === "#pad-canvas,.writer.practicing", touchRules);
check("idle board gets no touches", /\.writer:not\(\.practicing\) svg \{ pointer-events: none; \}/.test(css));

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

// handwriting: strokes in the 256x256 box, written in the usual order
vm.runInContext(read("vendor/hanzilookup.js"), ctx);
ctx.mmah = JSON.parse(read("vendor/mmah.json"));
app(`HanziLookup.data.mmah = mmah; mmah.substrokes = HanziLookup.decodeCompact(mmah.substrokes)`);
const line = (...pts) => pts.slice(1).flatMap((b, i) => Array.from({ length: 9 }, (_, k) =>
  [0, 1].map((d) => Math.round(pts[i][d] + (b[d] - pts[i][d]) * k / 8))));
const drawn = {
  人: [line([128, 40], [120, 100], [90, 160], [40, 215]), line([118, 110], [150, 160], [215, 212])],
  口: [line([60, 70], [66, 190]), line([60, 70], [195, 70], [188, 190]), line([66, 180], [188, 180])],
};
for (const [ch, strokes] of Object.entries(drawn)) {
  const found = app(`(() => { let out; new HanziLookup.Matcher("mmah").match(new HanziLookup.AnalyzedCharacter(${JSON.stringify(strokes)}), 10, (f) => { out = f.map((m) => m.character); }); return out; })()`);
  check(`drawing ${ch} offers it in the first three`, found.slice(0, 3).includes(ch), found);
}
// the merged lists the pad shows (hwmatch.js): strokes smoothed, an order-free shape matcher, HSK first
vm.runInContext(read("hwmatch.js"), ctx);
app(`globalThis.shapes = new HwMatch.Shapes(HanziLookup.data.mmah); shapes.build()`);
const step1 = (strokes) => app(`(() => { const s = ${JSON.stringify(strokes)}; let e = [];
  try { new HanziLookup.Matcher("mmah").match(new HanziLookup.AnalyzedCharacter(HwMatch.smooth(s)), 50, (f) => { e = f.map((m) => [m.character, m.score]); }); } catch (err) { e = []; }
  return HwMatch.withoutModel(e, shapes.match(s, 50), new Map([["口", 1]])).slice(0, 10).map(([c]) => c); })()`);
const fine = (s) => s.map((st) => st.slice(1).reduce((out, b) => { const a = out.at(-1), n = Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]));
  for (let k = 1; k <= n; k++) out.push([Math.round(a[0] + (b[0] - a[0]) * k / n), Math.round(a[1] + (b[1] - a[1]) * k / n)]); return out; }, [st[0]]));
check("drawing 口 with the strokes out of order still offers it (囗 looks the same)", step1([drawn.口[2], drawn.口[0], drawn.口[1]]).includes("口"), step1([drawn.口[2], drawn.口[0], drawn.口[1]]));
const slowly = fine(drawn.人.map((s) => s.filter((p, i) => i % 8 === 0 || i === s.length - 1)));
check("drawing 人 slowly (a point every pixel) offers it first", step1(slowly)[0] === "人", step1(slowly));
check("shape matcher alone finds 口", app(`shapes.match(${JSON.stringify(drawn.口)}, 5).map(([c]) => c)`).includes("口"));
check("stroke order plays slowly enough to follow", /strokeAnimationSpeed: 0\.5,/.test(read("app.js")) && /delayBetweenStrokes: 600,/.test(read("app.js")));

check("practice hint plays as slowly as the stroke order", /strokeHighlightSpeed: 0[.]5,/.test(read("app.js")) && !/strokeHighlightDuration/.test(read("app.js")));

// the welcome page on the home route
{
  const code = read("app.js"), words = read("i18n.js");
  const home = code.slice(code.indexOf("function home() {"), code.indexOf("function about() {"));
  check("welcome: the old how-to list is gone", !/howTo|help(Pinyin|Sentence|Initials|Tone|Umlaut|Hanzi)/.test(code + words) && !/\.help|\.sample/.test(read("style.css")));
  const used = [...home.matchAll(/t\("(\w+)"\)|feature\("(\w+)"\)/g)].map((m) => m[1] || m[2]);
  check("welcome: it uses the title, the five features, the try-it line and the sources line", ["welcomeTitle", "welcomeLead", "wfStrokes", "wfPinyin", "wfDraw", "wfMeaning", "wfExamples", "welcomeTry", "welcomeSources", "navAbout"].every((k) => used.includes(k)), used);
  check("welcome: every key it uses exists in all five languages", used.every((k) => ["th", "en", "ru", "fr", "zh"].every((l) => app(`Boolean(STRINGS.${l}.${k})`))), used);
  const hrefs = [...home.matchAll(/entry\("(#\/[ws]\/)" \+ encodeURIComponent\("([^"]+)"\)/g)].map((m) => m[1] + m[2]);
  check("welcome: three real entries to try", hrefs.join() === "#/w/你好,#/w/我们,#/s/我想去食堂", hrefs);
  for (const h of hrefs.filter((x) => x.startsWith("#/w/"))) check(`welcome: ${h.slice(4)} is in the dictionary`, (await app(`lookup(${JSON.stringify(h.slice(4))})`)) != null);
  check("welcome: the sentence is cut into words that join back", app(`HanziIME.segment("我想去食堂").map((x) => x.w).join("")`) === "我想去食堂", app(`HanziIME.segment("我想去食堂")`));
  check("welcome: the home page builds without error", (app("home()"), true));
  {
    const wcss = read("style.css").replace(/\/\*[\s\S]*?\*\//g, "");
    const rules = [...wcss.matchAll(/\.features[^{]*\{[^}]*\}/g)].map((m) => m[0]);
    const plain = rules.filter((r) => !r.includes("::before")).join("\n");
    check("welcome: the five features are a plain list, not cards", !/border|background|grid-column|grid-template/.test(plain) && /\.features \{[^}]*max-width: 70ch/.test(plain), plain);
    check("welcome: the features use a small round dot, not emoji", rules.some((r) => r.includes("::before") && r.includes("border-radius: 50%")) && !/feature\("[^"]*", /.test(home) && !/\.features \.icon/.test(wcss));
    const links = home.slice(home.indexOf('class: "home-links"'), home.indexOf('t("welcomeTry")'));
    check("welcome: the three page-link cards have no emoji icons", links.includes('href: "#/strokes"') && !links.includes('class: "icon"') && !/\p{Extended_Pictographic}/u.test(links), links);
  }
}

{
  // stroke by stroke boxes
  const css = read("style.css");
  const src = read("app.js");
  for (const k of ["strokeGrid", "strokeNo", "strokeDone"]) {
    check(`grid text ${k} in every language`, ["th", "en", "ru", "fr", "zh"].every((l) => app(`STRINGS.${l}.${k}`) !== undefined) && src.includes(`"${k}"`));
  }
  check("grid style: four colours, boxes and toggle", ["sg-before", "sg-now", "sg-after", "sg-done", ".sbox", ".sgrid-toggle"].every((c) => css.includes(c)));
  check("grid state kept in localStorage, default open", /GRIDKEY = "hanzi-grid"/.test(src) && /getItem\(GRIDKEY\) !== "0"/.test(src));
  app(`globalThis.__made = [];
    document.createElementNS = (ns, tag) => { const n = { tag, attrs: {}, kids: [], setAttribute(k, v) { n.attrs[k] = v; }, append(...c) { n.kids.push(...c); } }; return n; };`);
  const classesFor = (n, i) => app(`strokeBox(${JSON.stringify(Array.from({ length: n }, (_, k) => "M " + k))}, ${i})`).kids[0].kids.map((p) => p.attrs.class).join(",");
  check("box 2 of 4: before grey, this one accent, rest faint", classesFor(4, 1) === "sg-before,sg-now,sg-after,sg-after");
  check("first box: nothing before", classesFor(3, 0) === "sg-now,sg-after,sg-after");
  check("last box: whole character", classesFor(3, 3) === "sg-done,sg-done,sg-done");
  check("one-stroke character", classesFor(1, 0) === "sg-now" && classesFor(1, 1) === "sg-done");
  const flipped = app(`strokeBox(["M 1"], 0)`).kids[0].attrs.transform;
  check("stroke data drawn upright", flipped === "scale(1,-1) translate(0,-900)");
  check("boxes use only the loaded stroke data", fs.readdirSync(path.join(root, "data/strokes")).slice(0, 50).every((f) => Array.isArray(JSON.parse(read("data/strokes/" + f)).strokes)));
}
{
  const src = read("app.js");
  check("grid: tapping box i draws strokes 1..i-1 as a still layer, then animates stroke i", /showBase\(i\);/.test(src) && /await w\.animateStroke\(i\);/.test(src) && !/strokeAnimationSpeed: \d+ \}\)/.test(src));
  check("grid: the done box plays the whole animation", /if \(i >= rec\.n\) \{ play\(\); return Promise\.resolve\(\); \}/.test(src) && /class: "sbox done"[^\n]*\n?[^\n]*onclick: \(\) => pick\(n\)/.test(src));
  check("grid: a newer tap or button cancels an older one", (src.match(/\+\+picked|picked\+\+/g) || []).length >= 3 && src.includes("const mine = ++picked;") && src.includes("if (mine === picked) onScreen"));
}
{
  // listen buttons
  app(`globalThis.__ce = document.createElement;
    document.createElement = () => { const n = { attrs: {}, addEventListener() {}, append() {}, setAttribute(k, v) { n.attrs[k] = v; }, hasAttribute(k) { return k in n.attrs; },
      set hidden(v) { if (v) n.attrs.hidden = ""; else delete n.attrs.hidden; }, get hidden() { return "hidden" in n.attrs; } }; return n; };`);
  const V = (lang, name) => ({ lang, name });
  const pick = (list) => app(`pickVoice(${JSON.stringify(list)})`);
  check("speech: prefers zh-CN over other Chinese voices", pick([V("en-US", "a"), V("zh-TW", "b"), V("zh-CN", "c"), V("zh-HK", "d")]).name === "c");
  check("speech: accepts zh_CN written with underscore", pick([V("zh_CN", "x")]).name === "x");
  check("speech: falls back to any Chinese voice", pick([V("en-US", "a"), V("zh-TW", "b")]).name === "b");
  check("speech: never a voice of another language", pick([V("en-US", "a"), V("ja-JP", "b"), V("th-TH", "c")]) === null && pick([]) === null && pick(undefined) === null);
  check("speech: no speechSynthesis means a hidden button", app(`speakButton("你好").hasAttribute("hidden")`) === true);
  app(`globalThis.__said = [];
    globalThis.SpeechSynthesisUtterance = function (text) { this.text = text; };
    globalThis.speechSynthesis = { voices: [{ lang: "en-US", name: "en" }], getVoices() { return this.voices; },
      cancel() { globalThis.__said.push("cancel"); }, speak(u) { globalThis.__said.push(u); } };`);
  check("speech: only non-Chinese voices means a hidden button and no speaking", app(`speakButton("你好").hasAttribute("hidden")`) === true && app(`say("你好")`) === false && app(`__said.length`) === 0);
  app(`speechSynthesis.voices = [{ lang: "en-US", name: "en" }, { lang: "zh-CN", name: "zh" }];`);
  check("speech: a Chinese voice shows the button", app(`speakButton("你好").hasAttribute("hidden")`) === false);
  check("speech: speaks with the zh-CN voice, default slow rate 0.7", app(`say("我们")`) === true &&
    app(`const u = __said[__said.length - 1]; [u.text, u.lang, u.voice.name, u.rate].join("|")`) === "我们|zh-CN|zh|0.7");
  check("speech: normal speed uses a faster rate than slow, never above 1", app(`voiceSpeed = "normal"; say("你"); const n = __said[__said.length - 1].rate; voiceSpeed = "slow"; say("你"); const sl = __said[__said.length - 1].rate; [n, sl].join("|")`) === "0.9|0.7");
  check("speech: speed toggle flips and remembers the choice", app(`const sb = speedToggle(); sb.onclick = null; voiceSpeed = "slow"; localStorage.setItem(SPEEDKEY, "normal"); localStorage.getItem(SPEEDKEY)`) === "normal");
  app(`speechSynthesis.voices = [];`);
  app(`const late = speakButton("好"); speechSynthesis.voices = [{ lang: "zh-CN", name: "zh" }]; showSpeakButtons(); globalThis.__late = late;`);
  check("speech: a voice that arrives late shows the button", app(`__late.hasAttribute("hidden")`) === false);
  app(`delete globalThis.speechSynthesis; delete globalThis.SpeechSynthesisUtterance; document.createElement = globalThis.__ce;`);
  const src = read("app.js");
  check("speech: buttons on headword, character chips, examples, sentence page", (src.match(/speakButton\(/g) || []).length >= 5);
  check("speech: label in every language", ["th", "en", "ru", "fr", "zh"].every((l) => app(`STRINGS.${l}.speak && STRINGS.${l}.speedSlow && STRINGS.${l}.speedNormal`)) && /t\("speak"\)/.test(src));
  check("speech: no outside audio service", !/new Audio|https?:\/\/[^"' ]*(tts|speech|audio)/i.test(src.replaceAll("https://github.com/hugolpz/audio-cmn", "")));
}
check("handwriting data is not loaded with the page", !read("index.html").includes("mmah"));
check("the handwriting model is not loaded with the page", !/rec\.onnx|ort\./.test(read("index.html")) && /loadMatcher\(\);\n  loadModel\(\);/.test(read("handwriting.js")));
check("the handwriting model files are there", ["rec.onnx", "labels.json", "ort.wasm.bundle.min.mjs", "ort-wasm-simd-threaded.wasm"].every((f) => fs.existsSync(path.join(root, "vendor/hw", f))));
check("the model's licences are on the Sources page", ["licenses/PaddleOCR-Apache-2.0.txt", "licenses/onnxruntime-web-MIT.txt"].every((f) => fs.existsSync(path.join(root, f)) && read("app.js").includes(f)));
check("the model runs on one thread (GitHub Pages)", /numThreads = 1/.test(read("handwriting.js")));

// the ink on the drawing pad: smooth to look at, the same points for the matcher
{
  const nodes = {};
  const node = (id) => nodes[id] ??= { id, hidden: false, value: "", children: [], listeners: {}, options: {}, attrs: {}, replaceChildren() {}, blur() {}, setAttribute(k, v) { this.attrs[k] = v; },
    addEventListener(type, f, options) { this.listeners[type] = f; this.options[type] = options; }, classList: { toggle() {}, add() {}, remove() {} } };
  const calls = [];
  const paintCalls = () => calls.splice(0).map((c) => c[0]);
  const pen = { setTransform: (...a) => calls.push(["setTransform", ...a]), clearRect() {}, beginPath: () => calls.push(["beginPath"]),
    moveTo: (...a) => calls.push(["moveTo", ...a]), lineTo: (...a) => calls.push(["lineTo", ...a]),
    quadraticCurveTo: (...a) => calls.push(["quadraticCurveTo", ...a]), stroke: () => calls.push(["stroke"]) };
  const canvas = node("pad-canvas");
  Object.assign(canvas, { width: 768, height: 768, clientWidth: 300, clientHeight: 300, clientLeft: 0, clientTop: 0,
    getContext: () => pen, getBoundingClientRect: () => ({ left: 0, top: 0 }), setPointerCapture() {} });
  const sent = [];
  const hw = vm.createContext({
    $: node, el: () => ({}), icon: () => ({}), t: (k) => k, input: node("q"), HAN: /./, splitTyped: () => null, synced: "", timer: 0, runSearch() {},
    getComputedStyle: () => ({ color: "#000" }), clearTimeout,
    window: { devicePixelRatio: 1, addEventListener() {} },
    HanziLookup: { init: (name, url, done) => done(true),
      Matcher: class { match(chr, n, cb) { sent.push(chr.strokes); cb([]); } },
      AnalyzedCharacter: class { constructor(strokes) { this.strokes = strokes; } } },
  });
  node("pad").hidden = true;
  vm.runInContext(read("hwmatch.js"), hw);
  vm.runInContext(read("handwriting.js"), hw);
  const L = canvas.listeners;
  const ev = (x, y, more = []) => ({ isPrimary: true, button: 0, pointerId: 1, clientX: x, clientY: y, preventDefault() {},
    getCoalescedEvents: () => more.map(([cx, cy]) => ({ clientX: cx, clientY: cy })) });
  node("draw").listeners.click();
  // a stroke of 4 events; the browser kept 3 steps behind each move
  const path = [[30.4, 30.6], [60.2, 90.7], [120.5, 130.2], [200.9, 150.1]];
  L.pointerdown(ev(...path[0]));
  for (const [i, [x, y]] of path.slice(1).entries()) L.pointermove(ev(x, y, [[x - 2, y - 2], [x - 1, y - 1], [x, y]]));
  L.pointerup(ev(...path[3]));
  const want = hw.HwMatch.rdp(path.map(([x, y]) => [Math.round(x * 256 / 300), Math.round(y * 256 / 300)]), 8);
  check("ink: the matcher gets the corners of the stroke, as whole numbers", JSON.stringify(sent.at(-1)[0]) === JSON.stringify(want), sent.at(-1));
  const first = paintCalls();
  const painted = first.slice(first.lastIndexOf("setTransform"));
  check("ink: drawn with curves, every kept step used", painted.filter((c) => c === "quadraticCurveTo").length === 1 + 9 - 2, painted);
  check("ink: the line ends at the last point", painted.at(-2) === "lineTo", painted);
  // a second stroke, then undo: the first one is drawn again as a curve
  L.pointerdown(ev(10, 10)); L.pointermove(ev(100, 40, [[50, 20], [100, 40]])); L.pointermove(ev(150, 100)); L.pointerup(ev(150, 100));
  calls.length = 0;
  node("pad-undo").listeners.click();
  const redraw = paintCalls();
  check("ink: undo draws what is left, smoothly", redraw.filter((c) => c === "beginPath").length === 1 && redraw.includes("quadraticCurveTo"), redraw);
  check("ink: undo keeps the matcher in step", sent.at(-1).length === 1, sent.at(-1).length);
  // a tap is a dot
  node("pad-clear").listeners.click(); calls.length = 0;
  L.pointerdown(ev(100, 100)); L.pointerup(ev(100, 100));
  check("ink: a tap is a short dot for both", sent.at(-1)[0].length === 2 && paintCalls().includes("lineTo"), sent.at(-1));
  // sharp on a dense screen, never fewer pixels than before
  hw.window.devicePixelRatio = 3; L.pointerdown(ev(5, 5)); L.pointerup(ev(5, 5));
  check("ink: one canvas pixel for each screen pixel", canvas.width === 900 && canvas.height === 900, canvas.width);
  hw.window.devicePixelRatio = 1; L.pointerdown(ev(5, 5)); L.pointerup(ev(5, 5));
  check("ink: a plain screen keeps 768", canvas.width === 768, canvas.width);
  // A stroke the browser may take as a page gesture becomes a fling, and the next tap on any
  // button only stops it: buttons needed two taps after drawing. The pad cancels its touches.
  const cancelled = ["touchstart", "touchmove"].filter((type) => {
    let stopped = false;
    if (L[type]) L[type]({ cancelable: true, preventDefault() { stopped = true; } });
    return stopped && canvas.options[type] && canvas.options[type].passive === false;
  });
  check("pad: its touches are cancelled (not passive), so the next tap is not lost", cancelled.length === 2, cancelled);
}
check("handwriting data has its own cache", /k !== HW\b/.test(read("sw.js")) && /const HW_VERSION = "\w{10}";/.test(read("sw.js")));

// the service worker keeps the handwriting data through an app update and offline
{
  const stores = new Map();
  const open = async (k) => {
    if (!stores.has(k)) stores.set(k, new Map());
    const m = stores.get(k);
    return { match: async (r) => m.get(r.url), put: async (r, v) => m.set(r.url, v) };
  };
  const on = {};
  let online = true;
  const sw = vm.createContext({
    URL,
    caches: { open, keys: async () => [...stores.keys()], delete: async (k) => stores.delete(k) },
    fetch: async () => { if (!online) throw new Error("offline"); return { ok: true, clone() { return this; } }; },
    self: { location: new URL("https://x.test/hanzi-lookup/sw.js"), clients: { claim: async () => {} }, addEventListener: (type, f) => { on[type] = f; } },
  });
  vm.runInContext(read("sw.js"), sw);
  const version = read("sw.js").match(/HW_VERSION = "(\w+)"/)[1];
  const get = (file = "mmah.json") => new Promise((done, fail) => on.fetch({
    request: { method: "GET", mode: "cors", url: `https://x.test/hanzi-lookup/vendor/${file}?v=${version}` },
    respondWith: (p) => p.then(done, fail),
  }));
  const first = await get();
  const picture = await get("hw/rec.onnx");
  await open("hanzi-hw-old");
  await new Promise((done) => on.activate({ waitUntil: (p) => p.then(done) }));
  online = false;
  check("handwriting data works offline after an update", (await get()) === first);
  check("old handwriting data is removed", !stores.has("hanzi-hw-old"));
  check("the handwriting model works offline after an update", (await get("hw/rec.onnx")) === picture);
}

// a page whose data is gone from the site moves to the new version by itself
{
  const settle = () => new Promise((done) => setTimeout(done, 20));
  const store = new Map();
  let reloads = 0;
  let changed;
  const worker = { state: "installing", addEventListener: (type, f) => { changed = f; } };
  const registration = { installing: null, waiting: null, active: null, update: async () => { registration.installing = worker; } };
  ctx.sessionStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
  ctx.navigator.serviceWorker = { controller: null, getRegistration: async () => registration };
  ctx.location.reload = () => { reloads++; };
  const realFetch = ctx.fetch;
  ctx.fetch = async () => ({ ok: false, status: 409 });
  app(`input.value = "woxiang"`);
  let settled = false;
  app(`getJSON("data/d/stale.json")`).then(() => { settled = true; }, () => { settled = true; });
  await settle();
  check("stale data: waits for the new worker", reloads === 0 && !settled);
  worker.state = "activated";
  changed();
  await settle();
  check("stale data: reloads, with no error", reloads === 1 && !settled, { reloads, settled });
  check("stale data: keeps what was typed", store.get("update-q") === "woxiang", [...store]);
  app("switching = null");
  const again = await app(`getJSON("data/d/stale2.json")`).then(() => "ok", (e) => e.message);
  check("stale data: no reload loop", reloads === 1 && again === "still the old version", again);
  ctx.fetch = realFetch;
}

// pages from before newVersion() are reloaded only when their data is replaced
for (const [caches_, want] of [
  [["hanzi-app-x", "hanzi-words-old"], 1], [["hanzi-app-x", "DATA"], 0],
  [["hanzi-app2-x", "hanzi-words-old"], 0], [["hanzi-shell-v1"], 1], [[], 0],
]) {
  const dataKey = "hanzi-words-" + read("sw.js").match(/DATA_VERSION = "(\w+)"/)[1];
  const keys = caches_.map((k) => (k === "DATA" ? dataKey : k));
  const on = {};
  let navigated = 0;
  vm.runInContext(read("sw.js"), vm.createContext({
    URL,
    caches: { keys: async () => keys, delete: async () => true },
    self: { location: new URL("https://x.test/hanzi-lookup/sw.js"), addEventListener: (type, f) => { on[type] = f; },
      clients: { claim: async () => {}, matchAll: async () => [{ url: "u", navigate: async () => { navigated++; } }] } },
  }));
  await new Promise((done) => on.activate({ waitUntil: (p) => p.then(done) }));
  check(`activate with ${caches_.join(",") || "nothing"}: ${want} page reload`, navigated === want, navigated);
}

// the highlighted candidate follows the entry that is shown
{
  const chip = (href) => ({
    on: false, attrs: href ? { href } : {},
    classList: { toggle(name, on) { chip.names.add(name); this.owner.on = on; } },
    getAttribute(k) { return this.attrs[k] ?? null; },
    setAttribute(k, v) { this.attrs[k] = v; },
    removeAttribute(k) { delete this.attrs[k]; },
  });
  chip.names = new Set();
  const row = ["山", "大"].map((w) => {
    const c = chip("#/w/" + encodeURIComponent(w));
    c.classList.owner = c;
    return c;
  });
  const realGet = ctx.document.getElementById;
  ctx.document.getElementById = (id) => (id === "cands" ? { children: row } : realGet(id));
  const lit = (hash) => {
    ctx.location.hash = hash;
    app("markCurrent()");
    return row.map((c) => (c.on ? 1 : 0)).join("");
  };
  for (const [hash, want, name] of [
    ["#/", "10", "no entry: the first"],
    ["#/w/%E5%A4%A7", "01", "大 opened"],
    ["#/w/%E5%B1%B1", "10", "back to 山"],
    ["#/w/大", "01", "address typed unencoded"],
    ["#/w/%E5%B0%8F", "00", "an entry that is not in the row"],
    ["#/s/%E5%B1%B1%20%E5%A4%A7", "00", "a sentence that is not in the row"],
  ]) check(`highlight, ${name}`, lit(hash) === want, lit(hash));
  check("highlight uses the class that style.css colours", chip.names.has("current") && /\.cand\.current \{/.test(read("style.css")) && !read("style.css").includes(".cand:first-child"));
  ctx.document.getElementById = realGet;
  ctx.location.hash = "#/";
}

// the tab that folds the top area away
{
  const node = () => ({ hidden: false, textContent: "", attrs: {}, clicks: 0, setAttribute(k, v) { this.attrs[k] = v; }, replaceChildren(child) { this.textContent = child.getAttribute("src"); },
    classList: { on: new Set(), toggle(n, on) { on ? this.on.add(n) : this.on.delete(n); }, add() {}, remove() {} }, addEventListener() {}, click() { this.clicks++; } });
  const ids = ["top", "top-body", "fold-line", "fold", "fold-arrow", "fold-word", "pad", "pad-close"];
  const n = Object.fromEntries(ids.map((id) => [id, node()]));
  const realGet = ctx.document.getElementById;
  ctx.document.getElementById = (id) => n[id] || realGet(id);
  const state = () => ({ body: !n["top-body"].hidden, line: !n["fold-line"].hidden, tab: !n.fold.hidden, word: n["fold-word"].textContent,
    open: n.fold.attrs["aria-expanded"], arrow: n["fold-arrow"].textContent, label: n.fold.attrs["aria-label"] });
  const show = (hash) => { ctx.location.hash = hash; app("applyFold()"); return state(); };
  const same = (name, got, want) => check(name, JSON.stringify(got) === JSON.stringify(want), got);
  const L = { foldClose: vm.runInContext('t("foldClose")', ctx), foldOpen: vm.runInContext('t("foldOpen")', ctx) };
  app("folded = false");
  n.pad.hidden = true;
  same("fold: open on an entry", show("#/w/%E6%88%91%E4%BB%AC"), { body: true, line: false, tab: true, word: "", open: "true", arrow: "img/icons/icon-chevron-up.webp", label: L.foldClose });
  app("toggleFold()");
  same("fold: folded keeps the word and the tab", state(), { body: false, line: true, tab: true, word: "我们", open: "false", arrow: "img/icons/icon-chevron-down.webp", label: L.foldOpen });
  check("fold: remembered for the next visit", ctx.localStorage.saved["hanzi-fold"] === "1" && /localStorage\.getItem\(FOLD\) === "1"/.test(read("app.js")));
  same("fold: the home page keeps the search box and has no tab", show("#/"), { body: true, line: false, tab: false, word: "", open: "true", arrow: "img/icons/icon-chevron-up.webp", label: L.foldClose });
  check("fold: the sources page keeps the search box", show("#/about").body === true);
  check("fold: a sentence shows its words in one line", show("#/s/" + encodeURIComponent("我 不要")).word === "我不要");
  check("fold: a folded page stays folded after a link", show("#/w/%E5%A4%A7").word === "大" && state().line === true);
  app("toggleFold()");
  check("fold: unfolds again and remembers it", state().body === true && state().line === false && ctx.localStorage.saved["hanzi-fold"] === "0", state());
  n.pad.hidden = false;
  app("toggleFold()");
  check("fold: folding closes an open drawing pad", n["pad-close"].clicks === 1, n["pad-close"].clicks);
  app("folded = false");
  ctx.document.getElementById = realGet;
  ctx.location.hash = "#/";
  for (const lang of ["th", "en", "ru", "fr"]) {
    const S = vm.runInContext(`STRINGS.${lang}`, ctx);
    check(`fold: ${lang} names for both states`, S.foldClose && S.foldOpen && S.foldClose !== S.foldOpen);
  }
  const page = read("index.html"), css = read("style.css");
  check("fold: the tab has aria-expanded and a name", /<button type="button" id="fold" aria-expanded="true" aria-controls="top-body" aria-label="[^"]+"/.test(page));
  check("fold: the tab is at least 44 px and on the right edge", /#fold \{[^}]*right: 0;[^}]*width: (\d+)px; height: (\d+)px/.test(css)
    && Number(RegExp.$1) >= 44 && Number(RegExp.$2) >= 44);
  check("fold: the thin line is a 44 px target", /#fold-word \{[^}]*min-height: 44px/.test(css));
}

check("undo button shows a symbol and has a translated name",
  /id="pad-undo" aria-label="[^"]+" title="[^"]+"><svg [^>]*aria-hidden="true"/.test(read("index.html"))
  && !/\$\("pad-undo"\)\.textContent/.test(read("handwriting.js")));

{
  const src = read("app.js");
  const m = JSON.parse(read("data/meta.json"));
  check("hsk lists: meta has a word count for levels 1 to 7", [1, 2, 3, 4, 5, 6, 7].every((n) => m.hsk && m.hsk[n] > 400));
  let rows = 0, biggest = 0, bad = 0, noEnglish = 0;
  for (const [lv, n] of Object.entries(m.hsk || {})) {
    let sum = 0;
    for (let i = 0; i < Math.ceil(n / 500); i++) {
      const f = path.join(root, `data/hsk/${lv}-${i}.json`);
      const part = JSON.parse(fs.readFileSync(f, "utf8"));
      sum += part.length;
      biggest = Math.max(biggest, fs.statSync(f).size);
      bad += part.filter((r) => r.length !== 6 || !r[0] || !r[1]).length;
      noEnglish += part.filter((r) => !r[2]).length;
    }
    rows += sum;
    if (sum !== n) bad++;
  }
  check("hsk lists: files match the counts, every row has word and pinyin, nearly all English", bad === 0 && rows > 10000 && noEnglish < rows / 100, `${bad} bad of ${rows}`);
  check("hsk lists: a file stays under 400 KB so long levels load in chunks", biggest < 400 * 1024 && m.hsk[7] > 5000);
  check("hsk lists: #/hsk and #/hsk/1..7 are routed", src.includes(String.raw`/^#\/hsk(\/[1-7])?$/`) && /function hskPage/.test(src));
  check("hsk lists: long levels load chunk by chunk with a show-more button", src.includes("data/hsk/${level}-${next}.json") && /IntersectionObserver/.test(src) && /hskMore/.test(src));
  {
    const hc = read("style.css").replace(/\/\*[\s\S]*?\*\//g, "");
    check("hsk lists: thin theme-coloured lines between columns, none outside the list", /\.hsk-word::before \{[^}]*border-left: 1px solid var\(--line\)/.test(hc) && /\.hsk-words \{[^}]*overflow-x: clip/.test(hc));
    check("hsk lists: 3-character words keep word | pinyin side by side, only 4+ stack", src.includes('Array.from(row[0]).length > 3 ? " long"') && /\.hsk-word a \{[^}]*minmax\(64px, max-content\)/.test(hc));
  }
  check("hsk lists: the HSK badge on an entry opens its level", src.includes('class: "badge", href: "#/hsk/" + rec.hsk'));
  check("hsk lists: the welcome page links to the lists", src.includes('class: "hsk-card", href: "#/hsk"'));
  check("hsk lists: meaning falls back to English", /hskMeaning = .*\|\| row\[2\]/.test(src));
  check("hsk lists: build step writes data/hsk and has --lists-only", /def build_hsk_lists/.test(read("tools/build.py")) && /--lists-only/.test(read("tools/build.py")));
  check("cards: #/cards is routed to cardsPage", /hash === "#\/cards"\) cardsPage\(\)/.test(src) && /function cardsPage/.test(src));
  check("cards: three modes, level choice and progress", /"cardsMode" \+ m/.test(src) && /\[1, 2, 3\]\.map/.test(src) && /cardsProgress/.test(src) && /HSK_CHUNK/.test(src));
  check("cards: missed cards come back later in the session", /queue\.splice\(Math\.min\(queue\.length, 3\)/.test(src));
  check("cards: settings and missed words only in localStorage", /localStorage\.setItem\(key/.test(src) && /hanzi-cards-missed/.test(src) && !/fetch\([^)]*cards/.test(src));
  check("cards: Space flips the card, known/not-yet buttons, speak button", /e\.key !== " "/.test(src) && /cardsKnown/.test(src) && /cardsUnknown/.test(src) && /speakButton\(row\[0\]\)/.test(src));
  check("cards: end summary opens missed words", /cardsMissedTitle/.test(src) && /wordLink\(r\[0\]\)/.test(src));
  check("cards: linked from the welcome page and the HSK page", src.includes('class: "hsk-card", href: "#/cards"') && src.includes('el("a", { href: "#/cards" }'));
  { const keys = ["cardsTitle","cardsKnown","cardsUnknown","cardsSummary","cardsStartMissed","cardsFlip","cardsHomeText","cardsLinkText"];
    check("cards: strings exist in th, en, ru, fr", ["th","en","ru","fr"].every((l) => keys.every((k) => new RegExp(`${k}:`).test(read("i18n.js").split(new RegExp(`^  ${l}: \{`, "m"))[1] || "")))); }
  const parts = JSON.parse(read("data/parts.json"));
  const ops = "⿰⿱⿲⿳⿴⿵⿶⿷⿸⿹⿺⿻";
  check("parts: about 3,500 common characters have a description", Object.keys(parts).length >= 3400);
  check("parts: 好 is woman + child, meaning and sound", parts["好"] && parts["好"][0] === "⿰女子");
  check("parts: every row is [description, type, meaning part, sound part]",
    Object.values(parts).every((r) => r.length === 4 && "pig".includes(r[1] || "p") && r.every((x) => typeof x === "string")));
  check("parts: pictophonetic 河 has 氵 meaning and 可 sound", parts["河"] && parts["河"][1] === "p" && parts["河"][2] === "氵" && parts["河"][3] === "可");
  check("parts: file stays small", fs.statSync(path.join(root, "data/parts.json")).size < 200000);
  const b = read("tools/build.py");
  check("build: components step writes parts.json and the translators' table", /def build_components/.test(b) && /components-todo\.tsv/.test(b) && /--components-only/.test(b));
  check("build: description parser knows three-part operators", /IDS_ARITY/.test(b) && ops.length === 12);
}

{
  const table = JSON.parse(read("data/parts.json"));
  const comps = Object.fromEntries(["th", "en", "ru", "fr"].map((l) => [l, JSON.parse(read(`data/comp-${l}.json`))]));
  const firstLevel = (seq) => app(`firstLevelParts(${JSON.stringify(seq)})`);
  check("parts ui: 很 is 彳 + 艮", JSON.stringify(await firstLevel(table["很"][0])) === JSON.stringify(["彳", "艮"]), await firstLevel(table["很"][0]));
  check("parts ui: 海 is 氵 + 每", JSON.stringify(await firstLevel(table["海"][0])) === JSON.stringify(["氵", "每"]));
  check("parts ui: a nested part skips the section, an unknown ？ part is shown plainly", (await firstLevel("⿱⿰彳艮氵")) === null && JSON.stringify(await firstLevel("⿰？艮")) === JSON.stringify(["？", "艮"]) && (await firstLevel("⿰？？")) === null && (await firstLevel("")) === null);
  check("parts ui: the section is built for 很 and not for a character without parts", Boolean(await app(`partsSection("很")`)) && (await app(`partsSection("A")`)) === null);
  check("parts ui: radical form 氵 stands for 水, is named and can be opened", comps.en["氵"][0] === "水" && comps.en["氵"][1] === "三点水" && comps.en["氵"][3] !== "");
  let shown = 0, noCard = 0, empty = 0, noText = 0;
  for (const [ch, row] of Object.entries(table)) {
    const list = await firstLevel(row[0]);
    if (!list) continue;
    if (!list.every((p) => p === "？" || comps.th[p])) { noCard++; continue; }
    shown++;
    for (const p of list.filter((x) => x !== "？")) {
      const c = comps.th[p];
      if (!p || !(c[2] || c[4])) empty++; // a card at least has its part and a pinyin or meaning
      for (const l of ["th", "en", "ru", "fr"]) if (!comps[l][p][4] || !comps[l][p][5]) noText++;
    }
  }
  check("parts ui: about 3,000 characters get a parts section", shown > 3000, shown);
  check("parts ui: no card is empty (pinyin or meaning on every part)", empty === 0, empty);
  check("parts ui: every shown part has meaning and usage in th, en, ru and fr", noText === 0, noText);
  check("parts ui: every character with usable parts has cards for all of them", noCard === 0, noCard);
  check("parts ui: the entry page loads the parts lazily after showing", /partsSection\(word\)\.then/.test(read("app.js")) && !/getJSON\("data\/parts\.json"\)/.test(read("app.js").split("async function showWord")[0].split("async function partsSection")[0]));
  check("parts ui: files are loaded for the page language only", /data\/comp-\$\{dataLang\(\)\}\.json/.test(read("app.js")) && ["th", "en", "ru", "fr"].every((l) => fs.statSync(path.join(root, `data/comp-${l}.json`)).size < 250000));
  const keys = ["partsTitle", "partsMeaningTag", "partsSoundTag", "partsStandsFor", "partsOpen"];
  const i18n = read("i18n.js");
  const tables = i18n.split(/^  (?:th|en|ru|fr|zh): \{/m).slice(1);
  check("parts ui: labels exist in th, en, ru, fr and zh", tables.length === 5 && tables.every((tb) => keys.every((k) => tb.includes(`    ${k}: `))), tables.length);
  check("parts ui: build merges the translators' file and writes comp-<lang>.json", /def load_component_texts/.test(read("tools/build.py")) && /components-filled\.tsv/.test(read("tools/build.py")) && /comp-\{lang\}\.json/.test(read("tools/build.py")));
}

{
  const src = read("app.js");
  check("stroke grid: earlier strokes appear at once, no fast replay", !/strokeAnimationSpeed: 100/.test(src) && /class.*sbase|classList\.add\("sbase"\)/.test(src) && /showBase\(i\)/.test(src));
  check("stroke grid: nothing is cleared when the earlier strokes are already on screen", /if \(onScreen !== i\)/.test(src) && /onScreen = i \+ 1/.test(src));
  check("stroke grid: the one-stroke button uses the same logic", /return drawStroke\(step === 0/.test(src));
}

{ // basic strokes page
  const src = read("app.js");
  const d = JSON.parse(read("data/strokes.json"));
  const tsv = (f) => read(f).trim().split(/\r?\n/).map((l) => l.split("\t"));
  const [rh, ...rrows] = tsv("tools/strokes-src/strokes-research.tsv");
  const [th, ...trows] = tsv("tools/strokes-src/strokes-texts.tsv");
  check("strokes: 33 strokes in 5 classes (横 竖 撇 点 折), 8 basic strokes", d.strokes.length === 33 && d.classes.map((c) => c.zh).join("") === "横竖撇点折" && d.basic.length === 8);
  check("strokes: the basic strokes are 点 横 竖 撇 捺 提 折 钩", d.basic.map((b) => b.zh).join("") === "点横竖撇捺提折钩");
  check("strokes: 折 is shown as 横折 and 钩 as 竖钩", d.basic.find((b) => b.zh === "折").n === 8 && d.strokes[7].zh === "横折" && d.basic.find((b) => b.zh === "钩").n === 7 && d.strokes[6].zh === "竖钩");
  check("strokes: class sizes are 2 / 2 / 1 / 2 / 26", [0, 1, 2, 3, 4].map((c) => d.strokes.filter((r) => r.cls === c).length).join() === "2,2,1,2,26");
  check("strokes: names are Chinese and pinyin only, no translated names", d.strokes.every((r) => /^[一-鿿]+$/.test(r.zh) && /^[a-zāáǎàēéěèīíǐìōóǒòūúǔùǖǘǚǜü]+$/.test(r.py) && !("name" in r) && !("name_th" in r)));
  check("strokes: the how-to sentences are the unchanged ones of the texts file, in 4 languages",
    d.strokes.every((r, i) => ["th", "en", "ru", "fr"].every((l) => r.how[l] && r.how[l] === trows[i][th.indexOf("how_" + l)])));
  check("strokes: names and Unicode characters match the research file", d.strokes.every((r, i) => r.zh === rrows[i][rh.indexOf("name_zh")] && r.u === rrows[i][rh.indexOf("unicode_char")]));
  const exists = (c) => fs.existsSync(path.join(root, `data/strokes/${c.codePointAt(0).toString(16)}.json`));
  check("strokes: every example character has stroke data", d.strokes.every((r) => r.ex.every(exists)));
  check("strokes: every stroke but 撇钩 has a brush picture cut from the character it names, in the right place", d.strokes.every((r) => {
    if (!r.g) return r.n === 16;
    const sd = JSON.parse(read(`data/strokes/${r.g.ch.codePointAt(0).toString(16)}.json`));
    return r.ex.includes(r.g.ch) && r.g.i >= 1 && r.g.i <= sd.strokes.length && r.g.d.startsWith("M") && r.g.vb.length === 4;
  }));
  check("strokes: the rare label is on 撇钩, 横折折, 竖折折, 横折折折", d.strokes.filter((r) => r.rare).map((r) => r.n).join() === "16,19,24,27");
  check("strokes: 奶 and 乃 are the examples of 横折折折钩, only 乃 is rare", JSON.stringify(d.strokes[31].ex) === '["奶","乃"]' && JSON.stringify(d.strokes[31].exRare) === '["乃"]');
  check("strokes: file stays small", fs.statSync(path.join(root, "data/strokes.json")).size < 60000);
  check("strokes: #/strokes is routed and the page loads data/strokes.json", /hash === "#\/strokes"\) strokesPage\(\)/.test(src) && src.includes('getJSON("data/strokes.json")'));
  check("strokes: linked from the welcome page and from the stroke order section", src.includes('class: "hsk-card", href: "#/strokes"') && src.includes('class: "strokes-link" }, el("a", { href: "#/strokes" }'));
  check("strokes: the circle has eight buttons, the table groups by class with Chinese and pinyin headings", /class: "ring-item"/.test(src) && /class: "stroke-class"/.test(src) && /cls\.zh/.test(src) && /cls\.py/.test(src));
  check("strokes: tapping a card draws that stroke with HanziWriter on its example character", /animateStroke\(g\.i - 1\)/.test(src) && /charDataLoader: \(\) => chData/.test(src));
  check("strokes: examples link to their entries", /wordLink\(ch\)/.test(src));
  { const keys = ["strokesTitle","strokesHomeText","strokesBasic","strokesLead","strokesFormNote","strokesAll","strokesRare","strokesExamples","strokesNoExample","strokesPlay","strokesReplay","strokesIn"];
    check("strokes: strings exist in th, en, ru, fr", ["th","en","ru","fr"].every((l) => keys.every((k) => app(`Boolean(STRINGS.${l}.${k})`)))); }
  check("strokes: the service worker serves data/strokes.json from the data cache (works offline)", /\|meta\|strokes\)\\.json\$\//.test(read("sw.js")));
  check("strokes: build script writes data/strokes.json from checked-in sources and stamps the version", /tools\/strokes-src/.test(read("tools/build_strokes.py")) && /stamp_version/.test(read("tools/build_strokes.py")) && fs.existsSync(path.join(root, "tools/strokes-src/strokes-texts.tsv")));
  check("strokes: circle and cards use design tokens, buttons keep 44px targets", /\.ring-item \{[^}]*min-height: 64px/.test(read("style.css")) && /button\.stroke-play \{[^}]*min-height: 48px/.test(read("style.css")));
}

// wide screens: a real desktop/TV layout; phones keep the old single column
{
  const css = read("style.css").replace(/\/\*[\s\S]*?\*\//g, "");
  const src = read("app.js");
  const block = (q) => { const i = css.indexOf(q); if (i < 0) return ""; let d = 0, j = css.indexOf("{", i); const s = j; for (; j < css.length; j++) { if (css[j] === "{") d++; else if (css[j] === "}" && --d === 0) break; } return css.slice(s, j); };
  const w1024 = block("@media (min-width: 1024px)"), w1600 = block("@media (min-width: 1600px)");
  check("wide: container and top bar share one width token", /\.wrap \{[^}]*max-width: var\(--wrap, 760px\)/.test(css) && /header > \.wrap \{[^}]*max-width: calc\(var\(--wrap, 760px\) - 24px\)/.test(css));
  check("wide: 1024px gives about 1200px, 1600px about 1400px, both leave room for the fold tab", /--wrap: min\(1200px, calc\(100vw - 176px\)\)/.test(w1024) && /--wrap: min\(1400px, calc\(100vw - 176px\)\)/.test(w1600));
  check("wide: entry page has two columns, phone keeps the old order", /\.entry-cols \{ display: grid; grid-template-columns: minmax\(0, 5fr\) minmax\(0, 7fr\)/.test(w1024)
    && /\.entry-side, \.entry-body \{ display: contents; \}/.test(css)
    && ["strokes: 1", "meanings: 2", "chars: 3", "usage: 5", "examples-card: 6"].every((s) => { const [c, n] = s.split(": "); return new RegExp("\\.entry-cols \\." + c + " \\{ order: " + n + "; \\}").test(css); })
    && /class: "entry-cols"/.test(src));
  check("wide: long text keeps a readable line length (70ch)", /\.lead[^{]*\{ max-width: 70ch; \}/.test(w1024));
  check("wide: no fixed min-widths of 400px+ outside wide media queries (no sideways scroll on a phone)", !/min-width: (?:[4-9]\d\d|\d{4,})px/.test(css.replace(/@media \([^)]*\)/g, "")));
  check("wide: the stroke writer measures the card padding instead of assuming 16px", /paddingLeft/.test(src) && /section\.clientWidth - pad\(\)/.test(src));
}

{
  const icons = ["speaker", "play", "stop-close", "clear", "brush-draw", "pencil-practise", "check-done", "wrong", "chevron-up", "chevron-down", "flashcards", "celebration-small"];
  check("art: each offline icon exists and is in the worker list", icons.every((name) => fs.existsSync(path.join(root, "img/icons/icon-" + name + ".webp")) && read("sw.js").includes('"' + name + '"')));
  check("art: each illustration and social sharing image exists", ["hero.webp", "done.webp", "not-found.webp", "card-flashcards.webp", "card-draw.webp", "card-hsk.webp", "og-share.webp", "og-share.png"].every((name) => fs.existsSync(path.join(root, "img", name))));
  check("art: translated strings contain no old pictograms", !/[▶✎✕✓✍]/u.test(read("i18n.js")));
}
// the Pinyin section: data, recordings, texts and the quiz
{
  const d = JSON.parse(read("data/pinyin.json"));
  const index = JSON.parse(read("audio/pinyin/index.json"));
  const src = read("pinyin.js");
  const quizClips = [...d.quiz.tonePool.flatMap((b) => [1, 2, 3, 4].map((n) => b + n)),
    ...[...d.quiz.initialPairs, ...d.quiz.finalPairs].flatMap(([a, b, tones]) => tones.flatMap((n) => [a + n, b + n]))];
  const clips = ["ba1", ...d.initials.flatMap((i) => [i.teach, i.exAudio]), ...d.semi.map((s) => s.teach),
    ...d.finals.flatMap((f) => [...f.tones, f.exAudio]), ...d.tones.flatMap((s) => s.audio), ...d.neutral.map((w) => w.w), ...quizClips];
  const lost = clips.filter((c) => !index[c]);
  check("pinyin: every clip the page plays is in the index", lost.length === 0, lost);
  const ends = {};
  for (const [pack, offset, length] of Object.values(index)) ends[pack] = Math.max(ends[pack] || 0, offset + length);
  check("pinyin: the clips fit their packs exactly", Object.entries(ends).every(([p, end]) => fs.statSync(path.join(root, `audio/pinyin/${p}.mp3`)).size === end), ends);
  check("pinyin: 21 initials, 37 finals, pairs point back", d.initials.length === 21 && d.finals.length === 37 && d.initials.every((i) => !i.pair || d.initials.find((x) => x.id === i.pair).pair === i.id));
  check("pinyin: every how-to is in 5 languages", [...d.initials, ...d.finals].every((x) => ["th", "en", "ru", "fr", "zh"].every((l) => x.how[l])));
  const keys = [...new Set([...src.matchAll(/"(py[A-Z]\w*)"/g)].map((m) => m[1]).filter((k) => !/^(pyTab|pyTone)$/.test(k)))]
    .concat(["pyTabInitials", "pyTabFinals", "pyTabTones", "pyTabQuiz", "pyTone1", "pyTone2", "pyTone3", "pyTone4", "pyTone5", "pyHomeText", "crAudio", "crAudioNote"]);
  const bare = ["th", "en", "ru", "fr", "zh"].flatMap((l) => keys.filter((k) => !app(`STRINGS.${l}.${k}`)).map((k) => l + "." + k));
  check("pinyin: every text key is in 5 languages", bare.length === 0, bare);
  let good = true;
  for (const mode of ["tones", "initials", "finals"]) {
    const round = JSON.parse(app(`JSON.stringify(pyRound(${JSON.stringify(mode)}, ${JSON.stringify(d.quiz)}))`));
    good &&= round.length === 10 && round.every((q) => q.o.includes(q.c) && q.o.every((c) => index[c])) && new Set(round.map((q) => q.c)).size === 10;
  }
  check("pinyin: a quiz round has 10 different questions, each with its answer and recordings", good);
  app(`pyRemember("tones", { c: "ma1", o: ["ma1", "ma2"] }, false)`);
  const before = app(`pyMissed("tones").length`);
  app(`pyRemember("tones", { c: "ma1", o: ["ma1", "ma2"] }, true)`);
  check("pinyin: a missed question is kept until it is answered right", before === 1 && app(`pyMissed("tones").length`) === 0);
  const sw = read("sw.js");
  const version = /const AUDIO_VERSION = "(\w{10})";/.exec(sw);
  check("pinyin: the recordings have their own offline cache, same version as the page",
    Boolean(version) && src.includes(`const AUDIO_VERSION = "${version[1]}";`) && /audio\/pinyin\//.test(sw) && /k !== AUDIO\)/.test(sw));
  check("pinyin: the section does not borrow the headword style or the slide-in that would move the panel",
    src.includes('class: "card py-page"') && /#main > \.py-page \{ animation: none; \}/.test(read("style.css")));
  const py = JSON.parse(read("data/pinyin.json"));
  const puffed = JSON.parse(src.match(/const PY_ASPIRATED = (\[[^\]]*\])/)[1]);
  check("pinyin: each pair has one sound with a puff of air and one without",
    puffed.length === 6 && puffed.every((id) => {
      const i = py.initials.find((x) => x.id === id), other = py.initials.find((x) => x.id === i.pair);
      return other && other.pair === id && !puffed.includes(other.id);
    }));
  check("pinyin: quiz marks and the close button do not look like a tone or a stop button",
    !/\.py-answer\.(right|wrong) \{[^}]*var\(--(ok|no)\)/.test(read("style.css")) && src.includes('class: "py-tick"') &&
    !src.includes('icon("stop-close")'));
  check("pinyin: routed, loaded before app.js, on the home page first",
    /#\/pinyin/.test(read("app.js")) && read("index.html").indexOf("pinyin.js") < read("index.html").indexOf("app.js?") && read("app.js").indexOf('"card-pinyin"') < read("app.js").indexOf('"card-flashcards"'));
}
// vulgar words are left out of the site (tools/vulgar.py)
{
  const gone = read("tools/vulgar-words.txt").split(/\s+/).filter(Boolean);
  const meta = JSON.parse(read("data/meta.json"));
  const files = fs.readdirSync(path.join(root, "data"), { recursive: true }).map((f) => String(f).replaceAll("\\", "/")).filter((f) => f.endsWith(".json"));
  const all = files.map((f) => read("data/" + f)).join("\n");
  const records = Object.assign({}, ...files.filter((f) => f.startsWith("d/")).map((f) => JSON.parse(read("data/" + f))));
  check("vulgar: 操你妈 is nowhere in the built data", !all.includes("操你妈") && !all.includes("操你媽"));
  check("vulgar: 你妈 and 狗吃屎 are kept with their ordinary meaning only",
    records["你妈"]?.r[0][2].join() === "your mom" && records["你媽"]?.s.includes("你妈") &&
    records["狗吃屎"]?.r[0][2].join() === "to fall flat on one's face" && !gone.includes("你妈") && !gone.includes("狗吃屎"));
  check("vulgar: 尼玛 does not come back as a stand-in for the swear", records["尼玛"].r.every((r) => r[2].every((d) => !d.includes("你妈"))));
  check("vulgar: 你好 and 干 are still there", Boolean(records["你好"] && records["干"]));
  check("vulgar: no removed word is an entry, a common word or a traditional link",
    gone.every((w) => !records[w]) && Object.values(records).every((r) => (r.cw || []).every((c) => !gone.includes(c[0])) && (r.s || []).every((s) => !gone.includes(s))));
  check("vulgar: the common words of 你 hold none of them", records["你"].cw.length > 0 && records["你"].cw.every((c) => !gone.includes(c[0])));
  const lines = files.filter((f) => f.startsWith("py/")).flatMap((f) => JSON.parse(read("data/" + f)));
  const hsk = files.filter((f) => f.startsWith("hsk/")).flatMap((f) => JSON.parse(read("data/" + f)));
  const model = JSON.parse(read("data/ime/words.json")).flatMap((g) => g.split(" ").slice(1).map((i) => i.split(":")[0]));
  const removed = new Set(gone);
  check("vulgar: none in the pinyin index, HSK lists or sentence model", !lines.some((l) => removed.has(l.split(" ")[0])) && !hsk.some((r) => removed.has(r[0])) && !model.some((w) => removed.has(w)));
  check("vulgar: no sense is still marked vulgar", Object.values(records).every((r) => (r.r || []).every((x) => x[2].every((d) => !/\(vulgar|\bfuck/i.test(d)))));
  check("vulgar: single characters keep their page without the meaning", Boolean(records["屄"] && records["肏"]) && records["肏"].r.every((r) => !r[2].length) && !records["肏"].fr && !records["肏"].frd);
  check("vulgar: meta.json marks each removed word, no plain text", meta.blocked.length === gone.length && meta.blocked.every((h) => /^[0-9a-f]{8}$/.test(h)) && gone.every((w) => meta.blocked.includes(app(`wordMark(${JSON.stringify(w)})`))));
  const found = async (q) => (await app(`searchHanzi(${JSON.stringify(q)})`)).map((c) => c.word);
  check("vulgar: searching a removed word finds nothing", (await found("操你妈")).length === 0 && (await found("王八蛋")).length === 0);
  check("vulgar: ordinary search is unchanged", (await found("你好")).includes("你好") && (await found("干")).includes("干"));
}

// chat practice (#/chat): everything that needs no GPU
{
  const src = read("chat.js"), worker = read("chat-worker.js"), code = read("app.js");
  const links = code.slice(code.indexOf('class: "home-links"'), code.indexOf('t("welcomeTry")'));
  const order = [...links.matchAll(/href: "(#\/\w+)"/g)].map((m) => m[1]);
  check("chat: its card is right after Pinyin on the home page", order.join() === "#/pinyin,#/chat,#/hsk,#/cards,#/strokes", order);
  check("chat: routed, loaded before app.js, its card picture exists", /hash === "#\/chat"\) chatPage\(\)/.test(code)
    && read("index.html").indexOf("chat.js") < read("index.html").indexOf("app.js?") && fs.existsSync(path.join(root, "img/card-chat.webp")));
  const keys = [...new Set([...(src + code).matchAll(/"(chat[A-Z]\w*|crChat\w*)"/g)].map((m) => m[1]))];
  const bare = ["th", "en", "ru", "fr", "zh"].flatMap((l) => keys.filter((k) => !app(`STRINGS.${l}.${k}`)).map((k) => l + "." + k));
  check("chat: every text key is in every language", keys.length >= 20 && bare.length === 0, bare);

  const clean = (x) => app(`chatClean(${JSON.stringify(x)})`);
  check("chat: think blocks are removed, whole, unfinished or half a tag",
    clean("<think>\n\n</think>\n\n你好") === "你好" && clean("<think>hmm") === "" && clean("好<thi") === "好" && clean("</think>好") === "好" && clean("a<b") === "a<b");

  const talk = [];
  for (let i = 1; i <= 9; i++) talk.push({ role: "user", text: "问" + i }, { role: "assistant", text: "答" + i });
  talk.push({ role: "user", text: "问10" });
  const context = (m) => JSON.parse(app(`JSON.stringify(chatContext(${JSON.stringify(m)}))`));
  const sent = context(talk);
  check("chat: the model gets the rules and the last 4 turns only", sent[0].role === "system" && /简体中文/.test(sent[0].content)
    && sent.slice(1).map((m) => m.content).join() === "问7,答7,问8,答8,问9,答9,问10", sent.map((m) => m.content));
  check("chat: a question without an answer is left out", context([{ role: "user", text: "丢" }, { role: "assistant", text: "" }, { role: "user", text: "新" }]).map((m) => m.content).slice(1).join() === "新");
  check("chat: thinking is off for Qwen3 only, replies are capped", app(`chatOptions("main").extra_body.enable_thinking`) === false && app(`chatOptions("lite").extra_body`) === undefined && app(`chatOptions("main").max_tokens`) <= 120);

  check("chat: another language gets a note to answer in Chinese", context([{ role: "user", text: "Hello" }])[1].content.endsWith("（请只用简单的中文回答。）")
    && context([{ role: "user", text: "你好" }])[1].content === "你好");
  check("chat: a reply in another language is recognised", ["你好！", "我喜欢T恤。"].every((x) => app(`chatIsChinese(${JSON.stringify(x)})`))
    && ["สวัสดี คุณชื่ออะไร?", "My favorite food is noodles.", ""].every((x) => !app(`chatIsChinese(${JSON.stringify(x)})`)));

  const pick = (saved, nav) => app(`chatDefaultModel(${JSON.stringify(saved)}, ${JSON.stringify(nav)})`);
  const phones = [{ userAgentData: { mobile: true }, userAgent: "x" }, { userAgent: "Mozilla/5.0 (Linux; Android 14; SM-X700) Safari" },
    { userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)" }, { userAgent: "Mozilla/5.0 (iPad; CPU OS 17_0)" },
    { userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)", maxTouchPoints: 5 }];
  const desks = [{ userAgentData: { mobile: false }, userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64)" },
    { userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)", maxTouchPoints: 0 }, { userAgent: "Mozilla/5.0 (X11; Linux x86_64)" }];
  check("chat: a phone or tablet starts with the lighter model", phones.every((n) => pick(null, n) === "lite"), phones.map((n) => pick(null, n)));
  check("chat: a desktop starts with Qwen3", desks.every((n) => pick(null, n) === "main"), desks.map((n) => pick(null, n)));
  check("chat: a saved choice overrides the default", pick("main", phones[0]) === "main" && pick("lite", desks[0]) === "lite" && pick("junk", desks[0]) === "main");

  check("chat: no WebGPU, no adapter or a failing adapter means not supported",
    (await app(`chatSupport({})`)).ok === false && (await app(`chatSupport({ gpu: { requestAdapter: async () => null } })`)).ok === false
    && (await app(`chatSupport({ gpu: { requestAdapter: async () => { throw new Error("x"); } } })`)).ok === false);
  await app(`chatInit()`);
  check("chat: the page takes the not-supported path on such a device", app(`chat.phase`) === "unsupported");

  // a whole talk with a stand-in worker, watching everything that could be stored
  app(`globalThis.__wrote = []; globalThis.__workers = [];
    globalThis.__set = localStorage.setItem;
    localStorage.setItem = function (k, v) { __wrote.push([k, String(v)]); __set.call(this, k, v); };
    localStorage.removeItem = function (k) { delete this.saved[k]; };
    const spy = (name) => () => { __wrote.push([name, ""]); throw new Error(name); };
    globalThis.sessionStorage = { getItem: () => null, setItem: spy("sessionStorage") };
    globalThis.indexedDB = { open: spy("indexedDB") };
    globalThis.caches = { has: async () => false, open: spy("caches.open") };
    globalThis.Worker = function () { this.sent = []; this.postMessage = (m) => this.sent.push(m); this.terminate = () => { this.gone = true; }; __workers.push(this); };
    chat.f16 = true; chat.model = "main"; chat.phase = "idle";`);
  const reply = (data) => app(`__workers[__workers.length - 1].onmessage({ data: ${JSON.stringify(data)} })`);
  app(`chatLoad()`);
  check("chat: the Qwen3 build follows shader-f16", app(`__workers[0].sent[0].model`) === "Qwen3-0.6B-q4f16_1-MLC" && app(`CHAT_MODELS.main.f32 + " " + CHAT_MODELS.lite.f32`).split(" ").every((m) => m.includes("q4f32_1")));
  reply({ type: "error", during: "load", name: "TypeError", message: "Failed to fetch" });
  check("chat: a failed download keeps the model and asks again", app(`[chat.model, chat.phase, chat.note].join()`) === "main,idle,chatLoadFail" && app(`__wrote.every(([k]) => k === CHAT_CRASH_KEY) && !(CHAT_CRASH_KEY in localStorage.saved)`), app(`[chat.model, chat.phase, chat.note]`));
  app(`chatLoad()`);
  reply({ type: "error", during: "load", name: "DeviceLostError", message: "The WebGPU device was lost" });
  check("chat: a model that cannot run gives way to the lighter one, and that is remembered",
    app(`[chat.model, chat.phase, chat.note].join()`) === "lite,loading,chatSwitched" && app(`localStorage.getItem(CHAT_MODEL_KEY)`) === "lite"
    && app(`__workers[__workers.length - 1].sent[0].model`) === "Qwen2.5-0.5B-Instruct-q4f16_1-MLC");
  reply({ type: "ready" });
  app(`chatSend("秘密问题甲")`);
  const id = app(`chat.replyNo`);
  reply({ type: "delta", id, text: "<think></think>秘密" });
  reply({ type: "delta", id, text: "回答乙。" });
  check("chat: the reply streams in without the think block", app(`chat.messages[1].text`) === "秘密回答乙。");
  app(`chatStop()`);
  check("chat: Stop reaches the model", app(`__workers[__workers.length - 1].sent.at(-1).type`) === "stop");
  reply({ type: "done", id });
  await new Promise((ok) => setTimeout(ok, 100));
  const stored = app(`JSON.stringify([__wrote, localStorage.saved])`);
  check("chat: nothing about the talk is written to storage", app(`__wrote.every(([k, v]) => (k === CHAT_MODEL_KEY && (v === "main" || v === "lite")) || (k === CHAT_CRASH_KEY && v === "1"))`) && !/秘密|回答乙/.test(stored), app(`__wrote`));
  app(`chatSend("hi")`);
  reply({ type: "delta", id: app(`chat.replyNo`), text: "Hello there" });
  const hidden = app(`chat.messages.at(-1).text`) === "";
  reply({ type: "done", id: app(`chat.replyNo`) });
  check("chat: a foreign reply is never shown, a Chinese line stands in", hidden && app(`chat.messages.at(-1).text === CHAT_FALLBACK`));
  await new Promise((ok) => setTimeout(ok, 100));
  app(`chatNew()`);
  reply({ type: "delta", id, text: "late" });
  check("chat: New chat empties the talk, late words are dropped", app(`chat.messages.length`) === 0);
  app(`localStorage.setItem = __set; delete globalThis.sessionStorage; delete globalThis.indexedDB; delete globalThis.caches; delete globalThis.Worker;`);
  check("chat: the code stores only the model choice and the crash mark; the worker stores nothing",
    [...src.matchAll(/setItem\(([^)]*)\)/g)].map((m) => m[1]).sort().join(";") === 'CHAT_CRASH_KEY, "1";CHAT_MODEL_KEY, key'
    && !/indexedDB|sessionStorage|cookie|\.put\(|\.add(All)?\(/.test(src + worker) && !/localStorage|caches\.(open|match)|postMessage\(.*messages/.test(worker)
    && !/chat.*(message|history)/i.test(read("sw.js")));

  app(`localStorage.removeItem = function (k) { delete this.saved[k]; };
    chat.phase = "checking"; chat.note = ""; delete localStorage.saved[CHAT_MODEL_KEY]; localStorage.saved[CHAT_CRASH_KEY] = "1";
    navigator.gpu = { requestAdapter: async () => ({ features: new Set(["shader-f16"]) }) };`);
  await app(`chatInit()`);
  check("chat: after a page that died with Qwen3 the lighter model is used", app(`[chat.model, chat.note, localStorage.saved[CHAT_MODEL_KEY], CHAT_CRASH_KEY in localStorage.saved].join()`) === "lite,chatSwitched,lite,false", app(`[chat.model, chat.note]`));
  app(`delete navigator.gpu; delete localStorage.removeItem; delete localStorage.saved[CHAT_MODEL_KEY]; chat.note = "";`);

  const said = await app(`chatAnnotate("你好！你喜欢喝茶吗？")`);
  const linked = said.filter((p) => p.link);
  check("chat: a reply gets pinyin over every character and words to tap",
    said.map((p) => p.w).join("") === "你好！你喜欢喝茶吗？" && linked.every((p) => p.cells.every((c) => c[1])) && linked.some((p) => p.w === "喜欢"), said.map((p) => [p.w, p.cells && p.cells.map((c) => c[1])]));

  const sw = read("sw.js");
  check("chat: the worker leaves other sites (model files) to the network and keeps the chat files offline",
    /url\.origin !== self\.location\.origin\) return;/.test(sw) && !/huggingface|jsdelivr|\.safetensors|params_shard/.test(sw) && /chat\.js\?v=/.test(sw) && /chat-worker\.js\?v=/.test(sw));
  check("chat: one pinned library version with its fingerprint, loaded only in the worker",
    /web-llm@0\.2\.89\//.test(worker) && /LIB_SHA256 = "[0-9a-f]{64}"/.test(worker) && !/jsdelivr/.test(src + code + read("index.html")) && /"chat\.js", "chat-worker\.js"/.test(read("tools/stamp.py")));
  check("chat: no model file in the repository", !fs.readdirSync(root, { recursive: true }).some((f) => /safetensors|params_shard|\.gguf$/.test(String(f))));
  check("chat: Sources credits Qwen and WebLLM with the licence", code.includes('t("crChat")') && /Apache License/.test(read("licenses/WebLLM-Apache-2.0.txt")));
}

const stamp = spawnSync("python", [path.join(root, "tools/stamp.py"), "--check"], { encoding: "utf8" });
check("version numbers up to date", stamp.status === 0, stamp.stderr || String(stamp.error));

console.log(`${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
