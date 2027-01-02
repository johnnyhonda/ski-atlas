// The atlas's API server. It answers /api/*, /fc/* (data files), /photo/* and /sw.js (core/infra/lambda-handler.mjs runs it in a
// Lambda behind CloudFront; core/infra/dev.ts runs it locally), and every morning saves the primary
// resort's (region.config.ts forecast.primary) forecast and what actually happened so /scorecard can show how accurate it has been.
//
// env, supplied by the caller:
//   store    the region's small key-value store, its record (get(key, 'json'), put(key, value),
//            list({ prefix, cursor })): private objects in the domain's data bucket, or files locally
//   version  the deploy's version id (a hash of the site's files), stamped into sw.js
//   readSw   () => the text of sw.js (local dev only: deploys upload a stamped sw.js with the site)
//   photos   optional: get(key) -> bytes | null reads a saved aerial photo tile, put(key, bytes,
//            cacheControl) keeps one for good (the data bucket's photo/); absent locally
//   cache    like store, for answers that can always be remade (a past day's avalanche answers)
//   files, claim, release, later, budget   the region's data files, made on request (core/server/files.js)
//   sources  the domain's copies of what the files' makers asked the sources (core/server/sources.js)
//
// Store keys:
//   snap:<date>  forecast made that morning: per-day water/snow (as the page shows it: corrected blend,
//                ensemble average from day 5 since 2026-11-13, `ensemble` false if it fell back; raw models),
//                the primary SNOTEL high/low (corrected and raw), and hourly raw wind for the next 8 days
//   obs:<date>   the primary SNOTEL: water, depth gain, and high/low from the hourly readings (the same
//                on-the-hour sampling as the forecast; SNOTEL's own daily TMAX runs ~1°F higher)
//   wind:<station>:<date>  ridgetop hourly wind and gust (mph) per WIND_STATIONS, kept because NWS only holds about a week
//   (wind entries are [mean speed, max gust, mean direction°]; direction added 2026-10-26)
//   corrections  { temperature: rolling 14-day bias at the primary SNOTEL, wind: factors learned from snap + wind },
//                read by the forecast page and by tomorrow's snapshot

import SITE from 'virtual:site';
import { calib, calibs, resortsCfg } from 'virtual:region-data';
import { ENSEMBLES, FILE_VERSION, HOURLY_VARS, MODELS, OM_WEIGHT, POINT, PRIMARY, STATION, TZ, addDays, build, compact, dateOf, forecastQuery, getForecast, getJSON, joinModels, localKey, omQuery, pointOf, rollingTempBias } from '../forecast/forecast-data.js';
import { cache } from './cache.js';
import { freshText, refreshAll, refreshFile, serveFile } from './files.js';
import { source } from './sources.js';
import { ENSEMBLE_MODELS, GLOBAL_PARTS, OPEN_DATA_MODELS, PREVIOUS_MODEL, compareReplies, countFallback, fileVars, modelOf, named, openDataReply, overlay, previousReply, domainsOf, regionBuildWhere, regionRun, regionRunOf, replyFor } from './opendata.js';
import { REPORTS, readReport } from './snow-reports/index.js';

const LEADS = [1, 2, 3, 4, 5, 6, 7];
// Ridgetop wind stations, saved nightly (region.config.ts windStations, each with its reasons); the first
// is the primary resort's, used for its wind correction
const WIND_STATIONS = SITE.region.forecast.windStations;
const WIND_STATION = WIND_STATIONS[0];
const WIND_MIN_DAYS = 14;       // matched days before the wind correction switches on
const KMH_TO_MPH = 0.621371;
// A point's wind is its nearest station's, if that's within this distance (Colorado's farthest, Beaver Creek
// from KCCU, is 36 km; Wyoming's White Pine, Pine Creek and Snowy Range points have none within 80 km)
const WIND_MAX_KM = 50;
const kmBetween = (st, lat, lon) => {
  const r = Math.PI / 180, a = Math.sin((st.lat - lat) * r / 2) ** 2 + Math.cos(lat * r) * Math.cos(st.lat * r) * Math.sin((st.lon - lon) * r / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(a));
};

const json = (body, maxAge = 0) => new Response(JSON.stringify(body), {
  headers: { 'content-type': 'application/json', 'cache-control': maxAge ? `public, max-age=${maxAge}` : 'no-store' },
});
const round = (v, d = 2) => v == null ? null : Math.round(v * 10 ** d) / 10 ** d;
const mean = a => a.length ? a.reduce((s, v) => s + v, 0) / a.length : null;

// One HTTP request (GET), as a web Request; answers a web Response
export async function handle(request, env) {
  const url = new URL(request.url);
  if (url.pathname === '/sw.js') return stampedServiceWorker(env);
  // the scorecard is a data file (fc/scorecard.json, remade by the nightly job); this older name serves
  // the same file, for pages a browser still has from before 2026-12-24
  if (url.pathname === '/api/scorecard') return serveFile(env, FILES, 'scorecard');
  // Avalanche answers: today's come from the data files (avalanche.json, zones.json), so this route asks
  // avalanche.org nothing the files don't already; a past day (a saved tour's date) is looked up once,
  // ever, and kept (pastDay), since it never changes
  if (url.pathname === '/api/avalanche') {
    const lat = round(+url.searchParams.get('lat') || POINT.lat, 3), lon = round(+url.searchParams.get('lon') || POINT.lon, 3);
    // only the region's forecast points (what the pages ask for), so made-up coordinates can't each
    // run a lookup
    const id = POINT_ID.get(`${lat},${lon}`);
    if (!id) return json({ error: `Not one of this region's forecast points` }, 86400);
    const day = pastDay(url.searchParams.get('asOf'));
    if (!day) return dataJson(async () => (await fileBody(env, 'avalanche'))?.points?.[id]);
    return storedJson(env, `avy-day:${day}:${id}`, () => avalanche(env, day, lat, lon));
  }
  if (url.pathname === '/api/zones') {
    const day = pastDay(url.searchParams.get('day'));
    if (!day) return dataJson(() => fileBody(env, 'zones'));
    return storedJson(env, `zones-day:${day}`, () => avalancheZones(env, day));
  }
  const fc = url.pathname.match(/^\/fc\/([a-z0-9-]+)\.json$/)?.[1];
  if (fc) return serveFile(env, FILES, fc);
  if (url.pathname === '/api/corrections') return json((await env.store.get('corrections', 'json')) || {}, 1800);
  // canonical numbers only (no leading zeros), so each tile has one address and is fetched from USGS once
  const ph = url.pathname.match(/^\/photo\/([1-9]\d?)\/(0|[1-9]\d{0,6})\/(0|[1-9]\d{0,6})\.jpg$/);
  if (ph) return photoTile(request, env, +ph[1], +ph[2], +ph[3]);
  const resort = RESORTS[url.searchParams.get('r') || PRIMARY];
  if (url.pathname === '/api/widget') return cachedJson(request, '/api/widget', 1800, () => widgetData(env));
  if (url.pathname === '/api/camtimes' && resort) return cachedJson(request, `/api/camtimes?r=${resort.id}`, 300, () => camTimes(resort));
  if (url.pathname === '/api/video' && resort?.video) return cachedJson(request, `/api/video?r=${resort.id}`, 1800, () => latestVideos(resort.video));
  return notFound();
}

// Answers that don't depend on anything but the address are kept by CloudFront, errors included, so
// asking again (or a made-up address) doesn't reach the Lambda for a while
const notFound = () => new Response('Not found', { status: 404, headers: { 'content-type': 'text/plain', 'cache-control': 'public, max-age=3600' } });
// A source that failed is asked again a minute later at the soonest
const failed = e => json({ error: String(e?.message || e) }, 60);
// A past day within the last year (YYYY-MM-DD), else null (today)
function pastDay(asked) {
  const today = dateOf(localKey(new Date()));
  return asked && /^\d{4}-\d{2}-\d{2}$/.test(asked) && asked < today && asked >= addDays(today, -365) ? asked : null;
}
// Part of today's data files, kept at the edge as long as the files are fresh at most
async function dataJson(make) {
  try {
    const body = await make();
    return body ? json(body, 300) : json({ error: 'not available yet' }, 60);
  } catch (e) { return failed(e); }
}
// A past day's answer: made once, ever, and kept in the region's cache (it never changes), so however many
// addresses ask for it the source is asked once
async function storedJson(env, key, make) {
  try {
    let body = await env.cache.get(key, 'json');
    if (!body) { body = await make(); await env.cache.put(key, JSON.stringify(body)); }
    return json(body, 31536000);
  } catch (e) { return failed(e); }
}

// The offline copy (sw.js) serves the app's files from its own cache without asking the network, so
// each deploy must give that cache a new name: the deploy's version id goes on the end of CACHE.
// Phones see a changed sw.js, download the new files as one set, and switch to them.
async function stampedServiceWorker(env) {
  const id = (env.version || 'dev').slice(0, 8);
  const body = (await env.readSw()).replace(/const CACHE = '([^']+)'/, (m, name) => `const CACHE = '${name}-${id}'`);
  return new Response(body, { headers: { 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'no-cache' } });
}

