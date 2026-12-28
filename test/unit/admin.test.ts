// The usage page's visitor count and open-data sums (core/infra/admin.mjs), and the budget ladder's steps
// (core/infra/common.ts)
import { describe, expect, it } from "vitest";
import { VISITORS_NAMESPACE, addFallbacks, addParity, countVisit, sumBy, weekOf } from "../../core/infra/admin.mjs";
import { budgetName, budgetSteps } from "../../core/infra/common.ts";

describe("visitor count", () => {
  it("writes one embedded-metric line with the flags given", () => {
    let out = "";
    const res = countVisit("dm", (s: string) => { out += s; return true; });
    expect(res.statusCode).toBe(204);
    expect(out.endsWith("\n")).toBe(true);
    const line = JSON.parse(out);
    expect(line._aws.CloudWatchMetrics[0].Namespace).toBe(VISITORS_NAMESPACE);
    expect(line._aws.CloudWatchMetrics[0].Metrics.map((m: { Name: string }) => m.Name)).toEqual(["Daily", "Weekly", "Monthly"]);
    expect([line.Daily, line.Weekly, line.Monthly]).toEqual([1, 0, 1]);
  });

  it("finds a day's Monday, across a month and a year", () => {
    expect(weekOf("2026-12-26")).toBe("2026-12-21");   // Saturday
    expect(weekOf("2026-12-21")).toBe("2026-12-21");   // Monday
    expect(weekOf("2026-12-27")).toBe("2026-12-21");   // Sunday ends the week
    expect(weekOf("2027-01-01")).toBe("2026-12-28");
  });

  it("adds daily sums up per week and month", () => {
    const days = [
      { day: "2026-12-27", value: 2 }, { day: "2026-12-28", value: 3 }, { day: "2027-01-01", value: 4 }, { day: "2027-01-04", value: 1 },
    ];
    expect(sumBy(days, "week")).toEqual([{ start: "2026-12-21", value: 2 }, { start: "2026-12-28", value: 7 }, { start: "2027-01-04", value: 1 }]);
    expect(sumBy(days, "month")).toEqual([{ start: "2026-12", value: 5 }, { start: "2027-01", value: 5 }]);
  });
});

describe("budget ladder", () => {
  it("splits every step up to the top into budgets of five", () => {
    const parts = budgetSteps({ stepUsd: 5, upToUsd: 100 });
    expect(parts.length).toBe(4);
    expect(parts[1]).toEqual([30, 35, 40, 45, 50]);
    expect(budgetName("skieratlas", "spent", parts[0])).toBe("skieratlas-spent-5-25");
    expect(budgetSteps({ stepUsd: 5, upToUsd: 30 })).toEqual([[5, 10, 15, 20, 25], [30]]);
  });
});

describe("open-data card", () => {
  it("adds up a night's parity reports, keeping skipped and failed regions apart", () => {
    const ok = { values: 2448, identical: 2448, nullMismatch: 0, missingHours: 0, run: "2026-12-28T12:00:00.000Z" };
    const off = { values: 2448, identical: 2447, nullMismatch: 1, missingHours: 0, run: "2026-12-28T12:00:00.000Z" };
    const day = addParity("2026-12-28", [ok, off, { skipped: "Open-Meteo is on another run" }, { failed: "no ncep_nbm_conus run yet" }, null], 5);
    expect(day).toEqual({
      day: "2026-12-28", regions: 5, compared: 2, values: 4896, identical: 4895, nullMismatch: 1, missingHours: 0,
      run: "2026-12-28T12:00:00.000Z", skipped: ["Open-Meteo is on another run"], failed: ["no ncep_nbm_conus run yet"],
    });
  });

  it("shows a night without reports as nothing compared", () => {
    expect(addParity("2026-12-27", [null, null], 2)).toMatchObject({ compared: 0, values: 0, run: null, skipped: [], failed: [] });
  });

  it("adds up each region's fallbacks per model and reason", () => {
    const day = addFallbacks("2026-12-28", [
      { ncep_nbm_conus: { "stale run": 2, "point missing": 1 } }, null, { ncep_nbm_conus: { "stale run": 3 } },
    ]);
    expect(day).toEqual({ day: "2026-12-28", byModel: { ncep_nbm_conus: { "stale run": 5, "point missing": 1 } } });
  });
});
