"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { EmptyState, PageHeader } from "@/components/shared/page-header";
import { StatusPill } from "@/components/shared/indicators";
import { Button } from "@/components/ui/button";
import type { AuditRow, Box, DocumentPageData, DocumentRow, ExtractionRow, ReviewItem } from "@/server/services/agents";

interface DocumentDetail {
  doc: DocumentRow;
  pages: DocumentPageData[];
  extractions: ExtractionRow[];
  audit: AuditRow[];
  tracts: { id: string; tractKey: string }[];
  fileUrl: string | null;
}

const STAGE_TONE: Record<string, "positive" | "pending" | "risk" | "default"> = {
  done: "positive",
  needs_review: "pending",
  failed: "risk",
};

export function ReviewDesk({ reviews, documents, live, allowed }: { reviews: ReviewItem[]; documents: DocumentRow[]; live: boolean; allowed: boolean }) {
  const router = useRouter();
  const [index, setIndex] = useState(0);
  const [detail, setDetail] = useState<DocumentDetail | null>(null);
  const [editing, setEditing] = useState(false);
  const [edits, setEdits] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [focus, setFocus] = useState<ExtractionRow | null>(null);
  const item = reviews[index] ?? null;

  useEffect(() => {
    setEditing(false);
    setEdits({});
    setFocus(null);
    setDetail(null);
    if (!item?.documentId) return;
    let cancelled = false;
    fetch(`/api/documents/${item.documentId}`)
      .then((response) => (response.ok ? response.json() : null))
      .then((body: DocumentDetail | null) => { if (!cancelled) setDetail(body); })
      .catch(() => undefined);
    return () => { cancelled = true; };
  }, [item?.id, item?.documentId]);

  const fields = reviewFields(item, detail);

  const decide = useCallback(async (decision: "approve" | "reject" | "edit") => {
    if (!item || busy) return;
    setBusy(true);
    const response = await fetch("/api/review", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: item.id, decision, edits: decision === "edit" ? edits : undefined }) });
    setBusy(false);
    if (!response.ok) {
      toast.error(response.status === 409 ? "Someone already decided this item." : "The decision did not save.");
      return;
    }
    toast.success(decision === "approve" ? "Approved" : decision === "reject" ? "Rejected" : "Corrected and approved");
    router.refresh();
  }, [item, busy, edits, router]);

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      const target = event.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA")) {
        if (event.key === "Escape") setEditing(false);
        return;
      }
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      const key = event.key.toLowerCase();
      if (key === "a") void decide("approve");
      else if (key === "r") void decide("reject");
      else if (key === "e") { event.preventDefault(); setEditing(true); }
      else if (key === "j" || event.key === "ArrowDown") setIndex((current) => Math.min(current + 1, reviews.length - 1));
      else if (key === "k" || event.key === "ArrowUp") setIndex((current) => Math.max(current - 1, 0));
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [decide, reviews.length]);

  if (!live) {
    return (
      <div className="mx-auto max-w-[1440px] p-4 lg:p-6">
        <PageHeader eyebrow="Evaluate" title="Review queue" description="Facts the agents were not sure about wait here for a person." />
        <EmptyState title="No database configured" body="The review queue reads from Postgres. Set DATABASE_URL to use it." />
      </div>
    );
  }
  if (!allowed) {
    return (
      <div className="mx-auto max-w-[1440px] p-4 lg:p-6">
        <PageHeader eyebrow="Evaluate" title="Review queue" />
        <EmptyState title="Analysts only" body="Your role can't review extracted facts. Ask an admin for analyst access." />
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-[1600px] p-4 lg:p-6">
      <PageHeader
        eyebrow="Evaluate"
        title="Review queue"
        description="Low-confidence and conflicting facts wait here. Nothing counts toward title until it is approved or auto-accepted."
        actions={<Upload onDone={() => router.refresh()} />}
      />
      <div className="grid gap-4 xl:grid-cols-[300px_1fr_380px]">
        <aside className="surface-card max-h-[78vh] overflow-auto p-2">
          <h2 className="px-2 py-1 text-xs font-semibold uppercase text-muted-foreground">Open items · {reviews.length}</h2>
          {reviews.length === 0 ? <p className="p-2 text-sm text-muted-foreground">Nothing to review.</p> : null}
          <ul className="space-y-1">
            {reviews.map((review, position) => (
              <li key={review.id}>
                <button type="button" onClick={() => setIndex(position)} className={`w-full rounded-md px-2 py-2 text-left text-sm hover:bg-muted ${position === index ? "bg-muted" : ""}`}>
                  <span className="flex items-center gap-2"><StatusPill tone={review.priority <= 2 ? "risk" : "pending"}>{review.itemType.replace("_", " ")}</StatusPill><span className="truncate text-xs text-muted-foreground">{review.documentTitle ?? "—"}</span></span>
                  <span className="mt-1 block line-clamp-2">{review.reason}</span>
                </button>
              </li>
            ))}
          </ul>
          <h2 className="mt-4 px-2 py-1 text-xs font-semibold uppercase text-muted-foreground">Recent documents</h2>
          <ul className="space-y-1 text-sm">
            {documents.map((doc) => (
              <li key={doc.id} className="flex items-center justify-between gap-2 px-2 py-1">
                <span className="truncate" title={doc.lastError ?? doc.title}>{doc.title}</span>
                <StatusPill tone={STAGE_TONE[doc.stage] ?? "default"}>{doc.stage.replace("_", " ")}</StatusPill>
              </li>
            ))}
            {documents.length === 0 ? <li className="px-2 text-muted-foreground">No documents yet. Upload a deed to start.</li> : null}
          </ul>
        </aside>

        <section className="surface-card min-h-[60vh] overflow-auto p-3">
          {item ? <Pages detail={detail} focus={focus} /> : <p className="p-6 text-sm text-muted-foreground">Select an item to see its document.</p>}
        </section>

        <section className="surface-card space-y-4 p-4">
          {item ? (
            <>
              <div>
                <p className="text-xs uppercase text-muted-foreground">{item.itemType.replace("_", " ")} · priority {item.priority}</p>
                <h2 className="font-semibold">{item.reason}</h2>
                {detail ? <p className="mt-1 text-xs text-muted-foreground">{detail.doc.docType} · {detail.doc.instrumentNumber ?? "no instrument #"} · {detail.doc.recordedDate ?? "no recording date"}</p> : null}
              </div>
              {item.itemType === "owner_match" ? <OwnerMatch payload={item.payload} /> : null}
              {typeof item.payload.qa_value === "string" ? <p className="rounded-md border border-pending/40 bg-pending/10 p-2 text-sm">QA verifier reads <span className="font-medium">{item.payload.qa_value}</span>{typeof item.payload.qa_quote === "string" ? <> from “{item.payload.qa_quote}”</> : null}.</p> : null}
              <ul className="space-y-2 text-sm">
                {fields.map((field) => (
                  <li key={field.id} className="rounded-md border p-2" onMouseEnter={() => setFocus(field)}>
                    <div className="flex items-center justify-between gap-2"><span className="font-medium">{field.field}</span><span className="num text-xs text-muted-foreground">{field.confidence != null ? `${Math.round(field.confidence * 100)}%` : ""} · p{field.page ?? "?"}</span></div>
                    {editing ? (
                      <input className="mt-1 h-8 w-full rounded border bg-card px-2" defaultValue={field.value ?? ""} onChange={(event) => setEdits((current) => ({ ...current, [field.field]: event.target.value }))} />
                    ) : (
                      <p className="mt-1">{field.value ?? <span className="text-muted-foreground">empty</span>}</p>
                    )}
                    {field.quote ? <p className="mt-1 text-xs text-muted-foreground">“{field.quote}”</p> : null}
                    <p className="mt-1 text-[11px] text-muted-foreground">{field.agent ?? "agent"} · {field.model ?? "—"} · {field.promptVersion ?? "—"}</p>
                  </li>
                ))}
                {item.documentId && fields.length === 0 ? <li className="text-muted-foreground">{detail ? "No extracted fields on this item." : "Loading…"}</li> : null}
              </ul>
              <div className="flex flex-wrap gap-2">
                <Button size="sm" disabled={busy} onClick={() => void decide("approve")}>Approve <kbd className="ml-1 opacity-60">A</kbd></Button>
                {editing ? (
                  <Button size="sm" variant="outline" disabled={busy || Object.keys(edits).length === 0} onClick={() => void decide("edit")}>Save edits</Button>
                ) : (
                  <Button size="sm" variant="outline" disabled={busy || fields.length === 0} onClick={() => setEditing(true)}>Edit <kbd className="ml-1 opacity-60">E</kbd></Button>
                )}
                <Button size="sm" variant="destructive" disabled={busy} onClick={() => void decide("reject")}>Reject <kbd className="ml-1 opacity-60">R</kbd></Button>
              </div>
              <p className="text-xs text-muted-foreground">J/K move between items. Approved facts become human-verified and feed the gold set.</p>
              {detail?.audit.length ? (
                <details className="text-xs">
                  <summary className="cursor-pointer text-muted-foreground">Audit trail · {detail.audit.length} agent runs</summary>
                  <ul className="mt-2 space-y-1">{detail.audit.map((run) => <li key={run.id}>{run.agent} · {run.status} · {run.model ?? "rules"} · ${run.costUsd.toFixed(4)}{run.error ? ` · ${run.error}` : ""}</li>)}</ul>
                </details>
              ) : null}
            </>
          ) : (
            <p className="text-sm text-muted-foreground">The queue is clear.</p>
          )}
        </section>
      </div>
    </div>
  );
}

