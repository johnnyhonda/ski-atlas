// yarn setup-region <state>/<region> [--force]: a region's data tools in order, once its region.config.ts and
// data/resorts.json are filled. The calibration queue starts first, in the background (calibrate_queue.py:
// paced, resumable, logging to .build/cache/calibration/), so nothing here waits on it. Then each tool runs
// in turn, skipped when what it writes is already there, unless --force:
//   nws_zones.mjs     each point's NWS zones, into data/resorts.json
//   terrain.py        tiles/runout/, data/tours.geojson (and the streams)
//   resort_relief.py  img/relief/<id>.jpg, img/relief-paper/<id>.jpg
//   home_topo.py      img/home-topo.webp, img/home-topo-tall.webp (needs tools/home_topo.json)
//   og_image.py       img/og.jpg, the link preview, from the home map with the region's name and resorts, and
//                     img/og-<page>.jpg, each page's own (previews.ts)
// A tool that fails stops the run; run it again and the finished steps are skipped.
import * as fs from "node:fs";
import * as path from "node:path";
import { type RegionSite, loadSite } from "./site.ts";
import { pagePreviews } from "./previews.ts";
import { runTool } from "./tools.ts";

interface Step { name: string; script: string; args?: () => string[]; done: () => boolean; needs?: () => string | null }

export function setupSteps(site: RegionSite): Step[] {
  const pub = path.join(site.regionDir, "public");
  const at = (...p: string[]) => path.join(pub, ...p);
  const has = (...p: string[]) => fs.existsSync(at(...p));
  const resorts = (): { id: string; nwsZones?: string[] }[] => JSON.parse(fs.readFileSync(at("data", "resorts.json"), "utf8")).resorts;
  const { region, domain, config } = site;
  return [
    { name: "NWS zones", script: "nws_zones.mjs", done: () => resorts().every(r => Array.isArray(r.nwsZones) && r.nwsZones.length > 0) },
    {
      name: "terrain", script: "terrain.py", done: () => has("tiles", "runout") && has("data", "tours.geojson"),
      needs: () => fs.existsSync(path.join(site.regionDir, "tools", "tours.json")) ? null : "tools/tours.json",
    },
    { name: "resort reliefs", script: "resort_relief.py", done: () => resorts().every(r => has("img", "relief", `${r.id}.jpg`) && has("img", "relief-paper", `${r.id}.jpg`)) },
    {
      name: "home map", script: "home_topo.py", done: () => has("img", "home-topo.webp") && has("img", "home-topo-tall.webp"),
      needs: () => fs.existsSync(path.join(site.regionDir, "tools", "home_topo.json")) ? null : "tools/home_topo.json",
    },
    {
      name: "link preview", script: "og_image.py", done: () => has("img", "og.jpg"),
      needs: () => has("img", "home-topo.webp") ? null : "img/home-topo.webp (home_topo.py)",
      args: () => [at("img", "home-topo.webp"), at("img", "og.jpg"), "--title", region.name, "--subtitle", region.home.resorts, "--url", `${domain.domain}${config.path}`],
    },
    // each page's own link preview (previews.ts): its name over the region's map
    ...pagePreviews(region, config.atlas.avalancheCenters[region.avalancheCenters.at(-1)!].name).map(p => ({
      name: `link preview: ${p.title}`, script: "og_image.py", done: () => has("img", `og-${p.page}.jpg`),
      needs: () => has("img", "home-topo.webp") ? null : "img/home-topo.webp (home_topo.py)",
      args: () => [at("img", "home-topo.webp"), at("img", `og-${p.page}.jpg`), "--title", p.title, "--subtitle", p.subtitle, "--url", `${domain.domain}${config.path}/${p.page}`],
    })),
  ];
}

export async function setupRegion(id: string, args: string[]) {
  const force = args.includes("--force");
  const site = await loadSite(id, false);
  if (site.kind !== "region") throw new Error(`yarn setup-region <state>/<region>, not "${id}"`);
  const pending = site.config.uncalibrated;
  if (pending.length) {
    console.log(`== calibration: ${pending.length} point(s) without one (${pending.join(", ")}), queued in the background`);
    await runTool(site, "calibrate_queue.py", ["--background"]);
    if (process.exitCode) throw new Error("couldn't start the calibration queue");
  } else console.log("== calibration: every point has one");
  for (const step of setupSteps(site)) {
    if (!force && step.done()) { console.log(`== ${step.name} (${step.script}): already there, skipped (--force to redo)`); continue; }
    const missing = step.needs?.();
    if (missing) { console.log(`== ${step.name} (${step.script}): skipped, needs ${missing}`); continue; }
    console.log(`== ${step.name} (${step.script})`);
    const t = Date.now();
    await runTool(site, step.script, step.args?.() ?? []);
    if (process.exitCode) throw new Error(`${step.script} failed; fix it and run yarn setup-region ${id} again (finished steps are skipped)`);
    console.log(`   ${step.script} done in ${((Date.now() - t) / 1000).toFixed(0)} s`);
  }
  console.log(pending.length
    ? `setup done. Calibration goes on in the background (yarn tool ${id} calibrate_queue.py --list shows what's left); until a point has one it ships uncalibrated, labelled. Next: yarn check.`
    : "setup done. Next: yarn check.");
}
