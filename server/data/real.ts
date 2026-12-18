import "server-only";

import { sql } from "drizzle-orm";
import { getDb } from "@/server/db/client";
import { listPrices } from "@/server/services/catalog";
import { getMarketActivity } from "@/server/services/market";
import type { BasinId, PricePoint, Provenance, WellStatus } from "@/types";

const BASINS: BasinId[] = ["haynesville", "permian", "eagle-ford", "barnett"];
type BasinSeries = { haynesville: number; permian: number; eagleFord: number; barnett: number };

export const RRC_SOURCE = "Texas Railroad Commission bulk files";
export const EIA_SOURCE = "U.S. EIA API v2 (RWTC, RNGWHHD)";

/** DB enums use shut_in; the UI type uses shut-in. */
export function toWellStatus(raw: string | null | undefined): WellStatus {
  if (raw === "shut_in") return "shut-in";
  if (raw === "producing" || raw === "permitted" || raw === "duc" || raw === "plugged" || raw === "drilling") return raw;
  return "unknown";
}

function emptySeries(): BasinSeries {
  return { haynesville: 0, permian: 0, eagleFord: 0, barnett: 0 };
}

function addTo(series: BasinSeries, basin: string | null, count: number) {
  if (basin === "eagle-ford") series.eagleFord += count;
  else if (basin === "haynesville" || basin === "permian" || basin === "barnett") series[basin] += count;
}

async function lastRun(source: string) {
  const [row] = await getDb().execute(sql`SELECT max(finished_at) AS at FROM ingestion_runs WHERE source = ${source} AND status IN ('success','partial')`);
  return row?.at ? new Date(String(row.at)).toISOString() : null;
}

export async function provenance(source: "tx_rrc" | "eia"): Promise<Provenance> {
  return { source: source === "eia" ? EIA_SOURCE : RRC_SOURCE, asOf: await lastRun(source) };
}

/** Fill gaps (weekends, missing benchmark) with the last known value so charts draw a continuous line. */
export function carryForward(items: { date: string; wti: number | null; hh: number | null }[]): PricePoint[] {
  let wti: number | null = null;
  let hh: number | null = null;
  const out: PricePoint[] = [];
  for (const item of items) {
    wti = item.wti ?? wti;
    hh = item.hh ?? hh;
    if (wti != null && hh != null) out.push({ date: item.date, wti, hh });
  }
  return out;
}

export async function realDailyPrices(days = 30): Promise<PricePoint[]> {
  const from = new Date(Date.now() - (days + 10) * 86400000).toISOString().slice(0, 10);
  const { items } = await listPrices({ from, interval: "daily" });
  return carryForward(items).slice(-days);
}

export async function realMonthlyPrices(months = 24): Promise<PricePoint[]> {
  const start = new Date();
  start.setUTCMonth(start.getUTCMonth() - months, 1);
  const { items } = await listPrices({ from: start.toISOString().slice(0, 10), interval: "monthly" });
  return carryForward(items).map((point) => ({ ...point, date: point.date.slice(0, 7) }));
}

export async function realPermitWeeks(weeks = 16) {
  const rows = await getDb().execute(sql`
    SELECT to_char(week, 'YYYY-MM-DD') AS week, basin_slug AS basin, sum(permits)::int AS n
    FROM county_activity_weekly
    WHERE week >= date_trunc('week', current_date) - make_interval(weeks => ${weeks - 1})
    GROUP BY 1, 2`);
  const start = new Date();
  start.setUTCHours(0, 0, 0, 0);
  start.setUTCDate(start.getUTCDate() - ((start.getUTCDay() + 6) % 7) - (weeks - 1) * 7);
  return Array.from({ length: weeks }, (_, index) => {
    const date = new Date(start.getTime() + index * 7 * 86400000);
    const key = date.toISOString().slice(0, 10);
    const series = emptySeries();
    rows.filter((row) => row.week === key).forEach((row) => addTo(series, row.basin as string | null, Number(row.n)));
    return { week: date.toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" }), ...series };
  });
}

export async function realPermitMonths(months = 12) {
  const rows = await getDb().execute(sql`
    SELECT to_char(approved_date, 'YYYY-MM') AS month, basin_slug AS basin, count(*)::int AS n
    FROM permits WHERE approved_date >= date_trunc('month', current_date) - make_interval(months => ${months - 1})
    GROUP BY 1, 2`);
  const now = new Date();
  return Array.from({ length: months }, (_, index) => {
    const date = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - (months - 1 - index), 1));
    const key = date.toISOString().slice(0, 7);
    const series = emptySeries();
    rows.filter((row) => row.month === key).forEach((row) => addTo(series, row.basin as string | null, Number(row.n)));
    return { month: date.toLocaleDateString("en-US", { month: "short", timeZone: "UTC" }), ...series };
  });
}

