"use client";

import { keepPreviousData, useQuery } from "@tanstack/react-query";
import type { BasinId, Well, WellStatus } from "@/types";

export type Bbox = [number, number, number, number];

interface Feature<P> {
  geometry: { type: string; coordinates: unknown } | null;
  properties: P;
}
interface Collection<P> {
  type: "FeatureCollection";
  features: Feature<P>[];
}

const BASINS = new Set(["haynesville", "permian", "eagle-ford", "barnett"]);

export function status(raw: string | null): WellStatus {
  if (raw === "shut_in") return "shut-in";
  return raw === "producing" || raw === "permitted" || raw === "duc" || raw === "plugged" || raw === "drilling" ? raw : "unknown";
}

export function formatApi(api: string | null) {
  return api && api.length === 10 ? `${api.slice(0, 2)}-${api.slice(2, 5)}-${api.slice(5)}` : api ?? "";
}

async function layer<P>(name: string, bbox?: Bbox, extra = ""): Promise<Collection<P>> {
  const box = bbox ? `&bbox=${bbox.map((value) => value.toFixed(3)).join(",")}` : "";
  const response = await fetch(`/api/map/geojson?layer=${name}${box}${extra}`);
  if (!response.ok) throw new Error(`${name}: HTTP ${response.status}`);
  return response.json();
}

type WellProps = { api: string; name: string | null; status: string; basin: string | null; operator: string | null; county: string | null; spudDate: string | null };
type PermitProps = { permitNumber: string; api: string | null; name: string | null; operator: string | null; approvedDate: string | null; basin: string | null; county: string | null };

/** Rounds the viewport so small pans reuse the cached query. */
export function snapBbox(bbox: Bbox): Bbox {
  const step = 0.25;
  return [Math.floor(bbox[0] / step) * step, Math.floor(bbox[1] / step) * step, Math.ceil(bbox[2] / step) * step, Math.ceil(bbox[3] / step) * step];
}

export function toWells(wells: Collection<WellProps>, permits: Collection<PermitProps>, laterals: Collection<{ api: string }>): Well[] {
  const lateralByApi = new Map(laterals.features.map((feature) => [feature.properties.api, (feature.geometry?.coordinates ?? []) as [number, number][]]));
  const out: Well[] = [];
  for (const feature of wells.features) {
    const [lng, lat] = (feature.geometry?.coordinates ?? []) as number[];
    const props = feature.properties;
    if (lng == null || lat == null || !BASINS.has(props.basin ?? "")) continue;
    out.push({
      id: `well-${props.api}`, api: formatApi(props.api), name: props.name ?? formatApi(props.api), basin: props.basin as BasinId, state: props.api.startsWith("17") ? "LA" : "TX",
      county: props.county ?? "", operator: props.operator ?? "Operator not reported", status: status(props.status), lat, lng,
      permitDate: null, spudDate: props.spudDate, completionDate: null, lateral: lateralByApi.get(props.api) ?? [], opportunityId: null, formation: "",
      recentOilBblPerDay: null, recentGasMcfPerDay: null,
    });
  }
  for (const feature of permits.features) {
    const [lng, lat] = (feature.geometry?.coordinates ?? []) as number[];
    const props = feature.properties;
    if (lng == null || lat == null || !BASINS.has(props.basin ?? "")) continue;
    out.push({
      id: `permit-${props.permitNumber}`, api: formatApi(props.api) || `Permit ${props.permitNumber}`, name: props.name ?? `Permit ${props.permitNumber}`, basin: props.basin as BasinId,
      state: props.api?.startsWith("17") ? "LA" : "TX", county: props.county ?? "", operator: props.operator ?? "Operator not reported", status: "permitted", lat, lng,
      permitDate: props.approvedDate, spudDate: null, completionDate: null, lateral: [], opportunityId: null, formation: "", recentOilBblPerDay: null, recentGasMcfPerDay: null,
    });
  }
  return out;
}

const EMPTY = { type: "FeatureCollection", features: [] } as Collection<never>;

/** Zoomed out (detail false), wells come from vector tiles, so only permits load here; zoomed in, every well and lateral does. */
export function useLiveLayers(live: boolean, bbox: Bbox | null, detail: boolean) {
  const snapped = bbox ? snapBbox(bbox) : null;
  const points = useQuery({
    queryKey: ["map-points", snapped, detail],
    enabled: live && snapped != null,
    placeholderData: keepPreviousData,
    queryFn: async () => {
      const box = snapped ?? undefined;
      const [wells, permits, laterals] = await Promise.all([
        detail ? layer<WellProps>("wells", box, "&limit=20000") : EMPTY,
        layer<PermitProps>("permits", box, "&days=180&limit=5000"),
        detail ? layer<{ api: string }>("laterals", box, "&limit=20000") : EMPTY,
      ]);
      return toWells(wells, permits, laterals);
    },
  });
  const outlines = useQuery({
    queryKey: ["map-outlines"],
    enabled: live,
    staleTime: Infinity,
    queryFn: async () => ({ counties: await layer("counties"), basins: await layer("basins") }),
  });
  return { wells: points.data ?? [], points, outlines: outlines.data };
}