function reviewFields(item: ReviewItem | null, detail: DocumentDetail | null): ExtractionRow[] {
  if (!item || !detail) return [];
  const wanted = Array.isArray(item.payload.fields) ? (item.payload.fields as string[]) : typeof item.payload.field === "string" ? [item.payload.field] : null;
  if (wanted) return detail.extractions.filter((row) => wanted.includes(row.field));
  const open = detail.extractions.filter((row) => row.status === "needs_review");
  return open.length ? open : detail.extractions.slice(0, 12);
}

function Pages({ detail, focus }: { detail: DocumentDetail | null; focus: ExtractionRow | null }) {
  const pageRefs = useRef<Record<number, HTMLDivElement | null>>({});
  useEffect(() => {
    if (focus?.page) pageRefs.current[focus.page]?.scrollIntoView({ behavior: "smooth", block: "center" });
  }, [focus]);
  if (!detail) return <p className="p-6 text-sm text-muted-foreground">Loading document…</p>;
  if (detail.pages.length === 0) {
    return (
      <div className="p-6 text-sm text-muted-foreground">
        <p>This document has no OCR pages yet. It is queued for the worker.</p>
        {detail.fileUrl ? <a className="text-primary" href={detail.fileUrl} target="_blank" rel="noreferrer">Open the original</a> : null}
      </div>
    );
  }
  return (
    <div className="space-y-4">
      {detail.fileUrl ? <a className="text-xs text-primary" href={detail.fileUrl} target="_blank" rel="noreferrer">Open the original file</a> : null}
      {detail.pages.map((page) => {
        const boxes = detail.extractions.filter((row) => row.page === page.number && row.bbox);
        return (
          <div key={page.number} ref={(node) => { pageRefs.current[page.number] = node; }}>
            <p className="mb-1 text-xs text-muted-foreground">Page {page.number} · {page.engine}</p>
            <div className="relative mx-auto w-full max-w-[720px] overflow-hidden rounded border bg-white text-black" style={{ aspectRatio: `${page.width} / ${page.height}`, containerType: "size" }}>
              {page.words.map((word, position) => (
                <span key={position} className="absolute whitespace-nowrap leading-none" style={{ ...place(word, page), fontSize: `calc(${((word.y1 - word.y0) / page.height) * 100} * 1cqh)` }}>{word.t}</span>
              ))}
              {boxes.map((row) => (
                <span key={row.id} title={`${row.field}: ${row.value ?? ""}`} className={`absolute rounded-sm border-2 ${focus?.id === row.id ? "border-risk bg-risk/20" : row.status === "needs_review" ? "border-pending bg-pending/15" : "border-positive/70 bg-positive/10"}`} style={place(row.bbox as Box, page, 2)} />
              ))}
              {page.words.length === 0 ? <pre className="whitespace-pre-wrap p-4 text-xs">{page.text}</pre> : null}
            </div>
          </div>
        );
      })}
    </div>
  );
}

