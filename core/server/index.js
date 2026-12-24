// The atlas's API server. It answers /api/*, /photo/* and /sw.js (aws/lambda/handler.mjs runs it in a
// Lambda behind CloudFront; aws/infra/dev.ts runs it locally), and every morning saves the primary
// resort's (region.config.ts forecast.primary) forecast and what actually happened so /scorecard can show how accurate it has been.
//
// env, supplied by the caller:
//   store    the region's small key-value store, its record (get(key, 'json'), put(key, value),
//            list({ prefix, cursor })): private objects in the domain's data bucket, or files locally
//   version  the deploy's version id (a hash of the site's files), stamped into sw.js
//   readSw   () => the text of sw.js (local dev only: deploys upload a stamped sw.js with the site)
//   photos   optional: put(key, bytes, cacheControl) keeps an aerial photo tile for good (the data
//            bucket's photo/, which CloudFront reads first); absent locally
//   cache    like store, for working copies the scheduled job can always remake (<point>:ens and <point>:snotel,
//            the job's last ensemble and SNOTEL replies: { at, data })
//   forecasts  put(name, json) publishes one of the scheduled files (fc/<name> under the region's path)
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
import { ENSEMBLES, FILE_VERSION, HOURLY_VARS, MODELS, POINT, PRIMARY, STATION, TZ, addDays, build, compact, dateOf, forecastQuery, getForecast, getJSON, localKey, omQuery, pointOf, rollingTempBias, skiDay } from '../forecast/forecast-data.js';
import { cache } from './cache.js';

const LEADS = [1, 2, 3, 4, 5, 6, 7];
// Ridgetop wind stations, saved nightly (region.config.ts windStations, each with its reasons); the first
// is the primary resort's, used for its wind correction
const WIND_STATIONS = SITE.region.forecast.windStations;
const WIND_STATION = WIND_STATIONS[0];
const WIND_MIN_DAYS = 14;       // matched days before the wind correction switches on
const KMH_TO_MPH = 0.621371;

const json = (body, maxAge = 0) => new Response(JSON.stringify(body), {
  headers: { 'content-type': 'application/json', 'cache-control': maxAge ? `public, max-age=${maxAge}` : 'no-store' },
});
const round = (v, d = 2) => v == null ? null : Math.round(v * 10 ** d) / 10 ** d;
const mean = a => a.length ? a.reduce((s, v) => s + v, 0) / a.length : null;

