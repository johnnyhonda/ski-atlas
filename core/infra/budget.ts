// yarn budget: the most the site can ask of each public source per day, for every region on the domain,
// from domain.config.ts freshness. Data files are made on request (core/server/files.js), so this is the
// ceiling, reached only if every file of every region were asked for the moment it expired, day and
// night; nights, summer and little-used regions bring the real number far below it. Printed after
// `yarn preview`, so adding regions shows the worst case before it ships.
import * as fs from "node:fs";
import * as path from "node:path";
import * as esbuild from "esbuild";
import { serverVirtuals } from "../build/build.ts";
import { type RegionSite, coreDir, listRegions, loadDomain, repoRoot } from "../build/site.ts";

// Open-Meteo's free tier (https://open-meteo.com/en/pricing, non-commercial use): 10,000 calls a day
const OPEN_METEO_DAILY = 10_000;
const AVY_HISTORY_DAYS = 8;   // server/index.js HISTORY_DAYS

// The forecast engine's own request weights, so the totals follow any change to its models or variables
async function engine(site: RegionSite) {
  const out = path.join(repoRoot, ".build", "budget", "engine.mjs");
  await esbuild.build({
    stdin: { contents: `export { OM_WEIGHT } from ${JSON.stringify(path.join(coreDir, "forecast", "forecast-data.js"))};`, resolveDir: coreDir },
    outfile: out, bundle: true, platform: "node", format: "esm", logLevel: "warning", plugins: [serverVirtuals(site)],
  });
  return import(`${out}?t=${Date.now()}`);
}

export async function printBudget() {
  const domain = await loadDomain();
  const regions = await listRegions();
  const { OM_WEIGHT } = await engine(regions[0]);
  const f = domain.freshness;
  const per = (everyH: number) => 24 / everyH;
  const points = regions.flatMap(r => JSON.parse(fs.readFileSync(path.join(r.regionDir, "public", "data", "resorts.json"), "utf8")).resorts as { nws: string }[]);
  const offices = new Set(points.map(p => p.nws.split("/")[0])).size;
  const centers = regions.reduce((n, r) => n + r.region.avalancheCenters.length, 0);

  const det = points.length * per(f.forecastH), ens = points.length * per(f.ensemblesH);
  const low = Math.round(det * OM_WEIGHT.det + ens * OM_WEIGHT.ensLow), high = Math.round(det * OM_WEIGHT.det + ens * OM_WEIGHT.ens);
  const rows: [string, string][] = [
    ["Open-Meteo requests", `${Math.round(det + ens)} (models every ${f.forecastH} h, ensembles every ${f.ensemblesH} h, per point)`],
    ["Open-Meteo calls, as it counts them", `about ${low.toLocaleString()}–${high.toLocaleString()}; capped at ${f.openMeteoPerDay.toLocaleString()} of its free ${OPEN_METEO_DAILY.toLocaleString()}`],
    ["NWS (api.weather.gov)", `${Math.round((points.length * 2 + offices * 2) * per(f.forecastH))} (grid and alerts per point, discussion per office)`],
    ["SNOTEL (USDA)", `${Math.round(points.length * per(f.snotelH))}`],
    ["avalanche.org", `about ${Math.round(centers * (per(f.avalancheH) * 2 + AVY_HISTORY_DAYS))} (each center's map and forecasts)`],
  ];
  console.log(`\nMost requests per day, if every file were asked for as soon as it expired: ${regions.length} regions, ${points.length} forecast points, ${offices} NWS offices`);
  for (const [k, v] of rows) console.log(`  ${k.padEnd(36)} ${v}`);
  if (high > f.openMeteoPerDay) {
    const share = Math.round(100 * f.openMeteoPerDay / high);
    console.log(`  Open-Meteo's ceiling covers ${share}% of that worst case: past it, files wait for the next day. Fine while`
      + ` fewer than ${share}% of points are in use at once; otherwise raise freshness.forecastH or use Open-Meteo's paid API.`);
  }
}