// ---------- nightly ----------
// Its Open-Meteo requests (the snapshot's models, station temperature and ensembles; the temperature
// correction's Previous Runs), counted against the daily ceiling at the high end
const NIGHTLY_OM = 2 * OM_WEIGHT.det + 1 + OM_WEIGHT.ens;
export async function nightly(env) {
  const today = dateOf(localKey(new Date()));
  await env.budget?.spend(NIGHTLY_OM);
  const settle = async (name, p) => { try { report[name] = await p; } catch (e) { report[name] = `failed: ${e.message || e}`; } };
  /** @type {Record<string, any>} */
  const report = {};
  // The temperature correction is re-learned first so this morning's snapshot uses it
  await Promise.all([settle('temperature', learnTemp(env, today)), settle('observed', observed(env, today)), settle('wind', windObs(env))]);
  await settle('snapshot', snapshot(env, today));
  // the open-data parity checks: each part not on Open-Meteo, from the ingest against Open-Meteo, value for
  // value (opendata.js): NBM, then the global models (one request a point for all three), then the ensembles
  // (one request for the region's primary point)
  if (env.openData) {
    const on = /** @param {readonly string[]} parts */ parts => parts.filter(p => SOURCE_MODE[p] && SOURCE_MODE[p] !== 'open-meteo');
    if (on(['nbm']).length) await settle('parity', openDataParity(env, 'fast', on(['nbm']), today));
    if (on(GLOBAL_PARTS).length) await settle('parityGlobal', openDataParity(env, 'global', on(GLOBAL_PARTS), today));
    if (on(['ensembles']).length) await settle('parityEnsembles', openDataParity(env, 'ensemble', null, today));
  }
  await settle('corrections', learnWind(env));
  // last, from this morning's records: the scorecard file, so the page shows them as soon as they're saved
  await settle('scorecard', refreshFile(env, FILES, 'scorecard', { force: true }).then(r => r.text ? { kB: r.kB } : r));
  return report;
}

// ---------- data files ----------
// A region's data files, made when someone asks for one (core/server/files.js serveFile: each source is
// asked at most once per file per lifetime, and never for a file nobody looks at):
//   fc/<point>.json     the point's forecast, built just as its page builds it (forecast-data.js compact),
//                       with its alerts, discussion and SNOTEL readings
//   fc/points.json      every point's forecast file in one, for the Snowfall page: one request, not one a point
//   fc/avalanche.json   each point's avalanche rating, 8-day history and ridgetop wind (as /api/avalanche)
//   fc/zones.json       today's avalanche zones for the map (as /api/zones)
//   fc/scorecard.json   the primary resort's forecast accuracy, from the region's record (no source asked):
//                       remade by the nightly job, and lasting until just after the next one
// Pages read these first (forecast-data.js siteFile, avalanche.js, app.js) and ask a source themselves
// only when a file can't be had. A new kind of file is one more entry here. What the makers ask the
// sources is shared through sources.js, each answer asked as often as it changes upstream.
const F = SITE.freshness;
const H = 3600e3;
// Forecasts expire together, on the hour (every freshness.forecastH, counted from midnight UTC), as do
// the hourly things they're made from (NBM, alerts, the discussion): a region's points then all expire at
// once, so points.json is remade once an hour with every point fresh, rather than each time one point's
// own hour runs out. Nothing is asked more often than before: at most once per slot.
const SLOT = F.forecastH * H;
const slotEnd = at => (Math.floor(at / SLOT) + 1) * SLOT;
// a source's answer counts if it was asked since the slot began (at least the last minute's, so a request
// a moment before the slot turned isn't asked twice)
const sinceSlotH = () => Math.max((Date.now() % SLOT) / H, 1 / 60);
const KEEP_H = 12;          // a kept copy of a slow source stands in for a failed request this long

/** A region's files: name -> { hours, until?(body) -> when it expires sooner (ms), openMeteo (its most
 *  Open-Meteo weight, for the daily ceiling), make(env) -> the file's body } */
export const FILES = new Map([
  ...resortsCfg.resorts.map(r => [r.id, { hours: F.forecastH, until: body => slotEnd(Date.parse(body.at)), openMeteo: OM_WEIGHT.fast + OM_WEIGHT.global, make: env => forecastFile(env, r) }]),
  ['points', { hours: F.forecastH, until: body => slotEnd(Date.parse(body.at)), make: env => pointsFile(env) }],
  ['avalanche', { hours: F.avalancheH, until: body => avyUntil(body, Object.values(body.points || {}).map(p => p?.zone?.end)), make: env => avalancheFile(env) }],
  ['zones', { hours: F.avalancheH, until: body => avyUntil(body, (body.features || []).map(f => f.properties?.end)), make: env => avalancheZones(env, dateOf(localKey(new Date()))) }],
  ['scorecard', { hours: 25, until: body => afterNightly(Date.parse(body.at)), make: env => scorecard(env) }],
]);

// Just after the first nightly run (freshness.nightlyUtc) that starts after `at`: when a new scorecard file is out
const NIGHTLY_DONE_MS = 30 * 60e3;   // the nightly job takes a few minutes; this leaves it room
function afterNightly(at) {
  const [h, m] = F.nightlyUtc.split(':').map(Number);
  const day = new Date(at);
  let start = Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate(), h, m);
  if (start <= at) start += 864e5;   // made by (or after) today's run: the next is tomorrow's
  return start + NIGHTLY_DONE_MS;
}

// An avalanche file expires when the first forecast in it ends, so the next day's shows once it's out. A
// forecast that had already ended when the file was made (the next one wasn't out yet) is looked for
// again in half an hour.
const AVY_RETRY_H = 0.5;
const utcMs = s => typeof s === 'string' ? Date.parse(/Z$|[+-]\d\d:?\d\d$/.test(s) ? s : `${s}Z`) : NaN;   // their times are UTC, unmarked
function avyUntil(body, ends) {
  const at = Date.parse(body.at);
  const times = ends.map(utcMs).filter(Number.isFinite);
  if (times.some(t => t <= at && t > at - 24 * 3600e3)) return at + AVY_RETRY_H * 3600e3;
  const next = Math.min(...times.filter(t => t > at));
  return Number.isFinite(next) ? next : null;
}

// Every point's forecast file, each made first if it has expired (its own lock, so a point being made for
// its forecast page isn't made twice). A point that can't be had now is left out, and the page asks for
// its own file instead (forecast-data.js).
async function pointsFile(env) {
  const points = {};
  await Promise.all(resortsCfg.resorts.map(async r => {
    const text = await freshText(env, FILES, r.id).catch(e => { console.log(`points: ${r.id}: ${e.message || e}`); return null; });
    if (text) points[r.id] = JSON.parse(text);
  }));
  return { v: 1, points };
}

// Each point's avalanche answer, as /api/avalanche gives it, in one file the map and risk sheet read
async function avalancheFile(env) {
  const points = {};
  for (const r of resortsCfg.resorts) points[r.id] = await avalanche(env, null, round(r.point.lat, 3), round(r.point.lon, 3));
  return { v: 1, points };
}

async function forecastFile(env, r) {
  const pt = pointOf(r), where = `${pt.lat},${pt.lon},${pt.elevM}`;
  const office = r.nws.split('/')[0];
  // when Open-Meteo's forecast server fails, Previous Runs has the same latest run (forecast-data.js getForecast)
  const models = kind => upstream(`${OM_UP.forecast}?${forecastQuery(kind, pt)}`)
    .catch(e => upstream(`https://previous-runs-api.open-meteo.com/v1/forecast?${forecastQuery(kind, pt)}`).catch(() => { throw e; }))
    .then(reply => ({ reply, kind }));
  const jobs = {
    // NBM every time (hourly upstream), the global models every globalModelsH, joined as one reply. An old
    // copy stands in only as long as an old file would be shown (staleH).
    det: Promise.all([
      fastModels(env, r, pt, () => source(env, `om-fast:${where}`, { hours: sinceSlotH(), keepH: F.staleH, weight: OM_WEIGHT.fast }, () => models('fast'))),
      globalModels(env, r, pt, () => source(env, `om-global:${where}`, { hours: F.globalModelsH, keepH: F.staleH, weight: OM_WEIGHT.global }, () => models('global'))),
    ]).then(([fast, global]) => joinModels([fast, ...global])),
    ens: ensembleModels(env, r, pt, () => source(env, `om-ens:${where}`, { hours: F.ensemblesH, keepH: KEEP_H, weight: OM_WEIGHT.ens }, () => upstream(`${OM_UP.ensemble}?${forecastQuery('ensemble', pt)}`, 30000))),
    nws: nwsCopy('grid', r),
    alerts: alertsFor(env, r),
    // one discussion per NWS office, shared by its points
    afd: source(env, `nws-afd:${office}`, { hours: sinceSlotH(), keepH: KEEP_H }, () => nwsCopy('afd', r)),
    corrections: r.id === PRIMARY ? env.store.get('corrections', 'json').catch(() => null) : Promise.resolve(null),
    snotel: snotelFor(env, r),
    // the resort's own reported 24 h snowfall (snow-reports/), asked once an hour at most: a resort without
    // a usable source has none, and a failed read leaves it out of the file (the card shows nothing)
    ...(REPORTS[r.id]?.url ? { reported: reportFor(env, r) } : {}),
  };
  const names = Object.keys(jobs);
  const settled = await Promise.allSettled(Object.values(jobs));
  /** @type {Record<string, any>} */
  const data = { calib: calibs[r.id] || null };
  /** @type {Record<string, string>} */
  const errors = {};
  settled.forEach((x, i) => x.status === 'fulfilled' ? (data[names[i]] = x.value) : (errors[names[i]] = String(x.reason?.message || x.reason)));
  if (!data.corrections) { delete data.corrections; delete errors.corrections; }   // the primary point's only
  // a point still calibrating (SITE.uncalibrated) is the raw model blend, and the page says so: not an error
  const b = build({ data, errors });   // throws when the models are missing: the last file stays
  return { v: FILE_VERSION, errors, built: compact(b, data.det.timezone || pt.tz), alerts: data.alerts, afd: data.afd, snotel: data.snotel, ...(data.reported ? { reported: data.reported } : {}) };
}

