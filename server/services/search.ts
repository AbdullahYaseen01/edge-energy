import "server-only";

import { sql } from "drizzle-orm";
import { DEFAULT_ORG_ID } from "@/server/auth";
import { getDb } from "@/server/db/client";
import type { SearchItem } from "@/types";

type Row = Record<string, unknown>;

function formatApi(api: string) {
  return `${api.slice(0, 2)}-${api.slice(2, 5)}-${api.slice(5)}`;
}

function mapHref(params: Record<string, string | number | null | undefined>) {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) if (value != null) query.set(key, String(value));
  return `/map?${query.toString()}`;
}

/**
 * The API-number prefix to search, or null. Accepts "42-329-12345", "4232912345", or a county+unique "32912345"
 * (Texas assumed). API numbers are digits only, so the btree range [prefix, prefix + 9s] finds every match.
 */
export function apiPrefix(q: string): string | null {
  const digits = q.replace(/[\s-]/g, "");
  if (!/^\d{5,14}$/.test(digits)) return null;
  const full = digits.length === 8 && !digits.startsWith("42") && !digits.startsWith("17") ? `42${digits}` : digits;
  return full.slice(0, 10);
}

/** Wells by API number, leases, operators, counties and owners found in documents, from the database. */
export async function searchReal(q: string, { owners: includeOwners }: { owners: boolean }): Promise<SearchItem[]> {
  const term = q.trim();
  if (term.length < 2) return [];
  const db = getDb();
  const like = `%${term.replace(/[%_\\]/g, (char) => `\\${char}`)}%`;
  const prefix = apiPrefix(term);
  const [wells, leases, operators, counties, owners] = await Promise.all([
    prefix
      ? db.execute(sql`
          SELECT w.api10, w.status::text AS status, o.name AS operator, c.name AS county, ST_X(w.surface) AS lng, ST_Y(w.surface) AS lat
          FROM wells w LEFT JOIN operators o ON o.id = w.operator_id LEFT JOIN counties_parishes c ON c.fips = w.county_fips
          WHERE w.api10 >= ${prefix} AND w.api10 <= ${prefix.padEnd(10, "9")} ORDER BY w.api10 LIMIT 8`)
      : Promise.resolve([] as Row[]),
    db.execute(sql`
      SELECT l.state_lease_id AS key, l.name, o.name AS operator, ST_X(w.surface) AS lng, ST_Y(w.surface) AS lat, w.api10
      FROM leases l LEFT JOIN operators o ON o.id = l.operator_id
      LEFT JOIN LATERAL (SELECT surface, api10 FROM wells WHERE lease_id = l.id AND surface IS NOT NULL LIMIT 1) w ON TRUE
      WHERE l.name ILIKE ${like} OR l.state_lease_id ILIKE ${like}
      ORDER BY (l.name ILIKE ${`${term}%`}) DESC, l.name LIMIT 6`),
    db.execute(sql`
      SELECT o.id::text AS id, o.name, (SELECT count(*)::int FROM wells w WHERE w.operator_id = o.id) AS wells
      FROM operators o WHERE o.name ILIKE ${like} OR o.normalized_name ILIKE ${like}
      ORDER BY wells DESC, o.name LIMIT 6`),
    db.execute(sql`
      SELECT fips, name, state_code AS state, kind, ST_X(ST_Centroid(geom)) AS lng, ST_Y(ST_Centroid(geom)) AS lat
      FROM counties_parishes WHERE name ILIKE ${like} AND geom IS NOT NULL ORDER BY name LIMIT 5`),
    // Owner names are personal data: analysts and admins only, as RLS enforces for direct clients.
    includeOwners
      ? db.execute(sql`SELECT id::text AS id, name, entity_kind AS kind FROM owners WHERE org_id = ${DEFAULT_ORG_ID} AND name ILIKE ${like} ORDER BY name LIMIT 6`)
      : Promise.resolve([] as Row[]),
  ]);
  const items: SearchItem[] = [];
  for (const row of wells as Row[]) {
    const api = formatApi(String(row.api10));
    items.push({
      id: `well-${row.api10}`,
      group: "Wells",
      label: api,
      hint: [row.operator ?? "Operator not reported", row.county ? `${row.county} County` : null, String(row.status).replace("_", " ")].filter(Boolean).join(" · "),
      href: mapHref({ api, lng: row.lng as number, lat: row.lat as number, zoom: 13 }),
      keywords: api,
    });
  }
  for (const row of operators as Row[]) {
    items.push({ id: `op-${row.id}`, group: "Operators", label: String(row.name), hint: `${Number(row.wells).toLocaleString("en-US")} wells`, href: `/operators/${row.id}`, keywords: String(row.name) });
  }
  for (const row of counties as Row[]) {
    items.push({
      id: `county-${row.fips}`,
      group: "Counties",
      label: `${row.name} ${row.kind === "parish" ? "Parish" : "County"}, ${row.state}`,
      hint: "Open on the map",
      href: mapHref({ lng: row.lng as number, lat: row.lat as number, zoom: 9 }),
      keywords: String(row.name),
    });
  }
  for (const row of owners as Row[]) {
    items.push({ id: `owner-${row.id}`, group: "Owners", label: String(row.name), hint: `${row.kind} · found in recorded documents`, href: `/owners/${row.id}`, keywords: String(row.name) });
  }
  // Leases last: one operator or county name matches many leases, and Enter opens the first result.
  for (const row of leases as Row[]) {
    items.push({
      id: `lease-${row.key}`,
      group: "Leases",
      label: `${row.name ?? "Unnamed lease"} (${row.key})`,
      hint: `${row.operator ?? "Operator not reported"}${row.lng == null ? " · no located well" : ""}`,
      href: row.lng == null ? `/map` : mapHref({ api: formatApi(String(row.api10)), lng: row.lng as number, lat: row.lat as number, zoom: 13 }),
      keywords: String(row.name ?? ""),
    });
  }
  return items;
}
