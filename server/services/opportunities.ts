import "server-only";

import { sql } from "drizzle-orm";
import { DEFAULT_ENGINE_CRITERIA, modelFromOutputs, scoreOpportunity, type EngineCriteria, type ScoreFeatures } from "@/lib/engine";
import { DEFAULT_ORG_ID } from "@/server/auth";
import { getDb } from "@/server/db/client";
import { toWellStatus } from "@/server/data/real";
import type { BasinId, ConfidenceLevel, EngineView, OpportunityDetail, OpportunityStatus, OpportunitySummary, Well } from "@/types";

type Row = Record<string, unknown>;

const BASINS = new Set(["haynesville", "permian", "eagle-ford", "barnett"]);
const num = (value: unknown) => (value == null ? 0 : Number(value));
const iso = (value: unknown) => (value == null ? "" : new Date(String(value)).toISOString());

function level(quality: number): ConfidenceLevel {
  return quality >= 0.7 ? "high" : quality >= 0.45 ? "medium" : "low";
}

const SELECT = sql`
  SELECT o.id::text AS id, o.asset_ref, o.name, o.basin_slug, o.county_fips, c.name AS county, op.name AS operator, o.nri, o.nra, o.unit_acres,
         o.producing, o.well_count, ST_X(o.location) AS lng, ST_Y(o.location) AS lat, o.first_seen_at, o.last_evidence_at, o.confidence, o.evidence,
         v.id::text AS valuation_id, v.pv10, (v.outputs -> 'pv' ->> '15')::float AS pv15, v.irr, v.payout_months, v.recommended_offer, v.offer_low,
         v.offer_high, v.moic, v.current_monthly_income, v.created_at AS valued_at,
         s.score, s.status, s.status_reason, s.components, s.explanations, s.parts, s.rank
  FROM opportunities o
  JOIN valuations v ON v.id = o.latest_valuation_id
  LEFT JOIN opportunity_scores s ON s.opportunity_id = o.id
  LEFT JOIN counties_parishes c ON c.fips = o.county_fips
  LEFT JOIN operators op ON op.id = o.operator_id`;

function toSummary(row: Row): OpportunitySummary {
  const parts = (row.parts ?? {}) as Partial<ScoreFeatures>;
  const quality = num(row.confidence);
  const lastEvidence = iso(row.last_evidence_at);
  const evidenceAgeDays = parts.evidence_age_days ?? 0;
  const nra = num(row.nra);
  const basin = (BASINS.has(String(row.basin_slug)) ? row.basin_slug : "permian") as BasinId;
  return {
    id: String(row.id),
    assetId: String(row.asset_ref),
    name: String(row.name ?? row.asset_ref),
    basin,
    state: "TX",
    county: String(row.county ?? "Unknown"),
    countyKind: "county",
    assetType: "mineral",
    producing: Boolean(row.producing),
    legalDescription: `Lease ${String(row.asset_ref)} · valued for a ${nra.toLocaleString("en-US")} NRA reference interest until title work names the owners.`,
    operator: String(row.operator ?? "Operator not reported"),
    formation: "",
    nra,
    nri: num(row.nri),
    grossAcres: num(row.unit_acres),
    netMineralAcres: nra,
    royaltyRate: 0.125,
    unitAcres: num(row.unit_acres),
    estimatedValue: num(row.pv10),
    recommendedOffer: num(row.recommended_offer),
    offerLow: num(row.offer_low),
    offerHigh: num(row.offer_high),
    pv10: num(row.pv10),
    pv15: num(row.pv15),
    irr: num(row.irr),
    payoutMonths: row.payout_months == null ? 999 : num(row.payout_months),
    multiple: num(row.moic),
    score: num(row.score),
    scoreParts: {
      irr: num(row.irr),
      payoutMonths: row.payout_months == null ? 999 : num(row.payout_months),
      confidenceScore: Math.round(quality * 100),
      signalCount: parts.signals?.length ?? 0,
      nearestPermitMiles: (parts.nearby_permits ?? 0) > 0 ? 0 : 12,
      evidenceAgeDays,
    },
    confidence: {
      level: level(quality),
      score: Math.round(quality * 100),
      asOf: lastEvidence,
      sources: [
        { name: "Texas RRC production", detail: `Latest reported month ${lastEvidence.slice(0, 7)}` },
        { name: "Decline fit", detail: `Forecast fit quality ${Math.round(quality * 100)}%` },
      ],
    },
    sellerSignals: [],
    ownerIds: [],
    primaryOwnerId: "",
    primaryOwnerName: "Owner not yet traced",
    ownerSplits: [],
    wellCount: num(row.well_count),
    lat: num(row.lat),
    lng: num(row.lng),
    discoveredAt: iso(row.first_seen_at),
    lastEvidenceAt: lastEvidence,
    nearestPermitMiles: (parts.nearby_permits ?? 0) > 0 ? 0 : 12,
    lastNetCash: num(row.current_monthly_income),
    pipelineStage: null,
    headline: String(row.status_reason ?? ""),
    status: (row.status ?? "disqualified") as OpportunityStatus,
    statusReason: String(row.status_reason ?? ""),
    components: (row.components ?? {}) as Record<string, number>,
    evidenceAgeDays,
    referenceInterest: true,
  };
}

