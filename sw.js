// Cache-first, versioned. Change VERSION whenever any app file changes, and list every app
// file in FILES: tests/check-sw.js checks both in CI.
const VERSION = 'v6';
const CACHE = 'scan-a4-' + VERSION;
const FILES = ["./", "index.html", "app.css", "js/main.js", "js/presets.js", "js/geometry.js", "js/detect.js", "js/pipeline.worker.js", "js/encode.js", "js/pdf.js", "js/size.js", "manifest.webmanifest", "icons/icon-192.png", "icons/icon-512.png", "icons/maskable-512.png", "icons/apple-touch-icon.png"];
// cache: 'reload' skips the HTTP cache, so a new version never precaches an old file
self.addEventListener('install', e => e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES.map(f => new Request(f, { cache: 'reload' }))))));
self.addEventListener('activate', e => e.waitUntil(
  caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith('scan-a4-') && k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim())));
self.addEventListener('message', e => { if (e.data === 'skip-waiting') self.skipWaiting(); });
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin) return; // never touch other origins
  e.respondWith(caches.match(e.request, { ignoreSearch: true }).then(r => r || fetch(e.request)));
});
