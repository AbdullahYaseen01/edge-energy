import type { StyleSpecification } from "maplibre-gl";

export type BasemapId = "dark" | "light" | "satellite" | "terrain";

const SOURCES: Record<BasemapId, { tiles: string[]; attribution: string }> = {
  dark: {
    tiles: ["https://basemaps.cartocdn.com/dark_all/{z}/{x}/{y}@2x.png"],
    attribution: "© OpenStreetMap © CARTO",
  },
  light: {
    tiles: ["https://basemaps.cartocdn.com/light_all/{z}/{x}/{y}@2x.png"],
    attribution: "© OpenStreetMap © CARTO",
  },
  satellite: {
    tiles: ["https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}"],
    attribution: "Tiles © Esri",
  },
  terrain: {
    tiles: ["https://server.arcgisonline.com/ArcGIS/rest/services/World_Topo_Map/MapServer/tile/{z}/{y}/{x}"],
    attribution: "Tiles © Esri",
  },
};

export function basemapStyle(id: BasemapId): StyleSpecification {
  const source = SOURCES[id];
  return {
    version: 8,
    sources: {
      basemap: { type: "raster", tiles: source.tiles, tileSize: 256, attribution: source.attribution },
    },
    layers: [{ id: "basemap", type: "raster", source: "basemap" }],
  };
}