// NBM for a forecast file: from the open-data ingest when domain.config.ts forecastSource.nbm is "open-data"
// (its reply shaped as Open-Meteo's), else, or whenever ours can't be served (opendata.js unfit, counted),
// Open-Meteo's as before
/** @type {Partial<import('../config.ts').ForecastSource>} */
const SOURCE_MODE = SITE.forecastSource || {};
async function fastModels(env, r, pt, openMeteo) {
  if (SOURCE_MODE.nbm !== 'open-data' || !env.openData) return openMeteo();
  const ours = await openDataReply(env, OPEN_DATA_MODELS.nbm, SITE.path.slice(1), { id: r.id, tz: pt.tz, elevM: pt.elevM }, HOURLY_VARS);
  return ours.reply ? { reply: ours.reply, kind: 'fast' } : openMeteo();
}

// The global models for a forecast file, as parts for joinModels: each of ECMWF, GFS and GEM whose
// domain.config.ts forecastSource is "open-data" from the ingest (named as Open-Meteo names it in a reply for
// several models), and Open-Meteo's reply unless every one of them could be served: ours come after it, so
// they take the place of its columns. A model that can't be served (opendata.js unfit) is counted and stays
// Open-Meteo's.
async function globalModels(env, r, pt, openMeteo) {
  const parts = env.openData ? GLOBAL_PARTS.filter(p => SOURCE_MODE[p] === 'open-data') : [];
  const ours = (await Promise.all(parts.map(async part => {
    const model = OPEN_DATA_MODELS[part];
    const o = await openDataReply(env, model, SITE.path.slice(1), { id: r.id, tz: pt.tz, elevM: pt.elevM }, HOURLY_VARS);
    return o.reply ? { reply: named(o.reply, model), kind: 'global' } : null;
  }))).filter(Boolean);
  return ours.length === GLOBAL_PARTS.length ? ours : [await openMeteo(), ...ours];
}

// The ensembles for a forecast file: both from the ingest when domain.config.ts forecastSource.ensembles is
// "open-data" (each named as Open-Meteo names it in a reply for both: <variable>[_memberNN]_<model>), else, or
// when either can't be served (opendata.js unfit, counted), Open-Meteo's reply for both, as before
async function ensembleModels(env, r, pt, openMeteo, window = {}) {
  if (SOURCE_MODE.ensembles !== 'open-data' || !env.openData) return openMeteo();
  const ours = await Promise.all(ENSEMBLE_MODELS.map(model =>
    openDataReply(env, model, SITE.path.slice(1), { id: r.id, tz: pt.tz, elevM: pt.elevM }, null, window).then(o => o.reply && named(o.reply, model))));
  if (!ours.every(Boolean)) return openMeteo();
  // replyFor gives both the same hours (one window, one offset)
  return { ...ours[0], hourly: Object.assign({}, ...ours.map(o => o.hourly)), hourly_units: Object.assign({}, ...ours.map(o => o.hourly_units)) };
}

// The nightly parity check for the parts asked in one request (forecastQuery kind 'fast': NBM; 'global': the
// global models switched on), after the ingest has run (lambda-handler.mjs nightly): each of the region's points
// is asked of Open-Meteo exactly as its forecast file asks, and each model compared value for value with the
// reply made from our file. A model is compared only when Open-Meteo is on the same run of each of its domains
// (the API's own meta.json, read before and after). Each model's day is kept in the region's cache,
// opendata/parity/<model>/<date>, for the usage page, also when skipped or failed. The ensembles (kind
// 'ensemble', parts null): only the region's primary point, its reply being 165 series; compared with the build
// of the run Open-Meteo serves (opendata.js regionRunOf), since Open-Meteo is often hours behind the agencies,
// and with the next run's build if there is one: Open-Meteo writes a new run a variable at a time and moves its
// meta.json last (2026-12-29: ECMWF's 12z temperature served, its precipitation still 06z, meta.json on 06z).
// Each variable, all its members, is taken from whichever build matches it best.
async function openDataParity(env, kind, parts, today) {
  const models = kind === 'ensemble' ? [...ENSEMBLE_MODELS] : parts.map(p => OPEN_DATA_MODELS[p]);
  const note = (model, r) => env.cache.put(`opendata/parity/${model}/${today}`, JSON.stringify({ model, at: new Date().toISOString(), ...r })).then(() => r);
  try {
    return await compareRun(env, kind, models, note);
  } catch (e) {
    await Promise.all(models.map(m => note(m, { failed: String(e.message || e) }).catch(() => {})));
    throw e;
  }
}
async function compareRun(env, kind, models, note) {
  const region = SITE.path.slice(1);
  const ens = kind === 'ensemble';
  const host = ens ? 'https://ensemble-api.open-meteo.com' : 'https://api.open-meteo.com';
  const runOf = async (/** @type {string} */ p) => (await upstream(`${host}/data/${p}/static/meta.json`)).last_run_initialisation_time;
  /** @type {Record<string, any>} */
  const out = {};
  // each model's run, and the run of each of the bucket's domains it's read from (an ensemble's is the model's)
  const runs = {};
  for (const model of models) {
    if (ens) {
      const want = await runOf(model);
      const { latest, file, newest } = await regionRunOf(env, model, region, want);
      if (!latest || !file) {
        out[model] = await note(model, newest == null ? { failed: `no ${model} run yet` } : { skipped: 'no build of the run Open-Meteo serves', api: want, ours: newest });
        continue;
      }
      const next = await regionRunOf(env, model, region, want + 6 * 3600);
      runs[model] = { latest, file, domains: { [model]: latest.run }, also: next.file ? [{ run: next.latest.run, file: next.file }] : [] };
      continue;
    }
    const { latest, file } = await regionRun(env, model, region);
    if (!latest || !file) { out[model] = await note(model, { failed: `no ${model} run yet` }); continue; }
    runs[model] = { latest, file, domains: domainsOf(latest, model) };
    // a model that lists its older builds (built from the agencies' own files, usually ahead of the API): the
    // build whose every domain is on the run Open-Meteo serves, as for the ensembles
    if (latest.previous) {
      const api = Object.fromEntries(await Promise.all(Object.keys(domainsOf(latest, model)).map(async p => [p, await runOf(p)])));
      const same = (/** @type {any} */ b) => Object.entries(domainsOf(b, model)).every(([p, run]) => api[p] === run);
      if (!same(latest)) {
        const older = await regionBuildWhere(env, model, region, same);
        if (older.latest && older.file) runs[model] = { latest: older.latest, file: older.file, domains: domainsOf(older.latest, model) };
      }
    }
  }
  const apiRuns = async () => {
    const paths = [...new Set(Object.values(runs).flatMap(r => Object.keys(r.domains)))];
    return Object.fromEntries(await Promise.all(paths.map(async p => [p, await runOf(p)])));
  };
  const sameRun = (api, r) => Object.entries(r.domains).every(([p, run]) => api[p] === run);
  const before = await apiRuns();
  for (const [model, r] of Object.entries(runs)) {
    if (sameRun(before, r)) continue;
    out[model] = await note(model, { skipped: 'Open-Meteo is on another run', api: before, ours: r.domains });
    delete runs[model];
  }
  if (!Object.keys(runs).length) return out;
  /** @type {Record<string, any>} */
  const points = Object.fromEntries(Object.keys(runs).map(m => [m, {}]));
  const zero = () => ({ values: 0, identical: 0, nullMismatch: 0, missingHours: 0 });
  /** @type {Record<string, any>} */
  const total = Object.fromEntries(Object.keys(runs).map(m => [m, zero()]));
  for (const r of ens ? resortsCfg.resorts.filter(x => x.id === PRIMARY) : resortsCfg.resorts) {
    const pt = pointOf(r);
    const api = await upstream(`${ens ? OM_UP.ensemble : OM_UP.forecast}?${forecastQuery(kind, pt)}`, ens ? 30000 : undefined);
    await env.budget?.spend(OM_WEIGHT[ens ? 'ens' : kind]);
    for (const [model, { file, latest, also }] of Object.entries(runs)) {
      if (!file.points[r.id]) { points[model][r.id] = { missing: true }; continue; }
      const c = ens ? compareEnsemble(api, model, r.id, pt, [{ run: latest.run, file }, ...also])
        : compareReplies(modelOf(api, model, HOURLY_VARS), replyFor(file, r.id, { vars: HOURLY_VARS, tz: pt.tz, elevM: pt.elevM }), HOURLY_VARS);
      points[model][r.id] = c;
      for (const k of Object.keys(total[model])) total[model][k] += c[k];
    }
  }
  const after = await apiRuns();
  for (const [model, r] of Object.entries(runs)) {
    if (!sameRun(after, r)) { out[model] = await note(model, { skipped: 'Open-Meteo changed run during the check', api: [before, after], ours: r.domains }); continue; }
    const t = total[model];
    const report = { model, run: new Date(r.latest.run * 1000).toISOString(), at: new Date().toISOString(), ...t,
      mismatches: t.values - t.identical, points: points[model] };
    await note(model, report);
    out[model] = { run: report.run, values: t.values, identical: t.identical, nullMismatch: t.nullMismatch, missingHours: t.missingHours };
  }
  return out;
}

