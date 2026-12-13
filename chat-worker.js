/* The chat model runs here, off the page, so typing and scrolling stay smooth.
   WebLLM (Apache-2.0) is not stored in this repo: one pinned version comes from
   jsDelivr and is only run when its SHA-256 matches. Model files come from
   Hugging Face and WebLLM keeps them in its own browser caches.
   Messages are only passed through: nothing here stores them.

   From the page: {type: "load", model}, {type: "chat", id, messages, options}, {type: "stop"}
   To the page: progress, ready, delta, done, error */

const LIB_URL = "https://cdn.jsdelivr.net/npm/@mlc-ai/web-llm@0.2.89/lib/index.js";
const LIB_SHA256 = "2655840c7eb90cd8b310a3e3394a91fae30d20012fd8274e9291d688e88325b5";

let engine = null;

async function library() {
  const res = await fetch(LIB_URL);
  if (!res.ok) throw new TypeError("Failed to fetch the library: " + res.status);
  const bytes = await res.arrayBuffer();
  const hash = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)), (b) => b.toString(16).padStart(2, "0")).join("");
  if (hash !== LIB_SHA256) throw new TypeError("Failed to fetch the library: it is not the expected file");
  const url = URL.createObjectURL(new Blob([bytes], { type: "text/javascript" }));
  try { return await import(url); } finally { URL.revokeObjectURL(url); }
}

async function load(model) {
  const webllm = await library();
  engine = await webllm.CreateMLCEngine(model, {
    initProgressCallback: (p) => postMessage({ type: "progress", progress: p.progress }),
  });
  postMessage({ type: "ready" });
}

async function chat({ id, messages, options }) {
  const stream = await engine.chat.completions.create({ ...options, messages, stream: true });
  for await (const chunk of stream) {
    const text = chunk.choices[0]?.delta?.content;
    if (text) postMessage({ type: "delta", id, text });
  }
  postMessage({ type: "done", id });
}

onmessage = async ({ data }) => {
  try {
    if (data.type === "load") await load(data.model);
    else if (data.type === "chat") await chat(data);
    else if (data.type === "stop" && engine) engine.interruptGenerate();
  } catch (err) {
    postMessage({ type: "error", during: data.type, id: data.id, name: String(err && err.name), message: String((err && err.message) || err) });
  }
};
