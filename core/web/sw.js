// Offline shell: the app's own pages and scripts are kept in a cache made for each deploy and served
// straight from it, so the app opens at once, even with one bar, instead of asking the network first.
// server/index.js adds the deploy's version to CACHE when it serves this file, so a deploy installs
// the new files as one set, and the next page (or a page opened seconds before) switches to it.
// /api and /fc (live forecasts and avalanche data) are never cached here; the pages keep their own last copy.
// Map tiles and map fonts go in a second cache, cache-first, so a tour viewed (or saved with "Save
// this tour's map") at home still draws with no signal on the skin track. The app's own terrain-class
// tiles (/tiles/) go in a third, kept across deploys too (in the shell cache a deploy wiped them):
// bump TERRAIN when core/tools/terrain.py rebuilds them, so phones drop the old ones.
// The build fills in the cache prefix (region.config.ts cachePrefix) and FILES (vite-plugin.ts shellList):
// shell, saved at install (every page, script, style and data file), and onUse, saved once a page asks for
// it (images, logos, the streams layer), each with a hash of its contents. A new deploy's copy takes every
// file whose hash hasn't changed from the last copy, so it downloads only what the deploy changed. When
// that's more than a few files (always, the first time), they come from FILES.pack, the whole shell in one
// gzipped file (vite-plugin.ts writePack): one request instead of about 70, each counting against the
// CloudFront plan's allowance. Should the pack fail, each file is fetched on its own.
const CACHE = '__CACHE_PREFIX__-atlas-shell-v1';
const TILES = '__CACHE_PREFIX__-atlas-tiles-v1';
const TERRAIN = '__CACHE_PREFIX__-atlas-terrain-v1';
const TILE_MAX = 12000;          // entries kept; the oldest go first past this
const FILES = __FILES__;
// the hashes of the files a copy holds, kept in the copy itself
const HASHES = '__hashes__';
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

// The last deploy's copy, and the hashes of what it holds (none before hashes were kept)
async function lastCopy() {
  const name = (await caches.keys()).filter(k => k.startsWith('__CACHE_PREFIX__-atlas-shell-') && k !== CACHE).pop();
  if (!name) return null;
  const c = await caches.open(name);
  const hashes = await c.match(HASHES).then(r => r ? r.json() : {}).catch(() => ({}));
  return { c, hashes };
}
// The last copy's file, if it holds the same contents
async function carried(last, path, hash) {
  return last && last.hashes[path] === hash ? last.c.match(path) : undefined;
}
// A pack's files by path: [length][JSON list of [path, type, offset, length]][the files]
function readPack(buf) {
  const n = new DataView(buf).getUint32(0);
  const list = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 4, n)));
  return new Map(list.map(([path, type, at, len]) => [path, { type, bytes: buf.slice(4 + n + at, 4 + n + at + len) }]));
}
async function shellPack() {
  const r = await fetch(FILES.pack);
  if (!r.ok) throw new Error(`${FILES.pack}: ${r.status}`);
  return readPack(await new Response(r.body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());
}
// a page is in the pack under its .html name, and kept under its short address too
const packName = path => path === './' ? 'index.html' : /^[^./]+$/.test(path) ? `${path}.html` : path;
// what CloudFront adds to every file (domain-site.ts, the managed security-headers policy)
const SECURITY = { 'strict-transport-security': 'max-age=31536000', 'x-content-type-options': 'nosniff', 'x-frame-options': 'SAMEORIGIN', 'referrer-policy': 'strict-origin-when-cross-origin' };
const fromPack = f => new Response(f.bytes, { headers: { 'content-type': f.type, ...SECURITY } });

self.addEventListener('install', e => e.waitUntil((async () => {
  const c = await caches.open(CACHE), last = await lastCopy();
  const need = [];
  await Promise.all(Object.entries(FILES.shell).map(async ([path, hash]) => {
    const kept = await carried(last, path, hash);
    if (kept) return c.put(path, kept);
    need.push(path);
  }));
  // a page's two addresses are one file: fetched once, kept under both
  const files = new Map();
  for (const path of need) files.set(packName(path), [...(files.get(packName(path)) || []), path]);
  const pack = files.size > 3 && FILES.pack ? await shellPack().catch(() => null) : null;
  await Promise.all([...files].map(async ([name, paths]) => {
    const f = pack?.get(name);
    const r = f ? fromPack(f) : await plain(await fetch(paths[0], { cache: 'no-cache' }));
    if (!r.ok) throw new Error(`${paths[0]}: ${r.status}`);
    await Promise.all(paths.map((path, i) => c.put(path, i < paths.length - 1 ? r.clone() : r)));
  }));
  await Promise.all(Object.entries(FILES.onUse).map(async ([path, hash]) => {
    const kept = await carried(last, path, hash);
    if (kept) await c.put(path, kept);
  }));
  await c.put(HASHES, new Response(JSON.stringify({ ...FILES.shell, ...FILES.onUse }), { headers: { 'content-type': 'application/json' } }));
  await self.skipWaiting();
})()));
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
