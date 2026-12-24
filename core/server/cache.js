// Response cache for the API server: answers kept in memory for their Cache-Control max-age (at most a
// day), up to ~64 MB, oldest dropped first. Each Lambda instance has its own; CloudFront in front also
// caches by the same Cache-Control, so most repeat requests never reach the Lambda at all.
const MAX_BYTES = 64 * 2 ** 20;
const entries = new Map();
let bytes = 0;
const keyOf = req => typeof req === 'string' ? req : req.url;

export const cache = {
  async match(req) {
    const k = keyOf(req), e = entries.get(k);
    if (!e) return undefined;
    if (e.exp < Date.now()) { entries.delete(k); bytes -= e.body.byteLength; return undefined; }
    return new Response(e.body, { status: e.status, headers: e.headers });
  },
  async put(req, res) {
    const cc = res.headers.get('cache-control') || '';
    const age = +(cc.match(/max-age=(\d+)/)?.[1] || 0);
    if (!age || /no-store|private/.test(cc)) return;
    const k = keyOf(req), body = new Uint8Array(await res.arrayBuffer());
    const old = entries.get(k);
    if (old) { entries.delete(k); bytes -= old.body.byteLength; }
    entries.set(k, { body, status: res.status, headers: [...res.headers], exp: Date.now() + Math.min(age, 86400) * 1000 });
    bytes += body.byteLength;
    for (const [ok, e] of entries) {   // oldest first
      if (bytes <= MAX_BYTES) break;
      entries.delete(ok); bytes -= e.body.byteLength;
    }
  },
};

// One answer shared by every region's module in this instance (each region's server is its own bundle, so
// module-level state isn't shared): `make()` runs once per `key` per `ms`, and callers arriving while it
// runs wait for the same answer. For requests several regions or points make alike: an avalanche center's
// map layer, an NWS office's forecast discussion. A failure isn't kept.
const SHARED = (globalThis.__skiAtlasShared ||= new Map());
export function shared(key, ms, make) {
  const hit = SHARED.get(key);
  if (hit && hit.exp > Date.now()) return hit.value;
  const value = make();
  SHARED.set(key, { value, exp: Date.now() + ms });
  value.catch(() => { if (SHARED.get(key)?.value === value) SHARED.delete(key); });
  for (const [k, e] of SHARED) if (e.exp < Date.now()) SHARED.delete(k);
  return value;
}
