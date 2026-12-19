"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { Area, AreaChart, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { PageHeader } from "@/components/shared/page-header";
import { EngineStudio } from "@/components/valuation/engine-studio";
import { Button } from "@/components/ui/button";
import { ASSET_TYPE_META } from "@/lib/constants";
import { formatMoney, formatNumber, formatPct } from "@/lib/format";
import { cashMultiple, irrAnnual, npv, payoutMonths, projectAsset, type ProjectionOverrides } from "@/lib/valuation";
import type { OpportunityDetail, OpportunitySummary } from "@/types";

export function ValuationStudio({ assets, initial }: { assets: OpportunitySummary[]; initial: OpportunityDetail }) {
  return initial.engine ? <EngineStudio assets={assets} initial={initial} /> : <SampleStudio assets={assets} initial={initial} />;
}

function SampleStudio({ assets, initial }: { assets: OpportunitySummary[]; initial: OpportunityDetail }) {
  const asset = initial;
  const [wti, setWti] = useState(initial.economics.baseWti);
  const [hh, setHh] = useState(initial.economics.baseHenryHub);
  const [di, setDi] = useState(initial.economics.diAnnual);
  const [b, setB] = useState(initial.economics.bFactor);
  const [discount, setDiscount] = useState(0.1);
  const [nri, setNri] = useState(initial.economics.nri);
  const [offer, setOffer] = useState(initial.recommendedOffer);

  const base = useMemo(() => scenario(asset.economics, { wti, henryHub: hh, diAnnual: di, bFactor: b, nri }, offer, discount), [asset, wti, hh, di, b, nri, offer, discount]);
  const bull = useMemo(() => scenario(asset.economics, { wti: wti * 1.15, henryHub: hh * 1.2, diAnnual: di * 0.85, bFactor: b, nri }, offer, discount), [asset, wti, hh, di, b, nri, offer, discount]);
  const bear = useMemo(() => scenario(asset.economics, { wti: wti * 0.8, henryHub: hh * 0.75, diAnnual: di * 1.2, bFactor: b, nri }, offer, discount), [asset, wti, hh, di, b, nri, offer, discount]);

  return (
    <div className="mx-auto max-w-[1440px] space-y-5 p-4 lg:p-6">
      <PageHeader eyebrow="Evaluate" title="Valuation Studio" description="Change the price deck, decline, discount rate, NRI, or offer. IRR, payout, NPV, and cash flow update from the same engine that priced the book." actions={<Button variant="outline" asChild><Link href={`/assets/${asset.id}?tab=valuation`}>Back to {asset.assetId}</Link></Button>} />
      <label className="block max-w-md text-sm">Asset
        <select className="mt-1 h-9 w-full rounded-md border bg-card px-2" value={asset.id} onChange={(event) => { window.location.href = `/valuation?asset=${event.target.value}`; }}>
          {assets.map((item) => <option key={item.id} value={item.id}>{item.assetId} · {item.county} · {ASSET_TYPE_META[item.assetType].short}</option>)}
        </select>
      </label>
      <div className="grid gap-4 lg:grid-cols-[320px_1fr]">
        <form className="surface-card space-y-4 p-4 text-sm" onSubmit={(event) => event.preventDefault()}>
          <SliderField label="WTI" value={wti} min={40} max={120} step={0.1} format={(value) => `$${value.toFixed(2)}`} onChange={setWti} />
          <SliderField label="Henry Hub" value={hh} min={1.5} max={8} step={0.01} format={(value) => `$${value.toFixed(2)}`} onChange={setHh} />
          <SliderField label="Nominal decline Di" value={di} min={0.15} max={1.1} step={0.01} format={(value) => formatPct(value, 0)} onChange={setDi} />
          <SliderField label="b factor" value={b} min={0.2} max={1.8} step={0.05} format={(value) => value.toFixed(2)} onChange={setB} />
          <SliderField label="Discount rate" value={discount} min={0.06} max={0.25} step={0.01} format={(value) => formatPct(value, 0)} onChange={setDiscount} />
          <SliderField label="NRI" value={nri} min={0.0005} max={Math.max(0.05, asset.economics.nri * 3)} step={0.0001} format={(value) => value.toFixed(4)} onChange={setNri} />
          <SliderField label="Offer" value={offer} min={Math.round(asset.estimatedValue * 0.4)} max={Math.round(asset.estimatedValue * 1.05)} step={1000} format={(value) => formatMoney(value, true)} onChange={setOffer} />
          <div className="flex gap-2">
            <Button type="button" size="sm" variant="outline" onClick={() => { setWti(74.2); setHh(3.18); }}>Strip</Button>
            <Button type="button" size="sm" variant="outline" onClick={() => { setWti(85); setHh(4); }}>Operator deck</Button>
            <Button type="button" size="sm" variant="outline" onClick={() => { setWti(60); setHh(2.4); }}>Stress</Button>
          </div>
        </form>
        <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-3">
            <Case title="Bear" result={bear} />
            <Case title="Base" result={base} highlight />
            <Case title="Bull" result={bull} />
          </div>
          <div className="surface-card flex h-80 flex-col p-3">
            <h3 className="mb-2 text-sm font-semibold">Monthly net cash flow, first 60 months ($)</h3>
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={base.chart.map((point, index) => ({ month: point.month, base: point.base, bull: bull.chart[index]?.base ?? 0, bear: bear.chart[index]?.base ?? 0 }))}>
                <XAxis dataKey="month" tick={{ fontSize: 11, fill: "hsl(var(--muted-foreground))" }} interval={11} tickFormatter={(month: number) => `M${month}`} />
                <YAxis tick={{ fontSize: 11, fill: "hsl(var(--muted-foreground))" }} />
                <Tooltip labelFormatter={(month) => `Month ${month}`} formatter={(value) => `$${Number(value).toLocaleString("en-US")}`} contentStyle={{ background: "hsl(var(--card))", border: "1px solid hsl(var(--border))" }} />
                <Legend wrapperStyle={{ fontSize: 12 }} />
                <Area dataKey="base" stroke="#ff8a3d" fill="#ff8a3d" fillOpacity={0.2} name="Base" />
                <Area dataKey="bull" stroke="#2dd4bf" fill="transparent" name="Bull" />
                <Area dataKey="bear" stroke="#fb7185" fill="transparent" name="Bear" />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>
    </div>
  );
}

