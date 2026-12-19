"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { StatusBadge } from "@/components/asset/engine-panels";
import { PageHeader } from "@/components/shared/page-header";
import { Button } from "@/components/ui/button";
import { BASIN_META, BASIN_ORDER } from "@/lib/constants";
import { SCORE_COMPONENTS, type EngineCriteria, type OpportunityStatus } from "@/lib/engine";
import type { RescoreResult } from "@/server/services/opportunities";

const WEIGHT_HELP: Record<(typeof SCORE_COMPONENTS)[number], string> = {
  economics: "IRR at the offer, value spread, payout speed",
  seller: "Seller signals (skipped until owners are traced)",
  momentum: "Recent permits and operator activity",
  confidence: "Decline-fit quality and evidence freshness",
  feasibility: "Owners to reach, title conflicts, contacts",
};

const STATUSES: OpportunityStatus[] = ["qualified", "watchlist", "needs_review", "disqualified"];

/** Investment criteria backed by the engine: preview the effect on the stored book, then save a new version and rescore it. */
export function EngineCriteriaStudio({ initial, version, canSave }: { initial: EngineCriteria; version: number | null; canSave: boolean }) {
  const router = useRouter();
  const [criteria, setCriteria] = useState<EngineCriteria>(initial);
  const [preview, setPreview] = useState<RescoreResult | null>(null);
  const [busy, setBusy] = useState<"preview" | "save" | null>(null);
  const set = <K extends keyof EngineCriteria>(key: K, value: EngineCriteria[K]) => { setCriteria((current) => ({ ...current, [key]: value })); setPreview(null); };

  async function submit(dryRun: boolean) {
    setBusy(dryRun ? "preview" : "save");
    const response = await fetch("/api/criteria", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ criteria, dryRun }) }).catch(() => null);
    setBusy(null);
    if (!response?.ok) {
      const message = response ? ((await response.json().catch(() => ({}))) as { error?: string }).error : null;
      return toast.error(message === "invalid_request" ? "Check the numbers: one of them is out of range." : message ?? "The request failed. Try again.");
    }
    const result = (await response.json()) as RescoreResult;
    setPreview(result);
    if (!dryRun) {
      toast.success(`Saved version ${result.version} and rescored ${result.total.toLocaleString("en-US")} leases`);
      router.refresh();
    }
  }

  const number = (key: keyof EngineCriteria, label: string, help: string, scale = 1, step = 1) => (
    <label className="text-sm">
      {label}
      <input className="mt-1 h-9 w-full rounded-md border bg-card px-2" type="number" step={step} value={Math.round((criteria[key] as number) * scale * 100) / 100}
        onChange={(event) => set(key, (Number(event.target.value) / scale) as never)} />
      <span className="mt-1 block text-[11px] text-muted-foreground">{help}</span>
    </label>
  );

  return (
    <div className="mx-auto grid max-w-[1440px] gap-4 p-4 lg:grid-cols-[1fr_400px] lg:p-6">
      <div className="space-y-4">
        <PageHeader
          eyebrow="System"
          title="Investment criteria"
          description={`Your buy box and scoring weights. Preview shows how the stored book would change; Save writes a new version${version ? ` (now v${version})` : ""} and rescores every stored lease at once. The nightly engine uses the latest version.`}
        />
        <fieldset className="surface-card space-y-2 p-4">
          <legend className="text-sm font-semibold">Basins in the buy box</legend>
          <div className="flex flex-wrap gap-3">
            {BASIN_ORDER.map((basin) => (
              <label key={basin} className="flex items-center gap-2 text-sm">
                <input type="checkbox" checked={criteria.basins.includes(basin)} onChange={(event) => set("basins", event.target.checked ? [...criteria.basins, basin] : criteria.basins.filter((item) => item !== basin))} />
                {BASIN_META[basin].label}
              </label>
            ))}
          </div>
        </fieldset>
        <fieldset className="surface-card grid gap-3 p-4 sm:grid-cols-2">
          <legend className="text-sm font-semibold">Filters (failing any one disqualifies a lease)</legend>
          {number("min_value", "Minimum value ($)", "PV10 below this is too small to pursue.", 1, 1000)}
          {number("max_value", "Maximum value ($)", "PV10 above this is outside the budget.", 1, 1000)}
          {number("min_irr", "Minimum IRR (%)", "IRR at the recommended offer.", 100)}
          {number("max_payout_months", "Maximum payout (months)", "Time for net cash to repay the offer.")}
        </fieldset>
        <fieldset className="surface-card grid gap-3 p-4 sm:grid-cols-3">
          <legend className="text-sm font-semibold">Status bars</legend>
          {number("qualified_score", "Qualified at score", "At or above: Qualified.")}
          {number("watchlist_score", "Watchlist at score", "At or above: Watchlist.")}
          {number("max_evidence_age_days", "Evidence older than (days)", "Older evidence: Needs review.")}
        </fieldset>
        <fieldset className="surface-card space-y-3 p-4">
          <legend className="text-sm font-semibold">Scoring weights</legend>
          <p className="text-xs text-muted-foreground">Each lease gets five 0–100 sub-scores. The score is their weighted average, so only the ratio between weights matters.</p>
          {SCORE_COMPONENTS.map((name) => (
            <label key={name} className="block text-sm">
              <span className="capitalize">{name}</span> <span className="text-xs text-muted-foreground">· {WEIGHT_HELP[name]}</span>
              <span className="num float-right">{criteria.weights[name]}</span>
              <input className="mt-1 w-full" type="range" min={0} max={60} value={criteria.weights[name]} onChange={(event) => set("weights", { ...criteria.weights, [name]: Number(event.target.value) })} />
            </label>
          ))}
        </fieldset>
      </div>
      <aside className="surface-card h-fit space-y-3 p-4 lg:sticky lg:top-20">
        <h2 className="text-sm font-semibold">Effect on the stored book</h2>
        <div className="flex flex-wrap gap-2">
          <Button onClick={() => submit(true)} disabled={busy !== null} variant="outline">{busy === "preview" ? "Calculating…" : "Preview changes"}</Button>
          <Button onClick={() => submit(false)} disabled={busy !== null || !canSave} title={canSave ? undefined : "Only an admin can save criteria."}>{busy === "save" ? "Rescoring…" : "Save and rescore"}</Button>
          <Button variant="ghost" onClick={() => { setCriteria(initial); setPreview(null); }} disabled={busy !== null}>Reset</Button>
        </div>
        {busy === "save" ? <div className="h-1.5 overflow-hidden rounded-full bg-muted"><div className="h-1.5 w-1/3 animate-pulse rounded-full bg-primary" /></div> : null}
        {preview ? (
          <>
            <dl className="grid grid-cols-2 gap-2 text-sm">
              {STATUSES.map((status) => <div key={status} className="rounded-md border p-2"><dt><StatusBadge status={status} /></dt><dd className="num mt-1 text-lg font-semibold">{(preview.statuses[status] ?? 0).toLocaleString("en-US")}</dd></div>)}
            </dl>
            <p className="text-xs text-muted-foreground">{preview.changes.length ? "Leases whose status changes or that move 25+ places, by new rank:" : "No lease changes status or moves 25+ places."}</p>
            <ol className="max-h-[420px] space-y-1 overflow-y-auto text-sm">
              {preview.changes.map((item) => (
                <li key={item.id} className="rounded-md border p-2">
                  <Link href={`/assets/${item.id}`} className="font-medium hover:text-primary">{item.assetId}</Link>
                  <p className="text-xs text-muted-foreground">#{item.before.rank} → #{item.after.rank} · score {item.before.score} → {item.after.score} · {item.before.status.replace("_", " ")} → {item.after.status.replace("_", " ")}</p>
                </li>
              ))}
            </ol>
          </>
        ) : <p className="text-sm text-muted-foreground">Change a setting, then Preview to see how many leases qualify and which ones move. Nothing is saved until you press Save.</p>}
      </aside>
    </div>
  );
}
