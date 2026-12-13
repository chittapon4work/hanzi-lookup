/* Offline support without mixing versions.
   - The page and its code are stored together, one cache per app version, and
     always served from that cache. A new version installs beside it, takes
     over, and the page reloads. A page whose data is gone from the site gets
     a 409 and moves to the new version by itself (newVersion() in app.js).
   - Data files are stored per data version, and only accepted while the site
     still serves that version.
   - The handwriting data is large and rarely changes: it is fetched only when
     the drawing pad is first opened, and kept in its own versioned cache.
   tools/stamp.py writes the version numbers. */
const APP_VERSION = "174b2719d8";
const DATA_VERSION = "914c6aaad5";

const HW_VERSION = "462ae24d15";
const AUDIO_VERSION = "dcc7fa91ab";

// "app2": its pages have newVersion(); those of "hanzi-app-" caches do not
const SHELL = "hanzi-app2-" + APP_VERSION;
const DATA = "hanzi-words-" + DATA_VERSION;
const HW = "hanzi-hw-" + HW_VERSION;
const AUDIO = "hanzi-audio-" + AUDIO_VERSION;
const ASSETS = [
  `style.css?v=${APP_VERSION}`, `i18n.js?v=${APP_VERSION}`, `ime.js?v=${APP_VERSION}`, `pinyin.js?v=${APP_VERSION}`, `chat.js?v=${APP_VERSION}`, `chat-worker.js?v=${APP_VERSION}`, `app.js?v=${APP_VERSION}`,
  `hwmatch.js?v=${APP_VERSION}`, `handwriting.js?v=${APP_VERSION}`, `vendor/hanzilookup.js?v=${APP_VERSION}`,
  `vendor/hanzi-writer.min.js?v=${APP_VERSION}`, `data/version.js?v=${DATA_VERSION}`,
  "manifest.webmanifest", "icons/icon-192.png",
  ...["speaker", "play", "stop-close", "clear", "brush-draw", "pencil-practise",
    "check-done", "wrong", "chevron-up", "chevron-down", "flashcards", "celebration-small"]
    .map((name) => `img/icons/icon-${name}.webp`),
];
const ROOT = new URL("./", self.location).pathname;

async function install() {
  const shell = await caches.open(SHELL);
  const page = await fetch(`index.html?sw=${APP_VERSION}`, { cache: "reload" });
  // while a new version is being published the server may still send the old page
  if (!page.ok || !(await page.clone().text()).includes(`app.js?v=${APP_VERSION}"`)) {
    throw new Error("new version is not complete yet");
  }
  await shell.put("index.html", page);
  await shell.addAll(ASSETS.map((f) => new Request(f, { cache: "reload" })));
  const data = await caches.open(DATA);
  const meta = `data/meta.json?v=${DATA_VERSION}`;
  if (!(await data.match(meta))) await data.put(meta, await fetchData(new Request(meta), true));
  await self.skipWaiting();
}

async function activate() {
  const keys = await caches.keys();
  // Pages of the first release cannot reload themselves. Older pages whose data
  // version is replaced now would only show "could not load": reload them too.
  const stuck = keys.includes("hanzi-shell-v1") ||
    (keys.some((k) => k.startsWith("hanzi-app-")) && keys.some((k) => k.startsWith("hanzi-words-") && k !== DATA));
  await Promise.all(keys
    .filter((k) => k.startsWith("hanzi-") && k !== SHELL && k !== DATA && k !== HW && k !== AUDIO)
    .map((k) => caches.delete(k)));
  await self.clients.claim();
  if (stuck) {
    const pages = await self.clients.matchAll({ type: "window" });
    // not awaited: the new page waits for this worker to finish activating
    pages.forEach((p) => p.navigate(p.url).catch(() => {}));
  }
}

self.addEventListener("install", (event) => event.waitUntil(install()));
self.addEventListener("activate", (event) => event.waitUntil(activate()));

// A data file from the network, only if the site still has our data version.
async function fetchData(request, mustSucceed) {
  const res = await fetch(request, { cache: "no-cache" });
  if (res.ok) {
    const meta = await (await fetch(`data/meta.json?now=${Date.now()}`, { cache: "no-store" })).json();
    if (meta.version === DATA_VERSION) return res;
    self.registration.update().catch(() => {});
  } else if (!mustSucceed) {
    return res;
  }
  if (mustSucceed) throw new Error("data version does not match");
  return new Response("", { status: 409, statusText: "New version available" });
}

async function data(request, version) {
  // a page of another version must reload, not read these files
  if (version !== DATA_VERSION) return new Response("", { status: 409, statusText: "New version available" });
  const cache = await caches.open(DATA);
  const hit = await cache.match(request);
  if (hit) return hit;
  const res = await fetchData(request, false);
  if (res.ok) cache.put(request, res.clone());
  return res;
}

async function handwriting(request, version) {
  if (version !== HW_VERSION) return fetch(request);
  const cache = await caches.open(HW);
  const hit = await cache.match(request);
  if (hit) return hit;
  const res = await fetch(request, { cache: "no-cache" });
  if (res.ok) cache.put(request, res.clone());
  return res;
}

// the pinyin recordings: kept from the first time they are heard or preloaded
async function audio(request, version) {
  if (version !== AUDIO_VERSION) return fetch(request);
  const cache = await caches.open(AUDIO);
  const hit = await cache.match(request);
  if (hit) return hit;
  const res = await fetch(request, { cache: "no-cache" });
  if (res.ok) cache.put(request, res.clone());
  return res;
}

async function shell(request, key) {
  const cache = await caches.open(SHELL);
  return (await cache.match(key)) || fetch(request);
}

async function illustration(request) {
  const cache = await caches.open(SHELL);
  const hit = await cache.match(request);
  if (hit) return hit;
  const response = await fetch(request);
  if (response.ok) await cache.put(request, response.clone());
  return response;
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== self.location.origin) return;
  if (request.mode === "navigate") {
    // other addresses, such as the licence files, go to the network as usual
    if (url.pathname === ROOT || url.pathname === ROOT + "index.html") event.respondWith(shell(request, "index.html"));
  } else if (/\/data\/((d|py|strokes|ime)\/[^/]+|pinyin|meta|strokes)\.json$/.test(url.pathname)) {
    if (!url.searchParams.has("now")) event.respondWith(data(request, url.searchParams.get("v")));
  } else if (url.pathname === ROOT + "vendor/mmah.json" || url.pathname.startsWith(ROOT + "vendor/hw/")) {
    event.respondWith(handwriting(request, url.searchParams.get("v")));
  } else if (url.pathname.startsWith(ROOT + "audio/pinyin/")) {
    event.respondWith(audio(request, url.searchParams.get("v")));
  } else if (url.pathname.startsWith(ROOT + "img/") && !url.pathname.startsWith(ROOT + "img/icons/")) {
    event.respondWith(illustration(request));
  } else {
    event.respondWith(shell(request, request));
  }
});
