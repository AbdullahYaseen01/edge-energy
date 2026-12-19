// TypeScript twin of engine/valuation.py, engine/offer.py and engine/scoring.py.
// The nightly Python run is the source of truth; this copy lets Valuation Studio recalculate as sliders move and lets
// a criteria change rescore stored opportunities without a new run. tests/engine-parity.test.ts compares the two on
// fixtures written by Python, so a change to one side that is not made on the other fails the test suite.

export interface Curve { qi: number; di: number; b: number; dmin: number }

export interface EngineModel {
  nri: number;
  months: number;
  startLag: number;
  oil: Curve;
  gas: Curve;
  newWell: { oil?: Curve; gas?: Curve };
  undeveloped: Record<string, number>;
  undevelopedSettings: Record<string, { risk: number; delay_months: number }>;
  differentials: { oil: number; gas: number; gas_shrink: number };
  deductions: { oil_per_bbl: number; gas_per_mcf: number; gas_pct: number; cost_free: boolean };
  taxes: { oil_pct: number; gas_pct: number; oil_per_bbl: number; gas_per_mcf: number; revenue_pct: number };
  operatingCost: number;
  producingWells: number;
  deckOil: number[];
  deckGas: number[];
  offer: { target_irr: number; min_irr: number; max_pdp_pv10_multiple: number; max_cash_flow_months: number; band: number };
  currentMonthlyIncome: number;
}

export interface Overrides {
  oilScale?: number;
  gasScale?: number;
  declineMult?: number;
  b?: number;
  nri?: number;
}

const DAYS = 30.4375;

export function arpsRate(c: Curve, t: number, declineMult = 1, bOverride?: number) {
  const qi = c.qi;
  const di = c.di * declineMult;
  const b = bOverride ?? c.b;
  const dmin = c.dmin;
  if (qi <= 0) return 0;
  const time = Math.max(t, 0);
  if (b <= 1e-6) return qi * Math.exp(-Math.max(di, dmin) * time);
  const switches = dmin > 0 && di > dmin;
  const ts = switches ? (di / dmin - 1) / (b * di) : Infinity;
  if (time <= ts) return qi / Math.pow(1 + b * di * time, 1 / b);
  const qs = qi / Math.pow(1 + b * di * ts, 1 / b);
  return qs * Math.exp(-dmin * (time - ts));
}

export interface Flows { net: number[]; pdpNet: number[]; oil: number[]; gas: number[] }

function ownerCash(m: EngineModel, oil: number, gas: number, oilPrice: number, gasPrice: number, nri: number) {
  const ro = Math.max(oilPrice + m.differentials.oil, 0);
  const rg = Math.max(gasPrice + m.differentials.gas, 0);
  const sold = gas * m.differentials.gas_shrink;
  const oilValue = oil * ro * nri;
  const gasValue = sold * rg * nri;
  const gross = oilValue + gasValue;
  const d = m.deductions;
  const deductions = d.cost_free ? 0 : nri * (oil * d.oil_per_bbl + sold * d.gas_per_mcf) + gasValue * d.gas_pct;
  const t = m.taxes;
  const tax = oilValue * t.oil_pct + gasValue * t.gas_pct + nri * oil * t.oil_per_bbl + nri * sold * t.gas_per_mcf + gross * t.revenue_pct;
  return { net: gross - deductions - tax, revenue88: ro * oil + rg * sold };
}

