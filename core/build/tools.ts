// yarn tool <site> <script> [args]: runs one of core/tools for a site. Writes .build/<site>/site.json (the
// site's config and the folders its files live in) and points the script at it with ATLAS_SITE.
// Python scripts run in the repo's .venv (python3 -m venv .venv && .venv/bin/pip install -r
// core/tools/requirements.txt); Node scripts are bundled first so they can import core/forecast.
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import * as esbuild from "esbuild";
import { serverVirtuals } from "./build.ts";
import { type Site, coreDir, homeDir, repoRoot } from "./site.ts";

export function siteJson(site: Site): string {
  const file = path.join(repoRoot, ".build", site.id, "site.json");
  // the home page's map tools (landing_relief.py, og_image.py) see it as an atlas whose landing page is the
  // home page: domain.config.ts home, the atlases' places, files in home/public
  if (site.kind === "home") {
    if (!site.domain.home) throw new Error("domain.config.ts has no home map: tools run for an atlas or a region");
    const json = {
      id: site.id, kind: site.kind,
      atlas: { id: site.id, name: site.domain.name, place: site.atlases.map(a => a.atlas.place).join(", "), landing: site.domain.home, bounds: site.domain.home.relief.bounds },
      region: null, regions: null,
      paths: { repo: repoRoot, public: path.join(homeDir, "public"), tools: path.join(homeDir, "tools"), atlasData: path.join(homeDir, "data"), atlasDir: homeDir, regionsDir: null, cache: path.join(repoRoot, ".build", "cache") },
      userAgent: `${new URL(site.domain.repo).pathname.split("/").pop()} (${site.domain.repo})`,
    };
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(json, null, 1));
    return file;
  }
  const region = site.kind === "region" ? site.regionDir : null;
  const json = {
    id: site.id,
    kind: site.kind,
    atlas: site.atlas,
    region: site.kind === "region" ? site.region : null,
    regions: site.kind === "landing" ? site.regions : null,
    paths: {
      repo: repoRoot,
      // a region's served files (data/, img/, tiles/, logos/), or the landing page's
      public: region ? path.join(region, "public") : path.join(site.atlasDir, "landing", "public"),
      // inputs that aren't served (tools/tours.json, tools/home_topo.json)
      tools: region ? path.join(region, "tools") : path.join(site.atlasDir, "landing", "tools"),
      // the atlas's own unserved data (data/avalanche_deaths.json)
      atlasData: path.join(site.atlasDir, "data"),
      atlasDir: site.atlasDir,
      regionsDir: path.join(site.atlasDir, "regions"),
      // downloaded tiles and rasters, shared by every site
      cache: path.join(repoRoot, ".build", "cache"),
    },
    userAgent: `${new URL(site.domain.repo).pathname.split("/").pop()} (${site.domain.repo})`,
  };
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(json, null, 1));
  return file;
}

export async function runTool(site: Site, script: string, args: string[]) {
  const src = path.join(coreDir, "tools", script);
  if (!fs.existsSync(src)) throw new Error(`no core/tools/${script} (tools: ${fs.readdirSync(path.join(coreDir, "tools")).filter(f => /\.(py|mjs)$/.test(f)).join(", ")})`);
  const env = { ...process.env, ATLAS_SITE: siteJson(site) };
  let cmd: string, argv: string[];
  if (script.endsWith(".py")) {
    cmd = path.join(repoRoot, ".venv", "bin", "python");
    if (!fs.existsSync(cmd)) throw new Error("no .venv: python3 -m venv .venv && .venv/bin/pip install -r core/tools/requirements.txt");
    argv = ["-I", src, ...args];
  } else {
    if (site.kind !== "region") throw new Error(`${script} runs for a region`);
    const out = path.join(repoRoot, ".build", site.id, "tools", script);
    await esbuild.build({ entryPoints: [src], outfile: out, bundle: true, platform: "node", format: "esm", target: "node22", logLevel: "warning", plugins: [serverVirtuals(site)] });
    cmd = process.execPath;
    argv = [out, ...args];
  }
  const r = spawnSync(cmd, argv, { stdio: "inherit", env, cwd: process.env.INIT_CWD || process.cwd() });
  process.exitCode = r.status ?? 1;
}
