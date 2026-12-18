"use client";

import { HeatmapLayer } from "@deck.gl/aggregation-layers";
import { GeoJsonLayer, PathLayer, PolygonLayer, ScatterplotLayer, TextLayer } from "@deck.gl/layers";
import { MapboxOverlay } from "@deck.gl/mapbox";
import { useEffect, useMemo, useRef, useState } from "react";
import MapView, { Layer, NavigationControl, ScaleControl, Source, useControl, type MapRef } from "react-map-gl/maplibre";
import "maplibre-gl/dist/maplibre-gl.css";
import Link from "next/link";
import Supercluster from "supercluster";
import { Button } from "@/components/ui/button";
import { BASIN_POLYGONS, countyPolygon, pointInPolygon, sectionGrid, viewForBasin } from "@/lib/geo";
import { basemapStyle, type BasemapId } from "@/lib/map/styles";
import { WELL_STATUS_META } from "@/lib/constants";
import { formatAcres, formatMoney, formatPct } from "@/lib/format";
import type { BasinId, OpportunitySummary, Well, WellStatus } from "@/types";
import { formatApi, status as wellStatus, useLiveLayers, type Bbox } from "./use-live-layers";

/** Below this zoom, wells are vector tiles (all of them, thinned per pixel); at or above it, full GeoJSON with laterals. */
const DETAIL_ZOOM = 10;
const TILE_LAYER = "wells-tiles";

function tileWell(api10: string, rawStatus: string, basin: string | null, lng: number, lat: number): Well {
  const api = formatApi(api10);
  return {
    id: `well-${api10}`, api, name: api, basin: (basin ?? "permian") as BasinId, state: api10.startsWith("17") ? "LA" : "TX", county: "", operator: "Loading…",
    status: wellStatus(rawStatus), lat, lng, permitDate: null, spudDate: null, completionDate: null, lateral: [], opportunityId: null, formation: "",
    recentOilBblPerDay: null, recentGasMcfPerDay: null,
  };
}

const WELL_COLOR: Record<WellStatus, [number, number, number]> = {
  producing: [45, 212, 191],
  permitted: [167, 139, 250],
  duc: [56, 189, 248],
  drilling: [245, 165, 36],
  plugged: [251, 113, 133],
  "shut-in": [148, 163, 184],
  unknown: [100, 116, 139],
};
const GLYPH: Record<WellStatus, string> = { producing: "●", permitted: "◆", duc: "■", drilling: "▲", plugged: "×", "shut-in": "○", unknown: "·" };

function DeckOverlay(props: ConstructorParameters<typeof MapboxOverlay>[0]) {
  const overlay = useControl<MapboxOverlay>(() => new MapboxOverlay({ interleaved: true }));
  overlay.setProps(props);
  return null;
}

export interface MapFocus { longitude: number; latitude: number; zoom: number }

