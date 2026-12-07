import { ASSET_TYPE_META, SIGNAL_META } from "@/lib/constants";
import type { AssetType, ConfidenceLevel, SellerSignal } from "@/types";

const moneyFull = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  maximumFractionDigits: 0,
});

const moneyCompact = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  notation: "compact",
  maximumFractionDigits: 1,
});

const numberFmt = new Intl.NumberFormat("en-US", { maximumFractionDigits: 1 });

export function formatMoney(value: number, compact = false) {
  if (!Number.isFinite(value)) return "—";
  return compact || Math.abs(value) >= 10000000 ? moneyCompact.format(value) : moneyFull.format(value);
}

export function formatNumber(value: number, digits = 1) {
  if (!Number.isFinite(value)) return "—";
  return new Intl.NumberFormat("en-US", { maximumFractionDigits: digits, minimumFractionDigits: digits }).format(value);
}

export function formatAcres(value: number) {
  return numberFmt.format(value);
}

export function formatPct(value: number, digits = 1) {
  if (!Number.isFinite(value)) return "—";
  return `${(value * 100).toFixed(digits)}%`;
}

export function formatPoints(value: number, digits = 1) {
  if (!Number.isFinite(value)) return "—";
  const sign = value > 0 ? "+" : "";
  return `${sign}${value.toFixed(digits)}%`;
}

export function formatMultiple(value: number) {
  if (!Number.isFinite(value)) return "—";
  return `${value.toFixed(2)}×`;
}

export function formatDecimal(value: number) {
  return value.toFixed(6).replace(/0+$/, "").replace(/\.$/, "");
}

export function formatPlace(county: string, state: "TX" | "LA", kind: "county" | "parish") {
  const region = state === "LA" ? "Louisiana" : "Texas";
  if (kind === "parish") return `${county} Parish, ${region}`;
  return `${county} County, ${region}`;
}

export function formatShortPlace(county: string, kind: "county" | "parish") {
  return kind === "parish" ? `${county} Parish` : `${county} County`;
}

export function acreageLabel(type: AssetType) {
  return ASSET_TYPE_META[type].acreage;
}

export function signalLabel(signal: SellerSignal) {
  return SIGNAL_META[signal].label;
}

export function formatRelativeTime(iso: string, now = Date.parse("2026-12-07T15:00:00.000Z")) {
  const delta = Math.max(0, now - Date.parse(iso));
  const minutes = Math.round(delta / 60000);
  if (minutes < 60) return `${Math.max(1, minutes)}m ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 36) return `${hours}h ago`;
  const days = Math.round(hours / 24);
  if (days < 45) return `${days}d ago`;
  const months = Math.round(days / 30);
  return `${months}mo ago`;
}

export function formatDate(iso: string) {
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(iso));
}

export function confidenceRank(level: ConfidenceLevel) {
  return level === "high" ? 3 : level === "medium" ? 2 : 1;
}
