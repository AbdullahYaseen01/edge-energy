import { ALL_BASINS_VIEW, BASIN_META, COUNTIES } from "@/lib/constants";
import type { BasinId } from "@/types";

export function haversineMiles(aLat: number, aLng: number, bLat: number, bLng: number) {
  const earth = 3958.8;
  const toRad = (value: number) => (value * Math.PI) / 180;
  const dLat = toRad(bLat - aLat);
  const dLng = toRad(bLng - aLng);
  const lat1 = toRad(aLat);
  const lat2 = toRad(bLat);
  const h =
    Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
  return 2 * earth * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function destination(lat: number, lng: number, bearingDeg: number, miles: number): [number, number] {
  const earth = 3958.8;
  const angular = miles / earth;
  const bearing = (bearingDeg * Math.PI) / 180;
  const lat1 = (lat * Math.PI) / 180;
  const lng1 = (lng * Math.PI) / 180;
  const lat2 = Math.asin(
    Math.sin(lat1) * Math.cos(angular) + Math.cos(lat1) * Math.sin(angular) * Math.cos(bearing),
  );
  const lng2 =
    lng1 +
    Math.atan2(
      Math.sin(bearing) * Math.sin(angular) * Math.cos(lat1),
      Math.cos(angular) - Math.sin(lat1) * Math.sin(lat2),
    );
  return [(lng2 * 180) / Math.PI, (lat2 * 180) / Math.PI];
}

export function pointInPolygon(lng: number, lat: number, ring: [number, number][]) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) {
    const xi = ring[i]![0];
    const yi = ring[i]![1];
    const xj = ring[j]![0];
    const yj = ring[j]![1];
    const intersect = yi > lat !== yj > lat && lng < ((xj - xi) * (lat - yi)) / (yj - yi + 0.0000001) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

export function viewForBasin(basin: BasinId | "all") {
  if (basin === "all") return { longitude: ALL_BASINS_VIEW.center[0], latitude: ALL_BASINS_VIEW.center[1], zoom: ALL_BASINS_VIEW.zoom };
  const meta = BASIN_META[basin];
  return { longitude: meta.center[0], latitude: meta.center[1], zoom: meta.zoom };
}

export const BASIN_POLYGONS: Record<BasinId, [number, number][]> = {
  haynesville: [
    [-94.75, 31.55],
    [-94.7, 32.85],
    [-93.15, 32.95],
    [-93.05, 31.85],
    [-93.85, 31.35],
    [-94.75, 31.55],
  ],
  permian: [
    [-104.05, 31.05],
    [-103.95, 32.55],
    [-101.15, 32.55],
    [-101.2, 31.05],
    [-102.4, 30.85],
    [-104.05, 31.05],
  ],
  "eagle-ford": [
    [-100.05, 27.85],
    [-99.7, 29.25],
    [-97.15, 29.55],
    [-97.2, 28.15],
    [-98.55, 27.55],
    [-100.05, 27.85],
  ],
  barnett: [
    [-98.05, 32.25],
    [-97.95, 33.55],
    [-96.9, 33.5],
    [-96.95, 32.2],
    [-98.05, 32.25],
  ],
};

export function countyPolygon(name: string, state: "TX" | "LA"): [number, number][] {
  const county = COUNTIES.find((item) => item.name === name && item.state === state);
  if (!county) return [];
  const radius = county.spread * 0.72;
  const ring: [number, number][] = [];
  for (let step = 0; step < 6; step += 1) {
    const angle = (Math.PI / 3) * step - Math.PI / 2;
    const lng = county.lng + (Math.cos(angle) * radius) / Math.cos((county.lat * Math.PI) / 180);
    const lat = county.lat + Math.sin(angle) * radius * 0.85;
    ring.push([lng, lat]);
  }
  const first = ring[0];
  if (first) ring.push(first);
  return ring;
}

export function sectionGrid(west: number, south: number, east: number, north: number, maxCells = 280) {
  const midLat = (south + north) / 2;
  const mileLng = 1 / (69.172 * Math.cos((midLat * Math.PI) / 180));
  const mileLat = 1 / 69.0;
  const polygons: [number, number][][] = [];
  const startLng = Math.floor(west / mileLng) * mileLng;
  const startLat = Math.floor(south / mileLat) * mileLat;
  for (let lng = startLng; lng < east && polygons.length < maxCells; lng += mileLng) {
    for (let lat = startLat; lat < north && polygons.length < maxCells; lat += mileLat) {
      polygons.push([
        [lng, lat],
        [lng + mileLng, lat],
        [lng + mileLng, lat + mileLat],
        [lng, lat + mileLat],
        [lng, lat],
      ]);
    }
  }
  return polygons;
}
