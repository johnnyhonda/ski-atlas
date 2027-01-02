// The domain's one Lambda (core/infra/domain-site.ts). Every region's server (core/server, built once per
// region with its config and data: core/build/build.ts buildLambda) sits beside this file as its own module,
// listed in regions.json and loaded only when something for that region arrives:
//   - CloudFront sends <region path>/api/*, /fc/* (the data files, made on request: core/server/files.js)
//     and /photo/* (aerial tiles, from the saved copy when there is one), through the function URL (GET and
//     HEAD only). The region is found
//     from the path, which comes off before the server sees it; a path that isn't canonical is refused.
//   - { job: "refresh", region, name, claimed } remakes one data file: sent by this Lambda to itself
//     (asynchronously) when a visitor got an expired copy; `yarn refresh [<region> [<file>]]` sends it too
//     (no name: every expired file of the region or of all regions).
//   - EventBridge sends { job: "nightly" } once a day (`yarn nightly [<region>]` the same).
//   - CloudFront also sends /api/checkin/* (a device's first visit of the day) and /api/admin/* (the owner's
//     usage page), never cached: core/infra/admin.mjs.
// The data bucket (DATA_BUCKET) holds every region, under its path:
//   kv/<atlas>/<region>/<key>       the region's store, its record (scorecard history, corrections)
//   cache/<atlas>/<region>/<key>    working copies its files' makers can remake (old versions kept a day),
//                                   and lock/<name>, each file's remake lock
//   cache/_domain/open-meteo/<day>  Open-Meteo calls counted that day (UTC), across every region
//   cache/_domain/sources/<key>     what the files' makers asked the sources, shared by every region
//                                   (core/server/sources.js; removed after a month)
//   cache/_domain/models/           the open-data ingest's files (core/server/opendata.js), only while a part of
//                                   the forecast uses it (INGEST_FUNCTION set): points.json, written here from
//                                   the bundle's points.json for the ingest to read, and what the ingest writes
//   public/<atlas>/<region>/fc/     the data files, and photo/ the saved aerial tiles. Both come through
//                                   the server: it decides when a data file is remade, and reads a saved
//                                   tile before asking USGS.
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { DeleteObjectCommand, GetObjectCommand, HeadObjectCommand, ListObjectsV2Command, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { InvokeCommand, LambdaClient } from '@aws-sdk/client-lambda';
import { withStaleIfError } from './stale-if-error.mjs';
import { addFallbacks, addParity, adminRequest, countVisit } from './admin.mjs';

const s3 = new S3Client({});
const lambda = new LambdaClient({});
const BUCKET = process.env.DATA_BUCKET;
const HOST = process.env.SITE_HOST;
// A refresh of many files stops starting work this long before the Lambda's time runs out
const STOP_BEFORE_MS = 60_000;

const REGIONS = JSON.parse(await readFile(new URL('./regions.json', import.meta.url), 'utf8'));
const modules = new Map();
const serverOf = region => {
  if (!modules.has(region.id)) modules.set(region.id, import(new URL(region.module, import.meta.url).href));
  return modules.get(region.id);
};

// A key-value store over the objects under one prefix
function prefixStore(prefix) {
  return {
    async get(key, type) {
      try {
        const r = await s3.send(new GetObjectCommand({ Bucket: BUCKET, Key: prefix + key }));
        const text = await r.Body.transformToString();
        return type === 'json' ? JSON.parse(text) : text;
      } catch (e) {
        if (e.name === 'NoSuchKey') return null;
        throw e;
      }
    },
    async put(key, value) {
      await s3.send(new PutObjectCommand({ Bucket: BUCKET, Key: prefix + key, Body: String(value), ContentType: 'application/json' }));
    },
    async list({ prefix: p = '', cursor } = {}) {
      const r = await s3.send(new ListObjectsV2Command({ Bucket: BUCKET, Prefix: prefix + p, ContinuationToken: cursor || undefined }));
      return {
        keys: (r.Contents || []).map(o => ({ name: o.Key.slice(prefix.length) })),
        list_complete: !r.IsTruncated,
        cursor: r.NextContinuationToken,
      };
    },
  };
}

// Conditional writes (If-None-Match / If-Match) make these safe however many Lambdas run at once
const conflict = e => e.name === 'PreconditionFailed' || e.name === 'ConditionalRequestConflict' || [409, 412].includes(e.$metadata?.httpStatusCode);
const getObject = async key => {
  try { return await s3.send(new GetObjectCommand({ Bucket: BUCKET, Key: key })); } catch (e) { if (e.name === 'NoSuchKey') return null; throw e; }
};
const putObject = (key, body, extra = {}) => s3.send(new PutObjectCommand({ Bucket: BUCKET, Key: key, Body: body, ContentType: 'application/json', ...extra }));

// A lock: looked at first (a read, so a held lock costs no write), then taken by the one caller whose
// write creates it, or, once it has lapsed, still finds it unchanged. Each write is unique, so two callers
// can't share an ETag.
async function claim(key, seconds) {
  let held = null;
  try { held = await s3.send(new HeadObjectCommand({ Bucket: BUCKET, Key: key })); } catch (e) { if (e.name !== 'NotFound' && e.$metadata?.httpStatusCode !== 404) throw e; }
  if (held && Date.now() - held.LastModified.getTime() < seconds * 1000) return false;
  try { await putObject(key, `${Date.now()} ${Math.random()}`, held ? { IfMatch: held.ETag } : { IfNoneMatch: '*' }); return true; } catch (e) { if (conflict(e)) return false; throw e; }
}

// Open-Meteo calls counted per UTC day across every region: the domain's daily ceiling (files.js). An
// increment that keeps losing races is dropped: the count is a guard, not an invoice.
const budgetKey = () => `cache/_domain/open-meteo/${new Date().toISOString().slice(0, 10)}`;
const budget = {
  async spent() {
    const o = await getObject(budgetKey());
    return o ? JSON.parse(await o.Body.transformToString()).calls : 0;
  },
  async spend(n) {
    const key = budgetKey();
    for (let i = 0; i < 5; i++) {
      const o = await getObject(key);
      const calls = (o ? JSON.parse(await o.Body.transformToString()).calls : 0) + n;
      try { await putObject(key, JSON.stringify({ calls }), o ? { IfMatch: o.ETag } : { IfNoneMatch: '*' }); return; } catch (e) { if (!conflict(e)) throw e; }
    }
  },
};

// The last two weeks' counts, for the usage page: [{ day, calls }]
async function openMeteoSpent() {
  const days = Array.from({ length: 14 }, (_, i) => new Date(Date.now() - i * 86400_000).toISOString().slice(0, 10)).reverse();
  return Promise.all(days.map(async day => {
    const o = await getObject(`cache/_domain/open-meteo/${day}`);
    return { day, calls: o ? JSON.parse(await o.Body.transformToString()).calls : 0 };
  }));
}

// The open-data ingest (the ski-atlas-opendata repo's own stack; docs/plan-replace-open-meteo.md,
// Design 3a), only while a part of the forecast uses it. Every point the ingest builds is in the bundle's
// points.json (core/build/build.ts openDataPoints), published here before each start, so a new state or point
// needs nothing in the ingest. INGEST_MODELS: every model compared or served (the usage page); INGEST_NIGHTLY: those
// the nightly job runs the ingest for before its parity check. The others (the ensembles) the ingest builds on its
// own schedule, and are never started from here.
const INGEST = process.env.INGEST_FUNCTION;
const INGEST_MODELS = (process.env.INGEST_MODELS || '').split(',').filter(Boolean);
const INGEST_NIGHTLY = (process.env.INGEST_NIGHTLY ?? process.env.INGEST_MODELS ?? '').split(',').filter(Boolean);
const MODELS_PREFIX = 'cache/_domain/models/';
const START_EVERY_S = 600;   // a background start at most this often per model; the ingest skips a run it has
// a run waited for can take minutes: never retried by the SDK, so it can't run twice
const ingestLambda = new LambdaClient({ maxAttempts: 1 });
let pointsPublished = false;
/** Publishes the bundle's points.json if the stored one differs: true when it did (a release with new points) */
async function publishPoints() {
  if (pointsPublished) return false;
  const body = await readFile(new URL('./points.json', import.meta.url), 'utf8');
  const etag = `"${createHash('md5').update(body).digest('hex')}"`;
  let held = null;
  try { held = await s3.send(new HeadObjectCommand({ Bucket: BUCKET, Key: `${MODELS_PREFIX}points.json` })); } catch (e) { if (e.name !== 'NotFound' && e.$metadata?.httpStatusCode !== 404) throw e; }
  const changed = held?.ETag !== etag;
  if (changed) await putObject(`${MODELS_PREFIX}points.json`, body);
  pointsPublished = true;
  return changed;
}
// Once per container, on its first region request: a release that changed the points publishes them at once and
// starts every model the ingest builds on request, so a new point is in each model's files within minutes (the
// ingest rebuilds when the points' hash changes; NBM and the ensembles follow on their own schedules)
let pointsChecked = false;
async function checkPoints() {
  if (pointsChecked || !INGEST) return;
  pointsChecked = true;
  try {
    if (await publishPoints()) await Promise.all(INGEST_NIGHTLY.map(m => openData.start(m).catch(e => console.log(`open data: start ${m}: ${e.message || e}`))));
  } catch (e) { console.log(`open data: points: ${e.message || e}`); }
}
const openData = INGEST ? {
  async json(key) {
    const full = key.startsWith(MODELS_PREFIX) ? key : MODELS_PREFIX + key;
    if (full.includes('..')) throw new Error(`not a models key: ${key}`);
    const o = await getObject(full);
    return o && JSON.parse(await o.Body.transformToString());
  },
  async start(model, { wait = false } = {}) {
    await publishPoints();   // the self-scheduled ingest reads it too
    if (INGEST_MODELS.includes(model) && !INGEST_NIGHTLY.includes(model)) return 'on its own schedule';
    if (!wait && !(await claim(`${MODELS_PREFIX}${model}/start-lock`, START_EVERY_S))) return 'started recently';
    const r = await ingestLambda.send(new InvokeCommand({ FunctionName: INGEST, InvocationType: wait ? 'RequestResponse' : 'Event', Payload: JSON.stringify({ model }) }));
    if (!wait) return 'started';
    const out = Buffer.from(r.Payload ?? []).toString('utf8');
    if (r.FunctionError) throw new Error(`ingest ${model} failed: ${out}`);
    return JSON.parse(out);
  },
} : null;

// one for the whole domain: points of different regions ask some of the same things (an NWS office's
// discussion, an avalanche center's map)
const sources = prefixStore('cache/_domain/sources/');

const envs = new Map();
function envFor(region) {
  if (envs.has(region.id)) return envs.get(region.id);
  const at = region.path.slice(1);   // "colorado/north"
  const pub = `public/${at}/`;
  const env = {
    store: prefixStore(`kv/${at}/`),
    cache: prefixStore(`cache/${at}/`),
    version: process.env.SITE_VERSION || 'aws',
    readSw: () => Promise.reject(new Error('sw.js is served from the site bucket')),
    photos: {
      // a tile saved earlier: CloudFront sends every /photo/ request here (a flat-rate plan below Premium
      // has no origin failover to read the saved copy first)
      async get(key) {
        if (!key.startsWith('photo/')) throw new Error(`not a photo key: ${key}`);
        const o = await getObject(pub + key);
        return o && new Uint8Array(await o.Body.transformToByteArray());
      },
      async put(key, body, cacheControl) {
        if (!key.startsWith('photo/')) throw new Error(`not a photo key: ${key}`);
        await s3.send(new PutObjectCommand({ Bucket: BUCKET, Key: pub + key, Body: body, ContentType: 'image/jpeg', CacheControl: cacheControl }));
      },
    },
    files: {
      async get(name) {
        const o = await getObject(`${pub}fc/${name}.json`);
        return o && { text: await o.Body.transformToString(), at: o.LastModified.getTime() };
      },
      put: (name, text) => putObject(`${pub}fc/${name}.json`, text),
    },
    claim: (name, seconds) => claim(`cache/${at}/lock/${name}`, seconds),
    release: name => s3.send(new DeleteObjectCommand({ Bucket: BUCKET, Key: `cache/${at}/lock/${name}` })),
    // the visitor gets the old copy now; a separate run (up to 15 minutes) makes the new one
    later: name => lambda.send(new InvokeCommand({
      FunctionName: process.env.AWS_LAMBDA_FUNCTION_NAME, InvocationType: 'Event',
      Payload: JSON.stringify({ job: 'refresh', region: region.id, name, claimed: true }),
    })),
    budget,
    sources,
    openData,
  };
  envs.set(region.id, env);
  return env;
}

const regionsFor = id => {
  const list = id ? REGIONS.filter(r => r.id === id) : REGIONS;
  if (!list.length) throw new Error(`no region "${id}" (regions: ${REGIONS.map(r => r.id).join(', ')})`);
  return list;
};

// Run tasks [{ label, run }] at most `atOnce` at a time, starting none once time is nearly up
async function pool(tasks, atOnce, context) {
  const report = {};
  const queue = [...tasks];
  await Promise.all(Array.from({ length: atOnce }, async () => {
    for (let t; (t = queue.shift());) {
      if (context?.getRemainingTimeInMillis && context.getRemainingTimeInMillis() < STOP_BEFORE_MS) { report[t.label] = 'skipped: out of time'; continue; }
      try { report[t.label] = await t.run(); } catch (e) { report[t.label] = `failed: ${e.message || e}`; }
    }
  }));
  return report;
}

// Remake data files: one (a background run, or `yarn refresh <region> <file>`), or every expired file of
// the regions given, a region at a time (each region's files a few at a time)
async function refreshJob(event, regions, context) {
  if (event.name) {
    const [region] = regions;
    const r = await (await serverOf(region)).refresh(envFor(region), event.name, { claimed: !!event.claimed, force: !!event.force });
    return { [`${region.id} ${event.name}`]: r.text ? { kB: r.kB } : r };
  }
  return pool(regions.map(region => ({ label: region.id, run: async () => (await serverOf(region)).refreshRegion(envFor(region), { force: !!event.force }) })), 1, context);
}

// Each region's nightly run (scorecard snapshot, observations, corrections, the open-data parity check), two
// regions at a time, after the ingest has the newest run of each model the parity checks compare
async function nightlyJob(regions, context) {
  const ingest = {};
  // one model at a time: the ingest runs one at a time (its reserved concurrency); all four take about 4 minutes
  // the points list, also for the ingest's own schedule (the ensembles), which no start here would publish
  if (openData) await publishPoints().catch(e => console.log(`open data: points not published (${e.message || e})`));
  if (openData) for (const model of INGEST_NIGHTLY) {
    try { ingest[model] = await openData.start(model, { wait: true }); } catch (e) { ingest[model] = `failed: ${e.message || e}`; }
  }
  if (openData && INGEST_NIGHTLY.length) {
    await putObject(`${OPEN_DATA_NOTES}ingest/${new Date().toISOString().slice(0, 10)}`, JSON.stringify(ingest)).catch(e => console.log(`open data: nightly ingest not noted (${e.message || e})`));
  }
  const report = await pool(regions.map(region => ({ label: region.id, run: async () => (await serverOf(region)).nightly(envFor(region)) })), 2, context);
  return INGEST_MODELS.length && openData ? { ingest, ...report } : report;
}
// The open-data card of the usage page, while a part of the forecast uses it: each model's switch, its newest
// run (latest.json), the last two weeks' nightly ingests, parity checks (every region's, added up) and
// fallbacks (each region's count, added up). About 25 small reads a region per page view, in parallel.
const OPEN_DATA_NOTES = 'cache/_domain/opendata/';
const DAYS = 14;
async function openDataUsage() {
  if (!openData) return null;
  const days = Array.from({ length: DAYS }, (_, i) => new Date(Date.now() - i * 86400_000).toISOString().slice(0, 10)).reverse();
  const read = async key => { const o = await getObject(key); return o ? JSON.parse(await o.Body.transformToString()) : null; };
  const at = REGIONS.map(r => r.path.slice(1));
  const [nightly, fallbacks, models] = await Promise.all([
    Promise.all(days.map(async day => ({ day, ingest: await read(`${OPEN_DATA_NOTES}ingest/${day}`) }))),
    Promise.all(days.map(async day => addFallbacks(day, await Promise.all(at.map(a => read(`cache/${a}/opendata/fallbacks/${day}`)))))),
    Promise.all(INGEST_MODELS.map(async model => {
      const latest = await read(`${MODELS_PREFIX}${model}/latest.json`);
      const parity = await Promise.all(days.map(async day =>
        addParity(day, await Promise.all(at.map(a => read(`cache/${a}/opendata/parity/${model}/${day}`))), at.length)));
      return {
        model,
        latest: latest && { run: latest.run, modified: latest.modified, ingested: latest.ingested, seconds: latest.seconds,
          points: latest.points, missing: latest.missing?.length ?? 0, regions: Object.keys(latest.files || {}).length },
        parity,
      };
    })),
  ]);
  let modes = {};
  try { modes = JSON.parse(process.env.OPEN_DATA_MODES || '{}'); } catch { /* shown as unknown */ }
  return { modes, models, nightly, fallbacks };
}

const JOBS = { refresh: refreshJob, nightly: (event, regions, context) => nightlyJob(regions, context) };

const TEXT = /^(text\/|application\/(json|javascript|geo\+json|xml))/;
// kept by CloudFront an hour, so a made-up address reaches the Lambda once
const notFound = { statusCode: 404, headers: { 'content-type': 'text/plain', 'cache-control': 'public, max-age=3600' }, body: 'Not found' };
// Canonical paths only: no percent-encoding and no empty or dot segments. URL parsing resolves those, so
// /api/%2e%2e/photo/... would otherwise reach a different route than the CloudFront route it came
// through, past that route's cache and the saved photo tiles.
const CANONICAL_PATH = /^(\/[A-Za-z0-9_.-]+)+$/;

export const handler = async (event, context) => {
  if (event.job) {
    if (!JOBS[event.job]) throw new Error(`no job "${event.job}" (jobs: ${Object.keys(JOBS).join(', ')})`);
    const report = await JOBS[event.job](event, regionsFor(event.region), context);
    console.log(event.job, JSON.stringify(report));
    return report;
  }

  // Function URL request (payload 2.0), forwarded by CloudFront (GET, HEAD and OPTIONS only)
  let raw = event.rawPath || '/';
  if (!CANONICAL_PATH.test(raw) || /\/\.{1,2}(\/|$)/.test(raw)) return notFound;
  // the visitor count and the owner's usage page (admin.mjs), on routes CloudFront never caches
  const visit = raw.match(/^\/api\/checkin\/(d|dw|dm|dwm)$/);
  if (visit) return countVisit(visit[1]);
  const admin = raw.match(/^\/api\/admin\/([A-Za-z0-9_-]{32,128})$/);
  if (admin) return adminRequest(admin[1], { openMeteoSpent, openData: openDataUsage });
  if (raw.startsWith('/api/')) return { ...notFound, headers: { ...notFound.headers, 'cache-control': 'no-store' } };
  // an /api query, folded into the path by CloudFront's viewer-request function (core/infra/viewer-request.js)
  let query = event.rawQueryString || '';
  const folded = raw.match(/^(.*\/api\/.*)\/_q((?:[0-9a-f]{2})+)$/);
  if (folded) { raw = folded[1]; query = Buffer.from(folded[2], 'hex').toString('latin1'); }
  const region = REGIONS.find(r => raw.startsWith(`${r.path}/`));
  const at = region ? raw.slice(region.path.length) : '';
  if (!region || !/^\/(api|fc|photo)\//.test(at)) return notFound;
  await checkPoints();
  const url = `https://${HOST}${at}${query ? `?${query}` : ''}`;
  if (new URL(url).pathname !== at) return notFound;
  const { handle } = await serverOf(region);
  // read-only: CloudFront forwards only GET and HEAD
  const res = await handle(new Request(url), envFor(region));
  // CloudFront's managed cache policy keeps an answer with no Cache-Control a day: give it a minute instead
  if (!res.headers.has('cache-control')) res.headers.set('cache-control', 'public, max-age=60');
  const buf = Buffer.from(await res.arrayBuffer());
  const text = TEXT.test(res.headers.get('content-type') || '');
  return {
    statusCode: res.status,
    headers: withStaleIfError(res.status, Object.fromEntries(res.headers)),
    body: text ? buf.toString('utf8') : buf.toString('base64'),
    isBase64Encoded: !text,
  };
};
