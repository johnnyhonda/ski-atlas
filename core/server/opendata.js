// The open-data reader (docs/plan-replace-open-meteo.md, Design 3 and 3a). The ingest (the ski-atlas-opendata
// repo, its own stack) writes, under cache/_domain/models/ in the data bucket:
//   <model>/latest.json            its newest run: { format, model, run, modified, start, hours, files: {region:
//                                  key}, missing, ingested }, and for a model read from several of the bucket's
//                                  domains (GFS, GEM) each one's run: domains { folder: run }; the ensembles
//                                  also list their last few builds (previous: [{ run, modified, start, hours,
//                                  files }]), for the parity check when Open-Meteo is runs behind
//   <model>/<run>-<modified>/<region>.json
//                                  each of the region's points: its hourly values as Open-Meteo's API gives
//                                  them in Ski Atlas's units, from `start` (UTC epoch seconds)
// This turns a point's values into the reply Open-Meteo would have given to the same request, so nothing
// downstream (joinModels, build, the pages) knows the difference; checks a file before it's served; and
// compares the two for the nightly parity check. Ski Atlas never depends on the ingest: with every part of
// domain.config.ts forecastSource on "open-meteo", nothing here runs (env.openData is absent).
//
// env.openData (lambda-handler.mjs): json(key) -> a file under cache/_domain/models/ or null, start(model,
// { wait }) -> starts the ingest (at most every few minutes unless waited for)

/** The part of forecastSource each ingest model serves */
export const OPEN_DATA_MODELS = { nbm: 'ncep_nbm_conus', ecmwf: 'ecmwf_ifs025', gfs: 'gfs_global', gem: 'gem_seamless' };
/** The ensembles (forecastSource.ensembles, forecastQuery('ensemble')): both from the ingest or neither. The
 *  ingest builds them on its own schedule (ski-atlas-opendata ingest/ensembles.py): never started from here. */
export const ENSEMBLE_MODELS = /** @type {const} */ (['ecmwf_ifs025_ensemble', 'ncep_gefs025']);
/** The parts asked of Open-Meteo in one request, the global models (forecastQuery('global')) */
export const GLOBAL_PARTS = /** @type {const} */ (['ecmwf', 'gfs', 'gem']);
/** The file format this reader knows */
export const FORMAT = 1;
// A run is fresh while it's at most this old (hours): the model's cycle plus its usual delay upstream (ECMWF
// and GFS every 6 h, about 7 h and 5 h late; GEM's run is its global domain's, every 12 h, about 5 h late; the
// ensembles every 6 h, complete in the agencies' buckets about 8 h (ECMWF) and 6 h (GEFS) after the run)
const FRESH_H = { ncep_nbm_conus: 3, ecmwf_ifs025: 14, gfs_global: 13, gem_seamless: 18, ecmwf_ifs025_ensemble: 15, ncep_gefs025: 13 };
// A run being served is checked for a newer one this often (the ingest skips a run it has)
const RECHECK_S = 1800;
const H = 3600e3;

/** The zone's offset from UTC at `at` (ms), in seconds */
export function offsetSeconds(tz, at) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
  }).formatToParts(new Date(at)).map(p => [p.type, p.value]));
  const local = Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour, +parts.minute, +parts.second);
  return Math.round((local - Math.floor(at / 1000) * 1000) / 1000);
}

// Open-Meteo's name for a fixed offset: GMT-7, GMT+5:30, GMT
function offsetName(off) {
  if (!off) return 'GMT';
  const a = Math.abs(off), h = Math.floor(a / 3600), m = Math.floor((a % 3600) / 60);
  return `GMT${off < 0 ? '-' : '+'}${h}${m ? `:${String(m).padStart(2, '0')}` : ''}`;
}