export async function realOperators(basin: BasinId | "all") {
  const filter = basin === "all" ? sql`TRUE` : sql`basin_slug = ${basin}`;
  const rows = await getDb().execute(sql`
    WITH p AS (SELECT operator_id, basin_slug FROM permits WHERE approved_date >= current_date - 365 AND operator_id IS NOT NULL AND ${filter}),
    w AS (SELECT operator_id, count(*)::int AS producing FROM wells WHERE status = 'producing' AND ${filter} GROUP BY 1)
    SELECT o.name, mode() WITHIN GROUP (ORDER BY p.basin_slug) AS basin, count(*)::int AS permits, coalesce(max(w.producing), 0)::int AS producing
    FROM p JOIN operators o ON o.id = p.operator_id LEFT JOIN w ON w.operator_id = p.operator_id
    GROUP BY o.id, o.name ORDER BY permits DESC, producing DESC LIMIT 8`);
  return rows
    .filter((row) => BASINS.includes(row.basin as BasinId))
    .map((row) => ({ name: String(row.name), basin: row.basin as BasinId, permits: Number(row.permits), producingWells: Number(row.producing) }));
}

/** Latest reported month per county: producing well count and average daily volumes per well. */
export async function realCountyPerformance(basin: BasinId | "all") {
  const filter = basin === "all" ? sql`TRUE` : sql`c.basin_slug = ${basin}`;
  const rows = await getDb().execute(sql`
    -- RRC lists the newest months before operators report them, with zero volumes; use the last month with any volume.
    WITH latest AS (SELECT max(month) AS m FROM production_monthly WHERE entity_type = 'lease' AND (oil_bbl > 0 OR gas_mcf > 0)),
    lease_county AS (SELECT DISTINCT ON (lease_id) lease_id, county_fips FROM wells WHERE lease_id IS NOT NULL),
    vol AS (
      SELECT lc.county_fips, sum(p.oil_bbl) AS oil, sum(p.gas_mcf) AS gas
      FROM production_monthly p JOIN latest ON p.month = latest.m JOIN lease_county lc ON lc.lease_id = p.lease_id GROUP BY 1),
    cnt AS (SELECT county_fips, count(*)::int AS n FROM wells WHERE status = 'producing' GROUP BY 1)
    SELECT c.name AS county, c.state_code AS state, c.basin_slug AS basin, cnt.n AS wells,
      vol.oil / 30.4375 / greatest(cnt.n, 1) AS oil_d, vol.gas / 30.4375 / greatest(cnt.n, 1) AS gas_d
    FROM vol JOIN cnt USING (county_fips) JOIN counties_parishes c ON c.fips = vol.county_fips
    WHERE ${filter}
    ORDER BY (vol.oil + vol.gas) / greatest(cnt.n, 1) DESC LIMIT 10`);
  return rows
    .filter((row) => BASINS.includes(row.basin as BasinId))
    .map((row) => ({
      county: String(row.county),
      state: row.state as "TX" | "LA",
      basin: row.basin as BasinId,
      wells: Number(row.wells),
      avgOilBblPerDay: Number(row.oil_d ?? 0),
      avgGasMcfPerDay: Number(row.gas_d ?? 0),
    }));
}

export async function realMomentum(basin: BasinId | "all") {
  const activity = await getMarketActivity(basin, 26);
  return activity.momentum.filter((row) => row.county && BASINS.includes(row.basin as BasinId));
}

export async function realHeadline() {
  const [row] = await getDb().execute(sql`
    SELECT (SELECT count(*)::int FROM permits WHERE approved_date >= current_date - 30) AS permits30,
           (SELECT count(*)::int FROM permits WHERE approved_date >= current_date - 60 AND approved_date < current_date - 30) AS permits_prior,
           (SELECT count(*)::int FROM wells WHERE status = 'producing') AS producing,
           -- Permits arrive one daily file at a time, so a 30-vs-30-day comparison needs 60 days of loads.
           (SELECT min(created_at) <= now() - interval '60 days' FROM permits) AS comparable`);
  return {
    permits30: Number(row?.permits30 ?? 0),
    permitsPrior: Number(row?.permits_prior ?? 0),
    producing: Number(row?.producing ?? 0),
    comparable: Boolean(row?.comparable),
  };
}
