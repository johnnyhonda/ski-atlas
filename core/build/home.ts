// Builds the domain's home page into .build/home/dist: a shaded-relief map of the United States (domain.config.ts
// home: the lower 48, and Alaska in an inset) in the atlases' landing-page style, with every state drawn from
// home/data/us_states.json. A state with an atlas (AtlasConfig.state) is highlighted and opens it; any other
// shows its name and that it isn't covered yet. A cartouche per atlas lists its regions, and a dot marks each
// forecast point. Without a home map it's a plain list of cards. It's served at / once the domain has more
// than one atlas (with one, / goes straight to it), and for any address that doesn't exist, so its own files
// are asked for from the root (/img/...).
import * as fs from "node:fs";
import * as path from "node:path";
import type { BBox, HomeConfig, Relief } from "../config.ts";
import { placer, regionMarkers } from "./landing.ts";
import { type HomeSite, coreDir, homeDir } from "./site.ts";
import { fillTemplate } from "./vite-plugin.ts";

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const r = (v: number, d: number) => String(Math.round(v * 10 ** d) / 10 ** d);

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

export function homeHtml(site: HomeSite): string {
  const { domain } = site;
  if (domain.home) return usMapHtml(site, domain.home);
  const cards = site.atlases.map(({ atlas }) => `    <a class="atlas" href="/${atlas.id}/" style="background-image:url('/${atlas.id}/${atlas.landing.relief.image}')">
      <span><b>${esc(atlas.place)}</b><small>${esc(atlas.regions.length === 1 ? "1 region" : `${atlas.regions.length} regions`)}</small></span>
    </a>`).join("\n");
  const template = fs.readFileSync(path.join(coreDir, "web", "home", "index.html"), "utf8").replace("{{ATLASES}}", "@@ATLASES@@");
  return fillTemplate(template, { NAME: domain.name, DESCRIPTION: domain.description, DOMAIN: domain.domain, REPO: domain.repo }, {})
    .replace("@@ATLASES@@", cards);
}

function usMapHtml(site: HomeSite, home: HomeConfig): string {
  const { domain } = site;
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
    .map(m => `          <i style="left:${r(x(m.lon), 2)}%;top:${r(y(m.lat), 2)}%" title="${esc(m.name)}"></i>`).join("\n");
  const main = reliefMap(home.relief, `/${home.relief.image}`, states.filter(s => !inInset.has(s.id)), links, dots);
  const insets = (home.insets || []).map(i => `      <div class="inset" style="--inset-w:${r(i.width * 100, 2)}%;--inset-ratio:${r(i.relief.height / i.relief.width, 5)}">
${reliefMap(i.relief, `/${i.relief.image}`, states.filter(s => s.id === i.state), links, "").replace(/^/gm, "  ")}
      </div>`).join("\n");
  const cartouches = site.atlases.map(({ atlas, regions }) => `      <a class="cartouche" href="/${atlas.id}/">
        <span class="region">${esc(atlas.place)}</span>
        <span class="places">${esc(regions.map(rg => rg.label).join(" · "))}</span>
        <span class="places bc">${esc(regions.length === 1 ? "1 region" : `${regions.length} regions`)}</span>
        <span class="go">${esc(`Open the ${atlas.place} atlas →`)}</span>
      </a>`).join("\n");

  // the landing page's head (theme switch, palette, frame and cartouche styles), with the US map's own styles
  // and body
  const template = fs.readFileSync(path.join(coreDir, "web", "landing", "index.html"), "utf8");
  const headEnd = template.indexOf("</style>");
  const css = fs.readFileSync(path.join(coreDir, "web", "home", "us.css"), "utf8");
  const body = fs.readFileSync(path.join(coreDir, "web", "home", "us.html"), "utf8");
  const page = template.slice(0, headEnd) + css + "</style>\n</head>\n" + body;
  const raw: Record<string, string> = { MAP: main, INSETS: insets, CARTOUCHES: cartouches };
  const html = fillTemplate(page.replace(/\{\{(MAP|INSETS|CARTOUCHES)\}\}/g, "@@$1@@"), {
    ATLAS_NAME: domain.name,
    ATLAS_PLACE: "the United States",
    ATLAS_DOMAIN: domain.domain,
    ATLAS_URL_BASE: `https://${domain.domain}`,
    DESCRIPTION: domain.description,
    CHOOSE: home.choose,
    RELIEF_IMAGE: `/${home.relief.image}`,
    RELIEF_W: String(home.relief.width),
    RELIEF_H: String(home.relief.height),
    RELIEF_RATIO: r(home.relief.height / home.relief.width, 5),
    PHONE_FOCUS_X: String(home.phoneFocusX),
    PLACES: placesOf(site.atlases.map(a => a.atlas.place)),
    REPO: domain.repo,
  }, { SIDE_TILES: false });
  return html.replace(/@@(MAP|INSETS|CARTOUCHES)@@/g, (_, k: string) => raw[k]);
}

export function buildHome(site: HomeSite) {
  fs.rmSync(site.outDir, { recursive: true, force: true });
  fs.mkdirSync(site.outDir, { recursive: true });
  const pub = path.join(homeDir, "public");
  if (site.domain.home && fs.existsSync(pub)) fs.cpSync(pub, site.outDir, { recursive: true, filter: src => path.basename(src) !== ".DS_Store" });
  fs.writeFileSync(path.join(site.outDir, "index.html"), homeHtml(site));
}
