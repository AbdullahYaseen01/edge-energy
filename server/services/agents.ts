import "server-only";

import { createHash } from "node:crypto";
import { sql } from "drizzle-orm";
import { DEFAULT_ORG_ID } from "@/server/auth";
import { getDb } from "@/server/db/client";
import type { AgentInfo } from "@/types";

/** Agents as the worker records them in agent_runs.agent. Pausing a document agent pauses document processing. */
export const AGENT_CATALOG = [
  { id: "ocr", name: "OCR", mandate: "Native PDF text first, then Tesseract, then Claude vision for hard pages.", cadence: "On new documents" },
  { id: "classifier", name: "Intake & classification", mandate: "Dedups by hash, splits multi-instrument files, classifies type and reads recording data.", cadence: "On new documents" },
  { id: "extractor", name: "Extraction", mandate: "Pulls parties, dates, legal description and interest with a page and quote for every field.", cadence: "On new documents" },
  { id: "legal_tract", name: "Legal description & tract", mandate: "Normalizes abstract, section-block and section-township-range into tracts.", cadence: "After extraction" },
  { id: "entity_resolution", name: "Entity resolution", mandate: "Matches owner names across documents with rules and fuzzy scores; ambiguous matches go to review.", cadence: "After extraction" },
  { id: "chain_of_title", name: "Chain of title", mandate: "Deterministic math: decimal interest, NRA and NRI per owner; flags gaps, overlaps and conflicts.", cadence: "When a tract changes" },
  { id: "qa_verifier", name: "QA verifier", mandate: "Re-reads large interests and low-confidence fields with a different prompt and model.", cadence: "Sampled" },
  { id: "owner_signals", name: "Owner research & signals", mandate: "Builds owner profiles and seller signals with evidence. Contacts no one.", cadence: "When interests change" },
] as const;

const PIPELINE_AGENTS = new Set(["ocr", "classifier", "extractor", "legal_tract", "entity_resolution", "qa_verifier"]);

const rows = async <T = Record<string, unknown>>(query: ReturnType<typeof sql>) => (await getDb().execute(query)) as unknown as T[];

export interface AgentDashboard {
  agents: AgentInfo[];
  queue: Record<string, number>;
  spendToday: number;
  spendMonth: number;
  documentsToday: number;
  openReviews: number;
  llmConfigured: boolean;
}

export async function getAgentDashboard(): Promise<AgentDashboard> {
  const [stats, history, errors, controls, queue, spend, docs, reviews] = await Promise.all([
    rows<{ agent: string; total: number; ok: number; last: string | null; lastStatus: string | null; running: number }>(sql`
      SELECT agent, count(*)::int AS total, count(*) FILTER (WHERE status = 'success')::int AS ok, max(started_at) AS last,
        (array_agg(status::text ORDER BY started_at DESC))[1] AS "lastStatus",
        count(*) FILTER (WHERE status = 'running' AND started_at > now() - interval '30 minutes')::int AS running
      FROM agent_runs GROUP BY agent`),
    rows<{ agent: string; day: string; runs: number; rate: number }>(sql`
      SELECT agent, date_trunc('day', started_at)::date::text AS day, count(*)::int AS runs, avg((status = 'success')::int)::float AS rate
      FROM agent_runs WHERE started_at > now() - interval '14 days' GROUP BY 1, 2 ORDER BY 2`),
    rows<{ agent: string; at: string; error: string | null; status: string }>(sql`
      SELECT agent, started_at AS at, error, status::text AS status FROM (
        SELECT *, row_number() OVER (PARTITION BY agent ORDER BY started_at DESC) AS n FROM agent_runs) r WHERE n <= 8`),
    rows<{ agent: string; paused: boolean }>(sql`SELECT agent, paused FROM agent_controls`),
    rows<{ status: string; n: number }>(sql`SELECT status::text AS status, count(*)::int AS n FROM agent_jobs GROUP BY status`),
    rows<{ today: number; month: number }>(sql`
      SELECT COALESCE(sum(cost_usd) FILTER (WHERE created_at >= date_trunc('day', now())), 0)::float AS today,
             COALESCE(sum(cost_usd) FILTER (WHERE created_at >= date_trunc('month', now())), 0)::float AS month FROM llm_usage`),
    rows<{ n: number }>(sql`SELECT count(*)::int AS n FROM documents WHERE stage IN ('done', 'needs_review') AND updated_at > now() - interval '24 hours'`),
    rows<{ n: number }>(sql`SELECT count(*)::int AS n FROM review_queue WHERE decision IS NULL`),
  ]);
  const paused = new Set(controls.filter((c) => c.paused).map((c) => c.agent));
  const agents = AGENT_CATALOG.map((agent): AgentInfo => {
    const s = stats.find((row) => row.agent === agent.id);
    const status: AgentInfo["status"] = paused.has(agent.id) ? "idle" : s?.running ? "running" : s?.lastStatus === "failed" ? "error" : "idle";
    return {
      id: agent.id,
      name: agent.name,
      mandate: agent.mandate,
      status,
      lastRun: s?.last ? new Date(s.last).toISOString() : new Date(0).toISOString(),
      recordsProcessed: s?.total ?? 0,
      successRate: s?.total ? s.ok / s.total : 0,
      cadence: paused.has(agent.id) ? "Paused" : agent.cadence,
      history: history.filter((h) => h.agent === agent.id).map((h) => ({ day: h.day, runs: h.runs, successRate: h.rate })),
      logs: errors.filter((e) => e.agent === agent.id).map((e) => ({
        at: new Date(e.at).toISOString(),
        level: e.status === "failed" ? ("error" as const) : ("info" as const),
        message: e.error ?? `Run ${e.status}.`,
      })),
    };
  });
  return {
    agents,
    queue: Object.fromEntries(queue.map((q) => [q.status, q.n])),
    spendToday: spend[0]?.today ?? 0,
    spendMonth: spend[0]?.month ?? 0,
    documentsToday: docs[0]?.n ?? 0,
    openReviews: reviews[0]?.n ?? 0,
    llmConfigured: Boolean(process.env.ANTHROPIC_API_KEY),
  };
}

