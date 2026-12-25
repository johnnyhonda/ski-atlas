// The on-demand data files (core/server/files.js): a file is remade only when someone asks after it has
// expired, once however many ask at the same moment, and never past the daily Open-Meteo ceiling.
import { beforeEach, describe, expect, it } from "vitest";
import { useRegion } from "./helpers.ts";

const H = 3600e3;
type Stored = { text: string; at: number };
function fakeEnv() {
  const files = new Map<string, Stored>(), claims = new Map<string, number>(), later: string[] = [];
  let calls = 0;
  return {
    asked: later,
    files: { get: async (n: string) => files.get(n) ?? null, put: async (n: string, text: string) => { files.set(n, { text, at: Date.now() }); } },
    release: async (n: string) => { claims.delete(n); },
    claim: async (n: string, s: number) => { if ((claims.get(n) ?? 0) > Date.now()) return false; claims.set(n, Date.now() + s * 1000); return true; },
    async later(n: string) { later.push(n); },
    budget: { spent: async () => calls, spend: async (n: number) => { calls += n; } },
    set: (n: string, ageH: number) => files.set(n, { text: JSON.stringify({ n, ageH }), at: Date.now() - ageH * H }),
  };
}

describe("on-demand files", () => {
  let files: typeof import("../../core/server/files.js");
  let made = 0;
  const specs = () => new Map([
    ["pt", { hours: 1, openMeteo: 10, make: async () => { made++; return { made }; } }],
  ]);
  beforeEach(async () => { await useRegion("colorado/north"); files = await import("../../core/server/files.js"); made = 0; });

  it("serves a fresh file as stored, with the time it has left", async () => {
    const env = fakeEnv(); env.set("pt", 0.5);
    const r = await files.serveFile(env, specs(), "pt");
    expect(made).toBe(0);
    expect(+r.headers.get("cache-control")!.match(/max-age=(\d+)/)![1]).toBeGreaterThan(1700);
  });
  it("serves an expired file at once and remakes it in the background, once", async () => {
    const env = fakeEnv(); env.set("pt", 2);
    const [a, b] = await Promise.all([files.serveFile(env, specs(), "pt"), files.serveFile(env, specs(), "pt")]);
    expect(JSON.parse(await a.text()).ageH).toBe(2);
    expect(JSON.parse(await b.text()).ageH).toBe(2);
    expect(env.asked).toEqual(["pt"]);
    expect(made).toBe(0);
  });
  it("makes a missing file while the visitor waits", async () => {
    const env = fakeEnv();
    const r = await files.serveFile(env, specs(), "pt");
    expect(JSON.parse(await r.text()).made).toBe(1);
    await files.serveFile(env, specs(), "pt");
    expect(made).toBe(1);
  });
  it("stops at the daily Open-Meteo ceiling", async () => {
    const env = fakeEnv(); await env.budget.spend(7995);
    expect(await files.refreshFile(env, specs(), "pt")).toEqual({ skipped: "budget" });
    expect(made).toBe(0);
  });
  it("answers an unknown name with a 404", async () => {
    expect((await files.serveFile(fakeEnv(), specs(), "nope")).status).toBe(404);
  });
});

describe("a file that says when it expires", () => {
  let files: typeof import("../../core/server/files.js");
  beforeEach(async () => { await useRegion("colorado/north"); files = await import("../../core/server/files.js"); });
  // an avalanche file made 2 h ago whose forecast ended 1 h ago: expired, though its lifetime is 3 h
  it("expires at the time its body gives, before its lifetime", async () => {
    const env = fakeEnv();
    let made = 0;
    const spec = new Map([["avy", { hours: 3, until: (b: { ends: number }) => b.ends, make: async () => ({ made: ++made, ends: Date.now() + 0.5 * H }) }]]);
    env.files.put("avy", JSON.stringify({ ends: Date.now() + H }));
    const fresh = await files.serveFile(env, spec, "avy");
    expect(made).toBe(0);
    expect(+fresh.headers.get("cache-control")!.match(/max-age=(\d+)/)![1]).toBeLessThanOrEqual(3600);
    env.files.put("avy", JSON.stringify({ ends: Date.now() - 1 }));
    await files.serveFile(env, spec, "avy");
    expect(env.asked).toEqual(["avy"]);   // expired: remade in the background
    const r = await files.refreshFile(env, spec, "avy", { claimed: true });
    expect(JSON.parse(r.text!).made).toBe(1);
  });
});

// points.json is built from the points' own files (freshText): fresh ones as stored, expired ones made first
describe("a file built from other files", () => {
  let files: typeof import("../../core/server/files.js");
  beforeEach(async () => { await useRegion("colorado/north"); files = await import("../../core/server/files.js"); });
  it("takes a fresh file as stored and makes an expired or missing one", async () => {
    const env = fakeEnv(); env.set("a", 0.5); env.set("b", 2);
    let made = 0;
    const spec = { hours: 1, make: async () => ({ made: ++made }) };
    const specs = new Map([["a", spec], ["b", spec], ["c", spec]]);
    expect(JSON.parse((await files.freshText(env, specs, "a"))!).ageH).toBe(0.5);
    expect(JSON.parse((await files.freshText(env, specs, "b"))!).made).toBe(1);
    expect(JSON.parse((await files.freshText(env, specs, "c"))!).made).toBe(2);
  });
  it("falls back to the stored copy when one can't be made", async () => {
    const env = fakeEnv(); env.set("a", 2);
    const specs = new Map([["a", { hours: 1, make: async () => { throw new Error("down"); } }]]);
    expect(JSON.parse((await files.freshText(env, specs, "a"))!).ageH).toBe(2);
    expect(await files.freshText(fakeEnv(), specs, "a")).toBeNull();
  });
});
