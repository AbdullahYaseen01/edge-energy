"use client";

import Link from "next/link";
import { useMemo } from "react";
import { Area, Bar, BarChart, CartesianGrid, ComposedChart, Legend, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { ChartCard } from "@/components/shared/chart-card";
import { StatusPill } from "@/components/shared/indicators";
import { Button } from "@/components/ui/button";
import { arpsRate, SCORE_COMPONENTS, type ScoreComponent } from "@/lib/engine";
import { formatDate, formatMoney, formatNumber, formatPct } from "@/lib/format";
import type { OpportunityDetail, OpportunityStatus } from "@/types";

const DAYS = 30.4375;
const tooltipStyle = { background: "hsl(var(--card))", border: "1px solid hsl(var(--border))", fontSize: 12 };
const axisTick = { fontSize: 11, fill: "hsl(var(--muted-foreground))" };

export const STATUS_META: Record<OpportunityStatus, { label: string; tone: "positive" | "pending" | "risk" | "default"; help: string }> = {
  qualified: { label: "Qualified", tone: "positive", help: "Passes every buy-box filter and scores at or above the qualified bar." },
  watchlist: { label: "Watchlist", tone: "pending", help: "Passes the filters but the score is below the qualified bar. Worth tracking." },
  needs_review: { label: "Needs review", tone: "default", help: "Numbers look good but the evidence is stale or the decline fit is weak. A person should check it." },
  disqualified: { label: "Disqualified", tone: "risk", help: "Fails a buy-box filter (value, IRR, payout, basin) or scores below the watchlist bar." },
};

const COMPONENT_HELP: Record<ScoreComponent, string> = {
  economics: "IRR at the offer, value spread, payout speed, and how much value is already producing.",
  seller: "Seller signals such as inheritance or absentee ownership. Not scored until owners are traced.",
  momentum: "Recent permits on and around the lease, operator activity, and type-curve quality.",
  confidence: "How well the decline fits the history and how fresh the latest evidence is.",
  feasibility: "How many owners to reach, title conflicts, and whether contact details exist.",
};

export function StatusBadge({ status }: { status: OpportunityStatus }) {
  const meta = STATUS_META[status];
  return <span title={meta.help}><StatusPill tone={meta.tone}>{meta.label}</StatusPill></span>;
}

/** Score, status, the five components with their weights, and the top factors behind them. */
export function ScoreBreakdown({ asset }: { asset: OpportunityDetail }) {
  const engine = asset.engine!;
  const components = asset.components ?? {};
  return (
    <div className="surface-card space-y-4 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-semibold">Why the score is {asset.score}</h2>
        {asset.status ? <StatusBadge status={asset.status} /> : null}
      </div>
      {asset.statusReason ? <p className="text-sm text-muted-foreground">{asset.statusReason[0]?.toUpperCase()}{asset.statusReason.slice(1)}.</p> : null}
      <ul className="space-y-3">
        {SCORE_COMPONENTS.map((name) => {
          const value = components[name] ?? 0;
          const skipped = value < 0;
          return (
            <li key={name} title={COMPONENT_HELP[name]}>
              <div className="flex justify-between text-sm">
                <span className="capitalize">{name}</span>
                <span className="num">{skipped ? "not scored" : Math.round(value)}</span>
              </div>
              <div className="mt-1 h-1.5 rounded-full bg-muted"><div className="h-1.5 rounded-full bg-primary" style={{ width: `${skipped ? 0 : Math.min(value, 100)}%` }} /></div>
              <p className="mt-1 text-xs text-muted-foreground">{COMPONENT_HELP[name]}</p>
            </li>
          );
        })}
      </ul>
      <div className="grid gap-3 sm:grid-cols-2">
        <Factors title="Helping" tone="text-emerald-500" items={engine.positives} />
        <Factors title="Hurting" tone="text-rose-500" items={[...engine.filtersFailed, ...engine.negatives]} />
      </div>
    </div>
  );
}

function Factors({ title, tone, items }: { title: string; tone: string; items: string[] }) {
  return (
    <div>
      <p className={`text-xs font-semibold uppercase tracking-wide ${tone}`}>{title}</p>
      {items.length ? <ul className="mt-1 list-disc space-y-1 pl-4 text-sm">{items.map((item) => <li key={item}>{item}</li>)}</ul> : <p className="mt-1 text-sm text-muted-foreground">Nothing notable.</p>}
    </div>
  );
}

function addMonths(month: string, count: number) {
  const date = new Date(`${month.slice(0, 7)}-01T00:00:00Z`);
  date.setUTCMonth(date.getUTCMonth() + count);
  return date.toISOString().slice(0, 7);
}

/** Reported monthly volumes followed by the fitted decline, with ±20% decline-rate bands. */
export function EngineProduction({ asset }: { asset: OpportunityDetail }) {
  const engine = asset.engine!;
  const product = engine.forecast.oil.qi * 5 >= engine.forecast.gas.qi ? "oil" : "gas";
  const unit = product === "oil" ? "bbl" : "mcf";
  const data = useMemo(() => {
    const curve = engine.model[product];
    const rows: { month: string; actual?: number; p50?: number; slow?: number; fast?: number }[] = engine.history.map((point) => ({ month: point.month, actual: Math.round(point[product]) }));
    for (let index = 0; index < 60; index += 1) {
      const t = (index + engine.model.startLag) / 12;
      rows.push({
        month: addMonths(engine.startMonth, index),
        p50: Math.round(arpsRate(curve, t) * DAYS),
        slow: Math.round(arpsRate(curve, t, 0.8) * DAYS),
        fast: Math.round(arpsRate(curve, t, 1.2) * DAYS),
      });
    }
    return rows;
  }, [engine, product]);
  const fit = engine.forecast[product];
  const fitLabel = fit.model === "type_curve" ? "Type curve only (too little history to fit)" : fit.model === "blend" ? `Blend of the lease fit and the type curve (${formatPct(fit.blendWeight, 0)} lease)` : "Fitted to the lease history";
  return (
    <div className="space-y-4">
      <ChartCard title={`Monthly ${product} production and forecast (${unit})`} description="Dots are reported volumes from the Texas RRC. The line is the fitted Arps decline; the shaded band shows the same curve declining 20% slower or faster.">
        <div className="h-72">
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart data={data}>
              <CartesianGrid stroke="hsl(var(--border))" vertical={false} />
              <XAxis dataKey="month" tick={axisTick} minTickGap={24} />
              <YAxis tick={axisTick} />
              <Tooltip contentStyle={tooltipStyle} formatter={(value) => `${Number(value).toLocaleString("en-US")} ${unit}`} />
              <Legend wrapperStyle={{ fontSize: 12 }} />
              <Area dataKey="slow" name="Slower decline (P10)" stroke="none" fill="#2dd4bf" fillOpacity={0.15} />
              <Area dataKey="fast" name="Faster decline (P90)" stroke="none" fill="hsl(var(--card))" fillOpacity={1} legendType="none" />
              <Line dataKey="p50" name="Forecast (P50)" stroke="#2dd4bf" dot={false} strokeWidth={2} />
              <Line dataKey="actual" name="Reported" stroke="#ff8a3d" strokeWidth={0} dot={{ r: 2.5, fill: "#ff8a3d" }} isAnimationActive={false} />
            </ComposedChart>
          </ResponsiveContainer>
        </div>
      </ChartCard>
      <div className="grid gap-3 sm:grid-cols-4">
        <Stat label="Forecast method" value={fitLabel} small />
        <Stat label="Fit error (MAPE)" value={fit.mape == null ? "n/a" : formatPct(fit.mape, 0)} hint="Average monthly miss of the fit against reported volumes. Under 15% is good." />
        <Stat label="Initial decline / b" value={`${formatPct(fit.di, 0)} / ${fit.b.toFixed(2)}`} hint="Arps nominal annual decline and hyperbolic exponent." />
        <Stat label="Remaining net reserves" value={`${formatNumber(engine.remaining.net_oil_bbl, 0)} bbl · ${formatNumber(engine.remaining.net_gas_mcf / 1000, 1)} MMcf`} hint="Owner's share of future production to economic limit." />
      </div>
    </div>
  );
}

export function EngineValuation({ asset }: { asset: OpportunityDetail }) {
  const engine = asset.engine!;
  const cash = engine.annualNet.slice(0, 15).map((value, index) => ({ year: `Y${index + 1}`, net: Math.round(value) }));
  const histogram = engine.monteCarlo
    ? engine.monteCarlo.histogram.counts.map((count, index) => ({ value: Math.round(((engine.monteCarlo!.histogram.edges[index] ?? 0) + (engine.monteCarlo!.histogram.edges[index + 1] ?? 0)) / 2), count }))
    : [];
  const binding: Record<string, string> = {
    target_irr: "the price that still earns the 18% target IRR",
    pdp_pv10_cap: "the PV10 of producing wells only (no credit for undrilled locations)",
    income_months_cap: "60 months of current income",
    walk_away: "the walk-away price",
  };
  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label="PV10 (value)" value={formatMoney(asset.pv10)} hint="Future net cash discounted at 10% a year." />
        <Stat label="Recommended offer" value={formatMoney(asset.recommendedOffer)} hint={`Set by ${binding[engine.offerBinding] ?? engine.offerBinding}.`} />
        <Stat label="Offer range" value={`${formatMoney(asset.offerLow, true)} – ${formatMoney(asset.offerHigh, true)}`} hint="Opening bid to the highest you should go before negotiating further." />
        <Stat label="Walk-away" value={formatMoney(engine.walkAway)} hint="Paying more than this earns less than the 12% minimum IRR." />
        <Stat label="IRR at offer" value={formatPct(asset.irr)} />
        <Stat label="Payout" value={asset.payoutMonths >= 999 ? "Never" : `${asset.payoutMonths} months`} />
        <Stat label="Cash multiple" value={`${formatNumber(engine.moic, 2)}×`} />
        <Stat label="Current income" value={`${formatMoney(engine.currentMonthlyIncome)}/mo`} hint={`Last 12 months: ${formatMoney(engine.ltmIncome)}.`} />
      </div>
      <p className="rounded-md border border-dashed p-3 text-xs text-muted-foreground">
        Valued for a reference interest of {formatNumber(asset.nra, 0)} net royalty acres at a 1/8 royalty ({asset.nri.toFixed(5)} NRI) until title work names the real owners and their shares.
        Values scale in proportion once the actual interest is known.
      </p>
      <div className="grid gap-4 lg:grid-cols-2">
        <ChartCard title="Net cash flow by year" description="Owner's share after taxes and deductions, on the base price deck.">
          <div className="h-60">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={cash}>
                <CartesianGrid stroke="hsl(var(--border))" vertical={false} />
                <XAxis dataKey="year" tick={axisTick} />
                <YAxis tick={axisTick} tickFormatter={(value: number) => formatMoney(value, true)} />
                <Tooltip contentStyle={tooltipStyle} formatter={(value) => formatMoney(Number(value))} />
                <Bar dataKey="net" name="Net cash" fill="#ff8a3d" radius={[3, 3, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </ChartCard>
        <ChartCard title="Monte Carlo: range of PV10" description={engine.monteCarlo ? `${engine.monteCarlo.runs.toLocaleString("en-US")} runs varying prices, decline, and timing. P90 ${formatMoney(engine.monteCarlo.p90, true)} · P50 ${formatMoney(engine.monteCarlo.p50, true)} · P10 ${formatMoney(engine.monteCarlo.p10, true)}. ${formatPct(engine.monteCarlo.prob_target_irr, 0)} of runs earn the target IRR at the offer.` : "Run for the top-ranked opportunities only."}>
          {histogram.length ? (
            <div className="h-60">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={histogram}>
                  <CartesianGrid stroke="hsl(var(--border))" vertical={false} />
                  <XAxis dataKey="value" tick={axisTick} tickFormatter={(value: number) => formatMoney(value, true)} minTickGap={20} />
                  <YAxis tick={axisTick} />
                  <Tooltip contentStyle={tooltipStyle} labelFormatter={(value) => `PV10 ≈ ${formatMoney(Number(value))}`} />
                  <Bar dataKey="count" name="Runs" fill="#2dd4bf" />
                </BarChart>
              </ResponsiveContainer>
            </div>
          ) : <p className="text-sm text-muted-foreground">Risk analysis runs nightly for the 250 highest-ranked opportunities. This one is outside that set.</p>}
        </ChartCard>
      </div>
      {engine.sensitivity ? (
        <div className="surface-card overflow-auto p-4">
          <h2 className="text-sm font-semibold">Sensitivity: price deck × discount rate (PV)</h2>
          <p className="mb-2 text-xs text-muted-foreground">Rows scale the whole price deck. The highlighted cell is the base case (100% of deck, 10%).</p>
          <table className="w-full text-xs">
            <thead><tr><th className="p-2 text-left">Price</th>{engine.sensitivity.discount_rates.map((rate) => <th key={rate} className="p-2 text-right">{formatPct(rate, 0)}</th>)}</tr></thead>
            <tbody>
              {engine.sensitivity.price_multipliers.map((factor, row) => (
                <tr key={factor} className="border-t">
                  <td className="p-2">{Math.round(factor * 100)}%</td>
                  {engine.sensitivity!.discount_rates.map((rate, column) => (
                    <td key={rate} className={`num p-2 text-right ${factor === 1 && rate === 0.1 ? "bg-primary/15 font-semibold" : ""}`}>{formatMoney(engine.sensitivity!.pv[row]?.[column] ?? 0, true)}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
      <div className="grid gap-4 lg:grid-cols-2">
        <div className="surface-card space-y-2 p-4 text-sm">
          <h2 className="font-semibold">Assumptions</h2>
          <dl className="space-y-1">
            <Row label="Price deck" value={`${engine.deck.name} v${engine.deck.version} · WTI ${formatMoney(engine.model.deckOil[0] ?? 0)} · HH $${(engine.model.deckGas[0] ?? 0).toFixed(2)}`} />
            <Row label="Differentials" value={`oil $${engine.model.differentials.oil}/bbl · gas $${engine.model.differentials.gas}/mcf · ${formatPct(engine.model.differentials.gas_shrink, 0)} gas sold`} />
            <Row label="Severance and ad valorem" value={`oil ${formatPct(engine.taxes.oil_pct, 1)} · gas ${formatPct(engine.taxes.gas_pct, 1)} · ad valorem ${formatPct(engine.taxes.revenue_pct, 1)}`} />
            <Row label="Post-production deductions" value={engine.model.deductions.cost_free ? "Cost-free royalty" : `$${engine.model.deductions.gas_per_mcf}/mcf gas`} />
            <Row label="Offer targets" value={`${formatPct(engine.model.offer.target_irr, 0)} target IRR · ${formatPct(engine.model.offer.min_irr, 0)} minimum`} />
            <Row label="Model" value={`${engine.modelVersion} · ${formatDate(engine.valuedAt)}`} />
          </dl>
          <ul className="pt-2 text-xs text-muted-foreground">
            {engine.deck.sourceUrl ? <li><a className="text-primary underline" href={engine.deck.sourceUrl} target="_blank" rel="noreferrer">Price deck source</a></li> : null}
            {engine.taxes.sources.map((source) => <li key={source}><a className="text-primary underline" href={source} target="_blank" rel="noreferrer">{source.replace(/^https?:\/\//, "").slice(0, 60)}</a></li>)}
          </ul>
        </div>
        <div className="surface-card space-y-2 p-4 text-sm">
          <h2 className="font-semibold">Summary</h2>
          <p className="leading-6 text-muted-foreground">{engine.summary}</p>
          <ol className="space-y-1 text-xs">{engine.citations.map((item) => <li key={item.n}><span className="font-semibold">[{item.n}]</span> {item.text} <span className="text-muted-foreground">· {item.source}</span></li>)}</ol>
        </div>
      </div>
      <Button asChild variant="outline"><Link href={`/valuation?asset=${asset.id}`}>Try other prices and declines in Valuation Studio</Link></Button>
    </div>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return <div className="flex justify-between gap-3"><dt className="text-muted-foreground">{label}</dt><dd className="num text-right">{value}</dd></div>;
}

export function Stat({ label, value, hint, small = false }: { label: string; value: string; hint?: string; small?: boolean }) {
  return (
    <div className="surface-card p-3" title={hint}>
      <p className="text-[11px] uppercase tracking-wide text-muted-foreground">{label}</p>
      <p className={`num mt-1 font-semibold ${small ? "text-sm" : "text-lg"}`}>{value}</p>
      {hint ? <p className="mt-1 text-[11px] leading-4 text-muted-foreground">{hint}</p> : null}
    </div>
  );
}
