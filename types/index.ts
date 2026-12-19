export type BasinId = "haynesville" | "permian" | "eagle-ford" | "barnett";

export type AssetType = "mineral" | "royalty" | "orri" | "working-interest";

export type ConfidenceLevel = "high" | "medium" | "low";

export type SellerSignal =
  | "inherited"
  | "fragmented"
  | "absentee"
  | "unclaimed"
  | "probate"
  | "elderly"
  | "out-of-state";

export type WellStatus = "producing" | "permitted" | "duc" | "plugged" | "drilling" | "shut-in" | "unknown";

/** Where a real-data widget's numbers came from. Absent on mock data. */
export interface Provenance {
  source: string;
  asOf: string | null;
  note?: string;
}

export type PipelineStage =
  | "identified"
  | "researched"
  | "valued"
  | "outreach-approved"
  | "contacted"
  | "negotiating"
  | "offer-sent"
  | "under-contract"
  | "closed-won"
  | "closed-lost";

export type DateRangeKey = "7d" | "30d" | "90d" | "12m" | "ytd";

export type EntityKind = "individual" | "estate" | "trust" | "company";

export type VerificationStatus = "verified" | "probable" | "unverified";

export interface Confidence {
  level: ConfidenceLevel;
  score: number;
  asOf: string;
  sources: { name: string; detail: string }[];
}

export interface ScoreParts {
  irr: number;
  payoutMonths: number;
  confidenceScore: number;
  signalCount: number;
  nearestPermitMiles: number;
  evidenceAgeDays: number;
}

export interface ScoreWeights {
  irr: number;
  payout: number;
  confidence: number;
  signals: number;
  activity: number;
}

export interface ProductionMonth {
  month: string;
  oilBbl: number;
  gasMcf: number;
  waterBbl: number;
  wti: number;
  hh: number;
  netCash: number;
}

export interface AssetEconomics {
  ageMonths: number;
  forecastOrigin: number;
  diAnnual: number;
  bFactor: number;
  nri: number;
  delayMonths: number;
  riskFactor: number;
  grossOilQiPerDay: number;
  grossGasQiPerDay: number;
  baseWti: number;
  baseHenryHub: number;
  netback: number;
  marketFactor: number;
  waterCut: number;
  history: ProductionMonth[];
}

export interface OwnerSplit {
  ownerId: string;
  share: number;
}

export interface ChainNode {
  id: string;
  name: string;
  role: string;
  share: number | null;
  parentId: string | null;
  note: string;
  ownerId?: string;
}

export interface SourceDocument {
  id: string;
  title: string;
  type: "deed" | "probate" | "division-order" | "completion" | "permit" | "regulatory";
  date: string;
  pages: number;
  source: string;
  excerpt: string;
  ocrFields: { label: string; value: string; confidence: ConfidenceLevel }[];
}

export interface AuditFinding {
  id: string;
  at: string;
  agent: string;
  finding: string;
  source: string;
  confidence: ConfidenceLevel;
}

export interface CitedPoint {
  text: string;
  source: string;
}

export interface OpportunitySummary {
  id: string;
  assetId: string;
  name: string;
  basin: BasinId;
  state: "TX" | "LA";
  county: string;
  countyKind: "county" | "parish";
  assetType: AssetType;
  producing: boolean;
  legalDescription: string;
  operator: string;
  formation: string;
  nra: number;
  nri: number;
  grossAcres: number;
  netMineralAcres: number;
  royaltyRate: number;
  unitAcres: number;
  estimatedValue: number;
  recommendedOffer: number;
  offerLow: number;
  offerHigh: number;
  pv10: number;
  pv15: number;
  irr: number;
  payoutMonths: number;
  multiple: number;
  score: number;
  scoreParts: ScoreParts;
  confidence: Confidence;
  sellerSignals: SellerSignal[];
  ownerIds: string[];
  primaryOwnerId: string;
  primaryOwnerName: string;
  ownerSplits: OwnerSplit[];
  wellCount: number;
  lat: number;
  lng: number;
  discoveredAt: string;
  lastEvidenceAt: string;
  nearestPermitMiles: number;
  lastNetCash: number;
  pipelineStage: PipelineStage | null;
  headline: string;
  /** Set on opportunities computed by the valuation engine (Week 4); absent on the sample book. */
  status?: OpportunityStatus;
  statusReason?: string;
  components?: Record<string, number>;
  evidenceAgeDays?: number;
  referenceInterest?: boolean;
}

export type OpportunityStatus = "qualified" | "watchlist" | "needs_review" | "disqualified";

