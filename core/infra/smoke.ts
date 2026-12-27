// yarn smoke [--version v1.2.3]: the live site after a deploy, through CloudFront as a visitor gets it. The
// release runs it after deploying and before tagging (.releaserc.json), so a release that broke the site
// never gets a version; `yarn release v<previous>` puts the last good one back.
//   - the home page (and, with --version, that it shows that version: it waits out the invalidation)
//   - each state's page, each region's page and service worker
//   - each region's forecasts file (fc/points.json): JSON with every point of the region
// No credentials: plain HTTPS. About 50 requests, against the CloudFront plan's million a month.
import * as fs from "node:fs";
import * as path from "node:path";
import { listSites, loadAll, loadSite } from "../build/site.ts";

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

export async function smoke(args: string[]) {
    const { domain } = await loadAll();
    const i = args.indexOf("--version");
    const version = i >= 0 ? args[i + 1] : process.env.SITE_VERSION;
    const base = `https://${domain.domain}`;
    const ua = { "User-Agent": `ski-atlas-smoke (${domain.repo})` };
    const failures: string[] = [];

    const get = async (path: string, timeoutMs = 60_000) => {
        const r = await fetch(`${base}${path}`, { headers: ua, signal: AbortSignal.timeout(timeoutMs), redirect: "follow" });
        return { status: r.status, body: await r.text() };
    };
    const check = async (path: string, ok: (body: string) => string | null) => {
        try {
            const { status, body } = await get(path);
            const problem = status !== 200 ? `HTTP ${status}` : ok(body);
            console.log(`${problem ? "FAIL" : "ok  "} ${path}${problem ? `: ${problem}` : ""}`);
            if (problem) failures.push(`${path}: ${problem}`);
        } catch (e) {
            console.log(`FAIL ${path}: ${(e as Error).message}`);
            failures.push(`${path}: ${(e as Error).message}`);
        }
    };

    // The home page, with the new version once the invalidation has reached the edge (a few minutes at most)
    if (version) {
        const want = `>${version}<`;
        let seen = "";
        for (const deadline = Date.now() + 8 * 60_000; Date.now() < deadline; await sleep(15_000)) {
            const { status, body } = await get("/").catch(e => ({ status: 0, body: String(e) }));
            seen = status === 200 ? (/<footer class="sheet-foot">(.*?)<\/footer>/.exec(body)?.[1] ?? "no version line") : `HTTP ${status}`;
            if (body.includes(want)) break;
        }
        if (seen.includes(want)) console.log(`ok   / shows ${version}`);
        else { console.log(`FAIL / doesn't show ${version} after 8 minutes (it shows: ${seen.replace(/<[^>]+>/g, "")})`); failures.push(`/ doesn't show ${version}`); }
    } else {
        await check("/", b => b.includes('class="sheet-foot"') ? null : "no version line");
    }

    // the owner's usage page, and its data route turning away a made-up key (core/infra/admin.mjs)
    await check("/admin/", b => b.includes("/api/admin/") ? null : "not the usage page");
    {
        const { status } = await get(`/api/admin/${"x".repeat(40)}`).catch(() => ({ status: 0 }));
        if (status === 404) console.log("ok   /api/admin/ turns away a wrong key");
        else { console.log(`FAIL /api/admin/ answered a wrong key with HTTP ${status}`); failures.push("/api/admin/ wrong key"); }
    }

    for (const id of await listSites()) {
        const site = await loadSite(id);
        if (site.kind === "landing") await check(`/${site.atlas.id}/`, b => b.includes(site.atlas.name) ? null : `no "${site.atlas.name}"`);
        if (site.kind !== "region") continue;
        const at = site.config.path;
        await check(`${at}/`, b => b.includes("<html") ? null : "not a page");
        await check(`${at}/sw.js`, b => /const CACHE = '/.test(b) ? null : "not the service worker");
        const ids: string[] = JSON.parse(fs.readFileSync(path.join(site.regionDir, "public", "data", "resorts.json"), "utf8")).resorts.map((r: { id: string }) => r.id);
        await check(`${at}/fc/points.json`, b => {
            const points = JSON.parse(b).points ?? {};
            const missing = ids.filter(p => !(p in points));
            return !Object.keys(points).length ? "no points" : missing.length ? `missing ${missing.join(", ")}` : null;
        });
    }

    if (failures.length) throw new Error(`Smoke test: ${failures.length} failed. The site is deployed; to put the last good release back: yarn release v<previous>`);
    console.log("Smoke test passed");
}
