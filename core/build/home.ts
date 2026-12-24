// Builds the domain's home page into .build/home/dist: one tile per atlas (domain.config.ts atlases) over a
// relief map of them all (domain.config.ts home), drawn like an atlas's landing page (core/build/landing.ts),
// with a dot for every forecast point. Without a home map it's a plain list of cards. It's served at / once
// the domain has more than one atlas (with one, / goes straight to it), and for any address that doesn't
// exist, so its own files are asked for from the root (/img/...).
import * as fs from "node:fs";
import * as path from "node:path";
import { mapPageHtml, regionMarkers } from "./landing.ts";
import { type HomeSite, coreDir, homeDir } from "./site.ts";
import { fillTemplate } from "./vite-plugin.ts";

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** "Colorado and Utah", "Colorado, Montana and Utah" */
export const placesOf = (places: string[]) => places.length < 2 ? places.join("") : `${places.slice(0, -1).join(", ")} and ${places.at(-1)}`;

export function homeHtml(site: HomeSite): string {
  const { domain } = site;
  if (domain.home) {
    const home = domain.home;
    return mapPageHtml({
      name: domain.name, place: placesOf(site.atlases.map(a => a.atlas.place)), domain: domain.domain, repo: domain.repo,
      urlBase: `https://${domain.domain}`,
      description: domain.description,
      choose: home.choose,
      relief: home.relief, reliefSrc: `/${home.relief.image}`, phoneFocusX: home.phoneFocusX,
      markers: site.atlases.flatMap(({ atlasDir, regions }) => regions.flatMap(region => regionMarkers(region, path.join(atlasDir, "regions", region.id)))),
      tiles: site.atlases.map(({ atlas, regions }) => ({
        id: atlas.id, bounds: atlas.bounds, href: `/${atlas.id}/`, label: atlas.place,
        places: regions.map(r => r.label).join(" · "),
        bc: regions.length === 1 ? "1 region" : `${regions.length} regions`,
        go: `Open the ${atlas.place} atlas →`,
      })),
    });
  }
  const cards = site.atlases.map(({ atlas }) => `    <a class="atlas" href="/${atlas.id}/" style="background-image:url('/${atlas.id}/${atlas.landing.relief.image}')">
      <span><b>${esc(atlas.place)}</b><small>${esc(atlas.regions.length === 1 ? "1 region" : `${atlas.regions.length} regions`)}</small></span>
    </a>`).join("\n");
  const template = fs.readFileSync(path.join(coreDir, "web", "home", "index.html"), "utf8").replace("{{ATLASES}}", "@@ATLASES@@");
  return fillTemplate(template, { NAME: domain.name, DESCRIPTION: domain.description, DOMAIN: domain.domain, REPO: domain.repo }, {})
    .replace("@@ATLASES@@", cards);
}

export function buildHome(site: HomeSite) {
  fs.rmSync(site.outDir, { recursive: true, force: true });
  fs.mkdirSync(site.outDir, { recursive: true });
  const pub = path.join(homeDir, "public");
  if (site.domain.home && fs.existsSync(pub)) fs.cpSync(pub, site.outDir, { recursive: true, filter: src => path.basename(src) !== ".DS_Store" });
  fs.writeFileSync(path.join(site.outDir, "index.html"), homeHtml(site));
}