export interface ForecastInfo {
  model: string;
  qi: number;
  di: number;
  b: number;
  dmin: number;
  blendWeight: number;
  r2: number | null;
  mape: number | null;
  nMonths: number;
  typeCurveKey: string | null;
}

export interface EngineView {
  positives: string[];
  negatives: string[];
  filtersFailed: string[];
  pv: Record<string, number>;
  pdpPv10: number;
  undevelopedPv10: number;
  walkAway: number;
  offerBinding: string;
  moic: number;
  currentMonthlyIncome: number;
  ltmIncome: number;
  ltmMonths: number;
  lifeMonths: number;
  remaining: { gross_oil_bbl: number; gross_gas_mcf: number; net_oil_bbl: number; net_gas_mcf: number };
  forecast: { oil: ForecastInfo; gas: ForecastInfo };
  history: { month: string; oil: number; gas: number }[];
  startMonth: string;
  annualNet: number[];
  sensitivity: { price_multipliers: number[]; discount_rates: number[]; pv: number[][] } | null;
  decline: { decline_multipliers: number[]; pv10: number[] } | null;
  monteCarlo: { runs: number; p10: number; p50: number; p90: number; mean: number; prob_target_irr: number; histogram: { edges: number[]; counts: number[] } } | null;
  deck: { name: string; kind: string; version: number; sourceUrl: string | null };
  taxes: { oil_pct: number; gas_pct: number; oil_per_bbl: number; gas_per_mcf: number; revenue_pct: number; sources: string[] };
  terms: Record<string, unknown>;
  inputsHash: string;
  modelVersion: string;
  valuedAt: string;
  summary: string;
  citations: { n: number; text: string; source: string; field: string }[];
  evidence: { kind: string; date: string | null; source: string; detail: string }[];
  model: import("@/lib/engine").EngineModel;
}

export interface NearbyWell {
  id: string;
  api: string;
  name: string;
  status: WellStatus;
  operator: string;
  distanceMiles: number;
  permitDate: string | null;
  recentOilBblPerDay: number | null;
  recentGasMcfPerDay: number | null;
}

export interface OpportunityDetail extends OpportunitySummary {
  engine?: EngineView;
  thesis: string;
  bullets: CitedPoint[];
  economics: AssetEconomics;
  chain: ChainNode[];
  documents: SourceDocument[];
  audit: AuditFinding[];
  nearby: NearbyWell[];
  offset: { wellCount: number; avgOilBblPerDay: number; avgGasMcfPerDay: number };
  wells: Well[];
}

export interface ContactPoint {
  id: string;
  kind: "address" | "phone" | "email";
  value: string;
  masked: string;
  status: VerificationStatus;
  source: string;
  asOf: string;
}

export interface ContactEvent {
  id: string;
  date: string;
  channel: string;
  note: string;
  outcome: string;
}

export interface RelativeLink {
  ownerId: string;
  name: string;
  relation: string;
}

export interface Owner {
  id: string;
  name: string;
  entityType: EntityKind;
  doNotContact: boolean;
  sellerSignals: SellerSignal[];
  addresses: ContactPoint[];
  phones: ContactPoint[];
  emails: ContactPoint[];
  relatives: RelativeLink[];
  contactHistory: ContactEvent[];
  opportunityIds: string[];
}

export interface Well {
  id: string;
  api: string;
  name: string;
  basin: BasinId;
  state: "TX" | "LA";
  county: string;
  operator: string;
  status: WellStatus;
  lat: number;
  lng: number;
  permitDate: string | null;
  spudDate: string | null;
  completionDate: string | null;
  lateral: [number, number][];
  opportunityId: string | null;
  formation: string;
  recentOilBblPerDay: number | null;
  recentGasMcfPerDay: number | null;
}

export interface PipelineDeal {
  id: string;
  opportunityId: string;
  ownerId: string;
  stage: PipelineStage;
  offer: number;
  value: number;
  daysInStage: number;
  nextAction: string;
  stageEnteredAt: string;
  closedPrice: number | null;
  assetId: string;
  assetName: string;
  ownerName: string;
  county: string;
  state: "TX" | "LA";
  basin: BasinId;
  assetType: AssetType;
  score: number;
}

export interface OutreachDraft {
  id: string;
  opportunityId: string;
  ownerId: string;
  channel: "letter" | "email";
  subject: string;
  body: string;
  status: "pending" | "approved" | "rejected" | "scheduled";
  scheduledFor: string | null;
  createdAt: string;
  justifications: CitedPoint[];
  ownerName: string;
  assetId: string;
  assetName: string;
  county: string;
  state: "TX" | "LA";
  offer: number;
  score: number;
}

