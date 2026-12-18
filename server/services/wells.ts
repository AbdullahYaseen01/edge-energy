import "server-only";

import { sql, type SQL } from "drizzle-orm";
import { getDb } from "@/server/db/client";
import type { PermitRow, ProductionPoint, WellRow, WellsQuery } from "@/server/api/schemas";

const WELL_COLUMNS = sql`
  w.id::text AS "id", w.api10 AS "api", w.name AS "name", w.state_code AS "stateCode",
  w.county_fips AS "countyFips", c.name AS "countyName", w.basin_slug AS "basin",
  w.operator_id::text AS "operatorId", o.name AS "operator", w.status::text AS "status",
  w.well_type::text AS "wellType", w.orientation::text AS "orientation",
  ST_Y(w.surface) AS "lat", ST_X(w.surface) AS "lng",
  w.spud_date::text AS "spudDate", w.completion_date::text AS "completionDate",
  w.formation AS "formation", w.updated_at AS "updatedAt"`;

const WELL_FROM = sql`FROM wells w
  LEFT JOIN operators o ON o.id = w.operator_id
  LEFT JOIN counties_parishes c ON c.fips = w.county_fips`;

export function bboxClause(column: SQL, bbox: { west: number; south: number; east: number; north: number }) {
  return sql`${column} && ST_MakeEnvelope(${bbox.west}, ${bbox.south}, ${bbox.east}, ${bbox.north}, 4326)`;
}

export function wellFilters(query: Partial<WellsQuery>) {
  const where: SQL[] = [sql`TRUE`];
  if (query.basin && query.basin !== "all") where.push(sql`w.basin_slug = ${query.basin}`);
  if (query.county) where.push(sql`w.county_fips = ${query.county}`);
  if (query.operator) where.push(sql`w.operator_id = ${query.operator}::uuid`);
  if (query.status?.length) where.push(sql`w.status::text IN ${query.status}`);
  if (query.spudFrom) where.push(sql`w.spud_date >= ${query.spudFrom}::date`);
  if (query.spudTo) where.push(sql`w.spud_date <= ${query.spudTo}::date`);
  if (query.bbox) where.push(bboxClause(sql`w.surface`, query.bbox));
  return sql.join(where, sql` AND `);
}

const SORTS = { api: sql`w.api10`, spud_date: sql`w.spud_date`, name: sql`w.name` } as const;

function iso(value: unknown) {
  return value instanceof Date ? value.toISOString() : String(value);
}

function toWell(row: Record<string, unknown>): WellRow {
  return {
    ...(row as unknown as WellRow),
    lat: row.lat == null ? null : Number(row.lat),
    lng: row.lng == null ? null : Number(row.lng),
    updatedAt: iso(row.updatedAt),
  };
}

export async function listWells(query: WellsQuery) {
  const db = getDb();
  const where = wellFilters(query);
  const direction = query.order === "desc" ? sql`DESC NULLS LAST` : sql`ASC NULLS LAST`;
  const offset = (query.page - 1) * query.pageSize;
  const [rows, count] = await Promise.all([
    db.execute(sql`SELECT ${WELL_COLUMNS} ${WELL_FROM} WHERE ${where} ORDER BY ${SORTS[query.sort]} ${direction}, w.api10 LIMIT ${query.pageSize} OFFSET ${offset}`),
    db.execute(sql`SELECT count(*)::int AS n FROM wells w WHERE ${where}`),
  ]);
  return {
    items: rows.map((row) => toWell(row)),
    page: query.page,
    pageSize: query.pageSize,
    total: Number(count[0]?.n ?? 0),
    asOf: new Date().toISOString(),
  };
}

export async function getWellDetail(api10: string) {
  const db = getDb();
  const [row] = await db.execute(sql`SELECT ${WELL_COLUMNS}, ST_AsGeoJSON(w.lateral)::json AS "lateral", w.lease_id::text AS "leaseId" ${WELL_FROM} WHERE w.api10 = ${api10} LIMIT 1`);
  if (!row) return null;
  const leaseKey = row.leaseId
    ? (await db.execute(sql`SELECT state_code || '-' || state_lease_id AS key FROM leases WHERE id = ${row.leaseId}::uuid`))[0]?.key
    : null;
  const [completions, permits, production] = await Promise.all([
    db.execute(sql`SELECT completion_date::text AS "date", formation, perf_top_ft AS "perfTopFt", perf_bottom_ft AS "perfBottomFt",
      lateral_length_ft AS "lateralLengthFt", ip_oil_bbl_d AS "ipOilBblD", ip_gas_mcf_d AS "ipGasMcfD"
      FROM completions WHERE well_id = ${row.id}::uuid ORDER BY completion_date DESC`),
    db.execute(sql`SELECT ${PERMIT_COLUMNS} ${PERMIT_FROM} WHERE p.api10 = ${api10} ORDER BY p.approved_date DESC NULLS LAST`),
    getProduction(leaseKey ? `lease:${String(leaseKey)}` : `well:${api10}`),
  ]);
  const lateral = row.lateral as { coordinates?: [number, number][] } | null;
  return {
    well: toWell(row),
    lateral: lateral?.coordinates ?? [],
    completions: completions.map((item) => ({ ...item })),
    permits: permits.map(toPermit),
    production,
  };
}

/* ---------- permits ---------- */

export const PERMIT_COLUMNS = sql`
  p.id::text AS "id", p.permit_number AS "permitNumber", p.state_code AS "stateCode", p.api10 AS "api",
  p.well_name AS "wellName", p.operator_id::text AS "operatorId", o.name AS "operator",
  p.county_fips AS "countyFips", c.name AS "countyName", p.basin_slug AS "basin", p.permit_type AS "permitType",
  p.filed_date::text AS "filedDate", p.approved_date::text AS "approvedDate", p.proposed_depth_ft AS "proposedDepthFt",
  ST_Y(p.location) AS "lat", ST_X(p.location) AS "lng"`;

export const PERMIT_FROM = sql`FROM permits p
  LEFT JOIN operators o ON o.id = p.operator_id
  LEFT JOIN counties_parishes c ON c.fips = p.county_fips`;

export function toPermit(row: Record<string, unknown>): PermitRow {
  return {
    ...(row as unknown as PermitRow),
    proposedDepthFt: row.proposedDepthFt == null ? null : Number(row.proposedDepthFt),
    lat: row.lat == null ? null : Number(row.lat),
    lng: row.lng == null ? null : Number(row.lng),
  };
}

/* ---------- production ---------- */

export async function getProduction(entity: string): Promise<ProductionPoint[]> {
  const [type, key] = entity.split(":") as [string, string];
  const rows = await getDb().execute(sql`
    SELECT to_char(month, 'YYYY-MM') AS "month", oil_bbl AS "oilBbl", gas_mcf AS "gasMcf", water_bbl AS "waterBbl", days_produced AS "daysProduced"
    FROM production_monthly WHERE entity_type = ${type} AND entity_key = ${key}
      -- Months after the last statewide report are not yet reported, not zero.
      AND month <= (SELECT max(month) FROM production_monthly WHERE entity_type = ${type} AND (oil_bbl > 0 OR gas_mcf > 0))
    ORDER BY month`);
  return rows.map((row) => ({
    month: String(row.month),
    oilBbl: Number(row.oilBbl),
    gasMcf: Number(row.gasMcf),
    waterBbl: row.waterBbl == null ? null : Number(row.waterBbl),
    daysProduced: row.daysProduced == null ? null : Number(row.daysProduced),
  }));
}
