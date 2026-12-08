// Kill switch for the Scan to A4 service worker. NOT DEPLOYED: keep it here until needed.
//
// Use it only if a released sw.js is broken in a way the normal update can't fix (for
// example, it serves a broken app from its cache and never offers the update). To use it,
// copy this file over sw.js at the site root and deploy; leave index.html as it is.
//
// Browsers fetch sw.js again, past the HTTP cache, when the app is opened (and the app asks
// for it when it comes back to the foreground). This version then takes over at once, deletes every scan-a4-* cache, unregisters
// itself and reloads the open app windows. It has no fetch handler, so everything comes
// from the network again. The app registers sw.js on each load, which installs this file
// again and removes it again: harmless, and it stops once a fixed sw.js is deployed.
//
// It touches only this app's caches (scan-a4-*) and makes no requests of its own.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil((async () => {
  const keys = await caches.keys();
  await Promise.all(keys.filter(k => k.startsWith('scan-a4-')).map(k => caches.delete(k)));
  await self.registration.unregister();
  // Only windows this worker controls: a window loaded after the unregister isn't one, so
  // this never loops.
  const wins = await self.clients.matchAll({ type: 'window' });
  await Promise.all(wins.map(w => w.navigate(w.url).catch(() => {})));
})()));
