// A point ships before its calibration lands: `yarn check` warns instead of refusing, the build lists it in
// the site's config (uncalibrated), and its forecast is the raw model blend, labelled, until a rebuild with
// its data/<id>_calibration.json switches it over.
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { listRegions, loadAll, uncalibratedPoints } from "../../core/build/site.ts";
import { REGIONS, fixtures, readGz, useRegion } from "./helpers.ts";

afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

describe("points without a calibration", () => {
  it("are found by their missing data/<id>_calibration.json", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "uncal-"));
    fs.writeFileSync(path.join(dir, "a_calibration.json"), "{}");
    expect(uncalibratedPoints(dir, [{ id: "a" }, { id: "b" }, { id: "c" }])).toEqual(["b", "c"]);
    fs.rmSync(dir, { recursive: true });
  });

  it("are warnings, not errors, and each region's config lists its own", async () => {
    const { warnings } = await loadAll();
    for (const site of await listRegions()) {
      const data = path.join(site.regionDir, "public", "data");
      const resorts = JSON.parse(fs.readFileSync(path.join(data, "resorts.json"), "utf8")).resorts;
      expect(site.config.uncalibrated).toEqual(uncalibratedPoints(data, resorts));
      for (const p of site.config.uncalibrated) expect(warnings.some(w => w.startsWith(`${site.id}: ${p} `))).toBe(true);
    }
  });

  it("get the raw model blend: the same inputs, no calibration applied", async () => {
    const id = REGIONS[0];
    const dir = path.join(fixtures, "forecast", id.split("/")[1]);
    const point = fs.readdirSync(dir).find(f => f.endsWith(".input.json.gz"))!.replace(".input.json.gz", "");
    const { clock, raw } = readGz(path.join(dir, `${point}.input.json.gz`));
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(clock);
    await useRegion(id);
    const { build } = await import("../../core/forecast/forecast-data.js");
    const withCal = build(raw), without = build({ ...raw, data: { ...raw.data, calib: null } });
    expect(raw.data.calib).toBeTruthy();
    expect(without.calib).toBeNull();
    expect(without.days.map((d: { date: string }) => d.date)).toEqual(withCal.days.map((d: { date: string }) => d.date));
    // the calibration does change the numbers, so the label means something
    expect(JSON.stringify(without.days)).not.toEqual(JSON.stringify(withCal.days));
  });

  it("aren't asked for a calibration file, and its absence isn't an error", async () => {
    const site = await useRegion(REGIONS[0]);
    const data = path.join(site.regionDir, "public", "data");
    const resorts = JSON.parse(fs.readFileSync(path.join(data, "resorts.json"), "utf8"));
    const point = resorts.resorts.at(-1).id;
    (globalThis as any).__SITE__ = { ...site.config, uncalibrated: [point] };
    const asked: string[] = [];
    vi.stubGlobal("fetch", async (url: string) => {
      asked.push(String(url));
      return String(url) === "data/resorts.json" ? new Response(JSON.stringify(resorts), { status: 200 }) : new Response("down", { status: 503 });
    });
    const { calibrated, fetchAll } = await import("../../core/forecast/forecast-data.js");
    expect(calibrated(point)).toBe(false);
    expect(calibrated(site.config.region.forecast.primary)).toBe(point !== site.config.region.forecast.primary);
    const res = await fetchAll(true, point);
    expect(asked.filter(u => u.includes("_calibration.json"))).toEqual([]);
    expect(res.data.calib).toBeNull();
    expect(res.errors.calib).toBeUndefined();
    expect(res.errors.det).toBeTruthy();   // everything else was down, and says so
  });
});
