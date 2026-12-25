// /favorites/ (core/build/favorites.ts): every region, under the storage prefix its Snowfall page keeps stars
// at, each with a cards.js entry in its build; the home page's star button opens it.
import * as fs from "node:fs";
import * as path from "node:path";
import { describe, expect, it } from "vitest";
import { favoritesHtml, favoritesRegions } from "../../core/build/favorites.ts";
import { homeHtml } from "../../core/build/home.ts";
import { type HomeSite, HOME, coreDir, listRegions, loadSite } from "../../core/build/site.ts";

describe("the Favorites page", async () => {
  const home = await loadSite(HOME) as HomeSite;
  const regions = await listRegions();

  it("knows every region, under the prefix its stars are kept at and the address its cards.js is at", () => {
    const known = favoritesRegions(home);
    expect(known.map(r => r.key).sort()).toEqual(regions.map(r => r.config.region.cachePrefix).sort());
    for (const r of known) expect(regions.some(s => `${s.config.path}/` === r.path), r.path).toBe(true);
  });

  it("is opened by the home page's star button, and carries its data where </script> can't end it", () => {
    expect(homeHtml(home)).toContain('<a class="look star" href="/favorites/"');
    const html = favoritesHtml(home);
    const start = html.indexOf('id="regions">') + 13;
    expect(JSON.parse(html.slice(start, html.indexOf("</script>", start))).length).toBe(regions.length);
  });

  it("each region's build makes cards.js, which draws its cards with its own settings", () => {
    const build = fs.readFileSync(path.join(coreDir, "build", "build.ts"), "utf8");
    expect(build).toContain('cards: path.join(coreDir, "web", "src", "entries", "cards.js")');
    expect(fs.readFileSync(path.join(coreDir, "web", "src", "entries", "cards.js"), "utf8")).toMatch(/export async function mount/);
  });
});
