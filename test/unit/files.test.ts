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
