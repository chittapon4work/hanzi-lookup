/* Chat practice in simple Chinese (#/chat), with a small model that runs in the
   browser (chat-worker.js). Messages live only in this page's memory: a reload,
   closing the page or "New chat" removes them. The only thing written is which
   model to use, and a mark while the standard model is working, so that a page
   that died with it starts with the lighter one next time. Loaded before app.js and uses its helpers only when the page
   is opened. */

const CHAT_MODELS = {
  main: { f16: "Qwen3-0.6B-q4f16_1-MLC", f32: "Qwen3-0.6B-q4f32_1-MLC", mb: 352 },
  lite: { f16: "Qwen2.5-0.5B-Instruct-q4f16_1-MLC", f32: "Qwen2.5-0.5B-Instruct-q4f32_1-MLC", mb: 290 },
};
const CHAT_MODEL_KEY = "hanzi-chat-model";
const CHAT_CRASH_KEY = "hanzi-chat-working";
const CHAT_TURNS = 4;       // the last exchanges the model is given, the new one included
const CHAT_MAX_TOKENS = 80;
const CHAT_MAX_INPUT = 200;
const CHAT_SYSTEM = "你是一个友好的中文聊天伙伴，帮助初学者练习中文。只说简体中文，不用英文、拼音和表情。用户用别的语言时，你也只用简单的中文回答。只用HSK1到3级的简单词语。每次只说一到两个短句，最后问一个简单的问题。";

/* ---------- parts that need no GPU (tools/test.mjs) ---------- */

function chatIsMobile(nav) {
  if (nav.userAgentData && typeof nav.userAgentData.mobile === "boolean" && nav.userAgentData.mobile) return true;
  const ua = nav.userAgent || "";
  // an iPad says it is a Mac, but a Mac has no touch screen
  return /Android|iPhone|iPad|iPod/i.test(ua) || (/Macintosh/.test(ua) && nav.maxTouchPoints > 1);
}

// the saved choice wins; else the lighter model on phones and tablets
function chatDefaultModel(saved, nav) {
  if (saved === "main" || saved === "lite") return saved;
  return chatIsMobile(nav) ? "lite" : "main";
}

async function chatSupport(nav) {
  try {
    const adapter = nav.gpu && (await nav.gpu.requestAdapter());
    return adapter ? { ok: true, f16: adapter.features.has("shader-f16") } : { ok: false };
  } catch (e) { return { ok: false }; }
}

/* The reply without <think> blocks, also while it is still arriving. */
function chatClean(text) {
  return text.replace(/<think>[\s\S]*?<\/think>/g, "")
    .replace(/<think>[\s\S]*$/, "")
    .replace(/<\/think>/g, "")
    .replace(/<(t(h(i(n(k)?)?)?)?)?$/, "")
    .trim();
}

/* Mostly Chinese characters, not another language. The models are small and
   sometimes answer in the learner's language whatever the rules say. */
function chatIsChinese(text) {
  const han = (text.match(/\p{Script=Han}/gu) || []).length;
  return han > 0 && (text.match(/\p{L}/gu) || []).length - han <= han;
}
const CHAT_HINT = "（请只用简单的中文回答。）";
const CHAT_FALLBACK = "对不起，我只会说中文。你今天好吗？";

/* What the model is given: the rules and the last CHAT_TURNS exchanges. A
   question that never got an answer is left out. */
function chatContext(messages) {
  const turns = [];
  for (const m of messages) {
    if (m.role === "user") turns.push([m]);
    else if (turns.length && m.text) turns[turns.length - 1].push(m);
  }
  const kept = turns.filter((turn, i) => turn.length > 1 || i === turns.length - 1).slice(-CHAT_TURNS);
  return [{ role: "system", content: CHAT_SYSTEM }, ...kept.flat().map((m) => ({ role: m.role,
    content: m.role === "user" && !chatIsChinese(m.text) ? m.text + CHAT_HINT : m.text }))];
}

function chatOptions(key) {
  const options = { temperature: 0.7, top_p: 0.8, max_tokens: CHAT_MAX_TOKENS, repetition_penalty: 1.1 };
  // only Qwen3 thinks, and WebLLM accepts the switch only for it
  if (key === "main") options.extra_body = { enable_thinking: false };
  return options;
}

// a failed download is tried again; anything else means the device could not run the model
const chatIsDownloadError = (name, message) => /fetch|network|request failed|quota|ERR_|offline|HTTP/i.test(name + " " + message);

/* ---------- state: in memory only ---------- */

