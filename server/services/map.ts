import "server-only";

import { sql } from "drizzle-orm";
import { getDb } from "@/server/db/client";
import { bboxClause } from "./wells";

type Bbox = { west: number; south: number; east: number; north: number };

export async function wellTile(z: number, x: number, y: number): Promise<Buffer> {
  const [row] = await getDb().execute(sql`SELECT app.wells_mvt(${z}::int, ${x}::int, ${y}::int) AS tile`);
  const tile = row?.tile;
  if (!tile) return Buffer.alloc(0);
  return Buffer.isBuffer(tile) ? tile : Buffer.from(tile as Uint8Array);
}

/** GeoJSON FeatureCollection for one map layer, limited to the viewport when a bbox is given. */
export async function layerGeoJson(layer: "wells" | "permits" | "laterals" | "counties" | "basins", bbox: Bbox | undefined, days: number, limit: number) {
  const db = getDb();
  let query;
  if (layer === "wells") {
    const where = bbox ? bboxClause(sql`w.surface`, bbox) : sql`TRUE`;
    query = sql`SELECT ST_AsGeoJSON(w.surface)::json AS geometry,
      json_build_object('api', w.api10, 'name', w.name, 'status', w.status, 'basin', w.basin_slug, 'operator', o.name, 'county', c.name, 'spudDate', w.spud_date) AS properties
      FROM wells w LEFT JOIN operators o ON o.id = w.operator_id LEFT JOIN counties_parishes c ON c.fips = w.county_fips
      WHERE w.surface IS NOT NULL AND ${where} LIMIT ${limit}`;
  } else if (layer === "permits") {
    const where = bbox ? bboxClause(sql`p.location`, bbox) : sql`TRUE`;
    query = sql`SELECT ST_AsGeoJSON(p.location)::json AS geometry,
      json_build_object('permitNumber', p.permit_number, 'api', p.api10, 'name', p.well_name, 'operator', o.name, 'approvedDate', p.approved_date, 'basin', p.basin_slug, 'county', c.name) AS properties
      FROM permits p LEFT JOIN operators o ON o.id = p.operator_id LEFT JOIN counties_parishes c ON c.fips = p.county_fips
      WHERE p.location IS NOT NULL AND p.approved_date >= current_date - ${days}::int AND ${where}
      ORDER BY p.approved_date DESC LIMIT ${limit}`;
  } else if (layer === "laterals") {
    const where = bbox ? bboxClause(sql`w.lateral`, bbox) : sql`TRUE`;
    query = sql`SELECT ST_AsGeoJSON(w.lateral)::json AS geometry, json_build_object('api', w.api10, 'status', w.status) AS properties
      FROM wells w WHERE w.lateral IS NOT NULL AND ${where} LIMIT ${limit}`;
  } else if (layer === "counties") {
    const where = bbox ? bboxClause(sql`geom`, bbox) : sql`TRUE`;
    query = sql`SELECT ST_AsGeoJSON(ST_SimplifyPreserveTopology(geom, 0.002))::json AS geometry,
      json_build_object('fips', fips, 'name', name, 'state', state_code, 'kind', kind, 'basin', basin_slug) AS properties
      FROM counties_parishes WHERE geom IS NOT NULL AND ${where}`;
  } else {
    query = sql`SELECT ST_AsGeoJSON(ST_SimplifyPreserveTopology(geom, 0.01))::json AS geometry, json_build_object('slug', slug, 'name', name) AS properties
      FROM basins WHERE geom IS NOT NULL
      UNION ALL
      SELECT ST_AsGeoJSON(ST_SimplifyPreserveTopology(geom, 0.01))::json, json_build_object('slug', name, 'name', name, 'play', true)
      FROM plays WHERE geom IS NOT NULL`;
  }
  const rows = await db.execute(query);
  return {
    type: "FeatureCollection" as const,
    features: rows.map((row) => ({ type: "Feature" as const, geometry: row.geometry, properties: row.properties })),
  };
}
