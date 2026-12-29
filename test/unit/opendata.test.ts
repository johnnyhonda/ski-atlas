// The open-data reader (core/server/opendata.js): a file in the ingest's format gives back exactly the reply
// Open-Meteo gave (a real one, saved), the checks that send a request to Open-Meteo instead, and the parity
// comparison.
import * as path from "node:path";
import { describe, expect, it } from "vitest";
import { compareReplies, fileVars, modelOf, named, offsetSeconds, regionRunOf, replyFor, unfit } from "../../core/server/opendata.js";
import { REGIONS, fixtures, readGz, useRegion } from "./helpers.ts";

// Open-Meteo's NBM reply for Steamboat to Ski Atlas's own request (forecastQuery('fast')), saved
// 2026-12-27 at about 18:00 in Denver (GMT-7)
const api = readGz(path.join(fixtures, "opendata", "nbm-steamboat-reply.json.gz"));
const VARS = Object.keys(api.hourly).filter(k => k !== "time");
const NOW = Date.parse("2026-12-27T18:30:00-07:00");
const H = 3600;

// The ingest's file for the same run: UTC hours from a day before the reply's first, the variables NBM has
function fileFromReply() {
  const firstUtc = Date.parse(`${api.hourly.time[0]}:00Z`) / 1000 - api.utc_offset_seconds;
  const pad = 24;
  const hourly: Record<string, (number | null)[]> = {};
  const units: Record<string, string> = {};
  for (const v of VARS) {
    if (api.hourly[v].every((x: number | null) => x == null)) continue;
    hourly[v] = [...Array(pad).fill(null), ...api.hourly[v]];
    units[v] = api.hourly_units[v];
  }
  const hours = pad + api.hourly.time.length;
  return {
    latest: { format: 1, model: "ncep_nbm_conus", run: Math.floor(NOW / 1000 / H) * H - 2 * H, files: {} },
    file: { format: 1, model: "ncep_nbm_conus", start: firstUtc - pad * H, hours, units,
      points: { steamboat: { latitude: api.latitude, longitude: api.longitude, hourly } } },
  };
}

