import { z } from "zod";

export const basinParam = z.enum(["haynesville", "permian", "eagle-ford", "barnett", "all"]).default("all");
export const wellStatusParam = z.enum(["producing", "permitted", "duc", "plugged", "drilling", "shut_in", "unknown"]);
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "expected YYYY-MM-DD");

/** "west,south,east,north" in degrees. */
export const bboxParam = z
  .string()
  .transform((value) => value.split(",").map(Number))
  .refine((parts) => parts.length === 4 && parts.every(Number.isFinite), "bbox must be west,south,east,north")
  .refine(([w, s, e, n]) => w! < e! && s! < n! && w! >= -180 && e! <= 180 && s! >= -90 && n! <= 90, "bbox is out of range")
  .transform(([west, south, east, north]) => ({ west: west!, south: south!, east: east!, north: north! }));

export const pageParams = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(5000).default(100),
});

export const wellsQuery = pageParams.extend({
  basin: basinParam,
  county: z.string().regex(/^\d{5}$/, "county is a 5-digit FIPS code").optional(),
  operator: z.string().uuid().optional(),
  status: z.union([wellStatusParam, z.array(wellStatusParam)]).optional().transform((value) => (value == null ? undefined : Array.isArray(value) ? value : [value])),
  spudFrom: isoDate.optional(),
  spudTo: isoDate.optional(),
  bbox: bboxParam.optional(),
  sort: z.enum(["api", "spud_date", "name"]).default("api"),
  order: z.enum(["asc", "desc"]).default("asc"),
});
export type WellsQuery = z.infer<typeof wellsQuery>;

export const apiNumberParam = z
  .string()
  .transform((value) => value.replace(/\D/g, ""))
  .refine((digits) => digits.length >= 10, "API number needs at least 10 digits")
  .transform((digits) => digits.slice(0, 10));

export const permitsQuery = pageParams.extend({
  basin: basinParam,
  county: z.string().regex(/^\d{5}$/).optional(),
  operator: z.string().uuid().optional(),
  days: z.coerce.number().pipe(z.union([z.literal(30), z.literal(90), z.literal(180)])).default(90),
  bbox: bboxParam.optional(),
});
export type PermitsQuery = z.infer<typeof permitsQuery>;

export const operatorsQuery = pageParams.extend({
  q: z.string().trim().max(120).optional(),
  basin: basinParam,
});
export type OperatorsQuery = z.infer<typeof operatorsQuery>;

export const productionParams = z.object({
  entity: z.string().regex(/^(well|lease):[A-Za-z0-9-]+$/, "entity is well:<api10> or lease:<STATE-ID>"),
});

export const pricesQuery = z.object({
  from: isoDate.optional(),
  to: isoDate.optional(),
  interval: z.enum(["daily", "monthly"]).default("daily"),
});
export type PricesQuery = z.infer<typeof pricesQuery>;

export const marketQuery = z.object({ basin: basinParam, weeks: z.coerce.number().int().min(4).max(104).default(16) });

export const runsQuery = pageParams.extend({ source: z.string().max(40).optional() });

export const tileParams = z.object({
  z: z.coerce.number().int().min(0).max(22),
  x: z.coerce.number().int().min(0),
  y: z.coerce.number().int().min(0),
}).refine(({ z: zoom, x, y }) => x < 2 ** zoom && y < 2 ** zoom, "tile is outside the zoom level");

export const geojsonQuery = z.object({
  layer: z.enum(["wells", "permits", "laterals", "counties", "basins"]),
  bbox: bboxParam.optional(),
  days: z.coerce.number().int().min(1).max(365).default(180),
  limit: z.coerce.number().int().min(1).max(20000).default(5000),
});

/* ---------- output schemas ---------- */

export const wellRow = z.object({
  id: z.string(),
  api: z.string(),
  name: z.string().nullable(),
  stateCode: z.string(),
  countyFips: z.string().nullable(),
  countyName: z.string().nullable(),
  basin: z.string().nullable(),
  operatorId: z.string().nullable(),
  operator: z.string().nullable(),
  status: z.string(),
  wellType: z.string(),
  orientation: z.string(),
  lat: z.number().nullable(),
  lng: z.number().nullable(),
  spudDate: z.string().nullable(),
  completionDate: z.string().nullable(),
  formation: z.string().nullable(),
  updatedAt: z.string(),
});
export type WellRow = z.infer<typeof wellRow>;

export const permitRow = z.object({
  id: z.string(),
  permitNumber: z.string(),
  stateCode: z.string(),
  api: z.string().nullable(),
  wellName: z.string().nullable(),
  operatorId: z.string().nullable(),
  operator: z.string().nullable(),
  countyFips: z.string().nullable(),
  countyName: z.string().nullable(),
  basin: z.string().nullable(),
  permitType: z.string().nullable(),
  filedDate: z.string().nullable(),
  approvedDate: z.string().nullable(),
  proposedDepthFt: z.number().nullable(),
  lat: z.number().nullable(),
  lng: z.number().nullable(),
});
export type PermitRow = z.infer<typeof permitRow>;

export const productionPoint = z.object({
  month: z.string(),
  oilBbl: z.number(),
  gasMcf: z.number(),
  waterBbl: z.number().nullable(),
  daysProduced: z.number().nullable(),
});
export type ProductionPoint = z.infer<typeof productionPoint>;

export function paged<T extends z.ZodTypeAny>(item: T) {
  return z.object({ items: z.array(item), page: z.number(), pageSize: z.number(), total: z.number(), asOf: z.string() });
}
