// yarn budget: the requests the scheduled jobs make to each public source per day, for every region on
// the domain, from domain.config.ts schedule. Visitors add nothing to these: pages read the jobs' files
// (they ask a source themselves only while a file is missing or stale). Printed after `yarn preview`, so
// adding regions shows what it asks of the free services before it ships.
import * as fs from "node:fs";
import * as path from "node:path";
import * as esbuild from "esbuild";
import { serverVirtuals } from "../build/build.ts";
import { type RegionSite, coreDir, listRegions, loadDomain, repoRoot } from "../build/site.ts";

// Open-Meteo's free tier (https://open-meteo.com/en/pricing, non-commercial use): 10,000 calls a day.
// It counts a request asking for more than 10 variables, or more than two weeks, as several calls.
const OPEN_METEO_DAILY = 10_000;
const AVY_HISTORY_DAYS = 8;   // server/index.js HISTORY_DAYS

// The forecast engine's own model and variable lists, so the totals follow any change to them
async function engine(site: RegionSite) {
  const out = path.join(repoRoot, ".build", "budget", "engine.mjs");
  await esbuild.build({
    stdin: { contents: `export { MODELS, HOURLY_VARS, ENSEMBLES, DAYS } from ${JSON.stringify(path.join(coreDir, "forecast", "forecast-data.js"))};`, resolveDir: coreDir },
    outfile: out, bundle: true, platform: "node", format: "esm", logLevel: "warning", plugins: [serverVirtuals(site)],
  });
  return import(`${out}?t=${Date.now()}`);
}

export async function printBudget() {
  const domain = await loadDomain();
  const regions = await listRegions();
  const { MODELS, HOURLY_VARS, ENSEMBLES, DAYS } = await engine(regions[0]);
  const s = domain.schedule;
  const runs = (everyH: number) => 24 / everyH;
  const points = regions.flatMap(r => JSON.parse(fs.readFileSync(path.join(r.regionDir, "public", "data", "resorts.json"), "utf8")).resorts as { nws: string }[]);
  const offices = new Set(points.map(p => p.nws.split("/")[0])).size;
  const centers = regions.reduce((n, r) => n + r.region.avalancheCenters.length, 0);

  // Open-Meteo's weight for a request: variables / 10 (at least 1) × days / 14 (at least 1). Days are the
  // forecast and the day before. How it counts ensemble members isn't stated, so both ends are shown.
  const days = Math.max(1, (DAYS + 2) / 14);
  const detWeight = Math.max(1, HOURLY_VARS.length * MODELS.length / 10) * days;
  const ensLow = Math.max(1, 2 * ENSEMBLES.length / 10) * days;
  const ensHigh = Math.max(1, 2 * 82 / 10) * days;   // 51 ECMWF + 31 GEFS members, if each counts
  const det = points.length * runs(s.forecastsEveryH), ens = points.length * runs(s.ensemblesEveryH);
  const low = Math.round(det * detWeight + ens * ensLow), high = Math.round(det * detWeight + ens * ensHigh);
  const rows: [string, string][] = [
    ["Open-Meteo requests", `${Math.round(det + ens)} (${Math.round(det)} models every ${s.forecastsEveryH} h, ${Math.round(ens)} ensembles every ${s.ensemblesEveryH} h)`],
    ["Open-Meteo calls, as it counts them", `about ${low.toLocaleString()}–${high.toLocaleString()} of ${OPEN_METEO_DAILY.toLocaleString()} free a day`],
    ["NWS (api.weather.gov)", `${Math.round((points.length * 2 + offices * 2) * runs(s.forecastsEveryH))} (grid and alerts per point, discussion per office)`],
    ["SNOTEL (USDA)", `${Math.round(points.length * runs(s.snotelEveryH))}`],
    ["avalanche.org", `about ${Math.round(centers * (runs(1) * 2 + AVY_HISTORY_DAYS))} (each center's map and forecasts, refreshed every 30 min while in use)`],
  ];
  console.log(`\nScheduled requests per day: ${regions.length} regions, ${points.length} forecast points, ${offices} NWS offices`);
  for (const [k, v] of rows) console.log(`  ${k.padEnd(36)} ${v}`);
  if (high > OPEN_METEO_DAILY * 0.8) {
    console.log(`  ! Open-Meteo may pass 80% of its free daily calls: raise schedule.forecastsEveryH or ensemblesEveryH in domain.config.ts.`);
  }
}
