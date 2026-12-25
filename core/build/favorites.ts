// /favorites/: the Snowfall cards of every point the visitor has starred, in every atlas, on one page. Stars
// are kept on the device, per region (localStorage "<region cachePrefix>.favResorts", set on a region's
// Snowfall page: core/web/src/resorts.js); every region shares the domain's storage, so this page reads
// them all. For each region with stars it imports the region's cards.js (core/web/src/entries/cards.js,
// built with the region), which draws the cards with that region's own forecast settings. Built with the
// home page (home.ts); the home page's star button opens it. /starred/, its first address, forwards here.
import * as fs from "node:fs";
import * as path from "node:path";
import { esc } from "./sheet.ts";
import { type HomeSite, coreDir } from "./site.ts";
import { lookScript } from "./vite-plugin.ts";

/** What the page knows of each region (inlined as JSON, read by favorites.js) */
export interface FavoritesRegion {
  /** the region's storage prefix: its stars are at "<key>.favResorts" */
  key: string;
  state: string;
  name: string;
  /** the region's address, with its slash: /colorado/central/ (its cards.js is there) */
  path: string;
}

export function favoritesRegions(site: HomeSite): FavoritesRegion[] {
  return site.atlases.flatMap(({ atlas, regions }) => regions.map(region => ({
    key: region.cachePrefix, state: atlas.place, name: region.name, path: `/${atlas.id}/${region.id}/`,
  })));
}

const read = (...p: string[]) => fs.readFileSync(path.join(coreDir, "web", ...p), "utf8");
const ICON = (d: string) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;

export function favoritesHtml(site: HomeSite): string {
  const { domain } = site;
  const title = `Favorites · ${domain.name}`;
  const description = "The snowfall forecast for every resort and pass you've starred, in every atlas, on one page.";
  // </ can't end the JSON's script early
  const data = JSON.stringify(favoritesRegions(site)).replace(/</g, "\\u003c");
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
<meta property="og:url" content="https://${domain.domain}/favorites/">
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
${read("css", "app.css")}
${read("css", "resorts.css")}
${read("sheet", "favorites.css")}
</style>
</head>
<body class="page rs favorites">
  <header class="topbar">
    <a href="/" class="icon-btn" aria-label="All states">${ICON('<path d="M15 18l-6-6 6-6"/>')}</a>
    <div class="topbar-title"><div><h1>Favorites</h1><p class="sub" id="status"></p></div></div>
    <div class="topbar-actions">
      <button class="icon-btn" data-theme-toggle aria-label="Dark mode"></button>
    </div>
  </header>
  <main class="page-main">
    <div id="list" class="rlist"></div>
    <noscript><p class="fav-empty">Favorites are kept on your device, so this page needs JavaScript.</p></noscript>
    <footer class="foot"><div id="legend"></div></footer>
  </main>
<script type="application/json" id="regions">${data}</script>
<script>
${read("sheet", "favorites.js")}</script>
</body>
</html>
`;
}

/** /starred/, the page's first address: forwards to /favorites/ */
export const STARRED_REDIRECT = `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><title>Favorites</title><meta name="robots" content="noindex">
<meta http-equiv="refresh" content="0; url=/favorites/"><link rel="canonical" href="/favorites/"></head>
<body><p><a href="/favorites/">Favorites</a></p></body></html>
`;

/** The home page's star button: opens /favorites/ (us.js fills it in when anything is starred) */
export const STAR_BUTTON = `<a class="look star" href="/favorites/" aria-label="Favorites" title="Favorites"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" aria-hidden="true"><path d="M12 3l2.8 5.7 6.2.9-4.5 4.4 1.1 6.2L12 17.3l-5.6 2.9 1.1-6.2L3 9.6l6.2-.9z"/></svg></a>`;
