"use client";

import { useMemo, useState } from "react";
import { toast } from "sonner";
import { PageHeader } from "@/components/shared/page-header";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/scroll-area";
import { formatMoney } from "@/lib/format";
import { useWorkspace } from "@/store/workspace-store";
import type { OutreachDraft } from "@/types";

const TABS = ["pending", "approved", "scheduled", "rejected"] as const;

export function OutreachQueue({ initial }: { initial: OutreachDraft[] }) {
  const stored = useWorkspace((state) => state.outreach);
  const ready = useWorkspace((state) => state.ready);
  const update = useWorkspace((state) => state.updateOutreach);
  const items = ready && stored.length > 0 ? stored : initial;
  const [tab, setTab] = useState<(typeof TABS)[number]>("pending");
  const [activeId, setActiveId] = useState(items.find((item) => item.status === "pending")?.id ?? items[0]?.id ?? "");
  const [editing, setEditing] = useState(false);
  const visible = items.filter((item) => item.status === tab);
  const active = items.find((item) => item.id === activeId) ?? visible[0];
  const [draft, setDraft] = useState(active?.body ?? "");
  const counts = useMemo(() => Object.fromEntries(TABS.map((status) => [status, items.filter((item) => item.status === status).length])), [items]);

  return (
    <div className="mx-auto grid max-w-[1440px] gap-4 p-4 lg:grid-cols-[320px_1fr] lg:p-6">
      <div>
        <PageHeader eyebrow="Execute" title="Outreach approvals" description="Letters and emails stay here until you approve them. Agents do not send." />
        <div className="mb-3 flex flex-wrap gap-2">{TABS.map((status) => <button key={status} type="button" className={`rounded-full border px-3 py-1 text-xs capitalize ${tab === status ? "bg-brand text-brand-ink" : ""}`} onClick={() => setTab(status)}>{status} ({counts[status]})</button>)}</div>
        <ul className="space-y-2">
          {visible.map((item) => (
            <li key={item.id}><button type="button" onClick={() => { setActiveId(item.id); setDraft(item.body); setEditing(false); }} className={`w-full rounded-md border p-3 text-left ${item.id === active?.id ? "border-primary" : ""}`}><span className="font-medium">{item.ownerName}</span><span className="block text-xs text-muted-foreground">{item.assetId} · {item.channel} · {formatMoney(item.offer, true)}</span></button></li>
          ))}
          {visible.length === 0 ? <li className="text-sm text-muted-foreground">Nothing in this lane.</li> : null}
        </ul>
      </div>
      {active ? (
        <article className="surface-card p-5">
          <p className="text-xs uppercase tracking-wide text-muted-foreground">{active.channel} · {active.assetId} · score {active.score}</p>
          <h2 className="mt-1 text-xl font-semibold">{active.subject}</h2>
          {editing ? <Textarea className="mt-4 min-h-80 font-mono text-sm" value={draft} onChange={(event) => setDraft(event.target.value)} /> : <pre className="mt-4 whitespace-pre-wrap font-sans text-sm leading-6">{active.body}</pre>}
          <h3 className="mt-6 text-sm font-semibold">Why this was drafted</h3>
          <ul className="mt-2 space-y-2 text-sm">{active.justifications.map((item) => <li key={item.text} className="rounded-md border p-3">{item.text}<span className="mt-1 block text-xs text-muted-foreground">{item.source}</span></li>)}</ul>
          <div className="mt-4 flex flex-wrap gap-2">
            <Button variant="outline" onClick={() => setEditing((value) => !value)}>{editing ? "Preview" : "Edit"}</Button>
            {editing ? <Button variant="outline" onClick={() => { update(active.id, { body: draft }); toast.success("Draft saved"); }}>Save edit</Button> : null}
            <Button onClick={() => { update(active.id, { status: "approved", body: editing ? draft : active.body }); toast.success("Approved. Still not sent."); }}>Approve</Button>
            <Button variant="outline" onClick={() => { const when = new Date(Date.now() + 3 * 86400000).toISOString(); update(active.id, { status: "scheduled", scheduledFor: when }); toast.success("Scheduled for three days out"); }}>Schedule</Button>
            <Button variant="destructive" onClick={() => { update(active.id, { status: "rejected" }); toast("Rejected. The file stays closed."); }}>Reject</Button>
          </div>
        </article>
      ) : null}
    </div>
  );
}
