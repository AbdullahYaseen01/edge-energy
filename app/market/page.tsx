import { MarketView } from "@/components/market/market-view";
import { getMarket } from "@/lib/data";
import { parseBasin } from "@/lib/query";

export const metadata = { title: "Market Intelligence" };

export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const params = await searchParams;
  const data = await getMarket(parseBasin(params.basin));
  return <MarketView data={data} />;
}