export async function setAgentControl(agent: string, action: "pause" | "resume" | "run") {
  if (!AGENT_CATALOG.some((a) => a.id === agent)) throw new Error("unknown agent");
  if (action === "run") {
    await getDb().execute(sql`INSERT INTO agent_controls (agent, run_requested_at) VALUES (${agent}, now())
      ON CONFLICT (agent) DO UPDATE SET run_requested_at = now()`);
    // Retry failed work for this agent's task now rather than at its backoff time.
    const task = PIPELINE_AGENTS.has(agent) ? "process" : agent === "chain_of_title" ? "title" : "signals";
    await getDb().execute(sql`UPDATE agent_jobs SET status = 'queued', run_after = now(), attempts = 0 WHERE task = ${task} AND status IN ('queued', 'dead')`);
    return;
  }
  const paused = action === "pause";
  await getDb().execute(sql`INSERT INTO agent_controls (agent, paused) VALUES (${agent}, ${paused})
    ON CONFLICT (agent) DO UPDATE SET paused = ${paused}`);
}

/* ---------- documents ---------- */

export interface DocumentRow {
  id: string;
  title: string;
  docType: string;
  stage: string;
  pages: number | null;
  stateCode: string | null;
  countyFips: string | null;
  instrumentNumber: string | null;
  recordedDate: string | null;
  createdAt: string;
  lastError: string | null;
  openReviews: number;
}

export async function listDocuments(limit = 100): Promise<DocumentRow[]> {
  return rows<DocumentRow>(sql`
    SELECT d.id::text AS id, d.title, d.doc_type AS "docType", d.stage::text AS stage, d.pages, d.state_code AS "stateCode",
      d.county_fips AS "countyFips", d.instrument_number AS "instrumentNumber", d.recorded_date::text AS "recordedDate",
      d.created_at AS "createdAt", d.last_error AS "lastError",
      (SELECT count(*)::int FROM review_queue r WHERE r.document_id = d.id AND r.decision IS NULL) AS "openReviews"
    FROM documents d WHERE d.org_id = ${DEFAULT_ORG_ID} AND d.doc_type <> 'multi_instrument'
    ORDER BY d.created_at DESC LIMIT ${limit}`);
}

export interface Box { x0: number; y0: number; x1: number; y1: number }
export interface DocumentPageData { number: number; width: number; height: number; engine: string; text: string; words: ({ t: string } & Box)[] }
export interface ExtractionRow { id: string; field: string; value: string | null; page: number | null; bbox: Box | null; quote: string | null; confidence: number | null; status: string; agent: string | null; model: string | null; promptVersion: string | null; createdAt: string }
export interface AuditRow { id: string; agent: string; status: string; model: string | null; promptVersion: string | null; startedAt: string; durationMs: number | null; costUsd: number; error: string | null }