const chat = {
  phase: "checking", // checking, unsupported, idle, loading, ready
  f16: true,
  model: "main",
  cached: false,
  progress: 0,
  messages: [],      // {role, text, parts}
  busy: false,
  note: "",          // key of a text to show: a failure or the switch to the lighter model
  showPinyin: true,
  worker: null,
  replyNo: 0,
  view: null,        // the page on screen
};

function chatSavedModel() {
  try { return localStorage.getItem(CHAT_MODEL_KEY); } catch (e) { return null; }
}
function chatSaveModel(key) {
  try { localStorage.setItem(CHAT_MODEL_KEY, key); } catch (e) { /* storage turned off */ }
}

/* A page that the browser kills (out of memory) runs no code, so the mark stays.
   A page that is closed or reloaded normally removes it (pagehide). */
function chatRisk(on) {
  try {
    if (on && chat.model === "main") localStorage.setItem(CHAT_CRASH_KEY, "1");
    else localStorage.removeItem(CHAT_CRASH_KEY);
  } catch (e) { /* storage turned off */ }
}
function chatCrashed() {
  try { return localStorage.getItem(CHAT_CRASH_KEY) === "1"; } catch (e) { return false; }
}
if (typeof addEventListener === "function") addEventListener("pagehide", () => chatRisk(false));

const chatModelId = () => CHAT_MODELS[chat.model][chat.f16 ? "f16" : "f32"];

// is the model already in WebLLM's cache? Only read, never written.
async function chatIsCached(id) {
  try {
    if (!globalThis.caches || !(await caches.has("webllm/model"))) return false;
    const keys = await (await caches.open("webllm/model")).keys();
    return keys.some((k) => k.url.includes("/" + id + "/") && /params_shard_/.test(k.url));
  } catch (e) { return false; }
}

async function chatInit() {
  const support = await chatSupport(navigator);
  if (!support.ok) chat.phase = "unsupported";
  else {
    chat.f16 = support.f16;
    chat.model = chatDefaultModel(chatSavedModel(), navigator);
    if (chatCrashed()) {
      chatRisk(false);
      if (chat.model === "main") {
        chat.model = "lite";
        chatSaveModel("lite");
        chat.note = "chatSwitched";
      }
    }
    chat.cached = await chatIsCached(chatModelId());
    chat.phase = "idle";
  }
  chatRender();
}

function chatDropWorker() {
  if (chat.worker) chat.worker.terminate();
  chat.worker = null;
  chat.busy = false;
}

function chatLoad() {
  chatDropWorker();
  chat.phase = "loading";
  chat.progress = 0;
  if (chat.note !== "chatSwitched") chat.note = "";
  // ask the browser not to clear the downloaded model when space runs low
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
  chatRisk(true);
  try {
    const worker = new Worker(chatWorkerURL, { type: "module" });
    chat.worker = worker;
    worker.onmessage = (e) => { if (chat.worker === worker) chatOnMessage(e.data); };
    worker.onerror = (e) => { if (chat.worker === worker) chatOnError({ during: "load", name: "WorkerError", message: e.message || "" }); };
    worker.postMessage({ type: "load", model: chatModelId() });
  } catch (e) {
    chatOnError({ during: "load", name: e.name, message: e.message });
  }
  chatRender();
}

function chatOnMessage(data) {
  if (data.type === "progress") {
    chat.progress = data.progress;
    chatRender();
  } else if (data.type === "ready") {
    chatRisk(false);
    chat.phase = "ready";
    chat.cached = true;
    chatRender();
  } else if (data.type === "delta" && data.id === chat.replyNo) {
    const reply = chat.messages[chat.messages.length - 1];
    reply.raw += data.text;
    const clean = chatClean(reply.raw);
    reply.text = chatIsChinese(clean) ? clean : "";
    chatRenderLast();
  } else if (data.type === "done" && data.id === chat.replyNo) {
    chatFinish();
  } else if (data.type === "error") {
    chatOnError(data);
  }
}

function chatFinish() {
  chatRisk(false);
  chat.busy = false;
  const reply = chat.messages[chat.messages.length - 1];
  if (reply && reply.role === "assistant") {
    if (!reply.text && chatClean(reply.raw)) reply.text = CHAT_FALLBACK;
    if (!reply.text) chat.messages.pop();
    else chatAnnotate(reply.text).then((parts) => { reply.parts = parts; chatRenderMessages(); }, (e) => console.warn(e));
  }
  chatRender();
}

