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

  // Since 2026-12-24 the server asks Open-Meteo for its models in two parts (NBM, and the global models
  // less often); the recordings hold the one request for all of them, so each part is cut from it, as
  // Open-Meteo answers (one model's variables without the model's name)
  const ALL_MODELS = "ncep_nbm_conus,ecmwf_ifs025,gfs_global,gem_seamless";
  function modelsPart(url: string) {
    const u = new URL(url);
    const models = u.searchParams.get("models");
    if (!/open-meteo\.com$/.test(u.host) || !models || models === ALL_MODELS || !models.split(",").every(m => ALL_MODELS.split(",").includes(m))) return null;
    u.searchParams.set("models", ALL_MODELS);
    const whole = fx.upstream[createHash("sha1").update(`GET ${u}`).digest("hex")];
    if (!whole || whole.status !== 200) return null;
    const reply = JSON.parse(Buffer.from(whole.body, "base64").toString("utf8"));
    const want = models.split(",");
    const cut = (o: Record<string, unknown>) => Object.fromEntries(Object.entries(o).flatMap(([k, v]) => {
      if (k === "time") return [[k, v]];
      const m = want.find(id => k.endsWith(`_${id}`));
      return m ? [[want.length === 1 ? k.slice(0, -m.length - 1) : k, v]] : [];
    }));
    return new Response(JSON.stringify({ ...reply, hourly: cut(reply.hourly), hourly_units: cut(reply.hourly_units || {}) }), { status: 200, headers: { "content-type": "application/json" } });
  }

  async function server() {
    vi.useFakeTimers({ toFake: ["Date"], shouldAdvanceTime: true });
    vi.setSystemTime(fx.clock);
    const missing: string[] = [];
    vi.stubGlobal("fetch", async (input: string | Request, init: RequestInit = {}) => {
      const url = String(typeof input === "string" ? input : input.url);
      const method = init.method || (typeof input === "string" ? "GET" : input.method) || "GET";
      const e = fx.upstream[createHash("sha1").update(`${method} ${url}`).digest("hex")] ?? loose.get(`${method} ${mask(url)}`);
      const part = !e && method === "GET" && modelsPart(url);
      if (part) return part;
      if (!e) { missing.push(`${method} ${url}`); return new Response("not recorded", { status: 504 }); }
      if (e.error) throw new DOMException(e.error, e.errorName);   // failed when recorded (a timeout)
      const empty = e.status === 204 || e.status === 304;
      return new Response(empty ? null : Buffer.from(e.body, "base64"), { status: e.status, headers: e.headers });
    });
    const site = await useRegion(id);
    const mod = await import("../../core/server/index.js");
    const store = memoryStore();
    // data files kept in memory, as files.js expects them (the widget is made from them)
    const files = new Map<string, { text: string; at: number }>();
    let calls = 0;
    const env = {
      store, version: "test1234", readSw: async () => "const CACHE = 'x-atlas-shell-v1';\n",
      files: { get: async (n: string) => files.get(n) ?? null, put: async (n: string, text: string) => { files.set(n, { text, at: Date.now() }); } },
      claim: async () => true, release: async () => {}, later: async () => {},
      cache: memoryStore(), budget: { spent: async () => calls, spend: async (n: number) => { calls += n; } },
      sources: memoryStore(),
    };
    return { ...mod, env, store, missing, site };
  }

  it("writes the same nightly records", async () => {
    const { nightly, env, store, missing } = await server();
    // since 2026-12-24 the nightly run ends by writing the scorecard file (a data file, not a store record)
    const { scorecard, ...report } = await nightly(env);
    expect(scorecard).toEqual({ kB: expect.any(Number) });
    expect(normalize(report)).toEqual(normalize(fx.nightly));
    expect(missing).toEqual([]);
    expect(Object.keys(store.data).sort()).toEqual(Object.keys(fx.store).sort());
    for (const k of Object.keys(fx.store)) expect([k, parse(store.data[k])]).toEqual([k, parse(fx.store[k])]);
  });

  // What changed on 2026-12-24, closing ways a client could make the Lambda ask the sources or run again:
  // errors and made-up addresses are kept by CloudFront; today's avalanche answers come from the data
  // files; the old /api/caic-zones name is gone; cam times are kept 5 minutes
  const CHANGED: [RegExp, { status?: number; cacheControl: string }][] = [
    [/^\/api\/caic-zones$/, { status: 404, cacheControl: "public, max-age=3600" }],
    [/^\/api\/camtimes\?/, { cacheControl: "public, max-age=300" }],
    [/^\/api\/video\?/, { cacheControl: "public, max-age=3600" }],
    [/^\/api\/avalanche\?lat=45&/, { cacheControl: "public, max-age=86400" }],
    [/^\/photo\//, { cacheControl: "public, max-age=3600" }],
    [/^\/api\/nope$/, { cacheControl: "public, max-age=3600" }],
  ];
  const fromFile = (route: string) => route.startsWith("/api/avalanche?") && !route.includes("lat=45");

  it("answers every route as before", async () => {
    const { nightly, handle, env, missing, site } = await server();
    await nightly(env);
    const general = site.config.region.avalancheCenters.at(-1);
    for (const [route, want] of Object.entries(fx.answers)) {
      const before = missing.length;
      const res: Response = await handle(new Request(`https://example.test${route}`), env);
      // Removed 2026-12-24: the site's copies of Open-Meteo and the NWS for pages (pages now ask those
      // themselves when the site's data file can't be had), so they're no way to spend the site's calls
      if (/^\/api\/(om|nws)\//.test(route)) { expect([route, res.status]).toEqual([route, 404]); continue; }
      // Since 2026-12-24 the widget is made from the primary point's data file and avalanche.json, not
      // its own requests: the same shape, from the file's forecast
      if (route === "/api/widget") {
        const w = JSON.parse(Buffer.from(await res.arrayBuffer()).toString("utf8"));
        expect(w.error).toBeUndefined();
        expect(w.days.length).toBeGreaterThan(5);
        expect(Object.keys(w).sort()).toEqual(Object.keys(JSON.parse(want.body)).sort());
        // making those files asks sources the recording doesn't hold (the file's discussion and SNOTEL
        // range); the files themselves are tested in domain.test.ts and files.test.ts
        missing.splice(before);
        continue;
      }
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
      const changed = CHANGED.find(([re]) => re.test(route))?.[1];
      if (changed?.status) { expect([route, res.status, res.headers.get("cache-control")]).toEqual([route, changed.status, changed.cacheControl]); continue; }
      // the scorecard is a data file since 2026-12-24, kept until just after the next nightly run (at most 25 h)
      if (route === "/api/scorecard") {
        const age = +(res.headers.get("cache-control")?.match(/^public, max-age=(\d+)$/)?.[1] ?? -1);
        expect([route, res.status, age > 0 && age <= 25 * 3600]).toEqual([route, 200, true]);
        delete (got as { at?: string }).at;   // when the file was made, as every data file says
        expect([route, got]).toEqual([route, expected]);
        continue;
      }
      const cacheControl = changed?.cacheControl ?? (fromFile(route) ? "public, max-age=300" : want.cacheControl);
      expect([route, res.status, res.headers.get("cache-control")]).toEqual([route, want.status, cacheControl]);
      expect([route, got]).toEqual([route, expected]);
      // today's avalanche answers come from avalanche.json, made with the sources the recording holds
      if (fromFile(route)) missing.splice(before);
    }
    expect(missing).toEqual([]);
  });
});
