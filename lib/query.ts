import { BASIN_ORDER } from "@/lib/constants";
import type { BasinId, DateRangeKey } from "@/types";

export function parseBasin(value: string | string[] | undefined): BasinId | "all" {
  const raw = Array.isArray(value) ? value[0] : value;
  if (raw && (BASIN_ORDER as string[]).includes(raw)) return raw as BasinId;
  return "all";
}

export function parseRange(value: string | string[] | undefined): DateRangeKey {
  const raw = Array.isArray(value) ? value[0] : value;
  if (raw === "7d" || raw === "30d" || raw === "90d" || raw === "12m" || raw === "ytd") return raw;
  return "30d";
}

export function buildQuery(pathname: string, current: URLSearchParams, patch: Record<string, string | null>) {
  const next = new URLSearchParams(current.toString());
  Object.entries(patch).forEach(([key, value]) => {
    if (value == null || value === "" || value === "all") next.delete(key);
    else next.set(key, value);
  });
  const query = next.toString();
  return query ? `${pathname}?${query}` : pathname;
}
