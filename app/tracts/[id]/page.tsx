import { notFound } from "next/navigation";
import { TractDetail } from "@/components/asset/tract-detail";
import { requireRole } from "@/server/auth";
import { realDataEnabled } from "@/server/env";
import { getTract } from "@/server/services/agents";

export const dynamic = "force-dynamic";
export const metadata = { title: "Tract" };

export default async function Page({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { id } = await params;
  const query = await searchParams;
  if (!realDataEnabled() || !/^[0-9a-f-]{36}$/i.test(id)) notFound();
  await requireRole("analyst").catch(() => notFound());
  const tract = await getTract(id);
  if (!tract) notFound();
  return <TractDetail data={tract} initialTab={typeof query.tab === "string" ? query.tab : "ownership"} />;
}
