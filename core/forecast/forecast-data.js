// Resort forecast data: fetches public model, ensemble, NWS and SNOTEL data and runs the snow maths
// in snow.js. Used by forecast.html (full page), resorts.html (all points), backcountry.html (map
// markers, route checks, avalanche sheet) and the nightly scorecard run (server/index.js), which
// imports it too. The region's config (virtual:site, from its region.config.ts) names the primary point
// (the scorecard and the nightly corrections), its SNOTEL station and the time zone.

import SITE from 'virtual:site';
import { SNOW } from './snow.js';

export const PRIMARY = SITE.region.forecast.primary;
// Points that had no calibration when the site was built (yarn check warns): their forecast is the raw blend
// of the models (no per-model factors, equal weights, no temperature bias), labelled on the pages
// (UNCALIBRATED_NOTE). A rebuild once data/<id>_calibration.json lands switches them over.
export const calibrated = id => !(SITE.uncalibrated || []).includes(id);
export const UNCALIBRATED_NOTE = 'Not calibrated yet: this is the raw blend of the weather models. Corrections measured against the nearest SNOTEL station come with an update.';
// The primary point's forecast point (data/resorts.json)
const POINT = SITE.region.forecast.point;
// Where the temperature correction is measured, and where the scorecard checks
const STATION = SITE.region.forecast.station;
const TZ = SITE.atlas.timeZone;
const DAYS = 15;
export const POWDER_IN = 6;
// From this day on, snow and water are the average of all ensemble runs (see build())
const ENSEMBLE_FROM_DAY = 5;
// How far off the corrected temperature typically is while it falls: measured in the Utah original
// of this app (its tools/backtest_snow.mjs: the blend 2.1°F off on average in 1,506 wet hours at
// Alta's Atwater SNOTEL, 1 day ahead); not yet re-measured in Colorado. The middle half of normal errors spans ±0.85 of that average miss, so
// ±1.8°F. Near freezing that decides rain or snow, so the likely range also runs the forecast this
// much warmer and colder.
const TEMP_SPREAD_F = 1.8;

// fast: updated every hour upstream, so the server asks for it with every forecast file; the others get new
// runs every 6–12 hours and are asked for every freshness.globalModelsH (server/index.js forecastFile)
export const MODELS = [
  { id: 'ncep_nbm_conus', name: 'NBM', long: 'NOAA National Blend of Models', color: 'var(--s1)', fast: true },
  { id: 'ecmwf_ifs025', name: 'ECMWF', long: 'European model (IFS 0.25°)', color: 'var(--s2)' },
  { id: 'gfs_global', name: 'GFS', long: 'NOAA Global Forecast System', color: 'var(--s3)' },
  { id: 'gem_seamless', name: 'GEM', long: 'Canadian model (2.5 km HRDPS for the first two days)', color: 'var(--s4)' },
];
// Each ensemble is corrected with the factor measured for its parent model. The GFS ensemble
// stays on one grid throughout, so its correction is held at the 4-day value, before the
// deterministic GFS's day-5 jump.
const ENSEMBLES = [
  { id: 'ecmwf_ifs025', suffix: 'ecmwf_ifs025_ensemble', parent: 'ecmwf_ifs025', maxLead: 7, name: 'ECMWF ensemble' },
  { id: 'gfs025', suffix: 'ncep_gefs025', parent: 'gfs_global', maxLead: 4, name: 'GFS ensemble' },
];
// Calibration is by lead day 1–7; later days reuse day 7
const leadOf = hoursAhead => Math.min(7, Math.max(1, Math.ceil((hoursAhead + 1) / 24)));
const factorAt = (calib, model, lead) => calib?.factors?.[model]?.[lead] ?? 1;
const weightsAt = (calib, lead) => Object.fromEntries(MODELS.map(m => [m.id, calib?.blend_weights?.[m.id]?.[lead] ?? 1]));
// Temperature correction (°F to add), measured at the resort's SNOTEL in 3-hour blocks of local
// standard time (SNOTEL's clock: MST in Colorado; mstOf also gives PST, as US
// daylight-saving rules are the same in both). Two parts, averaged: a by-month table from the calibration, and a rolling
// 14-day bias per lead day that the nightly run re-measures (absent locally: table only).
// The bias swings with the season and snow cover, so neither works well alone.
function isDst(date) {
  // US rules: second Sunday of March to first Sunday of November
  const y = +date.slice(0, 4);
  const nthSunday = (m, n) => { const d = new Date(Date.UTC(y, m, 1)); return 1 + (7 - d.getUTCDay()) % 7 + 7 * (n - 1); };
  const start = `${y}-03-${String(nthSunday(2, 2)).padStart(2, '0')}`, end = `${y}-11-${String(nthSunday(10, 1)).padStart(2, '0')}`;
  return date >= start && date < end;
}
function mstOf(key) {
  const h = (hourOf(key) - (isDst(dateOf(key)) ? 1 : 0) + 24) % 24;
  return { month: +key.slice(5, 7), block: Math.floor(h / 3) };
}
// `wet`: the model has 0.01"+ this hour. Sensors read closer to the models while it snows than on
// clear nights, so storm hours get the calibration's storm-hour adjustment on top.
function tempBiasAt(calib, roll, model, lead, key, wet = false) {
  const { month, block } = mstOf(key);
  const a = calib?.temperature_bias_month_3h?.[model]?.[month]?.[block] ?? 0;
  const b = roll?.[model]?.[lead]?.[block];
  return (b == null ? a : (a + b) / 2) + (wet ? calib?.temperature_wet_adjust?.[model]?.adjust ?? 0 : 0);
}
// Rolling bias: mean observed − forecast over the 14 days before `asOf`, per model, lead day and
// 3-hour MST block. `prev` is Open-Meteo Previous Runs hourly data at the primary SNOTEL (timezone GMT);
// `obs` maps UTC hour keys to its °F. Shared by the server and tools/backfill_scorecard.mjs.
function rollingTempBias(prev, obs, asOf, days = 14) {
  const out = {}, from = asOf - days * 864e5;
  for (const m of MODELS) {
    out[m.id] = {};
    for (let lead = 1; lead <= 7; lead++) {
      const sum = Array(8).fill(0), n = Array(8).fill(0);
      const f = prev[`temperature_2m_previous_day${lead}_${m.id}`];
      prev.time.forEach((t, i) => {
        const ms = Date.parse(t + ':00Z');
        if (ms < from || ms >= asOf || f?.[i] == null || obs[t] == null) return;
        const blk = Math.floor(((new Date(ms).getUTCHours() - 7 + 24) % 24) / 3);
        sum[blk] += obs[t] - f[i]; n[blk]++;
      });
      out[m.id][lead] = sum.map((v, k) => n[k] >= 10 ? Math.round(v / n[k] * 100) / 100 : null);
    }
  }
  return out;
}
// Storm direction from the 700 mb wind; sectors match tools/calibrate.py
function flowSector(deg) {
  if (deg == null) return null;
  if (deg >= 285 || deg < 15) return 'NW';
  if (deg >= 225) return 'W';
  if (deg >= 135) return 'SW';
  return 'other';
}
const directionAt = (calib, model, sector) => (sector && calib?.direction_multipliers?.[model]?.[sector]) || 1;
const HOURLY_VARS = ['precipitation', 'temperature_2m', 'temperature_700hPa', 'apparent_temperature', 'relative_humidity_2m',
  'wind_speed_10m', 'wind_direction_10m', 'wind_gusts_10m', 'cloud_cover', 'freezing_level_height',
  'wind_direction_700hPa', 'wind_speed_700hPa'];
