// The forecast engine (core/forecast) gives, for each region, exactly what the original per-region
// repos gave on the same inputs: golden outputs made by running their code on recorded model, NWS and
// SNOTEL data (test/fixtures/forecast/<region>/<point>.{input,golden}.json.gz).
import * as fs from "node:fs";
import * as path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { REGIONS, fixtures, readGz, useRegion } from "./helpers.ts";

afterEach(() => { vi.useRealTimers(); });

// Numbers to 12 significant digits: trig and pow can differ in the last bit between platforms (a wind
// direction of 250.55401365452354 on Linux, ...357 on macOS), which isn't a change in the engine
const toDigits = (v: unknown) => JSON.parse(JSON.stringify(v, (_k, x) => typeof x === "number" && !Number.isInteger(x) ? Number(x.toPrecision(12)) : x));

describe.each(REGIONS)("forecast engine, %s", id => {
  const dir = path.join(fixtures, "forecast", id.split("/")[1]);
  const points = fs.readdirSync(dir).filter(f => f.endsWith(".input.json.gz")).map(f => f.replace(".input.json.gz", ""));
  it.each(points)("%s matches the original build()", async point => {
    const { clock, raw } = readGz(path.join(dir, `${point}.input.json.gz`));
    const golden = readGz(path.join(dir, `${point}.golden.json.gz`));
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(clock);
    await useRegion(id);
    const { build } = await import("../../core/forecast/forecast-data.js");
    expect(toDigits(build(raw))).toEqual(toDigits(golden));
  });
});

describe.each(REGIONS)("ski day and periods, %s", id => {
  it("puts the hour ending 6 pm in today's ski day and 6 am in the night before", async () => {
    await useRegion(id);
    const { skiDay, localKey } = await import("../../core/forecast/forecast-data.js");
    // keys are local wall-clock "YYYY-MM-DDTHH:00" in the atlas's time zone
    expect(skiDay("2026-12-23T18:00")).toBe("2026-12-23");
    expect(skiDay("2026-12-23T19:00")).toBe("2026-12-24");
    expect(skiDay("2026-12-24T06:00")).toBe("2026-12-24");
    expect(localKey(new Date("2026-12-24T01:00:00Z")).slice(0, 13)).toBe("2026-12-23T18");
  });
});
