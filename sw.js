/* Offline support without mixing versions.
   - The page and its code are stored together, one cache per app version, and
     always served from that cache. A new version installs beside it, takes
     over, and the page reloads.
   - Data files are stored per data version, and only accepted while the site
     still serves that version.
   tools/stamp.py writes the two version numbers. */
const APP_VERSION = "acc4033652";
const DATA_VERSION = "1cf136a337";

const SHELL = "hanzi-app-" + APP_VERSION;
const DATA = "hanzi-words-" + DATA_VERSION;
const ASSETS = [
  `style.css?v=${APP_VERSION}`, `i18n.js?v=${APP_VERSION}`, `ime.js?v=${APP_VERSION}`, `app.js?v=${APP_VERSION}`,
  `vendor/hanzi-writer.min.js?v=${APP_VERSION}`, `data/version.js?v=${DATA_VERSION}`,
  "manifest.webmanifest", "icons/icon-192.png",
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
  // pages of the first release cannot reload themselves
  const firstRelease = keys.includes("hanzi-shell-v1");
  await Promise.all(keys
    .filter((k) => k.startsWith("hanzi-") && k !== SHELL && k !== DATA)
    .map((k) => caches.delete(k)));
  await self.clients.claim();
  if (firstRelease) {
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

async function shell(request, key) {
  const cache = await caches.open(SHELL);
  return (await cache.match(key)) || fetch(request);
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== self.location.origin) return;
  if (request.mode === "navigate") {
    // other addresses, such as the licence files, go to the network as usual
    if (url.pathname === ROOT || url.pathname === ROOT + "index.html") event.respondWith(shell(request, "index.html"));
  } else if (/\/data\/((d|py|strokes|ime)\/[^/]+|meta)\.json$/.test(url.pathname)) {
    if (!url.searchParams.has("now")) event.respondWith(data(request, url.searchParams.get("v")));
  } else {
    event.respondWith(shell(request, request));
  }
});
