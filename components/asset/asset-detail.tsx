"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { Area, AreaChart, CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { toast } from "sonner";
import { ChartCard } from "@/components/shared/chart-card";
import { ConfidenceBadge } from "@/components/shared/confidence-badge";
import { ScoreRing, StatusPill } from "@/components/shared/indicators";
import { PageHeader } from "@/components/shared/page-header";
import { Timeline } from "@/components/shared/chart-card";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { EngineProduction, EngineValuation, ScoreBreakdown, StatusBadge } from "@/components/asset/engine-panels";
import { ASSET_TYPE_META, BASIN_META, WELL_STATUS_META } from "@/lib/constants";
import { formatAcres, formatDate, formatDecimal, formatMoney, formatNumber, formatPct, formatPlace, signalLabel } from "@/lib/format";
import { npv, projectAsset } from "@/lib/valuation";
import { useWorkspace } from "@/store/workspace-store";
import type { OpportunityDetail } from "@/types";

export function AssetDetail({ asset, initialTab }: { asset: OpportunityDetail; initialTab: string }) {
  const addDeals = useWorkspace((state) => state.addDeals);
  const [offerOpen, setOfferOpen] = useState(false);
  const [docId, setDocId] = useState(asset.documents[0]?.id ?? "");
  const doc = asset.documents.find((item) => item.id === docId) ?? asset.documents[0];
  const forecast = useMemo(() => buildForecast(asset), [asset]);

  function addToPipeline() {
    addDeals([{
      id: `DEAL-NEW-${asset.id}`,
      opportunityId: asset.id,
      ownerId: asset.primaryOwnerId,
      stage: "identified",
      offer: Math.round(asset.recommendedOffer),
      value: Math.round(asset.estimatedValue),
      daysInStage: 0,
      nextAction: "Confirm title and the owner list",
      stageEnteredAt: new Date().toISOString(),
      closedPrice: null,
      assetId: asset.assetId,
      assetName: asset.name,
      ownerName: asset.primaryOwnerName,
      county: asset.county,
      state: asset.state,
      basin: asset.basin,
      assetType: asset.assetType,
      score: asset.score,
    }]);
    toast.success(`${asset.assetId} added to Identified`);
  }

  return (
    <div className="mx-auto max-w-[1440px] p-4 lg:p-6">
      <p className="mb-3 text-xs text-muted-foreground"><Link href="/opportunities" className="hover:text-foreground">Opportunity Explorer</Link> / {asset.assetId}</p>
      <PageHeader
        eyebrow={`${BASIN_META[asset.basin].label} · ${formatPlace(asset.county, asset.state, asset.countyKind)}`}
        title={asset.assetId}
        description={asset.legalDescription}
        actions={
          <div className="flex flex-wrap gap-2">
            <Button onClick={addToPipeline}>Add to Pipeline</Button>
            <Button variant="outline" onClick={() => setOfferOpen(true)}>Generate Offer Package</Button>
            <Button variant="outline" asChild><Link href={`/outreach?asset=${asset.id}`}>Approve Outreach</Link></Button>
          </div>
        }
      />
      <div className="mb-4 flex flex-wrap items-center gap-4">
        <ScoreRing score={asset.score} size={64} />
        <div className="text-sm">
          <p className="font-medium">{asset.operator}{asset.formation ? ` · ${asset.formation}` : ""}</p>
          <p className="text-muted-foreground">{ASSET_TYPE_META[asset.assetType].label} · {asset.producing ? "Producing" : "Undeveloped"}</p>
        </div>
        {asset.status ? <StatusBadge status={asset.status} /> : null}
        <ConfidenceBadge level={asset.confidence.level} sources={asset.confidence.sources} note={`As of ${formatDate(asset.confidence.asOf)}`} />
      </div>
      <Tabs defaultValue={initialTab}>
        <TabsList className="flex h-auto flex-wrap">
          {["overview", "ownership", "production", "valuation", "activity", "documents", "audit"].map((tab) => <TabsTrigger key={tab} value={tab} className="capitalize">{tab}</TabsTrigger>)}
        </TabsList>
        <TabsContent value="overview" className="grid gap-4 lg:grid-cols-3">
          {asset.engine ? <div className="lg:col-span-2"><ScoreBreakdown asset={asset} /></div> : null}
          <div className={`surface-card space-y-3 p-4 lg:col-span-2 ${asset.engine ? "hidden" : ""}`}>
            <h2 className="text-sm font-semibold">Why this target qualifies</h2>
            <p className="text-sm leading-6 text-muted-foreground">{asset.thesis}</p>
            <ul className="space-y-2">{asset.bullets.map((bullet) => <li key={bullet.text} className="rounded-md border p-3 text-sm"><p>{bullet.text}</p><p className="mt-1 text-xs text-muted-foreground">{bullet.source}</p></li>)}</ul>
          </div>
          <div className="grid grid-cols-2 gap-3 content-start">
            <Stat label="Est. value" value={formatMoney(asset.estimatedValue)} />
            <Stat label="Recommended offer" value={formatMoney(asset.recommendedOffer)} />
            <Stat label="PV10" value={formatMoney(asset.pv10)} />
            <Stat label="PV15" value={formatMoney(asset.pv15)} />
            <Stat label="IRR" value={formatPct(asset.irr)} />
            <Stat label="Payout" value={`${asset.payoutMonths} mo`} />
            <Stat label={ASSET_TYPE_META[asset.assetType].acreage} value={formatAcres(asset.nra)} />
            <Stat label="NRI" value={formatDecimal(asset.nri)} />
          </div>
        </TabsContent>
        <TabsContent value="ownership" className="grid gap-4 lg:grid-cols-2">
          <div className="surface-card p-4">
            <h2 className="mb-3 text-sm font-semibold">Ownership chain</h2>
            {asset.chain.length === 0 ? <p className="text-sm text-muted-foreground">Owners are not traced yet. The title agents fill this in from county deed and probate records. Until then the lease is valued for a reference interest.</p> : null}
            <ul className="space-y-3">
              {asset.chain.map((node) => (
                <li key={node.id} className="rounded-md border p-3" style={{ marginLeft: node.parentId ? 16 : 0 }}>
                  <p className="font-medium">{node.name}</p>
                  <p className="text-xs text-muted-foreground">{node.role}{node.share != null ? ` · ${(node.share * 100).toFixed(1)}% of the offered interest` : ""}</p>
                  <p className="mt-1 text-sm">{node.note}</p>
                  {node.ownerId ? <Link href={`/owners/${node.ownerId}`} className="text-xs text-primary">Open owner research</Link> : null}
                </li>
              ))}
            </ul>
          </div>
          <div className="surface-card p-4 text-sm">
            <h2 className="mb-3 font-semibold">Mineral vs surface</h2>
            <p>This file covers the mineral and royalty estate. Surface ownership is not included in the offer.</p>
            <dl className="mt-4 space-y-2">
              <div className="flex justify-between"><dt>Gross acres recited</dt><dd className="num">{formatAcres(asset.grossAcres)}</dd></div>
              <div className="flex justify-between"><dt>Net mineral acres</dt><dd className="num">{formatAcres(asset.netMineralAcres)}</dd></div>
              <div className="flex justify-between"><dt>Lease royalty</dt><dd className="num">{formatPct(asset.royaltyRate)}</dd></div>
              <div className="flex justify-between"><dt>Unit acres</dt><dd className="num">{formatAcres(asset.unitAcres)}</dd></div>
            </dl>
            <div className="mt-4 flex flex-wrap gap-2">{asset.sellerSignals.map((signal) => <StatusPill key={signal} tone="pending">{signalLabel(signal)}</StatusPill>)}</div>
          </div>
        </TabsContent>
        <TabsContent value="production" className="space-y-4">
          {asset.engine ? <EngineProduction asset={asset} /> : asset.producing ? (
            <ChartCard title="Monthly production" description="Gross well volumes allocated to this package. Net cash uses the month's price, NRI, and a 6% netback deduction.">
              <div className="h-72">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={asset.economics.history}>
                    <CartesianGrid stroke="hsl(var(--border))" vertical={false} />
                    <XAxis dataKey="month" tick={{ fontSize: 11 }} interval={3} />
                    <YAxis tick={{ fontSize: 11 }} />
                    <Tooltip />
                    <Legend />
                    <Line dataKey="oilBbl" name="Oil bbl" stroke="#ff8a3d" dot={false} />
                    <Line dataKey="gasMcf" name="Gas mcf" stroke="#38bdf8" dot={false} />
                    <Line dataKey="waterBbl" name="Water bbl" stroke="#94a3b8" dot={false} />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            </ChartCard>
          ) : <p className="surface-card p-6 text-sm text-muted-foreground">No reported production. The valuation uses a risked development case based on offset initial rates, delayed {asset.economics.delayMonths} months.</p>}
          {asset.engine ? null : <ChartCard title="Fitted decline" description="Arps hyperbolic. P10 is a slower decline, P90 a faster one. Bands do not cross the P50 case.">
            <div className="h-72">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={forecast}>
                  <CartesianGrid stroke="hsl(var(--border))" vertical={false} />
                  <XAxis dataKey="month" tick={{ fontSize: 11 }} interval={8} />
                  <YAxis tick={{ fontSize: 11 }} />
                  <Tooltip />
                  <Area dataKey="p90" name="P90 net cash" stroke="#fb7185" fill="#fb7185" fillOpacity={0.15} />
                  <Area dataKey="p50" name="P50 net cash" stroke="#2dd4bf" fill="#2dd4bf" fillOpacity={0.2} />
                  <Area dataKey="p10" name="P10 net cash" stroke="#ff8a3d" fill="#ff8a3d" fillOpacity={0.12} />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          </ChartCard>}
          <div className="surface-card overflow-auto">
            <table className="w-full text-sm">
              <thead className="text-left text-xs uppercase text-muted-foreground"><tr><th className="p-3">Well</th><th>API</th><th>Status</th><th>Recent oil</th><th>Recent gas</th></tr></thead>
              <tbody>
                {asset.wells.map((well) => (
                  <tr key={well.id} className="border-t"><td className="p-3">{well.name}</td><td className="num">{well.api}</td><td>{WELL_STATUS_META[well.status].label}</td><td className="num">{well.recentOilBblPerDay == null ? "—" : `${formatNumber(well.recentOilBblPerDay, 0)} bbl/d`}</td><td className="num">{well.recentGasMcfPerDay == null ? "—" : `${formatNumber(well.recentGasMcfPerDay, 0)} mcf/d`}</td></tr>
                ))}
              </tbody>
            </table>
          </div>
        </TabsContent>
        <TabsContent value="valuation" className="space-y-4">
          {asset.engine ? <EngineValuation asset={asset} /> : <>
          <div className="grid gap-3 sm:grid-cols-4">
            <Stat label="PV10" value={formatMoney(asset.pv10)} />
            <Stat label="PV15" value={formatMoney(asset.pv15)} />
            <Stat label="Market value" value={formatMoney(asset.estimatedValue)} />
            <Stat label="Offer range" value={`${formatMoney(asset.offerLow, true)} – ${formatMoney(asset.offerHigh, true)}`} />
          </div>
          <ChartCard title="Projected monthly net cash" description="P50 case at the base deck. Pre-tax, 10-year window, no terminal value.">
            <div className="h-64"><ResponsiveContainer width="100%" height="100%"><AreaChart data={forecast}><XAxis dataKey="month" hide /><YAxis tick={{ fontSize: 11 }} /><Tooltip /><Area dataKey="p50" stroke="#ff6a3d" fill="#ff6a3d" fillOpacity={0.25} name="Net cash" /></AreaChart></ResponsiveContainer></div>
          </ChartCard>
          <div className="surface-card overflow-auto p-4">
            <h2 className="mb-2 text-sm font-semibold">Price deck vs discount rate · NPV</h2>
            <Sensitivity asset={asset} />
          </div>
          <Button asChild variant="outline"><Link href={`/valuation?asset=${asset.id}`}>Open in Valuation Studio</Link></Button>
          </>}
        </TabsContent>
        <TabsContent value="activity" className="grid gap-4 lg:grid-cols-2">
          <div className="surface-card p-4">
            <h2 className="mb-2 text-sm font-semibold">Nearby wells</h2>
            {asset.nearby.length === 0 ? <p className="text-sm text-muted-foreground">Open the <Link className="text-primary underline" href={`/map?lat=${asset.lat}&lng=${asset.lng}&zoom=12`}>map</Link> to see permits and wells around this lease.</p> : null}
            <ul className="space-y-2 text-sm">
              {asset.nearby.map((well) => <li key={well.id} className="flex justify-between gap-3 border-b py-2"><span>{well.name}<span className="block text-xs text-muted-foreground">{well.api} · {well.operator}</span></span><span className="text-right text-xs">{WELL_STATUS_META[well.status].label}<span className="num block">{well.distanceMiles.toFixed(1)} mi</span></span></li>)}
            </ul>
          </div>
          {asset.engine ? (
            <div className="surface-card p-4 text-sm">
              <h2 className="mb-2 font-semibold">Wells on this lease</h2>
              <p>{asset.wellCount} {asset.wellCount === 1 ? "well reports" : "wells report"} to this lease. {asset.scoreParts.nearestPermitMiles === 0 ? "There are recent drilling permits on the lease." : "No recent drilling permits on the lease."}</p>
              <p className="mt-3 text-muted-foreground">Permit activity feeds the momentum part of the score. The Production tab lists each well.</p>
            </div>
          ) : <div className="surface-card p-4 text-sm">
            <h2 className="mb-2 font-semibold">Offset performance</h2>
            <p>{asset.offset.wellCount} producing wells inside 12 miles average {formatNumber(asset.offset.avgOilBblPerDay, 0)} bbl/d oil and {formatNumber(asset.offset.avgGasMcfPerDay, 0)} mcf/d gas on the latest month in the file.</p>
            <p className="mt-3 text-muted-foreground">Nearest permit or drill: {asset.nearestPermitMiles.toFixed(1)} miles.</p>
          </div>}
        </TabsContent>
        <TabsContent value="documents" className="grid gap-4 lg:grid-cols-[280px_1fr]">
          {asset.documents.length === 0 ? <p className="surface-card p-6 text-sm text-muted-foreground lg:col-span-2">No recorded documents are linked to this lease yet. Deeds, leases, and probate filings appear here once the document agents find them.</p> : null}
          <ul className="space-y-2">{asset.documents.map((item) => <li key={item.id}><button type="button" onClick={() => setDocId(item.id)} className={`w-full rounded-md border p-3 text-left text-sm ${item.id === doc?.id ? "border-primary" : ""}`}><span className="font-medium">{item.title}</span><span className="block text-xs text-muted-foreground">{item.source} · {formatDate(item.date)} · {item.pages} pages</span></button></li>)}</ul>
          {doc ? (
            <div className="surface-card p-6">
              <p className="text-xs uppercase tracking-wide text-muted-foreground">Document viewer · source image placeholder</p>
              <h2 className="mt-2 text-lg font-semibold">{doc.title}</h2>
              <p className="mt-4 rounded-md bg-muted p-4 font-mono text-sm leading-6">{doc.excerpt}</p>
              <div className="mt-4 grid gap-2 sm:grid-cols-2">{doc.ocrFields.map((field) => <div key={field.label} className="rounded-md border border-primary/40 bg-primary/5 p-3"><p className="text-[11px] uppercase text-muted-foreground">{field.label}</p><p className="num text-sm">{field.value}</p><p className="text-[11px] capitalize text-muted-foreground">{field.confidence} confidence</p></div>)}</div>
            </div>
          ) : null}
        </TabsContent>
        <TabsContent value="audit">
          <Timeline items={asset.audit.map((item) => ({ id: item.id, title: item.finding, meta: `${item.agent} · ${formatDate(item.at)} · ${item.confidence}`, body: item.source }))} />
        </TabsContent>
      </Tabs>
      <Dialog open={offerOpen} onOpenChange={setOfferOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Offer package · {asset.assetId}</DialogTitle>
          </DialogHeader>
          <p className="text-sm text-muted-foreground">Draft only. Nothing is sent until outreach is approved.</p>
          <dl className="space-y-2 text-sm">
            <div className="flex justify-between"><dt>Recommended offer</dt><dd className="num">{formatMoney(asset.recommendedOffer)}</dd></div>
            <div className="flex justify-between"><dt>Range</dt><dd className="num">{formatMoney(asset.offerLow)} – {formatMoney(asset.offerHigh)}</dd></div>
            <div className="flex justify-between"><dt>Interest</dt><dd>{formatPlace(asset.county, asset.state, asset.countyKind)}</dd></div>
          </dl>
          <Button onClick={() => window.print()}>Print package</Button>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return <div className="surface-card p-3"><p className="text-[11px] uppercase tracking-wide text-muted-foreground">{label}</p><p className="num mt-1 text-lg font-semibold">{value}</p></div>;
}

function buildForecast(asset: OpportunityDetail) {
  const p50 = projectAsset(asset.economics, {}, 60);
  const p10 = projectAsset(asset.economics, { diAnnual: asset.economics.diAnnual * 0.75 }, 60);
  const p90 = projectAsset(asset.economics, { diAnnual: asset.economics.diAnnual * 1.3 }, 60);
  return p50.netCash.map((value, index) => ({ month: index + 1, p50: Math.round(value), p10: Math.round(p10.netCash[index] ?? value), p90: Math.round(p90.netCash[index] ?? value) }));
}

function Sensitivity({ asset }: { asset: OpportunityDetail }) {
  const base = projectAsset(asset.economics).netCash;
  const prices = [0.8, 0.9, 1, 1.1, 1.2];
  const discounts = [0.08, 0.1, 0.12, 0.15, 0.2];
  return (
    <table className="w-full text-xs">
      <thead><tr><th className="p-2 text-left">Price</th>{discounts.map((rate) => <th key={rate} className="p-2 text-right">{formatPct(rate, 0)}</th>)}</tr></thead>
      <tbody>
        {prices.map((factor) => (
          <tr key={factor} className="border-t">
            <td className="p-2">{Math.round(factor * 100)}%</td>
            {discounts.map((rate) => {
              const value = npv(base.map((cash) => cash * factor), rate);
              const hot = factor === 1 && rate === 0.1;
              return <td key={rate} className={`num p-2 text-right ${hot ? "bg-primary/15 font-semibold" : ""}`}>{formatMoney(value, true)}</td>;
            })}
          </tr>
        ))}
      </tbody>
    </table>
  );
}
