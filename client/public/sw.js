// This worker replaces every earlier version and then removes itself.
//
// The old worker cached the app shell and some files. On some phones it kept
// serving a months-old page even after a deploy, so the old dark index and
// black chips came back on every visit. The site no longer uses a service
// worker: this script deletes every cache, unregisters itself and reloads any
// open page from the network. After that the browser loads the site directly.
self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    try {
      const keys = await caches.keys();
      await Promise.all(keys.map((key) => caches.delete(key)));
    } catch { /* keep going */ }
    try {
      await self.registration.unregister();
    } catch { /* keep going */ }
    try {
      const pages = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      await Promise.all(pages.map((page) => page.navigate(page.url).catch(() => {})));
    } catch { /* keep going */ }
  })());
});
