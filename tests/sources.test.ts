import { describe, expect, it } from "vitest";
import { carryForward, toWellStatus } from "@/server/data/real";
import { sourceHealth, type RunSummary } from "@/server/services/sources";
import { snapBbox, toWells } from "@/components/maps/use-live-layers";

const NOW = Date.parse("2026-12-16T12:00:00Z");
const run = (patch: Partial<RunSummary>): RunSummary => ({
  status: "success",
  startedAt: "2026-12-16T09:00:00Z",
  finishedAt: "2026-12-16T09:05:00Z",
  rowsFailed: 0,
  errorLog: [],
  qualityChecks: [{ name: "row_count:wells", passed: true, detail: "" }],
  ...patch,
});

describe("sourceHealth", () => {
  it("is healthy after a recent clean run", () => {
    expect(sourceHealth(run({}), "2026-12-16T09:05:00Z", 48, NOW)).toMatchObject({ status: "healthy", freshnessHours: 3 });
  });
  it("is delayed when never run or stale", () => {
    expect(sourceHealth(null, null, 48, NOW).status).toBe("delayed");
    expect(sourceHealth(run({}), "2026-12-10T09:05:00Z", 48, NOW).status).toBe("delayed");
  });
  it("is an error when the last run failed, even if an older run succeeded", () => {
    const health = sourceHealth(run({ status: "failed", errorLog: ["SourceBlocked: SONRIS blocks automated clients"] }), "2026-12-15T09:05:00Z", 48, NOW);
    expect(health).toMatchObject({ status: "error", note: "SourceBlocked: SONRIS blocks automated clients" });
  });
  it("surfaces failed quality checks", () => {
    const health = sourceHealth(run({ qualityChecks: [{ name: "duplicate_api", passed: false, detail: "2 duplicated API-14 numbers" }] }), "2026-12-16T09:05:00Z", 48, NOW);
    expect(health.status).toBe("delayed");
    expect(health.note).toContain("duplicate_api (2 duplicated API-14 numbers)");
  });
});

describe("price and status helpers", () => {
  it("carries the last known price over gaps and drops leading partial days", () => {
    expect(carryForward([
      { date: "2026-12-01", wti: 70, hh: null },
      { date: "2026-12-02", wti: 71, hh: 3.1 },
      { date: "2026-12-03", wti: null, hh: 3.2 },
    ])).toEqual([{ date: "2026-12-02", wti: 71, hh: 3.1 }, { date: "2026-12-03", wti: 71, hh: 3.2 }]);
  });
  it("maps database statuses to the UI enum", () => {
    expect(toWellStatus("shut_in")).toBe("shut-in");
    expect(toWellStatus("producing")).toBe("producing");
    expect(toWellStatus(null)).toBe("unknown");
  });
});

describe("map features", () => {
  it("snaps the viewport outward so small pans reuse the cache", () => {
    expect(snapBbox([-94.31, 31.9, -93.6, 32.61])).toEqual([-94.5, 31.75, -93.5, 32.75]);
  });
  it("converts wells, permits, and laterals into Well rows", () => {
    const wells = toWells(
      { type: "FeatureCollection", features: [
        { geometry: { type: "Point", coordinates: [-94.3, 32.1] }, properties: { api: "4236512345", name: "Boswell 3H", status: "shut_in", basin: "haynesville", operator: "Comstock", county: "Panola", spudDate: null } },
        { geometry: { type: "Point", coordinates: [-90, 30] }, properties: { api: "4200100001", name: null, status: "producing", basin: null, operator: null, county: null, spudDate: null } },
      ] },
      { type: "FeatureCollection", features: [
        { geometry: { type: "Point", coordinates: [-93.8, 32.4] }, properties: { permitNumber: "123", api: "1701720001", name: null, operator: null, approvedDate: "2026-12-10", basin: "haynesville", county: "Caddo" } },
      ] },
      { type: "FeatureCollection", features: [{ geometry: { type: "LineString", coordinates: [[-94.3, 32.1], [-94.3, 32.05]] }, properties: { api: "4236512345" } }] },
    );
    expect(wells).toHaveLength(2);
    expect(wells[0]).toMatchObject({ api: "42-365-12345", status: "shut-in", state: "TX", lateral: [[-94.3, 32.1], [-94.3, 32.05]] });
    expect(wells[1]).toMatchObject({ status: "permitted", permitDate: "2026-12-10", state: "LA", name: "Permit 123" });
  });
});
