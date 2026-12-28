/**
 * Keeps the Refractometer page usable with no internet. Registered with the
 * scope /refractometer/ only: the Station and every other page never go
 * through it. The network always comes first for the page itself, so a new
 * version shows as soon as there's signal.
 */
const CACHE = "refractometer";
const PAGE = self.registration.scope;

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));

const assets = (text, base) => [...text.matchAll(/["'(]([^"'()\s\\]*\/_next\/static\/[^"'()\s\\]+)/g)].map((m) => new URL(m[1], base).href);
const cssUrls = (text, base) => [...text.matchAll(/url\(["']?([^"')]+)["']?\)/g)].filter((m) => !m[1].startsWith("data:")).map((m) => new URL(m[1], base).href);

/** The page and everything it loads, then drops what an older version left */
async function keep() {
  const page = await fetch(PAGE, { cache: "no-cache" });
  if (!page.ok) return;
  const cache = await caches.open(CACHE);
  const urls = new Set(assets(await page.clone().text(), PAGE));
  const get = async (url) => {
    const hit = await cache.match(url);
    if (hit) return hit;
    const res = await fetch(url);
    if (!res.ok) throw new Error(`${res.status} ${url}`);
    await cache.put(url, res.clone());
    return res;
  };
  await Promise.all([...urls].map(async (url) => {
    const res = await get(url);
    if (!/\.css(\?|$)/.test(url)) return;
    const more = cssUrls(await res.clone().text(), url);
    more.forEach((u) => urls.add(u));
    await Promise.all(more.map(get));
  }));
  // The page last: it's only replaced once all it needs is here
  await cache.put(PAGE, page);
  for (const req of await cache.keys()) if (req.url !== PAGE && !urls.has(req.url)) await cache.delete(req);
}

self.addEventListener("message", (e) => {
  if (e.data !== "keep") return;
  e.waitUntil(keep().then(() => e.source?.postMessage("kept"), () => { /* no signal: what's kept stays */ }));
});

self.addEventListener("fetch", (e) => {
  const { request } = e;
  if (request.method !== "GET" || new URL(request.url).origin !== self.location.origin) return;
  if (request.mode === "navigate") {
    e.respondWith((async () => {
      const kept = await caches.match(PAGE);
      // A weak signal shouldn't leave a blank screen: past 4 s, the kept page
      try { return await fetch(request, kept ? { signal: AbortSignal.timeout(4000) } : undefined); }
      catch { return kept ?? Response.error(); }
    })());
  } else if (request.url.includes("/_next/static/")) {
    e.respondWith(caches.match(request.url).then((hit) => hit ?? fetch(request)));
  }
});
