import { DAYS_PER_MONTH } from "@/lib/constants";
import type { AssetEconomics } from "@/types";

export interface ProjectionOverrides {
  diAnnual?: number;
  bFactor?: number;
  nri?: number;
  wti?: number;
  henryHub?: number;
}

export interface Projection {
  netCash: number[];
  oilBbl: number[];
  gasMcf: number[];
}

export function monthRate(qiPerDay: number, diAnnual: number, bFactor: number, monthIndex: number) {
  const t = Math.max(0, monthIndex) / 12;
  if (qiPerDay <= 0) return 0;
  if (bFactor <= 0.001) return qiPerDay * Math.exp(-diAnnual * t);
  return qiPerDay / Math.pow(1 + bFactor * diAnnual * t, 1 / bFactor);
}

export function projectAsset(econ: AssetEconomics, overrides: ProjectionOverrides = {}, months = 120): Projection {
  const di = overrides.diAnnual ?? econ.diAnnual;
  const b = overrides.bFactor ?? econ.bFactor;
  const nri = overrides.nri ?? econ.nri;
  const wti = overrides.wti ?? econ.baseWti;
  const hh = overrides.henryHub ?? econ.baseHenryHub;
  const netCash: number[] = [];
  const oilBbl: number[] = [];
  const gasMcf: number[] = [];

  for (let month = 0; month < months; month += 1) {
    if (month < econ.delayMonths) {
      netCash.push(0);
      oilBbl.push(0);
      gasMcf.push(0);
      continue;
    }
    const life = econ.forecastOrigin + (month - econ.delayMonths);
    const oil = monthRate(econ.grossOilQiPerDay, di, b, life) * DAYS_PER_MONTH * econ.riskFactor;
    const gas = monthRate(econ.grossGasQiPerDay, di, b, life) * DAYS_PER_MONTH * econ.riskFactor;
    oilBbl.push(oil);
    gasMcf.push(gas);
    netCash.push((oil * wti + gas * hh) * nri * econ.netback);
  }

  return { netCash, oilBbl, gasMcf };
}

export function npv(monthly: number[], annualDiscount: number) {
  if (annualDiscount <= -0.99) return 0;
  const monthlyRate = Math.pow(1 + annualDiscount, 1 / 12) - 1;
  let present = 0;
  for (let t = 0; t < monthly.length; t += 1) {
    present += monthly[t]! / Math.pow(1 + monthlyRate, t + 1);
  }
  return present;
}

export function irrAnnual(investment: number, monthly: number[]) {
  if (!(investment > 0) || monthly.length === 0) return null;
  const npvAt = (annual: number) => {
    const monthlyRate = Math.pow(1 + annual, 1 / 12) - 1;
    if (monthlyRate <= -0.999) return Number.POSITIVE_INFINITY;
    let value = -investment;
    for (let t = 0; t < monthly.length; t += 1) {
      value += monthly[t]! / Math.pow(1 + monthlyRate, t + 1);
    }
    return value;
  };
  let low = -0.4;
  let high = 1.2;
  if (npvAt(low) < 0) return null;
  if (npvAt(high) > 0) return high;
  for (let iteration = 0; iteration < 70; iteration += 1) {
    const mid = (low + high) / 2;
    if (npvAt(mid) > 0) low = mid;
    else high = mid;
  }
  return (low + high) / 2;
}

export function payoutMonths(flows: number[], investment: number) {
  let accumulated = 0;
  for (let index = 0; index < flows.length; index += 1) {
    accumulated += flows[index]!;
    if (accumulated >= investment) return index + 1;
  }
  return flows.length;
}

export function cashMultiple(flows: number[], investment: number) {
  if (investment <= 0) return 0;
  return flows.reduce((total, value) => total + value, 0) / investment;
}

export function headlineFromFlows(flows: number[], marketFactor: number, offerFactor: number) {
  const pv10 = npv(flows, 0.1);
  const pv15 = npv(flows, 0.15);
  const estimatedValue = pv10 * marketFactor;
  const recommendedOffer = estimatedValue * offerFactor;
  const irr = irrAnnual(recommendedOffer, flows) ?? 0;
  return {
    pv10,
    pv15,
    estimatedValue,
    recommendedOffer,
    offerLow: recommendedOffer * 0.93,
    offerHigh: Math.min(recommendedOffer * 1.06, estimatedValue * 0.97),
    irr,
    payoutMonths: payoutMonths(flows, recommendedOffer),
    multiple: cashMultiple(flows, recommendedOffer),
  };
}
