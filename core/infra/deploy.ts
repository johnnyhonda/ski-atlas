// yarn preview | deploy | nightly | logs | kv-put | teardown | pulumi <site>: the AWS side of a site.
// Local only (there is no CI): AWS credentials come from the profile in the atlas's config, Pulumi's
// token from .env at the repo root.
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import * as readline from "node:readline/promises";
import { InvokeCommand, LambdaClient } from "@aws-sdk/client-lambda";
import { PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { buildSite, lambdaDir } from "../build/build.ts";
import { type Site, loadSite } from "../build/site.ts";
import { setupEnv } from "./env.ts";
import { landingProgram } from "./landing-site.ts";
import { runPulumi, selectStack, streamOutput } from "./pulumi.ts";
import { regionProgram } from "./region-site.ts";
import { invalidate, listSiteFiles, siteVersion, stampServiceWorker, syncSite } from "./sync.ts";

const target = (site: Site) => site.kind === "region" ? site.region.aws : site.atlas.aws;
const urlOf = (site: Site) => site.kind === "region" ? `https://${site.region.domain}/` : `https://${site.atlas.domain}/${site.atlas.path}/`;
const domainOf = (site: Site) => site.kind === "region" ? site.region.domain : site.atlas.domain;

// Build the site, then the stack's program with its files' version. A region's sw.js gets the version
// on the end of its cache name (so phones swap in the new files as one set) and goes up with the site,
// served by CloudFront from S3 like a page. A landing page's files go under its path (colorado/).
async function stackFor(site: Site, enabled = true) {
    await buildSite(site);
    let files = listSiteFiles(site.outDir);
    const version = siteVersion(files);
    if (site.kind === "region") files.push(stampServiceWorker(site.outDir, version));
    else files = files.map(f => ({ ...f, key: `${site.atlas.path}/${f.key}` }));
    const program = site.kind === "region"
        ? regionProgram(site, { enabled, siteVersion: version, lambdaDir: lambdaDir(site) })
        : landingProgram(site, enabled);
    return { stack: await selectStack(target(site), site.atlas.aws.region, program), files };
}

async function preview(site: Site, args: string[]) {
    const { stack } = await stackFor(site, !args.includes("--teardown"));
    await stack.preview({ ...streamOutput, diff: true });
}

// Stand up or update everything, upload changed site files, then clear the CDN cache if any changed.
async function deploy(site: Site) {
    const { stack, files } = await stackFor(site);
    const result = await stack.up(streamOutput);
    const changed = await syncSite(target(site).siteBucket, files);
    const distributionId = result.outputs.distributionId?.value;
    if (changed && distributionId) {
        console.log("Site files changed: invalidating CloudFront cache");
        await invalidate(distributionId);
    }
    console.log(`Done: ${urlOf(site)} (distribution ${distributionId})`);
}

const regionOnly = (site: Site) => {
    if (site.kind !== "region") throw new Error(`${site.id} is a landing page: it has no Lambda or store`);
    return site;
};

// Run the nightly job now (what EventBridge does at 12:30 UTC) and print its report
async function nightly(site: Site) {
    const lambda = new LambdaClient({});
    const r = await lambda.send(new InvokeCommand({ FunctionName: regionOnly(site).region.aws.project, Payload: JSON.stringify({ nightly: true }) }));
    const out = Buffer.from(r.Payload ?? []).toString("utf8");
    if (r.FunctionError) throw new Error(`nightly failed: ${out}`);
    console.log(JSON.stringify(JSON.parse(out), null, 2));
}

// yarn logs <site> [--follow] [--since 2h]: the Lambda's CloudWatch logs
async function logs(site: Site, args: string[]) {
    const result = spawnSync("aws", ["logs", "tail", `/aws/lambda/${regionOnly(site).region.aws.project}`, "--since", "1h", ...args], { stdio: "inherit" });
    process.exitCode = result.status ?? 1;
}

// yarn kv-put <site> <bulk.json>: write [{ key, value }] entries (core/tools/backfill_scorecard.mjs output)
// to the region's store, kv/<key> in its data bucket
async function kvPut(site: Site, args: string[]) {
    const [file] = args;
    if (!file) throw new Error("usage: yarn kv-put <site> <bulk.json>");
    const bucket = regionOnly(site).region.aws.dataBucket!;
    const entries: { key: string; value: string }[] = JSON.parse(fs.readFileSync(path.resolve(process.env.INIT_CWD || ".", file), "utf8"));
    const s3 = new S3Client({});
    for (const { key, value } of entries) {
        await s3.send(new PutObjectCommand({ Bucket: bucket, Key: `kv/${key}`, Body: value, ContentType: "application/json" }));
    }
    console.log(`${entries.length} keys written to s3://${bucket}/kv/`);
}

// Take the site offline (CloudFront, certificate, DNS, and a region's Lambda and schedule); buckets are kept.
async function teardown(site: Site, args: string[]) {
    const domain = domainOf(site);
    if (!args.includes("--yes")) {
        if (!process.stdin.isTTY) throw new Error(`Taking ${domain} offline needs --yes when run non-interactively.`);
        const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
        const answer = await rl.question(`Take ${domain} offline (CloudFront, certificate, DNS, Lambda and schedule deleted; buckets kept).\nType ${domain} to confirm: `);
        rl.close();
        if (answer.trim() !== domain) throw new Error("Aborted");
    }
    const { stack } = await stackFor(site, false);
    await stack.up(streamOutput);
    console.log(`Site torn down. \`yarn deploy ${site.id}\` brings it back.`);
}

const commands: Record<string, (site: Site, args: string[]) => Promise<void>> = {
    preview, deploy, nightly, logs, "kv-put": kvPut, teardown, pulumi: (_s, args) => runPulumi(args),
};
const multi = new Set(["preview", "deploy"]);

export async function runInfra(name: string, [id, ...args]: string[], sitesFrom: (id: string | undefined) => Promise<string[]>) {
    const ids = multi.has(name) ? await sitesFrom(id) : [id];
    if (!ids[0] || ids[0] === "all") throw new Error(`usage: yarn ${name} <site>`);
    for (const siteId of ids) {
        const site = await loadSite(siteId);
        setupEnv(site.atlas);
        if (ids.length > 1) console.log(`\n=== ${site.id} ===`);
        await commands[name](site, args);
    }
}