export async function getDocument(id: string) {
  const [doc] = await rows<DocumentRow & { storagePath: string | null; mimeType: string | null }>(sql`
    SELECT id::text AS id, title, doc_type AS "docType", stage::text AS stage, pages, state_code AS "stateCode", county_fips AS "countyFips",
      instrument_number AS "instrumentNumber", recorded_date::text AS "recordedDate", created_at AS "createdAt", last_error AS "lastError",
      storage_path AS "storagePath", mime_type AS "mimeType", 0 AS "openReviews"
    FROM documents WHERE id = ${id} AND org_id = ${DEFAULT_ORG_ID}`);
  if (!doc) return null;
  const [pages, extractions, audit, tracts] = await Promise.all([
    rows<DocumentPageData>(sql`SELECT page_number AS number, COALESCE(width, 612) AS width, COALESCE(height, 792) AS height, ocr_engine AS engine,
      COALESCE(text, '') AS text, words FROM document_pages WHERE document_id = ${id} ORDER BY page_number`),
    rows<ExtractionRow>(sql`SELECT id::text AS id, field, value, page, bbox, text_span AS quote, confidence, status::text AS status, agent, model,
      prompt_version AS "promptVersion", created_at AS "createdAt" FROM document_extractions WHERE document_id = ${id} ORDER BY page NULLS LAST, field`),
    rows<AuditRow>(sql`SELECT id::text AS id, agent, status::text AS status, model, prompt_version AS "promptVersion", started_at AS "startedAt",
      duration_ms AS "durationMs", cost_usd::float AS "costUsd", error FROM agent_runs WHERE document_id = ${id} ORDER BY started_at`),
    rows<{ id: string; tractKey: string }>(sql`SELECT DISTINCT t.id::text AS id, t.tract_key AS "tractKey" FROM conveyances c JOIN tracts t ON t.id = c.tract_id WHERE c.document_id = ${id}`),
  ]);
  return { doc, pages, extractions, audit, tracts, fileUrl: doc.storagePath ? await signedUrl(doc.storagePath) : null };
}

/* ---------- storage and upload ---------- */

function storageConfig() {
  const url = (process.env.SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL ?? "").trim();
  const key = (process.env.SUPABASE_SERVICE_ROLE_KEY ?? process.env.SUPABASE_SECRET_KEY ?? "").trim();
  if (!url || !key) throw new Error("Supabase Storage is not configured (SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY).");
  return { base: `${url.replace(/\/$/, "")}/storage/v1`, headers: { Authorization: `Bearer ${key}`, apikey: key } };
}

const BUCKET = "documents";

async function signedUrl(path: string): Promise<string | null> {
  try {
    const { base, headers } = storageConfig();
    const response = await fetch(`${base}/object/sign/${BUCKET}/${path}`, { method: "POST", headers: { ...headers, "Content-Type": "application/json" }, body: JSON.stringify({ expiresIn: 600 }) });
    if (!response.ok) return null;
    const body = (await response.json()) as { signedURL?: string };
    return body.signedURL ? `${base}${body.signedURL}` : null;
  } catch {
    return null;
  }
}

export const UPLOAD_TYPES = ["application/pdf", "image/png", "image/jpeg", "image/tiff"];

/** Store the original, dedup by SHA-256, and queue the document for the agent worker. */
export async function uploadDocument(name: string, type: string, data: Buffer): Promise<{ id: string; duplicate: boolean }> {
  const sha = createHash("sha256").update(data).digest("hex");
  const [existing] = await rows<{ id: string }>(sql`SELECT id::text AS id FROM documents WHERE org_id = ${DEFAULT_ORG_ID} AND sha256 = ${sha}`);
  if (existing) return { id: existing.id, duplicate: true };
  const { base, headers } = storageConfig();
  await fetch(`${base}/bucket`, { method: "POST", headers: { ...headers, "Content-Type": "application/json" }, body: JSON.stringify({ id: BUCKET, name: BUCKET, public: false }) });
  const extension = name.includes(".") ? name.slice(name.lastIndexOf(".")).toLowerCase() : "";
  const path = `${DEFAULT_ORG_ID}/${sha}${extension}`;
  const put = await fetch(`${base}/object/${BUCKET}/${path}`, { method: "POST", headers: { ...headers, "Content-Type": type, "x-upsert": "true" }, body: new Uint8Array(data) });
  if (!put.ok) throw new Error(`Storage upload failed: ${put.status} ${await put.text()}`);
  const [doc] = await rows<{ id: string }>(sql`
    INSERT INTO documents (org_id, title, doc_type, storage_path, sha256, mime_type, byte_size, source_kind, source_ref)
    VALUES (${DEFAULT_ORG_ID}, ${name}, 'unclassified', ${path}, ${sha}, ${type}, ${data.length}, 'upload', ${name}) RETURNING id::text AS id`);
  await getDb().execute(sql`INSERT INTO agent_jobs (org_id, task, document_id) VALUES (${DEFAULT_ORG_ID}, 'process', ${doc.id})`);
  return { id: doc.id, duplicate: false };
}

