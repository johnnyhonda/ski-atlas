// Builds one site into .build/<site>/dist (what is uploaded under its path), and the domain's one Lambda
// into .build/lambda: the handler (core/infra/lambda-handler.mjs) and one module per region (core/server
// with that region's config and data), loaded only when a request or job for that region arrives.
import * as fs from "node:fs";
import * as path from "node:path";
import * as esbuild from "esbuild";
import { build as viteBuild, type InlineConfig } from "vite";
import { addCsp } from "./csp.ts";
import { versionPreviewImages } from "./previews.ts";
import { buildHome } from "./home.ts";
import { buildLanding } from "./landing.ts";
import { type LandingSite, type RegionSite, type Site, coreDir, publicLayers, repoRoot } from "./site.ts";
import { atlasPlugin, siteVirtual } from "./vite-plugin.ts";

const pagesDir = path.join(coreDir, "web", "pages");

/** Copy the public layers (core, atlas, region) into one folder, later layers winning */
export function stagePublic(site: LandingSite | RegionSite): string {
  const dir = path.join(repoRoot, ".build", site.id, "public");
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  for (const layer of publicLayers(site)) fs.cpSync(layer, dir, { recursive: true, filter: src => path.basename(src) !== ".DS_Store" });
  return dir;
}

export function viteConfig(site: RegionSite, { dev = false } = {}): InlineConfig {
  const pages = fs.readdirSync(pagesDir).filter(f => f.endsWith(".html"));
  return {
    configFile: false,
    root: pagesDir,
    base: "./",
    publicDir: stagePublic(site),
    logLevel: "warn",
    clearScreen: false,
    appType: "mpa",
    plugins: [atlasPlugin(site, { dev })],
    server: { fs: { allow: [repoRoot] } },
    worker: { format: "es", plugins: () => [siteVirtual(site)] },
    build: {
      outDir: site.outDir,
      emptyOutDir: true,
      modulePreload: { polyfill: false },
      // esbuild, not Lightning CSS: Lightning drops the unprefixed backdrop-filter when a -webkit- one
      // sits beside it, which takes the blur off the tab bar in Chrome
      cssMinify: "esbuild",
      // The map library, the pages' module scripts and the worker each get their own hashed file
      // plus cards.js, at a fixed address: the region's Snowfall cards for the Favorites page (entries/cards.js)
      rollupOptions: {
        input: { ...Object.fromEntries(pages.map(p => [p.slice(0, -5), path.join(pagesDir, p)])), cards: path.join(coreDir, "web", "src", "entries", "cards.js") },
        output: { entryFileNames: c => c.name === "cards" ? "cards.js" : "assets/[name]-[hash].js" },
        // keep cards.js's export (mount): nothing in the region's own pages imports it
        preserveEntrySignatures: "exports-only",
      },
      reportCompressedSize: false,
    },
  };
}

export async function buildSite(site: Site) {
  if (site.kind === "home") await buildHome(site);
  else if (site.kind === "landing") await buildLanding(site);
  else await viteBuild(viteConfig(site));
  addCsp(site.outDir);   // every page's security policy (csp.ts), from its built inline scripts
  versionPreviewImages(site.outDir);
}

const calibFiles = (dir: string) => fs.readdirSync(dir).filter(f => f.endsWith("_calibration.json")).sort();

/** esbuild plugin: virtual:site and virtual:region-data for the server bundle */
export function serverVirtuals(site: RegionSite): esbuild.Plugin {
  const data = path.join(site.regionDir, "public", "data");
  return {
    name: "ski-atlas-virtuals",
    setup(b) {
      b.onResolve({ filter: /^virtual:(site|region-data)$/ }, a => ({ path: a.path, namespace: "ski-atlas" }));
      b.onLoad({ filter: /.*/, namespace: "ski-atlas" }, a => a.path === "virtual:site"
        ? { contents: `export default ${JSON.stringify(site.config)};`, loader: "js" }
        : {
          // every point's calibration, for its forecast file (server/index.js FILES); a point still
          // calibrating has none (config.uncalibrated), and the primary's (calib) is then null too
          contents: [
            `import resortsCfg from ${JSON.stringify(path.join(data, "resorts.json"))};`,
            ...calibFiles(data).map((f, i) => `import c${i} from ${JSON.stringify(path.join(data, f))};`),
            `const calibs = { ${calibFiles(data).map((f, i) => `${JSON.stringify(f.replace(/_calibration\.json$/, ""))}: c${i}`).join(", ")} };`,
            `const calib = calibs[${JSON.stringify(site.config.region.forecast.primary)}] || null;`,
            "export { calib, calibs, resortsCfg };",
          ].join("\n"),
          loader: "js", resolveDir: data,
        });
    },
  };
}

export const lambdaDir = path.join(repoRoot, ".build", "lambda");

/** Where a region's server module goes in the bundle, and the region list the handler reads */
const regionModule = (site: RegionSite) => `regions/${site.id}.mjs`;
export interface LambdaRegion { id: string; path: string; module: string }

/** The domain's Lambda: the handler, and every region's server as its own module (regions.json lists them) */
export async function buildLambda(regions: RegionSite[]) {
  fs.rmSync(lambdaDir, { recursive: true, force: true });
  const common: esbuild.BuildOptions = { bundle: true, platform: "node", format: "esm", target: "node26", minify: true, logLevel: "warning" };
  await esbuild.build({ ...common, entryPoints: [path.join(coreDir, "infra", "lambda-handler.mjs")], outfile: path.join(lambdaDir, "index.mjs"), external: ["@aws-sdk/*"] });
  for (const site of regions) {
    await esbuild.build({ ...common, entryPoints: [path.join(coreDir, "server", "index.js")], outfile: path.join(lambdaDir, regionModule(site)), plugins: [serverVirtuals(site)] });
  }
  const list: LambdaRegion[] = regions.map(site => ({ id: site.id, path: site.config.path, module: `./${regionModule(site)}` }));
  fs.writeFileSync(path.join(lambdaDir, "regions.json"), JSON.stringify(list, null, 1));
  fs.writeFileSync(path.join(lambdaDir, "points.json"), JSON.stringify(openDataPoints(regions)));
  return lambdaDir;
}

/** Every point the open-data ingest builds forecasts for (docs/plan-replace-open-meteo.md, Design 1a): each
 *  region's forecast points and its primary SNOTEL station (the temperature correction's), with the elevation
 *  Ski Atlas asks for (round(ft × 0.3048), as forecast-data.js pointOf) and the point's time zone. The Lambda
 *  publishes it for the ingest (lambda-handler.mjs), so a new state or point needs nothing in the ingest. */
export interface OpenDataPoint { id: string; region: string; kind: "resort" | "station"; lat: number; lon: number; elevM: number; tz: string }
export function openDataPoints(regions: RegionSite[]): { v: 1; points: OpenDataPoint[] } {
  const points: OpenDataPoint[] = [];
  for (const site of regions) {
    const region = site.config.path.slice(1);
    const tz = site.config.atlas.timeZone;
    const { resorts } = JSON.parse(fs.readFileSync(path.join(site.regionDir, "public", "data", "resorts.json"), "utf8"));
    for (const r of resorts) points.push({ id: r.id, region, kind: "resort", lat: r.point.lat, lon: r.point.lon, elevM: Math.round(r.point.ft * 0.3048), tz: r.tz || tz });
    const st = site.config.region.forecast.station;
    points.push({ id: `station:${st.triplet}`, region, kind: "station", lat: st.lat, lon: st.lon, elevM: st.elevM, tz });
  }
  return { v: 1, points };
}