// An ensemble's reply against our builds (the run Open-Meteo serves, then the next): each variable, every member
// of it, compared with each build and taken from the one it matches best; adds up as compareReplies does, with
// the run each variable came from (runs: { precipitation: <run>, ... })
function compareEnsemble(api, model, id, pt, builds) {
  const sum = { values: 0, identical: 0, nullMismatch: 0, missingHours: 0, worst: /** @type {any[]} */ ([]), runs: /** @type {Record<string, string>} */ ({}) };
  for (const v of ['precipitation', 'temperature_2m']) {
    let best = null;
    for (const { run, file } of builds) {
      if (!file.points[id]) continue;
      const vars = fileVars(file).filter(k => k === v || k.startsWith(`${v}_member`));
      const c = compareReplies(modelOf(api, model, vars), replyFor(file, id, { vars, tz: pt.tz, elevM: pt.elevM }), vars);
      const bad = c.values - c.identical + c.nullMismatch;
      if (!best || bad < best.bad) best = { bad, c, run };
    }
    if (!best) continue;
    for (const k of ['values', 'identical', 'nullMismatch']) sum[k] += best.c[k];
    sum.missingHours = Math.max(sum.missingHours, best.c.missingHours);   // hours, the same for every variable
    sum.worst.push(...best.c.worst);
    sum.runs[v] = new Date(best.run * 1000).toISOString();
  }
  sum.worst = sum.worst.slice(0, 5);
  return sum;
}

// The resort's report as last read (seen: when), kept for every file of the hour; a failed read stands in
// the last good one for REPORT_KEEP_H
const REPORT_KEEP_H = 6;
const reportFor = (env, r) => source(env, `report:${r.id}`, { hours: sinceSlotH(), keepH: REPORT_KEEP_H },
  async () => ({ ...(await readReport(r.id, UA)), seen: new Date().toISOString() }));

// A source's JSON, for the files' makers
async function upstream(url, ms = 20000) {
  const res = await fetch(url, { headers: UA, signal: AbortSignal.timeout(ms) });
  if (!res.ok) throw new Error(`${res.status} from ${new URL(url).host}`);
  return res.json();
}

// SNOTEL: the last month's readings of every station the region's points use, in one request, each
// point's file taking its own station's
const SNOTEL_STATIONS = [...new Set(resortsCfg.resorts.map(r => r.snotel.triplet))];
async function snotelFor(env, r) {
  const today = dateOf(localKey(new Date()));
  const all = await source(env, `snotel:${SITE.path}`, { hours: F.snotelH, keepH: KEEP_H }, async () => trimSnotel(await upstream(
    `https://wcc.sc.egov.usda.gov/awdbRestApi/services/v1/data?stationTriplets=${SNOTEL_STATIONS.join(',')}`
    + `&elements=SNWD,WTEQ,PREC,TOBS&duration=DAILY&beginDate=${addDays(today, -31)}&endDate=${today}`, 30000)));
  const mine = all.filter(st => st.stationTriplet === r.snotel.triplet);
  if (!mine.length) throw new Error(`no readings from SNOTEL ${r.snotel.triplet}`);
  return mine.map(({ data }) => ({ data }));
}

// SNOTEL's reply cut to what the pages read (forecast.js renderObserved, avalanche.js snotelDaily)
const trimSnotel = j => j.map(st => ({
  stationTriplet: st.stationTriplet,
  data: (st.data || []).map(e => ({ stationElement: { elementCode: e.stationElement.elementCode }, values: (e.values || []).map(v => ({ date: v.date, value: v.value })) })),
}));

// NWS alerts: the region's, in one request for every zone its points lie in (resorts.json nwsZones, from
// `yarn tool <region> nws_zones.mjs`), each point's file taking those for its own place: an alert drawn as
// an area, if the point is inside it, else one issued for the point's forecast zone or county. A point
// without nwsZones asks for its own (alerts/active?point=).
const ALERT_ZONES = [...new Set(resortsCfg.resorts.flatMap(r => Array.isArray(r.nwsZones) ? r.nwsZones : []))].sort();
async function alertsFor(env, r) {
  if (!Array.isArray(r.nwsZones) || !r.nwsZones.length) return nwsCopy('alerts', r);
  const all = await source(env, `nws-alerts:${ALERT_ZONES.join(',')}`, { hours: sinceSlotH(), keepH: 2 * F.forecastH }, () => nwsCopy('zone-alerts'));
  const pt = [r.point.lon, r.point.lat];
  return { features: all.filter(a => a.geometry ? inRings(pt, a.geometry) : a.zones.some(z => r.nwsZones.includes(z))).map(({ properties }) => ({ properties })) };
}

// The four models at a point for the nightly jobs, in Open-Meteo's reply for all four (<variable>_<model>): each
// whose part is on "open-data" from the ingest's files (counted as a fallback when it can't be), the others, or
// any that can't be served, Open-Meteo's (asked only when one is needed)
async function modelsAt(env, id, pt, vars, window, openMeteo) {
  const parts = env.openData ? ['nbm', ...GLOBAL_PARTS].filter(p => SOURCE_MODE[p] === 'open-data') : [];
  const ours = (await Promise.all(parts.map(async part => {
    const model = OPEN_DATA_MODELS[part];
    const o = await openDataReply(env, model, SITE.path.slice(1), { id, tz: pt.tz || TZ, elevM: pt.elevM }, vars, window);
    return o.reply ? named(o.reply, model) : null;
  }))).filter(Boolean);
  if (ours.length === MODELS.length) return overlay(ours[0], ours.slice(1));
  return overlay(await openMeteo(), ours);
}

// Today's forecast, kept small: days 1–8 only use the deterministic models, so no ensembles
async function snapshot(env, today) {
  const corrections = (await env.store.get('corrections', 'json')) || {};
  const models = MODELS.map(m => m.id).join(',');
  // The ensembles too, so days 5–7 are scored as the page shows them (their average, not the blend);
  // if they don't answer the day still gets saved, from the blend, and says so
  // Each part on "open-data" (domain.config.ts forecastSource) from the ingest's files, as the forecast files take
  // it: the primary point and the station are in its points list, at the same place and elevation
  const window = { pastDays: 0, forecastDays: 9 };
  const [det, detAtw, ens] = await Promise.all([
    modelsAt(env, PRIMARY, POINT, HOURLY_VARS, window, () => getForecast(omQuery({ hourly: HOURLY_VARS.join(','), models, forecast_days: 9 }))),
    modelsAt(env, `station:${STATION.triplet}`, STATION, ['temperature_2m'], window, () => getForecast(omQuery({ hourly: 'temperature_2m', models, forecast_days: 9 }, STATION))),
    ensembleModels(env, { id: PRIMARY }, { ...POINT, tz: POINT.tz || TZ }, () => getJSON('https://ensemble-api.open-meteo.com/v1/ensemble?' + omQuery({ hourly: 'precipitation,temperature_2m', models: ENSEMBLES.map(e => e.id).join(','), forecast_days: 9 })), window).catch(() => null),
  ]);
  const b = build({ data: { calib, det, ens, corrections } });
  const atw = build({ data: { calib, det: detAtw } });

  const byDate = (hours, f) => {
    const out = {};
    for (const h of hours) {
      const v = f(h);
      if (v != null) (out[dateOf(h.t)] ||= []).push(v);
    }
    return out;
  };
  // Calendar days (midnight to midnight) to match SNOTEL's daily readings
  const water = byDate(b.allHours, h => h.water);
  const raw = Object.fromEntries(MODELS.map(m => [m.id, byDate(b.allHours, h => h.per[m.id].water)]));
  const snow = byDate(b.allHours, h => h.snow);
  const tC = byDate(atw.allHours, h => h.tempF), tR = byDate(atw.allHours, h => h.tempRaw);
  const days = [];
  for (const lead of LEADS) {
    const d = addDays(today, lead);
    if ((water[d] || []).length < 24) continue;
    days.push({
      date: d, lead,
      water: round(water[d].reduce((s, v) => s + v, 0)),
      snow: round(snow[d].reduce((s, v) => s + v, 0), 1),
      raw: Object.fromEntries(MODELS.map(m => [m.id, (raw[m.id][d] || []).length >= 24 ? round(raw[m.id][d].reduce((s, v) => s + v, 0)) : null])),
      hi: round(Math.max(...(tC[d] || [NaN])), 1), lo: round(Math.min(...(tC[d] || [NaN])), 1),
      hiRaw: round(Math.max(...(tR[d] || [NaN])), 1), loRaw: round(Math.min(...(tR[d] || [NaN])), 1),
    });
  }
  const windHours = b.allHours.filter(h => h.wsRaw != null && dateOf(h.t) > today && dateOf(h.t) <= addDays(today, 8));
  const snap = {
    made: today, at: new Date().toISOString(), days, ensemble: !!ens,
    wind: { t0: windHours[0]?.t, ws: windHours.map(h => round(h.wsRaw, 1)), wg: windHours.map(h => round(h.wgRaw, 1)) },
  };
  await env.store.put(`snap:${today}`, JSON.stringify(snap));
  return { days: days.length, windHours: windHours.length };
}