/* ---------- review queue ---------- */

export interface ReviewItem {
  id: string;
  itemType: string;
  itemId: string | null;
  documentId: string | null;
  documentTitle: string | null;
  reason: string;
  priority: number;
  payload: Record<string, unknown>;
  createdAt: string;
}

export async function listReviews(limit = 200): Promise<ReviewItem[]> {
  return rows<ReviewItem>(sql`
    SELECT r.id::text AS id, r.item_type AS "itemType", r.item_id::text AS "itemId", r.document_id::text AS "documentId", d.title AS "documentTitle",
      r.reason, r.priority, r.payload, r.created_at AS "createdAt"
    FROM review_queue r LEFT JOIN documents d ON d.id = r.document_id
    WHERE r.org_id = ${DEFAULT_ORG_ID} AND r.decision IS NULL ORDER BY r.priority, r.created_at LIMIT ${limit}`);
}

export interface Decision { decision: "approve" | "reject" | "edit"; edits?: Record<string, string>; userId: string | null }

/**
 * Record a reviewer decision and apply it: extraction facts become human_verified (or rejected, or corrected),
 * owner matches merge, and the tract is queued for a fresh chain of title. Verified documents feed the gold set
 * through `python -m agents export-gold`.
 */
export async function decideReview(id: string, { decision, edits, userId }: Decision) {
  const db = getDb();
  await db.transaction(async (tx) => {
    const [item] = (await tx.execute(sql`SELECT item_type AS "itemType", item_id::text AS "itemId", document_id::text AS "documentId", payload
      FROM review_queue WHERE id = ${id} AND decision IS NULL FOR UPDATE`)) as unknown as { itemType: string; itemId: string | null; documentId: string | null; payload: Record<string, unknown> }[];
    if (!item) throw new Error("This item was already decided.");
    if (item.documentId && (item.itemType === "extraction" || item.itemType === "classification")) {
      for (const [field, value] of Object.entries(edits ?? {})) {
        await tx.execute(sql`UPDATE document_extractions SET value = ${value}, status = 'human_verified', confidence = 1
          WHERE document_id = ${item.documentId} AND field = ${field}`);
        if (field === "doc_type") await tx.execute(sql`UPDATE documents SET doc_type = ${value} WHERE id = ${item.documentId}`);
      }
      const status = decision === "reject" ? "rejected" : "human_verified";
      const fields = Array.isArray(item.payload.fields) ? (item.payload.fields as string[]) : typeof item.payload.field === "string" ? [item.payload.field] : null;
      if (fields) {
        for (const field of fields) await tx.execute(sql`UPDATE document_extractions SET status = ${status} WHERE document_id = ${item.documentId} AND field = ${field} AND status <> 'human_verified'`);
      } else {
        await tx.execute(sql`UPDATE document_extractions SET status = ${status} WHERE document_id = ${item.documentId} AND status = 'needs_review'`);
      }
      await tx.execute(sql`UPDATE conveyances SET fact_status = ${status} WHERE document_id = ${item.documentId}`);
      await tx.execute(sql`INSERT INTO agent_jobs (org_id, task, payload) SELECT DISTINCT ${DEFAULT_ORG_ID}::uuid, 'title', jsonb_build_object('tract_id', tract_id::text)
        FROM conveyances WHERE document_id = ${item.documentId} AND tract_id IS NOT NULL`);
      const [open] = (await tx.execute(sql`SELECT count(*)::int AS n FROM document_extractions WHERE document_id = ${item.documentId} AND status = 'needs_review'`)) as unknown as { n: number }[];
      if (!open?.n) await tx.execute(sql`UPDATE documents SET stage = 'done' WHERE id = ${item.documentId} AND stage = 'needs_review'`);
    }
    if (item.itemType === "owner_match" && item.itemId && decision === "approve") {
      const from = String(item.payload.owner_id);
      const into = String(item.payload.matched_owner_id);
      await tx.execute(sql`UPDATE owner_aliases SET owner_id = ${into} WHERE owner_id = ${from}
        AND normalized_alias NOT IN (SELECT normalized_alias FROM owner_aliases WHERE owner_id = ${into})`);
      // Move everything that points at the duplicate before deleting it; most of these foreign keys cascade.
      for (const table of ["ownership_interests", "seller_signals", "contacts", "outreach_drafts", "pipeline_deals"]) {
        await tx.execute(sql`UPDATE ${sql.identifier(table)} SET owner_id = ${into} WHERE owner_id = ${from}`);
      }
      await tx.execute(sql`UPDATE probate_cases SET decedent_owner_id = ${into} WHERE decedent_owner_id = ${from}`);
      await tx.execute(sql`UPDATE owner_matches SET owner_id = ${into} WHERE owner_id = ${from}`);
      await tx.execute(sql`UPDATE owner_matches SET matched_owner_id = ${into} WHERE matched_owner_id = ${from}`);
      await tx.execute(sql`UPDATE owner_matches SET decision = 'merged' WHERE id = ${item.itemId}`);
      await tx.execute(sql`DELETE FROM owners WHERE id = ${from}`);
    } else if (item.itemType === "owner_match" && item.itemId) {
      await tx.execute(sql`UPDATE owner_matches SET decision = 'distinct' WHERE id = ${item.itemId}`);
    }
    await tx.execute(sql`UPDATE review_queue SET decision = ${decision}, decision_payload = ${JSON.stringify(edits ?? {})}::jsonb,
      decided_by = ${userId}, decided_at = now() WHERE id = ${id}`);
  });
}

