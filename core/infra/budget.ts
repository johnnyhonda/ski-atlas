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
  const byRegion = regions.map(r => JSON.parse(fs.readFileSync(path.join(r.regionDir, "public", "data", "resorts.json"), "utf8")).resorts as { nws: string; nwsZones?: string[] }[]);
  const points = byRegion.flat();
  const offices = new Set(points.map(p => p.nws.split("/")[0])).size;
  // alerts: one request per region for points with nwsZones, one per point without (server/index.js alertsFor)
  const alerts = byRegion.reduce((n, pts) => n + pts.filter(p => !p.nwsZones?.length).length + (pts.some(p => p.nwsZones?.length) ? 1 : 0), 0);
  const centers = new Set(regions.flatMap(r => r.region.avalancheCenters)).size;

  // Open-Meteo per point (server/index.js forecastFile): NBM with each file, the global models and the
  // ensembles as often as they change upstream
  // NBM served from the open-data ingest (domain.config.ts forecastSource.nbm "open-data") asks Open-Meteo only
  // when ours can't be served; while it's compared ("compare" or "open-data"), the nightly parity check asks
  // once a day per point (server/index.js openDataParity). The same for the global models, asked in one
  // request: not at all once ECMWF, GFS and GEM are all on "open-data", once a night while any is compared. The
  // ensembles (both under one switch): not at all on "open-data"; while compared, once a night for each region's
  // primary point.
  const src = domain.forecastSource, nbm = src.nbm;
  const globals = [src.ecmwf, src.gfs, src.gem];
  const parity = nbm !== "open-meteo" ? points.length : 0;
  const globalParity = globals.some(m => m !== "open-meteo") ? points.length : 0;
  const fast = (nbm === "open-data" ? 0 : points.length * per(f.forecastH)) + parity;
  const global = (globals.every(m => m === "open-data") ? 0 : points.length * per(f.globalModelsH)) + globalParity;
  const ensParity = src.ensembles !== "open-meteo" ? regions.length : 0;
  const ens = (src.ensembles === "open-data" ? 0 : points.length * per(f.ensemblesH)) + ensParity;
  const models = fast * OM_WEIGHT.fast + global * OM_WEIGHT.global;
  const low = Math.round(models + ens * OM_WEIGHT.ensLow), high = Math.round(models + ens * OM_WEIGHT.ens);
  // an avalanche file lasts avalancheH, less when a forecast ends: about two more remakes a day
  const avyFiles = per(f.avalancheH) + 2;
  const rows: [string, string][] = [
    ["Open-Meteo requests", `${Math.round(fast + global + ens)} (per point: ${nbm === "open-data" ? "NBM from open data" : `NBM every ${f.forecastH} h`}, the global models every ${f.globalModelsH} h, ${src.ensembles === "open-data" ? "ensembles from open data" : `ensembles every ${f.ensemblesH} h`}${parity ? ", NBM once more for the nightly parity check" : ""}${globalParity ? ", the global models once more for it" : ""}${ensParity ? "; the ensembles once a night per region for it" : ""})`],
    ["Open-Meteo calls, as it counts them", `about ${low.toLocaleString()}–${high.toLocaleString()}; capped at ${f.openMeteoPerDay.toLocaleString()} of its free ${OPEN_METEO_DAILY.toLocaleString()}`],
    ["NWS (api.weather.gov)", `${Math.round((points.length + alerts + offices) * per(f.forecastH))} (grid per point, alerts per region, discussion per office)`],
    ["SNOTEL (USDA)", `${Math.round(regions.length * per(f.snotelH))} (all of a region's stations in one request)`],
    ["avalanche.org", `about ${Math.round(centers * (avyFiles * 2 + AVY_HISTORY_DAYS))} (each center's map and forecasts)`],
  ];
  console.log(`\nMost requests per day, if every file were asked for as soon as it expired: ${regions.length} regions, ${points.length} forecast points, ${offices} NWS offices`);
  for (const [k, v] of rows) console.log(`  ${k.padEnd(36)} ${v}`);
  if (high > f.openMeteoPerDay) {
    const share = Math.round(100 * f.openMeteoPerDay / high);
    console.log(`  Open-Meteo's ceiling covers ${share}% of that worst case: past it, files wait for the next day. Fine while`
      + ` fewer than ${share}% of points are in use at once; otherwise raise freshness.forecastH or use Open-Meteo's paid API.`);
  }
}
