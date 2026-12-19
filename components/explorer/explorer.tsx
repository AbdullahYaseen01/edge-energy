"use client";

import { type ColumnDef } from "@tanstack/react-table";
import { LayoutGrid, Table2 } from "lucide-react";
import Link from "next/link";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { STATUS_META, StatusBadge } from "@/components/asset/engine-panels";
import { ConfidenceBadge } from "@/components/shared/confidence-badge";
import { DataTable } from "@/components/shared/data-table";
import { EmptyState, PageHeader } from "@/components/shared/page-header";
import { ScoreRing, StatusPill } from "@/components/shared/indicators";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { ASSET_TYPE_META, BASIN_ORDER, BASIN_META, COUNTIES, OPERATORS, SIGNAL_META } from "@/lib/constants";
import { downloadCsv } from "@/lib/csv";
import { filterOpportunities } from "@/lib/filters";
import { formatAcres, formatMoney, formatPct, formatShortPlace, signalLabel } from "@/lib/format";
import { useWorkspace } from "@/store/workspace-store";
import type { AssetType, ConfidenceLevel, OpportunityFilters, OpportunityStatus, OpportunitySummary, SellerSignal } from "@/types";

function chips(filters: OpportunityFilters) {
  const items: { key: string; label: string; clear: Partial<OpportunityFilters> }[] = [];
  if (filters.basin && filters.basin !== "all") items.push({ key: "basin", label: BASIN_META[filters.basin].label, clear: { basin: "all" } });
  if (filters.state && filters.state !== "all") items.push({ key: "state", label: filters.state, clear: { state: "all" } });
  if (filters.county) items.push({ key: "county", label: filters.county, clear: { county: undefined } });
  if (filters.operator) items.push({ key: "operator", label: filters.operator, clear: { operator: undefined } });
  if (filters.producing && filters.producing !== "all") items.push({ key: "producing", label: filters.producing, clear: { producing: "all" } });
  if (filters.irrMin) items.push({ key: "irr", label: `IRR ≥ ${filters.irrMin}%`, clear: { irrMin: undefined } });
  if (filters.scoreMin) items.push({ key: "score", label: `Score ≥ ${filters.scoreMin}`, clear: { scoreMin: undefined } });
  if (filters.valueMin) items.push({ key: "value", label: `Value ≥ ${filters.valueMin}`, clear: { valueMin: undefined } });
  if (filters.payoutMax) items.push({ key: "payout", label: `Payout ≤ ${filters.payoutMax} mo`, clear: { payoutMax: undefined } });
  if (filters.permitWithinMiles) items.push({ key: "permits", label: `Permits within ${filters.permitWithinMiles} mi`, clear: { permitWithinMiles: null } });
  if (filters.evidenceWithinMonths) items.push({ key: "evidence", label: "Evidence in 6 months", clear: { evidenceWithinMonths: null } });
  filters.assetTypes?.forEach((type) => items.push({ key: type, label: ASSET_TYPE_META[type].short, clear: { assetTypes: filters.assetTypes?.filter((item) => item !== type) } }));
  filters.sellerSignals?.forEach((signal) => items.push({ key: signal, label: signalLabel(signal), clear: { sellerSignals: filters.sellerSignals?.filter((item) => item !== signal) } }));
  filters.confidence?.forEach((level) => items.push({ key: level, label: level, clear: { confidence: filters.confidence?.filter((item) => item !== level) } }));
  return items;
}

const SAVED = [
  { id: "hv", name: "Haynesville · IRR > 18%", filters: { basin: "haynesville" as const, irrMin: 18 } },
  { id: "probate", name: "Recent probate", filters: { sellerSignals: ["probate"] as SellerSignal[] } },
  { id: "permian", name: "Permian producing", filters: { basin: "permian" as const, producing: "producing" as const } },
  { id: "funds", name: "Suspended funds", filters: { sellerSignals: ["unclaimed"] as SellerSignal[] } },
];