/* ---------- tracts and owners ---------- */

export async function getTract(id: string) {
  const [tract] = await rows<{ id: string; tractKey: string; legalDescription: string; grossAcres: number | null; stateCode: string; countyFips: string | null }>(sql`
    SELECT id::text AS id, tract_key AS "tractKey", legal_description AS "legalDescription", gross_acres AS "grossAcres", state_code AS "stateCode",
      county_fips AS "countyFips" FROM tracts WHERE id = ${id} AND org_id = ${DEFAULT_ORG_ID}`);
  if (!tract) return null;
  const [interests, conveyances, conflicts] = await Promise.all([
    rows<{ ownerId: string; name: string; interestType: string; fraction: string | null; decimal: number | null; nri: number | null; nra: number | null; status: string; inherited: boolean; heldByDecedent: boolean; chain: string[] }>(sql`
      SELECT o.id::text AS "ownerId", o.name, i.interest_type::text AS "interestType", i.fraction, i.decimal_interest::float AS decimal, i.nri::float AS nri, i.nra, i.status,
        i.inherited, i.held_by_decedent AS "heldByDecedent", i.chain FROM ownership_interests i JOIN owners o ON o.id = i.owner_id
      WHERE i.tract_id = ${id} ORDER BY i.decimal_interest DESC NULLS LAST`),
    rows<{ id: string; documentId: string; title: string; kind: string; fractionText: string | null; grantors: { name: string }[]; grantees: { name: string }[]; effectiveDate: string | null; status: string }>(sql`
      SELECT c.id::text AS id, c.document_id::text AS "documentId", d.title, c.kind, c.fraction_text AS "fractionText", c.grantors, c.grantees,
        c.effective_date::text AS "effectiveDate", c.fact_status::text AS status
      FROM conveyances c JOIN documents d ON d.id = c.document_id WHERE c.tract_id = ${id} ORDER BY c.effective_date NULLS LAST, c.created_at`),
    rows<{ reason: string }>(sql`SELECT reason FROM review_queue WHERE item_id = ${id} AND item_type = 'title' AND decision IS NULL`),
  ]);
  const audit = await rows<AuditRow & { documentTitle: string | null }>(sql`
    SELECT r.id::text AS id, r.agent, r.status::text AS status, r.model, r.prompt_version AS "promptVersion", r.started_at AS "startedAt",
      r.duration_ms AS "durationMs", r.cost_usd::float AS "costUsd", r.error, d.title AS "documentTitle"
    FROM agent_runs r LEFT JOIN documents d ON d.id = r.document_id
    WHERE r.document_id IN (SELECT document_id FROM conveyances WHERE tract_id = ${id})
       OR (r.agent = 'chain_of_title' AND r.output->>'tract_id' = ${id})
    ORDER BY r.started_at DESC LIMIT 200`);
  return { tract, interests, conveyances, conflicts: conflicts.map((c) => c.reason), audit };
}

