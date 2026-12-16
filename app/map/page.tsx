import { MapLoader } from "@/components/maps/map-loader";
import { getMapData } from "@/lib/data";
import { parseBasin } from "@/lib/query";

export const metadata = { title: "Interactive Map" };

export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const params = await searchParams;
  const basin = parseBasin(params.basin);
  const api = typeof params.api === "string" ? params.api : undefined;
  const data = await getMapData(basin);
  return <MapLoader opportunities={data.opportunities} wells={data.wells} basin={basin} highlightApi={api} live={data.live} />;
}
