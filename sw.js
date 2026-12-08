/* Offline support. Pages and code: network first. Data files: cache first,
   one cache per data version (data/version.js is written by tools/build.py). */
importScripts("data/version.js");

const SHELL = "hanzi-shell-v1";
const DATA = "hanzi-data-" + self.DATA_VERSION;
const FILES = [
  "./", "index.html", "style.css", "app.js", "vendor/hanzi-writer.min.js",
  "manifest.webmanifest", "icons/icon-192.png", "data/meta.json",
];

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(SHELL)
    .then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: "reload" }))))
    .then(() => self.skipWaiting()));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys
      .filter((k) => k.startsWith("hanzi-") && k !== SHELL && k !== DATA)
      .map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

async function cacheFirst(request) {
  const cache = await caches.open(DATA);
  const hit = await cache.match(request);
  if (hit) return hit;
  const res = await fetch(request, { cache: "no-cache" });
  if (res.ok) cache.put(request, res.clone());
  return res;
}

async function networkFirst(request) {
  const cache = await caches.open(SHELL);
  try {
    const res = await fetch(request, { cache: "no-cache" });
    if (res.ok) cache.put(request, res.clone());
    return res;
  } catch (err) {
    const hit = await cache.match(request, { ignoreSearch: true });
    if (hit) return hit;
    throw err;
  }
}

self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== "GET" || url.origin !== self.location.origin) return;
  const isData = /\/data\/(d|py|strokes)\/[^/]+\.json$/.test(url.pathname);
  event.respondWith(isData ? cacheFirst(event.request) : networkFirst(event.request));
});
