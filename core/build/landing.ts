// Builds an atlas's landing page (a state's map sheet, sheet.ts) into .build/<atlas>/dist from the atlas's
// config: one tile per region placed over the relief map from the region's own bounds (any box:
// bands, columns or a patchwork), and a dot for each of its forecast points and marked areas.
import * as fs from "node:fs";
import * as path from "node:path";
import type { BBox, RegionConfig } from "../config.ts";
import { TAGLINE, esc, reliefSheetHtml, round, sheetFoot } from "./sheet.ts";
import { type LandingSite, homeDir } from "./site.ts";

// Web Mercator, as the relief is rendered (landing/tools/render.py); the scale cancels out
const mx = (lon: number) => (lon + 180) / 360;
const my = (lat: number) => (1 - Math.asinh(Math.tan(lat * Math.PI / 180)) / Math.PI) / 2;

export function placer([w, s, e, n]: BBox) {
  const x = (lon: number) => (mx(lon) - mx(w)) / (mx(e) - mx(w)) * 100;
  const y = (lat: number) => (my(lat) - my(n)) / (my(s) - my(n)) * 100;
  return { x, y };
}

export interface State { id: string; name: string; rings: [number, number][][] }

/** Every state's outline (home/data/us_states.json, from the Census Bureau by core/tools/us_states.py) */
export function usStates(): State[] {
  const file = path.join(homeDir, "data", "us_states.json");
  if (!fs.existsSync(file)) throw new Error("no home/data/us_states.json: yarn tool home us_states.py");
  return JSON.parse(fs.readFileSync(file, "utf8")).states;
}

/** SVG path data for rings projected onto a relief of `w` x `h` px covering `bounds`: whole pixels of the
 * relief (a fraction of a pixel on screen, where it's drawn smaller), each step relative to the last */
export function pathOf(rings: [number, number][][], bounds: BBox, w: number, h: number): string {
  const { x, y } = placer(bounds);
  return rings.map(ring => {
    const pts = ring.map(([lon, lat]) => [Math.round(x(lon) * w / 100), Math.round(y(lat) * h / 100)]);
    let d = `M${pts[0][0]} ${pts[0][1]}`, [px, py] = pts[0];
    for (const [qx, qy] of pts.slice(1)) {
      if (qx === px && qy === py) continue;
      d += `l${qx - px} ${qy - py}`.replace(/ -/g, "-");
      [px, py] = [qx, qy];
    }
    return d + "z";
  }).join("");
}

/** How far east the state reaches across a band of the map (top to bottom, % of the map's height), as a %
 * of its width: the least of its east edge along the band, so a cartouche set against it stays inside */
function eastEdge(rings: [number, number][][], bounds: BBox, top: number, bottom: number): number {
  const { x, y } = placer(bounds);
  const pts = rings.map(r => r.map(([lon, lat]) => [x(lon), y(lat)]));
  let least = 100;
  for (let i = 0; i <= 24; i++) {
    const at = top + (bottom - top) * (0.25 + 0.5 * i / 24);   // the band's middle half, where the cartouche sits
    let most = -Infinity;
    for (const ring of pts) for (let j = 0; j < ring.length; j++) {
      const [x0, y0] = ring[j], [x1, y1] = ring[(j + 1) % ring.length];
      if ((y0 <= at) !== (y1 <= at)) most = Math.max(most, x0 + (at - y0) / (y1 - y0) * (x1 - x0));
    }
    if (most > -Infinity) least = Math.min(least, most);
  }
  return Math.min(100, least);
}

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

/** An atlas's landing page, a state's map sheet (sheet.ts): its relief with a tile per region placed from the
 *  region's own bounds, and a dot per forecast point and marked area */
