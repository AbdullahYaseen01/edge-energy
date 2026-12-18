import "server-only";

import { sql, type SQL } from "drizzle-orm";
import { getDb } from "@/server/db/client";
import type { OperatorsQuery, PermitsQuery, PricesQuery } from "@/server/api/schemas";
import { PERMIT_COLUMNS, PERMIT_FROM, bboxClause, toPermit } from "./wells";

export async function listPermits(query: PermitsQuery) {
  const where: SQL[] = [sql`p.approved_date >= current_date - ${query.days}::int`];
  if (query.basin !== "all") where.push(sql`p.basin_slug = ${query.basin}`);
  if (query.county) where.push(sql`p.county_fips = ${query.county}`);
  if (query.operator) where.push(sql`p.operator_id = ${query.operator}::uuid`);
  if (query.bbox) where.push(bboxClause(sql`p.location`, query.bbox));
  const clause = sql.join(where, sql` AND `);
  const db = getDb();
  const [rows, count] = await Promise.all([
    db.execute(sql`SELECT ${PERMIT_COLUMNS} ${PERMIT_FROM} WHERE ${clause} ORDER BY p.approved_date DESC, p.permit_number
      LIMIT ${query.pageSize} OFFSET ${(query.page - 1) * query.pageSize}`),
    db.execute(sql`SELECT count(*)::int AS n FROM permits p WHERE ${clause}`),
  ]);
  return { items: rows.map(toPermit), page: query.page, pageSize: query.pageSize, total: Number(count[0]?.n ?? 0), asOf: new Date().toISOString() };
}

export async function listOperators(query: OperatorsQuery) {
  const where: SQL[] = [sql`TRUE`];
  if (query.q) where.push(sql`o.normalized_name ILIKE ${`%${query.q.toUpperCase()}%`}`);
  const basinFilter = query.basin === "all" ? sql`TRUE` : sql`w.basin_slug = ${query.basin}`;
  const clause = sql.join(where, sql` AND `);
  const rows = await getDb().execute(sql`
    SELECT o.id::text AS "id", o.name AS "name", o.regulatory_ids AS "regulatoryIds",
      count(w.id) FILTER (WHERE ${basinFilter})::int AS "wells",
      count(w.id) FILTER (WHERE ${basinFilter} AND w.status = 'producing')::int AS "producingWells",
      count(*) OVER ()::int AS "total"
    FROM operators o LEFT JOIN wells w ON w.operator_id = o.id
    WHERE ${clause}
    GROUP BY o.id
    HAVING ${query.basin === "all" ? sql`TRUE` : sql`count(w.id) FILTER (WHERE ${basinFilter}) > 0`}
    ORDER BY "wells" DESC, o.name
    LIMIT ${query.pageSize} OFFSET ${(query.page - 1) * query.pageSize}`);
  return {
    items: rows.map(({ total, ...row }) => { void total; return { ...row, wells: Number(row.wells), producingWells: Number(row.producingWells) }; }),
    page: query.page,
    pageSize: query.pageSize,
    total: Number(rows[0]?.total ?? 0),
    asOf: new Date().toISOString(),
  };
}

export async function getOperator(id: string) {
  const db = getDb();
  const [operator] = await db.execute(sql`SELECT id::text AS "id", name, normalized_name AS "normalizedName", regulatory_ids AS "regulatoryIds", updated_at AS "updatedAt" FROM operators WHERE id = ${id}::uuid`);
  if (!operator) return null;
  const [stats, aliases, permits, counties] = await Promise.all([
    db.execute(sql`SELECT status::text AS status, count(*)::int AS n FROM wells WHERE operator_id = ${id}::uuid GROUP BY status`),
    db.execute(sql`SELECT alias, source FROM operator_aliases WHERE operator_id = ${id}::uuid ORDER BY alias`),
    db.execute(sql`SELECT ${PERMIT_COLUMNS} ${PERMIT_FROM} WHERE p.operator_id = ${id}::uuid ORDER BY p.approved_date DESC NULLS LAST LIMIT 25`),
    db.execute(sql`
      SELECT w.county_fips AS fips, c.name, c.state_code AS state, count(*)::int AS wells,
        count(*) FILTER (WHERE w.status = 'producing')::int AS producing,
        ST_X(ST_Centroid(ST_Collect(w.surface))) AS lng, ST_Y(ST_Centroid(ST_Collect(w.surface))) AS lat
      FROM wells w LEFT JOIN counties_parishes c ON c.fips = w.county_fips
      WHERE w.operator_id = ${id}::uuid GROUP BY w.county_fips, c.name, c.state_code ORDER BY wells DESC LIMIT 12`),
  ]);
  return {
    ...operator,
    id: String(operator.id),
    name: String(operator.name),
    updatedAt: operator.updatedAt instanceof Date ? operator.updatedAt.toISOString() : String(operator.updatedAt),
    wellsByStatus: Object.fromEntries(stats.map((row) => [String(row.status), Number(row.n)])),
    aliases: aliases.map((row) => ({ alias: String(row.alias), source: String(row.source) })),
    recentPermits: permits.map(toPermit),
    counties: counties.map((row) => ({
      fips: String(row.fips),
      name: row.name == null ? String(row.fips) : String(row.name),
      state: row.state == null ? null : String(row.state),
      wells: Number(row.wells),
      producing: Number(row.producing),
      lng: row.lng == null ? null : Number(row.lng),
      lat: row.lat == null ? null : Number(row.lat),
    })),
  };
}

export async function listPrices(query: PricesQuery) {
  const from = query.from ?? new Date(Date.now() - 365 * 86400000).toISOString().slice(0, 10);
  const to = query.to ?? new Date().toISOString().slice(0, 10);
  const bucket = query.interval === "monthly" ? sql`date_trunc('month', date)::date` : sql`date`;
  const rows = await getDb().execute(sql`
    SELECT to_char(${bucket}, 'YYYY-MM-DD') AS "date",
      round(avg(price) FILTER (WHERE benchmark = 'wti')::numeric, 2)::float AS "wti",
      round(avg(price) FILTER (WHERE benchmark = 'henry_hub')::numeric, 3)::float AS "hh"
    FROM commodity_prices WHERE date BETWEEN ${from}::date AND ${to}::date
    GROUP BY 1 ORDER BY 1`);
  const [last] = await getDb().execute(sql`SELECT max(updated_at) AS at FROM commodity_prices`);
  return {
    items: rows.map((row) => ({ date: String(row.date), wti: row.wti == null ? null : Number(row.wti), hh: row.hh == null ? null : Number(row.hh) })),
    asOf: last?.at ? new Date(String(last.at)).toISOString() : null,
    source: "U.S. EIA API v2 (RWTC, RNGWHHD)",
  };
}

export async function listIngestionRuns(source: string | undefined, page: number, pageSize: number) {
  const where = source ? sql`source = ${source}` : sql`TRUE`;
  const rows = await getDb().execute(sql`
    SELECT id::text AS "id", source, mode, status::text AS status, started_at AS "startedAt", finished_at AS "finishedAt",
      rows_inserted AS "rowsInserted", rows_updated AS "rowsUpdated", rows_skipped AS "rowsSkipped", rows_failed AS "rowsFailed",
      error_log AS "errorLog", quality_checks AS "qualityChecks"
    FROM ingestion_runs WHERE ${where} ORDER BY started_at DESC LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}`);
  return rows.map((row) => ({
    ...row,
    startedAt: new Date(String(row.startedAt)).toISOString(),
    finishedAt: row.finishedAt ? new Date(String(row.finishedAt)).toISOString() : null,
  }));
}
