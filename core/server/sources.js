// The one cache for what the data files' makers ask the sources (core/server/index.js): each answer is
// kept under a key naming what was asked (coordinates, an office, a center and day, a region), so every
// file, point and region that needs the same thing shares one request:
//   om-fast:<lat>,<lon>,<m>       NBM (hourly upstream), asked with each forecast file
//   om-global:<lat>,<lon>,<m>     ECMWF, GFS and GEM, every freshness.globalModelsH
//   om-ens:<lat>,<lon>,<m>        the ensembles, every freshness.ensemblesH
//   snotel:<region path>          the readings of every SNOTEL station a region's points use, in one request
//   nws-alerts:<zones>            a region's NWS alerts, in one request for all its points' zones
//   nws-afd:<office>              an NWS office's forecast discussion, shared by every point it covers
//   avy-layer:<center>:<day>      an avalanche center's map layer (past days don't change: kept long)
//   avy-products:<centers>:<day>  the centers' forecasts ending that day
//   report:<resort>               the resort's own snow report (snow-reports/), at most hourly
//
// An answer is kept in this Lambda instance's memory and in env.sources (the domain's data bucket,
// cache/_domain/sources/, so other instances and regions find it too). Callers asking the same key at
// the same moment wait for one request. When a request fails, the kept answer stands in for up to
// keepH. Open-Meteo requests count against the domain's daily ceiling by their weight (files.js).
//
// env.sources: get(key, 'json') -> { at, data } | null, put(key, text): a store like env.store
const MEMO = (globalThis.__skiAtlasSources ||= new Map());
const H = 3600e3;
const MAX_MEMO = 2000;

/**
 * The source's answer for `key`, asked at most every `hours`.
 * @param {any} env
 * @param {string} key
 * @param {{ hours: number, keepH?: number, weight?: number }} opts
 * @param {() => Promise<any>} fetchIt
 */
export async function source(env, key, { hours, keepH = 12, weight = 0 }, fetchIt) {
  const now = Date.now();
  const hit = MEMO.get(key);
  if (hit?.kept && now - hit.kept.at < hours * H) return hit.kept.data;
  if (hit?.asking) return hit.asking;
  const asking = (async () => {
    let kept = hit?.kept || null;
    if (env.sources) {
      const stored = await env.sources.get(key, 'json').catch(() => null);
      if (stored && (!kept || stored.at > kept.at)) kept = stored;
    }
    if (kept && Date.now() - kept.at < hours * H) return keep(key, kept);
    try {
      const data = await fetchIt();
      if (weight) await env.budget?.spend(weight);
      const fresh = { at: Date.now(), data };
      await env.sources?.put(key, JSON.stringify(fresh)).catch(e => console.log(`source ${key}: not stored (${e.message || e})`));
      return keep(key, fresh);
    } catch (e) {
      if (kept && Date.now() - kept.at < keepH * H) { keep(key, kept); return kept.data; }
      MEMO.delete(key);
      throw e;
    }
  })();
  MEMO.set(key, { kept: hit?.kept, asking });
  return asking;
}

function keep(key, kept) {
  MEMO.set(key, { kept });
  if (MEMO.size > MAX_MEMO) for (const k of MEMO.keys()) { MEMO.delete(k); if (MEMO.size <= MAX_MEMO) break; }
  return kept.data;
}

