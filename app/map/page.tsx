import { MapLoader } from "@/components/maps/map-loader";
import { getMapData } from "@/lib/data";
import { parseBasin } from "@/lib/query";

export const metadata = { title: "Interactive Map" };

function num(value: string | string[] | undefined, min: number, max: number) {
  const parsed = typeof value === "string" ? Number(value) : NaN;
  return Number.isFinite(parsed) && parsed >= min && parsed <= max ? parsed : null;
}

export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const params = await searchParams;
  const basin = parseBasin(params.basin);
  const api = typeof params.api === "string" ? params.api : undefined;
  const longitude = num(params.lng, -180, 180);
  const latitude = num(params.lat, -90, 90);
  const focus = longitude != null && latitude != null ? { longitude, latitude, zoom: num(params.zoom, 3, 18) ?? 12 } : undefined;
  const data = await getMapData(basin);
  return <MapLoader opportunities={data.opportunities} wells={data.wells} basin={basin} highlightApi={api} focus={focus} live={data.live} />;
}
