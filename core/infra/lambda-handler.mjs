// The Lambda: CloudFront sends /api/* here, and /photo/* tiles it hasn't saved yet (through the function
// URL), and EventBridge calls it at 12:30 UTC for the nightly run. The API itself is server/index.js; this
// file gives it its store (objects under kv/ in the private data bucket), the photo tiles' home (photo/ in
// the same bucket, which CloudFront reads directly) and the deploy's version, and converts between Lambda
// events and web Requests/Responses.
// There is no manual-run route: `yarn nightly` invokes this function with AWS credentials.
import { readFile } from 'node:fs/promises';
import { GetObjectCommand, ListObjectsV2Command, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { handle, nightly } from '../server/index.js';

const s3 = new S3Client({});
const BUCKET = process.env.DATA_BUCKET;
const PREFIX = 'kv/';

const store = {
  async get(key, type) {
    try {
      const r = await s3.send(new GetObjectCommand({ Bucket: BUCKET, Key: PREFIX + key }));
      const text = await r.Body.transformToString();
      return type === 'json' ? JSON.parse(text) : text;
    } catch (e) {
      if (e.name === 'NoSuchKey') return null;
      throw e;
    }
  },
  async put(key, value) {
    await s3.send(new PutObjectCommand({ Bucket: BUCKET, Key: PREFIX + key, Body: String(value), ContentType: 'application/json' }));
  },
  async list({ prefix = '', cursor } = {}) {
    const r = await s3.send(new ListObjectsV2Command({ Bucket: BUCKET, Prefix: PREFIX + prefix, ContinuationToken: cursor || undefined }));
    return {
      keys: (r.Contents || []).map(o => ({ name: o.Key.slice(PREFIX.length) })),
      list_complete: !r.IsTruncated,
      cursor: r.NextContinuationToken,
    };
  },
};

// Aerial photo tiles, kept for good: CloudFront's photo origin group reads photo/ first
const photos = {
  async put(key, body, cacheControl) {
    if (!key.startsWith('photo/')) throw new Error(`not a photo key: ${key}`);
    await s3.send(new PutObjectCommand({ Bucket: BUCKET, Key: key, Body: body, ContentType: 'image/jpeg', CacheControl: cacheControl }));
  },
};

// sw.js is copied next to the bundle at build time (core/build/build.ts); deploys upload a stamped copy
// with the site, so only a local run serves it from here
const env = {
  store,
  photos,
  version: process.env.SITE_VERSION || 'aws',
  readSw: () => readFile(new URL('./assets/sw.js', import.meta.url), 'utf8'),
};

const TEXT = /^(text\/|application\/(json|javascript|geo\+json|xml))/;

export const handler = async event => {
  // Nightly run: EventBridge's schedule, or `yarn nightly` ({ nightly: true })
  if (event.source === 'aws.events' || event.nightly) {
    const report = await nightly(env);
    console.log('nightly', JSON.stringify(report));
    return report;
  }

  // Function URL request (payload 2.0), forwarded by CloudFront (GET, HEAD and OPTIONS only)
  const method = event.requestContext?.http?.method || 'GET';
  const url = `https://${process.env.SITE_HOST}${event.rawPath || '/'}${event.rawQueryString ? `?${event.rawQueryString}` : ''}`;
  const res = await handle(new Request(url, { method: method === 'HEAD' ? 'GET' : method }), env);
  const buf = Buffer.from(await res.arrayBuffer());
  const text = TEXT.test(res.headers.get('content-type') || '');
  return {
    statusCode: res.status,
    headers: Object.fromEntries(res.headers),
    body: text ? buf.toString('utf8') : buf.toString('base64'),
    isBase64Encoded: !text,
  };
};