export function cashFlow(m: EngineModel, o: Overrides = {}): Flows {
  const n = m.months;
  const nri = o.nri ?? m.nri;
  const dm = o.declineMult ?? 1;
  const price = (index: number) => ({
    oil: (m.deckOil[Math.min(index, m.deckOil.length - 1)] ?? 0) * (o.oilScale ?? 1),
    gas: (m.deckGas[Math.min(index, m.deckGas.length - 1)] ?? 0) * (o.gasScale ?? 1),
  });
  let undWells = 0;
  const und = Array.from({ length: n }, () => ({ oil: 0, gas: 0 }));
  for (const [status, count] of Object.entries(m.undeveloped)) {
    const setting = m.undevelopedSettings[status];
    if (count <= 0 || !setting || (!m.newWell.oil && !m.newWell.gas)) continue;
    undWells += count * setting.risk;
    for (let i = 0; i < n; i += 1) {
      const local = i - setting.delay_months;
      if (local < 0) continue;
      const t = (local + 0.5) / 12;
      if (m.newWell.oil) und[i]!.oil += arpsRate(m.newWell.oil, t, dm) * DAYS * count * setting.risk;
      if (m.newWell.gas) und[i]!.gas += arpsRate(m.newWell.gas, t, dm) * DAYS * count * setting.risk;
    }
  }
  const out: Flows = { net: [], pdpNet: [], oil: [], gas: [] };
  let pdpAlive = true;
  let undAlive = true;
  for (let i = 0; i < n; i += 1) {
    const t = (i + m.startLag) / 12;
    const p = price(i);
    const pdpOil = arpsRate(m.oil, t, dm, o.b) * DAYS;
    const pdpGas = arpsRate(m.gas, t, dm, o.b) * DAYS;
    if (pdpAlive && ownerCash(m, pdpOil, pdpGas, p.oil, p.gas, 1).revenue88 <= m.operatingCost * Math.max(m.producingWells, 1)) pdpAlive = false;
    if (undWells > 0 && undAlive && ownerCash(m, und[i]!.oil, und[i]!.gas, p.oil, p.gas, 1).revenue88 <= m.operatingCost * undWells) undAlive = false;
    const keepPdp = pdpAlive ? 1 : 0;
    const keepUnd = undWells > 0 ? (undAlive ? 1 : 0) : 1;
    const oil = pdpOil * keepPdp + und[i]!.oil * keepUnd;
    const gas = pdpGas * keepPdp + und[i]!.gas * keepUnd;
    out.oil.push(oil);
    out.gas.push(gas);
    out.net.push(ownerCash(m, oil, gas, p.oil, p.gas, nri).net);
    out.pdpNet.push(ownerCash(m, pdpOil * keepPdp, pdpGas * keepPdp, p.oil, p.gas, nri).net);
  }
  return out;
}

export function presentValue(flows: number[], rate: number) {
  let total = 0;
  for (let t = 0; t < flows.length; t += 1) total += flows[t]! * Math.pow(1 + rate, -(t + 1) / 12);
  return total;
}

export function irr(price: number, flows: number[]) {
  if (price <= 0 || flows.reduce((a, b) => a + b, 0) <= 0) return null;
  let low = -0.95;
  let high = 10;
  if (presentValue(flows, low) < price) return null;
  if (presentValue(flows, high) > price) return high;
  for (let i = 0; i < 100; i += 1) {
    const mid = (low + high) / 2;
    if (presentValue(flows, mid) > price) low = mid;
    else high = mid;
  }
  return (low + high) / 2;
}

export function payoutMonths(flows: number[], price: number) {
  let sum = 0;
  for (let i = 0; i < flows.length; i += 1) {
    sum += flows[i]!;
    if (sum >= price) return i + 1;
  }
  return null;
}

export function solveOffer(m: EngineModel, flows: Flows) {
  const o = m.offer;
  const walkAway = Math.max(presentValue(flows.net, o.min_irr), 0);
  const candidates: [string, number][] = [
    ["target_irr", Math.max(presentValue(flows.net, o.target_irr), 0)],
    ["pdp_pv10_cap", Math.max(presentValue(flows.pdpNet, 0.1) * o.max_pdp_pv10_multiple, 0)],
    ["income_months_cap", Math.max(m.currentMonthlyIncome * o.max_cash_flow_months, 0)],
    ["walk_away", walkAway],
  ];
  const [binding, recommended] = candidates.reduce((best, item) => (item[1] < best[1] ? item : best));
  return { binding, recommended, low: recommended * (1 - o.band), high: Math.max(Math.min(recommended * (1 + o.band), walkAway), recommended), walkAway };
}

export interface Evaluation {
  pv10: number;
  npv: number;
  pdpPv10: number;
  irr: number | null;
  payout: number | null;
  multiple: number;
  flows: Flows;
}

/** Value at a given price paid, the way Valuation Studio shows it. */
export function evaluate(m: EngineModel, overrides: Overrides, price: number, discount: number): Evaluation {
  const flows = cashFlow(m, overrides);
  const total = flows.net.reduce((a, b) => a + b, 0);
  return {
    pv10: presentValue(flows.net, 0.1),
    npv: presentValue(flows.net, discount) - price,
    pdpPv10: presentValue(flows.pdpNet, 0.1),
    irr: irr(price, flows.net),
    payout: payoutMonths(flows.net, price),
    multiple: price > 0 ? total / price : 0,
    flows,
  };
}

// ---------------------------------------------------------------- scoring (engine/scoring.py)

