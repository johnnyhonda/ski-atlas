import { createHash } from "node:crypto";
// The Vite plugin that turns core/web into one region's site:
// - virtual:site: the region's config (atlas + region) for the browser code
// - the page templates' {{TOKENS}} and <!--if:videos--> blocks, filled from the config
// - look.js and theme.js inlined into each page's <head> (they must run before first paint), with the
//   atlas's domain (for the theme cookie) and the region's cache prefix filled in
// - sw.js written next to the pages with the list of files to keep offline
import * as fs from "node:fs";
import * as path from "node:path";
import { gzipSync } from "node:zlib";
import { transformSync } from "esbuild";
import type { Plugin } from "vite";
import type { RegionSite } from "./site.ts";
import { TAGLINE, sheetHead } from "./sheet.ts";
import { coreDir } from "./site.ts";
import { pagePreviews } from "./previews.ts";
import { contentType } from "../infra/sync.ts";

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
    // each page's own link-preview description (previews.ts): DESC_FORECAST, DESC_RESORTS, ...
    ...Object.fromEntries(pagePreviews(region, general.name).map(p => [`DESC_${p.page.toUpperCase()}`, p.description])),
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

/** look.js for a domain: the theme, with its cookie on that domain (shared by every site on it), and the
 *  visitor count's daily check-in (checkin.js), which every page carries the same way */
export function lookScript(domain: string, minify: boolean) {
  const src = ["look.js", "checkin.js"].map(f => fs.readFileSync(path.join(coreDir, "web", "src", f), "utf8")).join("\n")
    .replaceAll("__COOKIE_DOMAIN__", domain);
  return minify ? transformSync(src, { minify: true, target: "es2020" }).code.trim() : src;
}

// A pack: many files in one, so a browser asks once instead of once a file (each request counts against
// the CloudFront plan's allowance). A 4-byte big-endian length, that many bytes of JSON listing each file
// as [path, content type, offset, length] (offsets from the end of the JSON), then the files, unchanged.
// sw.js and src/media.js read it.
export function writePack(outDir: string, rels: string[], dest: string, { gzip = false } = {}) {
  const bodies = rels.map(r => fs.readFileSync(path.join(outDir, r)));
  let offset = 0;
  const list = rels.map((r, i) => { const e = [r, contentType(r), offset, bodies[i].length]; offset += bodies[i].length; return e; });
  const head = Buffer.from(JSON.stringify(list));
  const len = Buffer.alloc(4); len.writeUInt32BE(head.length);
  const pack = Buffer.concat([len, head, ...bodies]);
  fs.mkdirSync(path.dirname(path.join(outDir, dest)), { recursive: true });
  fs.writeFileSync(path.join(outDir, dest), gzip ? gzipSync(pack, { level: 9 }) : pack);
}

// The card images a Snowfall page draws, one pack a folder (img/packs/<name>.pack, read by src/media.js):
// the points' logos (as data/resorts.json names them: logos/ also holds the home tiles' photos), and each
// theme's reliefs (a page loads its own theme's). Images are packed byte for byte.
export const MEDIA_PACKS: Record<string, string> = { logos: "logos", relief: "img/relief", "relief-paper": "img/relief-paper" };
function writeMediaPacks(outDir: string) {
  const pointsFile = path.join(outDir, "data", "resorts.json");
  const points = fs.existsSync(pointsFile) ? JSON.parse(fs.readFileSync(pointsFile, "utf8")) : {};
  const logos = new Set<string>((points.resorts ?? []).map((r: { logo?: string }) => r.logo).filter(Boolean));
  for (const [name, dir] of Object.entries(MEDIA_PACKS)) {
    const full = path.join(outDir, dir);
    const rels = (fs.existsSync(full) ? fs.readdirSync(full).filter(f => !f.startsWith(".")).sort().map(f => `${dir}/${f}`) : [])
      .filter(r => name !== "logos" || logos.has(r));
    const dest = `img/packs/${name}.pack`;
    if (rels.length) writePack(outDir, rels, dest); else fs.rmSync(path.join(outDir, dest), { force: true });
  }
}

