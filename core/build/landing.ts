// Builds an atlas's landing page into .build/<atlas>/dist: core/web/landing/index.html filled from the
// atlas's config, one tile per region placed over the relief map from the region's own bounds (any box:
// bands, columns or a patchwork), and a dot for each of its forecast points and marked areas.
import * as fs from "node:fs";
import * as path from "node:path";
import type { BBox, RegionConfig } from "../config.ts";
import { type LandingSite, coreDir } from "./site.ts";
import { fillTemplate } from "./vite-plugin.ts";

// Web Mercator, as the relief is rendered (landing/tools/render.py); the scale cancels out
const mx = (lon: number) => (lon + 180) / 360;
const my = (lat: number) => (1 - Math.asinh(Math.tan(lat * Math.PI / 180)) / Math.PI) / 2;

export function placer([w, s, e, n]: BBox) {
  const x = (lon: number) => (mx(lon) - mx(w)) / (mx(e) - mx(w)) * 100;
  const y = (lat: number) => (my(lat) - my(n)) / (my(s) - my(n)) * 100;
  return { x, y };
}

const r = (v: number, d: number) => String(Math.round(v * 10 ** d) / 10 ** d);
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

interface Marker { name: string; lat: number; lon: number }

export function regionMarkers(region: RegionConfig, regionDir: string): Marker[] {
  const resorts: { name: string; point: { lat: number; lon: number } }[] =
    JSON.parse(fs.readFileSync(path.join(regionDir, "public", "data", "resorts.json"), "utf8")).resorts;
  const areas = (region.landing.markers || []).map(name => {
    const a = region.map.areas.find(x => x.name === name);
    if (!a) throw new Error(`${region.id}: landing marker "${name}" is not one of map.areas`);
    return { name, lat: a.center[1], lon: a.center[0] };
  });
  return [...resorts.map(p => ({ name: p.name, lat: p.point.lat, lon: p.point.lon })), ...areas];
}

export function landingHtml(site: LandingSite): string {
  const { atlas, regions } = site;
  const relief = atlas.landing.relief;
  const { x, y } = placer(relief.bounds);
  const dots = regions.flatMap(region => regionMarkers(region, path.join(site.atlasDir, "regions", region.id)))
    .map(m => `        <i style="left:${r(x(m.lon), 2)}%;top:${r(y(m.lat), 2)}%" title="${esc(m.name)}"></i>`).join("\n");
  const tiles = regions.map(region => {
    const [w, s, e, n] = region.landing.bounds;
    const left = Math.max(0, x(w)), right = Math.min(100, x(e)), top = Math.max(0, y(n)), bottom = Math.min(100, y(s));
    const fullWidth = left < 0.05 && right > 99.95;
    const style = `${fullWidth ? "" : `left:${r(left, 3)}%;width:${r(right - left, 3)}%;`}top:${r(top, 3)}%;height:${r(bottom - top, 3)}%`;
    // classes: edges with no border, and short tiles whose phone cartouche keeps one line of places
    const cls = ["tile", region.id, ...(top < 0.05 ? ["top"] : []), ...(bottom - top < 25 ? ["short"] : [])].join(" ");
    return `      <a class="${cls}" href="https://${region.domain}/" data-look style="${style}">
        <span class="cartouche">
          <span class="region">${esc(region.label)}</span>
          <span class="places">${esc(region.landing.resorts)}</span>
          <span class="places bc">${esc(region.landing.backcountry)}</span>
          <span class="go">Open the ${esc(region.label.toLowerCase())} atlas →</span>
        </span>
      </a>`;
  }).join("\n");
  const template = fs.readFileSync(path.join(coreDir, "web", "landing", "index.html"), "utf8");
  const raw = { DOTS: dots, TILES: tiles };
  const html = fillTemplate(template.replace(/\{\{(DOTS|TILES)\}\}/g, "@@$1@@"), {
    ATLAS_NAME: atlas.name,
    ATLAS_PLACE: atlas.place,
    ATLAS_DOMAIN: atlas.domain,
    ATLAS_URL_BASE: `https://${atlas.domain}/${atlas.path}`,
    DESCRIPTION: atlas.landing.description,
    RELIEF_IMAGE: relief.image,
    RELIEF_W: String(relief.width),
    RELIEF_H: String(relief.height),
    RELIEF_RATIO: r(relief.height / relief.width, 5),
    PHONE_FOCUS_X: String(atlas.landing.phoneFocusX),
    REPO: atlas.repo,
  }, {});
  return html.replace(/@@(DOTS|TILES)@@/g, (_, k: "DOTS" | "TILES") => raw[k]);
}

export async function buildLanding(site: LandingSite) {
  fs.rmSync(site.outDir, { recursive: true, force: true });
  fs.mkdirSync(site.outDir, { recursive: true });
  const pub = path.join(site.atlasDir, "landing", "public");
  if (fs.existsSync(pub)) fs.cpSync(pub, site.outDir, { recursive: true, filter: src => path.basename(src) !== ".DS_Store" });
  fs.writeFileSync(path.join(site.outDir, "index.html"), landingHtml(site));
}