export const SCORE_COMPONENTS = ["economics", "seller", "momentum", "confidence", "feasibility"] as const;
export type ScoreComponent = (typeof SCORE_COMPONENTS)[number];

export interface EngineCriteria {
  weights: Record<ScoreComponent, number>;
  basins: string[];
  counties: string[];
  asset_types: string[];
  min_value: number;
  max_value: number;
  min_irr: number;
  max_payout_months: number;
  max_evidence_age_days: number;
  qualified_score: number;
  watchlist_score: number;
  required_signals: string[];
}

export const DEFAULT_ENGINE_CRITERIA: EngineCriteria = {
  weights: { economics: 35, seller: 20, momentum: 15, confidence: 20, feasibility: 10 },
  basins: ["haynesville", "permian", "eagle-ford", "barnett"],
  counties: [],
  asset_types: ["mineral", "royalty", "orri"],
  min_value: 10_000,
  max_value: 5_000_000,
  min_irr: 0.12,
  max_payout_months: 84,
  max_evidence_age_days: 183,
  qualified_score: 70,
  watchlist_score: 55,
  required_signals: [],
};

export interface ScoreFeatures {
  irr: number | null;
  value: number;
  offer: number;
  payout_months: number | null;
  pdp_share: number;
  signals: string[];
  nearby_permits: number;
  operator_recent_permits: number;
  type_curve_quality: number;
  ownership_verified: number;
  fit_quality: number | null;
  evidence_age_days: number;
  document_count: number;
  owners_to_contact: number;
  title_conflicts: number;
  contact_available: boolean;
  basin: string | null;
  county_fips: string | null;
  asset_type: string;
  reference_interest: boolean;
  seller_known?: boolean;
}

export type OpportunityStatus = "qualified" | "watchlist" | "needs_review" | "disqualified";

const clamp = (v: number, lo = 0, hi = 100) => Math.max(lo, Math.min(hi, v));
const scale = (v: number, worst: number, best: number) => (best === worst ? (v === best ? 100 : 0) : clamp(((v - worst) / (best - worst)) * 100));
// Python rounds half to even; scores sit on .5 rarely, but match it so parity holds.
const pyRound = (v: number) => {
  const floor = Math.floor(v);
  const diff = v - floor;
  if (Math.abs(diff - 0.5) < 1e-9) return floor % 2 === 0 ? floor : floor + 1;
  return Math.round(v);
};

const round1 = (v: number) => pyRound(v * 10) / 10;

const SIGNAL_WEIGHT: Record<string, number> = {
  inherited_recently: 30, inherited: 30, fragmented_interest: 20, fragmented: 20, absentee_owner: 20, "out-of-state": 15, estate: 25, trust: 15,
  unclaimed_funds: 25, unclaimed: 25, held_by_decedent: 30, probate: 30, long_term_holding: 15,
};

