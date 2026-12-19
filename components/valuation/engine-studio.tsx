"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { Area, AreaChart, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { toast } from "sonner";
import { PageHeader } from "@/components/shared/page-header";
import { Button } from "@/components/ui/button";
import { evaluate, type Evaluation, type Overrides } from "@/lib/engine";
import { formatMoney, formatNumber, formatPct } from "@/lib/format";
import type { OpportunityDetail, OpportunitySummary } from "@/types";

interface Scenario { name: string; inputs: Record<string, number>; outputs: Record<string, number | null>; updatedAt: string }

const tick = { fontSize: 11, fill: "hsl(var(--muted-foreground))" };

/** Valuation Studio on the nightly engine's model: the same cash flow, offer, and IRR math, recalculated in the browser. */
export function EngineStudio({ assets, initial }: { assets: OpportunitySummary[]; initial: OpportunityDetail }) {
  const engine = initial.engine!;
  const model = engine.model;
  const baseWti = model.deckOil[0] ?? 0;
  const baseHh = model.deckGas[0] ?? 0;
  const [wti, setWti] = useState(baseWti);
  const [hh, setHh] = useState(baseHh);
  const [declineMult, setDeclineMult] = useState(1);
  const [b, setB] = useState(model.oil.b);
  const [discount, setDiscount] = useState(0.1);
  const [nri, setNri] = useState(model.nri);
  const [offer, setOffer] = useState(Math.round(initial.recommendedOffer));
  const [name, setName] = useState("");
  const [scenarios, setScenarios] = useState<Scenario[]>([]);
  const [saving, setSaving] = useState(false);

  const overrides: Overrides = { oilScale: baseWti ? wti / baseWti : 1, gasScale: baseHh ? hh / baseHh : 1, declineMult, b: b === model.oil.b ? undefined : b, nri };
  const key = JSON.stringify([overrides, offer, discount]);
  const cases = useMemo(() => {
    const run = (scale: number, decline: number) => evaluate(model, { ...overrides, oilScale: overrides.oilScale! * scale, gasScale: overrides.gasScale! * scale, declineMult: declineMult * decline }, offer, discount);
    return { bear: run(0.8, 1.2), base: run(1, 1), bull: run(1.15, 0.85) };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, model]);

  useEffect(() => {
    fetch(`/api/scenarios?opportunity=${initial.id}`).then((response) => (response.ok ? response.json() : [])).then(setScenarios).catch(() => setScenarios([]));
  }, [initial.id]);

  function reset() {
    setWti(baseWti); setHh(baseHh); setDeclineMult(1); setB(model.oil.b); setDiscount(0.1); setNri(model.nri); setOffer(Math.round(initial.recommendedOffer));
  }

  function load(scenario: Scenario) {
    const i = scenario.inputs;
    setWti(i.wti ?? baseWti); setHh(i.hh ?? baseHh); setDeclineMult(i.declineMult ?? 1); setB(i.b ?? model.oil.b); setDiscount(i.discount ?? 0.1); setNri(i.nri ?? model.nri); setOffer(i.offer ?? offer);
    toast.success(`Loaded "${scenario.name}"`);
  }

  async function save() {
    if (!name.trim()) return toast.error("Give the scenario a name first.");
    setSaving(true);
    const response = await fetch("/api/scenarios", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        opportunityId: initial.id,
        name: name.trim(),
        inputs: { wti, hh, declineMult, b, discount, nri, offer },
        outputs: { pv10: cases.base.pv10, npv: cases.base.npv, irr: cases.base.irr, payout: cases.base.payout, multiple: cases.base.multiple },
      }),
    }).catch(() => null);
    setSaving(false);
    if (!response?.ok) return toast.error(response?.status === 403 ? "Saving scenarios needs analyst access." : "Could not save the scenario.");
    setScenarios(await response.json());
    toast.success(`Saved "${name.trim()}"`);
  }

  const chart = cases.base.flows.net.slice(0, 60).map((value, index) => ({ month: index + 1, base: Math.round(value), bull: Math.round(cases.bull.flows.net[index] ?? 0), bear: Math.round(cases.bear.flows.net[index] ?? 0) }));
  const offerMax = Math.max(Math.round(engine.walkAway * 1.5), Math.round(initial.pv10), 1000);

  return (
    <div className="mx-auto max-w-[1440px] space-y-5 p-4 lg:p-6">
      <PageHeader
        eyebrow="Evaluate"
        title="Valuation Studio"
        description="Move a slider to see what happens to value, IRR, and payout. The math is the same engine that valued the book overnight, so the starting numbers match the asset page."
        actions={<Button variant="outline" asChild><Link href={`/assets/${initial.id}?tab=valuation`}>Back to {initial.assetId}</Link></Button>}
      />
      <label className="block max-w-xl text-sm">Lease
        <select className="mt-1 h-9 w-full rounded-md border bg-card px-2" value={initial.id} onChange={(event) => { window.location.href = `/valuation?asset=${event.target.value}`; }}>
          {assets.map((item) => <option key={item.id} value={item.id}>{item.assetId} · {item.name} · score {item.score}</option>)}
        </select>
      </label>
      <div className="grid gap-4 lg:grid-cols-[340px_1fr]">
        <form className="surface-card space-y-4 p-4 text-sm" onSubmit={(event) => event.preventDefault()}>
          <Slider label="WTI oil price" help="Scales the whole oil price deck. First month shown." value={wti} min={30} max={130} step={0.5} format={(value) => `$${value.toFixed(2)}`} onChange={setWti} />
          <Slider label="Henry Hub gas price" help="Scales the whole gas price deck. First month shown." value={hh} min={1} max={9} step={0.05} format={(value) => `$${value.toFixed(2)}`} onChange={setHh} />
          <Slider label="Decline speed" help="100% is the fitted decline. Higher means production falls faster." value={declineMult} min={0.5} max={1.8} step={0.05} format={(value) => formatPct(value, 0)} onChange={setDeclineMult} />
          <Slider label="b factor" help="Curvature of the decline. Higher keeps late-life production up longer." value={b} min={0} max={1.5} step={0.05} format={(value) => value.toFixed(2)} onChange={setB} />
          <Slider label="Discount rate" help="Used for NPV. PV10 always uses 10%." value={discount} min={0.05} max={0.25} step={0.01} format={(value) => formatPct(value, 0)} onChange={setDiscount} />
          <Slider label="Net revenue interest" help="The owner's share of production. Reference interest is 20 NRA at 1/8 royalty." value={nri} min={0.0005} max={Math.max(0.05, model.nri * 4)} step={0.0001} format={(value) => value.toFixed(4)} onChange={setNri} />
          <Slider label="Price paid (offer)" help={`Engine recommends ${formatMoney(initial.recommendedOffer)}; walk-away is ${formatMoney(engine.walkAway)}.`} value={offer} min={0} max={offerMax} step={Math.max(Math.round(offerMax / 200), 50)} format={(value) => formatMoney(value)} onChange={setOffer} />
          <div className="flex flex-wrap gap-2">
            <Button type="button" size="sm" variant="outline" onClick={reset}>Engine base case</Button>
            <Button type="button" size="sm" variant="outline" onClick={() => { setWti(baseWti * 0.8); setHh(baseHh * 0.8); }}>Price −20%</Button>
            <Button type="button" size="sm" variant="outline" onClick={() => setOffer(Math.round(engine.walkAway))}>Pay walk-away</Button>
          </div>
          <div className="space-y-2 border-t pt-3">
            <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Saved scenarios</p>
            <div className="flex gap-2">
              <input className="h-9 min-w-0 flex-1 rounded-md border bg-card px-2" placeholder="Name, e.g. Low gas" value={name} maxLength={80} onChange={(event) => setName(event.target.value)} />
              <Button type="button" size="sm" onClick={save} disabled={saving}>{saving ? "Saving…" : "Save"}</Button>
            </div>
            {scenarios.length ? (
              <ul className="space-y-1">
                {scenarios.map((item) => (
                  <li key={item.name}>
                    <button type="button" className="flex w-full justify-between rounded-md border px-2 py-1.5 text-left hover:border-primary" onClick={() => load(item)}>
                      <span className="truncate">{item.name}</span>
                      <span className="num text-xs text-muted-foreground">{item.outputs.irr == null ? "no IRR" : formatPct(item.outputs.irr)} · {formatMoney(item.outputs.pv10 ?? 0, true)}</span>
                    </button>
                  </li>
                ))}
              </ul>
            ) : <p className="text-xs text-muted-foreground">None yet. Save one to compare later; click a saved one to load it.</p>}
          </div>
        </form>
        <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-3">
            <Case title="Bear" note="Prices −20%, decline +20%" result={cases.bear} />
            <Case title="Base" note="Your slider settings" result={cases.base} highlight />
            <Case title="Bull" note="Prices +15%, decline −15%" result={cases.bull} />
          </div>
          <div className="surface-card flex h-80 flex-col p-3">
            <h3 className="mb-2 text-sm font-semibold">Monthly net cash to the owner, first 60 months</h3>
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={chart}>
                <XAxis dataKey="month" tick={tick} interval={11} tickFormatter={(month: number) => `M${month}`} />
                <YAxis tick={tick} tickFormatter={(value: number) => formatMoney(value, true)} />
                <Tooltip labelFormatter={(month) => `Month ${month}`} formatter={(value) => formatMoney(Number(value))} contentStyle={{ background: "hsl(var(--card))", border: "1px solid hsl(var(--border))" }} />
                <Legend wrapperStyle={{ fontSize: 12 }} />
                <Area dataKey="base" stroke="#ff8a3d" fill="#ff8a3d" fillOpacity={0.2} name="Base" />
                <Area dataKey="bull" stroke="#2dd4bf" fill="transparent" name="Bull" />
                <Area dataKey="bear" stroke="#fb7185" fill="transparent" name="Bear" />
              </AreaChart>
            </ResponsiveContainer>
          </div>
          <p className="text-xs text-muted-foreground">
            Starting point: {engine.deck.name} price deck, {engine.modelVersion}. Values are for a reference interest until owners are traced. Scenarios do not change the stored valuation.
          </p>
        </div>
      </div>
    </div>
  );
}

