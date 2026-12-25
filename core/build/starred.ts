// /starred/: the resorts and passes the visitor has starred, in every atlas, as one list. Stars are kept on
// the device, per region (localStorage "<region cachePrefix>.favResorts", set on a region's Snowfall page:
// core/web/src/resorts.js); every region shares the domain's storage, so this page reads them all. It's
// built with the home page (home.ts) from every region's points, and filled on the device
// (core/web/sheet/starred.js). The home page's star button opens it.
import * as fs from "node:fs";
import * as path from "node:path";
import { esc, sheetHead } from "./sheet.ts";
import { type HomeSite, coreDir } from "./site.ts";
import { lookScript } from "./vite-plugin.ts";

/** What the page knows of each region and its points (inlined as JSON, read by starred.js) */
export interface StarredRegion {
  /** the region's storage prefix: its stars are at "<key>.favResorts" */
  key: string;
  state: string;
  name: string;
  /** the region's address, with its slash: /colorado/central/ */
  path: string;
  points: { id: string; name: string; ft: number; kind: string; area: string; initials: string; logo?: string }[];
}

export function starredRegions(site: HomeSite): StarredRegion[] {
  return site.atlases.flatMap(({ atlas, atlasDir, regions }) => regions.map(region => {
    const dir = path.join(atlasDir, "regions", region.id);
    const resorts: { id: string; name: string; point: { ft: number }; kind?: string; canyon?: string; initials?: string; logo?: string }[] =
      JSON.parse(fs.readFileSync(path.join(dir, "public", "data", "resorts.json"), "utf8")).resorts;
    const at = `/${atlas.id}/${region.id}/`;
    return {
      key: region.cachePrefix, state: atlas.place, name: region.name, path: at,
      points: resorts.map(r => ({
        id: r.id, name: r.name, ft: r.point.ft, kind: r.kind || "resort", area: r.canyon || "",
        initials: r.initials || r.name.slice(0, 2).toUpperCase(),
        // logos are published from the local copy (git-ignored): only those that are there
        ...(r.logo && fs.existsSync(path.join(dir, "public", r.logo)) ? { logo: at + r.logo } : {}),
      })),
    };
  }));
}

const read = (...p: string[]) => fs.readFileSync(path.join(coreDir, "web", ...p), "utf8");

export function starredHtml(site: HomeSite): string {
  const { domain } = site;
  const title = `Starred · ${domain.name}`;
  const description = "The resorts and passes you've starred, in every atlas, in one list.";
  const url = `https://${domain.domain}/starred/`;
  // </ can't end the JSON's script early
  const data = JSON.stringify(starredRegions(site)).replace(/</g, "\\u003c");
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>${esc(title)}</title>
<meta name="description" content="${esc(description)}">
<meta property="og:type" content="website">
<meta property="og:site_name" content="${esc(domain.name)}">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(description)}">
<meta property="og:url" content="${url}">
<meta property="og:image" content="https://${domain.domain}/img/og.jpg">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:image" content="https://${domain.domain}/img/og.jpg">
<meta name="theme-color" content="#f3e8cc">
<meta name="robots" content="noindex">
<link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'%3E%3Crect width='32' height='32' rx='6' fill='%23f3e8cc'/%3E%3Cpath d='M3 26 12 10l5 8 4-5 8 13z' fill='%23a5481e'/%3E%3Cpath d='M12 10l2.6 4.2-2.6-1-2.4 1.4z' fill='%23fff6dc'/%3E%3C/svg%3E">
<script>${lookScript(domain.domain, true)}</script>
<style>
${read("css", "sheet.css")}
${read("sheet", "starred.css")}
</style>
</head>
<body class="sheet starred">
${sheetHead("Starred", "The resorts and passes you've starred, in every atlas.", { href: "/", label: "All states" })}
  <main class="frame">
    <div class="star-list" id="list" aria-live="polite"></div>
    <noscript><p class="star-empty">This list is kept on your device, so it needs JavaScript.</p></noscript>
  </main>
<script type="application/json" id="regions">${data}</script>
<script>
${read("sheet", "starred.js")}</script>
</body>
</html>
`;
}

/** The home page's star button: opens /starred/ (us.js fills it in when anything is starred) */
export const STAR_BUTTON = `<a class="look star" href="/starred/" aria-label="Starred resorts and passes" title="Starred"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" aria-hidden="true"><path d="M12 3l2.8 5.7 6.2.9-4.5 4.4 1.1 6.2L12 17.3l-5.6 2.9 1.1-6.2L3 9.6l6.2-.9z"/></svg></a>`;