/**
 * The reply Open-Meteo gives for one model at a point, from the ingest's file: hours from local midnight a day
 * back (past_days 1) for 17 days (forecast_days 16), in the zone's offset now, one offset for the whole reply
 * as the API does (docs/mathematics.md, 3); a variable the file doesn't have is null throughout, with unit
 * "undefined", as the API gives NBM's missing fields.
 * @param {any} file a region file
 * @param {string} id the point's id
 * @param {{ vars: string[], tz: string, elevM: number, now?: number, pastDays?: number, forecastDays?: number }} q
 */
export function replyFor(file, id, { vars, tz, elevM, now = Date.now(), pastDays = 1, forecastDays = 16 }) {
  const p = file.points[id];
  const off = offsetSeconds(tz, now);
  const localNow = Math.floor(now / 1000) + off;
  const startLocal = (Math.floor(localNow / 86400) - pastDays) * 86400;
  const n = 24 * (pastDays + forecastDays);
  const time = Array.from({ length: n }, (_, i) => new Date((startLocal + i * 3600) * 1000).toISOString().slice(0, 16));
  /** @type {Record<string, any>} */
  const hourly = { time };
  /** @type {Record<string, string>} */
  const units = { time: 'iso8601' };
  const first = (startLocal - off - file.start) / 3600;
  for (const v of vars) {
    const values = p.hourly[v];
    hourly[v] = time.map((_, i) => {
      const k = first + i;
      return values && k >= 0 && k < values.length ? values[k] ?? null : null;
    });
    units[v] = file.units[v] ?? 'undefined';
  }
  return {
    latitude: p.latitude, longitude: p.longitude, generationtime_ms: 0, utc_offset_seconds: off, timezone: tz,
    timezone_abbreviation: offsetName(off), elevation: elevM, hourly_units: units, hourly,
  };
}

/**
 * A one-model reply with each variable named <variable>_<model>, as Open-Meteo names them when several models
 * are asked at once (the global models' request), so joinModels puts it in place of Open-Meteo's columns
 * @param {any} reply
 * @param {string} model
 */
export function named(reply, model) {
  const rename = (/** @type {Record<string, any>} */ o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k === 'time' ? k : `${k}_${model}`, v]));
  return { ...reply, hourly: rename(reply.hourly), hourly_units: rename(reply.hourly_units) };
}

/** One model's columns of a reply for several (the reverse of named), for comparing model by model */
export function modelOf(reply, model, vars) {
  /** @type {Record<string, any>} */
  const hourly = { time: reply.hourly.time };
  for (const v of vars) hourly[v] = reply.hourly[`${v}_${model}`] ?? reply.hourly[v] ?? null;
  return { ...reply, hourly };
}

/**
 * Why a file can't be served for this point now, or null when it can: the format, the run's age, the point,
 * and the reply's window inside the file.
 */
export function unfit(latest, file, id, now = Date.now()) {
  if (!latest || !file) return 'no run';
  if (latest.format !== FORMAT || file.format !== FORMAT) return 'unknown format';
  if (now - latest.run * 1000 > (FRESH_H[latest.model] ?? 6) * H) return 'stale run';
  const p = file.points?.[id];
  if (!p) return 'point missing';
  // the window starts at most two days back; the file must reach that far and hold the run's hours
  if (file.start * 1000 > now - 48 * H) return 'window not covered';
  const pr = p.hourly?.precipitation;
  if (!Array.isArray(pr) || pr.length !== file.hours || !pr.some(v => v != null)) return 'bad values';
  return null;
}

/**
 * Open-Meteo's reply against ours, hour by hour for every variable: { values, identical, nullMismatch,
 * worst: [up to 5 differences] }. Values are compared as the JSON reader gets them.
 */
export function compareReplies(api, ours, vars) {
  const at = new Map(ours.hourly.time.map((t, i) => [t, i]));
  const out = { values: 0, identical: 0, nullMismatch: 0, missingHours: 0, worst: /** @type {any[]} */ ([]) };
  api.hourly.time.forEach((t, i) => {
    const j = at.get(t);
    if (j == null) { out.missingHours++; return; }
    for (const v of vars) {
      const a = api.hourly[v]?.[i] ?? null, o = ours.hourly[v]?.[j] ?? null;
      if (a == null || o == null) {
        if ((a == null) !== (o == null)) { out.nullMismatch++; out.worst.push({ t, v, api: a, ours: o }); }
        continue;
      }
      out.values++;
      if (a === o) out.identical++;
      else out.worst.push({ t, v, api: a, ours: o, diff: Math.abs(a - o) });
    }
  });
  out.worst = out.worst.sort((x, y) => (y.diff ?? Infinity) - (x.diff ?? Infinity)).slice(0, 5);
  return out;
}

