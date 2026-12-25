// Offline shell: the app's own pages and scripts are kept in a cache made for each deploy and served
// straight from it, so the app opens at once, even with one bar, instead of asking the network first.
// server/index.js adds the deploy's version to CACHE when it serves this file, so a deploy installs
// the new files as one set, and the next page (or a page opened seconds before) switches to it.
// /api and /fc (live forecasts and avalanche data) are never cached here; the pages keep their own last copy.
// Map tiles and map fonts go in a second cache, cache-first, so a tour viewed (or saved with "Save
// this tour's map") at home still draws with no signal on the skin track. The app's own terrain-class
// tiles (/tiles/) go in a third, kept across deploys too (in the shell cache a deploy wiped them):
// bump TERRAIN when core/tools/terrain.py rebuilds them, so phones drop the old ones.
// The build fills in the cache prefix (region.config.ts cachePrefix) and SHELL: every page and every file
// the build wrote except the terrain tiles, map tiles and logos, which are cached as they're used.
const CACHE = '__CACHE_PREFIX__-atlas-shell-v1';
const TILES = '__CACHE_PREFIX__-atlas-tiles-v1';
const TERRAIN = '__CACHE_PREFIX__-atlas-terrain-v1';
const TILE_MAX = 12000;          // entries kept; the oldest go first past this
const SHELL = __SHELL__;
// The region's own path (/colorado/north/, where this file lives): the atlas's other sites share the domain
const BASE = new URL('./', location.href).pathname;
const isTile = u => u.hostname === 'basemap.nationalmap.gov'
  || (u.hostname === 's3.amazonaws.com' && u.pathname.startsWith('/elevation-tiles-prod/'))
  || (u.origin === location.origin && u.pathname.startsWith(`${BASE}photo/`));   // the aerial photo (server/index.js)
const isTerrain = u => u.origin === location.origin && u.pathname.startsWith(`${BASE}tiles/`);

// The site answers a page's .html address with a redirect to its short one (/resorts.html -> /resorts),
// and Safari won't show a page a service worker hands it with a redirect inside ("Response served by
// service worker has redirections"), so the cache keeps a plain copy without it
const bare = async r => new Response(await r.blob(), { status: r.status, statusText: r.statusText, headers: r.headers });
const plain = r => r.redirected ? bare(r) : r;

self.addEventListener('install', e => e.waitUntil(caches.open(CACHE).then(c => Promise.all(SHELL.map(async path => {
  const r = await fetch(path, { cache: 'no-cache' });
  if (!r.ok) throw new Error(`${path}: ${r.status}`);
  await c.put(path, await plain(r));
}))).then(() => self.skipWaiting())));
// drops this region's older caches only: every region shares the domain, and with it the cache storage
self.addEventListener('activate', e => e.waitUntil(
  caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith('__CACHE_PREFIX__-atlas-') && k !== CACHE && k !== TILES && k !== TERRAIN).map(k => caches.delete(k)))).then(() => self.clients.claim())));

let puts = 0;
async function trim(c) {
  const keys = await c.keys();
  if (keys.length > TILE_MAX) await Promise.all(keys.slice(0, keys.length - TILE_MAX + 1000).map(k => c.delete(k)));
}
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET') return;
  const u = new URL(e.request.url);
  const tiles = isTile(u) ? TILES : isTerrain(u) ? TERRAIN : null;
  if (tiles) {
    e.respondWith(caches.open(tiles).then(async c => {
      const hit = await c.match(e.request);
      if (hit) return hit;
      const r = await fetch(e.request);
      if (r.ok) { await c.put(e.request, r.clone()); if (tiles === TILES && ++puts % 300 === 0) trim(c); }
      return r;
    }));
    return;
  }
  if (u.origin !== location.origin || !u.pathname.startsWith(BASE) || u.pathname.startsWith(`${BASE}api/`) || u.pathname.startsWith(`${BASE}fc/`)) return;
  // A page's address can carry ?r=<resort id>, so pages match their cached copy without it; a page is
  // handed over as a fresh response so the address bar keeps the address asked for
  const nav = e.request.mode === 'navigate';
  e.respondWith((async () => {
    const c = await caches.open(CACHE);
    const hit = await c.match(e.request, { ignoreSearch: nav });
    if (hit) return nav ? bare(hit) : hit;
    // Not saved yet (a logo, a terrain tile): from the network, kept for next time
    try {
      const r = await fetch(e.request);
      if (r.ok) await c.put(e.request, await plain(r.clone())).catch(() => {});
      return r;
    } catch {
      return Response.error();
    }
  })());
});
