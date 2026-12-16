import type { AssetType, BasinId, ConfidenceLevel, DateRangeKey, PipelineStage, SellerSignal, WellStatus } from "@/types";

export const AS_OF = "2026-12-07T15:00:00.000Z";
export const AS_OF_MS = Date.parse(AS_OF);
export const BASE_WTI = 74.2;
export const BASE_HH = 3.18;
export const NETBACK = 0.94;
export const DAYS_PER_MONTH = 30.4375;
export const QUALIFIED_SCORE = 70;

export const BASIN_META: Record<
  BasinId,
  { id: BasinId; label: string; short: string; region: string; center: [number, number]; zoom: number }
> = {
  haynesville: {
    id: "haynesville",
    label: "Haynesville",
    short: "HV",
    region: "NW Louisiana & East Texas",
    center: [-93.95, 32.35],
    zoom: 7.2,
  },
  permian: {
    id: "permian",
    label: "Permian",
    short: "PB",
    region: "West Texas",
    center: [-102.6, 31.7],
    zoom: 6.6,
  },
  "eagle-ford": {
    id: "eagle-ford",
    label: "Eagle Ford",
    short: "EF",
    region: "South Texas",
    center: [-98.6, 28.7],
    zoom: 6.8,
  },
  barnett: {
    id: "barnett",
    label: "Barnett",
    short: "BN",
    region: "North Texas",
    center: [-97.45, 32.9],
    zoom: 7.4,
  },
};

export const BASIN_ORDER: BasinId[] = ["haynesville", "permian", "eagle-ford", "barnett"];

export const ALL_BASINS_VIEW = { center: [-99.15, 31.05] as [number, number], zoom: 5.35 };

export const ASSET_TYPE_META: Record<AssetType, { label: string; short: string; acreage: string }> = {
  mineral: { label: "Mineral", short: "MI", acreage: "Net royalty acres" },
  royalty: { label: "Royalty", short: "RI", acreage: "Net royalty acres" },
  orri: { label: "ORRI", short: "ORRI", acreage: "ORRI acres" },
  "working-interest": { label: "Working Interest", short: "WI", acreage: "Net acres" },
};

export const SIGNAL_META: Record<SellerSignal, { label: string; description: string }> = {
  inherited: { label: "Inherited", description: "Interest moved through an estate or heirship." },
  fragmented: { label: "Fragmented ownership", description: "Several owners share a small interest." },
  absentee: { label: "Absentee", description: "Owner does not live in the county of the asset." },
  unclaimed: { label: "Unclaimed funds", description: "Suspended or unclaimed proceeds are on file." },
  probate: { label: "Recent probate", description: "A probate or succession was filed recently." },
  elderly: { label: "Elderly owner", description: "Public records indicate an older individual owner." },
  "out-of-state": { label: "Out of state", description: "Mailing address is outside the asset state." },
};

export const PIPELINE_STAGES: { id: PipelineStage; label: string; hint: string }[] = [
  { id: "identified", label: "Identified", hint: "Confirm title and the owner list" },
  { id: "researched", label: "Researched", hint: "Order a valuation run" },
  { id: "valued", label: "Valued", hint: "Draft outreach for approval" },
  { id: "outreach-approved", label: "Outreach Approved", hint: "Send the approved letter" },
  { id: "contacted", label: "Contacted", hint: "Follow up on the letter" },
  { id: "negotiating", label: "Negotiating", hint: "Review the counter and update the offer" },
  { id: "offer-sent", label: "Offer Sent", hint: "Confirm the seller received the offer" },
  { id: "under-contract", label: "Under Contract", hint: "Clear title exceptions" },
  { id: "closed-won", label: "Closed Won", hint: "Archive the closing file" },
  { id: "closed-lost", label: "Closed Lost", hint: "Record the pass reason" },
];