// the primary SNOTEL readings for the last 10 days (rewritten each night in case of late fixes)
async function observed(env, today) {
  const [d, h] = await Promise.all([
    getJSON(`https://wcc.sc.egov.usda.gov/awdbRestApi/services/v1/data?stationTriplets=${STATION.triplet}`
      + `&elements=PREC,SNWD&duration=DAILY&beginDate=${addDays(today, -11)}&endDate=${addDays(today, -1)}`),
    getJSON(`https://wcc.sc.egov.usda.gov/awdbRestApi/services/v1/data?stationTriplets=${STATION.triplet}`
      + `&elements=TOBS&duration=HOURLY&beginDate=${addDays(today, -11)}%2000:00&endDate=${today}%2001:00`),
  ]);
  const series = code => Object.fromEntries((d[0].data.find(e => e.stationElement.elementCode === code)?.values || [])
    .map(v => [v.date.slice(0, 10), v.value]));
  const P = series('PREC'), D = series('SNWD');
  const { hi: HI, lo: LO } = hourlyHiLo(snotelHourlyUtc(h[0].data[0].values));
  const dates = Object.keys(P).sort();
  let n = 0;
  for (let i = 1; i < dates.length; i++) {
    const day = dates[i], prev = dates[i - 1];
    const w = P[day] != null && P[prev] != null ? P[day] - P[prev] : null;
    const g = D[day] != null && D[prev] != null ? D[day] - D[prev] : null;
    await env.store.put(`obs:${day}`, JSON.stringify({
      date: day, water: w != null && w >= 0 && w < 6 ? round(w) : null, depthGain: g == null ? null : Math.max(0, g),
      hi: HI[day] ?? null, lo: LO[day] ?? null,
    }));
    n++;
  }
  return { days: n };
}

// Ridgetop hourly wind for each station, merged into per-day keys
async function windObs(env) {
  const out = {};
  for (const st of WIND_STATIONS) {
    try { out[st.id] = await (st.feed === 'nws' ? nwsWind(env, st) : listWind(env, st, SITE.atlas.windFeeds[st.feed])); }
    catch (e) { out[st.id] = `failed: ${e.message || e}`; }
  }
  return out;
}
// obs: [{ t: Date, ws, wg, wd }] in mph and degrees
async function saveWind(env, st, obs) {
  const hours = {};
  for (const o of obs) {
    if (o.ws == null) continue;
    const k = localKey(o.t);
    const h = (hours[k] ||= { ws: [], wg: [], x: 0, y: 0 });
    h.ws.push(o.ws);
    if (o.wg != null) h.wg.push(o.wg);
    if (o.wd != null) { h.x += o.ws * Math.sin(o.wd * Math.PI / 180); h.y += o.ws * Math.cos(o.wd * Math.PI / 180); }
  }
  const byDay = {};
  for (const [k, v] of Object.entries(hours)) {
    const wd = v.x || v.y ? Math.round((Math.atan2(v.x, v.y) * 180 / Math.PI + 360) % 360) : null;
    (byDay[dateOf(k)] ||= {})[k] = [round(mean(v.ws), 1), v.wg.length ? round(Math.max(...v.wg), 1) : null, wd];
  }
  for (const [day, hrs] of Object.entries(byDay)) {
    const old = (await env.store.get(`wind:${st.id}:${day}`, 'json')) || {};
    await env.store.put(`wind:${st.id}:${day}`, JSON.stringify({ ...old, ...hrs }));
  }
  return { hours: Object.keys(hours).length };
}
async function nwsWind(env, st) {
  // The NWS refuses requests without a User-Agent, which fetch doesn't always send
  const r = await fetch(`https://api.weather.gov/stations/${st.id}/observations?limit=500`, { headers: { ...UA, Accept: 'application/geo+json' } });
  if (!r.ok) throw new Error(`${r.status} from api.weather.gov`);
  const d = await r.json();
  return saveWind(env, st, (d.features || []).map(f => {
    const p = f.properties, k = v => v == null ? null : v * KMH_TO_MPH;
    return { t: new Date(p.timestamp), ws: k(p.windSpeed?.value), wg: k(p.windGust?.value), wd: p.windDirection?.value ?? null };
  }));
}
// Any other station network, as the atlas's windFeeds describe it (core/config.ts WindFeed)
const TO_MPH = { mph: 1, 'km/h': KMH_TO_MPH, 'm/s': 2.236936, kt: 1.150779 };
const at = (o, dotted) => dotted ? dotted.split('.').reduce((v, k) => v?.[k], o) : o;
async function listWind(env, st, feed) {
  const to = new Date(), from = new Date(+to - feed.days * 864e5);
  const utc = d => `${d.toISOString().slice(0, 19)}Z`;
  const d = await getJSON(feed.url.replace('{id}', encodeURIComponent(st.id)).replace('{from}', utc(from)).replace('{to}', utc(to)));
  const list = at(d, feed.list), k = TO_MPH[feed.speedUnit];
  const num = v => typeof v === 'number' && Number.isFinite(v) ? v : null;
  const f = feed.fields;
  return saveWind(env, st, (Array.isArray(list) ? list : []).map(m => {
    const ws = num(at(m, f.speed)), wg = f.gust ? num(at(m, f.gust)) : null;
    return { t: new Date(at(m, f.time)), ws: ws == null ? null : ws * k, wg: wg == null ? null : wg * k, wd: f.direction ? num(at(m, f.direction)) : null };
  }).filter(o => Number.isFinite(+o.t)));
}

// Rolling 14-day temperature bias at the primary SNOTEL: each model's forecasts 1–7 days ahead vs the sensor
// The past forecasts come from Open-Meteo's Previous Runs API, or from the ingest (ski-atlas-opendata
// ingest/previous.py, made by the nightly job just before) when domain.config.ts forecastSource.tempBias says so:
// on "compare" both are read, Open-Meteo's is used, and the two are compared value for value, with the bias each
// gives (opendata/parity/previous_temperature/<date>); on "open-data" ours is used, Open-Meteo's when it can't be
// (counted as a fallback).
const PREV_LEADS = [1, 2, 3, 4, 5, 6, 7];
async function learnTemp(env, today) {
  const start = addDays(today, -16);
  const mode = env.openData ? SOURCE_MODE.tempBias ?? 'open-meteo' : 'open-meteo';
  const want = { models: MODELS.map(m => m.id), leads: PREV_LEADS };
  /** @type {any} */
  const ours = mode === 'open-meteo' ? null
    : await previousReply(env, `station:${STATION.triplet}`, start, today, want).catch(e => ({ reason: `failed: ${e.message || e}` }));
  const useOurs = mode === 'open-data' && ours?.hourly;
  if (mode === 'open-data' && !useOurs) await countFallback(env, PREVIOUS_MODEL, ours.reason.startsWith('failed') ? 'failed' : ours.reason);
  const [prev, tobs] = await Promise.all([
    useOurs ? ours : getJSON('https://previous-runs-api.open-meteo.com/v1/forecast?' + new URLSearchParams(/** @type {any} */ ({
      latitude: STATION.lat, longitude: STATION.lon, elevation: STATION.elevM, start_date: start, end_date: today,
      hourly: PREV_LEADS.map(n => `temperature_2m_previous_day${n}`).join(','),
      models: MODELS.map(m => m.id).join(','), temperature_unit: 'fahrenheit', timezone: 'GMT',
    })), 60000),
    // both are slow (16 days × 7 lead days × 4 models; USDA's hourly series): give them a minute
    getJSON(`https://wcc.sc.egov.usda.gov/awdbRestApi/services/v1/data?stationTriplets=${STATION.triplet}&elements=TOBS&duration=HOURLY`
      + `&beginDate=${start}%2000:00&endDate=${today}%2023:00`, 60000),
  ]);
  const obs = snotelHourlyUtc(tobs[0].data[0].values);
  const asOf = Date.now();
  const bias = rollingTempBias(prev.hourly, obs, asOf);
  await mergeCorrections(env, { temperature: { bias, days: 14, station: STATION.name, updated: new Date().toISOString() } });
  const parity = mode === 'compare' ? await comparePrevious(env, today, prev.hourly, ours, obs, asOf, bias, want) : undefined;
  return { hours: Object.keys(obs).length, ...(mode !== 'open-meteo' ? { source: useOurs ? 'open-data' : 'open-meteo' } : {}), ...(parity ? { parity } : {}) };
}

// The nightly check of the past forecasts: ours against Open-Meteo's, value for value on the hours before now (a
// run still being written leaves the API's newest hours behind ours), and the bias each gives, per model
async function comparePrevious(env, today, api, ours, obs, asOf, bias, { models, leads }) {
  const note = r => env.cache.put(`opendata/parity/${PREVIOUS_MODEL}/${today}`, JSON.stringify({ model: PREVIOUS_MODEL, at: new Date().toISOString(), ...r })).then(() => r);
  if (!ours?.hourly) return note({ skipped: ours?.reason || 'no file' });
  const byModel = {};
  const total = { values: 0, identical: 0, nullMismatch: 0, missingHours: 0 };
  const now = new Date(asOf).toISOString().slice(0, 16);
  const at = new Map(ours.hourly.time.map((t, i) => [t, i]));
  for (const m of models) {
    const c = (byModel[m] = { values: 0, identical: 0, nullMismatch: 0, worst: [] });
    for (const d of leads) {
      const key = `temperature_2m_previous_day${d}_${m}`;
      api.time.forEach((t, i) => {
        if (t >= now) return;
        const j = at.get(t);
        const a = api[key]?.[i] ?? null, o = j == null ? null : ours.hourly[key][j] ?? null;
        if (a == null || o == null) { if ((a == null) !== (o == null)) { c.nullMismatch++; if (c.worst.length < 3) c.worst.push({ t, d, api: a, ours: o }); } return; }
        c.values++;
        if (a === o) c.identical++;
        else if (c.worst.length < 3) c.worst.push({ t, d, api: a, ours: o });
      });
    }
    for (const k of ['values', 'identical', 'nullMismatch']) total[k] += c[k];
  }
  const oursBias = rollingTempBias(ours.hourly, obs, asOf);
  const biasSame = Object.fromEntries(models.map(m => [m, JSON.stringify(oursBias[m]) === JSON.stringify(bias[m])]));
  const report = await note({ run: new Date(asOf).toISOString(), ...total, mismatches: total.values - total.identical, byModel, biasSame });
  return { values: report.values, identical: report.identical, nullMismatch: report.nullMismatch, biasSame };
}

