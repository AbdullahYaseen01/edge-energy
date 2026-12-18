-- Statewide map tiles: one well per ~300 m cell, precomputed in web mercator, so zoomed-out tiles read
-- tens of thousands of rows instead of transforming every well on each request. Producing wells win a cell.
CREATE MATERIALIZED VIEW IF NOT EXISTS app.wells_overview AS
SELECT DISTINCT ON (cx, cy) api10, status, basin_slug, geom
FROM (
  SELECT w.api10, w.status::text AS status, w.basin_slug, p.geom,
         floor(ST_X(p.geom) / 300) AS cx, floor(ST_Y(p.geom) / 300) AS cy
  FROM public.wells w CROSS JOIN LATERAL (SELECT ST_Transform(w.surface, 3857) AS geom) p
  WHERE w.surface IS NOT NULL
) s
ORDER BY cx, cy, (status = 'producing') DESC, api10;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS wells_overview_api10_uq ON app.wells_overview (api10);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS wells_overview_geom_gist ON app.wells_overview USING gist (geom);
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.refresh_activity_aggregates() RETURNS void LANGUAGE sql AS $$
  REFRESH MATERIALIZED VIEW CONCURRENTLY public.county_activity_weekly;
  REFRESH MATERIALIZED VIEW CONCURRENTLY app.wells_overview;
$$;
--> statement-breakpoint
-- Wells as MVT for z/x/y. Zoom 8 and below read the overview; every zoom keeps at most one well per tile pixel
-- (coarser grids when zoomed out), so a statewide tile is tens of KB instead of megabytes.
CREATE OR REPLACE FUNCTION app.wells_mvt(z int, x int, y int) RETURNS bytea LANGUAGE sql STABLE PARALLEL SAFE AS $$
  WITH bounds AS (SELECT ST_TileEnvelope(z, x, y) AS geom),
  ext AS (SELECT CASE WHEN z <= 6 THEN 256 WHEN z <= 8 THEN 512 WHEN z <= 10 THEN 1024 ELSE 4096 END AS e),
  src AS (
    SELECT o.api10, o.status, o.basin_slug, o.geom FROM app.wells_overview o, bounds
    WHERE z <= 8 AND o.geom && bounds.geom
    UNION ALL
    SELECT w.api10, w.status::text, w.basin_slug, ST_Transform(w.surface, 3857) FROM public.wells w, bounds
    WHERE z > 8 AND w.surface IS NOT NULL AND w.surface && ST_Transform(bounds.geom, 4326)
  ),
  cells AS (
    SELECT src.api10, src.status, src.basin_slug, ST_AsMVTGeom(src.geom, bounds.geom, ext.e, 16, true) AS geom
    FROM src, bounds, ext
  ),
  rows AS (
    SELECT DISTINCT ON (ST_X(geom), ST_Y(geom)) api10, status, basin_slug, geom FROM cells WHERE geom IS NOT NULL
    ORDER BY ST_X(geom), ST_Y(geom), (status = 'producing') DESC
  )
  SELECT ST_AsMVT(rows, 'wells', (SELECT e FROM ext), 'geom') FROM rows;
$$;
