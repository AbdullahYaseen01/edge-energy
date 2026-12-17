import type { StyleSpecification } from "maplibre-gl";

export type BasemapId = "bright" | "dark" | "light" | "satellite" | "terrain";

// OpenFreeMap serves OpenStreetMap vector styles with no API key and allows commercial use.
// CARTO's basemaps now return an "API key required" tile without a key.
const VECTOR_STYLES: Partial<Record<BasemapId, string>> = {
  bright: "https://tiles.openfreemap.org/styles/bright",
  dark: "https://tiles.openfreemap.org/styles/dark",
  light: "https://tiles.openfreemap.org/styles/positron",
};

const SOURCES: Record<"satellite" | "terrain", { tiles: string[]; attribution: string }> = {
  satellite: {
    tiles: ["https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}"],
    attribution: "Tiles © Esri",
  },
  terrain: {
    tiles: ["https://server.arcgisonline.com/ArcGIS/rest/services/World_Topo_Map/MapServer/tile/{z}/{y}/{x}"],
    attribution: "Tiles © Esri",
  },
};

export function basemapStyle(id: BasemapId): StyleSpecification | string {
  if (id === "bright" || id === "dark" || id === "light") return VECTOR_STYLES[id] as string;
  const source = SOURCES[id];
  return {
    version: 8,
    sources: {
      basemap: { type: "raster", tiles: source.tiles, tileSize: 256, attribution: source.attribution },
    },
    layers: [{ id: "basemap", type: "raster", source: "basemap" }],
  };
}
