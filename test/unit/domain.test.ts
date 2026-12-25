// The pieces that let any number of regions run on one domain: the viewer-request function's routing
// (which lists no regions), the forecast data file's round trip (compact, then rebase on the page),
// and the checks every atlas and region must pass together.
import * as fs from "node:fs";
import * as path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { HOME, listSites, loadAll } from "../../core/build/site.ts";
import { REGIONS, fixtures, readGz, useRegion } from "./helpers.ts";

afterEach(() => { vi.useRealTimers(); });

describe("viewer-request", () => {
  const src = fs.readFileSync(path.join(import.meta.dirname, "..", "..", "core", "infra", "viewer-request.js"), "utf8");
  const load = (home: string) => new Function(`${src
    .replace("__CANONICAL_HOST__", "skieratlas.com")
    .replace("__REDIRECTS__", JSON.stringify({ "www.skieratlas.com": "", "coloradoskiatlas.com": "/colorado" }))
    .replace("__HOME__", home)
    .replace("__MOVED__", JSON.stringify({ "/utah/cottonwoods": "/utah/central" }))}; return handler;`)() as (e: unknown) => { statusCode?: number; headers?: { location: { value: string } }; uri?: string };
  const at = (handler: ReturnType<typeof load>, host: string, uri: string) => {
    const r = handler({ request: { uri, headers: { host: { value: host } }, querystring: {} } });
    return r.statusCode ? `${r.statusCode} ${r.headers!.location.value}` : r.uri;
  };
  it("serves any atlas and region by path, with no list of them", () => {
    const h = load("");
    expect(at(h, "skieratlas.com", "/")).toBe("/index.html");
    expect(at(h, "skieratlas.com", "/utah")).toBe("301 https://skieratlas.com/utah/");
    expect(at(h, "skieratlas.com", "/utah/wasatch")).toBe("301 https://skieratlas.com/utah/wasatch/");
    expect(at(h, "skieratlas.com", "/utah/wasatch/")).toBe("/utah/wasatch/index.html");
    expect(at(h, "skieratlas.com", "/utah/wasatch/resorts")).toBe("/utah/wasatch/resorts.html");
    expect(at(h, "skieratlas.com", "/utah/wasatch/data/resorts.json")).toBe("/utah/wasatch/data/resorts.json");
    expect(at(h, "skieratlas.com", "/favorites/")).toBe("/favorites/index.html");
  });
  it("folds the API's query parameters into the path, and drops the rest", () => {
    const h = load("");
    const api = (uri: string, qs: Record<string, string>) => {
      const querystring = Object.fromEntries(Object.entries(qs).map(([k, value]) => [k, { value }]));
      const r = h({ request: { uri, headers: { host: { value: "skieratlas.com" } }, querystring } }) as { uri: string; querystring: object };
      return { uri: r.uri, qs: r.querystring };
    };
    const hex = (t: string) => Buffer.from(t, "latin1").toString("hex");
    expect(api("/colorado/central/api/avalanche", { lon: "-106.1", lat: "39.5", x: "random" }))
      .toEqual({ uri: `/colorado/central/api/avalanche/_q${hex("lat=39.5&lon=-106.1")}`, qs: {} });
    expect(api("/utah/north/api/zones", { cachebuster: "1" })).toEqual({ uri: "/utah/north/api/zones", qs: {} });
    expect(api("/utah/north/api/om/forecast", { r: "snowbasin" }).uri).toBe(`/utah/north/api/om/forecast/_q${hex("r=snowbasin")}`);
    // the order and encoding they arrive in don't matter
    expect(api("/colorado/central/api/avalanche", { asOf: "2026-12-25T12%3A00", lat: "39.5" }).uri)
      .toBe(api("/colorado/central/api/avalanche", { lat: "39.5", asOf: "2026-12-25T12:00" }).uri);
  });
  it("drops a slash added to a page's address", () => {
    const h = load("");
    expect(at(h, "skieratlas.com", "/utah/wasatch/resorts/")).toBe("301 https://skieratlas.com/utah/wasatch/resorts");
    const r = h({ request: { uri: "/colorado/central/forecast/", headers: { host: { value: "skieratlas.com" } }, querystring: { r: { value: "vail" } } } });
    expect(`${r.statusCode} ${r.headers!.location.value}`).toBe("301 https://skieratlas.com/colorado/central/forecast?r=vail");
  });
  it("sends / to the only atlas, and other names to the domain", () => {
    const h = load("/colorado");
    expect(at(h, "skieratlas.com", "/")).toBe("302 https://skieratlas.com/colorado/");
    expect(at(h, "www.skieratlas.com", "/colorado/north/")).toBe("301 https://skieratlas.com/colorado/north/");
    expect(at(h, "coloradoskiatlas.com", "/north/resorts")).toBe("301 https://skieratlas.com/colorado/north/resorts");
    expect(at(h, "coloradoskiatlas.com", "/colorado/x")).toBe("301 https://skieratlas.com/colorado/x");
  });
  it("sends a merged region's pages to the region it joined, and retires its offline copy", () => {
    const h = load("");
    expect(at(h, "skieratlas.com", "/utah/cottonwoods")).toBe("302 https://skieratlas.com/utah/central");
    expect(at(h, "skieratlas.com", "/utah/cottonwoods/")).toBe("302 https://skieratlas.com/utah/central/");
    expect(at(h, "skieratlas.com", "/utah/cottonwoods/resorts")).toBe("302 https://skieratlas.com/utah/central/resorts");
    expect(at(h, "skieratlas.com", "/utah/cottonwoods/sw.js")).toBe("/retired-sw.js");
    expect(at(h, "skieratlas.com", "/utah/cottonwoodsx/")).toBe("/utah/cottonwoodsx/index.html");
    expect(at(h, "skieratlas.com", "/utah/central/")).toBe("/utah/central/index.html");
  });
  it("never redirects off the site (a path like //example.com)", () => {
    const h = load("");
    // with a dot it's a file request (a 404 from the bucket), not a redirect
    expect(at(h, "skieratlas.com", "//example.com")).toBe("//example.com");
    expect(at(h, "skieratlas.com", "//example%2Ecom")).toBe("301 https://skieratlas.com//example%2Ecom/");
  });
});

