"use client";

import Link from "next/link";
import { useMemo } from "react";
import Map, { Layer, NavigationControl, Source } from "react-map-gl/maplibre";
import "maplibre-gl/dist/maplibre-gl.css";
import { useTheme } from "next-themes";
import { ALL_BASINS_VIEW } from "@/lib/constants";
import { basemapStyle } from "@/lib/map/styles";

export interface Hotspot {
  id: string;
  lat: number;
  lng: number;
  score: number;
  label: string;
}

export default function HotspotMap({ points }: { points: Hotspot[] }) {
  const { resolvedTheme } = useTheme();
  const data = useMemo(
    () => ({
      type: "FeatureCollection" as const,
      features: points.map((point) => ({
        type: "Feature" as const,
        properties: { score: point.score, label: point.label },
        geometry: { type: "Point" as const, coordinates: [point.lng, point.lat] as [number, number] },
      })),
    }),
    [points],
  );

  return (
    <div className="relative h-[360px] overflow-hidden rounded-lg">
      <Map
        initialViewState={{ longitude: ALL_BASINS_VIEW.center[0], latitude: ALL_BASINS_VIEW.center[1], zoom: ALL_BASINS_VIEW.zoom }}
        mapStyle={basemapStyle(resolvedTheme === "light" ? "light" : "dark")}
        style={{ width: "100%", height: "100%" }}
        attributionControl={{ compact: true }}
      >
        <NavigationControl position="top-right" showCompass={false} />
        <Source id="hotspots" type="geojson" data={data}>
          <Layer
            id="hotspot-circles"
            type="circle"
            paint={{
              "circle-radius": 6,
              "circle-color": ["interpolate", ["linear"], ["get", "score"], 40, "#ff5c7a", 70, "#ff8a3d", 85, "#2ad39a"],
              "circle-stroke-width": 1,
              "circle-stroke-color": "#0b0f17",
              "circle-opacity": 0.92,
            }}
          />
        </Source>
      </Map>
      <Link href="/map" className="absolute bottom-3 left-3 rounded-md bg-brand px-3 py-1.5 text-xs font-semibold text-brand-ink">
        Open full map
      </Link>
    </div>
  );
}