export function landingHtml(site: LandingSite): string {
  const { atlas, regions, domain } = site;
  const { relief } = atlas.landing;
  const { x, y } = placer(relief.bounds);
  // the state's own outline: the map fades outside it, and its line is drawn
  const shape = usStates().find(st => st.id === atlas.state);
  if (!shape) throw new Error(`atlases/${atlas.id}: state "${atlas.state}" is not in home/data/us_states.json`);
  const outline = pathOf(shape.rings, relief.bounds, relief.width, relief.height);
  const markers = regions.flatMap(region => regionMarkers(region, path.join(site.atlasDir, "regions", region.id)));
  const dots = markers.map(m => `          <i style="left:${round(x(m.lon), 2)}%;top:${round(y(m.lat), 2)}%" title="${esc(m.name)}"></i>`).join("\n");
  const tiles = regions.map(region => {
    const [w, s, e, n] = region.landing.bounds;
    const left = Math.max(0, x(w)), right = Math.min(100, x(e)), top = Math.max(0, y(n)), bottom = Math.min(100, y(s));
    const fullWidth = left < 0.05 && right > 99.95;
    const style = `${fullWidth ? "" : `left:${round(left, 3)}%;width:${round(right - left, 3)}%;`}top:${round(top, 3)}%;height:${round(bottom - top, 3)}%`;
    // classes: edges with no border, and short tiles whose phone cartouche keeps one line of places; tiles
    // side by side get a rule on their west edge and, on phones, a cartouche toward the part of the map kept
    // in view (landing.phoneFocusX)
    const side = fullWidth ? [] : [...(left > 0.05 ? ["side"] : []), (left + right) / 200 < atlas.landing.phoneFocusX ? "toward-e" : "toward-w"];
    const cls = ["tile", region.id, ...(top < 0.05 ? ["top"] : []), ...(bottom - top < 25 ? ["short"] : []), ...side].join(" ");
    // a cartouche set against the east side stays inside the state (Utah's north band ends at Wyoming)
    const inset = Math.max(0, right - eastEdge(shape.rings, relief.bounds, top, bottom));
    const style2 = inset > 0.5 ? `${style};--inset-e:${round(inset, 2)}%` : style;   // padding %: of the map's width
    return `      <a class="${cls}" href="${region.id}/" style="${style2}">
        <span class="cartouche">
          <span class="tile-title">${esc(region.label)}</span>
          <span class="places">${esc(region.landing.resorts)}</span>
          <span class="places bc">${esc(region.landing.backcountry)}</span>
          <span class="go">${esc(`Open the ${region.label.toLowerCase()} atlas →`)}</span>
        </span>
      </a>`;
  }).join("\n");
  return reliefSheetHtml({
    title: atlas.name, place: atlas.place, url: `https://${domain.domain}/${atlas.id}`,
    description: atlas.landing.description,
    sub: `${TAGLINE}. Choose a region.`,
    up: { href: "/", label: "All states" },
    domain: domain.domain,
    relief, reliefSrc: relief.image, phoneFocusX: atlas.landing.phoneFocusX,
    bodyClass: "state", navLabel: "Regions",
    map: `      <div class="relief" aria-hidden="true">
        <img src="${esc(relief.image)}" width="${relief.width}" height="${relief.height}" alt="" decoding="async" fetchpriority="high">
        <svg class="shape" viewBox="0 0 ${relief.width} ${relief.height}" preserveAspectRatio="none">
          <path class="outside" d="M0 0H${relief.width}V${relief.height}H0Z${outline}"/>
          <path class="line" d="${outline}"/>
        </svg>
        <div class="dots">
${dots}
        </div>
      </div>
${tiles}`,
    foot: sheetFoot(`<a href="${esc(domain.repo)}">Source</a>`, "Shaded relief rendered from USGS 3DEP elevation (AWS Terrain Tiles)."),
  });
}

export async function buildLanding(site: LandingSite) {
  fs.rmSync(site.outDir, { recursive: true, force: true });
  fs.mkdirSync(site.outDir, { recursive: true });
  const pub = path.join(site.atlasDir, "landing", "public");
  if (fs.existsSync(pub)) fs.cpSync(pub, site.outDir, { recursive: true, filter: src => path.basename(src) !== ".DS_Store" });
  fs.writeFileSync(path.join(site.outDir, "index.html"), landingHtml(site));
}
