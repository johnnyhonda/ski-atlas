// The Vite plugin that turns core/web into one region's site:
// - virtual:site: the region's config (atlas + region) for the browser code
// - the page templates' {{TOKENS}} and <!--if:videos--> blocks, filled from the config
// - look.js and theme.js inlined into each page's <head> (they must run before first paint), with the
//   atlas's domain (for the theme cookie) and the region's cache prefix filled in
// - sw.js written next to the pages with the list of files to keep offline
import * as fs from "node:fs";
import * as path from "node:path";
import { transformSync } from "esbuild";
import type { Plugin } from "vite";
import type { RegionSite } from "./site.ts";
import { TAGLINE, sheetFoot, sheetHead } from "./sheet.ts";
import { coreDir } from "./site.ts";

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export function pageTokens(site: RegionSite): Record<string, string> {
  const { atlas, region } = site.config;
  const centers = region.avalancheCenters.map(id => atlas.avalancheCenters[id]);
  const general = centers[centers.length - 1];
  return {
    SITE_NAME: region.name,
    DESCRIPTION: region.description,
    SITE_URL: `https://${atlas.domain}${site.config.path}`,
    ATLAS_URL: `https://${atlas.domain}/${atlas.id}/`,
    ATLAS_NAME: atlas.name,
    ATLAS_PLACE: atlas.place,
    HOME_RESORTS: region.home.resorts,
    HOME_BACKCOUNTRY: region.home.backcountry,
    AVY_ZONES_LABEL: centers.length > 1 ? "Avalanche zones" : `${general.id} zones`,
    AVY_CENTER: general.id,
    AVY_CENTER_NAME: general.name,
    AVY_VIDEOS_LABEL: general.videos?.label ?? "",
  };
}

export function fillTemplate(html: string, tokens: Record<string, string>, flags: Record<string, boolean>) {
  html = html.replace(/<!--if:(\w+)-->([\s\S]*?)<!--\/if:\1-->/g, (_, flag, body) => flags[flag] ? body : "");
  return html.replace(/\{\{([A-Z_]+)\}\}/g, (m, k) => {
    if (!(k in tokens)) throw new Error(`unknown page token ${m}`);
    return esc(tokens[k]);
  });
}

/** look.js (the theme every page of the domain shares) and theme.js (a region's icons, tab bar, offline
 * bar and offline copy), inlined together at the top of each region page's <head> */
export function themeScript(site: RegionSite, minify: boolean) {
  const src = (lookScript(site.config.atlas.domain, false) + "\n" + fs.readFileSync(path.join(coreDir, "web", "src", "theme.js"), "utf8"))
    .replaceAll("__CACHE_PREFIX__", site.config.region.cachePrefix);
  return minify ? transformSync(src, { minify: true, target: "es2020" }).code.trim() : src;
}

/** look.js for a domain: the theme, with its cookie on that domain (shared by every site on it) */
export function lookScript(domain: string, minify: boolean) {
  const src = fs.readFileSync(path.join(coreDir, "web", "src", "look.js"), "utf8").replaceAll("__COOKIE_DOMAIN__", domain);
  return minify ? transformSync(src, { minify: true, target: "es2020" }).code.trim() : src;
}

/** Files kept offline by sw.js: every page (and its short address), script, style and data file, the
 * map library and the app icons; images, logos and terrain tiles are cached as they're used */
export function shellList(outDir: string): string[] {
  const out: string[] = ["./"];
  const walk = (dir: string) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, e.name);
      const rel = path.relative(outDir, full).split(path.sep).join("/");
      if (e.isDirectory()) { if (!["img", "logos", "tiles"].includes(rel)) walk(full); continue; }
      if (rel === "sw.js" || rel.endsWith(".map") || e.name === ".DS_Store") continue;
      out.push(rel);
      if (rel.endsWith(".html") && !rel.includes("/") && rel !== "index.html") out.push(rel.slice(0, -5));
    }
  };
  walk(outDir);
  return out.sort((a, b) => a.localeCompare(b));
}

export function writeServiceWorker(site: RegionSite, outDir: string) {
  const sw = fs.readFileSync(path.join(coreDir, "web", "sw.js"), "utf8")
    .replaceAll("__CACHE_PREFIX__", site.config.region.cachePrefix)
    .replace("__SHELL__", JSON.stringify(shellList(outDir), null, 1));
  fs.writeFileSync(path.join(outDir, "sw.js"), sw);
}

/** Just virtual:site, for the tile worker's separate bundle */
export function siteVirtual(site: RegionSite): Plugin {
  return {
    name: "ski-atlas-site",
    resolveId(id) { if (id === "virtual:site") return "\0virtual:site"; },
    load(id) { if (id === "\0virtual:site") return `export default ${JSON.stringify(site.config)};`; },
  };
}

export function atlasPlugin(site: RegionSite, { dev = false } = {}): Plugin {
  const tokens = pageTokens(site);
  const general = site.config.region.avalancheCenters.at(-1)!;
  const flags = { videos: !!site.config.atlas.avalancheCenters[general].videos };
  let outDir = site.outDir;
  return {
    name: "ski-atlas",
    configResolved(c) { outDir = c.build.outDir; },
    resolveId(id) {
      if (id === "virtual:site") return "\0virtual:site";
    },
    load(id) {
      if (id === "\0virtual:site") return `export default ${JSON.stringify(site.config)};`;
    },
    transformIndexHtml: {
      order: "pre",
      handler(html) {
        html = fillTemplate(html, tokens, flags)
          // a region's map sheet: the head and foot every level's sheet has (sheet.ts)
          .replace("<!--sheet-head-->", () => sheetHead(tokens.SITE_NAME, TAGLINE, { href: tokens.ATLAS_URL, label: `All ${tokens.ATLAS_PLACE} regions` }))
          .replace("<!--sheet-foot-->", () => sheetFoot(`<a href="scorecard">Forecast accuracy</a> · <a href="${esc(tokens.ATLAS_URL)}">${esc(tokens.ATLAS_NAME)}</a>`,
            "Shaded relief rendered from USGS 3DEP elevation (AWS Terrain Tiles)."));
        return html.replace('<script src="theme.js"></script>', `<script>${themeScript(site, !dev)}</script>`);
      },
    },
    closeBundle() {
      if (!dev && fs.existsSync(outDir)) writeServiceWorker(site, outDir);
    },
  };
}
