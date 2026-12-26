// Images that aren't in the open repo: resort and center logos (trademarks) and supplied photos, the
// git-ignored logos/ folders. Their originals live in a private, versioned S3 bucket (core/infra/access.ts),
// stored by content hash; assets.json at the repo root lists each served file, its original and its profile.
// Every served file is made from its original by core/tools/normalize_image.py, so every logo comes out the
// same way (trimmed, square, at most 192 px, lossless) and a new kind of image is a new profile.
//   yarn assets status             what's registered, missing or different here
//   yarn assets import [--replace] [files...]   store new files in logos/ (from logos.py or the owner) as
//                                  originals and register them; --replace stores changed ones again
//   yarn assets pull               make every registered file from its original (a release does this in CI)
// A clone without access to the bucket builds without them: cards show initials (snowbars.js resortBadge).
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import { GetObjectCommand, HeadObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { loadAll, repoRoot } from "../build/site.ts";

const REGISTRY = path.join(repoRoot, "assets.json");
const CACHE = path.join(repoRoot, ".build", "cache", "assets");
const NORMALIZE = path.join(repoRoot, "core", "tools", "normalize_image.py");

interface Entry { sha256: string; profile: string; source?: string }
interface Registry {
    /** domain.config.ts release.assetsBucket */
    bucket: string;
    /** the folders whose files are kept here, as globs from the repo root (one * per path segment) */
    dirs: string[];
    /** which profile a new file gets, by its name: the first match wins */
    profiles: { match: string; profile: string }[];
    files: Record<string, Entry>;
}

let bucket = "";
const readRegistry = (): Registry => ({ ...JSON.parse(fs.readFileSync(REGISTRY, "utf8")), bucket });
function writeRegistry({ bucket: _, ...r }: Registry) {
    r.files = Object.fromEntries(Object.entries(r.files).sort(([a], [b]) => a.localeCompare(b)));
    fs.writeFileSync(REGISTRY, JSON.stringify(r, null, 2) + "\n");
}

const globRe = (glob: string) => new RegExp(`^${glob.split("*").map(s => s.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join("[^/]*")}$`);
const sha256 = (data: Buffer) => createHash("sha256").update(data).digest("hex");
const extOf = (file: string) => path.extname(file).slice(1).toLowerCase();
const originalKey = (e: Entry, file: string) => `originals/${e.sha256}.${extOf(file)}`;

/** The folders a glob names (one * per path segment), relative to the repo root */
function expand(glob: string): string[] {
    let dirs = [""];
    for (const seg of glob.split("/")) {
        const re = globRe(seg);
        dirs = dirs.flatMap(d => {
            const full = path.join(repoRoot, d);
            if (!fs.existsSync(full)) return [];
            return fs.readdirSync(full, { withFileTypes: true }).filter(e => e.isDirectory() && re.test(e.name)).map(e => d ? `${d}/${e.name}` : e.name);
        });
    }
    return dirs;
}

/** Every file in the registry's folders, relative to the repo root */
function localFiles(r: Registry): string[] {
    return r.dirs.flatMap(expand).flatMap(d => fs.readdirSync(path.join(repoRoot, d), { withFileTypes: true })
        .filter(f => f.isFile() && !f.name.startsWith(".")).map(f => `${d}/${f.name}`)).sort();
}

function profileFor(r: Registry, file: string): string {
    const name = path.basename(file);
    const rule = r.profiles.find(p => globRe(p.match).test(name));
    if (!rule) throw new Error(`${file}: no profile in assets.json "profiles" matches ${name}`);
    return rule.profile;
}

const python = () => {
    const venv = path.join(repoRoot, ".venv", "bin", "python");
    return fs.existsSync(venv) ? venv : "python3";
};
let versions: Record<string, string> | undefined;
function profileVersion(profile: string): string {
    const all = versions ??= Object.fromEntries(execFileSync(python(), ["-I", NORMALIZE, "--versions"], { encoding: "utf8" }).trim().split(" ").map(kv => kv.split("=")));
    const v = all[profile];
    if (!v) throw new Error(`profile "${profile}" is not in core/tools/normalize_image.py`);
    return v;
}

const s3 = () => new S3Client({});

/** The original's bytes: from this machine's cache, else the bucket */
async function original(r: Registry, file: string, e: Entry): Promise<string> {
    const cached = path.join(CACHE, "originals", `${e.sha256}.${extOf(file)}`);
    if (fs.existsSync(cached)) return cached;
    const got = await s3().send(new GetObjectCommand({ Bucket: r.bucket, Key: originalKey(e, file) }));
    const data = Buffer.from(await got.Body!.transformToByteArray());
    if (sha256(data) !== e.sha256) throw new Error(`${file}: the stored original doesn't match its hash`);
    fs.mkdirSync(path.dirname(cached), { recursive: true });
    fs.writeFileSync(cached, data);
    return cached;
}

/** The served file made from the original (cached by original, profile and the profile's version) */
async function made(r: Registry, file: string, e: Entry): Promise<{ out: string; note: string }> {
    const out = path.join(CACHE, "made", `${e.sha256}-${e.profile}-v${profileVersion(e.profile)}.${extOf(file)}`);
    if (fs.existsSync(out)) return { out, note: "" };
    const src = await original(r, file, e);
    fs.mkdirSync(path.dirname(out), { recursive: true });
    const note = execFileSync(python(), ["-I", NORMALIZE, e.profile, src, `${out}.tmp`], { encoding: "utf8" }).trim();
    fs.renameSync(`${out}.tmp`, out);
    return { out, note };
}

const same = (a: string, b: string) => fs.existsSync(b) && fs.readFileSync(a).equals(fs.readFileSync(b));

async function pull() {
    const r = readRegistry();
    let wrote = 0;
    const low: string[] = [];
    for (const [file, e] of Object.entries(r.files)) {
        const { out, note } = await made(r, file, e);
        if (note.includes("low resolution")) low.push(file);
        const dest = path.join(repoRoot, file);
        if (same(out, dest)) continue;
        fs.mkdirSync(path.dirname(dest), { recursive: true });
        fs.copyFileSync(out, dest);
        wrote++;
        console.log(`${file}${note ? `: ${note}` : ""}`);
    }
    console.log(`Assets: ${Object.keys(r.files).length} registered, ${wrote} written`);
    if (low.length) console.log(`Under 96 px (a better original would look sharper on phones): ${low.map(f => path.basename(f, path.extname(f))).join(", ")}`);
}

async function status() {
    const r = readRegistry();
    const local = new Set(localFiles(r));
    const rows: string[] = [];
    for (const [file, e] of Object.entries(r.files)) {
        if (!local.has(file)) rows.push(`missing here  ${file}`);
        else if (!same((await made(r, file, e)).out, path.join(repoRoot, file))) rows.push(`different     ${file}`);
        local.delete(file);
    }
    for (const file of local) rows.push(`not stored    ${file}`);
    console.log(rows.length ? rows.join("\n") : "Every file is stored and up to date.");
    console.log(`(${Object.keys(r.files).length} registered; "yarn assets pull" makes missing and different files, "yarn assets import" stores new ones)`);
}

async function importFiles(args: string[]) {
    const r = readRegistry();
    const replace = args.includes("--replace");
    const named = args.filter(a => !a.startsWith("--")).map(a => path.relative(repoRoot, path.resolve(process.env.INIT_CWD || repoRoot, a)).split(path.sep).join("/"));
    const files = named.length ? named : localFiles(r);
    const client = s3();
    let added = 0;
    for (const file of files) {
        const data = fs.readFileSync(path.join(repoRoot, file));
        const hash = sha256(data);
        const known = r.files[file];
        if (known) {
            if (known.sha256 === hash) continue;
            // the file here is the one made from the stored original: nothing new
            if (same((await made(r, file, known)).out, path.join(repoRoot, file))) continue;
            if (!replace) { console.log(`different     ${file} (--replace stores it as its new original)`); continue; }
        }
        const e: Entry = { sha256: hash, profile: known?.profile ?? profileFor(r, file), ...(known?.source ? { source: known.source } : {}) };
        const Key = originalKey(e, file);
        const exists = await client.send(new HeadObjectCommand({ Bucket: r.bucket, Key })).then(() => true, () => false);
        if (!exists) await client.send(new PutObjectCommand({ Bucket: r.bucket, Key, Body: data }));
        const cached = path.join(CACHE, "originals", `${hash}.${extOf(file)}`);
        fs.mkdirSync(path.dirname(cached), { recursive: true });
        fs.writeFileSync(cached, data);
        r.files[file] = e;
        added++;
        console.log(`stored        ${file} (${e.profile})`);
    }
    writeRegistry(r);
    console.log(`${added} stored. Now "yarn assets pull" makes the served files from them.`);
}

export async function runAssets([sub, ...args]: string[]) {
    bucket = (await loadAll()).domain.release.assetsBucket;
    if (sub === "pull") return pull();
    if (sub === "status") return status();
    if (sub === "import") return importFiles(args);
    throw new Error("usage: yarn assets <status|import [--replace] [files...]|pull>");
}
