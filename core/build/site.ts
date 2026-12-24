// Finds the atlases and their regions, and loads one site's config: the atlas's landing page
// ("colorado") or one of its regions ("colorado/north").
import * as fs from "node:fs";
import * as path from "node:path";
import { pathToFileURL } from "node:url";
import { type AtlasConfig, type RegionConfig, type SiteConfig, regionPath } from "../config.ts";

export const repoRoot = path.resolve(import.meta.dirname, "..", "..");
export const atlasesDir = path.join(repoRoot, "atlases");
export const coreDir = path.join(repoRoot, "core");

export interface RegionSite {
  kind: "region";
  id: string;            // "colorado/north"
  atlas: AtlasConfig;
  region: RegionConfig;
  atlasDir: string;
  regionDir: string;
  /** What the browser code and the server see (virtual:site) */
  config: SiteConfig;
  /** The build's output, served as the site */
  outDir: string;
}
export interface LandingSite {
  kind: "landing";
  id: string;            // "colorado"
  atlas: AtlasConfig;
  atlasDir: string;
  regions: RegionConfig[];
  outDir: string;
}
export type Site = RegionSite | LandingSite;

const load = async <T>(file: string): Promise<T> => (await import(pathToFileURL(file).href)).default as T;

export function listAtlases(): string[] {
  return fs.readdirSync(atlasesDir).filter(d => fs.existsSync(path.join(atlasesDir, d, "atlas.config.ts"))).sort();
}

export async function loadAtlas(atlasId: string) {
  const atlasDir = path.join(atlasesDir, atlasId);
  if (!fs.existsSync(path.join(atlasDir, "atlas.config.ts"))) throw new Error(`no atlas "${atlasId}" (atlases: ${listAtlases().join(", ")})`);
  const atlas = await load<AtlasConfig>(path.join(atlasDir, "atlas.config.ts"));
  if (atlas.id !== atlasId) throw new Error(`${atlasDir}/atlas.config.ts: id "${atlas.id}" must match its folder`);
  const regions: RegionConfig[] = [];
  for (const r of atlas.regions) {
    const region = await load<RegionConfig>(path.join(atlasDir, "regions", r, "region.config.ts"));
    if (region.id !== r) throw new Error(`regions/${r}/region.config.ts: id "${region.id}" must match its folder`);
    regions.push(region);
  }
  return { atlas, atlasDir, regions };
}

/** Every deployable site: each atlas's landing page, then its regions */
export async function listSites(): Promise<string[]> {
  const out: string[] = [];
  for (const a of listAtlases()) {
    const { atlas } = await loadAtlas(a);
    out.push(a, ...atlas.regions.map(r => `${a}/${r}`));
  }
  return out;
}

export async function loadSite(id: string): Promise<Site> {
  const [atlasId, regionId, extra] = (id || "").split("/");
  if (!atlasId || extra !== undefined) throw new Error(`site ids look like "colorado" or "colorado/north", not "${id}"`);
  const { atlas, atlasDir, regions } = await loadAtlas(atlasId);
  const outDir = path.join(repoRoot, ".build", id, "dist");
  if (!regionId) return { kind: "landing", id, atlas, atlasDir, regions, outDir };
  const region = regions.find(r => r.id === regionId);
  if (!region) throw new Error(`no region "${regionId}" in atlases/${atlasId} (regions: ${atlas.regions.join(", ")})`);
  for (const c of region.avalancheCenters) if (!atlas.avalancheCenters[c]) throw new Error(`${id}: avalanche center ${c} is not in atlas.config.ts`);
  const { aws: _a, landing: _l, regions: _r, ...atlasPublic } = atlas;
  const { aws: _ra, terrain: _t, ...regionPublic } = region;
  const config: SiteConfig = {
    atlas: atlasPublic,
    region: regionPublic,
    siblings: regions.map(r => ({ id: r.id, label: r.label, name: r.name, path: regionPath(atlas, r) })),
  };
  return { kind: "region", id, atlas, region, atlasDir, regionDir: path.join(atlasDir, "regions", regionId), config, outDir };
}

/** The folders whose files are served as-is, later ones winning: core's, the atlas's, the region's */
export function publicLayers(site: Site): string[] {
  const layers = [path.join(coreDir, "web", "public"), path.join(site.atlasDir, "public")];
  if (site.kind === "region") layers.push(path.join(site.regionDir, "public"));
  return layers.filter(d => fs.existsSync(d));
}
