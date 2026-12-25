// The offline copy of a region that's been merged into another (atlas.config.ts moved). A phone that saved
// the old region checks its sw.js now and then and gets this file in its place (core/infra/viewer-request.js):
// it takes over, clears what the old region kept, unregisters itself so the old pages stop being served from
// the phone, and reloads any open page, which the site then redirects to the region the old one joined.
// Every region shares the domain's cache storage, so it deletes only what's the old region's: entries under
// its path, and its prefix's caches (sw.js names them <prefix>-atlas-...) when no other region's pages are in
// them, since a region that joined another can hand its prefix on.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil((async () => {
  const scope = self.registration.scope;
  const names = await caches.keys();
  const prefixes = new Set(), shared = new Set();
  for (const name of names) {
    const c = await caches.open(name), keys = await c.keys();
    const prefix = name.split('-atlas-')[0];
    const mine = keys.filter(k => k.url.startsWith(scope));
    if (name.includes('-atlas-shell')) {
      if (mine.length) prefixes.add(prefix);
      if (keys.length > mine.length) shared.add(prefix);
    }
    await Promise.all(mine.map(k => c.delete(k)));
  }
  for (const name of names) {
    const prefix = name.split('-atlas-')[0];
    if (prefixes.has(prefix) && !shared.has(prefix)) await caches.delete(name);
  }
  await self.registration.unregister();
  for (const c of await self.clients.matchAll({ type: 'window' })) c.navigate(c.url).catch(() => {});
})()));
