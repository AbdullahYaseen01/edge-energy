import "server-only";

import { sql } from "drizzle-orm";
import { getDb } from "@/server/db/client";
import type { DataSourceInfo } from "@/types";

/** Connectors the ingestion service ships, with the tables that count as their records. */
export const SOURCE_CATALOG = [
  { id: "eia", name: "U.S. EIA prices", coverage: "Daily WTI Cushing and Henry Hub spot", table: "commodity_prices", staleAfterHours: 72 },
  { id: "tx_rrc", name: "Texas Railroad Commission", coverage: "Drilling permits, wellbores, completions, lease production", table: "wells", staleAfterHours: 48 },
  { id: "la_sonris", name: "Louisiana SONRIS", coverage: "Haynesville parish wells, permits, production", table: "wells", staleAfterHours: 192 },
  { id: "boundaries", name: "Census TIGER and EIA boundaries", coverage: "County and parish polygons, basin and play outlines", table: "counties_parishes", staleAfterHours: 24 * 400 },
] as const;

const COUNT_SQL: Record<(typeof SOURCE_CATALOG)[number]["id"], ReturnType<typeof sql>> = {
  eia: sql`SELECT count(*)::int AS n FROM commodity_prices`,
  tx_rrc: sql`SELECT (SELECT count(*) FROM wells WHERE state_code = 'TX') + (SELECT count(*) FROM permits WHERE state_code = 'TX') AS n`,
  la_sonris: sql`SELECT (SELECT count(*) FROM wells WHERE state_code = 'LA') + (SELECT count(*) FROM permits WHERE state_code = 'LA') AS n`,
  boundaries: sql`SELECT (SELECT count(*) FROM counties_parishes WHERE geom IS NOT NULL) + (SELECT count(*) FROM basins WHERE geom IS NOT NULL) + (SELECT count(*) FROM plays) AS n`,
};

export interface RunSummary {
  status: string;
  startedAt: string;
  finishedAt: string | null;
  rowsFailed: number;
  errorLog: string[];
  qualityChecks: { name: string; passed: boolean; detail: string }[];
}

/** Pure status rule, kept separate so it is testable without a database. */
export function sourceHealth(lastRun: RunSummary | null, lastSuccessAt: string | null, staleAfterHours: number, now = Date.now()) {
  if (!lastRun) return { status: "delayed" as const, freshnessHours: 0, note: "Never run. Start it with `python -m ingestion run <source> --backfill`." };
  const failedChecks = lastRun.qualityChecks.filter((check) => !check.passed);
  const freshnessHours = lastSuccessAt ? Math.max(0, Math.round((now - Date.parse(lastSuccessAt)) / 3600000)) : 0;
  if (lastRun.status === "failed") return { status: "error" as const, freshnessHours, note: lastRun.errorLog[0] ?? "The last run failed." };
  if (lastRun.status === "running") return { status: "delayed" as const, freshnessHours, note: "A run is in progress." };
  if (!lastSuccessAt || freshnessHours > staleAfterHours) return { status: "delayed" as const, freshnessHours, note: `No successful run in ${staleAfterHours} hours.` };
  if (failedChecks.length) return { status: "delayed" as const, freshnessHours, note: `Quality check failed: ${failedChecks.map((check) => `${check.name} (${check.detail})`).join("; ")}` };
  if (lastRun.status === "partial") return { status: "delayed" as const, freshnessHours, note: `${lastRun.rowsFailed} rows failed in the last run.` };
  return { status: "healthy" as const, freshnessHours, note: "All quality checks passed on the last run." };
}

export async function listDataSources(): Promise<DataSourceInfo[]> {
  const db = getDb();
  return Promise.all(
    SOURCE_CATALOG.map(async (source) => {
      const [lastRows, successRows, errorRows, countRows] = await Promise.all([
        db.execute(sql`SELECT status::text AS status, started_at AS "startedAt", finished_at AS "finishedAt", rows_failed AS "rowsFailed",
          error_log AS "errorLog", quality_checks AS "qualityChecks" FROM ingestion_runs WHERE source = ${source.id} ORDER BY started_at DESC LIMIT 1`),
        db.execute(sql`SELECT max(finished_at) AS at FROM ingestion_runs WHERE source = ${source.id} AND status IN ('success','partial')`),
        db.execute(sql`SELECT count(*)::int AS n FROM ingestion_runs WHERE source = ${source.id} AND status = 'failed' AND started_at > now() - interval '7 days'`),
        db.execute(COUNT_SQL[source.id]),
      ]);
      const last = lastRows[0];
      const lastRun: RunSummary | null = last
        ? {
            status: String(last.status),
            startedAt: new Date(String(last.startedAt)).toISOString(),
            finishedAt: last.finishedAt ? new Date(String(last.finishedAt)).toISOString() : null,
            rowsFailed: Number(last.rowsFailed),
            errorLog: (last.errorLog as string[]) ?? [],
            qualityChecks: (last.qualityChecks as RunSummary["qualityChecks"]) ?? [],
          }
        : null;
      const lastSuccessAt = successRows[0]?.at ? new Date(String(successRows[0].at)).toISOString() : null;
      const health = sourceHealth(lastRun, lastSuccessAt, source.staleAfterHours);
      return {
        id: source.id,
        name: source.name,
        coverage: source.coverage,
        status: health.status,
        lastSync: lastSuccessAt ?? lastRun?.startedAt ?? new Date(0).toISOString(),
        recordCount: Number(countRows[0]?.n ?? 0),
        freshnessHours: health.freshnessHours,
        errorCount: Number(errorRows[0]?.n ?? 0) + (lastRun?.qualityChecks.filter((check) => !check.passed).length ?? 0),
        note: health.note,
      } satisfies DataSourceInfo;
    }),
  );
}
