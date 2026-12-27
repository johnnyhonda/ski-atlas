// Entry point for the package.json scripts. Sites are the domain's home page ("home"), an atlas's landing
// page ("colorado") or a region ("colorado/north"); `yarn sites` lists them.
//   yarn dev <site> [--port N]     from source, no AWS
//   yarn serve <site> [--port N]   the built files, no AWS
//   yarn build [<site>|all]
//   yarn check                     load and check every atlas and region
//   yarn new-region <atlas>/<id>   start a region from the template (core/templates/region)
//   yarn tool <site> <script> [args]   one of core/tools, for that site
//   yarn setup-region <atlas>/<id> [--force]   a region's data tools in order (core/build/setup.ts)
//   yarn release [--dry-run] [v1.2.3]   start a release on GitHub and follow it (core/infra/release.ts)
//   yarn smoke [--version v1.2.3]  check the live site (core/infra/smoke.ts); a release runs it before tagging
//   yarn preview|deploy|refresh|nightly|logs|kv-put|teardown|budget|usage|admin-link|pulumi|assets|access   AWS (core/infra/deploy.ts)
// Releases run on GitHub (.github/workflows/release.yml), started by the owner; `yarn deploy` on the owner's
// machine (AWS profile from domain.config.ts, Pulumi token from .env) stays for emergencies (env.ts).
import { buildSite } from "../build/build.ts";
import { listSites, loadAll, loadSite } from "../build/site.ts";
import { setupRegion } from "../build/setup.ts";
import { runTool } from "../build/tools.ts";
import { serve } from "./dev.ts";
import { newRegion } from "./scaffold.ts";

const INFRA = ["preview", "deploy", "refresh", "nightly", "logs", "kv-put", "teardown", "budget", "usage", "admin-link", "pulumi", "assets", "access"];

const portOf = (args: string[]) => {
    const i = args.indexOf("--port");
    return Number(i >= 0 ? args[i + 1] : process.env.PORT || 8787);
};

const commands: Record<string, (args: string[]) => Promise<void>> = {
    async sites() { console.log((await listSites()).join("\n")); },
    async check() {
        const { atlases, warnings } = await loadAll();
        const sites = await listSites();
        for (const s of sites) await loadSite(s);
        for (const w of warnings) console.warn(`warning: ${w}`);
        console.log(`ok: ${atlases.length} atlas(es), ${sites.filter(s => s.includes("/")).length} regions`);
    },
    async "new-region"([id]) { await newRegion(id); },
    async release(args) { await (await import("./release.ts")).release(args); },
    async smoke(args) { await (await import("./smoke.ts")).smoke(args); },
    async "setup-region"([id, ...args]) {
        if (!id) throw new Error("usage: yarn setup-region <atlas>/<region> [--force]");
        await setupRegion(id, args);
    },
    async dev([id, ...args]) { await serve(await loadSite(id), portOf(args)); },
    async serve([id, ...args]) { await serve(await loadSite(id), portOf(args), { built: true }); },
    async tool([id, script, ...args]) {
        if (!script) throw new Error("usage: yarn tool <site> <script> [args]");
        // a region still being set up can run its tools (nws_zones.mjs, calibrate.py)
        await runTool(await loadSite(id, false), script, args);
    },
    async build([id]) {
        for (const s of !id || id === "all" ? await listSites() : [id]) {
            const t = Date.now();
            await buildSite(await loadSite(s));
            console.log(`built ${s} in ${((Date.now() - t) / 1000).toFixed(1)} s`);
        }
    },
};

async function main() {
    const [name, ...args] = process.argv.slice(2);
    if (INFRA.includes(name)) {
        const { runInfra } = await import("./deploy.ts");
        return runInfra(name, args);
    }
    const command = commands[name];
    if (!command) throw new Error(`usage: yarn <${[...Object.keys(commands), ...INFRA].join("|")}> ...`);
    await command(args);
}

main().catch(error => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
});