export interface RealOwner {
  id: string;
  name: string;
  entityKind: string;
  isDeceased: boolean;
  mailingAddress: string | null;
  totalNra: number | null;
  interests: { tractId: string | null; tractKey: string | null; interestType: string; fraction: string | null; decimal: number | null; nra: number | null; inherited: boolean }[];
  signals: { type: string; strength: number; evidence: string }[];
  aliases: string[];
  related: { id: string; name: string; relation: string }[];
}

export async function countRealOwners() {
  const [row] = await rows<{ n: number }>(sql`SELECT count(*)::int AS n FROM owners WHERE org_id = ${DEFAULT_ORG_ID}`);
  return row?.n ?? 0;
}

export async function listRealOwners() {
  return rows<{ id: string; name: string; entityKind: string; interests: number; signals: string[] }>(sql`
    SELECT o.id::text AS id, o.name, o.entity_kind AS "entityKind",
      (SELECT count(*)::int FROM ownership_interests i WHERE i.owner_id = o.id) AS interests,
      COALESCE((SELECT array_agg(type ORDER BY strength DESC) FROM seller_signals s WHERE s.owner_id = o.id), '{}') AS signals
    FROM owners o WHERE o.org_id = ${DEFAULT_ORG_ID} ORDER BY interests DESC, o.name LIMIT 500`);
}

export async function getRealOwner(id: string, viewer: { userId: string | null; canSeePii: boolean }): Promise<RealOwner | null> {
  const [owner] = await rows<Omit<RealOwner, "interests" | "signals" | "aliases" | "related">>(sql`
    SELECT id::text AS id, name, entity_kind AS "entityKind", is_deceased AS "isDeceased", mailing_address AS "mailingAddress", total_nra AS "totalNra"
    FROM owners WHERE id = ${id} AND org_id = ${DEFAULT_ORG_ID}`);
  if (!owner) return null;
  await getDb().execute(sql`INSERT INTO pii_access_log (user_id, owner_id, action) VALUES (${viewer.userId}, ${id}, 'view_profile')`);
  const [interests, signals, aliases, related] = await Promise.all([
    rows<RealOwner["interests"][number]>(sql`SELECT i.tract_id::text AS "tractId", t.tract_key AS "tractKey", i.interest_type::text AS "interestType", i.fraction,
      i.decimal_interest::float AS decimal, i.nra, i.inherited FROM ownership_interests i LEFT JOIN tracts t ON t.id = i.tract_id WHERE i.owner_id = ${id}`),
    rows<RealOwner["signals"][number]>(sql`SELECT type, strength, evidence FROM seller_signals WHERE owner_id = ${id} ORDER BY strength DESC`),
    rows<{ alias: string }>(sql`SELECT alias FROM owner_aliases WHERE owner_id = ${id} ORDER BY alias`),
    rows<RealOwner["related"][number]>(sql`
      SELECT DISTINCT o.id::text AS id, o.name, CASE WHEN p.decedent_owner_id = ${id} THEN 'heir' ELSE 'decedent' END AS relation
      FROM probate_cases p JOIN owners self ON self.id = ${id}
      JOIN owners o ON o.org_id = self.org_id AND (
        (p.decedent_owner_id = self.id AND EXISTS (SELECT 1 FROM jsonb_array_elements(p.heirs) h WHERE lower(h->>'name') = lower(o.name)))
        OR (o.id = p.decedent_owner_id AND EXISTS (SELECT 1 FROM jsonb_array_elements(p.heirs) h WHERE lower(h->>'name') = lower(self.name))))
      WHERE o.id <> self.id`),
  ]);
  return { ...owner, mailingAddress: viewer.canSeePii ? owner.mailingAddress : null, interests, signals, aliases: aliases.map((a) => a.alias), related };
}
