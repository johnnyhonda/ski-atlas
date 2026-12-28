// Finds the domain's atlases and their regions, checks them, and loads one site's config: the domain's
// home page ("home"), an atlas's landing page ("colorado") or one of its regions ("colorado/north").
import * as fs from "node:fs";
import * as path from "node:path";
import { pathToFileURL } from "node:url";
import { reportLinks } from "../server/snow-reports/index.js";
import { type AtlasConfig, type DomainConfig, type RegionConfig, type SiteConfig, regionPath } from "../config.ts";

export const repoRoot = path.resolve(import.meta.dirname, "..", "..");
export const atlasesDir = path.join(repoRoot, "atlases");
export const coreDir = path.join(repoRoot, "core");
/** The domain's home page's own files (home/public: its map and link-preview image) */
export const homeDir = path.join(repoRoot, "home");

/** The home page's site id; no atlas may take it */
export const HOME = "home";

interface Base {
  id: string;
  domain: DomainConfig;
  /** The build's output, served as the site under its path */
  outDir: string;
}
export interface HomeSite extends Base {
  kind: "home";
  atlases: LoadedAtlas[];
}
export interface LandingSite extends Base {
  kind: "landing";
  atlas: AtlasConfig;
  atlasDir: string;
  regions: RegionConfig[];
}
export interface RegionSite extends Base {
  kind: "region";
  atlas: AtlasConfig;
  region: RegionConfig;
  atlasDir: string;
  regionDir: string;
  /** What the browser code and the server see (virtual:site) */
  config: SiteConfig;
}
export type Site = HomeSite | LandingSite | RegionSite;
export interface LoadedAtlas { atlas: AtlasConfig; atlasDir: string; regions: RegionConfig[] }

const load = async <T>(file: string): Promise<T> => (await import(pathToFileURL(file).href)).default as T;

export const loadDomain = () => load<DomainConfig>(path.join(repoRoot, "domain.config.ts"));

const SLUG = /^[a-z0-9][a-z0-9-]*$/;

export async function loadAtlas(atlasId: string): Promise<LoadedAtlas> {
  const atlasDir = path.join(atlasesDir, atlasId);
  if (!fs.existsSync(path.join(atlasDir, "atlas.config.ts"))) throw new Error(`no atlas "${atlasId}" (atlases/ has: ${fs.readdirSync(atlasesDir).join(", ")})`);
  const atlas = await load<AtlasConfig>(path.join(atlasDir, "atlas.config.ts"));
  if (atlas.id !== atlasId) throw new Error(`${atlasDir}/atlas.config.ts: id "${atlas.id}" must match its folder`);
  const regions: RegionConfig[] = [];
  for (const r of atlas.regions) {
    const file = path.join(atlasDir, "regions", r, "region.config.ts");
    if (!fs.existsSync(file)) throw new Error(`atlases/${atlasId}: region "${r}" is listed but ${path.relative(repoRoot, file)} is missing`);
    const region = await load<RegionConfig>(file);
    if (region.id !== r) throw new Error(`regions/${r}/region.config.ts: id "${region.id}" must match its folder`);
    regions.push(region);
  }
  for (const [from, to] of Object.entries(atlas.moved || {})) {
    if (atlas.regions.includes(from)) throw new Error(`atlases/${atlasId}: moved lists "${from}", which is still a region`);
    if (!atlas.regions.includes(to)) throw new Error(`atlases/${atlasId}: moved sends "${from}" to "${to}", which is not one of its regions`);
  }
  return { atlas, atlasDir, regions };
}

// Paths of string values (or keys) still holding the template's TODO
function todos(v: unknown, at: string): string[] {
  if (typeof v === "string") return v.includes("TODO") ? [at] : [];
  if (Array.isArray(v)) return v.flatMap((x, i) => todos(x, `${at}[${i}]`));
  if (v && typeof v === "object") return Object.entries(v).flatMap(([k, x]) => [...(k.includes("TODO") ? [`${at}.${k}`] : []), ...todos(x, `${at}.${k}`)]);
  return [];
}

/** Every atlas on the domain, checked as a whole: what one site's config can't check alone. `finished`
 *  false skips the checks a region in the making can't pass yet (a TODO left), so `yarn tool` can run while
 *  it's being set up. A point without a calibration is only a warning: it ships uncalibrated. */
