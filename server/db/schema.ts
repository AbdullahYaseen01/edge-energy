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
  ...stamps(),
}, (t) => [index("owners_org_name_idx").on(t.orgId, t.normalizedName)]);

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
  ...stamps(),
});

export const documentExtractions = pgTable("document_extractions", {
  id: id(),
  orgId: orgId(),
  documentId: uuid("document_id").notNull().references(() => documents.id, { onDelete: "cascade" }),
  field: text("field").notNull(),
  value: text("value"),
  page: integer("page"),
  model: text("model"),
  ...aiQuality(),
  ...stamps(),
});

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