// What one request counts as against Open-Meteo's free 10,000 calls a day (https://open-meteo.com/en/pricing):
// variables / 10 (at least 1) × days / 14 (at least 1); the days are the forecast and the day before. How
// it counts ensemble members isn't stated, so ensembles are counted as if each member were a model (51
// ECMWF + 31 GEFS), the high end. Read by the server's daily ceiling and by `yarn budget`.
const OM_DAYS = Math.max(1, (DAYS + 2) / 14);
const omModels = n => Math.max(1, HOURLY_VARS.length * n / 10) * OM_DAYS;
const FAST = MODELS.filter(m => m.fast), GLOBAL = MODELS.filter(m => !m.fast);
export const OM_WEIGHT = {
  det: omModels(MODELS.length),        // every model in one request (the page's)
  fast: omModels(FAST.length),         // the server's two: the hourly models, and the global ones
  global: omModels(GLOBAL.length),
  ens: Math.max(1, 2 * 82 / 10) * OM_DAYS,
  ensLow: Math.max(1, 2 * ENSEMBLES.length / 10) * OM_DAYS,
};


// ---------- time ----------
// Hour keys ('2026-11-14T06:00') are local time at the point (Mountain for all three)
const keyFmts = {};
export function localKey(date, tz = TZ) {
  keyFmts[tz] ||= new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23' });
  const p = Object.fromEntries(keyFmts[tz].formatToParts(date).map(x => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}T${p.hour}:00`;
}
export const dateOf = k => k.slice(0, 10);
export const hourOf = k => +k.slice(11, 13);
export function addDays(d, n) {
  const t = new Date(d + 'T12:00:00Z'); t.setUTCDate(t.getUTCDate() + n);
  return t.toISOString().slice(0, 10);
}
const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
export const dow = d => DOW[new Date(d + 'T12:00:00Z').getUTCDay()];
export const dom = d => +d.slice(8, 10);
export const hourLabel = h => h === 0 ? '12a' : h < 12 ? `${h}a` : h === 12 ? '12p' : `${h - 12}p`;
// An hour's snow and water fell in the hour ENDING at its key (Open-Meteo's and Alta's plot alike), so
// the 18:00 hour (5 to 6 pm) closes the day and the 06:00 hour closes the night. For the day or
// period a clock time is in, ask for the key of the hour it ends (build's endKey).
// OpenSnow's convention: a day's snow is the night before plus the day itself (6 pm to 6 pm)
export const skiDay = k => hourOf(k) > 18 ? addDays(dateOf(k), 1) : dateOf(k);
// 12-hour periods: day 6 am–6 pm, night 6 pm–6 am (named for the evening it starts)
function periodOf(k) {
  const h = hourOf(k), d = dateOf(k);
  if (h > 6 && h <= 18) return `${d}D`;
  return `${h > 18 ? d : addDays(d, -1)}N`;
}

// NWS grid values cover ranges like "2026-10-20T22:00:00+00:00/PT2H"; spread them onto local hours.
// An amount (spread) goes on the key each hour ends at, like the models' hours.
function expandNws(series, { spread = false, scale = 1, tz = TZ } = {}) {
  const out = {};
  for (const { validTime, value } of series?.values || []) {
    if (value == null) continue;
    const [start, dur] = validTime.split('/');
    const m = dur.match(/P(?:(\d+)D)?(?:T(?:(\d+)H)?)?/);
    const hours = (+(m[1] || 0)) * 24 + (+(m[2] || 0)) || 1;
    const t0 = new Date(start).getTime();
    for (let i = 0; i < hours; i++) out[localKey(new Date(t0 + (spread ? i + 1 : i) * 3600e3), tz)] = value * scale / (spread ? hours : 1);
  }
  return out;
}

// ---------- NWS winter storm alerts (kept off the alert banner) ----------
export const SNOW_ALERT = /winter storm|winter weather|blizzard|heavy snow|snow squall|lake effect/i;

// Where the region's own files (data/, fc/, api/) come from: beside the page on the region's own pages, or the
// region's address when its cards are drawn on another page (/favorites/: entries/cards.js sets it)
let BASE = null;
export const setBase = b => { BASE = b; };
const own = p => BASE ? new URL(p, BASE).href : p;

// ---------- resorts ----------
let resortsP = null;
export async function loadResorts() {
  resortsP ||= getJSON(own('data/resorts.json')).then(c => c.resorts.map(r => ({ ...r, tz: r.tz || TZ, point: pointOf(r) })))
    .catch(e => { resortsP = null; throw e; });
  return resortsP;
}
// A resorts.json entry's forecast point, with the height in metres and the time zone Open-Meteo is asked for
export const pointOf = r => ({ ...r.point, elevM: Math.round(r.point.ft * 0.3048), tz: r.tz || TZ });
export const resortById = async id => { const rs = await loadResorts(); return rs.find(r => r.id === id) || rs[0]; };
// Two letters for a point's badge: resorts.json `initials`, else the first two of its name
export const initialsOf = r => r.initials || r.name.slice(0, 2).toUpperCase();

// ---------- fetching ----------
export const CACHE_MIN = 20;
// Sources the forecast can do without: a fetch missing only these is still saved and isn't "down"
export const OPTIONAL = ['corrections', 'snotel', 'report', 'reported'];
// An older saved forecast is still drawn at once while a fresh one loads (see fetchAll's onSaved)
const SAVED_MAX_H = 48;

export async function getJSON(url, ms = 12000) {
  // Time out so one slow source (USDA's SNOTEL server sometimes hangs) can't hold up the page
  const r = await fetch(url, { headers: { Accept: 'application/geo+json, application/json' }, signal: AbortSignal.timeout(ms) });
  if (!r.ok) throw new Error(`${r.status} from ${new URL(url).host}`);
  return r.json();
}

function omQuery(extra, point = POINT) {
  const q = new URLSearchParams({
    latitude: point.lat, longitude: point.lon, elevation: point.elevM, forecast_days: 16, timezone: point.tz || TZ,
    temperature_unit: 'fahrenheit', wind_speed_unit: 'mph', precipitation_unit: 'inch', ...extra,
  });
  return q.toString();
}

// The Open-Meteo queries a point's forecast is made from: the models (det) and their ensembles. The server
// asks for the models in two parts, the hourly ones (fast) and the global ones (global), each as often as
// it changes, and joins them (joinModels) into what det gives.
const MODELS_OF = { det: MODELS, fast: FAST, global: GLOBAL };
export const forecastQuery = (kind, pt) => kind === 'ensemble'
  ? omQuery({ hourly: 'precipitation,temperature_2m', models: ENSEMBLES.map(e => e.id).join(','), past_days: 1 }, pt)
  : omQuery({ hourly: HOURLY_VARS.join(','), models: MODELS_OF[kind].map(m => m.id).join(','), past_days: 1 }, pt);

// Model replies for parts of MODELS joined into one, as if all were asked at once: on the first reply's
// hours (the parts may have been asked hours apart), each variable named <variable>_<model> as Open-Meteo
// names them when several models are asked (a reply for one model leaves the model off)
export function joinModels(parts) {
  const time = parts[0].reply.hourly.time;
  /** @type {Record<string, any>} */
  const hourly = { time };
  /** @type {Record<string, any>} */
  const units = { time: parts[0].reply.hourly_units?.time };
  for (const { reply, kind } of parts) {
    const one = MODELS_OF[kind].length === 1 && MODELS_OF[kind][0].id;
    const named = k => one && !k.endsWith(`_${one}`) ? `${k}_${one}` : k;
    const at = new Map(reply.hourly.time.map((t, i) => [t, i]));
    const rows = time.map(t => at.get(t));
    for (const [k, v] of Object.entries(reply.hourly)) if (k !== 'time') hourly[named(k)] = rows.map(i => i == null ? null : v[i] ?? null);
    for (const [k, v] of Object.entries(reply.hourly_units || {})) if (k !== 'time') units[named(k)] = v;
  }
  return { ...parts[0].reply, hourly, hourly_units: units };
}

// Pages served by the site (not opened from a file) can read its data files (siteFile)
const ON_SITE = typeof document !== 'undefined' && /^https?:$/.test(location.protocol);

// The sources asked from the page itself, only when the site's file can't be had (fetchDirect). Each
// visitor asks from their own internet address, so nothing here goes through the site's server or
// counts against its Open-Meteo ceiling (the site's proxies for these were removed on 2026-12-24).
// Model forecasts: when Open-Meteo's forecast server doesn't answer (it hung for hours on 2026-11-13,
// and it turns away an address that's used up its share), its Previous Runs server, whose plain
// variables are the same latest run, lacking only some models' freezing level, which the blend then
// takes from the models that have it. If both fail, the first reason is the one reported.
async function getForecast(query) {
  try { return await getJSON('https://api.open-meteo.com/v1/forecast?' + query, 6000); }
  catch (e) { return getJSON('https://previous-runs-api.open-meteo.com/v1/forecast?' + query).catch(() => { throw e; }); }
}
const getEnsemble = query => getJSON('https://ensemble-api.open-meteo.com/v1/ensemble?' + query);

// The three things the page takes from the NWS: the point's grid cell, its alerts and the office's
// forecast discussion
const NWS_API = 'https://api.weather.gov/';
const NWS = {
  grid: r => getJSON(`${NWS_API}gridpoints/${r.nws}`),
  alerts: r => getJSON(`${NWS_API}alerts/active?point=${r.point.lat},${r.point.lon}`),
  afd: r => getJSON(`${NWS_API}products/types/AFD/locations/${r.nws.split('/')[0]}`).then(l => getJSON(l['@graph'][0]['@id'])),
};
const getNws = (what, r) => NWS[what](r);

// onSaved(forecast): called first with the last saved forecast when it's too old to use as is but
// under SAVED_MAX_H, so the page can draw it at once (marked saved: true): on one bar of signal the
// fresh fetch can take 20 s or fail.
// region: take the point from the region's file of every point (fc/points.json), for a page that shows
// them all: one request instead of one a point.
export async function fetchAll(force, resortId = PRIMARY, onSaved, { region = false } = {}) {
  const r = await resortById(resortId);
  // A saved copy carries its calibration, so a new version makes old copies go
  const cacheKey = `${r.id}-forecast-co1`;
  if (!force) {
    let c = null;
    try { c = JSON.parse(localStorage.getItem(cacheKey)); } catch { /* storage unavailable: fetch fresh */ }
    if (c?.data && Date.now() - c.at < CACHE_MIN * 60e3) return { ...c, resort: r };
    if (c?.data && onSaved && Date.now() - c.at < SAVED_MAX_H * 3600e3) onSaved({ ...c, resort: r, saved: true });
  }
  // The site's own copy first (fetchSiteFile): one small file for everyone, made hourly. Only when it's
  // missing or old does this page ask the sources itself.
  const file = (region && await fromPointsFile(r, force)) || await fetchSiteFile(r);
  if (file) {
    try { localStorage.setItem(cacheKey, JSON.stringify(file)); } catch { /* quota or private mode */ }
    return { ...file, resort: r };
  }
  return fetchDirect(r, cacheKey);
}

// The site's finished forecast for a point (<region path>/fc/<id>.json, made by the server when asked:
// core/server/files.js), with the alerts, discussion and SNOTEL readings the page shows. The server serves
// an expired file for up to freshness.staleH hours while it remakes it, so a file older than that (and an
// hour's grace) means the server can't get a new one: the page then asks the sources itself.
export const FILE_MAX_H = SITE.freshness.staleH + 1;
// One of the data files (fc/<name>.json), or null when it's missing or older than FILE_MAX_H. Waits up to
// 55 s: a file nobody has asked for lately is made while the first visitor waits (a few seconds; the
// avalanche files up to a minute, avalanche.org's map layer being slow), and CloudFront gives up at 60.
export async function siteFile(name) {
  if (!ON_SITE) return null;
  try {
    const f = await getJSON(own(`fc/${name}.json`), 55000);
    return Date.now() - Date.parse(f.at) < FILE_MAX_H * 3600e3 ? f : null;
  } catch { return null; }
}
async function fetchSiteFile(r) {
  return usable(await siteFile(encodeURIComponent(r.id)));
}
// The region's file, asked once for all the points a page draws at once (kept a minute, so a page left
// open asks again on its next refresh)
let points = null;
function pointsFile() {
  if (!points || Date.now() - points.at > 60e3) points = { at: Date.now(), file: siteFile('points') };
  return points.file;
}
// A point from the region's file, or null (missing, or too old), when the page asks for the point's own
async function fromPointsFile(r, force) {
  if (force && points && Date.now() - points.at > 5e3) points = null;
  const f = (await pointsFile())?.points?.[r.id];
  return f && Date.now() - Date.parse(f.at) < FILE_MAX_H * 3600e3 ? usable(f) : null;
}
function usable(f) {
  if (f?.v !== FILE_VERSION || !f.built) return null;
  return { at: Date.parse(f.at), site: true, errors: f.errors || {}, data: { built: f.built, alerts: f.alerts, afd: f.afd, snotel: f.snotel, reported: f.reported } };
}

// Each source asked from this page (the way every page worked before the data files)
async function fetchDirect(r, cacheKey) {
  const today = localKey(new Date(), r.tz).slice(0, 10);
  const pt = r.point;
  const jobs = {
    calib: calibrated(r.id) ? getJSON(own(`data/${r.id}_calibration.json`)) : Promise.resolve(null),
    // Temperature and wind corrections re-learned nightly by the nightly scorecard run, for the primary
    // resort only (absent when running locally)
    ...(r.id === PRIMARY ? { corrections: getJSON(own('api/corrections')) } : {}),
    // From yesterday, so today's ski day has its evening before (6 pm to midnight) too
    det: getForecast(forecastQuery('det', pt)),
    ens: getEnsemble(forecastQuery('ensemble', pt)),
    nws: getNws('grid', r),
    alerts: getNws('alerts', r),
    // Forecast discussion from the point's NWS office (the office comes with the gridpoint lookup)
    afd: getNws('afd', r),
    snotel: getJSON(`https://wcc.sc.egov.usda.gov/awdbRestApi/services/v1/data?stationTriplets=${r.snotel.triplet}&elements=SNWD,WTEQ,PREC,TOBS&duration=DAILY`
      + `&beginDate=${addDays(today, -31)}&endDate=${today}`, 8000),
  };
  // SNOTEL only feeds the measured readings, so it gets as long as the forecast takes plus a moment:
  // when USDA's server hangs (Dec 2026), the page doesn't wait for it
  const { snotel, ...rest } = jobs;
  /** @type {Record<string, Promise<any>>} */
  const forecastJobs = rest;
  const late = new Promise((_, no) => { snotel.catch(() => {}); Promise.allSettled(Object.values(forecastJobs)).then(() => setTimeout(() => no(new Error('signal timed out')), 1500)); });
  forecastJobs.snotel = Promise.race([snotel, late]);
  const names = Object.keys(forecastJobs);
  const settled = await Promise.allSettled(Object.values(forecastJobs));
  const out = { at: Date.now(), data: {}, errors: {} };
  settled.forEach((s, i) => s.status === 'fulfilled' ? (out.data[names[i]] = s.value) : (out.errors[names[i]] = String(s.reason?.message || s.reason)));
  if (out.data.afd) out.data.afd = { productText: out.data.afd.productText, issuanceTime: out.data.afd.issuanceTime };
  if (out.data.nws) {
    const p = out.data.nws.properties;
    out.data.nws = { snowLevel: p.snowLevel, snowfallAmount: p.snowfallAmount, probabilityOfPrecipitation: p.probabilityOfPrecipitation, updateTime: p.updateTime };
  }
  // Only cache a complete fetch, so one source's hiccup isn't kept for the whole cache window
  // (the corrections endpoint doesn't exist on a local server, so it doesn't count). SNOTEL doesn't
  // count either: the forecast doesn't use it, and USDA's server can be down for hours (Dec 2026),
  // which would otherwise make every open wait out its timeout again. Its readings come back with
  // the next fetch after CACHE_MIN.
  if (!Object.keys(out.errors).filter(k => !OPTIONAL.includes(k)).length) {
    try { localStorage.setItem(cacheKey, JSON.stringify(out)); } catch { /* quota or private mode */ }
  }
  return { ...out, resort: r };
}

