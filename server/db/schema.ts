import { sql } from "drizzle-orm";
import {
  boolean,
  date,
  doublePrecision,
  index,
  integer,
  jsonb,
  numeric,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { geometry } from "./geo";

/* ---------- enums (mirror /types) ---------- */

export const wellStatus = pgEnum("well_status", ["producing", "permitted", "duc", "plugged", "drilling", "shut_in", "unknown"]);
export const wellType = pgEnum("well_type", ["oil", "gas", "oil_gas", "injection", "disposal", "other", "unknown"]);
export const wellOrientation = pgEnum("well_orientation", ["vertical", "horizontal", "directional", "unknown"]);
export const interestType = pgEnum("interest_type", ["mineral", "royalty", "orri", "working_interest"]);
export const verificationStatus = pgEnum("verification_status", ["verified", "probable", "unverified", "rejected"]);
export const runStatus = pgEnum("run_status", ["running", "success", "partial", "failed"]);
export const benchmark = pgEnum("benchmark", ["wti", "henry_hub"]);
export const userRole = pgEnum("user_role", ["admin", "analyst", "viewer"]);
/** Status of one AI-extracted fact (Week 3). Distinct from verification_status, which rates a whole record. */
export const factStatus = pgEnum("fact_status", ["auto_accepted", "needs_review", "human_verified", "rejected"]);
export const documentStage = pgEnum("document_stage", ["queued", "ocr", "classified", "extracted", "resolved", "done", "needs_review", "failed", "duplicate"]);
export const jobStatus = pgEnum("job_status", ["queued", "running", "done", "failed", "dead"]);
export const pipelineStage = pgEnum("pipeline_stage", [
  "identified",
  "researched",
  "valued",
  "outreach-approved",
  "contacted",
  "negotiating",
  "offer-sent",
  "under-contract",
  "closed-won",
  "closed-lost",
]);

/* ---------- shared columns ---------- */

const id = () => uuid("id").primaryKey().defaultRandom();
const stamps = () => ({
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});
const lineage = () => uuid("source_record_id").references(() => sourceRecords.id, { onDelete: "set null" });
const orgId = () => uuid("org_id").notNull().references(() => orgs.id, { onDelete: "cascade" });
const aiQuality = () => ({
  confidence: doublePrecision("confidence"),
  verificationStatus: verificationStatus("verification_status").notNull().default("unverified"),
});

/* ---------- tenancy & auth ---------- */

export const orgs = pgTable("orgs", { id: id(), name: text("name").notNull(), ...stamps() });

export const memberships = pgTable(
  "memberships",
  {
    id: id(),
    orgId: orgId(),
    userId: uuid("user_id").notNull(),
    role: userRole("role").notNull().default("viewer"),
    ...stamps(),
  },
  (t) => [uniqueIndex("memberships_org_user_uq").on(t.orgId, t.userId), index("memberships_user_idx").on(t.userId)],
);

/** Failed PIN sign-ins per client IP, for lockout. Only the server (owner role) touches it. */
export const pinAttempts = pgTable("pin_attempts", {
  ip: text("ip").primaryKey(),
  failures: integer("failures").notNull().default(0),
  lockedUntil: timestamp("locked_until", { withTimezone: true }),
  ...stamps(),
});

/* ---------- lineage & observability ---------- */

export const ingestionRuns = pgTable(
  "ingestion_runs",
  {
    id: id(),
    source: text("source").notNull(),
    mode: text("mode").notNull().default("incremental"),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
    status: runStatus("status").notNull().default("running"),
    rowsInserted: integer("rows_inserted").notNull().default(0),
    rowsUpdated: integer("rows_updated").notNull().default(0),
    rowsSkipped: integer("rows_skipped").notNull().default(0),
    rowsFailed: integer("rows_failed").notNull().default(0),
    errorLog: jsonb("error_log").$type<string[]>().notNull().default(sql`'[]'::jsonb`),
    qualityChecks: jsonb("quality_checks").$type<{ name: string; passed: boolean; detail: string }[]>().notNull().default(sql`'[]'::jsonb`),
    ...stamps(),
  },
  (t) => [index("ingestion_runs_source_started_idx").on(t.source, t.startedAt)],
);

export const sourceRecords = pgTable(
  "source_records",
  {
    id: id(),
    sourceSystem: text("source_system").notNull(),
    sourceUrl: text("source_url").notNull(),
    fetchedAt: timestamp("fetched_at", { withTimezone: true }).notNull().defaultNow(),
    payloadHash: text("payload_hash").notNull(),
    parserVersion: text("parser_version").notNull(),
    ingestionRunId: uuid("ingestion_run_id").references(() => ingestionRuns.id, { onDelete: "set null" }),
    ...stamps(),
  },
  (t) => [uniqueIndex("source_records_hash_uq").on(t.sourceSystem, t.payloadHash, t.parserVersion)],
);

export const ingestionCursors = pgTable("ingestion_cursors", {
  id: id(),
  source: text("source").notNull().unique(),
  cursor: jsonb("cursor").$type<Record<string, string>>().notNull().default(sql`'{}'::jsonb`),
  ...stamps(),
});

/* ---------- geography ---------- */

export const basins = pgTable("basins", {
  id: id(),
  slug: text("slug").notNull().unique(),
  name: text("name").notNull(),
  geom: geometry("geom", "MultiPolygon"),
  sourceRecordId: lineage(),
  ...stamps(),
}, (t) => [index("basins_geom_gist").using("gist", t.geom)]);

export const plays = pgTable("plays", {
  id: id(),
  basinId: uuid("basin_id").references(() => basins.id),
  name: text("name").notNull().unique(),
  geom: geometry("geom", "MultiPolygon"),
  sourceRecordId: lineage(),
  ...stamps(),
}, (t) => [index("plays_geom_gist").using("gist", t.geom)]);

export const states = pgTable("states", {
  id: id(),
  code: text("code").notNull().unique(),
  fips: text("fips").notNull().unique(),
  name: text("name").notNull(),
  ...stamps(),
});

export const countiesParishes = pgTable("counties_parishes", {
  id: id(),
  stateCode: text("state_code").notNull(),
  fips: text("fips").notNull().unique(),
  name: text("name").notNull(),
  kind: text("kind").notNull().default("county"),
  basinSlug: text("basin_slug"),
  geom: geometry("geom", "MultiPolygon"),
  sourceRecordId: lineage(),
  ...stamps(),
}, (t) => [uniqueIndex("counties_state_name_uq").on(t.stateCode, t.name), index("counties_geom_gist").using("gist", t.geom)]);

/* ---------- operators, leases, wells ---------- */

export const operators = pgTable("operators", {
  id: id(),
  name: text("name").notNull(),
  normalizedName: text("normalized_name").notNull().unique(),
  regulatoryIds: jsonb("regulatory_ids").$type<Record<string, string>>().notNull().default(sql`'{}'::jsonb`),
  sourceRecordId: lineage(),
  ...stamps(),
});

export const operatorAliases = pgTable("operator_aliases", {
  id: id(),
  operatorId: uuid("operator_id").notNull().references(() => operators.id, { onDelete: "cascade" }),
  alias: text("alias").notNull(),
  normalizedAlias: text("normalized_alias").notNull().unique(),
  source: text("source").notNull(),
  ...stamps(),
});

export const entityMatchReviews = pgTable("entity_match_reviews", {
  id: id(),
  entityType: text("entity_type").notNull(),
  candidate: text("candidate").notNull(),
  matchedId: uuid("matched_id"),
  matchedName: text("matched_name"),
  score: doublePrecision("score").notNull(),
  source: text("source").notNull(),
  status: text("status").notNull().default("pending"),
  ...stamps(),
}, (t) => [uniqueIndex("entity_match_reviews_uq").on(t.entityType, t.candidate, t.source)]);

export const leases = pgTable("leases", {
  id: id(),
  stateCode: text("state_code").notNull(),
  stateLeaseId: text("state_lease_id").notNull(),
  name: text("name"),
  operatorId: uuid("operator_id").references(() => operators.id),
  countyFips: text("county_fips"),
  district: text("district"),
  geom: geometry("geom", "MultiPolygon"),
  sourceRecordId: lineage(),
  ...stamps(),
}, (t) => [uniqueIndex("leases_state_id_uq").on(t.stateCode, t.stateLeaseId), index("leases_operator_idx").on(t.operatorId), index("leases_geom_gist").using("gist", t.geom)]);

export const wells = pgTable("wells", {
  id: id(),
  api10: text("api10").notNull().unique(),
  api14: text("api14"),
  stateCode: text("state_code").notNull(),
  stateWellId: text("state_well_id"),
  name: text("name"),
  operatorId: uuid("operator_id").references(() => operators.id),
  leaseId: uuid("lease_id").references(() => leases.id),
  countyFips: text("county_fips"),
  basinSlug: text("basin_slug"),
  status: wellStatus("status").notNull().default("unknown"),
  wellType: wellType("well_type").notNull().default("unknown"),
  orientation: wellOrientation("orientation").notNull().default("unknown"),
  surface: geometry("surface", "Point"),
  bottomHole: geometry("bottom_hole", "Point"),
  lateral: geometry("lateral", "LineString"),
  spudDate: date("spud_date"),
  completionDate: date("completion_date"),
  formation: text("formation"),
  sourceRecordId: lineage(),
  ...stamps(),
}, (t) => [
  index("wells_operator_idx").on(t.operatorId),
  index("wells_county_idx").on(t.countyFips),
  index("wells_lease_idx").on(t.leaseId),
  index("wells_basin_status_idx").on(t.basinSlug, t.status),
  index("wells_spud_idx").on(t.spudDate),
  index("wells_surface_gist").using("gist", t.surface),
  index("wells_lateral_gist").using("gist", t.lateral),
]);

export const permits = pgTable("permits", {
  id: id(),
  stateCode: text("state_code").notNull(),
  permitNumber: text("permit_number").notNull(),
  api10: text("api10"),
  wellId: uuid("well_id").references(() => wells.id),
  operatorId: uuid("operator_id").references(() => operators.id),
  countyFips: text("county_fips"),
  basinSlug: text("basin_slug"),
  wellName: text("well_name"),
  filedDate: date("filed_date"),
  approvedDate: date("approved_date"),
  permitType: text("permit_type"),
  proposedDepthFt: integer("proposed_depth_ft"),
  location: geometry("location", "Point"),
  sourceRecordId: lineage(),
  ...stamps(),
}, (t) => [
  uniqueIndex("permits_state_number_uq").on(t.stateCode, t.permitNumber),
  index("permits_api_idx").on(t.api10),
  index("permits_operator_idx").on(t.operatorId),
  index("permits_county_idx").on(t.countyFips),
  index("permits_approved_idx").on(t.approvedDate),
  index("permits_location_gist").using("gist", t.location),
]);

export const completions = pgTable("completions", {
  id: id(),
  wellId: uuid("well_id").notNull().references(() => wells.id, { onDelete: "cascade" }),
  completionDate: date("completion_date").notNull(),
  formation: text("formation"),
  perfTopFt: integer("perf_top_ft"),
  perfBottomFt: integer("perf_bottom_ft"),
  lateralLengthFt: integer("lateral_length_ft"),
  ipOilBblD: doublePrecision("ip_oil_bbl_d"),
  ipGasMcfD: doublePrecision("ip_gas_mcf_d"),
  ipWaterBblD: doublePrecision("ip_water_bbl_d"),
  sourceRecordId: lineage(),
  ...stamps(),
}, (t) => [uniqueIndex("completions_well_date_uq").on(t.wellId, t.completionDate)]);

export const productionMonthly = pgTable("production_monthly", {
  id: id(),
  entityType: text("entity_type").notNull(),
  entityKey: text("entity_key").notNull(),
  leaseId: uuid("lease_id").references(() => leases.id),
  wellId: uuid("well_id").references(() => wells.id),
  month: date("month").notNull(),
  oilBbl: doublePrecision("oil_bbl").notNull().default(0),
  gasMcf: doublePrecision("gas_mcf").notNull().default(0),
  waterBbl: doublePrecision("water_bbl"),
  daysProduced: integer("days_produced"),
  sourceRecordId: lineage(),
  ...stamps(),
}, (t) => [uniqueIndex("production_entity_month_uq").on(t.entityType, t.entityKey, t.month), index("production_month_idx").on(t.month)]);

export const commodityPrices = pgTable("commodity_prices", {
  id: id(),
  date: date("date").notNull(),
  benchmark: benchmark("benchmark").notNull(),
  price: numeric("price", { precision: 10, scale: 3, mode: "number" }).notNull(),
  sourceRecordId: lineage(),
  ...stamps(),
}, (t) => [uniqueIndex("prices_date_benchmark_uq").on(t.date, t.benchmark)]);

/* ---------- Week 3-4 business tables (schema only) ---------- */

export const owners = pgTable("owners", {
  id: id(),
  orgId: orgId(),
  name: text("name").notNull(),
  normalizedName: text("normalized_name").notNull(),
  entityKind: text("entity_kind").notNull().default("individual"),
  doNotContact: boolean("do_not_contact").notNull().default(false),
  ...aiQuality(),
  sourceRecordId: lineage(),
  /* Week 3: research profile. Mailing addresses come only from recorded documents. */
  isDeceased: boolean("is_deceased").notNull().default(false),
  dateOfDeath: date("date_of_death"),
  mailingAddress: text("mailing_address"),
  mailingState: text("mailing_state"),
  addressDocumentId: uuid("address_document_id"),
  totalNra: doublePrecision("total_nra"),
  ...stamps(),
}, (t) => [index("owners_org_name_idx").on(t.orgId, t.normalizedName)]);

export const ownerAliases = pgTable("owner_aliases", {
  id: id(),
  orgId: orgId(),
  ownerId: uuid("owner_id").notNull().references(() => owners.id, { onDelete: "cascade" }),
  alias: text("alias").notNull(),
  normalizedAlias: text("normalized_alias").notNull(),
  documentId: uuid("document_id"),
  ...stamps(),
}, (t) => [uniqueIndex("owner_aliases_org_norm_uq").on(t.orgId, t.ownerId, t.normalizedAlias), index("owner_aliases_norm_idx").on(t.normalizedAlias)]);

export const ownerMatches = pgTable("owner_matches", {
  id: id(),
  orgId: orgId(),
  candidateName: text("candidate_name").notNull(),
  ownerId: uuid("owner_id").references(() => owners.id, { onDelete: "cascade" }),
  matchedOwnerId: uuid("matched_owner_id").references(() => owners.id, { onDelete: "cascade" }),
  score: doublePrecision("score").notNull(),
  method: text("method").notNull(),
  explanation: jsonb("explanation").notNull().default(sql`'[]'::jsonb`),
  documentId: uuid("document_id"),
  decision: text("decision").notNull().default("pending"),
  ...stamps(),
});

export const ownershipInterests = pgTable("ownership_interests", {
  id: id(),
  orgId: orgId(),
  ownerId: uuid("owner_id").notNull().references(() => owners.id, { onDelete: "cascade" }),
  leaseId: uuid("lease_id").references(() => leases.id),
  tractRef: text("tract_ref"),
  unitRef: text("unit_ref"),
  interestType: interestType("interest_type").notNull(),
  decimalInterest: numeric("decimal_interest", { precision: 12, scale: 10, mode: "number" }),
  nra: doublePrecision("nra"),
  effectiveDate: date("effective_date"),
  ...aiQuality(),
  sourceRecordId: lineage(),
  /* Week 3: computed by the deterministic chain-of-title engine */
  tractId: uuid("tract_id"),
  fraction: text("fraction"),
  nri: numeric("nri", { precision: 12, scale: 10, mode: "number" }),
  status: text("status").notNull().default("current"),
  inherited: boolean("inherited").notNull().default(false),
  heldByDecedent: boolean("held_by_decedent").notNull().default(false),
  chain: jsonb("chain").notNull().default(sql`'[]'::jsonb`),
  ...stamps(),
});

export const probateCases = pgTable("probate_cases", {
  id: id(),
  orgId: orgId(),
  decedentOwnerId: uuid("decedent_owner_id").references(() => owners.id, { onDelete: "set null" }),
  decedentName: text("decedent_name").notNull(),
  dateOfDeath: date("date_of_death"),
  stateCode: text("state_code"),
  countyFips: text("county_fips"),
  caseNumber: text("case_number"),
  kind: text("kind").notNull(),
  documentId: uuid("document_id"),
  /** [{name, share: "n/d", relation}] */
  heirs: jsonb("heirs").notNull().default(sql`'[]'::jsonb`),
  ...aiQuality(),
  ...stamps(),
});

export const sellerSignals = pgTable("seller_signals", {
  id: id(),
  orgId: orgId(),
  ownerId: uuid("owner_id").notNull().references(() => owners.id, { onDelete: "cascade" }),
  type: text("type").notNull(),
  strength: doublePrecision("strength").notNull(),
  evidence: text("evidence").notNull(),
  sourceLinks: jsonb("source_links").notNull().default(sql`'[]'::jsonb`),
  ...stamps(),
}, (t) => [uniqueIndex("seller_signals_owner_type_uq").on(t.ownerId, t.type)]);

export const reviewQueue = pgTable("review_queue", {
  id: id(),
  orgId: orgId(),
  itemType: text("item_type").notNull(),
  itemId: uuid("item_id"),
  documentId: uuid("document_id"),
  reason: text("reason").notNull(),
  priority: integer("priority").notNull().default(5),
  payload: jsonb("payload").notNull().default(sql`'{}'::jsonb`),
  assignedTo: uuid("assigned_to"),
  decision: text("decision"),
  decisionPayload: jsonb("decision_payload"),
  decidedBy: uuid("decided_by"),
  decidedAt: timestamp("decided_at", { withTimezone: true }),
  ...stamps(),
}, (t) => [index("review_queue_open_idx").on(t.orgId, t.decision, t.priority)]);

export const llmUsage = pgTable("llm_usage", {
  id: id(),
  orgId: orgId(),
  agentRunId: uuid("agent_run_id"),
  agent: text("agent").notNull(),
  documentId: uuid("document_id"),
  provider: text("provider").notNull(),
  model: text("model").notNull(),
  tokensIn: integer("tokens_in").notNull(),
  tokensOut: integer("tokens_out").notNull(),
  costUsd: numeric("cost_usd", { precision: 12, scale: 6, mode: "number" }).notNull(),
  ...stamps(),
}, (t) => [index("llm_usage_created_idx").on(t.createdAt)]);

/** Postgres job queue (SELECT ... FOR UPDATE SKIP LOCKED); no Redis. */
export const agentJobs = pgTable("agent_jobs", {
  id: id(),
  orgId: orgId(),
  task: text("task").notNull(),
  documentId: uuid("document_id"),
  payload: jsonb("payload").notNull().default(sql`'{}'::jsonb`),
  status: jobStatus("status").notNull().default("queued"),
  priority: integer("priority").notNull().default(5),
  attempts: integer("attempts").notNull().default(0),
  maxAttempts: integer("max_attempts").notNull().default(3),
  runAfter: timestamp("run_after", { withTimezone: true }).notNull().defaultNow(),
  lastError: text("last_error"),
  ...stamps(),
}, (t) => [index("agent_jobs_ready_idx").on(t.status, t.priority, t.runAfter)]);

/** Rows from official unclaimed property datasets (TX Comptroller, LA Treasury), loaded only within their terms. */
export const unclaimedProperty = pgTable("unclaimed_property", {
  id: id(),
  orgId: orgId(),
  source: text("source").notNull(),
  stateCode: text("state_code").notNull(),
  ownerName: text("owner_name").notNull(),
  normalizedName: text("normalized_name").notNull(),
  propertyType: text("property_type"),
  holderName: text("holder_name"),
  amountBand: text("amount_band"),
  lastKnownCity: text("last_known_city"),
  externalId: text("external_id"),
  ...stamps(),
}, (t) => [uniqueIndex("unclaimed_property_source_ext_uq").on(t.source, t.externalId), index("unclaimed_property_norm_idx").on(t.normalizedName)]);

export const agentControls = pgTable("agent_controls", {
  agent: text("agent").primaryKey(),
  paused: boolean("paused").notNull().default(false),
  runRequestedAt: timestamp("run_requested_at", { withTimezone: true }),
  ...stamps(),
});

export const documents = pgTable("documents", {
  id: id(),
  orgId: orgId(),
  title: text("title").notNull(),
  docType: text("doc_type").notNull(),
  storagePath: text("storage_path"),
  pages: integer("pages"),
  recordedDate: date("recorded_date"),
  sourceRecordId: lineage(),
  /* Week 3: intake, dedup and pipeline state */
  sha256: text("sha256"),
  mimeType: text("mime_type"),
  byteSize: integer("byte_size"),
  sourceKind: text("source_kind").notNull().default("upload"),
  sourceRef: text("source_ref"),
  parentDocumentId: uuid("parent_document_id"),
  pageStart: integer("page_start"),
  stage: documentStage("stage").notNull().default("queued"),
  classificationConfidence: doublePrecision("classification_confidence"),
  stateCode: text("state_code"),
  countyFips: text("county_fips"),
  instrumentNumber: text("instrument_number"),
  volume: text("volume"),
  bookPage: text("book_page"),
  lastError: text("last_error"),
  ...stamps(),
}, (t) => [uniqueIndex("documents_org_sha_uq").on(t.orgId, t.sha256), index("documents_stage_idx").on(t.stage)]);

export const documentPages = pgTable("document_pages", {
  id: id(),
  orgId: orgId(),
  documentId: uuid("document_id").notNull().references(() => documents.id, { onDelete: "cascade" }),
  pageNumber: integer("page_number").notNull(),
  text: text("text"),
  /** Words with boxes in page points: [{t, x0, y0, x1, y1}] */
  words: jsonb("words").notNull().default(sql`'[]'::jsonb`),
  width: doublePrecision("width"),
  height: doublePrecision("height"),
  ocrEngine: text("ocr_engine").notNull(),
  ocrConfidence: doublePrecision("ocr_confidence"),
  imagePath: text("image_path"),
  ...stamps(),
}, (t) => [uniqueIndex("document_pages_doc_page_uq").on(t.documentId, t.pageNumber)]);

export const agentRuns = pgTable("agent_runs", {
  id: id(),
  orgId: orgId(),
  agent: text("agent").notNull(),
  documentId: uuid("document_id").references(() => documents.id, { onDelete: "set null" }),
  status: runStatus("status").notNull().default("running"),
  model: text("model"),
  promptVersion: text("prompt_version"),
  startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
  finishedAt: timestamp("finished_at", { withTimezone: true }),
  durationMs: integer("duration_ms"),
  tokensIn: integer("tokens_in").notNull().default(0),
  tokensOut: integer("tokens_out").notNull().default(0),
  costUsd: numeric("cost_usd", { precision: 12, scale: 6, mode: "number" }).notNull().default(0),
  error: text("error"),
  output: jsonb("output"),
  ...stamps(),
}, (t) => [index("agent_runs_agent_started_idx").on(t.agent, t.startedAt), index("agent_runs_document_idx").on(t.documentId)]);

export const documentExtractions = pgTable("document_extractions", {
  id: id(),
  orgId: orgId(),
  documentId: uuid("document_id").notNull().references(() => documents.id, { onDelete: "cascade" }),
  field: text("field").notNull(),
  value: text("value"),
  page: integer("page"),
  model: text("model"),
  ...aiQuality(),
  /* Week 3: citation and provenance for every fact */
  bbox: jsonb("bbox"),
  textSpan: text("text_span"),
  agentRunId: uuid("agent_run_id").references(() => agentRuns.id, { onDelete: "set null" }),
  agent: text("agent"),
  promptVersion: text("prompt_version"),
  status: factStatus("status").notNull().default("needs_review"),
  ...stamps(),
}, (t) => [index("document_extractions_doc_idx").on(t.documentId)]);

export const tracts = pgTable("tracts", {
  id: id(),
  orgId: orgId(),
  stateCode: text("state_code").notNull(),
  countyFips: text("county_fips"),
  /** Canonical key, e.g. "TX-365-A-0123-S12" or "LA-017-S12-T17N-R15W" */
  tractKey: text("tract_key").notNull(),
  legalDescription: text("legal_description").notNull(),
  grossAcres: doublePrecision("gross_acres"),
  geometry: geometry("geometry", "MultiPolygon"),
  geometryMethod: text("geometry_method"),
  leaseId: uuid("lease_id").references(() => leases.id, { onDelete: "set null" }),
  ...aiQuality(),
  ...stamps(),
}, (t) => [uniqueIndex("tracts_org_key_uq").on(t.orgId, t.tractKey)]);

export const conveyances = pgTable("conveyances", {
  id: id(),
  orgId: orgId(),
  documentId: uuid("document_id").notNull().references(() => documents.id, { onDelete: "cascade" }),
  tractId: uuid("tract_id").references(() => tracts.id, { onDelete: "set null" }),
  kind: text("kind").notNull(),
  interestType: interestType("interest_type").notNull(),
  /** Fraction as written, e.g. "1/2 of 1/8" */
  fractionText: text("fraction_text"),
  /** Exact rational as "numerator/denominator", computed deterministically */
  fraction: text("fraction"),
  ofWhole: boolean("of_whole").notNull().default(true),
  term: text("term"),
  royaltyKind: text("royalty_kind"),
  grantors: jsonb("grantors").notNull().default(sql`'[]'::jsonb`),
  grantees: jsonb("grantees").notNull().default(sql`'[]'::jsonb`),
  effectiveDate: date("effective_date"),
  recordedDate: date("recorded_date"),
  reservations: text("reservations"),
  ...aiQuality(),
  factStatus: factStatus("fact_status").notNull().default("needs_review"),
  ...stamps(),
}, (t) => [index("conveyances_tract_idx").on(t.tractId)]);

export const opportunities = pgTable("opportunities", {
  id: id(),
  orgId: orgId(),
  assetRef: text("asset_ref").notNull(),
  name: text("name").notNull(),
  interestType: interestType("interest_type").notNull(),
  countyFips: text("county_fips"),
  basinSlug: text("basin_slug"),
  location: geometry("location", "Point"),
  ...aiQuality(),
  ...stamps(),
}, (t) => [index("opportunities_location_gist").using("gist", t.location)]);

export const opportunityScores = pgTable("opportunity_scores", {
  id: id(),
  orgId: orgId(),
  opportunityId: uuid("opportunity_id").notNull().references(() => opportunities.id, { onDelete: "cascade" }),
  score: doublePrecision("score").notNull(),
  parts: jsonb("parts").notNull().default(sql`'{}'::jsonb`),
  model: text("model").notNull(),
  ...aiQuality(),
  ...stamps(),
});

export const valuations = pgTable("valuations", {
  id: id(),
  orgId: orgId(),
  opportunityId: uuid("opportunity_id").notNull().references(() => opportunities.id, { onDelete: "cascade" }),
  pv10: doublePrecision("pv10"),
  irr: doublePrecision("irr"),
  payoutMonths: doublePrecision("payout_months"),
  recommendedOffer: doublePrecision("recommended_offer"),
  inputs: jsonb("inputs").notNull().default(sql`'{}'::jsonb`),
  ...aiQuality(),
  ...stamps(),
});

export const pipelineDeals = pgTable("pipeline_deals", {
  id: id(),
  orgId: orgId(),
  opportunityId: uuid("opportunity_id").notNull().references(() => opportunities.id, { onDelete: "cascade" }),
  ownerId: uuid("owner_id").references(() => owners.id),
  stage: pipelineStage("stage").notNull().default("identified"),
  offer: doublePrecision("offer"),
  closedPrice: doublePrecision("closed_price"),
  stageEnteredAt: timestamp("stage_entered_at", { withTimezone: true }).notNull().defaultNow(),
  ...stamps(),
});

export const outreachDrafts = pgTable("outreach_drafts", {
  id: id(),
  orgId: orgId(),
  opportunityId: uuid("opportunity_id").notNull().references(() => opportunities.id, { onDelete: "cascade" }),
  ownerId: uuid("owner_id").notNull().references(() => owners.id, { onDelete: "cascade" }),
  channel: text("channel").notNull(),
  subject: text("subject"),
  body: text("body").notNull(),
  status: text("status").notNull().default("pending"),
  approvedBy: uuid("approved_by"),
  ...aiQuality(),
  ...stamps(),
});

export const contacts = pgTable("contacts", {
  id: id(),
  orgId: orgId(),
  ownerId: uuid("owner_id").notNull().references(() => owners.id, { onDelete: "cascade" }),
  kind: text("kind").notNull(),
  value: text("value").notNull(),
  ...aiQuality(),
  sourceRecordId: lineage(),
  ...stamps(),
});

export const contactVerifications = pgTable("contact_verifications", {
  id: id(),
  orgId: orgId(),
  contactId: uuid("contact_id").notNull().references(() => contacts.id, { onDelete: "cascade" }),
  method: text("method").notNull(),
  result: text("result").notNull(),
  checkedAt: timestamp("checked_at", { withTimezone: true }).notNull().defaultNow(),
  ...aiQuality(),
  ...stamps(),
});
