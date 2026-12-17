"use client";

import Link from "next/link";
import { PageHeader } from "@/components/shared/page-header";
import { StatusPill } from "@/components/shared/indicators";
import { Timeline } from "@/components/shared/chart-card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import type { getTract } from "@/server/services/agents";

type TractData = NonNullable<Awaited<ReturnType<typeof getTract>>>;

const FACT_TONE: Record<string, "positive" | "pending" | "risk" | "default"> = {
  auto_accepted: "positive",
  human_verified: "positive",
  current: "positive",
  needs_review: "pending",
  provisional: "pending",
  rejected: "risk",
};

export function TractDetail({ data, initialTab }: { data: TractData; initialTab: string }) {
  const { tract, interests, conveyances, conflicts, audit } = data;
  const documents = [...new Map(conveyances.map((row) => [row.documentId, row])).values()];
  const total = interests.reduce((sum, row) => sum + (row.interestType === "mineral" ? row.decimal ?? 0 : 0), 0);
  return (
    <div className="mx-auto max-w-[1440px] p-4 lg:p-6">
      <PageHeader
        eyebrow={`Tract · ${tract.stateCode}${tract.countyFips ? ` · ${tract.countyFips}` : ""}`}
        title={tract.tractKey}
        description={`${tract.legalDescription}${tract.grossAcres ? ` · ${tract.grossAcres} gross acres` : ""}`}
      />
      {conflicts.length ? (
        <div className="mb-4 rounded-md border border-risk/40 bg-risk/10 p-3 text-sm">
          <p className="font-medium">Open title conflicts</p>
          <ul className="mt-1 list-disc pl-5">{conflicts.map((conflict) => <li key={conflict}>{conflict}</li>)}</ul>
          <Link href="/review" className="mt-1 inline-block text-xs text-primary">Resolve in the review queue</Link>
        </div>
      ) : null}
      <Tabs defaultValue={["ownership", "documents", "audit"].includes(initialTab) ? initialTab : "ownership"}>
        <TabsList>
          {["ownership", "documents", "audit"].map((tab) => <TabsTrigger key={tab} value={tab} className="capitalize">{tab}</TabsTrigger>)}
        </TabsList>
        <TabsContent value="ownership" className="grid gap-4 lg:grid-cols-2">
          <div className="surface-card p-4">
            <h2 className="mb-1 text-sm font-semibold">Current owners</h2>
            <p className="mb-3 text-xs text-muted-foreground">Computed with exact fractions from the conveyances below. Mineral total {total.toFixed(8)}.</p>
            <ul className="space-y-2 text-sm">
              {interests.map((row) => (
                <li key={`${row.ownerId}-${row.interestType}`} className="border-b py-2">
                  <div className="flex items-center justify-between gap-2">
                    <Link href={`/owners/${row.ownerId}`} className="font-medium">{row.name}</Link>
                    <StatusPill tone={FACT_TONE[row.status] ?? "default"}>{row.status}</StatusPill>
                  </div>
                  <p className="num text-xs text-muted-foreground">
                    {row.interestType} · {row.fraction ?? "—"} · {row.decimal != null ? row.decimal.toFixed(8) : "—"}
                    {row.nri != null ? ` · NRI ${row.nri.toFixed(8)}` : ""}{row.nra != null ? ` · ${row.nra.toFixed(2)} NRA` : ""}
                    {row.inherited ? " · inherited" : ""}{row.heldByDecedent ? " · held by decedent" : ""}
                  </p>
                </li>
              ))}
              {interests.length === 0 ? <li className="text-muted-foreground">No computed interests yet.</li> : null}
            </ul>
          </div>
          <div className="surface-card p-4">
            <h2 className="mb-3 text-sm font-semibold">Chain of title</h2>
            <Timeline
              items={conveyances.map((row) => ({
                id: row.id,
                title: `${row.kind}${row.fractionText ? ` · ${row.fractionText}` : ""}`,
                meta: `${row.effectiveDate ?? "undated"} · ${row.status}`,
                body: `${row.grantors.map((party) => party.name).join(", ") || "—"} → ${row.grantees.map((party) => party.name).join(", ") || "—"} (${row.title})`,
              }))}
            />
          </div>
        </TabsContent>
        <TabsContent value="documents">
          <ul className="grid gap-2 md:grid-cols-2">
            {documents.map((row) => (
              <li key={row.documentId} className="surface-card p-3 text-sm">
                <span className="font-medium">{row.title}</span>
                <span className="block text-xs text-muted-foreground">{row.kind} · {row.effectiveDate ?? "undated"} · {row.status}</span>
                <a className="text-xs text-primary" href={`/api/documents/${row.documentId}`} target="_blank" rel="noreferrer">Extracted fields and citations</a>
              </li>
            ))}
            {documents.length === 0 ? <li className="text-sm text-muted-foreground">No documents on this tract.</li> : null}
          </ul>
        </TabsContent>
        <TabsContent value="audit">
          <Timeline
            items={audit.map((run) => ({
              id: run.id,
              title: `${run.agent} · ${run.status}`,
              meta: `${new Date(run.startedAt).toISOString().slice(0, 16).replace("T", " ")} · ${run.model ?? "rules"} · ${run.promptVersion ?? "—"} · $${run.costUsd.toFixed(4)}`,
              body: run.error ?? run.documentTitle ?? undefined,
            }))}
          />
        </TabsContent>
      </Tabs>
    </div>
  );
}
