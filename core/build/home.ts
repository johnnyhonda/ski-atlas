// Builds the domain's home page into .build/home/dist: the United States' map sheet (sheet.ts), a shaded-relief
// map (domain.config.ts home: the lower 48, and Alaska in an inset) with every state drawn from
// home/data/us_states.json. A state with an atlas (AtlasConfig.state) is highlighted and opens it; any other
// shows its name and that it isn't covered yet. A dot marks each forecast point. There are no cards over the
// map: once the West is filled in they would cover the states. It's served at / once the domain has more
// than one atlas (with one, / goes straight to it), and for any address that doesn't exist, so its own
// files are asked for from the root (/img/...).
import * as fs from "node:fs";
import * as path from "node:path";
import type { Relief } from "../config.ts";
import { type State, pathOf, placer, regionMarkers, usStates } from "./landing.ts";
import { TAGLINE, esc, reliefSheetHtml, round } from "./sheet.ts";
import { type HomeSite, coreDir, homeDir } from "./site.ts";
import { STAR_BUTTON, STARRED_REDIRECT, favoritesHtml } from "./favorites.ts";
import { adminHtml } from "./admin.ts";
import { buildVersion } from "./version.ts";

/** What a state links to, if it has an atlas */
interface Link { href: string; note: string }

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

/** The foot's version: a release links to its notes on GitHub; a build between releases says what it is */
function versionLine(repo: string): string {
  const { version, release } = buildVersion();
  return release
    ? `<a href="${esc(repo)}/releases/tag/${encodeURIComponent(version)}">${esc(version)}</a>`
    : `<span title="Not a release: the nearest release, commits since and the commit">Build ${esc(version)}</span>`;
}

/** The domain's home page, the United States' map sheet (sheet.ts) */
export function homeHtml(site: HomeSite): string {
  const { domain } = site, { home } = domain;
  const states = usStates();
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
    title: domain.name, place: "the American West" /* the preview image (img/og.jpg) shows the West */, url: `https://${domain.domain}`,
    description: domain.description,
    sub: `${TAGLINE}. ${home.choose}`,
    domain: domain.domain,
    relief: home.relief, reliefSrc: `/${home.relief.image}`, phoneFocusX: home.phoneFocusX,
    bodyClass: "us", navLabel: "States",
    map: `${main}\n${insets}\n      <p class="hint" aria-live="polite" hidden></p>`,
    css: "us.css", script: "us.js",
    tools: STAR_BUTTON,   // opens /favorites/ (favorites.ts)
    foot: versionLine(domain.repo),
  });
}

export function buildHome(site: HomeSite) {
  fs.rmSync(site.outDir, { recursive: true, force: true });
  fs.mkdirSync(site.outDir, { recursive: true });
  const pub = path.join(homeDir, "public");
  if (fs.existsSync(pub)) fs.cpSync(pub, site.outDir, { recursive: true, filter: src => path.basename(src) !== ".DS_Store" });
  fs.writeFileSync(path.join(site.outDir, "index.html"), homeHtml(site));
  fs.mkdirSync(path.join(site.outDir, "favorites"), { recursive: true });
  fs.writeFileSync(path.join(site.outDir, "favorites", "index.html"), favoritesHtml(site));
  // the owner's usage page (admin.ts)
  fs.mkdirSync(path.join(site.outDir, "admin"), { recursive: true });
  fs.writeFileSync(path.join(site.outDir, "admin", "index.html"), adminHtml(site));
  // the page's first address
  fs.mkdirSync(path.join(site.outDir, "starred"), { recursive: true });
  fs.writeFileSync(path.join(site.outDir, "starred", "index.html"), STARRED_REDIRECT);
  // served as a merged region's old sw.js (atlas.config.ts moved; core/infra/viewer-request.js)
  fs.copyFileSync(path.join(coreDir, "web", "retired-sw.js"), path.join(site.outDir, "retired-sw.js"));
}