describe("open data", () => {
  it("rebuilds Open-Meteo's reply exactly from the ingest's file", () => {
    const { file } = fileFromReply();
    const ours = replyFor(file, "steamboat", { vars: VARS, tz: "America/Denver", elevM: 2663, now: NOW });
    expect({ ...ours, generationtime_ms: 0 }).toEqual({ ...api, generationtime_ms: 0 });
  });

  it("uses one offset for the whole reply, the zone's offset now", () => {
    expect(offsetSeconds("America/Denver", Date.parse("2026-12-27T12:00:00Z"))).toBe(-7 * H);
    expect(offsetSeconds("America/Denver", Date.parse("2026-06-15T12:00:00Z"))).toBe(-6 * H);
    expect(offsetSeconds("America/Los_Angeles", Date.parse("2026-12-27T12:00:00Z"))).toBe(-8 * H);
  });

  it("serves a fresh run, and says why not otherwise", () => {
    const { latest, file } = fileFromReply();
    expect(unfit(latest, file, "steamboat", NOW)).toBeNull();
    expect(unfit(null, file, "steamboat", NOW)).toBe("no run");
    expect(unfit({ ...latest, format: 2 }, file, "steamboat", NOW)).toBe("unknown format");
    expect(unfit({ ...latest, run: latest.run - 6 * H }, file, "steamboat", NOW)).toBe("stale run");
    expect(unfit(latest, file, "alta", NOW)).toBe("point missing");
    expect(unfit(latest, { ...file, start: NOW / 1000 - 24 * H }, "steamboat", NOW)).toBe("window not covered");
    const bad = structuredClone(file);
    bad.points.steamboat.hourly.precipitation = bad.points.steamboat.hourly.precipitation.slice(1);
    expect(unfit(latest, bad, "steamboat", NOW)).toBe("bad values");
  });

  it("compares two replies value for value", () => {
    const same = compareReplies(api, api, VARS);
    expect(same.values).toBeGreaterThan(2000);
    expect(same).toMatchObject({ identical: same.values, nullMismatch: 0, missingHours: 0, worst: [] });
    const off = structuredClone(api);
    off.hourly.temperature_2m[30] += 0.1;
    off.hourly.precipitation[400] = 0.5;
    const c = compareReplies(api, off, VARS);
    expect(c.values - c.identical).toBe(1);
    expect(c.nullMismatch).toBe(1);
    expect(c.worst.map((w: { v: string }) => w.v).sort()).toEqual(["precipitation", "temperature_2m"]);
  });

  it("puts a global model's reply in place of Open-Meteo's columns, and takes it back out", async () => {
    await useRegion(REGIONS[0]);
    const { joinModels } = await import("../../core/forecast/forecast-data.js");
    // the NBM reply stands in for one global model's; Open-Meteo's global reply has <variable>_<model> columns
    const one = structuredClone(api);
    const ours = named(one, "gfs_global");
    expect(Object.keys(ours.hourly)).toContain("temperature_2m_gfs_global");
    expect(ours.hourly_units.temperature_2m_gfs_global).toBe(api.hourly_units.temperature_2m);
    const theirs = named(structuredClone(api), "gfs_global");
    theirs.hourly.temperature_2m_gfs_global = theirs.hourly.temperature_2m_gfs_global.map(() => -99);
    const fast = { reply: api, kind: "fast" };
    const joined = joinModels([fast, { reply: theirs, kind: "global" }, { reply: ours, kind: "global" }]);
    expect(joined.hourly.temperature_2m_gfs_global).toEqual(api.hourly.temperature_2m);
    expect(joined.hourly.temperature_2m_ncep_nbm_conus).toEqual(api.hourly.temperature_2m);
    expect(compareReplies(modelOf(theirs, "gfs_global", VARS), modelOf(ours, "gfs_global", VARS), VARS).identical)
      .toBeLessThan(compareReplies(api, modelOf(ours, "gfs_global", VARS), VARS).identical);
    expect(compareReplies(api, modelOf(ours, "gfs_global", VARS), VARS).identical).toBe(compareReplies(api, api, VARS).values);
  });

  it("allows each global model its own cycle before a run is stale", () => {
    const { latest, file } = fileFromReply();
    const ecmwf = { ...latest, model: "ecmwf_ifs025", run: latest.run - 10 * H };
    expect(unfit(ecmwf, file, "steamboat", NOW)).toBeNull();
    expect(unfit({ ...ecmwf, run: latest.run - 13 * H }, file, "steamboat", NOW)).toBe("stale run");
  });
  it("finds the ensembles' build of the run Open-Meteo serves, newest or listed before it", async () => {
    const run = (h: number) => 1767000000 - (1767000000 % (6 * H)) - h * H;
    const files: Record<string, any> = {
      "m/new/r.json": { format: 1, units: { precipitation: "inch", precipitation_member01: "inch" }, points: {} },
      "m/old/r.json": { format: 1, units: { temperature_2m: "°F" }, points: {} },
    };
    const latest = { format: 1, model: "ncep_gefs025", run: run(0), modified: 2, start: 0, hours: 1, files: { "test/r": "m/new/r.json" },
      previous: [{ run: run(6), modified: 1, start: 0, hours: 1, files: { "test/r": "m/old/r.json" } }] };
    const env = { openData: { json: async (k: string) => (k === "ncep_gefs025/latest.json" ? latest : files[k]) } };
    const now = await regionRunOf(env, "ncep_gefs025", "test/r", run(0));
    expect(now.latest?.run).toBe(run(0));
    expect(fileVars(now.file)).toEqual(["precipitation", "precipitation_member01"]);
    const before = await regionRunOf(env, "ncep_gefs025", "test/r", run(6));
    expect(before.latest).toMatchObject({ format: 1, model: "ncep_gefs025", run: run(6) });
    expect(before.file).toBe(files["m/old/r.json"]);
    expect(await regionRunOf(env, "ncep_gefs025", "test/r", run(12))).toEqual({ latest: null, file: null, newest: run(0) });
  });
});
