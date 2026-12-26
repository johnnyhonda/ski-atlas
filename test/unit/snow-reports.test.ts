// Resort snow reports (core/server/snow-reports): every resort has a source or a stated reason for none,
// a reading that isn't a plausible 24 h snowfall is refused, and the cards show a report only while it's
// recent (rcard.js reportOf).
import * as fs from "node:fs";
import * as path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { listRegions } from "../../core/build/site.ts";
import { REPORTS, readReport } from "../../core/server/snow-reports/index.js";
import { cscusaReport, skiUtahReport, snoCountryReport } from "../../core/server/snow-reports/associations.js";
import { useRegion } from "./helpers.ts";

afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

describe("snow report sources", () => {
  it("cover every resort (passes have none), each with its page, address and terms", async () => {
    for (const site of await listRegions()) {
      const resorts = JSON.parse(fs.readFileSync(path.join(site.regionDir, "public", "data", "resorts.json"), "utf8")).resorts;
      for (const r of resorts) {
        if (r.kind === "pass") { expect(REPORTS[r.id], r.id).toBeUndefined(); continue; }
        expect(r.id in REPORTS, `${site.id}: ${r.id} has no entry in core/server/snow-reports`).toBe(true);
        const src = REPORTS[r.id];
        if (src === null) continue;
        expect(src.page, r.id).toMatch(/^https:\/\//);
        if (!src.url) { expect(src.parse, `${r.id}: a link-only entry has no parser`).toBeUndefined(); continue; }
        expect(src.url, r.id).toMatch(/^https:\/\//);
        expect(src.terms, r.id).toBeTruthy();
        expect(typeof src.parse, r.id).toBe("function");
      }
    }
  });

  it("give each region's cards its resorts' report links", async () => {
    for (const site of await listRegions()) {
      for (const [id, link] of Object.entries(site.config.reportLinks)) {
        expect(link.page, id).toBe(REPORTS[id]!.page);
        expect(["Snow report", "Conditions", "Resort site"], id).toContain(link.label);
      }
    }
  });

  it("refuse a reading that isn't a 24 h snowfall, and a failed request", async () => {
    const id = "test-resort";
    REPORTS[id] = { page: "https://example.org/", url: "https://example.org/report", terms: "test", parse: () => ({ in24: 0 }) };
    vi.stubGlobal("fetch", async () => new Response("x"));
    try {
      REPORTS[id]!.parse = () => ({ in24: 140 });
      await expect(readReport(id, {})).rejects.toThrow(/unreadable/);
      REPORTS[id]!.parse = () => ({ in24: Number.NaN });
      await expect(readReport(id, {})).rejects.toThrow(/unreadable/);
      REPORTS[id]!.parse = () => ({ in24: 3.3, at: "2026-12-26T06:00:00-07:00" });
      expect(await readReport(id, {})).toMatchObject({ in24: 3.5, label: "24 hr", at: "2026-12-26T06:00:00-07:00" });
      // a source's text is kept a few minutes (several resorts share one), so the refusal is another address
      REPORTS[id]!.url = "https://example.org/refused";
      vi.stubGlobal("fetch", async () => new Response("no", { status: 403 }));
      await expect(readReport(id, {})).rejects.toThrow(/403/);
    } finally { delete REPORTS[id]; }
  });
});

describe("state associations' reports", () => {
  it("read one member's 24 hour total and update time, and refuse a member that isn't there", () => {
    const feed = JSON.stringify({ open_resorts: [{ resort: { resort_title: "Steamboat" }, snow_report: { snow_total_24_hour: 3, updated: "2026-12-26T05:37:59.722785-07:00" } }], closed_resorts: [{ resort: { resort_title: "Silverton" }, snow_report: {} }] });
    expect(cscusaReport(feed, "Steamboat")).toEqual({ in24: 3, label: "24 hr", at: "2026-12-26T05:37:59.722-07:00" });
    expect(() => cscusaReport(feed, "Silverton")).toThrow(/no 24 hour total/);
    expect(() => cscusaReport(feed, "Vail")).toThrow(/not in/);
    const page = `<div class="snowreport-item "> <h4 class="snowreport-title"> <a href="#"> <span>Alta Ski Area</span> </a> </h4>
      <div class="update"> Updated <span x-text="data">2026-12-26 12:54:07.352000+00:00</span> at </div>
      <dt class="snowreport-forecast-title">24 hours</dt> <dd class="snowreport-forecast-value">4&rdquo;</dd> </div>`;
    expect(skiUtahReport(page, "Alta Ski Area")).toEqual({ in24: 4, label: "24 hr", at: "2026-12-26T12:54:07.352Z" });
    expect(() => skiUtahReport(page, "Brighton")).toThrow(/not in/);
    expect(() => skiUtahReport(page.replace("24 hours", "48 hours"), "Alta Ski Area")).toThrow(/no 24 hours/);
    const list = (amount: string, period: string) => JSON.stringify({ snowreport: `<a class="resort__link" href="#"> <h2>Snowy Range Ski Area</h2> </a>
      <div class="snowfall"><div class="snowfall__amount">${amount}"</div> <div class="snowfall__timeframe">${period}</div></div>` });
    expect(snoCountryReport(list("3", "24 hours"), "Snowy Range Ski Area")).toEqual({ in24: 3, label: "24 hr", at: null });
    // a week's total is not a 24 hour total (nor 0 in the last 24): no reading, the card shows its link
    expect(() => snoCountryReport(list("6", "past 7 days"), "Snowy Range Ski Area")).toThrow(/not 24 hours/);
    expect(() => snoCountryReport(list("3", "24 hours"), "Big Sky Resort")).toThrow(/not in/);
  });
});

describe("the card's report pill", () => {
  it("shows today's report, names an older day, and drops one more than two days old", async () => {
    await useRegion("colorado/north");
    const { reportOf, reportPill } = await import("../../core/web/src/report.js");
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-26T16:00:00Z"));   // 9 am in Denver
    const tz = "America/Denver";
    const of = (reported: object) => reportOf({ raw: { data: { reported } } }, tz);
    const today = of({ in24: 6, label: "24 hr", at: "2026-12-26T06:15:00-07:00", page: "https://x" });
    expect(today).toMatchObject({ in24: 6, days: 0, day: "", time: "6:15 AM" });
    expect(reportPill(today)).toContain('6" reported · 24 hr ↗<');
    expect(reportPill(of({ in24: 2, label: "overnight", at: "2026-12-25" }))).toContain("· Dec 25");
    expect(of({ in24: 2, at: "2026-12-23" })).toBeNull();
    expect(of({ in24: 0, seen: "2026-12-26T15:00:00Z" })).toMatchObject({ in24: 0, days: 0 });
    expect(of({ in24: null })).toBeNull();
    expect(reportOf(undefined, tz)).toBeNull();
    expect(of({ in24: 1, at: "2026-12-26T12:00:00Z", via: { name: "Ski Utah", page: "https://u" } })!.note).toContain("(via Ski Utah)");
    // the pill opens the report it came from; without a reading, the resort's report page
    expect(reportPill(today)).toMatch(/^<a href="https:\/\/x" target="_blank"/);
    expect(reportPill(null, { page: "https://y", label: "Snow report" })).toMatch(/^<a href="https:\/\/y"[^>]*class="pill rep link"[^>]*>Snow report ↗<\/a>$/);
    expect(reportPill(null, undefined)).toBe("");
  });
});