/* The standard model that cannot run here gives way to the lighter one. */
function chatOnError({ during, name, message }) {
  console.warn("chat", during, name, message);
  chatRisk(false);
  const download = chatIsDownloadError(name, message);
  if (during === "chat") {
    chatFinish();
    // an ordinary failure of one reply keeps the model
    if (!/lost|memory|OOM|disposed|not loaded|unloaded/i.test(name + " " + message)) {
      chat.note = "chatRunFail";
      return chatRender();
    }
  }
  chatDropWorker();
  if (!download && chat.model === "main") {
    chat.model = "lite";
    chatSaveModel("lite");
    chat.note = "chatSwitched";
    return chatLoad();
  }
  chat.phase = "idle";
  chat.note = download && during !== "chat" ? "chatLoadFail" : "chatRunFail";
  chatRender();
}

async function chatChoose(key) {
  if (key === chat.model || chat.phase === "loading" || chat.busy) return;
  chatSaveModel(key);
  chatDropWorker();
  chat.model = key;
  chat.note = "";
  chat.phase = "idle";
  chat.cached = await chatIsCached(chatModelId());
  chatRender();
}

function chatSend(text) {
  text = String(text).trim().slice(0, CHAT_MAX_INPUT);
  if (!text || chat.busy || chat.phase !== "ready") return false;
  chat.note = "";
  chat.messages.push({ role: "user", text });
  const messages = chatContext(chat.messages);
  chat.messages.push({ role: "assistant", text: "", raw: "" });
  chat.busy = true;
  chatRisk(true);
  chat.worker.postMessage({ type: "chat", id: ++chat.replyNo, messages, options: chatOptions(chat.model) });
  chatRenderMessages();
  chatRender();
  return true;
}

function chatStop() {
  if (chat.busy) chat.worker.postMessage({ type: "stop" });
}

function chatNew() {
  chatStop();
  chat.replyNo++; // what still arrives belongs to the old talk
  chat.busy = false;
  chat.messages = [];
  chat.note = "";
  chatRenderMessages();
  chatRender();
}

/* ---------- pinyin and words of a reply ---------- */

/* The reply as [{w, cells, link}]: words as the sentence model cuts them, each
   with [character, pinyin] cells said as in this sentence. */
async function chatAnnotate(text) {
  startIME();
  await imeLoading;
  const ime = globalThis.HanziIME;
  const parts = [];
  for (const run of text.match(/[\p{Script=Han}]+|[^\p{Script=Han}]+/gu) || []) {
    if (!HAN.test(run)) { parts.push({ w: run, link: false }); continue; }
    const seg = ime && ime.ready ? ime.segment(run) : words(run).map((w) => ({ w, py: "" }));
    const sylls = [];
    for (const { w, py } of seg) {
      let said = py ? markAll(py) : "";
      if (!said) {
        const rs = await readingsOf(w, await lookup(w));
        said = rs.length ? rs[0][0].toLowerCase() : "";
      }
      const own = said.split(" ");
      const n = Array.from(w).length;
      for (let i = 0; i < n; i++) sylls.push(own.length === n ? own[i] : "");
    }
    const cells = sentenceCells(seg.map((p) => p.w), sandhi(run, sylls.join(" ")).split(" "));
    seg.forEach(({ w }, i) => { if (cells[i].length) parts.push({ w, cells: cells[i], link: true }); });
  }
  return parts;
}

/* ---------- the page ---------- */

const chatScript = typeof document === "object" && document.currentScript;
// the same ?v= as this file, so the worker never mixes versions with the page
const chatWorkerURL = "chat-worker.js" + (chatScript && chatScript.src ? new URL(chatScript.src).search : "");

function chatBubble(m) {
  if (m.role === "user") return el("li", { class: "chat-msg me" }, el("p", {}, m.text));
  const line = el("p", { class: m.parts ? "ex-zh chat-zh" : "chat-zh", lang: "zh-CN" });
  if (!m.parts) line.append(m.text || "…");
  else {
    for (const p of m.parts) {
      if (!p.link) { line.append(el("span", { class: "chat-punct" }, p.w)); continue; }
      line.append(el("a", { class: "w", href: wordLink(p.w) }, p.cells.map(([ch, py]) =>
        el("span", { class: Array.from(ch).length > 1 ? "syl er" : "syl" }, el("span", {}, ch),
          el("span", { class: "syl-py", lang: "zh-Latn" }, py)))));
    }
  }
  return el("li", { class: "chat-msg bot" }, line, m.parts ? speakButton(m.text) : null);
}

const chatToBottom = () => { if (chat.view && chat.view.log.lastElementChild) chat.view.log.lastElementChild.scrollIntoView({ block: "nearest" }); };

function chatRenderMessages() {
  if (!chat.view || !chat.view.log.isConnected) return;
  chat.view.log.replaceChildren(...chat.messages.map(chatBubble));
  chatToBottom();
}