export function scoreOpportunity(f: ScoreFeatures, criteria: EngineCriteria) {
  const sellerKnown = f.seller_known !== false;
  const irrV = f.irr ?? 0;
  const spread = f.value > 0 ? (f.value - f.offer) / f.value : 0;
  const economics = 0.4 * scale(irrV, 0.08, 0.3) + 0.2 * scale(spread, 0, 0.35) + 0.25 * scale(f.payout_months ?? 240, 120, 36) + 0.15 * scale(f.pdp_share, 0.3, 1);
  const seller = clamp([...new Set(f.signals)].reduce((total, s) => total + (SIGNAL_WEIGHT[s] ?? 10), 0));
  const momentum = 0.45 * scale(f.nearby_permits, 0, 6) + 0.3 * scale(f.operator_recent_permits, 0, 20) + 0.25 * clamp(f.type_curve_quality * 100);
  const fit = clamp((f.fit_quality ?? 0) * 100);
  const fresh = f.evidence_age_days <= 183 ? 100 : scale(f.evidence_age_days, 365, 183);
  const confidence = f.reference_interest
    ? 0.55 * fit + 0.45 * fresh
    : 0.3 * clamp(f.ownership_verified * 100) + 0.3 * fit + 0.25 * fresh + 0.15 * scale(f.document_count, 0, 3);
  const feasibility = 0.4 * scale(Math.max(f.owners_to_contact, 1), 10, 1) + 0.35 * (f.title_conflicts === 0 ? 100 : scale(f.title_conflicts, 3, 0)) + 0.25 * (f.contact_available ? 100 : 40);
  const components: Record<ScoreComponent, number> = {
    economics: round1(economics), seller: round1(seller), momentum: round1(momentum), confidence: round1(confidence), feasibility: round1(feasibility),
  };
  const used = SCORE_COMPONENTS.filter((name) => name !== "seller" || sellerKnown);
  const totalWeight = used.reduce((t, n) => t + Math.max(criteria.weights[n] ?? 0, 0), 0) || 1;
  const value = used.reduce((t, n) => t + components[n] * Math.max(criteria.weights[n] ?? 0, 0), 0) / totalWeight;
  const score = pyRound(clamp(value));
  if (!sellerKnown) components.seller = -1;

  const failed: string[] = [];
  if (criteria.basins.length && !criteria.basins.includes(f.basin ?? "")) failed.push(`basin ${f.basin ?? "unknown"} is outside the buy box`);
  if (criteria.counties.length && !criteria.counties.includes(f.county_fips ?? "")) failed.push("county is outside the buy box");
  if (criteria.asset_types.length && !criteria.asset_types.includes(f.asset_type)) failed.push(`asset type ${f.asset_type} is excluded`);
  if (f.value < criteria.min_value) failed.push(`value $${Math.round(f.value).toLocaleString("en-US")} is below the $${Math.round(criteria.min_value).toLocaleString("en-US")} minimum`);
  if (f.value > criteria.max_value) failed.push(`value $${Math.round(f.value).toLocaleString("en-US")} is above the $${Math.round(criteria.max_value).toLocaleString("en-US")} maximum`);
  if (irrV < criteria.min_irr) failed.push(`IRR ${(irrV * 100).toFixed(1)}% is below the ${(criteria.min_irr * 100).toFixed(0)}% minimum`);
  if ((f.payout_months ?? 10_000) > criteria.max_payout_months) failed.push(`payout ${f.payout_months ?? "never"} months exceeds ${criteria.max_payout_months}`);
  const missing = criteria.required_signals.filter((s) => !f.signals.includes(s));
  if (missing.length) failed.push(`missing required signal(s): ${missing.join(", ")}`);

  let status: OpportunityStatus;
  let reason: string;
  if (failed.length) [status, reason] = ["disqualified", failed[0]!];
  else if (f.evidence_age_days > criteria.max_evidence_age_days) [status, reason] = ["needs_review", `latest evidence is ${f.evidence_age_days} days old (over ${criteria.max_evidence_age_days})`];
  else if ((f.fit_quality ?? 0) < 0.3 && score >= criteria.watchlist_score) [status, reason] = ["needs_review", "decline fit is weak; check the production history before acting"];
  else if (f.value > 0 && f.offer < 0.1 * f.value && score >= criteria.watchlist_score) [status, reason] = ["needs_review", "recent income supports under 10% of the forecast value; check the production history"];
  else if (score >= criteria.qualified_score) [status, reason] = ["qualified", `score ${score} meets the ${criteria.qualified_score} bar and passes every filter`];
  else if (score >= criteria.watchlist_score) [status, reason] = ["watchlist", `score ${score} is within reach of the ${criteria.qualified_score} bar`];
  else [status, reason] = ["disqualified", `score ${score} is below the ${criteria.watchlist_score} watchlist bar`];
  return { score, components, status, reason, filtersFailed: failed };
}

/** Builds the model from a stored valuation's outputs (engine/appraise.py Appraisal.outputs) and its deck from the start month. */
export function modelFromOutputs(outputs: Record<string, any>, deckOil: number[], deckGas: number[]): EngineModel {
  const terms = outputs.terms;
  const curve = (c: Record<string, number> | undefined): Curve | undefined => (c ? { qi: c.qi!, di: c.di!, b: c.b!, dmin: c.dmin! } : undefined);
  return {
    nri: outputs.nri,
    months: terms.max_life_months,
    startLag: terms.start_lag_months,
    oil: curve(outputs.forecast.oil)!,
    gas: curve(outputs.forecast.gas)!,
    newWell: { oil: curve(outputs.new_well?.oil), gas: curve(outputs.new_well?.gas) },
    undeveloped: outputs.undeveloped ?? {},
    undevelopedSettings: terms.undeveloped_settings,
    differentials: terms.differentials,
    deductions: { ...terms.deductions, cost_free: Boolean(terms.deductions.cost_free) },
    taxes: outputs.taxes,
    operatingCost: terms.operating_cost_per_well_month,
    producingWells: terms.producing_wells,
    deckOil,
    deckGas,
    offer: terms.offer,
    currentMonthlyIncome: outputs.current_monthly_income,
  };
}
