// Builds one site into .build/<site>/dist (what is uploaded to its bucket) and, for a region, its
// Lambda bundle into .build/<site>/lambda.
import * as fs from "node:fs";
import * as path from "node:path";
import * as esbuild from "esbuild";
import { build as viteBuild, type InlineConfig } from "vite";
import { buildLanding } from "./landing.ts";
import { type RegionSite, type Site, coreDir, publicLayers, repoRoot } from "./site.ts";
import { atlasPlugin, siteVirtual } from "./vite-plugin.ts";

const pagesDir = path.join(coreDir, "web", "pages");

/** Copy the public layers (core, atlas, region) into one folder, later layers winning */
export function stagePublic(site: Site): string {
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
      rollupOptions: { input: Object.fromEntries(pages.map(p => [p.slice(0, -5), path.join(pagesDir, p)])) },
      reportCompressedSize: false,
    },
  };
}

export async function buildSite(site: Site) {
  if (site.kind === "landing") return buildLanding(site);
  await viteBuild(viteConfig(site));
  await buildLambda(site);
}

const calibFiles = (dir: string) => fs.readdirSync(dir).filter(f => f.endsWith("_calibration.json")).sort();

/** esbuild plugin: virtual:site and virtual:region-data for the server bundle */
export function serverVirtuals(site: RegionSite): esbuild.Plugin {
  const data = path.join(site.regionDir, "public", "data");
  const calib = path.join(data, `${site.config.region.forecast.primary}_calibration.json`);
  return {
    name: "ski-atlas-virtuals",
    setup(b) {
      b.onResolve({ filter: /^virtual:(site|region-data)$/ }, a => ({ path: a.path, namespace: "ski-atlas" }));
      b.onLoad({ filter: /.*/, namespace: "ski-atlas" }, a => a.path === "virtual:site"
        ? { contents: `export default ${JSON.stringify(site.config)};`, loader: "js" }
        : {
          // every point's calibration, for the scheduled forecast job (server/index.js forecasts)
          contents: [
            `import calib from ${JSON.stringify(calib)};`,
            `import resortsCfg from ${JSON.stringify(path.join(data, "resorts.json"))};`,
            ...calibFiles(data).map((f, i) => `import c${i} from ${JSON.stringify(path.join(data, f))};`),
            `const calibs = { ${calibFiles(data).map((f, i) => `${JSON.stringify(f.replace(/_calibration\.json$/, ""))}: c${i}`).join(", ")} };`,
            "export { calib, calibs, resortsCfg };",
          ].join("\n"),
          loader: "js", resolveDir: data,
        });
    },
  };
}

export const lambdaDir = (site: Site) => path.join(repoRoot, ".build", site.id, "lambda");

/** The Lambda: core/server inside core/infra/lambda-handler.mjs, with the built sw.js beside it */
export async function buildLambda(site: RegionSite) {
  const dir = lambdaDir(site);
  fs.rmSync(dir, { recursive: true, force: true });
  await esbuild.build({
    entryPoints: [path.join(coreDir, "infra", "lambda-handler.mjs")],
    outfile: path.join(dir, "index.mjs"),
    bundle: true,
    platform: "node",
    format: "esm",
    target: "node22",
    external: ["@aws-sdk/*"],
    plugins: [serverVirtuals(site)],
    logLevel: "warning",
  });
  fs.mkdirSync(path.join(dir, "assets"));
  fs.copyFileSync(path.join(site.outDir, "sw.js"), path.join(dir, "assets", "sw.js"));
}