// SNOTEL hourly readings are in Mountain Standard Time all year; key them by UTC hour, dropping glitches
function snotelHourlyUtc(values) {
  const out = {};
  let prev = null;
  for (const { date, value } of values) {
    if (value == null || value <= -40 || value >= 85 || (prev != null && Math.abs(value - prev) > 15)) { if (value != null) prev = value; continue; }
    prev = value;
    out[new Date(Date.parse(date.replace(' ', 'T') + ':00Z') + 7 * 3600e3).toISOString().slice(0, 13) + ':00'] = value;
  }
  return out;
}

// Daily high and low of the hourly readings, by local calendar day like the forecast (needs 20+ hours)
function hourlyHiLo(obsUtc) {
  const byDay = {};
  for (const [k, v] of Object.entries(obsUtc)) (byDay[dateOf(localKey(new Date(k + ':00Z')))] ||= []).push(v);
  const hi = {}, lo = {};
  for (const [day, v] of Object.entries(byDay)) if (v.length >= 20) { hi[day] = Math.max(...v); lo[day] = Math.min(...v); }
  return { hi, lo };
}

async function mergeCorrections(env, patch) {
  const c = (await env.store.get('corrections', 'json')) || {};
  await env.store.put('corrections', JSON.stringify({ ...c, ...patch }));
}

// Compare stored raw forecast wind (1–7 days ahead) with what the ridgetop wind station measured
async function learnWind(env) {
  const snaps = await getAll(env, 'snap:');
  const winds = await getAll(env, `wind:${WIND_STATION.id}:`);
  const obs = Object.assign({}, ...Object.values(winds));
  let so = 0, sf = 0, go = 0, gf = 0, hours = 0;
  const days = new Set();
  for (const s of Object.values(snaps)) {
    const t0 = s.wind?.t0;
    if (!t0) continue;
    const start = Date.parse(t0 + ':00Z');
    s.wind.ws.forEach((fc, i) => {
      const k = new Date(start + i * 3600e3).toISOString().slice(0, 13) + ':00';  // same local-key format
      const o = obs[k];
      if (!o || o[0] == null || fc == null) return;
      so += o[0]; sf += fc; hours++; days.add(dateOf(k));
      const fg = s.wind.wg[i];
      if (o[1] != null && fg != null) { go += o[1]; gf += fg; }
    });
  }
  const wind = {
    station: WIND_STATION.name, days: days.size, hours,
    active: days.size >= WIND_MIN_DAYS && sf > 0,
    speed: sf ? round(so / sf, 3) : null, gust: gf ? round(go / gf, 3) : null,
    needDays: WIND_MIN_DAYS, updated: new Date().toISOString(),
  };
  await mergeCorrections(env, { wind });
  return wind;
}

async function getAll(env, prefix) {
  const out = {};
  let cursor;
  do {
    const page = await env.store.list({ prefix, cursor });
    const vals = await Promise.all(page.keys.map(k => env.store.get(k.name, 'json')));
    page.keys.forEach((k, i) => { out[k.name.slice(prefix.length)] = vals[i]; });
    cursor = page.list_complete ? null : page.cursor;
  } while (cursor);
  return out;
}

// ---------- scorecard ----------
async function scorecard(env) {
  const [snaps, obs, corr] = await Promise.all([getAll(env, 'snap:'), getAll(env, 'obs:'), env.store.get('corrections', 'json')]);
  // forecasts[date][lead] = that day's forecast made `lead` days earlier
  const forecasts = {};
  for (const s of Object.values(snaps)) for (const d of s.days) (forecasts[d.date] ||= {})[d.lead] = { ...d, reconstructed: !!s.reconstructed };

  const leads = LEADS.map(lead => {
    const pairs = Object.values(obs).filter(o => o.water != null && forecasts[o.date]?.[lead]).map(o => [o, forecasts[o.date][lead]]);
    const err = f => pairs.map(([o, fc]) => f(o, fc)).filter(v => v != null && !Number.isNaN(v));
    const mae = f => round(mean(err((o, fc) => { const v = f(o, fc); return v == null ? null : Math.abs(v); })));
    const wet = pairs.filter(([o, fc]) => o.water >= 0.1 || fc.water >= 0.1);
    // Scored the way OpenSnow scores PEAKS 2.0: share of "significant errors" (water: a miss, a false
    // alarm or more than 0.5" off; temperature: more than 3°F off) and how often each forecast was best
    const sigW = (o, w) => w == null ? null : (Math.abs(w - o.water) > 0.5 || (o.water >= 0.1 && w < 0.02) || (w >= 0.1 && o.water < 0.02)) ? 1 : 0;
    const rate = f => { const v = err(f); return v.length ? round(100 * mean(v), 0) : null; };
    /** @type {[string, (fc: any) => number | null][]} */
    const contenders = [['blend', fc => fc.water], ...MODELS.map(m => /** @type {[string, (fc: any) => number | null]} */ ([m.id, fc => fc.raw[m.id]]))];
    const bestCount = Object.fromEntries(contenders.map(([id]) => [id, 0]));
    let bestDays = 0;
    for (const [o, fc] of pairs) {
      const vals = contenders.map(([id, g]) => /** @type {[string, number]} */ ([id, g(fc)])).filter(([, v]) => v != null);
      if (vals.length < 2 || (o.water < 0.02 && vals.every(([, v]) => v < 0.02))) continue;   // dry and everyone right: no contest
      const errs = vals.map(([id, v]) => /** @type {[string, number]} */ ([id, Math.abs(v - o.water)]));
      const min = Math.min(...errs.map(e => e[1]));
      const winners = errs.filter(e => e[1] - min < 0.005);
      winners.forEach(([id]) => { bestCount[id] += 1 / winners.length; });
      bestDays++;
    }
    return {
      lead, days: pairs.length, wetDays: wet.length, reconstructedDays: pairs.filter(([, fc]) => fc.reconstructed).length,
      water: {
        blend: mae((o, fc) => fc.water - o.water),
        bias: round(mean(err((o, fc) => fc.water - o.water))),
        raw: Object.fromEntries(MODELS.map(m => [m.id, mae((o, fc) => fc.raw[m.id] == null ? null : fc.raw[m.id] - o.water)])),
        sig: { blend: rate((o, fc) => sigW(o, fc.water)), raw: Object.fromEntries(MODELS.map(m => [m.id, rate((o, fc) => sigW(o, fc.raw[m.id]))])) },
        best: { days: bestDays, share: Object.fromEntries(Object.entries(bestCount).map(([id, n]) => [id, bestDays ? round(100 * n / bestDays, 0) : null])) },
      },
      temp: {
        hi: mae((o, fc) => o.hi == null ? null : fc.hi - o.hi), hiRaw: mae((o, fc) => o.hi == null ? null : fc.hiRaw - o.hi),
        lo: mae((o, fc) => o.lo == null ? null : fc.lo - o.lo), loRaw: mae((o, fc) => o.lo == null ? null : fc.loRaw - o.lo),
        sig: rate((o, fc) => o.hi == null || o.lo == null ? null : Math.abs(fc.hi - o.hi) > 3 || Math.abs(fc.lo - o.lo) > 3 ? 1 : 0),
        sigRaw: rate((o, fc) => o.hi == null || o.lo == null ? null : Math.abs(fc.hiRaw - o.hi) > 3 || Math.abs(fc.loRaw - o.lo) > 3 ? 1 : 0),
      },
    };
  });
  const recent = Object.values(obs).sort((a, b) => b.date.localeCompare(a.date)).slice(0, 21).map(o => ({
    ...o, f1: pick(forecasts[o.date]?.[1]), f3: pick(forecasts[o.date]?.[3]), f5: pick(forecasts[o.date]?.[5]),
  }));
  return {
    since: Object.keys(snaps).sort()[0] || null, snapshots: Object.keys(snaps).length,
    liveSince: Object.keys(snaps).filter(k => !snaps[k].reconstructed).sort()[0] || null,
    reconstructed: Object.values(snaps).filter(x => x.reconstructed).length,
    models: MODELS.map(m => ({ id: m.id, name: m.name })), leads, recent, wind: corr?.wind || null,
    point: POINT,
  };
}
const pick = d => d ? { water: d.water, snow: d.snow, hi: d.hi, lo: d.lo, reconstructed: d.reconstructed } : null;

// ---------- resort extras: cam picture times, weather video ----------
const RESORTS = Object.fromEntries(resortsCfg.resorts.map(r => [r.id, r]));
// each forecast point by its coordinates, as the pages send them (3 decimals)
const POINT_ID = new Map(resortsCfg.resorts.map(r => [`${round(r.point.lat, 3)},${round(r.point.lon, 3)}`, r.id]));
const UA = { 'User-Agent': `${new URL(SITE.atlas.repo).pathname.split('/').pop()} (${SITE.atlas.repo})` };
// The atlas's box with half a degree to spare

