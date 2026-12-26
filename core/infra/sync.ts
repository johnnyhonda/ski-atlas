// Site files: a site's built folder (.build/<site>/dist), uploaded by content hash to the landing bucket
// under the site's path (colorado/ for the landing page, colorado/<region>/ for a region).
// Files are read from the build, so git-ignored logos/ (trademarks and supplied photos, made from their
// originals by `yarn assets pull`, assets.json) are published too.
import { createHash } from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import { CloudFrontClient, CreateInvalidationCommand } from "@aws-sdk/client-cloudfront";
import { DeleteObjectsCommand, ListObjectsV2Command, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import * as mime from "mime-types";

export interface SiteFile { key: string; file: string; md5: string }

// sw.js isn't part of the version (it carries it): stampServiceWorker adds it to the list
const SKIP = new Set([".DS_Store", "sw.js"]);

export function listSiteFiles(dir: string): SiteFile[] {
    if (!fs.existsSync(dir)) throw new Error(`${dir} is missing: build the site first`);
    const out: SiteFile[] = [];
    const walk = (d: string) => {
        for (const entry of fs.readdirSync(d, { withFileTypes: true })) {
            const full = path.join(d, entry.name);
            const key = path.relative(dir, full).split(path.sep).join("/");
            if (SKIP.has(key) || entry.name === ".DS_Store") continue;
            if (entry.isDirectory()) walk(full);
            else if (entry.isFile()) out.push({ key, file: full, md5: createHash("md5").update(fs.readFileSync(full)).digest("hex") });
        }
    };
    walk(dir);
    return out.sort((a, b) => a.key.localeCompare(b.key));
}

export const siteVersion = (files: SiteFile[]) =>
    createHash("sha256").update(files.map(f => `${f.key} ${f.md5}`).join("\n")).digest("hex").slice(0, 12);

// The built sw.js with the version on the end of its cache name (the first 8 characters, as the Lambda
// stamped it before sw.js moved to S3), as an upload. Pages' rule applies: browsers check it on every
// visit, CloudFront keeps it until the deploy's invalidation.
export function stampServiceWorker(dir: string, version: string): SiteFile {
    const file = path.join(dir, "sw.js");
    const src = fs.readFileSync(file, "utf8");
    if (!/const CACHE = '[^']+';/.test(src)) throw new Error(`${file}: no CACHE name to stamp`);
    const stamped = src.replace(/const CACHE = '([^']+)';/, (_m, name) => `const CACHE = '${name}-${version.slice(0, 8)}';`);
    fs.writeFileSync(file, stamped);
    return { key: "sw.js", file, md5: createHash("md5").update(stamped).digest("hex") };
}

export const contentType = (key: string) => {
    if (key.endsWith(".js") || key.endsWith(".mjs")) return "text/javascript; charset=utf-8";
    if (key.endsWith(".webmanifest")) return "application/manifest+json";
    // GeoJSON goes out as JSON: CloudFront compresses application/json but not application/geo+json, and
    // a region's streams layer is 5 MB as it is, about 1 MB compressed
    if (key.endsWith(".geojson")) return "application/json; charset=utf-8";
    const type = mime.lookup(key) || "application/octet-stream";
    return /^(text\/|application\/(json|xml)|image\/svg)/.test(type) ? `${type}; charset=utf-8` : type;
};
// Keys carry the site's path (colorado/central/assets/...), so each rule matches a folder anywhere in it.
// assets/ names carry a hash of their contents (the build's scripts and styles), so browsers keep them
// for a year without asking; terrain tiles change only when core/tools/terrain.py rebuilds them; images
// and logos browsers keep a day (a page redraws its list as each forecast arrives, and with max-age=0 every
// redraw asked again for every logo); everything else (pages, data) browsers check back each time.
// CloudFront keeps all of it until a deploy invalidates.
const under = (key: string, dir: string) => key.startsWith(`${dir}/`) || key.includes(`/${dir}/`);
// sw.js browsers keep an hour (theme.js registers it with updateViaCache 'all'): every page a visitor
// opens would otherwise ask CloudFront whether the app changed. A deploy reaches a returning visitor within
// the hour (browsers ask again past 24 h, whatever the header says); a device with the developer switch on
// (?update, theme.js) checks on every page.
export const cacheControl = (key: string) => under(key, "assets") ? "public, max-age=31536000, immutable"
    : key === "sw.js" || key.endsWith("/sw.js") ? "public, max-age=3600, s-maxage=31536000"
    : under(key, "tiles") ? "public, max-age=604800"
    : under(key, "img") || under(key, "logos") ? "public, max-age=86400, s-maxage=31536000"
    : "public, max-age=0, must-revalidate, s-maxage=31536000";

