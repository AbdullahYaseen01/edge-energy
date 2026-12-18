"use client";

import { DndContext, PointerSensor, useDraggable, useDroppable, useSensor, useSensors, type DragEndEvent } from "@dnd-kit/core";
import Link from "next/link";
import { useMemo, useState } from "react";
import { PageHeader } from "@/components/shared/page-header";
import { PIPELINE_STAGES } from "@/lib/constants";
import { formatMoney } from "@/lib/format";
import { useWorkspace } from "@/store/workspace-store";
import type { PipelineDeal, PipelineStage } from "@/types";

export function PipelineBoard({ initial }: { initial: PipelineDeal[] }) {
  const stored = useWorkspace((state) => state.deals);
  const ready = useWorkspace((state) => state.ready);
  const moveDeal = useWorkspace((state) => state.moveDeal);
  const deals = ready && stored.length > 0 ? stored : initial;
  const [view, setView] = useState<"board" | "list">("board");
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }));
  const value = useMemo(() => deals.filter((deal) => deal.stage !== "closed-lost").reduce((total, deal) => total + deal.value, 0), [deals]);

  function onDragEnd(event: DragEndEvent) {
    const stage = event.over?.id;
    if (typeof stage === "string" && PIPELINE_STAGES.some((item) => item.id === stage)) moveDeal(String(event.active.id), stage as PipelineStage);
  }

  return (
    <div className="flex h-[calc(100dvh-var(--shell-offset))] flex-col p-4 lg:p-6">
      <PageHeader eyebrow="Execute" title="Acquisition Pipeline" description={`${deals.length} deals · ${formatMoney(value, true)} open pipeline value, excluding closed-lost.`} actions={
        <div className="flex gap-2">
          <button type="button" className={`rounded-md border px-3 py-1.5 text-sm ${view === "board" ? "bg-muted" : ""}`} onClick={() => setView("board")}>Board</button>
          <button type="button" className={`rounded-md border px-3 py-1.5 text-sm ${view === "list" ? "bg-muted" : ""}`} onClick={() => setView("list")}>List</button>
        </div>
      } />
      {view === "board" ? <p className="-mt-3 mb-3 text-xs text-muted-foreground">Drag a card to another column to change its stage. Scroll sideways to see all {PIPELINE_STAGES.length} stages →</p> : null}
      {view === "list" ? (
        <div className="surface-card overflow-auto">
          <table className="w-full text-sm">
            <thead className="text-left text-xs uppercase text-muted-foreground"><tr><th className="p-3">Asset</th><th>Owner</th><th>Stage</th><th>Est. value</th><th>Offer</th><th>Days in stage</th><th>Next step</th></tr></thead>
            <tbody>{deals.map((deal) => <tr key={deal.id} className="border-t"><td className="p-3"><Link href={`/assets/${deal.opportunityId}`}>{deal.assetId}</Link></td><td>{deal.ownerName}</td><td>{PIPELINE_STAGES.find((stage) => stage.id === deal.stage)?.label}</td><td className="num">{formatMoney(deal.value, true)}</td><td className="num">{formatMoney(deal.offer, true)}</td><td className="num">{deal.daysInStage}</td><td>{deal.nextAction}</td></tr>)}</tbody>
          </table>
        </div>
      ) : (
        <DndContext sensors={sensors} onDragEnd={onDragEnd}>
          <div className="flex min-h-0 flex-1 items-start gap-3 overflow-auto pb-4">
            {PIPELINE_STAGES.map((stage) => (
              <Column key={stage.id} id={stage.id} label={stage.label} hint={stage.hint} deals={deals.filter((deal) => deal.stage === stage.id)} />
            ))}
          </div>
        </DndContext>
      )}
    </div>
  );
}

function Column({ id, label, hint, deals }: { id: string; label: string; hint: string; deals: PipelineDeal[] }) {
  const { setNodeRef, isOver } = useDroppable({ id });
  return (
    <section ref={setNodeRef} className={`w-64 shrink-0 rounded-lg border bg-card/50 p-2 ${isOver ? "border-primary" : ""}`}>
      <header className="mb-2 flex items-center justify-between px-1 text-xs font-medium uppercase tracking-wide text-muted-foreground" title={hint}><span>{label}</span><span className="num">{deals.length}</span></header>
      <div className="space-y-2">{deals.map((deal) => <Card key={deal.id} deal={deal} />)}</div>
    </section>
  );
}

function Card({ deal }: { deal: PipelineDeal }) {
  const { attributes, listeners, setNodeRef, transform } = useDraggable({ id: deal.id });
  const style = transform ? { transform: `translate3d(${transform.x}px, ${transform.y}px, 0)` } : undefined;
  return (
    <article ref={setNodeRef} style={style} {...listeners} {...attributes} className="cursor-grab rounded-md border bg-card p-3 text-sm shadow-sm active:cursor-grabbing">
      <Link href={`/assets/${deal.opportunityId}`} className="font-medium" onPointerDown={(event) => event.stopPropagation()}>{deal.assetId}</Link>
      <p className="text-xs text-muted-foreground">{deal.ownerName}</p>
      <p className="num mt-2"><span className="text-muted-foreground">value</span> {formatMoney(deal.value, true)} · <span className="text-muted-foreground">offer</span> {formatMoney(deal.offer, true)}</p>
      <p className="mt-1 text-xs text-muted-foreground">{deal.daysInStage} days in stage · next: {deal.nextAction}</p>
    </article>
  );
}