// Aerial photo for the backcountry map's deep zooms: USGS NAIP Plus, the National Map's mosaic of NAIP
// and high-resolution orthoimagery (public domain). Its image server draws each image on request in about
// 5 s whatever the size, so each tile is one 1024 px image (the map shows it as a sharp 512 px tile; zoom
// 17 is about 0.25 m a pixel, past the photo's own detail). Zooms 15-17, over the region's terrain areas
// only (region.config.ts map.photoBounds).
// Each tile is asked of USGS once, ever: the first time anyone views it, it's saved under photo/ in the
// data bucket (env.photos), and every later request reads that copy (CloudFront keeps each tile 30 days
// at the edge, so this runs about once per tile per edge cache a month). Saving every tile up front would be about a million
// images, so only the ones people look at are kept.
const PHOTO = 'https://imagery.nationalmap.gov/arcgis/rest/services/USGSNAIPPlus/ImageServer/exportImage';
const PHOTO_Z = [15, 17], PHOTO_PX = 1024, PHOTO_BOX = SITE.region.map.photoBounds;   // W S E N
const PHOTO_CC = 'public, max-age=2592000, immutable';
const MERC = 20037508.342789244;
const PHOTO_TIMEOUT = 28000;   // ms: just under CloudFront's 30 s origin timeout (core/infra/domain-site.ts)
async function photoTile(request, env, z, x, y) {
  const n = 2 ** z, lon = (x + 0.5) / n * 360 - 180, lat = Math.atan(Math.sinh(Math.PI * (1 - 2 * (y + 0.5) / n))) * 180 / Math.PI;
  if (z < PHOTO_Z[0] || z > PHOTO_Z[1] || lon < PHOTO_BOX[0] || lon > PHOTO_BOX[2] || lat < PHOTO_BOX[1] || lat > PHOTO_BOX[3]) return notFound();
  const key = new Request(new URL(`/photo/${z}/${x}/${y}.jpg?px=${PHOTO_PX}`, request.url));
  const hit = await cache.match(key);
  if (hit) return hit;
  const saved = await env.photos?.get?.(`photo/${z}/${x}/${y}.jpg`).catch(e => { console.log('photo read failed', e.message || e); return null; });
  if (saved) return new Response(saved, { headers: { 'content-type': 'image/jpeg', 'cache-control': PHOTO_CC } });
  const w = 2 * MERC / n, bbox = [-MERC + x * w, MERC - (y + 1) * w, -MERC + (x + 1) * w, MERC - y * w].map(v => v.toFixed(2)).join(',');
  // USGS's image server sometimes hangs and answers 504 after 90 s; CloudFront gives up on us at 30 s (the
  // map then shows the USGS imagery layer under this one), so stop waiting at 28 s rather than pay for the
  // rest. A failure is kept 30 s (CloudFront), so panning back shows the imagery at once, then retries.
  const unavailable = () => new Response('Photo unavailable', { status: 502, headers: { 'cache-control': 'public, max-age=30' } });
  let body;
  try {
    const r = await fetch(`${PHOTO}?bbox=${bbox}&bboxSR=3857&imageSR=3857&size=${PHOTO_PX},${PHOTO_PX}&format=jpg&compressionQuality=80&f=image`, { headers: UA, signal: AbortSignal.timeout(PHOTO_TIMEOUT) });
    if (!r.ok || !(r.headers.get('content-type') || '').startsWith('image/')) return unavailable();
    body = new Uint8Array(await r.arrayBuffer());
  } catch { return unavailable(); }
  // saved for good; a failed save only means the next viewer asks USGS again
  await env.photos?.put(`photo/${z}/${x}/${y}.jpg`, body, PHOTO_CC).catch(e => console.log('photo save failed', e.message || e));
  const res = new Response(body, { headers: { 'content-type': 'image/jpeg', 'cache-control': PHOTO_CC } });
  await cache.put(key, res.clone());
  return res;
}

// Open-Meteo for the forecast pages, when it doesn't answer a phone directly (forecast-data.js tries it
// first): Open-Meteo's free service limits each internet address, and a phone network or a busy home
// connection shares one address among many people. The page names only the point (?r=<id>); the query is
// built here, the same one the page builds (forecast-data.js forecastQuery), so this can't be used to ask
// Open-Meteo anything else. Each answer is kept 15 minutes (cache.js, and CloudFront), so everyone looking
// at the same point shares one request.
const OM_UP = {
  forecast: 'https://api.open-meteo.com/v1/forecast',
  ensemble: 'https://ensemble-api.open-meteo.com/v1/ensemble',
};

// Keeps each answer in the response cache (cache.js) and lets CloudFront keep it for maxAge seconds;
// failures aren't kept
async function cachedJson(request, path, maxAge, make) {
  const key = new Request(new URL(path, request.url));
  const hit = await cache.match(key);
  if (hit) return hit;
  let body;
  try { body = await make(); } catch (e) { return failed(e); }
  const res = json(body, maxAge);
  await cache.put(key, res.clone());
  return res;
}

// The NWS's grid, alerts or discussion for a point (or the region's alerts), for its forecast file: the
// same JSON, cut to the fields the page uses (the grid: a few kB, not 200)
async function nwsCopy(what, r = null) {
  const get = async url => {
    const res = await fetch(url, { headers: { ...UA, Accept: 'application/geo+json, application/ld+json' }, signal: AbortSignal.timeout(8000) });
    if (!res.ok) throw new Error(`${res.status} from api.weather.gov`);
    return res.json();
  };
  const api = 'https://api.weather.gov/';
  if (what === 'grid') {
    const { snowLevel, snowfallAmount, probabilityOfPrecipitation, updateTime } = (await get(`${api}gridpoints/${r.nws}`)).properties;
    return { properties: { snowLevel, snowfallAmount, probabilityOfPrecipitation, updateTime } };
  }
  const cut = ({ event, description, senderName, ends, expires }) => ({ event, description, senderName, ends, expires });
  if (what === 'alerts') {
    const { features } = await get(`${api}alerts/active?point=${r.point.lat},${r.point.lon}`);
    return { features: features.map(f => ({ properties: cut(f.properties) })) };
  }
  // the region's (alertsFor): each alert with its area and the zones it was issued for
  if (what === 'zone-alerts') {
    const { features } = await get(`${api}alerts/active?zone=${ALERT_ZONES.join(',')}`);
    return features.map(f => ({ properties: cut(f.properties), geometry: f.geometry || null, zones: f.properties.geocode?.UGC || [] }));
  }
  const list = await get(`${api}products/types/AFD/locations/${r.nws.split('/')[0]}`);
  const { productText, issuanceTime } = await get(list['@graph'][0]['@id']);
  return { productText, issuanceTime };
}

// For the iPhone widget, in one small reply: the primary resort's ski days (6 pm to 6 pm) from the one
// under way and its avalanche rating, from the same data files the pages read (no requests of its own)
async function widgetData(env) {
  const [fc, avy] = await Promise.all([fileBody(env, PRIMARY), fileBody(env, 'avalanche')]);
  if (!fc?.built) throw new Error('no forecast yet');
  const b = build({ data: { built: fc.built } });
  const from = b.days.findIndex(d => d.date === b.skiToday);
  const z = avy?.points?.[PRIMARY]?.zone;
  return {
    at: fc.at, today: b.today,
    days: b.days.slice(Math.max(0, from), Math.max(0, from) + 8)
      .map(d => ({ date: d.date, snow: round(d.snow, 1), water: round(d.water) })),
    avy: z && { level: z.level ?? null, danger: z.danger || null, end: z.end || null, link: z.link || null, offSeason: !!z.offSeason },
  };
}
// A data file's body, remade first if it has expired (as a request for it would be)
async function fileBody(env, name) {
  const made = await refreshFile(env, FILES, name).catch(() => null);
  if (made?.text) return JSON.parse(made.text);
  const f = await env.files.get(name);
  return f && JSON.parse(f.text);
}

// When each cam picture was taken, from its Last-Modified header (the pictures themselves come
// straight from the cam hosts). A time ahead of the clock is a host with a wrong clock: dropped.
async function camTimes(r) {
  const imgs = r.cams?.images || [];
  const now = Date.now();
  const times = await Promise.all(imgs.map(async v => {
    try {
      // One byte is enough for the headers (HDRelay answers HEAD with an error)
      const res = await fetch(v.src, { headers: { ...UA, Range: 'bytes=0-0' }, signal: AbortSignal.timeout(5000) });
      res.body?.cancel();
      const t = Date.parse(res.headers.get('last-modified') || '');
      return res.ok && t && t <= now + 120e3 ? new Date(t).toISOString() : null;
    } catch { return null; }
  }));
  return { times, checked: new Date(now).toISOString() };
}

// Newest uploads of the resort's weather-video channel (resorts.json video), from YouTube's public feed
async function latestVideos(v) {
  const r = await fetch(`https://www.youtube.com/feeds/videos.xml?channel_id=${v.channel}`, { headers: UA, signal: AbortSignal.timeout(8000) });
  if (!r.ok) throw new Error(`${r.status} from YouTube`);
  const xml = await r.text();
  const tag = (e, t) => (e.match(new RegExp(`<${t}>([\\s\\S]*?)</${t}>`)) || [])[1] || null;
  const unent = s => s && s.replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>');
  const videos = [...xml.matchAll(/<entry>([\s\S]*?)<\/entry>/g)].slice(0, 5).map(([, e]) => ({
    id: tag(e, 'yt:videoId'), title: unent(tag(e, 'title')), published: tag(e, 'published'),
  })).filter(x => x.id && /^[\w-]{11}$/.test(x.id));
  return { name: v.name, url: v.url, videos };
}

