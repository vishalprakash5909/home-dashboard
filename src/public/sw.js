// Minimal service worker: lets the dashboard install as an app. Network first; static files are kept for a flaky connection.
// Never caches /api or pages (they are behind the Cloudflare login and change often).
const C = "vol1-dash-v1", STATIC = ["/app.css", "/app.js", "/icon-192.png", "/icon-512.png", "/favicon.svg"];
self.addEventListener("install", (e) => { self.skipWaiting(); });
self.addEventListener("activate", (e) => e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== C).map((k) => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener("fetch", (e) => {
  const r = e.request, u = new URL(r.url);
  if (r.method !== "GET" || u.origin !== location.origin || u.pathname.startsWith("/api/") || u.pathname.startsWith("/cdn-cgi/")) return;
  if (r.mode === "navigate") { e.respondWith(fetch(r).catch(() => new Response("<meta name=viewport content='width=device-width'><body style='font:16px system-ui;background:#0d1017;color:#e8ecf4;padding:2rem'><h2>Offline</h2><p>The server is not reachable right now. Check your connection and try again.</p>", { headers: { "content-type": "text/html" } }))); return; }
  if (STATIC.includes(u.pathname)) e.respondWith(fetch(r).then((x) => { const c = x.clone(); caches.open(C).then((k) => k.put(r, c)); return x; }).catch(() => caches.match(r)));
});