function Case({ title, note, result, highlight = false }: { title: string; note: string; result: Evaluation; highlight?: boolean }) {
  return (
    <div className={`surface-card p-4 ${highlight ? "border-primary" : ""}`}>
      <p className="text-xs uppercase tracking-wide text-muted-foreground">{title}</p>
      <p className="num mt-2 text-2xl font-semibold">{result.irr == null ? "—" : formatPct(result.irr)}</p>
      <p className="text-xs text-muted-foreground">IRR at this price · {note}</p>
      <dl className="mt-3 space-y-1 text-sm">
        <div className="flex justify-between"><dt>PV10</dt><dd className="num">{formatMoney(result.pv10, true)}</dd></div>
        <div className="flex justify-between"><dt>NPV after price</dt><dd className="num">{formatMoney(result.npv, true)}</dd></div>
        <div className="flex justify-between"><dt>Payout</dt><dd className="num">{result.payout == null ? "Never" : `${result.payout} mo`}</dd></div>
        <div className="flex justify-between"><dt>Cash multiple</dt><dd className="num">{formatNumber(result.multiple, 2)}×</dd></div>
      </dl>
    </div>
  );
}

function Slider({ label, help, value, min, max, step, format, onChange }: { label: string; help: string; value: number; min: number; max: number; step: number; format: (value: number) => string; onChange: (value: number) => void }) {
  return (
    <label className="block">
      <span className="flex justify-between"><span>{label}</span><span className="num">{format(value)}</span></span>
      <input className="mt-1 w-full" type="range" min={min} max={max} step={step} value={value} onChange={(event) => onChange(Number(event.target.value))} />
      <span className="block text-[11px] text-muted-foreground">{help}</span>
    </label>
  );
}
