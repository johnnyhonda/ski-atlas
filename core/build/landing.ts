// Builds an atlas's landing page (a state's map sheet, sheet.ts) into .build/<atlas>/dist from the atlas's
// config: one tile per region placed over the relief map from the region's own bounds (any box:
// bands, columns or a patchwork), and a dot for each of its forecast points and marked areas.
import * as fs from "node:fs";
import * as path from "node:path";
import type { BBox, CardPlace, CardSpot, RegionConfig } from "../config.ts";
import { TAGLINE, esc, reliefSheetHtml, round } from "./sheet.ts";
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

/** A state's rings cut to a box (Sutherland–Hodgman, in lon/lat): the part of the state a region covers */
function clipRings(rings: [number, number][][], [w, s, e, n]: BBox): [number, number][][] {
  type P = [number, number];
  const edges: [(p: P) => boolean, (a: P, b: P) => P][] = [
    [p => p[0] >= w, (a, b) => [w, a[1] + (w - a[0]) / (b[0] - a[0]) * (b[1] - a[1])]],
    [p => p[0] <= e, (a, b) => [e, a[1] + (e - a[0]) / (b[0] - a[0]) * (b[1] - a[1])]],
    [p => p[1] >= s, (a, b) => [a[0] + (s - a[1]) / (b[1] - a[1]) * (b[0] - a[0]), s]],
    [p => p[1] <= n, (a, b) => [a[0] + (n - a[1]) / (b[1] - a[1]) * (b[0] - a[0]), n]],
  ];
  return rings.map(ring => edges.reduce((pts: P[], [inside, cut]) => {
    const out: P[] = [];
    pts.forEach((b, i) => {
      const a = pts[(i + pts.length - 1) % pts.length];
      if (inside(b)) { if (!inside(a)) out.push(cut(a, b)); out.push(b); }
      else if (inside(a)) out.push(cut(a, b));
    });
    return out;
  }, ring)).filter(r => r.length >= 3);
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
  const { cards } = atlas.landing;
  if (cards && typeof cards === "object" && !("x" in cards)) for (const k of Object.keys(cards))
    if (k !== "default" && !regions.some(r => r.id === k)) throw new Error(`atlases/${atlas.id}: landing.cards names "${k}", which isn't one of its regions`);
  const { relief, phoneFocusX, keepInView } = atlas.landing;
  if (keepInView ? !(keepInView[0] >= 0 && keepInView[0] < keepInView[1] && keepInView[1] <= 1) : !(phoneFocusX! >= 0 && phoneFocusX! <= 1))
    throw new Error(`atlases/${atlas.id}: landing needs phoneFocusX (0–1) or keepInView ([west, east], 0–1, west < east)`);
  const viewMid = keepInView ? (keepInView[0] + keepInView[1]) / 2 : phoneFocusX!;
  const { x, y } = placer(relief.bounds);
  // the state's own outline: the map fades outside it, and its line is drawn
  const shape = usStates().find(st => st.id === atlas.state);
  if (!shape) throw new Error(`atlases/${atlas.id}: state "${atlas.state}" is not in home/data/us_states.json`);
  const outline = pathOf(shape.rings, relief.bounds, relief.width, relief.height);
  const markers = regions.flatMap(region => regionMarkers(region, path.join(site.atlasDir, "regions", region.id)));
  // a cropped map leaves out the points beyond its edges (an inset may show them)
  const inMap = (m: { lat: number; lon: number }, b: BBox) => m.lon >= b[0] && m.lon <= b[2] && m.lat >= b[1] && m.lat <= b[3];
  const dots = markers.filter(m => inMap(m, relief.bounds)).map(m => `          <i style="left:${round(x(m.lon), 2)}%;top:${round(y(m.lat), 2)}%" title="${esc(m.name)}"></i>`).join("\n");
  const tiles = regions.map(region => {
    const [w, s, e, n] = region.landing.bounds;
    const left = Math.max(0, x(w)), right = Math.min(100, x(e)), top = Math.max(0, y(n)), bottom = Math.min(100, y(s));
    const fullWidth = left < 0.05 && right > 99.95;
    // a tile beside others gives its west and east edges as fractions of the relief (--l, --r): relief.css
    // places it over the relief as cropped, so it meets the regions' line on phones too
    const style = `${fullWidth ? "" : `--l:${round(left / 100, 5)};--r:${round(right / 100, 5)};`}top:${round(top, 3)}%;height:${round(bottom - top, 3)}%`;
    // classes: edges with no border, and short tiles whose phone cartouche keeps one line of places; tiles
    // side by side get a rule on their west edge and, on phones, a cartouche toward the part of the map kept
    // in view (landing.phoneFocusX, or the middle of landing.keepInView)
    const side = fullWidth ? [] : [...(left > 0.05 ? ["side"] : []), (left + right) / 200 < viewMid ? "toward-e" : "toward-w"];
    const place: CardPlace = !cards ? "e" : typeof cards === "string" || "x" in cards ? cards as CardPlace : cards[region.id] ?? cards.default ?? "e";
    const at = typeof place === "object" ? place : undefined;
    if (at && [at.x, at.y].some(v => !(v >= 0 && v <= 1))) throw new Error(`atlases/${atlas.id}: landing.cards for ${region.id}: x and y run from 0 to 1`);
    // an exact spot falls back to its compass quarter on phones
    const spot: CardSpot = at ? `${at.y < 0.34 ? "n" : at.y > 0.66 ? "s" : ""}${at.x < 0.5 ? "w" : "e"}` as CardSpot : place as CardSpot;
    const west = fullWidth && spot.endsWith("w");
    const cls = ["tile", region.id, ...(fullWidth ? [] : ["part"]), ...(at ? ["card-at"] : []), ...(west ? ["card-w"] : []), ...(spot.startsWith("n") ? ["card-n"] : spot.startsWith("s") ? ["card-s"] : []), ...(top < 0.05 ? ["top"] : []), ...(bottom - top < 25 ? ["short"] : []), ...side].join(" ");
    // a cartouche set against the east side stays inside the state (Utah's north band ends at Wyoming)
    const inset = west ? 0 : Math.max(0, right - eastEdge(shape.rings, relief.bounds, top, bottom));
    const style2 = (inset > 0.5 && !at ? `${style};--inset-e:${round(inset, 2)}%` : style) + (at ? `;--cx:${at.x};--cy:${at.y}` : "");   // padding %: of the map's width
    return `      <div class="${cls}" data-r="${region.id}" style="${style2}">
        <a class="cartouche" href="${region.id}/">
          <span class="tile-title">${esc(region.label)}</span>
          <span class="places">${esc(region.landing.resorts)}</span>
          <span class="places bc">${esc(region.landing.backcountry)}</span>
          <span class="go">${esc(`Open the ${region.label.toLowerCase()} atlas →`)}</span>
        </a>
      </div>`;
  }).join("\n");
  // each region's part of the state, cut to its outline: the whole shape is the link (the tiles above only
  // place the cartouches), and hovering a shape or its cartouche lights both
  const areas = regions.map(region => {
    const d = pathOf(clipRings(shape.rings, region.landing.bounds), relief.bounds, relief.width, relief.height);
    return `          <a href="${region.id}/" data-r="${region.id}" tabindex="-1"><path d="${d}"/></a>`;
  }).join("\n");
  // keyboard focus lights them always, hover only where there's a pointer to hover with: on a phone a tapped
  // cartouche keeps :hover, and its region stayed lit on coming back to the page
  const LIT_CART = "transform: translateY(-2px); background: var(--cart-hi);";
  const LIT_AREA = "fill-opacity: 1; stroke: var(--tile-ring); stroke-width: 2px;";
  const lit = (state: string) => regions.map(({ id }) => {
    const r = `[data-r="${id}"]`;
    const rules = [`.map:has(.tile${r} .cartouche:${state}) .regions a${r} path { ${LIT_AREA} }`];
    if (state === "hover") rules.push(`.map:has(.regions a${r}:hover) .tile${r} .cartouche { ${LIT_CART} }`);
    // the inset (landing.inset) lights with its region, and lights it
    if (atlas.landing.inset?.region === id) rules.push(
      `.map:has(.inset:${state}) .tile${r} .cartouche { ${LIT_CART} }`,
      `.map:has(.inset:${state}) .regions a${r} path { ${LIT_AREA} }`,
      `.map:has(${state === "hover" ? `.regions a${r}:hover, ` : ""}.tile${r} .cartouche:${state}) .inset { outline-color: var(--accent); }`);
    return rules.join("\n");
  }).join("\n");
  const linked = `${lit("focus-visible")}\n@media (hover: hover) {\n${lit("hover")}\n}`;
  // a region the map cuts off (landing.inset), drawn whole in a small framed map that links to it; its own
  // part of the state is dashed
  function insetHtml(): string {
    const ins = atlas.landing.inset;
    if (!ins) return "";
    const region = regions.find(r => r.id === ins.region);
    if (!region) throw new Error(`atlases/${atlas.id}: landing.inset names "${ins.region}", which isn't one of its regions`);
    const r = ins.relief, p = placer(r.bounds);
    const line = pathOf(shape!.rings, r.bounds, r.width, r.height);
    const own = pathOf(clipRings(shape!.rings, region.landing.bounds), r.bounds, r.width, r.height);
    const idots = regionMarkers(region, path.join(site.atlasDir, "regions", region.id)).filter(m => inMap(m, r.bounds))
      .map(m => `            <i style="left:${round(p.x(m.lon), 2)}%;top:${round(p.y(m.lat), 2)}%" title="${esc(m.name)}"></i>`).join("\n");
    return `
      <a class="inset" data-r="${region.id}" href="${region.id}/" aria-label="${esc(region.label)}" style="--inset-w:${round(ins.width * 100, 2)}%;--inset-ratio:${round(r.height / r.width, 5)}">
        <span class="relief">
          <img src="${esc(r.image)}" width="${r.width}" height="${r.height}" alt="" decoding="async">
          <svg class="shape" viewBox="0 0 ${r.width} ${r.height}" preserveAspectRatio="none">
            <path class="outside" d="M0 0H${r.width}V${r.height}H0Z${line}"/>
            <path class="line" d="${line}"/>
            <path class="own" d="${own}"/>
          </svg>
          <span class="dots">
${idots}
          </span>
        </span>
      </a>`;
  }
  return reliefSheetHtml({
    title: atlas.name, place: atlas.place, url: `https://${domain.domain}/${atlas.id}`,
    description: atlas.landing.description,
    sub: `${TAGLINE}. Choose a region.`,
    up: { href: "/", label: "All states" },
    domain: domain.domain,
    relief, reliefSrc: relief.image, phoneFocusX: phoneFocusX ?? viewMid, keepInView,
    bodyClass: "state", navLabel: "Regions", extraCss: linked, script: "state.js",
    // shrinks the region cartouches to their names, so the map shows (sheet/state.js)
    tools: `<button class="look info" data-cards-toggle aria-pressed="false" aria-label="Region names only" title="Hide region details"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9.5"/><path d="M12 11v6"/><path d="M12 7.5h.01"/></svg></button>`,
    map: `      <div class="relief" aria-hidden="true">
        <img src="${esc(relief.image)}" width="${relief.width}" height="${relief.height}" alt="" decoding="async" fetchpriority="high">
        <svg class="shape" viewBox="0 0 ${relief.width} ${relief.height}" preserveAspectRatio="none">
          <path class="outside" d="M0 0H${relief.width}V${relief.height}H0Z${outline}"/>
          <path class="line" d="${outline}"/>
        </svg>
        <svg class="regions" viewBox="0 0 ${relief.width} ${relief.height}" preserveAspectRatio="none">
${areas}
        </svg>
        <div class="dots">
${dots}
        </div>
      </div>
${tiles}${insetHtml()}`,
  });
}

export async function buildLanding(site: LandingSite) {
  fs.rmSync(site.outDir, { recursive: true, force: true });
  fs.mkdirSync(site.outDir, { recursive: true });
  const pub = path.join(site.atlasDir, "landing", "public");
  if (fs.existsSync(pub)) fs.cpSync(pub, site.outDir, { recursive: true, filter: src => path.basename(src) !== ".DS_Store" });
  fs.writeFileSync(path.join(site.outDir, "index.html"), landingHtml(site));
}
