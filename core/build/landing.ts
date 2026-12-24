// Builds an atlas's landing page into .build/<atlas>/dist: core/web/landing/index.html filled from the
// atlas's config, one tile per region placed over the relief map from the region's own bounds (any box:
// bands, columns or a patchwork), and a dot for each of its forecast points and marked areas.
import * as fs from "node:fs";
import * as path from "node:path";
import type { BBox, LandingConfig, RegionConfig } from "../config.ts";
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

export interface Marker { name: string; lat: number; lon: number }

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

/** One tile on a map page: a link over the part of the relief its bounds cover */
export interface MapTile { id: string; bounds: BBox; href: string; label: string; places: string; bc: string; go: string }

export interface MapPage {
  /** the page's title (h1, <title>, link preview) and the place its map shows */
  name: string; place: string;
  domain: string; repo: string;
  /** the page's address, no trailing slash: https://skieratlas.com/colorado (link previews) */
  urlBase: string;
  description: string;
  /** "Choose a region." */
  choose: string;
  relief: LandingConfig["relief"];
  /** where the relief image is fetched from (relative on an atlas's page, from the root on the home page) */
  reliefSrc: string;
  phoneFocusX: number;
  markers: Marker[];
  tiles: MapTile[];
}

/** An atlas's landing page, or the domain's home page: the relief map with a tile per region (or atlas) and a
 *  dot per forecast point, from core/web/landing/index.html */
export function mapPageHtml(page: MapPage): string {
  const { x, y } = placer(page.relief.bounds);
  const dots = page.markers
    .map(m => `        <i style="left:${r(x(m.lon), 2)}%;top:${r(y(m.lat), 2)}%" title="${esc(m.name)}"></i>`).join("\n");
  let side = false;
  const tiles = page.tiles.map(t => {
    const [w, s, e, n] = t.bounds;
    const left = Math.max(0, x(w)), right = Math.min(100, x(e)), top = Math.max(0, y(n)), bottom = Math.min(100, y(s));
    const fullWidth = left < 0.05 && right > 99.95;
    const style = `${fullWidth ? "" : `left:${r(left, 3)}%;width:${r(right - left, 3)}%;`}top:${r(top, 3)}%;height:${r(bottom - top, 3)}%`;
    // classes: edges with no border, and short tiles whose phone cartouche keeps one line of places; tiles
    // side by side get a rule on their west edge and, on phones, a cartouche toward the part of the map kept
    // in view (landing.phoneFocusX)
    const sideCls = fullWidth ? [] : [...(left > 0.05 ? ["side"] : []), (left + right) / 200 < page.phoneFocusX ? "toward-e" : "toward-w"];
    if (sideCls.length) side = true;
    const cls = ["tile", t.id, ...(top < 0.05 ? ["top"] : []), ...(bottom - top < 25 ? ["short"] : []), ...sideCls].join(" ");
    return `      <a class="${cls}" href="${t.href}" style="${style}">
        <span class="cartouche">
          <span class="region">${esc(t.label)}</span>
          <span class="places">${esc(t.places)}</span>
          <span class="places bc">${esc(t.bc)}</span>
          <span class="go">${esc(t.go)}</span>
        </span>
      </a>`;
  }).join("\n");
  const template = fs.readFileSync(path.join(coreDir, "web", "landing", "index.html"), "utf8");
  const raw = { DOTS: dots, TILES: tiles };
  const html = fillTemplate(template.replace(/\{\{(DOTS|TILES)\}\}/g, "@@$1@@"), {
    ATLAS_NAME: page.name,
    ATLAS_PLACE: page.place,
    ATLAS_DOMAIN: page.domain,
    ATLAS_URL_BASE: page.urlBase,
    DESCRIPTION: page.description,
    CHOOSE: page.choose,
    RELIEF_IMAGE: page.reliefSrc,
    RELIEF_W: String(page.relief.width),
    RELIEF_H: String(page.relief.height),
    RELIEF_RATIO: r(page.relief.height / page.relief.width, 5),
    PHONE_FOCUS_X: String(page.phoneFocusX),
    REPO: page.repo,
  }, { SIDE_TILES: side });
  return html.replace(/@@(DOTS|TILES)@@/g, (_, k: "DOTS" | "TILES") => raw[k]);
}

export function landingHtml(site: LandingSite): string {
  const { atlas, regions, domain } = site;
  return mapPageHtml({
    name: atlas.name, place: atlas.place, domain: domain.domain, repo: domain.repo,
    urlBase: `https://${domain.domain}/${atlas.id}`,
    description: atlas.landing.description,
    choose: "Choose a region.",
    relief: atlas.landing.relief, reliefSrc: atlas.landing.relief.image, phoneFocusX: atlas.landing.phoneFocusX,
    markers: regions.flatMap(region => regionMarkers(region, path.join(site.atlasDir, "regions", region.id))),
    tiles: regions.map(region => ({
      id: region.id, bounds: region.landing.bounds, href: `${region.id}/`, label: region.label,
      places: region.landing.resorts, bc: region.landing.backcountry, go: `Open the ${region.label.toLowerCase()} atlas →`,
    })),
  });
}

export async function buildLanding(site: LandingSite) {
  fs.rmSync(site.outDir, { recursive: true, force: true });
  fs.mkdirSync(site.outDir, { recursive: true });
  const pub = path.join(site.atlasDir, "landing", "public");
  if (fs.existsSync(pub)) fs.cpSync(pub, site.outDir, { recursive: true, filter: src => path.basename(src) !== ".DS_Store" });
  fs.writeFileSync(path.join(site.outDir, "index.html"), landingHtml(site));
}