export async function loadAll(finished = true): Promise<{ domain: DomainConfig; atlases: LoadedAtlas[]; warnings: string[] }> {
  const domain = await loadDomain();
  const warnings: string[] = [];
  const atlases = await Promise.all(domain.atlases.map(loadAtlas));
  const prefixes = new Map<string, string>();
  for (const { atlas, atlasDir, regions } of atlases) {
    if (!SLUG.test(atlas.id) || atlas.id === HOME) throw new Error(`atlas id "${atlas.id}": a lowercase slug other than "${HOME}"`);
    for (const region of regions) {
      const id = `${atlas.id}/${region.id}`;
      if (!SLUG.test(region.id)) throw new Error(`${id}: the region id must be a lowercase slug`);
      const data = path.join(atlasDir, "regions", region.id, "public", "data");
      const resortsText = fs.readFileSync(path.join(data, "resorts.json"), "utf8");
      // a region started from the template (yarn new-region) isn't done while any TODO is left
      const todo = [...todos(region, "region.config.ts"), ...todos(JSON.parse(resortsText), "data/resorts.json")];
      if (finished && todo.length) throw new Error(`${id} isn't finished: ${todo.slice(0, 8).join(", ")}${todo.length > 8 ? ` and ${todo.length - 8} more` : ""}`);
      // every site shares the domain's origin, so browser caches and storage need their own names
      const other = prefixes.get(region.cachePrefix);
      if (other) throw new Error(`${id}: cachePrefix "${region.cachePrefix}" is already ${other}'s`);
      prefixes.set(region.cachePrefix, id);
      // a region still being filled in (finished = false: yarn tool, setup-region) can't stop a sibling's
      // tools: its template values are checked once it's done
      if (todo.length) continue;
      for (const c of region.avalancheCenters) if (!atlas.avalancheCenters[c]) throw new Error(`${id}: avalanche center ${c} is not in atlas.config.ts`);
      for (const st of region.forecast.windStations) {
        if (st.feed !== "nws" && !atlas.windFeeds?.[st.feed]) throw new Error(`${id}: wind station ${st.id} reads feed "${st.feed}", which is neither "nws" nor in atlas.config.ts windFeeds`);
      }
      for (const box of Object.keys(region.bands.boxes || {})) if (!region.terrain.boxes[box]) throw new Error(`${id}: bands.boxes names "${box}", which is not one of terrain.boxes`);
      const resorts: { id: string }[] = JSON.parse(resortsText).resorts;
      if (!resorts.some(r => r.id === region.forecast.primary)) throw new Error(`${id}: forecast.primary "${region.forecast.primary}" is not in data/resorts.json`);
      for (const r of resorts) {
        if (!SLUG.test(r.id)) throw new Error(`${id}: point id "${r.id}" must be a lowercase slug (it names its forecast file)`);
      }
      // a point still calibrating ships on the raw model blend, labelled, and switches over when its file lands
      for (const p of uncalibratedPoints(data, resorts)) warnings.push(`${id}: ${p} has no calibration yet: it ships on the raw model blend, labelled (yarn tool ${id} calibrate_queue.py)`);
    }
  }
  return { domain, atlases, warnings };
}

/** The ids of a region's points (data/resorts.json) that have no data/<id>_calibration.json yet */
export function uncalibratedPoints(dataDir: string, resorts: { id: string }[]): string[] {
  return resorts.filter(r => !fs.existsSync(path.join(dataDir, `${r.id}_calibration.json`))).map(r => r.id);
}

/** Every buildable site: the home page, then each atlas's landing page and its regions */
export async function listSites(): Promise<string[]> {
  const { atlases } = await loadAll();
  return [HOME, ...atlases.flatMap(({ atlas }) => [atlas.id, ...atlas.regions.map(r => `${atlas.id}/${r}`)])];
}

/** Every region on the domain, loaded */
export async function listRegions(): Promise<RegionSite[]> {
  const sites = await listSites();
  return Promise.all(sites.filter(s => s.includes("/")).map(s => loadSite(s) as Promise<RegionSite>));
}

export async function loadSite(id: string, finished = true): Promise<Site> {
  const { domain, atlases } = await loadAll(finished);
  const outDir = path.join(repoRoot, ".build", id, "dist");
  if (id === HOME) return { kind: "home", id, domain, atlases, outDir };
  const [atlasId, regionId, extra] = (id || "").split("/");
  if (!atlasId || extra !== undefined) throw new Error(`site ids look like "${HOME}", "colorado" or "colorado/north", not "${id}"`);
  const found = atlases.find(a => a.atlas.id === atlasId);
  if (!found) throw new Error(`no atlas "${atlasId}" in domain.config.ts atlases (${domain.atlases.join(", ")})`);
  const { atlas, atlasDir, regions } = found;
  if (!regionId) return { kind: "landing", id, domain, atlas, atlasDir, regions, outDir };
  const region = regions.find(r => r.id === regionId);
  if (!region) throw new Error(`no region "${regionId}" in atlases/${atlasId} (regions: ${atlas.regions.join(", ")})`);
  const { landing: _l, regions: _r, ...atlasPublic } = atlas;
  const { terrain: _t, ...regionPublic } = region;
  const resorts: { id: string }[] = JSON.parse(fs.readFileSync(path.join(atlasDir, "regions", regionId, "public", "data", "resorts.json"), "utf8")).resorts;
  const config: SiteConfig = {
    atlas: { ...atlasPublic, domain: domain.domain, repo: domain.repo },
    region: regionPublic,
    bandBoxes: Object.entries(region.bands.boxes || {}).map(([box, ft]) => ({ bounds: region.terrain.boxes[box], ft })),
    path: regionPath(atlas, region),
    freshness: domain.freshness,
    forecastSource: domain.forecastSource,
    siblings: regions.map(r => ({ id: r.id, label: r.label, name: r.name, path: regionPath(atlas, r) })),
    uncalibrated: uncalibratedPoints(path.join(atlasDir, "regions", regionId, "public", "data"), resorts),
    reportLinks: reportLinks(resorts.map(r => r.id)),
  };
  return { kind: "region", id, domain, atlas, region, atlasDir, regionDir: path.join(atlasDir, "regions", regionId), config, outDir };
}

/** The site's path on the domain, no trailing slash ("" for the home page) */
export const sitePath = (site: Site) => site.kind === "home" ? "" : site.kind === "landing" ? `/${site.atlas.id}` : site.config.path;

/** The folders whose files are served as-is, later ones winning: core's, the atlas's, the region's */
export function publicLayers(site: LandingSite | RegionSite): string[] {
  const layers = [path.join(coreDir, "web", "public"), path.join(site.atlasDir, "public")];
  if (site.kind === "region") layers.push(path.join(site.regionDir, "public"));
  return layers.filter(d => fs.existsSync(d));
}