// Files the offline copy saves only once a page uses them, not when it installs: the streams layer is
// only for naming the creeks a planned route crosses (app.js), and up to 5 MB
const ON_USE = ["data/nhd_streams.geojson"];

/** What sw.js keeps offline, each file with a hash of its contents, so a new deploy's offline copy takes
 * the files that didn't change from the last one instead of downloading them again:
 *  - shell: saved when it installs: every page (and its short address), script, style and data file, the
 *    map library and the app icons
 *  - onUse: saved when a page first uses it, and carried over to later deploys while unchanged: images,
 *    logos and ON_USE. Terrain tiles have a cache of their own. */
export function shellList(outDir: string): { shell: Record<string, string>; onUse: Record<string, string>; pack?: string } {
  const shell: Record<string, string> = {}, onUse: Record<string, string> = {};
  const hash = (file: string) => createHash("md5").update(fs.readFileSync(file)).digest("hex").slice(0, 12);
  const walk = (dir: string, used = false) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, e.name);
      const rel = path.relative(outDir, full).split(path.sep).join("/");
      if (e.isDirectory()) { if (rel !== "tiles") walk(full, used || rel === "img" || rel === "logos"); continue; }
      if (rel === "sw.js" || rel.endsWith(".map") || e.name === ".DS_Store" || /^assets\/offline-.*\.pack$/.test(rel)) continue;
      const h = hash(full);
      if (used || ON_USE.includes(rel)) { onUse[rel] = h; continue; }
      shell[rel] = h;
      if (rel === "index.html") shell["./"] = h;
      else if (rel.endsWith(".html") && !rel.includes("/")) shell[rel.slice(0, -5)] = h;
    }
  };
  walk(outDir);
  const sorted = (o: Record<string, string>) => Object.fromEntries(Object.entries(o).sort(([a], [b]) => a.localeCompare(b)));
  return { shell: sorted(shell), onUse: sorted(onUse) };
}

// The shell in one gzipped pack (assets/offline-<hash>.pack): a phone installing the offline copy, or
// taking a deploy that changed more than a few files, asks once instead of about 70 times. Pages are in it
// once, under their .html name: sw.js saves each under its short address too.
function writeShellPack(outDir: string, shell: Record<string, string>) {
  for (const f of fs.readdirSync(path.join(outDir, "assets"))) if (/^offline-.*\.pack$/.test(f)) fs.rmSync(path.join(outDir, "assets", f));
  const rels = Object.keys(shell).filter(r => fs.existsSync(path.join(outDir, r)) && fs.statSync(path.join(outDir, r)).isFile());
  const id = createHash("md5").update(rels.map(r => `${r}:${shell[r]}`).join("\n")).digest("hex").slice(0, 12);
  const dest = `assets/offline-${id}.pack`;
  writePack(outDir, rels, dest, { gzip: true });
  return dest;
}

export function writeServiceWorker(site: RegionSite, outDir: string) {
  writeMediaPacks(outDir);
  const files = shellList(outDir);
  files.pack = writeShellPack(outDir, files.shell);
  const sw = fs.readFileSync(path.join(coreDir, "web", "sw.js"), "utf8")
    .replaceAll("__CACHE_PREFIX__", site.config.region.cachePrefix)
    .replace("__FILES__", JSON.stringify(files, null, 1));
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
          // a region's map sheet: the head every level's sheet has (sheet.ts)
          .replace("<!--sheet-head-->", () => sheetHead(tokens.SITE_NAME, TAGLINE, { href: tokens.ATLAS_URL, label: `All ${tokens.ATLAS_PLACE} regions` }));
        return html.replace('<script src="theme.js"></script>', `<script>${themeScript(site, !dev)}</script>`);
      },
    },
    closeBundle() {
      if (!dev && fs.existsSync(outDir)) writeServiceWorker(site, outDir);
    },
  };
}
