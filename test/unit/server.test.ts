// The API server (core/server), run for each region against recorded upstream responses, answers every
// route and writes the same nightly records as the original per-region servers did
// (test/fixtures/server/<region>/fixture.json.gz: their upstream calls, store writes and answers).
import { createHash } from "node:crypto";
import * as path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { REGIONS, fixtures, readGz, useRegion } from "./helpers.ts";

interface Fixture {
  clock: number;
  upstream: Record<string, { method: string; url: string; status: number; headers: Record<string, string>; body: string; error?: string; errorName?: string }>;
  nightly: unknown;
  store: Record<string, string>;
  answers: Record<string, { status: number; cacheControl: string | null; body: string }>;
}

// Timestamps of when a record was written differ by milliseconds between runs
const normalize = (v: unknown): unknown => JSON.parse(JSON.stringify(v), (k, x) => ["updated", "checked", "at"].includes(k) ? "<time>" : x);
const parse = (s: string) => { try { return normalize(JSON.parse(s)); } catch { return s; } };

function memoryStore() {
  const data: Record<string, string> = {};
  return {
    data,
    async get(k: string, t?: string) { return k in data ? (t === "json" ? JSON.parse(data[k]) : data[k]) : null; },
    async put(k: string, v: string) { data[k] = String(v); },
    async list({ prefix = "" } = {}) { return { keys: Object.keys(data).filter(n => n.startsWith(prefix)).sort().map(name => ({ name })), list_complete: true }; },
  };
}

afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

describe.each(REGIONS)("server, %s", id => {
  const fx = readGz(path.join(fixtures, "server", id.split("/")[1], "fixture.json.gz")) as Fixture;

  // Requests that carry the time to the second (CAIC's station API) match on the rest of the address
  const mask = (url: string) => url.replace(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z/g, "<t>");
  const loose = new Map(Object.values(fx.upstream).map(e => [`${e.method} ${mask(e.url)}`, e]));

  async function server() {
    vi.useFakeTimers({ toFake: ["Date"], shouldAdvanceTime: true });
    vi.setSystemTime(fx.clock);
    const missing: string[] = [];
    vi.stubGlobal("fetch", async (input: string | Request, init: RequestInit = {}) => {
      const url = String(typeof input === "string" ? input : input.url);
      const method = init.method || (typeof input === "string" ? "GET" : input.method) || "GET";
      const e = fx.upstream[createHash("sha1").update(`${method} ${url}`).digest("hex")] ?? loose.get(`${method} ${mask(url)}`);
      if (!e) { missing.push(`${method} ${url}`); return new Response("not recorded", { status: 504 }); }
      if (e.error) throw new DOMException(e.error, e.errorName);   // failed when recorded (a timeout)
      const empty = e.status === 204 || e.status === 304;
      return new Response(empty ? null : Buffer.from(e.body, "base64"), { status: e.status, headers: e.headers });
    });
    const site = await useRegion(id);
    const mod = await import("../../core/server/index.js");
    const store = memoryStore();
    const env = { store, version: "test1234", readSw: async () => "const CACHE = 'x-atlas-shell-v1';\n" };
    return { ...mod, env, store, missing, site };
  }

  it("writes the same nightly records", async () => {
    const { nightly, env, store, missing } = await server();
    expect(normalize(await nightly(env))).toEqual(normalize(fx.nightly));
    expect(missing).toEqual([]);
    expect(Object.keys(store.data).sort()).toEqual(Object.keys(fx.store).sort());
    for (const k of Object.keys(fx.store)) expect([k, parse(store.data[k])]).toEqual([k, parse(fx.store[k])]);
  });

  it("answers every route as before", async () => {
    const { nightly, handle, env, missing, site } = await server();
    await nightly(env);
    const general = site.config.region.avalancheCenters.at(-1);
    for (const [route, want] of Object.entries(fx.answers)) {
      const res: Response = await handle(new Request(`https://example.test${route}`), env);
      const ct = res.headers.get("content-type") || "";
      const buf = Buffer.from(await res.arrayBuffer());
      let got: unknown = /json|text|javascript/.test(ct) ? parse(buf.toString("utf8")) : `<${buf.length} bytes>`;
      let expected: unknown = parse(want.body);
      // Unified with the region that has two centers: every zone now says which center it's from (the
      // original single-center servers left it out), and the error names the atlas's place
      if (site.config.region.avalancheCenters.length === 1 && got && typeof got === "object") {
        const g = got as { zone?: { center?: string }; features?: { properties: { center?: string } }[] };
        if (g.zone) { expect(g.zone.center).toBe(general); delete g.zone.center; }
        for (const f of g.features || []) { expect(f.properties.center).toBe(general); delete f.properties.center; }
      }
      // Since 2026-12-24 only the region's forecast points are looked up (the originals refused only
      // points outside the state), so made-up coordinates can't each run a lookup
      if (route.includes("lat=45")) { got = (got as { error: string }).error; expected = "Not one of this region's forecast points"; }
      expect([route, res.status, res.headers.get("cache-control")]).toEqual([route, want.status, want.cacheControl]);
      expect([route, got]).toEqual([route, expected]);
    }
    expect(missing).toEqual([]);
  });
});