/**
 * A reply with other replies' columns put in place of its own, hour by hour (the same hours, for the same request)
 * @param {any} base
 * @param {any[]} parts
 */
export function overlay(base, parts) {
  const at = new Map(base.hourly.time.map((/** @type {string} */ t, /** @type {number} */ i) => [t, i]));
  /** @type {Record<string, any>} */
  const hourly = { ...base.hourly };
  /** @type {Record<string, any>} */
  const units = { ...base.hourly_units };
  for (const p of parts) {
    const rows = p.hourly.time.map((/** @type {string} */ t) => at.get(t));
    for (const [k, v] of Object.entries(p.hourly)) {
      if (k === 'time') continue;
      const col = base.hourly.time.map(() => /** @type {any} */ (null));
      rows.forEach((/** @type {number | undefined} */ j, /** @type {number} */ i) => { if (j != null) col[j] = v[i]; });
      hourly[k] = col;
      units[k] = p.hourly_units?.[k];
    }
  }
  return { ...base, hourly, hourly_units: units };
}

// Files of one run never change: kept in this instance's memory, as is latest.json for a minute
const MEMO = (globalThis.__skiAtlasOpenData ||= new Map());
const LATEST_MS = 60e3;
async function cached(key, ms, read) {
  const hit = MEMO.get(key);
  if (hit && (ms == null || Date.now() - hit.at < ms)) return hit.value;
  const value = await read();
  if (MEMO.size > 50) MEMO.clear();
  MEMO.set(key, { at: Date.now(), value });
  return value;
}

/** The model's latest.json and this region's file of that run (either null) */
export async function regionRun(env, model, region) {
  const latest = await cached(`${model}/latest`, LATEST_MS, () => env.openData.json(`${model}/latest.json`));
  const key = latest?.files?.[region];
  const file = key ? await cached(key, null, () => env.openData.json(key)) : null;
  return { latest, file };
}

/**
 * The build of a given run (latest.json's own or one it lists in previous) and this region's file of it, as
 * regionRun gives them ({ latest: that build, file }); latest null when the ingest has none of that run
 */
export async function regionRunOf(env, model, region, run) {
  return regionBuildWhere(env, model, region, b => b.run === run);
}

/**
 * The newest build (latest.json's own, then those it lists in previous) that `match` accepts, and this region's
 * file of it, as regionRunOf gives them. A build's domains: { <bucket path>: run } (latest.domains, or the model's
 * own run for a model read from one domain).
 */
export const domainsOf = (/** @type {any} */ build, /** @type {string} */ model) => build.domains ?? { [model]: build.run };
export async function regionBuildWhere(env, model, region, /** @type {(b: any) => boolean} */ match) {
  const latest = await cached(`${model}/latest`, LATEST_MS, () => env.openData.json(`${model}/latest.json`));
  const build = latest ? [latest, ...(latest.previous || [])].find(match) : null;
  if (!build) return { latest: null, file: null, newest: latest?.run ?? null };
  const key = build.files?.[region];
  const file = key ? await cached(key, null, () => env.openData.json(key)) : null;
  return { latest: { format: latest.format, model, ...build }, file };
}

/** A reply's variables for every series in the file (the ensembles' members), in the file's order */
export const fileVars = (/** @type {any} */ file) => Object.keys(file.units || {});

