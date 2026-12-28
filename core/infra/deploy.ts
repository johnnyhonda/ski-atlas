// The AWS side: the domain's one stack (core/infra/domain-site.ts), which serves every site.
//   yarn preview|deploy [<site>|all]   build the site(s) (default all) and the Lambda (every region),
//                                      upload changed files under each site's path, update the stack
//   yarn refresh [<region> [<file>]] [--force]   remake expired data files now (all regions, one, one file)
//   yarn nightly [<region>]            run the nightly job now, for every region or one
//   yarn logs [--follow]               the Lambda's logs
//   yarn usage                         this month's use of the CloudFront plan's allowance (usage.ts)
//   yarn admin-link [--rotate]         the address of the owner's usage page, with its key (--rotate: a new key)
//   yarn kv-put <region> <bulk.json>   write entries to a region's store
//   yarn teardown                      take the domain offline (buckets kept)
//   yarn pulumi <args>                 the pinned Pulumi CLI
//   yarn assets status|import|pull     the logos and photos kept out of the repo (assets.ts)
//   yarn access preview|deploy         who may release, and the assets bucket (access.ts): owner's machine only
// On the owner's machine AWS credentials come from the profile in domain.config.ts and Pulumi's token from
// .env at the repo root; in a release (.github/workflows/release.yml) both come from OIDC (env.ts).
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import * as readline from "node:readline/promises";
import { InvokeCommand, LambdaClient } from "@aws-sdk/client-lambda";
import { PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { GetParameterCommand, PutParameterCommand, SSMClient } from "@aws-sdk/client-ssm";
import { randomBytes } from "node:crypto";
import { buildLambda, buildSite } from "../build/build.ts";
import { type Site, listRegions, listSites, loadAll, loadSite, sitePath } from "../build/site.ts";
import { printBudget } from "./budget.ts";
import { printUsage } from "./usage.ts";
import { domainProgram } from "./domain-site.ts";
import { resolveAccount, setupEnv } from "./env.ts";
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
    const program = domainProgram({ domain, atlases: atlases.map(a => a.atlas), lambdaDir, enabled });
    return selectStack(domain.aws, domain.aws.region, program, domain.aws.costTag);
}

const sitesOf = async (arg: string | undefined) => !arg || arg === "all" ? listSites() : [arg];

async function preview([arg]: string[]) {
    for (const id of await sitesOf(arg)) await built(await loadSite(id));
    await (await domainStack()).preview({ ...streamOutput, diff: true });
    await printBudget();
}

// Upload each site's changed files, clear the CDN's copy of each changed site's path, then update the
// stack. Files go up first, so a route never points at a path that isn't there yet; the copies are cleared
// before the stack changes, so a stack update that fails can't leave new files behind old cached copies
// (the next deploy finds nothing to upload, so it wouldn't clear them).
async function deploy([arg]: string[]) {
    const { domain } = await loadAll();
    const stack = await domainStack();
    const before = (await stack.outputs()).distributionId?.value;
    const changed: string[] = [], regions: string[] = [];
    for (const id of await sitesOf(arg)) {
        const site = await loadSite(id);
        console.log(`\n=== ${site.id} ===`);
        const keys = await syncSite(domain.aws.siteBucket, await built(site), scopeOf(site));
        if (!keys.length) continue;
        // The home page owns the bucket's root, so a wildcard would clear every site: name its own changed
        // files instead (index.html, favorites/, starred/, img/...). Hashed assets/ never need clearing.
        if (site.kind === "home") changed.push(...keys.filter(k => !k.startsWith("assets/")).map(k => `/${k}`));
        else changed.push(`${sitePath(site)}/*`);
        if (site.kind === "region") regions.push(sitePath(site));
    }
    if (changed.length && before) {
        console.log(`Files changed: invalidating ${changed.join(" ")}`);
        await invalidate(before, changed);
    }
    const result = await stack.up(streamOutput);
    const distributionId = result.outputs.distributionId?.value;
    // a first deploy: the distribution is new, with nothing cached
    if (changed.length && distributionId && !before) await invalidate(distributionId, changed);
    console.log(`Done: https://${domain.domain}/ (distribution ${distributionId})`);
    // a phone without the developer switch (theme.js) takes up to an hour to see a region's new version:
    // one of these, opened on it, turns the switch on and updates that region now
    if (regions.length) console.log(`New version now, on any device:\n${regions.map(p => `  https://${domain.domain}${p}/?update`).join("\n")}`);
}

// Run a Lambda job now and print its report: remake data files (`refresh [<region> [<file>]] [--force]`) or
// the nightly run (12:30 UTC), for every region or one
const invokeJob = (job: "refresh" | "nightly") => async (args: string[]) => {
    const { domain } = await loadAll();
    const force = args.includes("--force");
    const [region, name] = args.filter(a => a !== "--force");
    if (region) await loadSite(region);
    const lambda = new LambdaClient({});
    const payload = { job, ...(region ? { region } : {}), ...(name ? { name } : {}), ...(force ? { force } : {}) };
    const r = await lambda.send(new InvokeCommand({ FunctionName: domain.aws.functionName, Payload: JSON.stringify(payload) }));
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

// The usage page's address with its key, for the owner's bookmark (core/build/admin.ts). --rotate puts a new
// key in its place (the old address stops working within five minutes); the access stack made the first.
async function adminLink(args: string[]) {
    const { domain } = await loadAll();
    const ssm = new SSMClient({});
    const Name = domain.aws.adminKeyParam;
    if (args.includes("--rotate")) {
        await ssm.send(new PutParameterCommand({ Name, Value: randomBytes(32).toString("base64url"), Type: "SecureString", Overwrite: true }));
        console.log("New key: the old address stops working within five minutes.");
    }
    let key: string | undefined;
    try {
        key = (await ssm.send(new GetParameterCommand({ Name, WithDecryption: true }))).Parameter?.Value;
    } catch (e) {
        if ((e as Error).name === "ParameterNotFound") throw new Error(`no key yet: yarn access deploy makes it (${Name})`);
        throw e;
    }
    console.log(`https://${domain.domain}/admin/#${key}`);
}

const commands: Record<string, (args: string[]) => Promise<void>> = {
    preview, deploy, refresh: invokeJob("refresh"), nightly: invokeJob("nightly"), logs, "kv-put": kvPut, teardown,
    budget: () => printBudget(),
    usage: async () => printUsage((await loadAll()).domain),
    "admin-link": adminLink,
    pulumi: args => runPulumi(args),
    assets: async args => (await import("./assets.ts")).runAssets(args),
    access: async args => (await import("./access.ts")).runAccess(args),
};
export const infraCommands = Object.keys(commands);

export async function runInfra(name: string, args: string[]) {
    const { domain } = await loadAll();
    // the budget is arithmetic on the config: it needs no credentials, so CI runs it too
    if (name !== "budget") { setupEnv(domain); await resolveAccount(domain); }
    await commands[name](args);
}

