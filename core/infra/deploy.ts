// The AWS side: the domain's one stack (core/infra/domain-site.ts), which serves every site, and the old
// per-region stacks that only redirect their old names (core/infra/legacy-site.ts, legacy.config.ts).
//   yarn preview|deploy [<site>|all]   build the site(s) (default all) and the Lambda (every region),
//                                      upload changed files under each site's path, update the stack
//   yarn forecasts|nightly [<region>]  run a scheduled job now, for every region or one
//   yarn logs [--follow]               the Lambda's logs
//   yarn kv-put <region> <bulk.json>   write entries to a region's store
//   yarn teardown                      take the domain offline (buckets kept)
//   yarn legacy preview|deploy|teardown <region>   one old per-region stack
//   yarn pulumi <args>                 the pinned Pulumi CLI
// Local only (there is no CI): AWS credentials come from the profile in domain.config.ts, Pulumi's token
// from .env at the repo root.
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import * as readline from "node:readline/promises";
import { InvokeCommand, LambdaClient } from "@aws-sdk/client-lambda";
import { PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { buildLambda, buildSite } from "../build/build.ts";
import { type Site, listRegions, listSites, loadAll, loadLegacy, loadSite, sitePath } from "../build/site.ts";
import { regionUrl } from "../config.ts";
import { printBudget } from "./budget.ts";
import { domainProgram } from "./domain-site.ts";
import { setupEnv } from "./env.ts";
import { legacyProgram } from "./legacy-site.ts";
import { runPulumi, selectStack, streamOutput } from "./pulumi.ts";
import { type SiteFile, type SyncScope, invalidate, listSiteFiles, siteVersion, stampServiceWorker, syncSite } from "./sync.ts";

// What a site's upload may touch in the site bucket: its own path, not the sites below it
function scopeOf(site: Site): SyncScope {
    if (site.kind === "region") return { prefix: `${site.config.path.slice(1)}/`, exclude: [] };
    if (site.kind === "landing") return { prefix: `${site.atlas.id}/`, exclude: site.regions.map(r => `${site.atlas.id}/${r.id}/`) };
    return { prefix: "", exclude: site.atlases.map(a => `${a.atlas.id}/`) };
}

// Build a site and list its files as they go up: under its path, a region's sw.js stamped with its
// version (so phones swap in the new files as one set)
async function built(site: Site): Promise<SiteFile[]> {
    await buildSite(site);
    let files = listSiteFiles(site.outDir);
    if (site.kind === "region") files.push(stampServiceWorker(site.outDir, siteVersion(files)));
    const prefix = scopeOf(site).prefix;
    return files.map(f => ({ ...f, key: `${prefix}${f.key}` }));
}

async function domainStack(enabled = true) {
    const { domain, atlases } = await loadAll();
    const lambdaDir = await buildLambda(await listRegions());
    const program = domainProgram({ domain, atlases: atlases.map(a => a.atlas), legacy: await loadLegacy(), lambdaDir, enabled });
    return selectStack(domain.aws, domain.aws.region, program);
}

const sitesOf = async (arg: string | undefined) => !arg || arg === "all" ? listSites() : [arg];

async function preview([arg]: string[]) {
    for (const id of await sitesOf(arg)) await built(await loadSite(id));
    await (await domainStack()).preview({ ...streamOutput, diff: true });
    await printBudget();
}

// Upload each site's changed files, update the stack, then clear the CDN's copy of each changed site's
// path. Files go up first, so a route never points at a path that isn't there yet.
async function deploy([arg]: string[]) {
    const { domain } = await loadAll();
    const changed: string[] = [];
    for (const id of await sitesOf(arg)) {
        const site = await loadSite(id);
        console.log(`\n=== ${site.id} ===`);
        if (await syncSite(domain.aws.siteBucket, await built(site), scopeOf(site))) changed.push(site.kind === "home" ? "/index.html" : `${sitePath(site)}/*`);
    }
    const result = await (await domainStack()).up(streamOutput);
    const distributionId = result.outputs.distributionId?.value;
    if (changed.length && distributionId) {
        console.log(`Files changed: invalidating ${changed.join(" ")}`);
        await invalidate(distributionId, changed);
    }
    console.log(`Done: https://${domain.domain}/ (distribution ${distributionId})`);
}

// Run a scheduled job now and print its report: the forecast files (on the domain's schedule) or the
// nightly run (12:30 UTC), for every region or one
const invokeJob = (job: "forecasts" | "nightly") => async ([region]: string[]) => {
    const { domain } = await loadAll();
    if (region) await loadSite(region);
    const lambda = new LambdaClient({});
    const r = await lambda.send(new InvokeCommand({ FunctionName: domain.aws.functionName, Payload: JSON.stringify({ job, ...(region ? { region } : {}) }) }));
    const out = Buffer.from(r.Payload ?? []).toString("utf8");
    if (r.FunctionError) throw new Error(`${job} failed: ${out}`);
    console.log(JSON.stringify(JSON.parse(out), null, 2));
};

async function logs(args: string[]) {
    const { domain } = await loadAll();
    const result = spawnSync("aws", ["logs", "tail", `/aws/lambda/${domain.aws.functionName}`, "--since", "1h", ...args], { stdio: "inherit" });
    process.exitCode = result.status ?? 1;
}

// yarn kv-put <region> <bulk.json>: write [{ key, value }] entries (core/tools/backfill_scorecard.mjs output)
// to the region's store, kv/<atlas>/<region>/<key> in the data bucket
async function kvPut([id, file]: string[]) {
    if (!id || !file) throw new Error("usage: yarn kv-put <region> <bulk.json>");
    const site = await loadSite(id);
    if (site.kind !== "region") throw new Error(`${id} is not a region: only regions have a store`);
    const prefix = `kv${site.config.path}/`;
    const entries: { key: string; value: string }[] = JSON.parse(fs.readFileSync(path.resolve(process.env.INIT_CWD || ".", file), "utf8"));
    const s3 = new S3Client({});
    for (const { key, value } of entries) {
        await s3.send(new PutObjectCommand({ Bucket: site.domain.aws.dataBucket, Key: prefix + key, Body: value, ContentType: "application/json" }));
    }
    console.log(`${entries.length} keys written to s3://${site.domain.aws.dataBucket}/${prefix}`);
}

async function confirm(what: string, answer: string, args: string[]) {
    if (args.includes("--yes")) return;
    if (!process.stdin.isTTY) throw new Error(`${what} needs --yes when run non-interactively.`);
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    const typed = await rl.question(`${what}\nType ${answer} to confirm: `);
    rl.close();
    if (typed.trim() !== answer) throw new Error("Aborted");
}

// Take the domain offline (CloudFront, certificate, DNS, Lambda and schedules deleted); buckets are kept
async function teardown(args: string[]) {
    const { domain } = await loadAll();
    await confirm(`Take ${domain.domain} offline (every site; buckets kept).`, domain.domain, args);
    await (await domainStack(false)).up(streamOutput);
    console.log("Torn down. `yarn deploy` brings it back.");
}

// yarn legacy preview|deploy|teardown <region>: one old per-region stack
async function legacy([action, id, ...args]: string[]) {
    const legacyConfig = await loadLegacy();
    const old = legacyConfig.regions.find(r => r.site === id);
    if (!["preview", "deploy", "teardown"].includes(action) || !old) {
        throw new Error(`usage: yarn legacy preview|deploy|teardown <${legacyConfig.regions.map(r => r.site).join("|") || "no old regions left"}>`);
    }
    const site = await loadSite(old.site);
    if (site.kind !== "region") throw new Error(`${id} is not a region`);
    const enabled = action !== "teardown";
    if (!enabled) await confirm(`Take ${old.hosts.join(", ")} offline (buckets kept).`, old.hosts[0], args);
    const target = regionUrl(site.domain, site.atlas, site.region).slice(0, -1);
    const stack = await selectStack(old, site.domain.aws.region, legacyProgram(site.domain, old, target, enabled));
    if (action === "preview") await stack.preview({ ...streamOutput, diff: true });
    else await stack.up(streamOutput);
}

const commands: Record<string, (args: string[]) => Promise<void>> = {
    preview, deploy, forecasts: invokeJob("forecasts"), nightly: invokeJob("nightly"), logs, "kv-put": kvPut, teardown, legacy,
    budget: () => printBudget(),
    pulumi: args => runPulumi(args),
};
export const infraCommands = Object.keys(commands);

export async function runInfra(name: string, args: string[]) {
    const { domain } = await loadAll();
    setupEnv(domain);
    await commands[name](args);
}