/**
 * Our reply for a point, or why not (a fallback to Open-Meteo, counted): { reply } or { reason }. A stale or
 * missing run, or a point the run doesn't have yet (new at a release), starts the ingest in the background.
 * @param {any} env
 * @param {string} model
 * @param {string} region e.g. "colorado/north"
 * @param {{ id: string, tz: string, elevM: number }} pt
 * @param {string[] | null} vars null: every series in the file (the ensembles' members)
 * @param {{ pastDays?: number, forecastDays?: number }} [window] the reply's days, as replyFor (default 1 and 16)
 */
export async function openDataReply(env, model, region, pt, vars, window = {}) {
  let reason;
  try {
    const { latest, file } = await regionRun(env, model, region);
    reason = unfit(latest, file, pt.id);
    if (!reason) {
      // a newer run may be out: the ingest looks (started at most every few minutes, in the background)
      if (Date.now() / 1000 - (latest.ingested ?? 0) > RECHECK_S) await env.openData.start(model).catch(e => console.log(`open data: start ${model}: ${e.message || e}`));
      return { reply: replyFor(file, pt.id, { vars: vars ?? fileVars(file), tz: pt.tz, elevM: pt.elevM, ...window }) };
    }
    if (reason === 'no run' || reason === 'stale run' || reason === 'point missing') await env.openData.start(model).catch(e => console.log(`open data: start ${model}: ${e.message || e}`));
  } catch (e) {
    reason = `failed: ${e.message || e}`;
  }
  await countFallback(env, model, reason.startsWith('failed') ? 'failed' : reason);
  return { reason };
}

/** The past forecasts' model (ski-atlas-opendata ingest/previous.py), for the temperature correction */
export const PREVIOUS_MODEL = 'previous_temperature';
// made by the nightly job just before; a day's grace for a failed night
const PREVIOUS_FRESH_S = 30 * 3600;

/**
 * Our past forecasts at a station as Open-Meteo's Previous Runs API replies (timezone GMT, °F) to Ski Atlas's own
 * request: { hourly: { time, temperature_2m_previous_dayN_<model> } } for the dates start..end, or { reason }.
 * @param {any} env
 * @param {string} id the station's id in the points list (station:<triplet>)
 * @param {string} start first date (YYYY-MM-DD, GMT)
 * @param {string} end last date
 * @param {{ models: string[], leads: number[] }} want
 */
export async function previousReply(env, id, start, end, { models, leads }) {
  const latest = await env.openData.json(`${PREVIOUS_MODEL}/latest.json`);
  if (!latest || latest.format !== FORMAT) return { reason: 'no run' };
  if (Date.now() / 1000 - latest.modified > PREVIOUS_FRESH_S) return { reason: 'stale run' };
  const file = await env.openData.json(latest.files.all);
  const st = file?.stations?.[id];
  if (!st) return { reason: 'point missing' };
  const from = Date.parse(`${start}T00:00Z`) / 1000, to = Date.parse(`${end}T23:00Z`) / 1000;
  if (from < file.start || to > file.start + (file.hours - 1) * 3600) return { reason: 'window not covered' };
  const n = (to - from) / 3600 + 1, k0 = (from - file.start) / 3600;
  /** @type {Record<string, any>} */
  const hourly = { time: Array.from({ length: n }, (_, i) => new Date((from + i * 3600) * 1000).toISOString().slice(0, 16)) };
  for (const m of models) for (const d of leads) {
    const key = `temperature_2m_previous_day${d}_${m}`;
    const v = st[key];
    if (!v) return { reason: `no ${key}` };
    hourly[key] = v.slice(k0, k0 + n);
  }
  return { hourly };
}

// Fallbacks per day and model, by reason, for the usage page (an approximate count: concurrent writers can
// lose one now and then)
export async function countFallback(env, model, reason) {
  try {
    const key = `opendata/fallbacks/${new Date().toISOString().slice(0, 10)}`;
    const c = (await env.cache.get(key, 'json')) || {};
    const m = (c[model] ||= {});
    m[reason] = (m[reason] || 0) + 1;
    await env.cache.put(key, JSON.stringify(c));
  } catch (e) { console.log(`open data: fallback not counted (${e.message || e})`); }
}
