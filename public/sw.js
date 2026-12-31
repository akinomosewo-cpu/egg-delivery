// Keeps the web version of the app opening with no signal. (The installed
// Android/iOS app already carries its own files and doesn't use this.)
const CACHE_NAME = "egg-delivery-v2";
const OCR_FILES = ["/ocr/worker.min.js", "/ocr/tesseract-core-simd-lstm.wasm.js", "/ocr/eng.traineddata"];

self.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE_NAME);
      // Save the page and every script/style it needs on the very first visit
      const page = await fetch("/", { cache: "no-cache" });
      const html = await page.clone().text();
      await cache.put("/", page);
      const assets = [...html.matchAll(/(?:src|href)="(\/[^"]+)"/g)].map((m) => m[1]);
      await Promise.allSettled([...new Set([...assets, "/logo.webp", "/logo-mark.webp", "/eggs.svg"])].map((u) => cache.add(u)));
      await self.skipWaiting();
    })()
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)));
      await self.clients.claim();
    })()
  );
});

// The page asks for this once it's running: saves lazy-loaded scripts and the
// offline receipt reader in the background.
self.addEventListener("message", (event) => {
  if (!event.data || event.data.type !== "save-for-offline") return;
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) =>
      Promise.allSettled(
        [...(event.data.urls || []), ...OCR_FILES].map(async (u) => { if (!(await cache.match(u))) await cache.add(u); })
      )
    )
  );
});

const fetchWithin = (req, ms) =>
  Promise.race([fetch(req), new Promise((_, rej) => setTimeout(() => rej(new Error("slow network")), ms))]);

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin || url.pathname.startsWith("/api/")) return;

  // These never change under the same name, so the saved copy is always right
  const fixed = url.pathname.startsWith("/assets/") || url.pathname.startsWith("/ocr/");

  event.respondWith(
    (async () => {
      const cache = await caches.open(CACHE_NAME);
      const cached = await cache.match(req, { ignoreVary: true });
      if (fixed && cached) return cached;
      try {
        // Weak signal: don't sit on a blank screen if there's a saved copy
        const fresh = await (cached || req.mode === "navigate" ? fetchWithin(req, 5000) : fetch(req));
        if (fresh.ok && fresh.status === 200) cache.put(req.mode === "navigate" ? "/" : req, fresh.clone());
        return fresh;
      } catch (err) {
        if (cached) return cached;
        if (req.mode === "navigate") {
          const shell = await cache.match("/");
          if (shell) return shell;
        }
        throw err;
      }
    })()
  );
});