function place(box: Box, page: { width: number; height: number }, pad = 0) {
  return {
    left: `${((box.x0 - pad) / page.width) * 100}%`,
    top: `${((box.y0 - pad) / page.height) * 100}%`,
    width: `${((box.x1 - box.x0 + pad * 2) / page.width) * 100}%`,
    height: `${((box.y1 - box.y0 + pad * 2) / page.height) * 100}%`,
  };
}

function OwnerMatch({ payload }: { payload: Record<string, unknown> }) {
  const reasons = Array.isArray(payload.reasons) ? (payload.reasons as string[]) : [];
  return (
    <div className="rounded-md border p-2 text-sm">
      <p>Is <span className="font-medium">{String(payload.candidate ?? "this name")}</span> the same owner as the existing match?</p>
      <ul className="mt-1 list-disc pl-5 text-xs text-muted-foreground">{reasons.map((reason) => <li key={reason}>{reason}</li>)}</ul>
      <p className="mt-1 text-xs text-muted-foreground">Approve merges the two owners. Reject keeps them apart.</p>
    </div>
  );
}

function Upload({ onDone }: { onDone: () => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  async function send(files: FileList | null) {
    if (!files?.length) return;
    const form = new FormData();
    [...files].forEach((file) => form.append("file", file));
    setBusy(true);
    const response = await fetch("/api/documents", { method: "POST", body: form });
    setBusy(false);
    if (input.current) input.current.value = "";
    const body = (await response.json().catch(() => ({}))) as { error?: string; results?: { name: string; duplicate: boolean }[] };
    if (!response.ok) {
      toast.error(body.error ?? "Upload failed.");
      return;
    }
    const dupes = body.results?.filter((result) => result.duplicate).length ?? 0;
    toast.success(`${(body.results?.length ?? 0) - dupes} queued for the agents${dupes ? `, ${dupes} already on file` : ""}`);
    onDone();
  }
  return (
    <>
      <input ref={input} type="file" multiple accept="application/pdf,image/png,image/jpeg,image/tiff" className="hidden" onChange={(event) => void send(event.target.files)} />
      <Button disabled={busy} onClick={() => input.current?.click()}>{busy ? "Uploading…" : "Upload documents"}</Button>
    </>
  );
}