/** Stats of the latest successful engine run: leases valued and status counts across all of them, not just the stored book. */
export async function lastEngineRun() {
  const [row] = await getDb().execute(sql`SELECT finished_at, stats FROM engine_runs WHERE status = 'success' ORDER BY started_at DESC LIMIT 1`);
  if (!row) return null;
  const stats = row.stats as { valued?: number; stored?: number; statuses?: Record<string, number> };
  return { finishedAt: iso(row.finished_at), valued: num(stats.valued), stored: num(stats.stored), statuses: stats.statuses ?? {} };
}

export async function listEngineOpportunities(): Promise<OpportunitySummary[]> {
  const rows = await getDb().execute(sql`${SELECT} WHERE o.org_id = ${DEFAULT_ORG_ID} AND o.active ORDER BY s.rank NULLS LAST`);
  return (rows as Row[]).map(toSummary);
}

/** Price deck months from the valuation's start month, holding the deck's last month flat. */
function window(values: number[], effective: string, start: string, months: number) {
  const offset = (Number(start.slice(0, 4)) - Number(effective.slice(0, 4))) * 12 + (Number(start.slice(5, 7)) - Number(effective.slice(5, 7)));
  return Array.from({ length: months }, (_, index) => values[Math.min(Math.max(offset + index, 0), values.length - 1)] ?? 0);
}

