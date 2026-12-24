// Builds the domain's home page into .build/home/dist: one card per atlas (domain.config.ts atlases), each
// over its landing page's relief map. It's served at / once the domain has more than one atlas (with one,
// / goes straight to it), and for any address that doesn't exist.
import * as fs from "node:fs";
import * as path from "node:path";
import { type HomeSite, coreDir } from "./site.ts";
import { fillTemplate } from "./vite-plugin.ts";

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export function homeHtml(site: HomeSite): string {
  const cards = site.atlases.map(({ atlas }) => `    <a class="atlas" href="/${atlas.id}/" style="background-image:url('/${atlas.id}/${atlas.landing.relief.image}')">
      <span><b>${esc(atlas.place)}</b><small>${esc(atlas.regions.length === 1 ? "1 region" : `${atlas.regions.length} regions`)}</small></span>
    </a>`).join("\n");
  const template = fs.readFileSync(path.join(coreDir, "web", "home", "index.html"), "utf8").replace("{{ATLASES}}", "@@ATLASES@@");
  const { domain } = site;
  return fillTemplate(template, { NAME: domain.name, DESCRIPTION: domain.description, DOMAIN: domain.domain, REPO: domain.repo }, {})
    .replace("@@ATLASES@@", cards);
}

export function buildHome(site: HomeSite) {
  fs.rmSync(site.outDir, { recursive: true, force: true });
  fs.mkdirSync(site.outDir, { recursive: true });
  fs.writeFileSync(path.join(site.outDir, "index.html"), homeHtml(site));
}
