// /starred/ (core/build/starred.ts): every region's points, under the storage prefix its Snowfall page keeps
// stars at, and the home page's star button opens it.
import { describe, expect, it } from "vitest";
import { homeHtml } from "../../core/build/home.ts";
import { type HomeSite, HOME, listRegions, loadSite } from "../../core/build/site.ts";
import { starredHtml, starredRegions } from "../../core/build/starred.ts";

describe("the starred page", async () => {
  const home = await loadSite(HOME) as HomeSite;
  const regions = await listRegions();

  it("knows every region's points, under the prefix its stars are kept at", () => {
    const known = starredRegions(home);
    expect(known.map(r => r.key).sort()).toEqual(regions.map(r => r.config.region.cachePrefix).sort());
    for (const r of known) {
      expect(r.points.length).toBeGreaterThan(0);
      expect(r.path).toMatch(/^\/[a-z-]+\/[a-z-]+\/$/);
    }
  });

  it("is linked from the home page's star button, and carries its data where </script> can't end it", () => {
    expect(homeHtml(home)).toContain('<a class="look star" href="/starred/"');
    const html = starredHtml(home);
    const json = html.slice(html.indexOf('id="regions">') + 13, html.indexOf("</script>", html.indexOf('id="regions">')));
    expect(JSON.parse(json).length).toBe(regions.length);
  });
});
