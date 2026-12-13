// ShopSheet service worker: lets the app open with no signal.
//  * App pages (HTML): network-first, cached copy when offline. Keyed by path only (job ids
//    live in ?id=), so one cached /job page serves every job.
//  * Next.js data (RSC) requests are never cached: their content depends on the screen you
//    navigate from (see the Vary header), so a replayed copy can render the wrong page.
//    Offline they fail, and the app falls back to a full page load from the HTML cache.
//  * Hashed static assets (/_next/static): cache-first, they never change.
//  * Supabase and /api requests are never cached; job data has its own offline store.
const VERSION = "v2";
const CACHE = `shopsheet-${VERSION}`;
const PAGES = ["/", "/job", "/customers", "/settings", "/team", "/login"];
const EXTRA = ["/manifest.webmanifest", "/icon.svg", "/zxing_reader.wasm"];

self.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE);
      await Promise.all(EXTRA.map((u) => cache.add(u).catch(() => {})));
      // Cache each page and the static chunks it references, so every screen works
      // offline even if it was never opened while online.
      for (const path of PAGES) {
        try {
          const res = await fetch(path, { credentials: "same-origin" });
          if (!res.ok) continue;
          const html = await res.clone().text();
          await cache.put(path, res);
          const assets = [...html.matchAll(/\/_next\/static\/[^"'\s)]+/g)].map((m) => m[0]);
          await Promise.all([...new Set(assets)].map((a) => cache.add(a).catch(() => {})));
        } catch {
          /* offline during install: runtime caching fills in later */
        }
      }
      await self.skipWaiting();
    })(),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(keys.filter((k) => k.startsWith("shopsheet-") && k !== CACHE).map((k) => caches.delete(k)));
      await self.clients.claim();
    })(),
  );
});

const isRsc = (req, url) => req.headers.get("RSC") === "1" || url.searchParams.has("_rsc");

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin || url.pathname.startsWith("/api/")) return;
  if (isRsc(req, url)) return; // straight to network; see note at top

  if (url.pathname.startsWith("/_next/static/") || EXTRA.includes(url.pathname)) {
    event.respondWith(
      caches.match(req).then((hit) => hit || fetch(req).then((res) => {
        if (res.ok) caches.open(CACHE).then((c) => c.put(req, res.clone()));
        return res;
      })),
    );
    return;
  }

  if (req.mode === "navigate") {
    const key = url.pathname;
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res.ok) caches.open(CACHE).then((c) => c.put(key, res.clone()));
          return res;
        })
        .catch(async () => (await caches.match(key)) || (await caches.match("/")) || Response.error()),
    );
  }
});
