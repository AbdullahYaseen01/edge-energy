"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { motion } from "framer-motion";
import { useMemo, useState } from "react";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { PageHeader } from "@/components/shared/page-header";
import { ScoreRing } from "@/components/shared/indicators";
import { ASSET_TYPE_META, BASIN_META, BASIN_ORDER, COUNTIES, DEFAULT_WEIGHTS, SIGNAL_META } from "@/lib/constants";
import { formatMoney } from "@/lib/format";
import { rankForBuyBox } from "@/lib/scoring";
import type { AssetType, BasinId, BuyBox, OpportunitySummary, ScoreWeights, SellerSignal } from "@/types";
const schema = z.object({
  minIrr: z.coerce.number().min(0).max(60),
  maxPayoutMonths: z.coerce.number().min(6).max(120),
  minValue: z.coerce.number().min(0),
  maxValue: z.coerce.number().min(1000),
  minConfidence: z.enum(["low", "medium", "high"]),
});

export function CriteriaStudio({ opportunities, initial }: { opportunities: OpportunitySummary[]; initial: BuyBox }) {
  const form = useForm<z.infer<typeof schema>>({ resolver: zodResolver(schema), defaultValues: { minIrr: initial.minIrr, maxPayoutMonths: initial.maxPayoutMonths, minValue: initial.minValue, maxValue: initial.maxValue, minConfidence: initial.minConfidence } });
  const values = form.watch();
  const [basins, setBasins] = useState<BasinId[]>(initial.basins);
  const [types, setTypes] = useState<AssetType[]>(initial.assetTypes);
  const [signals, setSignals] = useState<SellerSignal[]>(initial.requiredSignals);
  const [counties, setCounties] = useState<string[]>(initial.counties);
  const [weights, setWeights] = useState<ScoreWeights>(initial.weights);
  const ranked = useMemo(() => rankForBuyBox(opportunities, { ...initial, ...values, basins, assetTypes: types, requiredSignals: signals, counties, weights }).slice(0, 8), [opportunities, initial, values, basins, types, signals, counties, weights]);

  return (
    <div className="mx-auto grid max-w-[1440px] gap-4 p-4 lg:grid-cols-[1fr_380px] lg:p-6">
      <form className="space-y-4" onSubmit={form.handleSubmit(() => undefined)}>
        <PageHeader eyebrow="System" title="Investment criteria" description="The buy box filters the preview. Scoring weights re-rank it immediately. Nothing here changes the stored book until a later week writes it back." />
        <fieldset className="surface-card space-y-2 p-4"><legend className="text-sm font-semibold">Basins</legend><div className="flex flex-wrap gap-3">{BASIN_ORDER.map((basin) => <label key={basin} className="flex items-center gap-2 text-sm"><input type="checkbox" checked={basins.includes(basin)} onChange={(event) => setBasins((current) => event.target.checked ? [...current, basin] : current.filter((item) => item !== basin))} />{BASIN_META[basin].label}</label>)}</div></fieldset>
        <fieldset className="surface-card space-y-2 p-4"><legend className="text-sm font-semibold">Asset types</legend><div className="flex flex-wrap gap-3">{(Object.keys(ASSET_TYPE_META) as AssetType[]).map((type) => <label key={type} className="flex items-center gap-2 text-sm"><input type="checkbox" checked={types.includes(type)} onChange={(event) => setTypes((current) => event.target.checked ? [...current, type] : current.filter((item) => item !== type))} />{ASSET_TYPE_META[type].label}</label>)}</div></fieldset>
        <div className="surface-card grid gap-3 p-4 sm:grid-cols-2">
          <label className="text-sm">Min IRR %<input className="mt-1 h-9 w-full rounded-md border bg-card px-2" type="number" {...form.register("minIrr")} /></label>
          <label className="text-sm">Max payout months<input className="mt-1 h-9 w-full rounded-md border bg-card px-2" type="number" {...form.register("maxPayoutMonths")} /></label>
          <label className="text-sm">Min value<input className="mt-1 h-9 w-full rounded-md border bg-card px-2" type="number" {...form.register("minValue")} /></label>
          <label className="text-sm">Max value<input className="mt-1 h-9 w-full rounded-md border bg-card px-2" type="number" {...form.register("maxValue")} /></label>
          <label className="text-sm">Minimum confidence<select className="mt-1 h-9 w-full rounded-md border bg-card px-2" {...form.register("minConfidence")}><option value="low">Low or better</option><option value="medium">Medium or better</option><option value="high">High only</option></select></label>
        </div>
        <fieldset className="surface-card space-y-2 p-4"><legend className="text-sm font-semibold">Required seller signals</legend>{(Object.keys(SIGNAL_META) as SellerSignal[]).map((signal) => <label key={signal} className="flex items-center gap-2 text-sm"><input type="checkbox" checked={signals.includes(signal)} onChange={(event) => setSignals((current) => event.target.checked ? [...current, signal] : current.filter((item) => item !== signal))} />{SIGNAL_META[signal].label}</label>)}</fieldset>
        <fieldset className="surface-card p-4"><legend className="text-sm font-semibold">Counties <button type="button" className="ml-2 text-xs text-primary" onClick={() => setCounties([])}>All</button></legend><p className="mb-2 text-xs text-muted-foreground">{counties.length === 0 ? "All counties included." : `${counties.length} selected.`} Scroll the list to see all {COUNTIES.length}.</p><div className="max-h-56 space-y-1 overflow-y-auto rounded-md border p-2 [scrollbar-width:thin]">{COUNTIES.map((county) => <label key={`${county.state}-${county.name}`} className="flex items-center gap-2 text-sm"><input type="checkbox" checked={counties.includes(county.name)} onChange={(event) => setCounties((current) => event.target.checked ? [...current, county.name] : current.filter((item) => item !== county.name))} />{county.name}, {county.state}</label>)}</div></fieldset>
        <fieldset className="surface-card space-y-3 p-4">
          <legend className="text-sm font-semibold">Scoring weights</legend>
          {(Object.keys(DEFAULT_WEIGHTS) as (keyof ScoreWeights)[]).map((key) => (
            <label key={key} className="block text-sm capitalize">{key} <span className="num float-right">{weights[key]}</span>
              <input className="mt-1 w-full" type="range" min={0} max={50} value={weights[key]} onChange={(event) => setWeights((current) => ({ ...current, [key]: Number(event.target.value) }))} />
            </label>
          ))}
        </fieldset>
      </form>
      <aside className="surface-card h-fit p-4">
        <h2 className="text-sm font-semibold">Preview · re-ranked</h2>
        <p className="mb-3 text-xs text-muted-foreground">{ranked.length === 0 ? "Nothing clears this buy box." : "Top matches under the weights on the left."}</p>
        <ol className="space-y-2">
          {ranked.map((item) => (
            <motion.li layout key={item.id} className="flex items-center gap-3 rounded-md border p-2">
              <ScoreRing score={item.score} size={36} />
              <div className="min-w-0"><p className="truncate text-sm font-medium">{item.assetId}</p><p className="truncate text-xs text-muted-foreground">{item.county} · {formatMoney(item.estimatedValue, true)}</p></div>
            </motion.li>
          ))}
        </ol>
      </aside>
    </div>
  );
}