function scenario(econ: OpportunityDetail["economics"], overrides: ProjectionOverrides, offer: number, discount: number) {
  const flows = projectAsset(econ, overrides).netCash;
  return {
    irr: irrAnnual(offer, flows) ?? 0,
    payout: payoutMonths(flows, offer),
    npv: npv(flows, discount),
    multiple: cashMultiple(flows, offer),
    chart: flows.slice(0, 60).map((value, index) => ({ month: index + 1, base: Math.round(value) })),
  };
}

function Case({ title, result, highlight = false }: { title: string; result: ReturnType<typeof scenario>; highlight?: boolean }) {
  return (
    <div className={`surface-card p-4 ${highlight ? "border-primary" : ""}`}>
      <p className="text-xs uppercase tracking-wide text-muted-foreground">{title}</p>
      <p className="num mt-2 text-2xl font-semibold">{formatPct(result.irr)}</p>
      <p className="text-xs text-muted-foreground">pre-tax IRR</p>
      <dl className="mt-3 space-y-1 text-sm">
        <div className="flex justify-between"><dt>NPV</dt><dd className="num">{formatMoney(result.npv, true)}</dd></div>
        <div className="flex justify-between"><dt>Payout</dt><dd className="num">{result.payout} mo</dd></div>
        <div className="flex justify-between"><dt>Multiple</dt><dd className="num">{formatNumber(result.multiple, 2)}×</dd></div>
      </dl>
    </div>
  );
}

function SliderField({ label, value, min, max, step, format, onChange }: { label: string; value: number; min: number; max: number; step: number; format: (value: number) => string; onChange: (value: number) => void }) {
  return (
    <label className="block">
      <span className="flex justify-between"><span>{label}</span><span className="num">{format(value)}</span></span>
      <input className="mt-1 w-full" type="range" min={min} max={max} step={step} value={value} onChange={(event) => onChange(Number(event.target.value))} />
    </label>
  );
}
