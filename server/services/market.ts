import "server-only";

import { sql } from "drizzle-orm";
import { getDb } from "@/server/db/client";

type Basin = "haynesville" | "permian" | "eagle-ford" | "barnett" | "all";

/** Permits per week by basin, county momentum (last 90 vs prior 90 days), and top operators. Reads the materialized view. */
export async function getMarketActivity(basin: Basin, weeks: number) {
  const db = getDb();
  const basinClause = basin === "all" ? sql`TRUE` : sql`a.basin_slug = ${basin}`;
  const [weekly, momentum, operators, fresh] = await Promise.all([
    db.execute(sql`
      SELECT to_char(a.week, 'YYYY-MM-DD') AS "week", a.basin_slug AS "basin", sum(a.permits)::int AS "permits"
      FROM county_activity_weekly a
      WHERE a.week >= date_trunc('week', current_date) - make_interval(weeks => ${weeks}) AND ${basinClause}
      GROUP BY 1, 2 ORDER BY 1`),
    db.execute(sql`
      SELECT a.county_fips AS "countyFips", c.name AS "county", c.state_code AS "state", a.basin_slug AS "basin",
        sum(a.permits) FILTER (WHERE a.week >= current_date - 90)::int AS "permits90",
        sum(a.permits) FILTER (WHERE a.week < current_date - 90 AND a.week >= current_date - 180)::int AS "permitsPrior90",
        max(a.active_operators)::int AS "activeOperators"
      FROM county_activity_weekly a LEFT JOIN counties_parishes c ON c.fips = a.county_fips
      WHERE a.week >= current_date - 180 AND ${basinClause}
      GROUP BY 1, 2, 3, 4
      ORDER BY "permits90" DESC NULLS LAST LIMIT 20`),
    db.execute(sql`
      SELECT o.id::text AS "id", o.name AS "name", mode() WITHIN GROUP (ORDER BY p.basin_slug) AS "basin",
        count(*)::int AS "permits"
      FROM permits p JOIN operators o ON o.id = p.operator_id
      WHERE p.approved_date >= current_date - 365 AND ${basin === "all" ? sql`TRUE` : sql`p.basin_slug = ${basin}`}
      GROUP BY o.id ORDER BY "permits" DESC LIMIT 15`),
    db.execute(sql`SELECT max(finished_at) AS at FROM ingestion_runs WHERE status IN ('success','partial')`),
  ]);
  return {
    weekly: weekly.map((row) => ({ week: String(row.week), basin: String(row.basin), permits: Number(row.permits) })),
    momentum: momentum.map((row) => {
      const current = Number(row.permits90 ?? 0);
      const prior = Number(row.permitsPrior90 ?? 0);
      return {
        countyFips: String(row.countyFips),
        county: row.county == null ? null : String(row.county),
        state: row.state == null ? null : String(row.state),
        basin: String(row.basin),
        permits90: current,
        permitsPrior90: prior,
        momentum: prior === 0 ? (current > 0 ? 100 : 0) : Math.round(((current - prior) / prior) * 100),
        activeOperators: Number(row.activeOperators ?? 0),
      };
    }),
    topOperators: operators.map((row) => ({ id: String(row.id), name: String(row.name), basin: row.basin == null ? null : String(row.basin), permits: Number(row.permits) })),
    asOf: fresh[0]?.at ? new Date(String(fresh[0].at)).toISOString() : null,
  };
}