export async function getEngineOpportunity(id: string): Promise<OpportunityDetail | null> {
  const db = getDb();
  const uuid = /^[0-9a-f-]{36}$/i.test(id);
  const [row] = await db.execute(sql`${SELECT} WHERE o.org_id = ${DEFAULT_ORG_ID} AND ${uuid ? sql`o.id = ${id}::uuid` : sql`o.asset_ref = ${id}`} LIMIT 1`);
  if (!row) return null;
  const summary = toSummary(row);
  const [[valuation], sensitivity, wells] = await Promise.all([
    db.execute(sql`SELECT v.outputs, v.inputs, v.summary, v.summary_citations, v.model_version, v.inputs_hash, v.pdp_pv10, v.undeveloped_pv10, v.walk_away,
                          v.ltm_income, d.oil AS deck_oil, d.gas AS deck_gas, d.effective_date::text AS deck_start, d.source_url AS deck_source
                   FROM valuations v LEFT JOIN price_decks d ON d.id = v.price_deck_id WHERE v.id = ${String(row.valuation_id)}::uuid`),
    db.execute(sql`SELECT kind, result FROM sensitivity_results WHERE valuation_id = ${String(row.valuation_id)}::uuid`),
    db.execute(sql`SELECT w.api10, w.name, w.status::text AS status, ST_X(w.surface) AS lng, ST_Y(w.surface) AS lat, w.spud_date::text AS spud, w.completion_date::text AS completion
                   FROM wells w JOIN opportunities o ON o.lease_id = w.lease_id WHERE o.id = ${summary.id}::uuid ORDER BY w.status, w.api10 LIMIT 60`),
  ]);
  if (!valuation) return null;
  const outputs = valuation.outputs as Record<string, any>;
  const inputs = valuation.inputs as { months: string[]; oil: number[]; gas: number[] };
  const explanations = (row.explanations ?? {}) as { positives?: string[]; negatives?: string[]; filters_failed?: string[] };
  const bySens = Object.fromEntries((sensitivity as Row[]).map((item) => [String(item.kind), item.result]));
  const deckStart = String(valuation.deck_start ?? outputs.start_month);
  const months = Number(outputs.terms?.max_life_months ?? 360);
  const deckOil = window((valuation.deck_oil as number[]) ?? [], deckStart, outputs.start_month, months);
  const deckGas = window((valuation.deck_gas as number[]) ?? [], deckStart, outputs.start_month, months);
  const forecastInfo = (product: "oil" | "gas") => {
    const f = outputs.forecast[product];
    return { model: f.model, qi: f.qi, di: f.di, b: f.b, dmin: f.dmin, blendWeight: f.blend_weight, r2: f.r2, mape: f.mape, nMonths: f.n_months, typeCurveKey: f.type_curve_key };
  };
  const engine: EngineView = {
    positives: explanations.positives ?? [],
    negatives: explanations.negatives ?? [],
    filtersFailed: explanations.filters_failed ?? [],
    pv: outputs.pv,
    pdpPv10: num(valuation.pdp_pv10),
    undevelopedPv10: num(valuation.undeveloped_pv10),
    walkAway: num(valuation.walk_away),
    offerBinding: String(outputs.offer?.binding ?? ""),
    moic: summary.multiple,
    currentMonthlyIncome: summary.lastNetCash,
    ltmIncome: num(valuation.ltm_income),
    ltmMonths: num(outputs.ltm_months),
    lifeMonths: num(outputs.life_months),
    remaining: outputs.remaining,
    forecast: { oil: forecastInfo("oil"), gas: forecastInfo("gas") },
    history: inputs.months.map((month, index) => ({ month: month.slice(0, 7), oil: inputs.oil[index] ?? 0, gas: inputs.gas[index] ?? 0 })),
    startMonth: outputs.start_month,
    annualNet: outputs.annual_net_cash ?? [],
    sensitivity: (bySens.price_discount as EngineView["sensitivity"]) ?? null,
    decline: (bySens.decline as EngineView["decline"]) ?? null,
    monteCarlo: (bySens.monte_carlo as EngineView["monteCarlo"]) ?? null,
    deck: { name: outputs.deck?.name ?? "", kind: outputs.deck?.kind ?? "", version: num(outputs.deck?.version), sourceUrl: (valuation.deck_source as string | null) ?? null },
    taxes: outputs.taxes,
    terms: outputs.terms ?? {},
    inputsHash: String(valuation.inputs_hash ?? ""),
    modelVersion: String(valuation.model_version ?? ""),
    valuedAt: iso(row.valued_at),
    summary: String(valuation.summary ?? ""),
    citations: (valuation.summary_citations as EngineView["citations"]) ?? [],
    evidence: (row.evidence as EngineView["evidence"]) ?? [],
    model: modelFromOutputs(outputs, deckOil, deckGas),
  };
  const wellList: Well[] = (wells as Row[]).map((well) => {
    const api = String(well.api10);
    return {
      id: `well-${api}`, api: `${api.slice(0, 2)}-${api.slice(2, 5)}-${api.slice(5)}`, name: String(well.name ?? api), basin: summary.basin, state: "TX", county: summary.county,
      operator: summary.operator, status: toWellStatus(String(well.status)), lat: num(well.lat), lng: num(well.lng), permitDate: null, spudDate: (well.spud as string) ?? null,
      completionDate: (well.completion as string) ?? null, lateral: [], opportunityId: summary.id, formation: "", recentOilBblPerDay: null, recentGasMcfPerDay: null,
    };
  });
  return {
    ...summary,
    thesis: engine.summary,
    bullets: engine.citations.map((item) => ({ text: `[${item.n}] ${item.text}`, source: item.source })),
    economics: {
      ageMonths: inputs.months.length, forecastOrigin: 0, diAnnual: engine.forecast.oil.di, bFactor: engine.forecast.oil.b, nri: summary.nri, delayMonths: 0, riskFactor: 1,
      grossOilQiPerDay: engine.forecast.oil.qi, grossGasQiPerDay: engine.forecast.gas.qi, baseWti: deckOil[0] ?? 0, baseHenryHub: deckGas[0] ?? 0, netback: 1, marketFactor: 1,
      waterCut: 0, history: [],
    },
    chain: [],
    documents: [],
    audit: [
      { id: "valuation", at: engine.valuedAt, agent: "Valuation engine", finding: `Valued at ${engine.modelVersion}, inputs ${engine.inputsHash}`, source: engine.deck.name, confidence: summary.confidence.level },
    ],
    nearby: [],
    offset: { wellCount: 0, avgOilBblPerDay: 0, avgGasMcfPerDay: 0 },
    wells: wellList,
    engine,
  };
}

