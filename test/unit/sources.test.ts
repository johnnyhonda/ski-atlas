// The shared source cache (core/server/sources.js), and the two-part model request it serves
// (forecast-data.js joinModels): a source is asked once per lifetime however many files want it, an old
// copy stands in when it fails, and the parts join into what one request for every model gives.
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fixtures, readGz, useRegion } from "./helpers.ts";

const H = 3600e3;
function memoryStore() {
  const data: Record<string, string> = {};
  return { data, async get(k: string, t?: string) { return k in data ? (t === "json" ? JSON.parse(data[k]) : data[k]) : null; }, async put(k: string, v: string) { data[k] = String(v); } };
}
function fakeEnv() {
  let calls = 0;
  return { sources: memoryStore(), budget: { spent: async () => calls, spend: async (n: number) => { calls += n; } }, calls: () => calls };
}
let n = 0;
const key = () => `test:${process.hrtime.bigint()}:${n++}`;

describe("sources", () => {
  let source: typeof import("../../core/server/sources.js").source;
  beforeEach(async () => { await useRegion("colorado/north"); ({ source } = await import("../../core/server/sources.js")); vi.useFakeTimers({ toFake: ["Date"], shouldAdvanceTime: true }); });
  afterEach(() => vi.useRealTimers());

  it("asks once for callers at the same moment, and not again within its lifetime", async () => {
    const env = fakeEnv(), k = key();
    let asked = 0;
    const ask = () => source(env, k, { hours: 1, weight: 2 }, async () => { asked++; await new Promise(r => setTimeout(r, 20)); return { v: asked }; });
    const [a, b] = await Promise.all([ask(), ask()]);
    expect([a, b, asked]).toEqual([{ v: 1 }, { v: 1 }, 1]);
    vi.setSystemTime(Date.now() + 0.5 * H);
    expect(await ask()).toEqual({ v: 1 });
    expect(env.calls()).toBe(2);   // its weight, counted once
    vi.setSystemTime(Date.now() + 0.6 * H);
    expect(await ask()).toEqual({ v: 2 });
  });
  it("uses a copy another instance stored", async () => {
    const env = fakeEnv(), k = key();
    await env.sources.put(k, JSON.stringify({ at: Date.now() - 0.2 * H, data: "stored" }));
    expect(await source(env, k, { hours: 1 }, async () => "asked")).toBe("stored");
  });
  it("stands in an old copy for a failed request, up to keepH", async () => {
    const env = fakeEnv(), k = key();
    await env.sources.put(k, JSON.stringify({ at: Date.now() - 2 * H, data: "old" }));
    const fail = async () => { throw new Error("down"); };
    expect(await source(env, k, { hours: 1, keepH: 3 }, fail)).toBe("old");
    vi.setSystemTime(Date.now() + 1.5 * H);
    await expect(source(env, k, { hours: 1, keepH: 3 }, fail)).rejects.toThrow("down");
  });
});

describe("models in two parts", () => {
  it("join into what one request for every model gives", async () => {
    await useRegion("colorado/north");
    const { joinModels, MODELS } = await import("../../core/forecast/forecast-data.js");
    const fx = readGz(path.join(fixtures, "server", "north", "fixture.json.gz")) as { upstream: Record<string, { url: string; status: number; body: string }> };
    const all = MODELS.map(m => m.id).join(",");
    // the recorded forecast-file request: every model, from the day before
    const rec = Object.values(fx.upstream).find(e => { const q = new URL(e.url).searchParams; return e.status === 200 && q.get("models") === all && q.get("past_days") === "1"; });
    expect(rec).toBeTruthy();
    const whole = JSON.parse(Buffer.from(rec!.body, "base64").toString("utf8"));
    // as Open-Meteo answers each part: one model's variables without its name
    const part = (kind: "fast" | "global", shift = 0) => {
      const ids = MODELS.filter(m => kind === "fast" ? m.fast : !m.fast).map(m => m.id);
      const cut = (o: Record<string, unknown[] | string>) => Object.fromEntries(Object.entries(o).flatMap(([k, v]) => {
        if (k === "time") return [[k, Array.isArray(v) ? v.slice(shift) : v]];
        const id = ids.find(i => k.endsWith(`_${i}`));
        return id ? [[ids.length === 1 ? k.slice(0, -id.length - 1) : k, Array.isArray(v) ? v.slice(shift) : v]] : [];
      }));
      return { kind, reply: { ...whole, hourly: cut(whole.hourly), hourly_units: cut(whole.hourly_units) } };
    };
    const joined = joinModels([part("fast"), part("global")]);
    expect(joined.hourly).toEqual(whole.hourly);
    expect(joined.hourly_units).toEqual(whole.hourly_units);
    // asked hours apart, the global part starting later: matched by hour, missing hours empty
    const late = joinModels([part("fast"), part("global", 24)]);
    const k = `temperature_2m_${MODELS.find(m => !m.fast)!.id}`;
    expect(late.hourly[k].slice(0, 24).every((v: unknown) => v === null)).toBe(true);
    expect(late.hourly[k].slice(24)).toEqual(whole.hourly[k].slice(24));
  });
});
