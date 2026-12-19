import { MarketView } from "@/components/market/market-view";
import { TypeCurves } from "@/components/market/type-curves";
import { getMarket, getTypeCurves } from "@/lib/data";
import { parseBasin } from "@/lib/query";

export const metadata = { title: "Market Intelligence" };

export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const params = await searchParams;
  const basin = parseBasin(params.basin);
  const [data, curves] = await Promise.all([getMarket(basin), getTypeCurves(basin)]);
  return (
    <>
      <MarketView data={data} />
      {curves.length ? <div className="mx-auto max-w-[1440px] px-4 pb-6 lg:px-6"><TypeCurves curves={curves} /></div> : null}
    </>
  );
}
