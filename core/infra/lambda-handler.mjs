// The domain's one Lambda (core/infra/domain-site.ts). Every region's server (core/server, built once per
// region with its config and data: core/build/build.ts buildLambda) sits beside this file as its own module,
// listed in regions.json and loaded only when something for that region arrives:
//   - CloudFront sends <region path>/api/* here, and <region path>/photo/* tiles not saved yet, through the
//     function URL. The region is found from the path, which comes off before the server sees it.
//   - EventBridge sends { job: "forecasts" } on the domain's schedule and { job: "nightly" } once a day;
//     `yarn forecasts|nightly [<region>]` sends the same, optionally for one region.
// The data bucket (DATA_BUCKET) holds every region, under its path:
//   kv/<atlas>/<region>/<key>       the region's store, its record (scorecard history, corrections)
//   cache/<atlas>/<region>/<key>    working copies the scheduled job can remake (old versions kept a day)
//   public/<atlas>/<region>/fc/     the scheduled files, and photo/ the saved aerial tiles: what CloudFront
//                                   reads, as <region path>/fc/ and /photo/ (the distribution's origin path
//                                   is /public, and nothing else in the bucket is readable by it)
import { readFile } from 'node:fs/promises';
import { GetObjectCommand, ListObjectsV2Command, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';

const s3 = new S3Client({});
const BUCKET = process.env.DATA_BUCKET;
const HOST = process.env.SITE_HOST;
// Requests in flight at once for a scheduled run, across every region (domain.config.ts schedule.atOnce)
const AT_ONCE = +process.env.JOB_AT_ONCE || 4;
// A scheduled run stops starting work this long before the Lambda's time runs out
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

// Scheduled files are kept at the edge 5 minutes, so a new one is seen within 5 minutes of its run
const FC_CC = 'public, max-age=300';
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
      async put(key, body, cacheControl) {
        if (!key.startsWith('photo/')) throw new Error(`not a photo key: ${key}`);
        await s3.send(new PutObjectCommand({ Bucket: BUCKET, Key: pub + key, Body: body, ContentType: 'image/jpeg', CacheControl: cacheControl }));
      },
    },
    forecasts: {
      async put(name, body) {
        if (!/^[a-z0-9-]+\.json$/.test(name)) throw new Error(`not a forecast file: ${name}`);
        await s3.send(new PutObjectCommand({ Bucket: BUCKET, Key: `${pub}fc/${name}`, Body: body, ContentType: 'application/json', CacheControl: FC_CC }));
      },
    },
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

// Every region's scheduled files through one queue: the request rate has one ceiling however many regions
async function forecastsJob(regions, context) {
  const tasks = [];
  for (const region of regions) {
    try {
      const list = await (await serverOf(region)).forecastTasks(envFor(region));
      tasks.push(...list.map(t => ({ label: `${region.id} ${t.name}`, run: t.run })));
    } catch (e) { tasks.push({ label: region.id, run: () => Promise.reject(e) }); }
  }
  return pool(tasks, AT_ONCE, context);
}

// Each region's nightly run (scorecard snapshot, observations, corrections), two regions at a time
const nightlyJob = (regions, context) =>
  pool(regions.map(region => ({ label: region.id, run: async () => (await serverOf(region)).nightly(envFor(region)) })), 2, context);

const TEXT = /^(text\/|application\/(json|javascript|geo\+json|xml))/;
const notFound = { statusCode: 404, headers: { 'content-type': 'text/plain', 'cache-control': 'no-store' }, body: 'Not found' };

export const handler = async (event, context) => {
  const job = event.job || (event.forecasts ? 'forecasts' : event.nightly ? 'nightly' : null);
  if (job) {
    const regions = regionsFor(event.region);
    const report = job === 'forecasts' ? await forecastsJob(regions, context) : await nightlyJob(regions, context);
    console.log(job, JSON.stringify(report));
    return report;
  }

  // Function URL request (payload 2.0), forwarded by CloudFront (GET, HEAD and OPTIONS only)
  const raw = event.rawPath || '/';
  const region = REGIONS.find(r => raw.startsWith(`${r.path}/`));
  const at = region ? raw.slice(region.path.length) : '';
  if (!region || !/^\/(api|photo)\//.test(at)) return notFound;
  const method = event.requestContext?.http?.method || 'GET';
  const url = `https://${HOST}${at}${event.rawQueryString ? `?${event.rawQueryString}` : ''}`;
  const { handle } = await serverOf(region);
  const res = await handle(new Request(url, { method: method === 'HEAD' ? 'GET' : method }), envFor(region));
  const buf = Buffer.from(await res.arrayBuffer());
  const text = TEXT.test(res.headers.get('content-type') || '');
  return {
    statusCode: res.status,
    headers: Object.fromEntries(res.headers),
    body: text ? buf.toString('utf8') : buf.toString('base64'),
    isBase64Encoded: !text,
  };
};