// One HTTP request (GET), as a web Request; answers a web Response
export async function handle(request, env) {
  const url = new URL(request.url);
  if (url.pathname === '/sw.js') return stampedServiceWorker(env);
  if (url.pathname === '/api/scorecard') return cachedJson(request, '/api/scorecard', 600, () => scorecard(env));
  if (url.pathname === '/api/avalanche') {
    const lat = round(+url.searchParams.get('lat') || POINT.lat, 3), lon = round(+url.searchParams.get('lon') || POINT.lon, 3);
    // only the region's forecast points (what the pages ask for), so made-up coordinates can't each
    // run a lookup; today's answers are also in fc/avalanche.json
    if (!POINTS_AT.has(`${lat},${lon}`) && !(lat === round(POINT.lat, 3) && lon === round(POINT.lon, 3))) return json({ error: `Not one of this region's forecast points` });
    const today = dateOf(localKey(new Date())), asOf = url.searchParams.get('asOf');
    const day = asOf && /^\d{4}-\d{2}-\d{2}$/.test(asOf) && asOf < today && asOf >= addDays(today, -365) ? asOf : null;
    return avalancheCached(request, env, day, lat, lon);
  }
  // /api/caic-zones: its name until 2026-12-24, still asked by pages saved offline before then
  if (url.pathname === '/api/zones' || url.pathname === '/api/caic-zones') {
    // today, or a past day within the last year
    const today = dateOf(localKey(new Date())), asked = url.searchParams.get('day') || '';
    const day = /^\d{4}-\d{2}-\d{2}$/.test(asked) && asked <= today && asked >= addDays(today, -365) ? asked : today;
    return cachedJson(request, `/api/zones?day=${day}`, 1800, () => avalancheZones(day));
  }
  if (url.pathname === '/api/corrections') return json((await env.store.get('corrections', 'json')) || {}, 1800);
  const ph = url.pathname.match(/^\/photo\/(\d+)\/(\d+)\/(\d+)\.jpg$/);
  if (ph) return photoTile(request, env, +ph[1], +ph[2], +ph[3]);
  const resort = RESORTS[url.searchParams.get('r') || PRIMARY];
  // the point must be named: a page from before ?r= (asking by latitude) gets a 404 and uses its other
  // sources, never the primary resort's forecast in place of its own
  const om = url.pathname.match(/^\/api\/om\/(forecast|ensemble)$/)?.[1];
  if (om && url.searchParams.get('r') && resort) return openMeteo(request, resort, om);
  if (url.pathname === '/api/widget') return cachedJson(request, '/api/widget', 1800, () => widgetData(env));
  // a copy of the NWS feeds for a phone api.weather.gov hasn't answered (forecast-data.js getNws)
  const nws = url.pathname.match(/^\/api\/nws\/(grid|alerts|afd)$/)?.[1];
  if (nws && resort) return cachedJson(request, `/api/nws/${nws}?r=${resort.id}`, nws === 'alerts' ? 120 : 600, () => nwsCopy(nws, resort));
  if (url.pathname === '/api/camtimes' && resort) return cachedJson(request, `/api/camtimes?r=${resort.id}`, 60, () => camTimes(resort));
  if (url.pathname === '/api/video' && resort?.video) return cachedJson(request, `/api/video?r=${resort.id}`, 1800, () => latestVideos(resort.video));
  return new Response('Not found', { status: 404, headers: { 'cache-control': 'no-store' } });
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
export async function nightly(env) {
  const today = dateOf(localKey(new Date()));
  const settle = async (name, p) => { try { report[name] = await p; } catch (e) { report[name] = `failed: ${e.message || e}`; } };
  const report = {};
  // The temperature correction is re-learned first so this morning's snapshot uses it
  await Promise.all([settle('temperature', learnTemp(env, today)), settle('observed', observed(env, today)), settle('wind', windObs(env))]);
  await settle('snapshot', snapshot(env, today));
  await settle('corrections', learnWind(env));
  return report;
}

// ---------- scheduled files ----------
// On the domain's schedule (domain.config.ts schedule; core/infra/domain-site.ts) each source is asked once
// per point, and the results are published as files under the region's fc/:
//   fc/<point>.json     the point's forecast, built just as its page builds it (forecast-data.js compact)
//   fc/avalanche.json   each point's avalanche rating, 8-day history and ridgetop wind (as /api/avalanche)
//   fc/zones.json       today's avalanche zones for the map (as /api/zones)
// Pages read these (forecast-data.js fetchSiteFile, avalanche.js, app.js), so the sources see the same few
// requests an hour however many people visit; a page asks them itself only when a file is missing or old.
//   Open-Meteo models and the NWS grid, alerts and discussion: every run (models update hourly to
//   6-hourly; alerts can come at any time). Ensembles and SNOTEL: every schedule.ensemblesEveryH and
//   snotelEveryH hours, the copy in between from env.cache.
// A point whose models don't answer keeps its last file, which pages use for a while (FILE_MAX_H).
// The handler (core/infra/lambda-handler.mjs) runs every region's tasks through one queue, so the
// request rate to each source has one ceiling however many regions there are (schedule.atOnce).
const FC_EVERY_H = { ens: SITE.schedule.ensemblesEveryH, snotel: SITE.schedule.snotelEveryH };
const FC_KEEP_H = 12;          // a kept ensemble or SNOTEL copy stands in for a failed request this long

/** This region's scheduled work: [{ name, run }] (each run publishes one file and returns a short report) */
export async function forecastTasks(env) {
  if (!env.forecasts) throw new Error('no forecasts store');
  const corrections = await env.store.get('corrections', 'json').catch(() => null);
  const offices = new Map();   // one forecast discussion per NWS office per run
  const afdOf = r => { const o = r.nws.split('/')[0]; if (!offices.has(o)) offices.set(o, nwsCopy('afd', r)); return offices.get(o); };
  return [
    ...resortsCfg.resorts.map(r => ({ name: r.id, run: () => forecastFile(env, r, r.id === PRIMARY ? corrections : null, afdOf) })),
    { name: 'avalanche', run: () => avalancheFile(env) },
    { name: 'zones', run: () => zonesFile(env) },
  ];
}

/** Every task, a few at a time (local runs and tests; the Lambda pools all regions' tasks itself) */
export async function forecasts(env, atOnce = SITE.schedule.atOnce) {
  const queue = await forecastTasks(env), report = {};
  await Promise.all(Array.from({ length: atOnce }, async () => {
    for (let t; (t = queue.shift());) {
      try { report[t.name] = await t.run(); } catch (e) { report[t.name] = `failed: ${e.message || e}`; }
    }
  }));
  return report;
}

const publish = async (env, name, body) => {
  const text = JSON.stringify(body);
  await env.forecasts.put(name, text);
  return Math.round(text.length / 102.4) / 10;
};

// Each point's avalanche answer, as /api/avalanche gives it, in one file the map and risk sheet read
async function avalancheFile(env) {
  const points = {};
  for (const r of resortsCfg.resorts) points[r.id] = await avalanche(env, null, round(r.point.lat, 3), round(r.point.lon, 3));
  return { kB: await publish(env, 'avalanche.json', { v: 1, at: new Date().toISOString(), points }) };
}
async function zonesFile(env) {
  const zones = await avalancheZones(dateOf(localKey(new Date())));
  return { kB: await publish(env, 'zones.json', { ...zones, at: new Date().toISOString() }) };
}

async function forecastFile(env, r, corrections, afdOf) {
  const pt = pointOf(r), today = dateOf(localKey(new Date(), pt.tz));
  const get = async (url, ms = 20000) => {
    const res = await fetch(url, { headers: UA, signal: AbortSignal.timeout(ms) });
    if (!res.ok) throw new Error(`${res.status} from ${new URL(url).host}`);
    return res.json();
  };
  const jobs = {
    // when the forecast server fails, Previous Runs has the same latest run (forecast-data.js getForecast)
    det: get(`${OM_UP.forecast}?${forecastQuery('det', pt)}`)
      .catch(e => get(`https://previous-runs-api.open-meteo.com/v1/forecast?${forecastQuery('det', pt)}`).catch(() => { throw e; })),
    ens: slowSource(env, `${r.id}:ens`, FC_EVERY_H.ens, () => get(`${OM_UP.ensemble}?${forecastQuery('ensemble', pt)}`, 30000)),
    nws: nwsCopy('grid', r),
    alerts: nwsCopy('alerts', r),
    afd: afdOf(r),
    snotel: slowSource(env, `${r.id}:snotel`, FC_EVERY_H.snotel, async () => trimSnotel(await get(`https://wcc.sc.egov.usda.gov/awdbRestApi/services/v1/data?stationTriplets=${r.snotel.triplet}`
      + `&elements=SNWD,WTEQ,PREC,TOBS&duration=DAILY&beginDate=${addDays(today, -31)}&endDate=${today}`, 30000))),
  };
  const names = Object.keys(jobs);
  const settled = await Promise.allSettled(Object.values(jobs));
  /** @type {Record<string, any>} */
  const data = { calib: calibs[r.id] || null, ...(corrections ? { corrections } : {}) };
  /** @type {Record<string, string>} */
  const errors = {};
  settled.forEach((x, i) => x.status === 'fulfilled' ? (data[names[i]] = x.value) : (errors[names[i]] = String(x.reason?.message || x.reason)));
  if (!data.calib) errors.calib = 'no calibration';
  const b = build({ data, errors });   // throws when the models are missing: the last file stays
  const kB = await publish(env, `${r.id}.json`, {
    v: FILE_VERSION, at: new Date().toISOString(), errors,
    built: compact(b, data.det.timezone || pt.tz), alerts: data.alerts, afd: data.afd, snotel: data.snotel,
  });
  return { kB, ...(Object.keys(errors).length ? { errors: Object.keys(errors) } : {}) };
}

// A source asked only every `hours`: the kept copy in between (env.cache: working copies, not the
// record), and for up to FC_KEEP_H when the source fails
async function slowSource(env, key, hours, fetchIt) {
  const kept = await env.cache.get(key, 'json').catch(() => null);
  const age = kept ? Date.now() - kept.at : Infinity;
  if (age < hours * 3600e3) return kept.data;
  try {
    const data = await fetchIt();
    await env.cache.put(key, JSON.stringify({ at: Date.now(), data }));
    return data;
  } catch (e) {
    if (age < FC_KEEP_H * 3600e3) return kept.data;
    throw e;
  }
}

// SNOTEL's reply cut to what the pages read (forecast.js renderObserved, avalanche.js snotelDaily)
const trimSnotel = j => j.map(st => ({
  data: (st.data || []).map(e => ({ stationElement: { elementCode: e.stationElement.elementCode }, values: (e.values || []).map(v => ({ date: v.date, value: v.value })) })),
}));

// Today's forecast, kept small: days 1–8 only use the deterministic models, so no ensembles
async function snapshot(env, today) {
  const corrections = (await env.store.get('corrections', 'json')) || {};
  const models = MODELS.map(m => m.id).join(',');
  // The ensembles too, so days 5–7 are scored as the page shows them (their average, not the blend);
  // if they don't answer the day still gets saved, from the blend, and says so
  const [det, detAtw, ens] = await Promise.all([
    getForecast(omQuery({ hourly: HOURLY_VARS.join(','), models, forecast_days: 9 })),
    getForecast(omQuery({ hourly: 'temperature_2m', models, forecast_days: 9 }, STATION)),
    getJSON('https://ensemble-api.open-meteo.com/v1/ensemble?' + omQuery({ hourly: 'precipitation,temperature_2m', models: ENSEMBLES.map(e => e.id).join(','), forecast_days: 9 })).catch(() => null),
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
    try { out[st.id] = await (st.feed === 'nws' ? nwsWind(env, st) : caicWind(env, st)); }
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
async function caicWind(env, st) {
  const to = new Date(), from = new Date(+to - 3 * 864e5);
  const d = await getJSON(`https://api.avalanche.state.co.us/api/v2/weather_stations/${st.id}/measurements?measured_after=${from.toISOString().slice(0, 19)}Z&measured_before=${to.toISOString().slice(0, 19)}Z&units=imperial`);
  return saveWind(env, st, (Array.isArray(d) ? d : []).map(m => ({
    t: new Date(m.measured_at), ws: m.wind_speed_avg?.value ?? null, wg: m.wind_speed_gust?.value ?? null, wd: m.wind_dir_avg?.value ?? null,
  })));
}

// Rolling 14-day temperature bias at the primary SNOTEL: each model's forecasts 1–7 days ahead vs the sensor
async function learnTemp(env, today) {
  const start = addDays(today, -16);
  const [prev, tobs] = await Promise.all([
    getJSON('https://previous-runs-api.open-meteo.com/v1/forecast?' + new URLSearchParams(/** @type {any} */ ({
      latitude: STATION.lat, longitude: STATION.lon, elevation: STATION.elevM, start_date: start, end_date: today,
      hourly: [1, 2, 3, 4, 5, 6, 7].map(n => `temperature_2m_previous_day${n}`).join(','),
      models: MODELS.map(m => m.id).join(','), temperature_unit: 'fahrenheit', timezone: 'GMT',
    })), 60000),
    // both are slow (16 days × 7 lead days × 4 models; USDA's hourly series): give them a minute
    getJSON(`https://wcc.sc.egov.usda.gov/awdbRestApi/services/v1/data?stationTriplets=${STATION.triplet}&elements=TOBS&duration=HOURLY`
      + `&beginDate=${start}%2000:00&endDate=${today}%2023:00`, 60000),
  ]);
  const obs = snotelHourlyUtc(tobs[0].data[0].values);
  const bias = rollingTempBias(prev.hourly, obs, Date.now());
  await mergeCorrections(env, { temperature: { bias, days: 14, station: STATION.name, updated: new Date().toISOString() } });
  return { hours: Object.keys(obs).length };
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
const POINTS_AT = new Set(resortsCfg.resorts.map(r => `${round(r.point.lat, 3)},${round(r.point.lon, 3)}`));
const UA = { 'User-Agent': `${new URL(SITE.atlas.repo).pathname.split('/').pop()} (${SITE.atlas.repo})` };
// The atlas's box with half a degree to spare

// Aerial photo for the backcountry map's deep zooms: USGS NAIP Plus, the National Map's mosaic of NAIP
// and high-resolution orthoimagery (public domain). Its image server draws each image on request in about
// 5 s whatever the size, so each tile is one 1024 px image (the map shows it as a sharp 512 px tile; zoom
// 17 is about 0.25 m a pixel, past the photo's own detail). Zooms 15-17, over the region's terrain areas
// only (region.config.ts map.photoBounds).
// Each tile is asked of USGS once, ever: the first time anyone views it, it's saved under photo/ in the
// data bucket (env.photos), and CloudFront reads that copy first and calls this only for a tile it lacks
// (core/infra/domain-site.ts, the photo origin group). Saving every tile up front would be about a million
// images, so only the ones people look at are kept.
const PHOTO = 'https://imagery.nationalmap.gov/arcgis/rest/services/USGSNAIPPlus/ImageServer/exportImage';
const PHOTO_Z = [15, 17], PHOTO_PX = 1024, PHOTO_BOX = SITE.region.map.photoBounds;   // W S E N
const PHOTO_CC = 'public, max-age=2592000, immutable';
const MERC = 20037508.342789244;
const PHOTO_TIMEOUT = 28000;   // ms: just under CloudFront's 30 s origin timeout (core/infra/domain-site.ts)
async function photoTile(request, env, z, x, y) {
  const n = 2 ** z, lon = (x + 0.5) / n * 360 - 180, lat = Math.atan(Math.sinh(Math.PI * (1 - 2 * (y + 0.5) / n))) * 180 / Math.PI;
  if (z < PHOTO_Z[0] || z > PHOTO_Z[1] || lon < PHOTO_BOX[0] || lon > PHOTO_BOX[2] || lat < PHOTO_BOX[1] || lat > PHOTO_BOX[3]) return new Response('Not found', { status: 404 });
  const key = new Request(new URL(`/photo/${z}/${x}/${y}.jpg?px=${PHOTO_PX}`, request.url));
  const hit = await cache.match(key);
  if (hit) return hit;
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
const OM_MAX_AGE = 900;
async function openMeteo(request, resort, kind) {
  const key = new Request(new URL(`/api/om/${kind}?r=${resort.id}`, request.url));
  const hit = await cache.match(key);
  if (hit) return hit;
  let r;
  try { r = await fetch(`${OM_UP[kind]}?${forecastQuery(kind, pointOf(resort))}`, { headers: UA, signal: AbortSignal.timeout(20000) }); }
  catch (e) { return new Response(`Open-Meteo didn't answer: ${e.message || e}`, { status: 504, headers: { 'cache-control': 'no-store' } }); }
  if (!r.ok) return new Response(`${r.status} from Open-Meteo`, { status: 502, headers: { 'cache-control': 'no-store' } });
  const res = new Response(r.body, { headers: { 'content-type': 'application/json', 'cache-control': `public, max-age=${OM_MAX_AGE}` } });
  await cache.put(key, res.clone());
  return res;
}

// Keeps each answer in the response cache (cache.js) and lets CloudFront keep it for maxAge seconds;
// failures aren't kept
async function cachedJson(request, path, maxAge, make) {
  const key = new Request(new URL(path, request.url));
  const hit = await cache.match(key);
  if (hit) return hit;
  let body;
  try { body = await make(); } catch (e) { return json({ error: String(e.message || e) }); }
  const res = json(body, maxAge);
  await cache.put(key, res.clone());
  return res;
}

// The NWS's grid, alerts or discussion for a point, for a phone api.weather.gov hasn't answered
// (forecast-data.js getNws): the same JSON, cut to the fields the page uses (the grid: a few kB, not 200)
async function nwsCopy(what, r) {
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
  if (what === 'alerts') {
    const { features } = await get(`${api}alerts/active?point=${r.point.lat},${r.point.lon}`);
    return { features: features.map(({ properties: { event, description, senderName, ends, expires } }) => ({ properties: { event, description, senderName, ends, expires } })) };
  }
  const list = await get(`${api}products/types/AFD/locations/${r.nws.split('/')[0]}`);
  const { productText, issuanceTime } = await get(list['@graph'][0]['@id']);
  return { productText, issuanceTime };
}

// For the iPhone widget, in one small reply: the primary resort's ski days (6 pm to 6 pm) from the one
// under way, built as its page builds them (same models and nightly corrections, minus the NWS grids,
// which only add their own line on the page), and the CAIC
// avalanche rating
async function widgetData(env) {
  const models = MODELS.map(m => m.id).join(',');
  const [corrections, det, ens, avy] = await Promise.all([
    env.store.get('corrections', 'json').catch(() => null),
    getForecast(omQuery({ hourly: HOURLY_VARS.join(','), models, past_days: 1 })),
    getJSON('https://ensemble-api.open-meteo.com/v1/ensemble?' + omQuery({ hourly: 'precipitation,temperature_2m', models: ENSEMBLES.map(e => e.id).join(','), past_days: 1 })).catch(() => null),
    avalanche(env).catch(() => null),
  ]);
  const b = build({ data: { calib, det, ens, corrections: corrections || {} } });
  const from = b.days.findIndex(d => d.date === b.skiToday);
  const z = avy?.zone;
  return {
    at: new Date().toISOString(), today: b.today,
    days: b.days.slice(Math.max(0, from), Math.max(0, from) + 8)
      .map(d => ({ date: d.date, snow: round(d.snow, 1), water: round(d.water) })),
    avy: z && { level: z.level ?? null, danger: z.danger || null, end: z.end || null, link: z.link || null, offSeason: !!z.offSeason },
  };
}

// When each cam picture was taken, from its Last-Modified header (the pictures themselves come
// straight from the cam hosts). A time ahead of the clock is a host with a wrong clock: dropped.
async function camTimes(r) {
  const imgs = r.cams?.images || [];
  const now = Date.now();
  const times = await Promise.all(imgs.map(async v => {
    try {
      // One byte is enough for the headers (HDRelay answers HEAD with an error)
      const res = await fetch(v.src, { headers: { ...UA, Range: 'bytes=0-0' } });
      res.body?.cancel();
      const t = Date.parse(res.headers.get('last-modified') || '');
      return res.ok && t && t <= now + 120e3 ? new Date(t).toISOString() : null;
    } catch { return null; }
  }));
  return { times, checked: new Date(now).toISOString() };
}

// Newest uploads of the resort's weather-video channel (resorts.json video), from YouTube's public feed
async function latestVideos(v) {
  const r = await fetch(`https://www.youtube.com/feeds/videos.xml?channel_id=${v.channel}`, { headers: UA });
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
  : f?.properties.link || center.home;

// A day's layer for all the region's centers (the specific centers' features first, each tagged with its
// center), kept in the response cache: 30 minutes for today, a day for past days
async function avyLayer(day, today) {
  const key = new Request(`https://cache.internal/avy-layer/${day}`);
  const hit = await cache.match(key);
  if (hit) return hit.json();
  // the map layer is slow (about 45 s for CAIC on 2026-12-24), so it gets a minute
  const layers = await Promise.all(AVY_CENTERS.map(c => getJSON(AVY_LAYER(c.id, day), 60000)
    .then(l => (l?.features || []).map(f => ({ ...f, properties: { ...f.properties, center: c.id } })))));
  const body = { type: 'FeatureCollection', features: layers.flat() };
  await cache.put(key, new Response(JSON.stringify(body), { headers: { 'cache-control': `public, max-age=${day === today ? 1800 : 86400}` } }));
  return body;
}
// The centers' forecasts that end on `day` (issued the afternoon before), keyed by every forecast_zone id,
// kept in the response cache like the layer: 30 minutes for today, a day for past days
async function avyProducts(day) {
  const key = new Request(`https://cache.internal/avy-products/${day}`);
  const hit = await cache.match(key);
  if (hit) return hit.json();
  const byZone = await fetchAvyProducts(day);
  const today = dateOf(localKey(new Date()));
  await cache.put(key, new Response(JSON.stringify(byZone), { headers: { 'cache-control': `public, max-age=${day === today ? 1800 : 86400}` } }));
  return byZone;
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
const bandsOf = p => { const d = p?.danger?.find(x => x.valid_day === 'current') || p?.danger?.[0]; return d ? { below: d.lower ?? null, near: d.middle ?? null, above: d.upper ?? null } : null; };

// Today's areas for the map: the layer's polygons with each area's name and ratings by band
async function avalancheZones(day) {
  const today = dateOf(localKey(new Date()));
  const [layer, prods] = await Promise.all([avyLayer(day, today), avyProducts(day)]);
  return {
    type: 'FeatureCollection', day,
    features: (layer?.features || []).map(f => {
      const p = prods[f.id];
      return { type: 'Feature', geometry: f.geometry, properties: {
        id: f.id, center: f.properties.center, name: areaName(p, f), level: f.properties.danger_level >= 1 ? f.properties.danger_level : null,
        danger: f.properties.danger || null, bands: bandsOf(p), start: f.properties.start_date, end: f.properties.end_date,
      } };
    }),
    source: AVY_CENTERS.length > 1
      ? `${AVY_CENTERS.map(c => c.name).join(' and ')} via avalanche.org public API (${AVY_CENTERS.map(c => `map-layer/${c.id}`).join(', ')} and products); ${GENERAL.id} areas regrouped daily`
      : `${GENERAL.name} via avalanche.org public API (map-layer/${GENERAL.id} and products), areas regrouped daily`,
  };
}

async function avalancheCached(request, env, asOf, lat, lon) {
  const key = new Request(new URL(`/api/avalanche?lat=${lat}&lon=${lon}${asOf ? '&asOf=' + asOf : ''}`, request.url));
  const hit = await cache.match(key);
  if (hit) return hit;
  let body;
  try { body = await avalanche(env, asOf, lat, lon); } catch (e) { return json({ error: String(e.message || e) }); }
  const res = json(body, 1800);
  await cache.put(key, res.clone());
  return res;
}

// lat/lon default to the primary resort's point; asOf picks a past day (YYYY-MM-DD)
async function avalanche(env, asOf, lat = POINT.lat, lon = POINT.lon) {
  const today = dateOf(localKey(new Date()));
  // a past day within the last year (a saved tour's date); anything else means today
  const end = asOf && /^\d{4}-\d{2}-\d{2}$/.test(asOf) && asOf <= today && asOf >= addDays(today, -365) ? asOf : today;
  const days = Array.from({ length: HISTORY_DAYS }, (_, i) => addDays(end, i - HISTORY_DAYS + 1));
  const pt = [lon, lat];
  const [layers, prods] = await Promise.all([Promise.all(days.map(d => avyLayer(d, today).catch(() => null))), avyProducts(end).catch(() => ({}))]);
  const at = layers.map(l => l?.features?.find(f => inRings(pt, f.geometry)) || null);
  const history = days.map((date, i) => ({ date, rating: at[i]?.properties.danger_level >= 1 ? at[i].properties.danger_level : null }));

  const f = at.at(-1), p = f ? prods[f.id] : null;
  const center = centerOf(f?.properties.center);
  const zone = f ? {
    center: center.id, name: areaName(p, f), danger: f.properties.danger, level: f.properties.danger_level >= 1 ? f.properties.danger_level : null,
    bands: bandsOf(p), travelAdvice: f.properties.travel_advice, link: avyLink(center, f, lat, lon, end === today ? null : end),
    start: f.properties.start_date, end: f.properties.end_date, offSeason: f.properties.off_season,
    warning: f.properties.warning?.product || null, areaId: f.id,
  } : { center: GENERAL.id, name: GENERAL.id, level: null, link: avyLink(GENERAL, null, lat, lon, null) };

  // The nearest ridgetop station: daily max wind, max gust, hours at or above the loading speed and their mean direction
  const st = WIND_STATIONS.reduce((a, b) => Math.hypot(b.lat - lat, b.lon - lon) < Math.hypot(a.lat - lat, a.lon - lon) ? b : a);
  const wind = [];
  const stored = await Promise.all(days.map(d => env.store.get(`wind:${st.id}:${d}`, 'json')));
  days.forEach((d, i) => {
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
    asOf: end, point: { lat, lon }, zone, history, wind, windStation: st.name,
    sources: {
      danger: `${center.name} via avalanche.org public API`,
      wind: `${st.name}, saved nightly`,
      windLoading: `${WIND_LOADING_MPH} mph+ (Avalanche Canada glossary, wind transport)`,
    },
  };
}
