// Service worker : pages et moteurs locaux disponibles hors ligne après une première visite.
const CACHE = "fileo-v1";
self.addEventListener("install", (e) => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(
  caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()),
));
self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  const sameOrigin = url.origin === self.location.origin;
  const ffmpeg = url.hostname === "cdn.jsdelivr.net" && url.pathname.includes("@ffmpeg/core");
  if (!sameOrigin && !ffmpeg) return;
  // Pages : réseau d'abord, cache en secours. Fichiers statiques : cache d'abord.
  const isPage = req.mode === "navigate";
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    if (isPage) {
      try { const res = await fetch(req); cache.put(req, res.clone()); return res; }
      catch { return (await cache.match(req)) || (await cache.match("/")) || Response.error(); }
    }
    const hit = await cache.match(req);
    if (hit) return hit;
    const res = await fetch(req);
    if (res.ok && (sameOrigin || ffmpeg)) cache.put(req, res.clone());
    return res;
  })());
});
