import { Suspense } from "react";
import { Explorer } from "@/components/explorer/explorer";
import { getOpportunities } from "@/lib/data";
import { parseBasin } from "@/lib/query";

export const metadata = { title: "Opportunity Explorer" };

export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const params = await searchParams;
  const basin = parseBasin(params.basin);
  const county = typeof params.county === "string" ? params.county : "";
  const operator = typeof params.operator === "string" ? params.operator : "";
  const state = params.state === "TX" || params.state === "LA" ? params.state : "all";
  const opportunities = await getOpportunities({ basin, hideClosed: false });
  return (
    <Suspense>
      <Explorer opportunities={opportunities} initialCounty={county} initialOperator={operator} initialState={state} />
    </Suspense>
  );
}