// ---------- model maths ----------
/** @param {{ data: any, errors?: Record<string, string> }} input */
export function build({ data, errors }) {
  if (data.built) return rebase(data.built);
  const calib = data.calib;
  const det = data.det?.hourly;
  if (!det) throw new Error(`Model forecast unavailable${errors?.det ? ` (${errors.det})` : ''}`);
  // Freezing levels come in feet when asked in inches and mph (omQuery), as each model's unit says; in
  // meters otherwise
  const units = data.det.hourly_units || {};
  const toFt = m => (units[`freezing_level_height_${m.id}`] ?? units.freezing_level_height) === 'm' ? 3.28084 : 1;

  // Open-Meteo answers in the time zone it was asked for, which is the resort's
  const tz = data.det.timezone || TZ;
  const nowKey = localKey(new Date(), tz);
  const endKey = localKey(new Date(Date.now() + 3600e3), tz);   // the hour under way, by when it ends
  const today = dateOf(nowKey);
  const snowLevel = expandNws(data.nws?.snowLevel, { scale: 3.28084, tz });
  const nwsSnow = expandNws(data.nws?.snowfallAmount, { spread: true, scale: 1 / 25.4, tz });

  // Ensemble members: precipitation_member07_ncep_gefs025 etc.; the control run has no member tag.
  const members = [];
  const eh = data.ens?.hourly;
  if (eh) {
    for (const e of ENSEMBLES) {
      for (const k of Object.keys(eh)) {
        if (!k.startsWith('precipitation') || !k.endsWith(e.suffix)) continue;
        const tk = 'temperature_2m' + k.slice('precipitation'.length);
        if (eh[tk]) members.push({ ens: e, p: eh[k], t: eh[tk] });
      }
    }
  }
  const ensIndex = eh ? Object.fromEntries(eh.time.map((t, i) => [t, i])) : {};
  const nowIdx = Math.max(0, det.time.indexOf(nowKey));
  const windFactor = data.corrections?.wind?.active ? data.corrections.wind : null;
  const roll = data.corrections?.temperature?.bias || null;
  // Measured snow-to-water ratios, where a calibration has one (none of the Colorado points does yet,
  // so they use Kuchera)
  const table = calib?.snow_ratio || null;
  // Hours already measured by a point's own report (data.report.hourly; none of the Colorado points has one) count what fell, for every model,
  // ensemble run and NWS alike, so a day under way is what fell so far plus the forecast for the
  // rest. Open-Meteo's hours and the report's both end at their time.
  const measured = {};
  for (const o of data.report?.hourly || []) if (o.t <= nowKey && o.snow != null && o.water != null) measured[o.t] = o;

  // Storm direction per calendar day: speed-weighted mean 700 mb wind across the models that
  // have it (NBM doesn't), the same daily measure the calibration used
  const flowAcc = {};
  det.time.forEach((t, i) => {
    for (const m of MODELS) {
      const wd = det[`wind_direction_700hPa_${m.id}`]?.[i], ws = det[`wind_speed_700hPa_${m.id}`]?.[i];
      if (wd == null || ws == null) continue;
      const a = flowAcc[dateOf(t)] ||= [0, 0];
      a[0] += ws * Math.sin(wd * Math.PI / 180); a[1] += ws * Math.cos(wd * Math.PI / 180);
    }
  });
  const flowDeg = Object.fromEntries(Object.entries(flowAcc).map(([d, [x, y]]) => [d, (Math.atan2(x, y) * 180 / Math.PI + 360) % 360]));

  const hours = det.time.map((t, i) => {
    const lead = leadOf(i - nowIdx);
    const obs = measured[t];
    const weights = weightsAt(calib, lead);
    const sector = flowSector(flowDeg[dateOf(t)]);
    const per = {};
    for (const m of MODELS) {
      const g = v => det[`${v}_${m.id}`]?.[i] ?? null;
      const bias = tempBiasAt(calib, roll, m.id, lead, t, (det[`precipitation_${m.id}`]?.[i] ?? 0) >= 0.01);
      const x = {
        water: g('precipitation'), tempRaw: g('temperature_2m'), temp700F: g('temperature_700hPa'),
        app: g('apparent_temperature'), rh: g('relative_humidity_2m'), ws: g('wind_speed_10m'),
        wd: g('wind_direction_10m'), wg: g('wind_gusts_10m'), cc: g('cloud_cover'),
        fz: g('freezing_level_height') == null ? null : g('freezing_level_height') * toFt(m),
      };
      x.tempF = x.tempRaw == null ? null : x.tempRaw + bias;
      if (x.app != null) x.app += bias;
      x.k = factorAt(calib, m.id, lead) * directionAt(calib, m.id, sector);
      x.res = SNOW.hour(x, x.k, table);
      if (obs && x.res) x.res = { ...x.res, snow: obs.snow, water: obs.water };
      per[m.id] = x;
    }
    const pick = f => Object.fromEntries(MODELS.map(m => [m.id, f(per[m.id])]));
    const detSnow = SNOW.blend(pick(x => x.res?.snow), weights);
    let snow = detSnow;
    let water = SNOW.blend(pick(x => x.res?.water), weights);
    const wet = Object.fromEntries(MODELS.map(m => [m.id, per[m.id].res && per[m.id].res.water > 0.002 ? per[m.id].res.slr : null]));
    const frac = SNOW.blend(pick(x => x.res?.frac), weights);

    const ei = ensIndex[t];
    // From day 5 a single run is too noisy to lean on: its correction factor grows (GFS ×1.9–5,
    // ECMWF ×2.9 at Alta, in the Utah original), so one run's extreme storm became 30"+ days the ensembles didn't back.
    // Snow and water come from the average of all ensemble runs instead, each corrected the same
    // way as the "likely range" below (hours where no run reports anything count as dry, never as
    // a single-run fallback)
    if (i - nowIdx >= (ENSEMBLE_FROM_DAY - 1) * 24 && members.length) {
      let s = 0, w = 0;
      for (const mb of members) {
        if (ei == null || mb.p[ei] == null || mb.t[ei] == null) continue;
        const ml = Math.min(lead, mb.ens.maxLead);
        const r = SNOW.hour({ water: mb.p[ei], tempF: mb.t[ei] + tempBiasAt(calib, roll, mb.ens.parent, ml, t, mb.p[ei] >= 0.01) },
          factorAt(calib, mb.ens.parent, ml) * directionAt(calib, mb.ens.parent, sector), table);
        s += r.snow; w += r.water;
      }
      snow = s / members.length; water = w / members.length;
    }

    // The same hour run TEMP_SPREAD_F warmer and colder, as a share of the blend's snow, applied to
    // the snow shown (the ensemble average from day 5)
    const shifted = dT => SNOW.blend(pick(x => x.res ? SNOW.hour({ ...x, tempF: x.tempF + dT }, x.k, table).snow : null), weights);
    const kWarm = !obs && detSnow > 0.001 ? shifted(TEMP_SPREAD_F) / detSnow : 1;
    const kCold = !obs && detSnow > 0.001 ? shifted(-TEMP_SPREAD_F) / detSnow : 1;

    // Ensemble chance of 0.01"+ in the 3 hours centred on this one
    let chance = null;
    if (ei != null && members.length) {
      let wetN = 0, n = 0;
      for (const mb of members) {
        const a = [mb.p[ei - 1], mb.p[ei], mb.p[ei + 1]].filter(v => v != null);
        if (!a.length) continue;
        n++; if (a.reduce((s, v) => s + v, 0) >= 0.01) wetN++;
      }
      chance = n ? 100 * wetN / n : null;
    }

    const wsRaw = SNOW.blend(pick(x => x.ws), weights), wgRaw = SNOW.blend(pick(x => x.wg), weights);
    return {
      t, lead, sector, per, snow, water, frac,
      snowWarm: snow == null ? null : snow * kWarm, snowCold: snow == null ? null : snow * kCold,
      slr: !obs && snow > 0.02 ? SNOW.blend(wet, weights) : null,
      measured: !!obs,
      tempF: SNOW.blend(pick(x => x.tempF), weights),
      tempRaw: SNOW.blend(pick(x => x.tempRaw), weights),
      app: SNOW.blend(pick(x => x.app), weights),
      rh: SNOW.blend(pick(x => x.rh), weights),
      wsRaw, wgRaw,
      ws: wsRaw == null ? null : wsRaw * (windFactor?.speed ?? 1),
      wd: SNOW.blendDirection(pick(x => x.wd), weights),
      wg: wgRaw == null ? null : wgRaw * (windFactor?.gust ?? 1),
      cc: SNOW.blend(pick(x => x.cc), weights),
      fz: SNOW.blend(pick(x => x.fz), weights),
      snowLevel: snowLevel[t] ?? null,
      nwsSnow: obs ? obs.snow : nwsSnow[t] ?? null,
      chance,
    };
  });

  // Share of the water that falls as snow, weighted by how much falls each hour (null when dry)
  const wetFrac = hs => {
    let w = 0, s = 0;
    for (const h of hs) if (h.water > 0 && h.frac != null) { w += h.water; s += h.water * h.frac; }
    return w >= 0.005 ? s / w : null;
  };

  // Per-member snow by ski day and by 12-hour period
  const memberDay = members.map(() => ({}));
  const memberPeriod = members.map(() => ({}));
  const memberPeriodWater = members.map(() => ({}));
  if (eh) {
    const ensNow = Math.max(0, eh.time.indexOf(nowKey));
    eh.time.forEach((t, i) => {
      const day = skiDay(t), per = periodOf(t), lead = leadOf(i - ensNow);
      members.forEach((mb, j) => {
        const obs = measured[t];
        const w = obs ? obs.water : mb.p[i], tf = mb.t[i];
        if (w == null || tf == null) return;
        const ml = Math.min(lead, mb.ens.maxLead);
        const s = obs ? obs.snow : SNOW.hour({ water: w, tempF: tf + tempBiasAt(calib, roll, mb.ens.parent, ml, t, w >= 0.01) },
          factorAt(calib, mb.ens.parent, ml) * directionAt(calib, mb.ens.parent, flowSector(flowDeg[dateOf(t)])), table).snow;
        memberDay[j][day] = (memberDay[j][day] || 0) + s;
        memberPeriod[j][per] = (memberPeriod[j][per] || 0) + s;
        memberPeriodWater[j][per] = (memberPeriodWater[j][per] || 0) + w;
      });
    });
  }
  const spread = (byMember, key) => {
    const v = byMember.map(m => m[key]).filter(x => x != null).sort((a, b) => a - b);
    if (v.length < 10) return null;
    return {
      n: v.length, p10: SNOW.quantile(v, 0.1), p25: SNOW.quantile(v, 0.25), p50: SNOW.quantile(v, 0.5),
      p75: SNOW.quantile(v, 0.75), p90: SNOW.quantile(v, 0.9),
      pPowder: 100 * v.filter(x => x >= POWDER_IN).length / v.length,
      pInch: 100 * v.filter(x => x >= 1).length / v.length,
    };
  };

  // Days
  const days = [];
  const memberRun = members.map(() => 0);
  for (let d = 0; d < DAYS; d++) {
    const date = addDays(today, d);
    const hs = hours.filter(h => skiDay(h.t) === date);
    const sum = f => hs.reduce((s, h) => s + (f(h) || 0), 0);
    const covered = f => hs.some(h => f(h) != null);
    const byModel = Object.fromEntries(MODELS.map(m => [m.id,
      covered(h => h.per[m.id].res) ? sum(h => h.per[m.id].res?.snow) : null]));
    const rawWater = Object.fromEntries(MODELS.map(m => [m.id,
      covered(h => h.per[m.id].water) ? sum(h => h.per[m.id].water) : null]));
    // Running total per ensemble run, so the chart's band is a real cumulative range
    const runs = [];
    memberDay.forEach((md, j) => { if (md[date] != null) { memberRun[j] += md[date]; runs.push(memberRun[j]); } });
    runs.sort((a, c) => a - c);
    days.push({
      cum: runs.length >= 10 ? { p10: SNOW.quantile(runs, 0.1), p90: SNOW.quantile(runs, 0.9) } : null,
      date, snow: covered(h => h.snow) ? sum(h => h.snow) : null, water: covered(h => h.water) ? sum(h => h.water) : null,
      snowWarm: covered(h => h.snowWarm) ? sum(h => h.snowWarm) : null, snowCold: covered(h => h.snowCold) ? sum(h => h.snowCold) : null,
      frac: wetFrac(hs),
      byModel, rawWater, sector: flowSector(flowDeg[date]),
      nws: covered(h => h.nwsSnow) && hs.filter(h => h.nwsSnow != null).length >= 18 ? sum(h => h.nwsSnow) : null,
      ens: spread(memberDay, date),
    });
  }

  // 12-hour periods, starting with the one we're in
  const periods = [];
  const firstPer = periodOf(endKey);
  const perKeys = [...new Set(hours.map(h => periodOf(h.t)))];
  for (const pk of perKeys.slice(perKeys.indexOf(firstPer), perKeys.indexOf(firstPer) + DAYS * 2)) {
    const hs = hours.filter(h => periodOf(h.t) === pk);
    if (hs.length < 6) continue;
    const vals = f => hs.map(f).filter(v => v != null);
    const mean = f => { const v = vals(f); return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null; };
    const isDay = pk.endsWith('D');
    const temps = vals(h => h.tempF), apps = vals(h => h.app);
    const snow = vals(h => h.snow).reduce((a, b) => a + b, 0);
    const snowWarm = vals(h => h.snowWarm).reduce((a, b) => a + b, 0), snowCold = vals(h => h.snowCold).reduce((a, b) => a + b, 0);
    const water = vals(h => h.water).reduce((a, b) => a + b, 0);
    let chance = null;
    if (members.length) {
      const w = memberPeriodWater.map(m => m[pk]).filter(v => v != null);
      if (w.length >= 10) chance = 100 * w.filter(v => v >= 0.01).length / w.length;
    }
    const slrHours = hs.filter(h => h.slr != null && h.snow > 0.02);
    periods.push({
      key: pk, date: pk.slice(0, 10), isDay,
      tempF: temps.length ? (isDay ? Math.max(...temps) : Math.min(...temps)) : null,
      app: apps.length ? (isDay ? Math.max(...apps) : Math.min(...apps)) : null,
      snow, water, snowWarm, snowCold, frac: wetFrac(hs), chance,
      slr: slrHours.length ? slrHours.reduce((s, h) => s + h.slr * h.snow, 0) / slrHours.reduce((s, h) => s + h.snow, 0) : null,
      snowLevel: mean(h => h.snowLevel), fz: mean(h => h.fz),
      rh: mean(h => h.rh), ws: mean(h => h.ws), wd: SNOW.blendDirection(Object.fromEntries(hs.map((h, i) => [i, h.wd])), Object.fromEntries(hs.map((h, i) => [i, h.ws || 0.1]))),
      wg: vals(h => h.wg).length ? Math.max(...vals(h => h.wg)) : null, cc: mean(h => h.cc),
      ens: spread(memberPeriod, pk),
    });
  }

  return {
    hours: hours.filter(h => dateOf(h.t) >= today && dateOf(h.t) < addDays(today, DAYS)), allHours: hours,
    days, periods, nowKey, today, skiToday: skiDay(endKey), calib, windFactor, memberCount: members.length,
  };
}

