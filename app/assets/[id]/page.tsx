import { notFound } from "next/navigation";
import { AssetDetail } from "@/components/asset/asset-detail";
import { getOpportunity } from "@/lib/data";

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const asset = await getOpportunity(id);
  return { title: asset?.assetId ?? "Asset" };
}

export default async function Page({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { id } = await params;
  const query = await searchParams;
  const asset = await getOpportunity(id);
  if (!asset) notFound();
  const tab = typeof query.tab === "string" ? query.tab : "overview";
  return <AssetDetail asset={asset} initialTab={tab} />;
}