export function MapExperience({ opportunities, wells: mockWells, basin, highlightApi, focus, live = false }: { opportunities: OpportunitySummary[]; wells: Well[]; basin: BasinId | "all"; highlightApi?: string; focus?: MapFocus; live?: boolean }) {
  const mapRef = useRef<MapRef>(null);
  const [bbox, setBbox] = useState<Bbox | null>(null);
  const [pulse, setPulse] = useState(0);
  const syncBbox = () => {
    const map = mapRef.current;
    const bounds = map?.getBounds();
    if (bounds) setBbox([bounds.getWest(), bounds.getSouth(), bounds.getEast(), bounds.getNorth()]);
    if (map) setSettledZoom(map.getZoom());
  };
  useEffect(() => {
    if (!live) return;
    const timer = window.setInterval(() => setPulse((value) => (value + 1) % 30), 60);
    return () => window.clearInterval(timer);
  }, [live]);
  // A search result opens the map on its spot; otherwise the map opens on the basin.
  const initial = focus ?? viewForBasin(basin);
  const skipBasinFly = useRef(Boolean(focus));
  const [view, setView] = useState({ longitude: initial.longitude, latitude: initial.latitude, zoom: initial.zoom });
  // Switch data sources only when a move ends, so a zoom animation does not flip between them mid-flight.
  const [settledZoom, setSettledZoom] = useState(initial.zoom);
  const detail = settledZoom >= DETAIL_ZOOM;
  const { wells: liveWells, points, outlines } = useLiveLayers(live, bbox, detail);
  const wells = live ? liveWells : mockWells;
  const tileUrl = `${window.location.origin}/api/map/tiles/{z}/{x}/{y}`;

  async function selectTileWell(api10: string, rawStatus: string, basin: string | null, lng: number, lat: number) {
    const base = tileWell(api10, rawStatus, basin, lng, lat);
    setSelected(base);
    const response = await fetch(`/api/wells/${api10}`).catch(() => null);
    const body = response?.ok ? ((await response.json()) as { well?: { name?: string | null; operator?: string | null; countyName?: string | null } }) : null;
    const info = body?.well;
    setSelected((current) => current && current.id === base.id ? { ...base, name: info?.name ?? base.name, operator: info?.operator ?? "Operator not reported", county: info?.countyName ?? "" } : current);
  }
  const [basemap, setBasemap] = useState<BasemapId>("bright");
  const [opacity, setOpacity] = useState(0.9);
  const [layersOn, setLayersOn] = useState({ opportunities: true, wells: true, permits: true, heat: false, laterals: true, sections: false, basins: true, counties: false });
  const [permitWindow, setPermitWindow] = useState<30 | 90 | 180>(90);
  const [selected, setSelected] = useState<OpportunitySummary | Well | null>(null);
  const [drawing, setDrawing] = useState(false);
  const [polygon, setPolygon] = useState<[number, number][]>([]);
  const [closed, setClosed] = useState(false);

  useEffect(() => {
    if (skipBasinFly.current) {
      skipBasinFly.current = false;
      return;
    }
    const next = viewForBasin(basin);
    mapRef.current?.flyTo({ center: [next.longitude, next.latitude], zoom: next.zoom, duration: 700 });
  }, [basin]);

  useEffect(() => {
    if (!highlightApi) return;
    const well = wells.find((item) => item.api === highlightApi);
    if (!well) return;
    // Never zoom out from a closer view (a search result opens at zoom 13); a wider view reloads thousands of wells.
    mapRef.current?.flyTo({ center: [well.lng, well.lat], zoom: Math.max(mapRef.current.getZoom(), 11), duration: 700 });
    setSelected(well);
  }, [highlightApi, wells]);

  const cutoff = Date.now() - permitWindow * 86400000;
  const permitWells = wells.filter((well) => (well.status === "permitted" || well.status === "drilling") && well.permitDate && Date.parse(well.permitDate) >= cutoff);
  const clusters = useMemo(() => {
    const index = new Supercluster<{ id: string; score: number }>({ radius: 48, maxZoom: 11 });
    index.load(opportunities.map((opportunity) => ({ type: "Feature" as const, properties: { id: opportunity.id, score: opportunity.score }, geometry: { type: "Point" as const, coordinates: [opportunity.lng, opportunity.lat] } })));
    const span = 180 / Math.pow(2, view.zoom);
    return index.getClusters([view.longitude - span, view.latitude - span * 0.6, view.longitude + span, view.latitude + span * 0.6], Math.round(view.zoom));
  }, [opportunities, view.longitude, view.latitude, view.zoom]);

  const inside = closed && polygon.length > 2 ? opportunities.filter((opportunity) => pointInPolygon(opportunity.lng, opportunity.lat, polygon)) : [];
  const fresh = permitWells.filter((well) => Date.parse(well.permitDate!) >= Date.now() - 30 * 86400000);
  const deckLayers = [
    live && layersOn.basins && outlines && new GeoJsonLayer({ id: "basins-live", data: outlines.basins as never, filled: true, stroked: true, getFillColor: [245, 165, 36, 18], getLineColor: [245, 165, 36, 120], lineWidthMinPixels: 1, opacity }),
    live && layersOn.counties && outlines && new GeoJsonLayer({ id: "counties-live", data: outlines.counties as never, filled: true, stroked: true, getFillColor: [56, 189, 248, 14], getLineColor: [56, 189, 248, 110], lineWidthMinPixels: 1, opacity }),
    !live && layersOn.basins && new PolygonLayer({ id: "basins", data: (Object.keys(BASIN_POLYGONS) as BasinId[]).map((id) => ({ polygon: BASIN_POLYGONS[id] })), getPolygon: (d: { polygon: [number, number][] }) => d.polygon, filled: true, stroked: true, getFillColor: [245, 165, 36, 18], getLineColor: [245, 165, 36, 120], lineWidthMinPixels: 1, opacity }),
    !live && layersOn.counties && new PolygonLayer({ id: "counties", data: [...new Map(opportunities.map((item) => [`${item.state}-${item.county}`, item])).values()].map((item) => ({ polygon: countyPolygon(item.county, item.state) })).filter((item) => item.polygon.length > 0), getPolygon: (d: { polygon: [number, number][] }) => d.polygon, filled: true, stroked: true, getFillColor: [56, 189, 248, 18], getLineColor: [56, 189, 248, 90], lineWidthMinPixels: 1, opacity }),
    layersOn.sections && view.zoom > 8 && new PolygonLayer({ id: "sections", data: sectionGrid(view.longitude - 0.4, view.latitude - 0.25, view.longitude + 0.4, view.latitude + 0.25).map((polygon) => ({ polygon })), getPolygon: (d: { polygon: [number, number][] }) => d.polygon, filled: false, stroked: true, getLineColor: [255, 255, 255, 40], lineWidthMinPixels: 1 }),
    layersOn.heat && new HeatmapLayer({ id: "heat", data: permitWells, getPosition: (well: Well) => [well.lng, well.lat], getWeight: 1, radiusPixels: 40 }),
    layersOn.laterals && new PathLayer<Well>({ id: "laterals", data: wells.filter((well) => well.lateral.length > 1), getPath: (well) => well.lateral, getColor: (well) => [...WELL_COLOR[well.status], 180], getWidth: 2, widthMinPixels: 1.5 }),
    layersOn.wells && new ScatterplotLayer<Well>({ id: "wells", data: wells.filter((well) => well.status !== "permitted"), getPosition: (well) => [well.lng, well.lat], getFillColor: (well) => WELL_COLOR[well.status], getRadius: 180, radiusMinPixels: 4, radiusMaxPixels: 9, pickable: true, opacity, onHover: () => undefined }),
    layersOn.wells && new TextLayer<Well>({ id: "glyphs", data: wells.filter((well) => well.status !== "permitted"), getPosition: (well) => [well.lng, well.lat], getText: (well) => GLYPH[well.status], getSize: 12, getColor: [11, 15, 23], fontFamily: "Inter, sans-serif" }),
    live && layersOn.permits && fresh.length > 0 && new ScatterplotLayer<Well>({ id: "permit-pulse", data: fresh, getPosition: (well) => [well.lng, well.lat], getLineColor: [167, 139, 250, Math.round(220 * (1 - pulse / 30))], stroked: true, filled: false, getRadius: 420 + pulse * 40, radiusMinPixels: (view.zoom < 8 ? 3 : 8) + pulse / 2, lineWidthMinPixels: 2, updateTriggers: { getLineColor: pulse, getRadius: pulse } }),
    layersOn.permits && new ScatterplotLayer<Well>({ id: "permits", data: permitWells, getPosition: (well) => [well.lng, well.lat], getLineColor: [167, 139, 250], stroked: true, filled: false, getRadius: 420, radiusMinPixels: view.zoom < 8 ? 3 : 8, lineWidthMinPixels: 2, pickable: true, opacity }),
    layersOn.opportunities && new ScatterplotLayer<(typeof clusters)[number]>({ id: "opps", data: clusters, getPosition: (feature) => feature.geometry.coordinates as [number, number], getFillColor: (feature) => isCluster(feature.properties) ? [245, 165, 36] : scoreColor(pointScore(feature.properties)), getRadius: (feature) => isCluster(feature.properties) ? 700 : 260, radiusMinPixels: 6, radiusMaxPixels: 18, pickable: true, opacity }),
    polygon.length > 0 && new PolygonLayer({ id: "lasso", data: [{ polygon: closed ? polygon : polygon }], getPolygon: (d: { polygon: [number, number][] }) => d.polygon, filled: true, stroked: true, getFillColor: [249, 115, 22, 40], getLineColor: [249, 115, 22, 220], lineWidthMinPixels: 2 }),
  ].filter(Boolean);

  return (
    <div className="relative h-[calc(100dvh-var(--shell-offset))]">
      <MapView
        ref={mapRef}
        initialViewState={initial}
        mapStyle={basemapStyle(basemap)}
        onMove={(event) => setView({ longitude: event.viewState.longitude, latitude: event.viewState.latitude, zoom: event.viewState.zoom })}
        onLoad={syncBbox}
        onMoveEnd={syncBbox}
        onClick={(event) => {
          if (!drawing) return;
          const next = [...polygon, [event.lngLat.lng, event.lngLat.lat] as [number, number]];
          setPolygon(next);
          setClosed(false);
        }}
        cursor={drawing ? "crosshair" : "grab"}
        style={{ width: "100%", height: "100%" }}
      >
        <DeckOverlay layers={deckLayers as never[]} onClick={(info) => {
          if (drawing) return;
          const object = info.object as { properties?: { id?: string; cluster?: boolean }; id?: string; api?: string } | undefined;
          if (!object) {
            // Zoomed out, wells are MapLibre tile dots, not deck objects: look for one within a few pixels of the click.
            const map = mapRef.current?.getMap();
            const hit = !detail && map?.getLayer(TILE_LAYER) && info.x != null && info.y != null
              ? map.queryRenderedFeatures([[info.x - 6, info.y - 6], [info.x + 6, info.y + 6]], { layers: [TILE_LAYER] })[0]
              : undefined;
            const coords = hit?.geometry.type === "Point" ? hit.geometry.coordinates : null;
            if (hit && coords) void selectTileWell(String(hit.properties.api10), String(hit.properties.status), (hit.properties.basin_slug as string | undefined) ?? null, coords[0], coords[1]);
            else setSelected(null);
            return;
          }
          if (object.properties?.cluster) return;
          const opportunity = opportunities.find((item) => item.id === (object.properties?.id ?? object.id));
          const well = wells.find((item) => item.id === object.id || item.api === object.api);
          setSelected(opportunity ?? well ?? null);
        }} />
        {live && layersOn.wells && !detail ? (
          <Source id="wells-tile-source" type="vector" tiles={[tileUrl]} minzoom={4} maxzoom={DETAIL_ZOOM}>
            <Layer
              id={TILE_LAYER}
              type="circle"
              source-layer="wells"
              paint={{
                "circle-color": ["match", ["get", "status"], "producing", "#2dd4bf", "permitted", "#a78bfa", "duc", "#38bdf8", "drilling", "#f5a524", "plugged", "#fb7185", "shut_in", "#94a3b8", "#64748b"],
                "circle-radius": ["interpolate", ["linear"], ["zoom"], 4, 1.7, 6, 2.1, 8, 2.6, 10, 3.5],
                "circle-opacity": opacity,
              }}
            />
          </Source>
        ) : null}
        <NavigationControl position="top-right" />
        <ScaleControl position="bottom-right" />
      </MapView>

      <div className="glass-panel absolute left-4 top-4 w-[280px] space-y-3 p-4">
        <div className="flex items-center justify-between"><p className="text-sm font-semibold">Layers</p><span className="text-[11px] text-muted-foreground" title="Acquisition targets in the current basin filter">{opportunities.length} targets</span></div>
        <p className="text-[11px] text-muted-foreground">Click any dot for details. Tick a layer to show it on the map.</p>
        {(Object.keys(layersOn) as (keyof typeof layersOn)[]).map((key) => (
          <label key={key} className="flex items-center justify-between text-sm capitalize"><span>{key === "heat" ? "Drilling heatmap" : key === "sections" ? "Section grid" : key}</span><input type="checkbox" checked={layersOn[key]} onChange={(event) => setLayersOn((current) => ({ ...current, [key]: event.target.checked }))} /></label>
        ))}
        <label className="block text-xs text-muted-foreground">Layer opacity<input type="range" min={0.2} max={1} step={0.05} value={opacity} onChange={(event) => setOpacity(Number(event.target.value))} className="mt-1 w-full" /></label>
        <div className="flex flex-wrap gap-1">
          {(["bright", "dark", "light", "satellite", "terrain"] as BasemapId[]).map((id) => <button key={id} type="button" className={`rounded-full px-2 py-1 text-[11px] capitalize ${basemap === id ? "bg-brand text-brand-ink" : "border"}`} onClick={() => setBasemap(id)}>{id}</button>)}
        </div>
        <label className="block text-xs text-muted-foreground">Permit window
          <input type="range" min={30} max={180} step={30} value={permitWindow} onChange={(event) => setPermitWindow(Number(event.target.value) as 30 | 90 | 180)} className="mt-1 w-full" />
          <span className="num">{permitWindow} days · {permitWells.length} permits</span>
        </label>
        <div className="flex gap-2">
          <Button size="sm" variant={drawing ? "default" : "outline"} onClick={() => { setDrawing((value) => !value); setClosed(false); if (drawing) setPolygon([]); }}>{drawing ? "Cancel draw" : "Select area"}</Button>
          {drawing ? <Button size="sm" variant="outline" onClick={() => setClosed(true)}>Close shape</Button> : null}
        </div>
        {drawing ? <p className="text-[11px] text-muted-foreground">Click points on the map to outline an area, then Close shape to total the targets inside.</p> : null}
        {live ? (
          <p className="text-[11px] text-muted-foreground" aria-live="polite">
            {points.isError
              ? <span className="text-risk">Couldn't load wells for this view. <button type="button" className="underline" onClick={() => points.refetch()}>Retry</button></span>
              : points.isFetching || points.isPending
                ? "Loading wells for this view…"
                : !detail
                  ? "Zoomed out, every well shows as a small dot (one per spot). Zoom in to load well names and laterals. Opportunities are sample data."
                  : wells.length === 0
                  ? "No wells or permits in this view yet. Pan to a configured county or run ingestion."
                  : `${wells.length.toLocaleString("en-US")} wells and permits in view. RRC well layers, Census TIGER counties, EIA basins. Opportunities are sample data.`}
          </p>
        ) : (
          <p className="text-[11px] text-muted-foreground">County areas are schematic extents for orientation. Swap in surveyed boundaries later without changing this screen.</p>
        )}
      </div>

      <div className="glass-panel absolute bottom-4 left-4 flex flex-wrap gap-3 px-3 py-2 text-[11px]">
        <span className="text-producing">● Producing</span>
        <span className="text-permitted">◆ Permitted</span>
        <span className="text-royalty">■ DUC</span>
        <span className="text-pending">▲ Drilling</span>
        <span className="text-risk">× Plugged</span>
        <span className="text-muted-foreground">Target dots: rose = lower score, teal = higher score</span>
      </div>

      {inside.length > 0 ? (
        <div className="glass-panel absolute bottom-4 left-1/2 -translate-x-1/2 px-4 py-3 text-sm">
          {inside.length} opportunities · {formatAcres(inside.reduce((total, item) => total + item.nra, 0))} NRA · {formatMoney(inside.reduce((total, item) => total + item.estimatedValue, 0), true)}
          <button type="button" className="ml-3 text-xs underline" onClick={() => { setPolygon([]); setClosed(false); }}>Clear</button>
        </div>
      ) : null}

      {selected && "assetId" in selected ? (
        <aside className="glass-panel absolute right-14 top-4 w-[320px] space-y-3 p-4">
          <p className="text-xs text-muted-foreground">Opportunity</p>
          <h2 className="text-lg font-semibold">{selected.assetId}</h2>
          <p className="text-sm text-muted-foreground">{selected.legalDescription}</p>
          <p className="num text-2xl">{formatMoney(selected.estimatedValue, true)}</p>
          <p className="text-sm">Offer {formatMoney(selected.recommendedOffer, true)} · {formatPct(selected.irr)} IRR · score {selected.score}</p>
          <Button asChild><Link href={`/assets/${selected.id}`}>Open full analysis</Link></Button>
        </aside>
      ) : null}
      {selected && "api" in selected ? (
        <aside className="glass-panel absolute right-14 top-4 w-[320px] space-y-2 p-4">
          <p className="text-xs text-muted-foreground">Well · {WELL_STATUS_META[selected.status].label}</p>
          <h2 className="font-semibold">{selected.name}</h2>
          <p className="num text-sm">{selected.api}</p>
          <p className="text-sm text-muted-foreground">{selected.operator} · {selected.county}</p>
          {selected.opportunityId ? <Button asChild><Link href={`/assets/${selected.opportunityId}`}>Open linked asset</Link></Button> : null}
        </aside>
      ) : null}
    </div>
  );
}

function isCluster(properties: object): boolean {
  return "cluster" in properties && Boolean((properties as { cluster?: boolean }).cluster);
}

function pointScore(properties: object): number {
  return "score" in properties ? Number((properties as { score?: number }).score) : 50;
}

function scoreColor(score = 50): [number, number, number] {
  if (score >= 85) return [45, 212, 191];
  if (score >= 70) return [245, 165, 36];
  return [251, 113, 133];
}