describe.each(REGIONS)("forecast data file, %s", id => {
  const dir = path.join(fixtures, "forecast", id.split("/")[1]);
  const points = fs.readdirSync(dir).filter(f => f.endsWith(".input.json.gz")).map(f => f.replace(".input.json.gz", ""));
  it.each(points)("%s: what the page rebuilds from the file matches build()", async point => {
    const { clock, raw } = readGz(path.join(dir, `${point}.input.json.gz`));
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(clock);
    await useRegion(id);
    const { build, compact } = await import("../../core/forecast/forecast-data.js");
    type Built = { nowKey: string; today: string; skiToday: string; memberCount: number; hours: { snow: number | null; tempF: number | null }[];
      days: { date: string; snow: number | null; water: number | null }[]; periods: { key: string }[] };
    const b: Built = build(raw);
    const r: Built = build({ data: { built: JSON.parse(JSON.stringify(compact(b, raw.data.det.timezone))) } });
    for (const k of ["nowKey", "today", "skiToday", "memberCount"] as const) expect(r[k]).toEqual(b[k]);
    expect(r.hours.length).toBe(b.hours.length);
    expect(r.days.map(d => d.date)).toEqual(b.days.map(d => d.date));
    expect(r.periods.map(p => p.key)).toEqual(b.periods.map(p => p.key));
    // within the file's rounding: snow and water to 0.001", temperatures to 0.1°F
    b.days.forEach((d, i) => { expect(r.days[i].snow ?? 0).toBeCloseTo(d.snow ?? 0, 2); expect(r.days[i].water ?? 0).toBeCloseTo(d.water ?? 0, 2); });
    b.hours.forEach((h, i) => { expect(r.hours[i].snow ?? 0).toBeCloseTo(h.snow ?? 0, 2); expect(Math.abs((r.hours[i].tempF ?? 0) - (h.tempF ?? 0))).toBeLessThanOrEqual(0.051); });
  });
});

describe("the domain's atlases and regions", () => {
  it("load and check as a whole: unique cache prefixes, sourced points, calibrations", async () => {
    const { atlases } = await loadAll();
    expect(atlases.length).toBeGreaterThan(0);
    const sites = await listSites();
    expect(sites[0]).toBe(HOME);
    expect(sites).toEqual(expect.arrayContaining([...REGIONS]));
  });
});
