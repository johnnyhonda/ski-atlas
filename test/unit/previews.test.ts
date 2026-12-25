// Every page of every region has a link preview of its own (core/build/previews.ts): its own description
// and its own image, img/og-<page>.jpg, which the page's template names.
import * as fs from "node:fs";
import * as path from "node:path";
import { describe, expect, it } from "vitest";
import { pagePreviews } from "../../core/build/previews.ts";
import { coreDir, listRegions } from "../../core/build/site.ts";

describe("each page's link preview", async () => {
  const regions = await listRegions();

  it.each(regions.map(r => [r.id, r] as const))("%s: four pages, each with its own description and image", (_, site) => {
    const center = site.config.atlas.avalancheCenters[site.config.region.avalancheCenters.at(-1)!].name;
    const previews = pagePreviews(site.config.region, center);
    expect(new Set(previews.map(p => p.description)).size).toBe(4);
    for (const p of previews) expect(fs.existsSync(path.join(site.regionDir, "public", "img", `og-${p.page}.jpg`)), `${site.id} img/og-${p.page}.jpg (yarn setup-region)`).toBe(true);
  });

  it("each page's template uses its own description and image", () => {
    for (const page of ["forecast", "resorts", "backcountry", "scorecard"]) {
      const html = fs.readFileSync(path.join(coreDir, "web", "pages", `${page}.html`), "utf8");
      expect(html).toContain(`{{SITE_URL}}/img/og-${page}.jpg`);
      expect(html).toContain(`content="{{DESC_${page.toUpperCase()}}}"`);
      expect(html).not.toContain("{{DESCRIPTION}}");
    }
  });
});