// ---------- avalanche ----------
// Avalanche danger at a point, from avalanche.org's public API, for the region's centers
// (region.config.ts avalancheCenters, most specific first: CBAC's two fixed zones around Crested Butte
// win over CAIC's areas, which also cover that ground). A center like CAIC regroups its fixed sub-zones
// into different forecast areas each day, so the area holding the point is found again for every day:
// the day's map layer (map-layer/<center>?day=) has one polygon per area with its overall rating; the
// area's forecast product (matched by the layer feature's id among the product's forecast_zone ids, and
// by the day it ends) adds the ratings below, near and above treeline and the zones' names. Plus
// ridgetop wind history from the store for the wind-loading view.
const WIND_LOADING_MPH = 15;   // Avalanche Canada: moderate winds, 25–40 km/h (~15–25 mph), build wind slabs best
const HISTORY_DAYS = 8;
const AVY_CENTERS = SITE.region.avalancheCenters.map(id => SITE.atlas.avalancheCenters[id]);
const GENERAL = AVY_CENTERS[AVY_CENTERS.length - 1];
const centerOf = id => SITE.atlas.avalancheCenters[id] || GENERAL;
const AVY_LAYER = (center, day) => `https://api.avalanche.org/v2/public/products/map-layer/${center}?day=${day}`;
// The center's page for a point (its pointLink template), else the feature's own link, else its home page
const avyLink = (center, f, lat, lon, day) => center.pointLink
  ? center.pointLink.replace('{lat}', lat).replace('{lon}', lon).replace(/\[([^\]]*)\]/, (m, part) => day ? part.replace('{date}', day) : '')
  : httpsOr(f?.properties.link, center.home);

// A day's layer for all the region's centers (the specific centers' features first, each tagged with its
// center), and the centers' forecasts that end on `day` (issued the afternoon before), keyed by every
// forecast_zone id. Kept as sources (sources.js): today's for half an hour, a past day's for a month
// (it doesn't change; asked for once that day is over, as today's copy may be from before an update).
const avyKeep = (day, today) => day === today ? { hours: AVY_RETRY_H, keepH: 3, at: `${day}:today` } : { hours: 24 * 30, keepH: 24 * 30, at: day };
async function avyLayer(env, day, today) {
  const { at, ...opts } = avyKeep(day, today);
  // the map layer is slow (about 45 s for CAIC on 2026-12-24), so it gets a minute
  const layers = await Promise.all(AVY_CENTERS.map(c => source(env, `avy-layer:${c.id}:${at}`, opts, () => getJSON(AVY_LAYER(c.id, day), 60000))
    .then(l => (l?.features || []).map(f => ({ ...f, properties: { ...f.properties, center: c.id } })))));
  return { type: 'FeatureCollection', features: layers.flat() };
}
async function avyProducts(env, day) {
  const { at, ...opts } = avyKeep(day, dateOf(localKey(new Date())));
  return source(env, `avy-products:${AVY_CENTERS.map(c => c.id).join(',')}:${at}`, opts, () => fetchAvyProducts(day));
}
async function fetchAvyProducts(day) {
  const lists = await Promise.all(AVY_CENTERS.map(c =>
    getJSON(`https://api.avalanche.org/v2/public/products?avalanche_center_id=${c.id}&date_start=${addDays(day, -1)}&date_end=${addDays(day, 1)}`)));
  const byZone = {};
  for (const p of lists.flat()) {
    if (!p) continue;
    if (p.product_type !== 'forecast' || !p.end_date || dateOf(localKey(new Date(p.end_date))) !== day) continue;
    for (const z of p.forecast_zone || []) byZone[z.id] = p;
  }
  return byZone;
}
// The most common zone name in a product (an area spans several sub-zones, often of one range)
function areaName(p, f) {
  const n = {};
  for (const z of p?.forecast_zone || []) n[z.name] = (n[z.name] || 0) + 1;
  return Object.entries(n).sort((a, b) => b[1] - a[1])[0]?.[0] || f?.properties.name || `${f?.properties.center || GENERAL.id} area`;
}
function inRings(pt, geom) {
  const polys = geom?.type === 'Polygon' ? [geom.coordinates] : geom?.type === 'MultiPolygon' ? geom.coordinates : [];
  const inRing = ring => {
    let inside = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [xi, yi] = ring[i], [xj, yj] = ring[j];
      if ((yi > pt[1]) !== (yj > pt[1]) && pt[0] < (xj - xi) * (pt[1] - yi) / (yj - yi) + xi) inside = !inside;
    }
    return inside;
  };
  return polys.some(p => inRing(p[0]) && !p.slice(1).some(inRing));
}
// Vendor values that reach the page's HTML are checked here: danger ratings are whole numbers 1–5 (else
// none), and links are https
const rating = v => Number.isInteger(+v) && +v >= 1 && +v <= 5 ? +v : null;
const httpsOr = (link, other) => typeof link === 'string' && /^https:\/\//.test(link) ? link : other;
const bandsOf = p => { const d = p?.danger?.find(x => x.valid_day === 'current') || p?.danger?.[0]; return d ? { below: rating(d.lower), near: rating(d.middle), above: rating(d.upper) } : null; };

// Today's areas for the map: the layer's polygons with each area's name and ratings by band
async function avalancheZones(env, day) {
  const today = dateOf(localKey(new Date()));
  const [layer, prods] = await Promise.all([avyLayer(env, day, today), avyProducts(env, day)]);
  return {
    type: 'FeatureCollection', day,
    features: (layer?.features || []).map(f => {
      const p = prods[f.id];
      return { type: 'Feature', geometry: f.geometry, properties: {
        id: f.id, center: f.properties.center, name: areaName(p, f), level: rating(f.properties.danger_level),
        danger: f.properties.danger || null, bands: bandsOf(p), start: f.properties.start_date, end: f.properties.end_date,
      } };
    }),
    source: AVY_CENTERS.length > 1
      ? `${AVY_CENTERS.map(c => c.name).join(' and ')} via avalanche.org public API (${AVY_CENTERS.map(c => `map-layer/${c.id}`).join(', ')} and products); ${GENERAL.id} areas regrouped daily`
      : `${GENERAL.name} via avalanche.org public API (map-layer/${GENERAL.id} and products), areas regrouped daily`,
  };
}


// lat/lon default to the primary resort's point; asOf picks a past day (YYYY-MM-DD)
async function avalanche(env, asOf, lat = POINT.lat, lon = POINT.lon) {
  const today = dateOf(localKey(new Date()));
  // a past day within the last year (a saved tour's date); anything else means today
  const end = asOf && /^\d{4}-\d{2}-\d{2}$/.test(asOf) && asOf <= today && asOf >= addDays(today, -365) ? asOf : today;
  const days = Array.from({ length: HISTORY_DAYS }, (_, i) => addDays(end, i - HISTORY_DAYS + 1));
  const pt = [lon, lat];
  const [layers, prods] = await Promise.all([Promise.all(days.map(d => avyLayer(env, d, today).catch(() => null))), avyProducts(env, end).catch(() => ({}))]);
  const at = layers.map(l => l?.features?.find(f => inRings(pt, f.geometry)) || null);
  const history = days.map((date, i) => ({ date, rating: rating(at[i]?.properties.danger_level) }));

  const f = at.at(-1), p = f ? prods[f.id] : null;
  const center = centerOf(f?.properties.center);
  const zone = f ? {
    center: center.id, name: areaName(p, f), danger: f.properties.danger, level: rating(f.properties.danger_level),
    bands: bandsOf(p), travelAdvice: f.properties.travel_advice, link: avyLink(center, f, lat, lon, end === today ? null : end),
    start: f.properties.start_date, end: f.properties.end_date, offSeason: f.properties.off_season,
    warning: f.properties.warning?.product || null, areaId: f.id,
  } : { center: GENERAL.id, name: GENERAL.id, level: null, link: avyLink(GENERAL, null, lat, lon, null) };

  // The nearest ridgetop station: daily max wind, max gust, hours at or above the loading speed and their mean
  // direction. None past WIND_MAX_KM: a station that far off says nothing about the point's ridges
  const near = WIND_STATIONS.reduce((a, b) => kmBetween(b, lat, lon) < kmBetween(a, lat, lon) ? b : a);
  const st = kmBetween(near, lat, lon) <= WIND_MAX_KM ? near : null;
  const wind = [];
  const stored = st ? await Promise.all(days.map(d => env.store.get(`wind:${st.id}:${d}`, 'json'))) : [];
  if (st) days.forEach((d, i) => {
    const hrs = Object.values(stored[i] || {});
    if (!hrs.length) { wind.push({ date: d, hours: 0 }); return; }
    let x = 0, y = 0, loading = 0;
    for (const [ws, , wd] of hrs) {
      if (ws >= WIND_LOADING_MPH) {
        loading++;
        if (wd != null) { x += ws * Math.sin(wd * Math.PI / 180); y += ws * Math.cos(wd * Math.PI / 180); }
      }
    }
    wind.push({
      date: d, hours: hrs.length, loadingHours: loading,
      maxWs: round(Math.max(...hrs.map(h => h[0] ?? 0)), 0),
      maxGust: round(Math.max(...hrs.map(h => h[1] ?? 0)), 0) || null,
      loadingDir: x || y ? Math.round((Math.atan2(x, y) * 180 / Math.PI + 360) % 360) : null,
    });
  });

  return {
    asOf: end, point: { lat, lon }, zone, history, wind, windStation: st?.name ?? null,
    sources: {
      danger: `${center.name} via avalanche.org public API`,
      wind: st ? `${st.name}, saved nightly` : null,
      windLoading: `${WIND_LOADING_MPH} mph+ (Avalanche Canada glossary, wind transport)`,
    },
  };
}

/** Remake one data file now (the handler's background run, `yarn refresh <region> <file>`) */
export const refresh = (env, name, opts) => refreshFile(env, FILES, name, opts);
/** Remake every expired data file of the region (`yarn refresh <region>`; with force, all of them) */
export const refreshRegion = (env, opts) => refreshAll(env, FILES, opts);