// ---------------------------------------------------------------- criteria

export async function loadCriteria(): Promise<{ version: number | null; criteria: EngineCriteria }> {
  const [row] = await getDb().execute(sql`SELECT version, criteria FROM investment_criteria WHERE org_id = ${DEFAULT_ORG_ID} ORDER BY version DESC LIMIT 1`);
  return row ? { version: num(row.version), criteria: { ...DEFAULT_ENGINE_CRITERIA, ...(row.criteria as Partial<EngineCriteria>) } } : { version: null, criteria: DEFAULT_ENGINE_CRITERIA };
}

export interface RescoreResult {
  version: number;
  total: number;
  statuses: Record<string, number>;
  changes: { id: string; assetId: string; before: { rank: number; status: string; score: number }; after: { rank: number; status: string; score: number } }[];
}

/** Saves a new criteria version and rescores every stored opportunity from its stored features, in one transaction. */
export async function saveCriteriaAndRescore(criteria: EngineCriteria, userId: string | null, dryRun = false): Promise<RescoreResult> {
  const db = getDb();
  const rows = (await db.execute(sql`
    SELECT o.id::text AS id, o.asset_ref, s.parts, s.score, s.status, s.rank FROM opportunities o JOIN opportunity_scores s ON s.opportunity_id = o.id
    WHERE o.org_id = ${DEFAULT_ORG_ID} AND o.active`)) as Row[];
  const scored = rows.map((row) => ({ row, result: scoreOpportunity(row.parts as ScoreFeatures, criteria) }));
  // Same order as engine/run.py: status (passing first), then score, then value.
  const order: Record<string, number> = { qualified: 0, watchlist: 1, needs_review: 2, disqualified: 3 };
  scored.sort((a, b) => (order[a.result.status] ?? 3) - (order[b.result.status] ?? 3) || b.result.score - a.result.score || num((b.row.parts as ScoreFeatures).value) - num((a.row.parts as ScoreFeatures).value));
  const statuses: Record<string, number> = {};
  const changes: RescoreResult["changes"] = [];
  scored.forEach((item, index) => {
    statuses[item.result.status] = (statuses[item.result.status] ?? 0) + 1;
    const before = { rank: num(item.row.rank), status: String(item.row.status), score: num(item.row.score) };
    const after = { rank: index + 1, status: item.result.status, score: item.result.score };
    if (before.status !== after.status || Math.abs(before.rank - after.rank) >= 25) changes.push({ id: String(item.row.id), assetId: String(item.row.asset_ref), before, after });
  });
  changes.sort((a, b) => a.after.rank - b.after.rank);
  if (dryRun) return { version: 0, total: scored.length, statuses, changes: changes.slice(0, 40) };

  const version = await db.transaction(async (tx) => {
    const [last] = await tx.execute(sql`SELECT coalesce(max(version), 0)::int AS v FROM investment_criteria WHERE org_id = ${DEFAULT_ORG_ID}`);
    const next = num(last?.v) + 1;
    await tx.execute(sql`INSERT INTO investment_criteria (org_id, version, criteria, created_by) VALUES (${DEFAULT_ORG_ID}, ${next}, ${JSON.stringify(criteria)}::jsonb, ${userId}::uuid)`);
    const payload = scored.map((item, index) => ({
      id: String(item.row.id), score: item.result.score, status: item.result.status, reason: item.result.reason, rank: index + 1,
      components: item.result.components, changed: String(item.row.status) !== item.result.status,
    }));
    await tx.execute(sql`
      UPDATE opportunity_scores s SET score = p.score, status = p.status, status_reason = p.reason, rank = p.rank, components = p.components,
             criteria_version = ${next}, updated_at = now()
      FROM jsonb_to_recordset(${JSON.stringify(payload)}::jsonb) AS p(id uuid, score int, status text, reason text, rank int, components jsonb)
      WHERE s.opportunity_id = p.id`);
    await tx.execute(sql`
      INSERT INTO opportunity_status_history (org_id, opportunity_id, status, reason, criteria_version)
      SELECT ${DEFAULT_ORG_ID}, p.id, p.status, p.reason, ${next}
      FROM jsonb_to_recordset(${JSON.stringify(payload.filter((item) => item.changed))}::jsonb) AS p(id uuid, status text, reason text)`);
    return next;
  });
  return { version, total: scored.length, statuses, changes: changes.slice(0, 40) };
}