// ---------- the site's finished forecast (server/index.js forecasts) ----------
// build()'s result cut to what the pages draw, numbers rounded: about a tenth of the sources' size,
// since the ensemble runs (most of it) arrive only as their spread. Pages bring it to the current hour
// with rebase().
export const FILE_VERSION = 1;
const HOUR_FIELDS = ['t', 'snow', 'water', 'frac', 'snowWarm', 'snowCold', 'slr', 'measured', 'tempF', 'app', 'rh', 'ws', 'wd', 'wg', 'cc', 'fz', 'snowLevel', 'nwsSnow', 'chance'];
// Decimals kept per field (3 for any other): finer than any page shows, and than the sources measure
const PLACES = { tempF: 1, app: 1, slr: 1, ws: 1, wg: 1, frac: 2, nwsSnow: 2, rh: 0, wd: 0, cc: 0, fz: 0, snowLevel: 0, chance: 0, pPowder: 0, pInch: 0 };
const roundAll = (v, d = 3) => typeof v === 'number' ? Math.round(v * 10 ** d) / 10 ** d
  : Array.isArray(v) ? v.map(x => roundAll(x, d))
  : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, roundAll(x, PLACES[k] ?? d)])) : v;
// Hours go as one list per field ({ t: [...], snow: [...] }): most of the file, and a field's name once
export function compact(b, tz) {
  return roundAll({
    tz, at: b.nowKey, memberCount: b.memberCount, windFactor: b.windFactor,
    hours: Object.fromEntries(HOUR_FIELDS.map(k => [k, b.allHours.map(h => h[k])])),
    days: b.days, periods: b.periods,
  });
}
const hoursOf = cols => cols.t.map((_, i) => Object.fromEntries(HOUR_FIELDS.map(k => [k, cols[k]?.[i] ?? null])));
// The file was made up to an hour ago: today, the hour and the period under way are re-read from the
// clock, and what's over is dropped, as build() would have. The ensemble's running totals (days[].cum)
// keep counting from the day the file was made until the next file (at most an hour past midnight).
function rebase(c) {
  const nowKey = localKey(new Date(), c.tz), endKey = localKey(new Date(Date.now() + 3600e3), c.tz);
  const today = dateOf(nowKey), firstPer = periodOf(endKey), allHours = hoursOf(c.hours);
  return {
    hours: allHours.filter(h => dateOf(h.t) >= today && dateOf(h.t) < addDays(today, DAYS)), allHours,
    days: c.days.filter(d => d.date >= today), periods: c.periods.filter(p => p.key >= firstPer),
    nowKey, today, skiToday: skiDay(endKey), calib: null, windFactor: c.windFactor, memberCount: c.memberCount,
  };
}

export { POINT, STATION, TZ, DAYS, ENSEMBLE_FROM_DAY, TEMP_SPREAD_F, ENSEMBLES, HOURLY_VARS, leadOf, tempBiasAt, rollingTempBias, mstOf, flowSector, omQuery, getForecast };
