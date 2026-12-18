"use client";

import Link from "next/link";
import { useState } from "react";
import { toast } from "sonner";
import { PageHeader } from "@/components/shared/page-header";
import { StatusPill } from "@/components/shared/indicators";
import { Timeline } from "@/components/shared/chart-card";
import { Button } from "@/components/ui/button";
import { formatMoney, formatPct, signalLabel } from "@/lib/format";
import { useWorkspace } from "@/store/workspace-store";
import type { OpportunitySummary, Owner } from "@/types";
import type { OwnerListItem, OwnerProfile } from "@/lib/owner-types";

export function OwnerDesk({ owners, profile }: { owners: OwnerListItem[]; profile: OwnerProfile | null }) {
  const [query, setQuery] = useState("");
  const filtered = owners.filter((owner) => owner.name.toLowerCase().includes(query.toLowerCase()));
  return (
    <div className="grid min-h-[calc(100dvh-var(--shell-offset))] lg:grid-cols-[320px_1fr]">
      <aside className="border-r p-4">
        <PageHeader eyebrow="Evaluate" title="Owner research" description={profile?.live ? "Owners found in recorded documents. Every interest traces to a deed." : "Fictional owners. Contacts stay masked until you reveal them."} />
        <input className="mb-3 h-9 w-full rounded-md border bg-card px-2 text-sm" placeholder="Search owners" value={query} onChange={(event) => setQuery(event.target.value)} />
        <ul className="max-h-[70vh] space-y-1 overflow-auto">
          {filtered.map((owner) => (
            <li key={owner.id}><Link href={`/owners/${owner.id}`} className={`block rounded-md px-2 py-2 text-sm hover:bg-muted ${profile?.owner.id === owner.id ? "bg-muted" : ""}`}><span className="font-medium">{owner.name}</span><span className="block text-xs text-muted-foreground">{owner.opportunityCount} {owner.opportunityCount === 1 ? "interest" : "interests"} · {owner.verification}</span></Link></li>
          ))}
        </ul>
      </aside>
      <section className="p-4 lg:p-6">{profile ? <Profile profile={profile} /> : <p>Select an owner.</p>}</section>
    </div>
  );
}

