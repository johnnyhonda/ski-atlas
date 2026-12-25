// A state's map sheet (core/build/landing.ts): a cropped map leaves out the points past its edges, and a
// region it cuts off (landing.inset: Utah's south) is drawn whole in an inset that links to it.
import { describe, expect, it } from "vitest";
import { landingHtml } from "../../core/build/landing.ts";
import { type LandingSite, loadSite } from "../../core/build/site.ts";

const dotsIn = (html: string) => (html.match(/<i style="left:/g) || []).length;

describe("Utah's state sheet", async () => {
  const site = await loadSite("utah") as LandingSite;
  const html = landingHtml(site);
  const inset = html.slice(html.indexOf('<a class="inset"'));

  it("draws the south region whole in an inset that links to it, with its three points", () => {
    expect(inset).toMatch(/^<a class="inset" data-r="south" href="south\/"/);
    expect(inset).toContain('src="img/utah-south-inset.webp"');
    expect(dotsIn(inset)).toBe(3);
  });

  it("leaves the points below the map's edge off the main map", () => {
    const main = html.slice(0, html.indexOf('<a class="inset"'));
    expect(main).not.toMatch(/title="(Brian Head|Skyline|La Sal Mountains)"/);
    expect(dotsIn(main)).toBe(17);   // north 7, central 10
  });

  it("keeps the Wasatch and the Uintas in view on phones (keepInView), and links the inset's hover to its region", () => {
    expect(html).toMatch(/<body class="sheet state keep"/);
    expect(html).toContain('.map:has(.inset:focus-visible) .regions a[data-r="south"] path');
    // hover lights only with a pointer: on phones a tapped cartouche kept its region lit on coming back
    const hover = html.slice(html.indexOf("@media (hover: hover) {\n.map"));
    expect(hover).toContain('.map:has(.inset:hover) .regions a[data-r="south"] path');
    expect(html.slice(0, html.indexOf("@media (hover: hover) {\n.map"))).not.toMatch(/\.map:has\([^)]*:hover/);
  });
});