function chatRenderLast() {
  if (!chat.view || !chat.view.log.isConnected || !chat.view.log.lastElementChild) return;
  chat.view.log.lastElementChild.replaceWith(chatBubble(chat.messages[chat.messages.length - 1]));
  chatToBottom();
}

/* Shows the parts that belong to the state; the input box is never rebuilt. */
function chatRender() {
  const v = chat.view;
  if (!v || !v.log.isConnected) return;
  const { phase } = chat;
  v.note.textContent = chat.note ? t(chat.note) : "";
  v.note.hidden = !chat.note;
  v.checking.hidden = phase !== "checking";
  v.unsupported.hidden = phase !== "unsupported";
  v.setup.hidden = phase !== "idle" && phase !== "loading";
  v.talk.hidden = phase !== "ready";
  v.models.hidden = phase === "checking" || phase === "unsupported";
  for (const [key, button] of Object.entries(v.choice)) {
    button.setAttribute("aria-pressed", String(key === chat.model));
    button.disabled = phase === "loading" || chat.busy;
  }
  const mb = CHAT_MODELS[chat.model].mb;
  v.size.textContent = chat.cached ? t("chatSaved") : t("chatSize", { size: mb });
  v.start.textContent = chat.cached ? t("chatStart") : t("chatDownload", { size: mb });
  v.start.hidden = phase !== "idle";
  v.progress.hidden = phase !== "loading";
  const percent = Math.round(chat.progress * 100);
  v.bar.value = chat.progress;
  v.status.textContent = t(chat.cached ? "chatPreparing" : "chatProgress", { n: percent });
  v.send.hidden = chat.busy;
  v.stop.hidden = !chat.busy;
  v.pinyin.setAttribute("aria-pressed", String(chat.showPinyin));
  v.log.classList.toggle("no-pinyin", !chat.showPinyin);
  v.empty.hidden = chat.messages.length > 0;
}

function chatPage() {
  const button = (cls, key, onclick) => el("button", { type: "button", class: cls, onclick }, key ? t(key) : "");
  const v = {
    checking: el("p", { class: "muted", role: "status" }, t("chatChecking")),
    unsupported: el("div", { class: "hint", role: "alert" }, el("p", {}, el("strong", {}, t("chatUnsupported"))), el("p", {}, t("chatUnsupportedHelp"))),
    note: el("p", { class: "chat-note", role: "status" }),
    size: el("p", { class: "chat-size" }),
    start: button("chat-primary", "", chatLoad),
    bar: el("progress", { max: "1", value: "0", "aria-label": t("chatTitle") }),
    status: el("p", { class: "muted", role: "status" }),
    choice: {
      main: button("", "", () => chatChoose("main")),
      lite: button("", "", () => chatChoose("lite")),
    },
    log: el("ul", { class: "chat-log", "aria-live": "polite" }),
    empty: el("p", { class: "muted chat-empty" }, t("chatEmpty")),
    pinyin: button("chat-toggle", "chatPinyin", () => { chat.showPinyin = !chat.showPinyin; chatRender(); }),
  };
  v.choice.main.textContent = t("chatModelMain", { size: CHAT_MODELS.main.mb });
  v.choice.lite.textContent = t("chatModelLite", { size: CHAT_MODELS.lite.mb });
  v.progress = el("div", {}, v.bar, v.status);
  v.setup = el("div", { class: "chat-setup" }, v.size, v.start, v.progress);
  v.models = el("div", { class: "chat-models" }, el("span", { class: "label" }, t("chatModelLabel")), v.choice.main, v.choice.lite);
  const box = el("textarea", { rows: "2", maxlength: String(CHAT_MAX_INPUT), autocomplete: "off", "aria-label": t("chatInput"), placeholder: t("chatInput") });
  const submit = () => { if (chatSend(box.value)) box.value = ""; };
  // Enter sends; not while an input method is still choosing characters
  box.addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); submit(); } });
  v.send = button("chat-primary", "chatSend", submit);
  v.stop = button("chat-primary", "chatStop", chatStop);
  v.talk = el("div", {},
    el("div", { class: "chat-tools" }, v.pinyin, button("chat-toggle", "chatNew", chatNew)),
    v.empty, v.log,
    el("div", { class: "chat-input" }, box, v.send, v.stop));
  chat.view = v;
  main.replaceChildren(el("section", { class: "card chat-page" },
    el("h2", {}, t("chatTitle")),
    el("p", { class: "muted" }, t("chatPrivacy")),
    v.checking, v.unsupported, v.note, v.setup, v.talk, v.models));
  document.title = t("chatTitle") + " · " + t("appName");
  chatRenderMessages();
  chatRender();
  if (chat.phase === "checking") chatInit();
}
