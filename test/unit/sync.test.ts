// The headers a site's files go up with (core/infra/sync.ts): matched by folder anywhere in the key,
// since every file but the home page's carries its site's path
import { describe, expect, it } from "vitest";
import { cacheControl } from "../../core/infra/sync.ts";

describe("cacheControl", () => {
  it("keeps hashed assets a year, in every site", () => {
    for (const key of ["assets/home-abc.js", "colorado/assets/x.css", "colorado/central/assets/app-DLRA4ko0.css"]) {
      expect(cacheControl(key)).toBe("public, max-age=31536000, immutable");
    }
  });
  it("keeps images and logos a day in browsers, terrain tiles a week", () => {
    expect(cacheControl("colorado/central/logos/vail.png")).toBe("public, max-age=86400, s-maxage=31536000");
    expect(cacheControl("img/og.jpg")).toBe("public, max-age=86400, s-maxage=31536000");
    expect(cacheControl("utah/north/img/relief-paper/3.jpg")).toBe("public, max-age=86400, s-maxage=31536000");
    expect(cacheControl("wyoming/west/tiles/12/1/2.png")).toBe("public, max-age=604800");
  });
  it("has browsers check pages and data each time", () => {
    for (const key of ["index.html", "colorado/central/resorts.html", "colorado/central/data/nhd_streams.geojson", "utah/north/cards.js", "favorites/index.html"]) {
      expect(cacheControl(key)).toBe("public, max-age=0, must-revalidate, s-maxage=31536000");
    }
  });
  it("has browsers check the service worker each time, so a deploy shows at once", () => {
    expect(cacheControl("colorado/central/sw.js")).toBe("public, max-age=0, must-revalidate, s-maxage=31536000");
  });
  it("matches whole folder names only", () => {
    expect(cacheControl("colorado/central/myassets/x.js")).toBe("public, max-age=0, must-revalidate, s-maxage=31536000");
  });
});
