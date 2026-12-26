// The version line at the foot of the home page (core/build/version.ts, home.ts): from a release's
// SITE_VERSION, else git; a release links to its notes, anything else says it's a build
import { afterEach, describe, expect, it } from "vitest";
import { homeHtml } from "../../core/build/home.ts";
import { loadSite } from "../../core/build/site.ts";
import { buildVersion } from "../../core/build/version.ts";

const saved = process.env.SITE_VERSION;
afterEach(() => { if (saved === undefined) delete process.env.SITE_VERSION; else process.env.SITE_VERSION = saved; });

describe("build version", () => {
  it("takes a release's tag from SITE_VERSION", () => {
    process.env.SITE_VERSION = "v1.4.0";
    expect(buildVersion()).toEqual({ version: "v1.4.0", release: true });
    process.env.SITE_VERSION = "v1.5.0-beta.2";
    expect(buildVersion().release).toBe(true);
  });

  it("calls a build between releases a build", () => {
    process.env.SITE_VERSION = "v1.4.0-3-gabc1234-dirty";
    expect(buildVersion().release).toBe(false);
    delete process.env.SITE_VERSION;
    expect(buildVersion().version).not.toBe("");
  });

  it("links a release to its notes at the foot of the home page", async () => {
    const site = await loadSite("home");
    if (site.kind !== "home") throw new Error("home is not the home page");
    process.env.SITE_VERSION = "v1.4.0";
    expect(homeHtml(site)).toContain(`<footer class="sheet-foot"><a href="${site.domain.repo}/releases/tag/v1.4.0">v1.4.0</a></footer>`);
    process.env.SITE_VERSION = "abc1234";
    expect(homeHtml(site)).toContain("Build abc1234");
  });
});
