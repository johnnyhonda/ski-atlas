// Entry point for the package.json scripts. Every command takes a site: an atlas's landing page
// ("colorado") or one of its regions ("colorado/north"); `yarn sites` lists them.
//   yarn dev <site> [--port N]     from source, no AWS
//   yarn serve <site> [--port N]   the built files, no AWS
//   yarn build <site|all>
//   yarn tool <site> <script> [args]   one of core/tools, for that site
//   yarn preview|deploy <site|all>, yarn nightly|forecasts|logs|kv-put|teardown|pulumi <site>
// Deploys are local only (there is no CI): AWS credentials come from the profile in the atlas's
// config, Pulumi's token from the git-ignored .env at the repo root.
import { buildSite } from "../build/build.ts";
import { listSites, loadSite } from "../build/site.ts";
import { runTool } from "../build/tools.ts";
import { serve } from "./dev.ts";

const portOf = (args: string[]) => {
    const i = args.indexOf("--port");
    return Number(i >= 0 ? args[i + 1] : process.env.PORT || 8787);
};

async function sitesFrom(arg: string | undefined) {
    if (!arg) throw new Error(`name a site: ${(await listSites()).join(", ")} (or all)`);
    return arg === "all" ? listSites() : [arg];
}

const commands: Record<string, (args: string[]) => Promise<void>> = {
    async sites() { console.log((await listSites()).join("\n")); },
    async dev([id, ...args]) { await serve(await loadSite(id), portOf(args)); },
    async serve([id, ...args]) { await serve(await loadSite(id), portOf(args), { built: true }); },
    async tool([id, script, ...args]) {
        if (!script) throw new Error("usage: yarn tool <site> <script> [args]");
        await runTool(await loadSite(id), script, args);
    },
    async build([id]) {
        for (const s of await sitesFrom(id)) {
            const t = Date.now();
            await buildSite(await loadSite(s));
            console.log(`built ${s} in ${((Date.now() - t) / 1000).toFixed(1)} s`);
        }
    },
};

async function main() {
    const [name, ...args] = process.argv.slice(2);
    const infra = ["preview", "deploy", "nightly", "forecasts", "logs", "kv-put", "teardown", "pulumi"];
    if (infra.includes(name)) {
        const { runInfra } = await import("./deploy.ts");
        return runInfra(name, args, sitesFrom);
    }
    const command = commands[name];
    if (!command) throw new Error(`usage: yarn <${[...Object.keys(commands), ...infra].join("|")}> <site>`);
    await command(args);
}

main().catch(error => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
});