export const CONFIDENCE_META: Record<ConfidenceLevel, { label: string; rank: number }> = {
  high: { label: "High", rank: 3 },
  medium: { label: "Medium", rank: 2 },
  low: { label: "Low", rank: 1 },
};

export const WELL_STATUS_META: Record<WellStatus, { label: string; color: string }> = {
  producing: { label: "Producing", color: "#2dd4bf" },
  permitted: { label: "Permitted", color: "#a78bfa" },
  duc: { label: "Drilled, uncompleted", color: "#38bdf8" },
  plugged: { label: "Plugged", color: "#fb7185" },
  drilling: { label: "Drilling", color: "#f5a524" },
  "shut-in": { label: "Shut in", color: "#94a3b8" },
  unknown: { label: "Status not reported", color: "#64748b" },
};

export const RANGE_META: Record<DateRangeKey, { label: string; days: number }> = {
  "7d": { label: "7 days", days: 7 },
  "30d": { label: "30 days", days: 30 },
  "90d": { label: "90 days", days: 90 },
  "12m": { label: "12 months", days: 365 },
  ytd: { label: "Year to date", days: 341 },
};

export interface CountyRef {
  name: string;
  state: "TX" | "LA";
  kind: "county" | "parish";
  basin: BasinId;
  lat: number;
  lng: number;
  spread: number;
  code: string;
}

export const COUNTIES: CountyRef[] = [
  { name: "Caddo", state: "LA", kind: "parish", basin: "haynesville", lat: 32.58, lng: -93.88, spread: 0.28, code: "017" },
  { name: "DeSoto", state: "LA", kind: "parish", basin: "haynesville", lat: 32.05, lng: -93.73, spread: 0.22, code: "031" },
  { name: "Bossier", state: "LA", kind: "parish", basin: "haynesville", lat: 32.68, lng: -93.6, spread: 0.22, code: "015" },
  { name: "Red River", state: "LA", kind: "parish", basin: "haynesville", lat: 32.08, lng: -93.34, spread: 0.16, code: "081" },
  { name: "Panola", state: "TX", kind: "county", basin: "haynesville", lat: 32.16, lng: -94.3, spread: 0.2, code: "365" },
  { name: "Harrison", state: "TX", kind: "county", basin: "haynesville", lat: 32.55, lng: -94.37, spread: 0.22, code: "203" },
  { name: "Shelby", state: "TX", kind: "county", basin: "haynesville", lat: 31.79, lng: -94.14, spread: 0.18, code: "419" },
  { name: "Sabine", state: "TX", kind: "county", basin: "haynesville", lat: 31.34, lng: -93.85, spread: 0.16, code: "403" },
  { name: "Midland", state: "TX", kind: "county", basin: "permian", lat: 31.99, lng: -102.08, spread: 0.25, code: "329" },
  { name: "Martin", state: "TX", kind: "county", basin: "permian", lat: 32.3, lng: -101.95, spread: 0.2, code: "317" },
  { name: "Howard", state: "TX", kind: "county", basin: "permian", lat: 32.3, lng: -101.43, spread: 0.2, code: "227" },
  { name: "Reeves", state: "TX", kind: "county", basin: "permian", lat: 31.45, lng: -103.7, spread: 0.32, code: "389" },
  { name: "Loving", state: "TX", kind: "county", basin: "permian", lat: 31.85, lng: -103.57, spread: 0.18, code: "301" },
  { name: "Ward", state: "TX", kind: "county", basin: "permian", lat: 31.51, lng: -103.1, spread: 0.2, code: "475" },
  { name: "Glasscock", state: "TX", kind: "county", basin: "permian", lat: 31.87, lng: -101.52, spread: 0.16, code: "173" },
  { name: "Reagan", state: "TX", kind: "county", basin: "permian", lat: 31.37, lng: -101.52, spread: 0.18, code: "383" },
  { name: "Karnes", state: "TX", kind: "county", basin: "eagle-ford", lat: 28.9, lng: -97.86, spread: 0.16, code: "255" },
  { name: "DeWitt", state: "TX", kind: "county", basin: "eagle-ford", lat: 29.08, lng: -97.36, spread: 0.16, code: "123" },
  { name: "Gonzales", state: "TX", kind: "county", basin: "eagle-ford", lat: 29.45, lng: -97.49, spread: 0.18, code: "187" },
  { name: "La Salle", state: "TX", kind: "county", basin: "eagle-ford", lat: 28.34, lng: -99.1, spread: 0.24, code: "283" },
  { name: "McMullen", state: "TX", kind: "county", basin: "eagle-ford", lat: 28.35, lng: -98.57, spread: 0.2, code: "311" },
  { name: "Webb", state: "TX", kind: "county", basin: "eagle-ford", lat: 27.85, lng: -99.2, spread: 0.3, code: "479" },
  { name: "Dimmit", state: "TX", kind: "county", basin: "eagle-ford", lat: 28.42, lng: -99.76, spread: 0.2, code: "127" },
  { name: "Live Oak", state: "TX", kind: "county", basin: "eagle-ford", lat: 28.35, lng: -98.12, spread: 0.18, code: "297" },
  { name: "Tarrant", state: "TX", kind: "county", basin: "barnett", lat: 32.77, lng: -97.29, spread: 0.2, code: "439" },
  { name: "Wise", state: "TX", kind: "county", basin: "barnett", lat: 33.22, lng: -97.65, spread: 0.18, code: "497" },
  { name: "Denton", state: "TX", kind: "county", basin: "barnett", lat: 33.2, lng: -97.12, spread: 0.2, code: "121" },
  { name: "Johnson", state: "TX", kind: "county", basin: "barnett", lat: 32.38, lng: -97.36, spread: 0.16, code: "251" },
  { name: "Parker", state: "TX", kind: "county", basin: "barnett", lat: 32.78, lng: -97.8, spread: 0.16, code: "367" },
];