export interface AgentRunPoint {
  day: string;
  runs: number;
  successRate: number;
}

export interface AgentLogLine {
  at: string;
  level: "info" | "warn" | "error";
  message: string;
}

export interface AgentInfo {
  id: string;
  name: string;
  mandate: string;
  status: "running" | "idle" | "error";
  lastRun: string;
  recordsProcessed: number;
  successRate: number;
  cadence: string;
  history: AgentRunPoint[];
  logs: AgentLogLine[];
}

export interface DataSourceInfo {
  id: string;
  name: string;
  coverage: string;
  status: "healthy" | "delayed" | "error";
  lastSync: string;
  recordCount: number;
  freshnessHours: number;
  errorCount: number;
  note: string;
}

export interface ActivityEvent {
  id: string;
  at: string;
  agent: string;
  basin?: BasinId;
  tone: "producing" | "permitted" | "royalty" | "positive" | "risk" | "pending";
  title: string;
  detail: string;
  href?: string;
}

export interface PricePoint {
  date: string;
  wti: number;
  hh: number;
}

export interface SearchItem {
  id: string;
  group: "Opportunities" | "Owners" | "Wells" | "Leases" | "Counties" | "Operators";
  label: string;
  hint: string;
  href: string;
  keywords: string;
}

export interface AppNotification {
  id: string;
  title: string;
  body: string;
  href: string;
  at: string;
  unread: boolean;
  tone: "pending" | "positive" | "royalty";
}

export interface KpiMetric {
  id: string;
  label: string;
  value: string;
  raw: number;
  delta: number;
  deltaLabel: string;
  spark: number[];
  confidence: ConfidenceLevel;
  confidenceNote: string;
  href: string;
  /** Mock value shown while the real source does not exist yet. */
  sample?: boolean;
  provenance?: Provenance;
}

export interface CommandCenterData {
  newQualified24h: number;
  kpis: KpiMetric[];
  topOpportunities: OpportunitySummary[];
  compositionTitle: string;
  composition: { label: string; count: number; value: number }[];
  permitSeries: { week: string; haynesville: number; permian: number; eagleFord: number; barnett: number }[];
  funnel: { stage: string; count: number }[];
  prices: PricePoint[];
  activity: ActivityEvent[];
  hotspots: { id: string; lat: number; lng: number; score: number; label: string }[];
  provenance?: { permits?: Provenance; prices?: Provenance };
}

export interface OpportunityFilters {
  query?: string;
  basin?: BasinId | "all";
  state?: "TX" | "LA" | "all";
  county?: string;
  operator?: string;
  assetTypes?: AssetType[];
  producing?: "all" | "producing" | "non-producing";
  nraMin?: number;
  nraMax?: number;
  valueMin?: number;
  valueMax?: number;
  irrMin?: number;
  irrMax?: number;
  payoutMax?: number;
  scoreMin?: number;
  confidence?: ConfidenceLevel[];
  sellerSignals?: SellerSignal[];
  permitWithinMiles?: number | null;
  evidenceWithinMonths?: number | null;
  hideClosed?: boolean;
}

export interface BuyBox {
  basins: BasinId[];
  counties: string[];
  assetTypes: AssetType[];
  minValue: number;
  maxValue: number;
  minIrr: number;
  maxPayoutMonths: number;
  minConfidence: ConfidenceLevel;
  requiredSignals: SellerSignal[];
  weights: ScoreWeights;
}

export interface MarketData {
  permitMonthly: { month: string; haynesville: number; permian: number; eagleFord: number; barnett: number }[];
  rigProxy: { month: string; haynesville: number; permian: number; eagleFord: number; barnett: number }[];
  operators: { name: string; basin: BasinId; permits: number; producingWells: number }[];
  countyPerformance: {
    county: string;
    state: "TX" | "LA";
    basin: BasinId;
    wells: number;
    avgOilBblPerDay: number;
    avgGasMcfPerDay: number;
  }[];
  monthlyPrices: PricePoint[];
  hotspots: {
    id: string;
    name: string;
    basin: BasinId;
    county: string;
    state: "TX" | "LA";
    momentum: number;
    permits90: number;
    avgScore: number;
    value: number;
  }[];
  provenance?: { permits?: Provenance; production?: Provenance; prices?: Provenance };
}

export interface GlobalQuery {
  basin: BasinId | "all";
  range: DateRangeKey;
}

export interface DailyBrief {
  generatedAt: string;
  headline: string;
  paragraphs: string[];
  highlights: { label: string; value: string }[];
  top: OpportunitySummary[];
}
