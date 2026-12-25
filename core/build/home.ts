// Builds the domain's home page into .build/home/dist: the United States' map sheet (sheet.ts), a shaded-relief
// map (domain.config.ts home: the lower 48, and Alaska in an inset) with every state drawn from
// home/data/us_states.json. A state with an atlas (AtlasConfig.state) is highlighted and opens it; any other
// shows its name and that it isn't covered yet. A dot marks each forecast point. There are no cards over the
// map: once the West is filled in they would cover the states. It's served at / once the domain has more
// than one atlas (with one, / goes straight to it), and for any address that doesn't exist, so its own
// files are asked for from the root (/img/...).
import * as fs from "node:fs";
import * as path from "node:path";
import type { BBox, Relief } from "../config.ts";
import { placer, regionMarkers } from "./landing.ts";
import { TAGLINE, esc, reliefSheetHtml, round, sheetFoot } from "./sheet.ts";
import { type HomeSite, coreDir, homeDir } from "./site.ts";


/** "Colorado and Utah", "Colorado, Montana and Utah" */
export const placesOf = (places: string[]) => places.length < 2 ? places.join("") : `${places.slice(0, -1).join(", ")} and ${places.at(-1)}`;

interface State { id: string; name: string; rings: [number, number][][] }
/** What a state links to, if it has an atlas */
interface Link { href: string; note: string }

/** SVG path data for rings projected onto a relief of `w` x `h` px covering `bounds`: whole pixels of the
 * relief (a fraction of a pixel on screen, where it's drawn smaller), each step relative to the last */
function pathOf(rings: [number, number][][], bounds: BBox, w: number, h: number): string {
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

/** A relief image with its states drawn over it, each a link to its atlas or a named, focusable shape */
function reliefMap(relief: Relief, src: string, states: State[], links: Record<string, Link>, dots: string): string {
  const { width: w, height: h, bounds } = relief;
  const shapes = states.map(s => {
    const d = pathOf(s.rings, bounds, w, h);
    const link = links[s.id];
    return link
      ? `          <a class="state on" href="${link.href}" data-name="${esc(s.name)}" data-note="${esc(link.note)}" aria-label="${esc(`${s.name}: ${link.note}`)}"><path d="${d}"/></a>`
      : `          <path class="state" d="${d}" data-name="${esc(s.name)}" data-note="not covered yet" tabindex="0" role="img" aria-label="${esc(s.name)}: not covered yet"/>`;
  }).join("\n");
  // everything outside the states (Canada, Mexico, the sea and the Great Lakes) faded a little
  const outside = `M0 0H${w}V${h}H0Z` + states.map(s => pathOf(s.rings, bounds, w, h)).join("");
  return `      <div class="relief">
        <img src="${src}" width="${w}" height="${h}" alt="" decoding="async" fetchpriority="high">
        <svg class="states" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none">
          <path class="outside" d="${outside}"/>
${shapes}
        </svg>${dots ? `\n        <div class="dots" aria-hidden="true">\n${dots}\n        </div>` : ""}
      </div>`;
}

/** The domain's home page, the United States' map sheet (sheet.ts) */
export function homeHtml(site: HomeSite): string {
  const { domain } = site, { home } = domain;
  const statesFile = path.join(homeDir, "data", "us_states.json");
  if (!fs.existsSync(statesFile)) throw new Error("no home/data/us_states.json: yarn tool home us_states.py");
  const states: State[] = JSON.parse(fs.readFileSync(statesFile, "utf8")).states;
  const links: Record<string, Link> = {};
  for (const { atlas, regions } of site.atlases) {
    if (!states.some(s => s.id === atlas.state)) throw new Error(`atlases/${atlas.id}: state "${atlas.state}" is not in home/data/us_states.json`);
    links[atlas.state] = { href: `/${atlas.id}/`, note: `${regions.length === 1 ? "1 region" : `${regions.length} regions`}, open the atlas` };
  }
  const inInset = new Set((home.insets || []).map(i => i.state));
  const { x, y } = placer(home.relief.bounds);
  const dots = site.atlases.flatMap(({ atlasDir, regions }) => regions.flatMap(region => regionMarkers(region, path.join(atlasDir, "regions", region.id))))
    .map(m => `          <i style="left:${round(x(m.lon), 2)}%;top:${round(y(m.lat), 2)}%" title="${esc(m.name)}"></i>`).join("\n");
  const main = reliefMap(home.relief, `/${home.relief.image}`, states.filter(s => !inInset.has(s.id)), links, dots);
  const insets = (home.insets || []).map(i => `      <div class="inset" style="--inset-w:${round(i.width * 100, 2)}%;--inset-ratio:${round(i.relief.height / i.relief.width, 5)}">
${reliefMap(i.relief, `/${i.relief.image}`, states.filter(s => s.id === i.state), links, "").replace(/^/gm, "  ")}
      </div>`).join("\n");
  return reliefSheetHtml({
    title: domain.name, place: "the United States", url: `https://${domain.domain}`,
    description: domain.description,
    sub: `${TAGLINE}. ${home.choose}`,
    domain: domain.domain,
    relief: home.relief, reliefSrc: `/${home.relief.image}`, phoneFocusX: home.phoneFocusX,
    bodyClass: "us", navLabel: "States",
    map: `${main}\n${insets}\n      <p class="hint" aria-live="polite" hidden></p>`,
    foot: sheetFoot(`<a href="${esc(domain.repo)}">Source</a>`,
      `Shaded relief rendered from USGS 3DEP and global elevation (AWS Terrain Tiles); state outlines from the US Census Bureau's cartographic boundary files. ${placesOf(site.atlases.map(a => a.atlas.place))} so far.`),
    css: "us.css", script: "us.js",
  });
}

export function buildHome(site: HomeSite) {
  fs.rmSync(site.outDir, { recursive: true, force: true });
  fs.mkdirSync(site.outDir, { recursive: true });
  const pub = path.join(homeDir, "public");
  if (fs.existsSync(pub)) fs.cpSync(pub, site.outDir, { recursive: true, filter: src => path.basename(src) !== ".DS_Store" });
  fs.writeFileSync(path.join(site.outDir, "index.html"), homeHtml(site));
  // served as a merged region's old sw.js (atlas.config.ts moved; core/infra/viewer-request.js)
  fs.copyFileSync(path.join(coreDir, "web", "retired-sw.js"), path.join(site.outDir, "retired-sw.js"));
}