export const OPERATORS = [
  "Red Mesa Operating",
  "Copperline Energy",
  "Blackwood Resources",
  "Sabine Range Petroleum",
  "Caddo Creek Operating",
  "Pecos Trail Energy",
  "Lone Star Lateral",
  "Ironwood Production",
  "Gulfplain Resources",
  "Northfork Drilling",
  "Mesa Verde Minerals",
  "Cross Timbers Operating",
  "Brazos Bend Energy",
  "Caprock Gathering",
  "Trinity Fork Production",
] as const;

export const FORMATIONS: Record<BasinId, string[]> = {
  haynesville: ["Haynesville Shale", "Bossier Shale"],
  permian: ["Wolfcamp A", "Wolfcamp B", "Bone Spring"],
  "eagle-ford": ["Lower Eagle Ford", "Austin Chalk"],
  barnett: ["Barnett Shale"],
};

export const DEFAULT_WEIGHTS = {
  irr: 32,
  payout: 14,
  confidence: 18,
  signals: 20,
  activity: 16,
};

export const DEFAULT_BUY_BOX = {
  basins: [...BASIN_ORDER],
  counties: [] as string[],
  assetTypes: ["mineral", "royalty", "orri", "working-interest"] as AssetType[],
  minValue: 25000,
  maxValue: 5000000,
  minIrr: 15,
  maxPayoutMonths: 42,
  minConfidence: "medium" as ConfidenceLevel,
  requiredSignals: [] as SellerSignal[],
  weights: DEFAULT_WEIGHTS,
};

export function rangeStartMs(range: DateRangeKey) {
  if (range === "ytd") return Date.parse("2026-01-01T00:00:00.000Z");
  return AS_OF_MS - RANGE_META[range].days * 86400000;
}

export function priorWindow(range: DateRangeKey) {
  const start = rangeStartMs(range);
  const length = AS_OF_MS - start;
  return { start: start - length, end: start };
}