const LIVE_VIEWS = [
  { id: "qualified", name: "Qualified only", filters: {}, status: "qualified" as const },
  { id: "passing", name: "Passing the buy box", filters: {}, status: "passing" as const },
  { id: "irr", name: "IRR over 25%", filters: { irrMin: 25 }, status: "passing" as const },
  { id: "permian", name: "Permian", filters: { basin: "permian" as const }, status: "passing" as const },
  { id: "review", name: "Needs review", filters: {}, status: "needs_review" as const },
];

export function Explorer({ opportunities, initialCounty = "", initialOperator = "", initialState = "all" }: { opportunities: OpportunitySummary[]; initialCounty?: string; initialOperator?: string; initialState?: "TX" | "LA" | "all" }) {
  const addDeals = useWorkspace((state) => state.addDeals);
  const enqueueOutreach = useWorkspace((state) => state.enqueueOutreach);
  const [mode, setMode] = useState<"table" | "cards">("table");
  const [filters, setFilters] = useState<OpportunityFilters>({ county: initialCounty || undefined, operator: initialOperator || undefined, state: initialState, hideClosed: true, producing: "all" });
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [active, setActive] = useState<OpportunitySummary | null>(null);
  const live = opportunities.some((row) => row.status);
  const [status, setStatus] = useState<OpportunityStatus | "passing" | "all">(live ? "passing" : "all");
  const rows = useMemo(() => filterOpportunities(opportunities, filters).filter((row) => status === "all" || (status === "passing" ? row.status === "qualified" || row.status === "watchlist" : row.status === status)), [opportunities, filters, status]);
  const countyOptions = useMemo(() => (live ? [...new Set(opportunities.map((row) => row.county))].sort() : COUNTIES.map((county) => county.name)), [live, opportunities]);
  const operatorOptions = useMemo(() => (live ? [...new Set(opportunities.map((row) => row.operator))].sort() : OPERATORS), [live, opportunities]);
  const views = live ? LIVE_VIEWS : SAVED;
  const columns = useMemo<ColumnDef<OpportunitySummary, unknown>[]>(() => [
    { id: "score", header: "Score", accessorFn: (row) => row.score, cell: ({ row }) => <ScoreRing score={row.original.score} size={34} /> },
    { id: "status", header: "Status", accessorFn: (row) => row.status ?? "", cell: ({ row }) => (row.original.status ? <StatusBadge status={row.original.status} /> : null) },
    { id: "asset", header: "Asset", accessorFn: (row) => row.assetId, cell: ({ row }) => <div><p className="font-medium">{row.original.assetId}</p><p className="text-xs text-muted-foreground">{row.original.operator}</p></div> },
    { id: "place", header: "County", accessorFn: (row) => row.county, cell: ({ row }) => formatShortPlace(row.original.county, row.original.countyKind) },
    { id: "type", header: "Type", accessorFn: (row) => row.assetType, cell: ({ row }) => <StatusPill tone={row.original.producing ? "producing" : "permitted"}>{ASSET_TYPE_META[row.original.assetType].short}</StatusPill> },
    { id: "nra", header: "NRA", accessorFn: (row) => row.nra, cell: ({ row }) => <span className="num">{formatAcres(row.original.nra)}</span> },
    { id: "value", header: "Est. value", accessorFn: (row) => row.estimatedValue, cell: ({ row }) => <span className="num">{formatMoney(row.original.estimatedValue, true)}</span> },
    { id: "offer", header: "Offer", accessorFn: (row) => row.recommendedOffer, cell: ({ row }) => <span className="num">{formatMoney(row.original.recommendedOffer, true)}</span> },
    { id: "irr", header: "IRR", accessorFn: (row) => row.irr, cell: ({ row }) => <span className="num text-positive">{formatPct(row.original.irr)}</span> },
    { id: "confidence", header: "Confidence", cell: ({ row }) => <ConfidenceBadge level={row.original.confidence.level} sources={row.original.confidence.sources} compact /> },
  ], []);

  function patch(next: Partial<OpportunityFilters>) {
    setFilters((current) => ({ ...current, ...next }));
  }

  function addSelected() {
    const chosen = rows.filter((row) => selected.has(row.id));
    addDeals(chosen.map((row) => ({
      id: `DEAL-NEW-${row.id}`,
      opportunityId: row.id,
      ownerId: row.primaryOwnerId,
      stage: "identified" as const,
      offer: Math.round(row.recommendedOffer),
      value: Math.round(row.estimatedValue),
      daysInStage: 0,
      nextAction: "Confirm title and the owner list",
      stageEnteredAt: new Date().toISOString(),
      closedPrice: null,
      assetId: row.assetId,
      assetName: row.name,
      ownerName: row.primaryOwnerName,
      county: row.county,
      state: row.state,
      basin: row.basin,
      assetType: row.assetType,
      score: row.score,
    })));
    toast.success(`${chosen.length || 0} added to the pipeline`);
    setSelected(new Set());
  }

  function sendSelected() {
    const chosen = rows.filter((row) => selected.has(row.id));
    enqueueOutreach(chosen.map((row) => {
      const place = formatShortPlace(row.county, row.countyKind);
      return {
        id: `OUT-NEW-${row.id}`,
        opportunityId: row.id,
        ownerId: row.primaryOwnerId,
        channel: "letter" as const,
        subject: `${place} mineral offer · ${row.assetId}`,
        body: `Dear ${row.primaryOwnerName},\n\nEDGE Energy is prepared to discuss a purchase of your interest in ${row.assetId}, ${place}. The desk recommendation is ${formatMoney(row.recommendedOffer)} against an estimated value of ${formatMoney(row.estimatedValue)}. This draft is waiting for your approval and has not been sent.\n\nNathan\nDirector of Acquisitions\nEDGE Energy`,
        status: "pending" as const,
        scheduledFor: null,
        createdAt: new Date().toISOString(),
        justifications: [{ text: row.headline || `Score ${row.score} on ${place}`, source: "Opportunity score" }],
        ownerName: row.primaryOwnerName,
        assetId: row.assetId,
        assetName: row.name,
        county: row.county,
        state: row.state,
        offer: Math.round(row.recommendedOffer),
        score: row.score,
      };
    }));
    toast.success(`${chosen.length} queued for outreach review. Nothing is sent until you approve it.`);
    setSelected(new Set());
  }

  return (
    <div className="mx-auto flex max-w-[1680px] flex-col gap-4 p-4 lg:p-6">
      <PageHeader eyebrow="Discover" title="Opportunity Explorer" description={`${rows.length.toLocaleString("en-US")} targets in view, ranked by score. Closed deals are hidden; untick Hide closed deals in the filters to include them.`} actions={
        <div className="flex gap-2">
          <Button variant={mode === "table" ? "default" : "outline"} size="icon" aria-label="Table view" onClick={() => setMode("table")}><Table2 /></Button>
          <Button variant={mode === "cards" ? "default" : "outline"} size="icon" aria-label="Card view" onClick={() => setMode("cards")}><LayoutGrid /></Button>
        </div>
      } />
      <div className="flex flex-wrap gap-2">
        {views.map((view) => <button key={view.id} type="button" className="rounded-full border px-3 py-1 text-xs hover:bg-muted" onClick={() => { setFilters({ hideClosed: true, ...view.filters }); if ("status" in view) setStatus(view.status); }}>{view.name}</button>)}
      </div>
      <div className="flex flex-wrap gap-2">
        {chips(filters).map((chip) => (
          <button key={chip.key} type="button" className="rounded-full bg-muted px-3 py-1 text-xs" onClick={() => patch(chip.clear)} aria-label={`Remove ${chip.label}`}>{chip.label} ×</button>
        ))}
      </div>
      <div className="grid gap-4 lg:grid-cols-[280px_1fr]">
        <aside className="surface-card h-fit space-y-3 p-4">
          {live ? <label className="block text-xs text-muted-foreground">Status<select className="mt-1 h-9 w-full rounded-md border bg-card px-2 text-sm" value={status} onChange={(event) => setStatus(event.target.value as typeof status)}><option value="passing">Passing the buy box</option><option value="all">All stored leases</option>{(Object.keys(STATUS_META) as OpportunityStatus[]).map((key) => <option key={key} value={key}>{STATUS_META[key].label}</option>)}</select></label> : null}
          <label className="block text-xs text-muted-foreground">Search<input className="mt-1 h-9 w-full rounded-md border bg-card px-2 text-sm text-foreground" value={filters.query ?? ""} onChange={(event) => patch({ query: event.target.value })} /></label>
          <label className="block text-xs text-muted-foreground">Basin<select className="mt-1 h-9 w-full rounded-md border bg-card px-2 text-sm" value={filters.basin ?? "all"} onChange={(event) => patch({ basin: event.target.value as OpportunityFilters["basin"] })}><option value="all">All basins</option>{BASIN_ORDER.map((id) => <option key={id} value={id}>{BASIN_META[id].label}</option>)}</select></label>
          <label className="block text-xs text-muted-foreground">State<select className="mt-1 h-9 w-full rounded-md border bg-card px-2 text-sm" value={filters.state ?? "all"} onChange={(event) => patch({ state: event.target.value as OpportunityFilters["state"] })}><option value="all">Texas and Louisiana</option><option value="TX">Texas</option><option value="LA">Louisiana</option></select></label>
          <label className="block text-xs text-muted-foreground">County / parish<select className="mt-1 h-9 w-full rounded-md border bg-card px-2 text-sm" value={filters.county ?? ""} onChange={(event) => patch({ county: event.target.value || undefined })}><option value="">All</option>{countyOptions.map((county) => <option key={county} value={county}>{county}</option>)}</select></label>
          <label className="block text-xs text-muted-foreground">Operator<select className="mt-1 h-9 w-full rounded-md border bg-card px-2 text-sm" value={filters.operator ?? ""} onChange={(event) => patch({ operator: event.target.value || undefined })}><option value="">All</option>{operatorOptions.map((operator) => <option key={operator} value={operator}>{operator}</option>)}</select></label>
          <fieldset className="space-y-1"><legend className="text-xs text-muted-foreground">Asset type</legend>{(Object.keys(ASSET_TYPE_META) as AssetType[]).map((type) => <label key={type} className="flex items-center gap-2 text-sm"><input type="checkbox" checked={filters.assetTypes?.includes(type) ?? false} onChange={(event) => { const current = new Set(filters.assetTypes ?? []); if (event.target.checked) current.add(type); else current.delete(type); patch({ assetTypes: [...current] }); }} />{ASSET_TYPE_META[type].label}</label>)}</fieldset>
          <label className="block text-xs text-muted-foreground">Production<select className="mt-1 h-9 w-full rounded-md border bg-card px-2 text-sm" value={filters.producing ?? "all"} onChange={(event) => patch({ producing: event.target.value as OpportunityFilters["producing"] })}><option value="all">All</option><option value="producing">Producing</option><option value="non-producing">Non-producing</option></select></label>
          <div className="grid grid-cols-2 gap-2 text-xs text-muted-foreground">
            <label>Min IRR %<input className="mt-1 h-9 w-full rounded-md border bg-card px-2 text-sm text-foreground" type="number" value={filters.irrMin ?? ""} onChange={(event) => patch({ irrMin: event.target.value ? Number(event.target.value) : undefined })} /></label>
            <label>Min score<input className="mt-1 h-9 w-full rounded-md border bg-card px-2 text-sm text-foreground" type="number" value={filters.scoreMin ?? ""} onChange={(event) => patch({ scoreMin: event.target.value ? Number(event.target.value) : undefined })} /></label>
            <label>Min value<input className="mt-1 h-9 w-full rounded-md border bg-card px-2 text-sm text-foreground" type="number" value={filters.valueMin ?? ""} onChange={(event) => patch({ valueMin: event.target.value ? Number(event.target.value) : undefined })} /></label>
            <label>Max payout<input className="mt-1 h-9 w-full rounded-md border bg-card px-2 text-sm text-foreground" type="number" value={filters.payoutMax ?? ""} onChange={(event) => patch({ payoutMax: event.target.value ? Number(event.target.value) : undefined })} /></label>
          </div>
          <label className="block text-xs text-muted-foreground">Permits within miles<input className="mt-1 h-9 w-full rounded-md border bg-card px-2 text-sm text-foreground" type="number" placeholder="e.g. 5" value={filters.permitWithinMiles ?? ""} onChange={(event) => patch({ permitWithinMiles: event.target.value ? Number(event.target.value) : null })} /></label>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={filters.evidenceWithinMonths === 6} onChange={(event) => patch({ evidenceWithinMonths: event.target.checked ? 6 : null })} />Evidence in the last 6 months</label>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={filters.hideClosed !== false} onChange={(event) => patch({ hideClosed: event.target.checked })} />Hide closed deals</label>
          <fieldset className="space-y-1"><legend className="text-xs text-muted-foreground">Seller signals</legend>{(Object.keys(SIGNAL_META) as SellerSignal[]).map((signal) => <label key={signal} className="flex items-center gap-2 text-sm"><input type="checkbox" checked={filters.sellerSignals?.includes(signal) ?? false} onChange={(event) => { const current = new Set(filters.sellerSignals ?? []); if (event.target.checked) current.add(signal); else current.delete(signal); patch({ sellerSignals: [...current] }); }} />{signalLabel(signal)}</label>)}</fieldset>
          <fieldset className="space-y-1"><legend className="text-xs text-muted-foreground">Confidence</legend>{(["high", "medium", "low"] as ConfidenceLevel[]).map((level) => <label key={level} className="flex items-center gap-2 text-sm capitalize"><input type="checkbox" checked={filters.confidence?.includes(level) ?? false} onChange={(event) => { const current = new Set(filters.confidence ?? []); if (event.target.checked) current.add(level); else current.delete(level); patch({ confidence: [...current] }); }} />{level}</label>)}</fieldset>
          <Button variant="outline" size="sm" onClick={() => { setFilters({ hideClosed: true }); setStatus("all"); }}>Clear filters</Button>
        </aside>
        <div className="min-w-0">
          {mode === "table" ? (
            <DataTable data={rows} columns={columns} getRowId={(row) => row.id} selected={selected} onSelectedChange={setSelected} onRowClick={setActive} empty={<EmptyState title="No targets match" body="Widen the basin, score, or seller-signal filters." action={{ label: "Clear filters", onClick: () => setFilters({ hideClosed: true }) }} />} />
          ) : rows.length === 0 ? (
            <EmptyState title="No targets match" body="Widen the basin, score, or seller-signal filters." action={{ label: "Clear filters", onClick: () => setFilters({ hideClosed: true }) }} />
          ) : (
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
              {rows.map((row) => (
                <button key={row.id} type="button" onClick={() => setActive(row)} className="surface-card p-4 text-left hover:border-primary/40">
                  <div className="flex items-start justify-between"><ScoreRing score={row.score} /><ConfidenceBadge level={row.confidence.level} compact /></div>
                  <p className="mt-3 font-medium">{row.assetId}</p>
                  <p className="text-xs text-muted-foreground">{formatShortPlace(row.county, row.countyKind)} · {BASIN_META[row.basin].label}</p>
                  <p className="num mt-2 text-lg">{formatMoney(row.estimatedValue, true)}</p>
                  <p className="num text-xs text-positive">{formatPct(row.irr)} IRR · {formatAcres(row.nra)} NRA</p>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
      {selected.size > 0 ? (
        <div className="glass-panel fixed bottom-4 left-1/2 z-30 flex -translate-x-1/2 items-center gap-3 px-4 py-3">
          <span className="text-sm">{selected.size} selected</span>
          <Button size="sm" onClick={addSelected}>Add to pipeline</Button>
          <Button size="sm" variant="outline" onClick={() => { downloadCsv("edge-opportunities.csv", rows.filter((row) => selected.has(row.id)).map((row) => ({ asset: row.assetId, county: row.county, value: Math.round(row.estimatedValue), offer: Math.round(row.recommendedOffer), irr: (row.irr * 100).toFixed(1) }))); toast.success("CSV downloaded"); }}>Export</Button>
          <Button size="sm" variant="outline" onClick={sendSelected}>Send to outreach review</Button>
        </div>
      ) : null}
      <Sheet open={Boolean(active)} onOpenChange={(open) => { if (!open) setActive(null); }}>
        <SheetContent>
          {active ? (
            <>
              <SheetHeader>
                <SheetTitle>{active.assetId}</SheetTitle>
                <p className="text-sm text-muted-foreground">{active.legalDescription}</p>
              </SheetHeader>
              <div className="grid grid-cols-2 gap-3 text-sm">
                <Metric label="Est. value" value={formatMoney(active.estimatedValue)} />
                <Metric label="Offer" value={formatMoney(active.recommendedOffer)} />
                <Metric label="IRR" value={formatPct(active.irr)} />
                <Metric label="Payout" value={active.payoutMonths >= 999 ? "Never" : `${active.payoutMonths} mo`} />
                <Metric label="NRA" value={formatAcres(active.nra)} />
                {active.status ? <Metric label="Latest evidence" value={`${active.evidenceAgeDays ?? 0} days ago`} /> : <Metric label="Nearest permit" value={`${active.nearestPermitMiles.toFixed(1)} mi`} />}
              </div>
              {active.status ? (
                <div className="space-y-2 rounded-md border p-3 text-sm">
                  <div className="flex items-center justify-between"><StatusBadge status={active.status} /><span className="num">Score {active.score}</span></div>
                  <p className="text-muted-foreground">{active.statusReason}</p>
                  {Object.entries(active.components ?? {}).map(([name, value]) => (
                    <div key={name} className="flex items-center gap-2 text-xs"><span className="w-20 capitalize">{name}</span><div className="h-1.5 flex-1 rounded-full bg-muted"><div className="h-1.5 rounded-full bg-primary" style={{ width: `${Math.max(value, 0)}%` }} /></div><span className="num w-14 text-right">{value < 0 ? "n/a" : Math.round(value)}</span></div>
                  ))}
                  <p className="text-[11px] text-muted-foreground">Seller is n/a until owners are traced. Values are for a 20 NRA reference interest.</p>
                </div>
              ) : <p className="text-sm text-muted-foreground">{active.headline}</p>}
              <div className="flex flex-wrap gap-1">{active.sellerSignals.map((signal) => <StatusPill key={signal} tone="pending">{signalLabel(signal)}</StatusPill>)}</div>
              <div className="mt-auto flex gap-2">
                <Button asChild><Link href={`/assets/${active.id}`}>Open full analysis</Link></Button>
                <Button variant="outline" asChild><Link href={`/valuation?asset=${active.id}`}>Value</Link></Button>
              </div>
            </>
          ) : null}
        </SheetContent>
      </Sheet>
    </div>
  );
}

function Metric({ label, value }: { label: string; value: string }) {
  return <div className="rounded-md border p-2"><p className="text-[11px] uppercase tracking-wide text-muted-foreground">{label}</p><p className="num font-medium">{value}</p></div>;
}