// The marker holds the rules' hash as its body, so its ETag is the hash's MD5 (compared without a read)
const RULES_KEY = ".header-rules";
const rulesHash = createHash("md5").update(`${contentType}\n${cacheControl}\n${under}`).digest("hex");
const rulesBody = `${rulesHash}\n`;
const rulesETag = createHash("md5").update(rulesBody).digest("hex");

async function pool<T>(items: T[], size: number, fn: (item: T) => Promise<void>) {
    let i = 0;
    await Promise.all(Array.from({ length: size }, async () => { while (i < items.length) await fn(items[i++]); }));
}

// Which part of a shared bucket a site owns: keys under prefix, minus those under any of exclude (the
// landing page owns colorado/ but not the regions' colorado/<region>/)
export interface SyncScope { prefix: string; exclude: string[] }

// Upload new and changed files, delete ones of this site's scope no longer in it. Returns the keys uploaded or deleted.
export async function syncSite(bucket: string, files: SiteFile[], scope: SyncScope): Promise<string[]> {
    const s3 = new S3Client({});
    const remote = new Map<string, string>();
    let token: string | undefined;
    do {
        const page = await s3.send(new ListObjectsV2Command({ Bucket: bucket, Prefix: scope.prefix, ContinuationToken: token }));
        for (const o of page.Contents ?? []) {
            if (!scope.exclude.some(x => o.Key!.startsWith(x))) remote.set(o.Key!, (o.ETag ?? "").replaceAll('"', ""));
        }
        token = page.NextContinuationToken;
    } while (token);
    const outside = files.filter(f => !f.key.startsWith(scope.prefix) || scope.exclude.some(x => f.key.startsWith(x)));
    if (outside.length) throw new Error(`${outside[0].key} is outside ${scope.prefix}`);

    // A file's headers are set when it's uploaded, and only changed files are uploaded: when the header
    // rules change, every file of the site goes up again once, so none keeps the old headers
    const marker = `${scope.prefix}${RULES_KEY}`;
    const rulesNow = remote.get(marker) === rulesETag;
    remote.delete(marker);
    const changed = files.filter(f => !rulesNow || remote.get(f.key) !== f.md5);
    const local = new Set(files.map(f => f.key));
    const stale = [...remote.keys()].filter(k => !local.has(k));

    await pool(changed, 16, async f => {
        await s3.send(new PutObjectCommand({
            Bucket: bucket, Key: f.key, Body: fs.readFileSync(f.file),
            ContentType: contentType(f.key), CacheControl: cacheControl(f.key),
        }));
    });
    // Old hashed assets are deleted only after the new pages are up, so a page loaded a moment before
    // the deploy can still fetch its scripts
    for (let i = 0; i < stale.length; i += 1000) {
        await s3.send(new DeleteObjectsCommand({ Bucket: bucket, Delete: { Objects: stale.slice(i, i + 1000).map(Key => ({ Key })) } }));
    }
    if (!rulesNow) {
        await s3.send(new PutObjectCommand({ Bucket: bucket, Key: marker, Body: rulesBody, ContentType: "text/plain; charset=utf-8", CacheControl: "no-store" }));
        console.log("Header rules changed: every file uploaded again");
    }
    console.log(`Site files: ${files.length} total, ${changed.length} uploaded, ${stale.length} deleted`);
    return [...changed.map(f => f.key), ...stale];
}

export async function invalidate(distributionId: string, paths: string[]) {
    const cf = new CloudFrontClient({});
    await cf.send(new CreateInvalidationCommand({
        DistributionId: distributionId,
        InvalidationBatch: { CallerReference: `deploy-${Date.now()}`, Paths: { Quantity: paths.length, Items: paths } },
    }));
}
