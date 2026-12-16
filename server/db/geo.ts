import { customType } from "drizzle-orm/pg-core";

type GeometryKind = "Point" | "LineString" | "MultiPolygon" | "Geometry";

/**
 * PostGIS geometry column stored in EPSG:4326.
 * Reads come back as EWKB hex from the driver, so queries that need coordinates
 * select ST_AsGeoJSON / ST_X / ST_Y explicitly. Writes accept EWKT ("SRID=4326;POINT(lng lat)").
 */
export const geometry = (name: string, kind: GeometryKind = "Geometry") =>
  customType<{ data: string; driverData: string }>({
    dataType() {
      return `geometry(${kind}, 4326)`;
    },
  })(name);

export function pointEwkt(lng: number, lat: number) {
  return `SRID=4326;POINT(${lng} ${lat})`;
}

export function lineEwkt(coords: [number, number][]) {
  return `SRID=4326;LINESTRING(${coords.map(([lng, lat]) => `${lng} ${lat}`).join(", ")})`;
}