function Profile({ profile }: { profile: OwnerProfile }) {
  const flagged = useWorkspace((state) => state.doNotContact[profile.owner.id] ?? profile.owner.doNotContact);
  const setFlag = useWorkspace((state) => state.setDoNotContact);
  const revealed = useWorkspace((state) => state.revealed);
  const reveal = useWorkspace((state) => state.reveal);
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-xs uppercase tracking-wide text-muted-foreground">{profile.owner.entityType}{profile.live?.isDeceased ? " · deceased" : ""}</p>
          <h2 className="text-2xl font-semibold">{profile.owner.name}</h2>
          <div className="mt-2 flex flex-wrap gap-2"><StatusPill tone={profile.verification === "verified" ? "positive" : profile.verification === "probable" ? "pending" : "risk"}>{profile.verification}</StatusPill>{profile.owner.sellerSignals.map((signal) => <StatusPill key={signal} tone="royalty">{signalLabel(signal)}</StatusPill>)}</div>
        </div>
        <Button variant={flagged ? "destructive" : "outline"} onClick={() => { setFlag(profile.owner.id, !flagged); toast(flagged ? "Do-not-contact removed" : "Marked do not contact"); }}>{flagged ? "Clear do not contact" : "Do not contact"}</Button>
      </div>
      {flagged ? <p className="rounded-md border border-risk/40 bg-risk/10 p-3 text-sm">This owner is flagged do not contact. Outreach drafts will not be created for them.</p> : null}
      <div className="grid gap-4 lg:grid-cols-3">
        <ContactColumn title="Addresses" points={profile.owner.addresses} revealed={revealed} onReveal={reveal} />
        <ContactColumn title="Phones" points={profile.owner.phones} revealed={revealed} onReveal={reveal} />
        <ContactColumn title="Emails" points={profile.owner.emails} revealed={revealed} onReveal={reveal} />
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <div className="surface-card p-4">
          <h3 className="mb-3 text-sm font-semibold">Interests</h3>
          {profile.live ? (
            <>
              <ul className="space-y-2 text-sm">
                {profile.live.tracts.map((tract, index) => (
                  <li key={`${tract.tractId}-${index}`} className="flex items-center justify-between gap-3 border-b py-2">
                    {tract.tractId ? <Link href={`/tracts/${tract.tractId}`} className="font-medium">{tract.tractKey}</Link> : <span>{tract.tractKey ?? "Unlocated tract"}</span>}
                    <span className="text-right text-xs text-muted-foreground">{tract.interestType}{tract.inherited ? " · inherited" : ""}<span className="num block">{tract.fraction ?? "—"} · {tract.decimal != null ? tract.decimal.toFixed(8) : "—"}{tract.nra != null ? ` · ${tract.nra.toFixed(2)} NRA` : ""}</span></span>
                  </li>
                ))}
              </ul>
              {profile.live.totalNra != null ? <p className="mt-2 text-xs text-muted-foreground">Total {profile.live.totalNra.toFixed(2)} net royalty acres.</p> : null}
              {profile.live.aliases.length > 1 ? <p className="mt-2 text-xs text-muted-foreground">Also recorded as {profile.live.aliases.filter((alias) => alias !== profile.owner.name).join("; ")}.</p> : null}
              <h3 className="mb-2 mt-6 text-sm font-semibold">Why these signals</h3>
              <ul className="space-y-2 text-sm">
                {profile.live.evidence.map((signal) => <li key={signal.type}><span className="font-medium">{signal.type.replaceAll("_", " ")}</span><span className="num text-muted-foreground"> · {Math.round(signal.strength * 100)}%</span><p className="text-muted-foreground">{signal.evidence}</p></li>)}
                {profile.live.evidence.length === 0 ? <li className="text-muted-foreground">No seller signals yet.</li> : null}
              </ul>
            </>
          ) : (
            <ul className="space-y-2 text-sm">{profile.interests.map((interest) => <Interest key={interest.id} interest={interest} />)}</ul>
          )}
        </div>
        <div className="surface-card p-4">
          <h3 className="mb-3 text-sm font-semibold">Relatives and heirs</h3>
          <ul className="space-y-2 text-sm">{profile.owner.relatives.map((relative) => <li key={relative.ownerId}><Link href={`/owners/${relative.ownerId}`} className="font-medium">{relative.name}</Link><span className="text-muted-foreground"> · {relative.relation}</span></li>)}{profile.owner.relatives.length === 0 ? <li className="text-muted-foreground">No linked relatives in this book.</li> : null}</ul>
          <h3 className="mb-3 mt-6 text-sm font-semibold">Contact history</h3>
          <Timeline items={profile.owner.contactHistory.map((event) => ({ id: event.id, title: event.outcome, meta: `${event.channel} · ${event.date.slice(0, 10)}`, body: event.note }))} />
        </div>
      </div>
    </div>
  );
}

function ContactColumn({ title, points, revealed, onReveal }: { title: string; points: Owner["addresses"]; revealed: Record<string, boolean>; onReveal: (id: string) => void }) {
  return (
    <div className="surface-card p-4">
      <h3 className="mb-2 text-sm font-semibold">{title}</h3>
      {points.map((point) => (
        <div key={point.id} className="border-t py-2 text-sm">
          <p className="num">{revealed[point.id] ? point.value : point.masked}</p>
          <p className="text-xs text-muted-foreground">{point.status} · {point.source}</p>
          {revealed[point.id] ? null : <button type="button" className="text-xs text-primary" onClick={() => onReveal(point.id)}>Reveal</button>}
        </div>
      ))}
    </div>
  );
}

function Interest({ interest }: { interest: OpportunitySummary }) {
  return <li className="flex items-center justify-between gap-3 border-b py-2"><Link href={`/assets/${interest.id}`} className="font-medium">{interest.assetId}</Link><span className="text-right text-xs text-muted-foreground">{interest.county}<span className="num block">{formatMoney(interest.estimatedValue, true)} · {formatPct(interest.irr)}</span></span></li>;
}
