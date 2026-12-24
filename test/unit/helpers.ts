// Loads core modules as one region sees them: its config as virtual:site, its data as virtual:region-data.
import * as fs from "node:fs";
import * as path from "node:path";
import { gunzipSync } from "node:zlib";
import { vi } from "vitest";
import { type RegionSite, loadSite } from "../../core/build/site.ts";

export const REGIONS = ["colorado/north", "colorado/central", "colorado/south"] as const;   // the regions with recorded fixtures

export async function useRegion(id: string): Promise<RegionSite> {
  const site = await loadSite(id);
  if (site.kind !== "region") throw new Error(`${id} is not a region`);
  const data = path.join(site.regionDir, "public", "data");
  const read = (f: string) => JSON.parse(fs.readFileSync(path.join(data, f), "utf8"));
  Object.assign(globalThis, {
    __SITE__: site.config,
    __REGION_DATA__: { calib: read(`${site.config.region.forecast.primary}_calibration.json`), resortsCfg: read("resorts.json") },
  });
  vi.resetModules();
  return site;
}

export const readGz = (file: string) => JSON.parse(gunzipSync(fs.readFileSync(file)).toString("utf8"));
export const fixtures = path.join(import.meta.dirname, "..", "fixtures");
