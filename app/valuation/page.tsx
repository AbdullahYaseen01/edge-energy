import { ValuationStudio } from "@/components/valuation/valuation-studio";
import { getOpportunities, getOpportunity } from "@/lib/data";

export const metadata = { title: "Valuation Studio" };

export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const params = await searchParams;
  const assets = await getOpportunities({ hideClosed: true, scoreMin: 60 });
  const requested = typeof params.asset === "string" ? params.asset : assets[0]?.id;
  const asset = requested ? await getOpportunity(requested) : null;
  if (!asset) return <p className="p-6 text-sm">No asset is available to value.</p>;
  return <ValuationStudio assets={assets} initial={asset} />;
}