// ---------------------------------------------------------------- scenarios

export async function listScenarios(opportunityId: string) {
  const rows = await getDb().execute(sql`SELECT name, inputs, outputs, updated_at FROM valuation_scenarios WHERE opportunity_id = ${opportunityId}::uuid ORDER BY name`);
  return (rows as Row[]).map((row) => ({ name: String(row.name), inputs: row.inputs as Record<string, number>, outputs: row.outputs as Record<string, number | null>, updatedAt: iso(row.updated_at) }));
}

export async function saveScenario(opportunityId: string, name: string, inputs: Record<string, number>, outputs: Record<string, number | null>, userId: string | null) {
  await getDb().execute(sql`
    INSERT INTO valuation_scenarios (org_id, opportunity_id, name, inputs, outputs, created_by)
    VALUES (${DEFAULT_ORG_ID}, ${opportunityId}::uuid, ${name}, ${JSON.stringify(inputs)}::jsonb, ${JSON.stringify(outputs)}::jsonb, ${userId}::uuid)
    ON CONFLICT (opportunity_id, name) DO UPDATE SET inputs = EXCLUDED.inputs, outputs = EXCLUDED.outputs, created_by = EXCLUDED.created_by, updated_at = now()`);
}

// ---------------------------------------------------------------- market

export async function listTypeCurves() {
  const rows = await getDb().execute(sql`
    SELECT t.curve_key, t.basin_slug, t.county_fips, c.name AS county, t.product, t.percentile, t.qi, t.di, t.b, t.sample_size
    FROM type_curves t LEFT JOIN counties_parishes c ON c.fips = t.county_fips ORDER BY t.curve_key, t.product, t.percentile`);
  return (rows as Row[]).map((row) => ({
    key: String(row.curve_key), basin: String(row.basin_slug), county: (row.county as string | null) ?? null, product: String(row.product) as "oil" | "gas",
    percentile: String(row.percentile) as "P10" | "P50" | "P90", qi: num(row.qi), di: num(row.di), b: num(row.b), samples: num(row.sample_size),
  }));
}
