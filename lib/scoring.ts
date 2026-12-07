import { CONFIDENCE_META, DEFAULT_WEIGHTS, QUALIFIED_SCORE } from "@/lib/constants";
import { clamp } from "@/lib/utils";
import type { BuyBox, ConfidenceLevel, OpportunitySummary, ScoreParts, ScoreWeights } from "@/types";

export function scoreParts(parts: ScoreParts, weights: ScoreWeights = DEFAULT_WEIGHTS) {
  const irr = clamp(((parts.irr * 100 - 10) / 12) * 100, 0, 100);
  const payout = clamp(((72 - parts.payoutMonths) / 36) * 100, 0, 100);
  const confidence = clamp(parts.confidenceScore, 0, 100);
  const signals = clamp((parts.signalCount / 3) * 100, 0, 100);
  const proximity = clamp(((12 - parts.nearestPermitMiles) / 12) * 100, 0, 100);
  const freshness = parts.evidenceAgeDays <= 183 ? 100 : clamp(((365 - parts.evidenceAgeDays) / 182) * 100, 0, 100);
  const activity = proximity * 0.72 + freshness * 0.28;
  const total =
    weights.irr + weights.payout + weights.confidence + weights.signals + weights.activity || 1;
  const score =
    (irr * weights.irr +
      payout * weights.payout +
      confidence * weights.confidence +
      signals * weights.signals +
      activity * weights.activity) /
    total;
  return clamp(Math.round(score), 1, 99);
}

export function confidenceMeets(level: ConfidenceLevel, minimum: ConfidenceLevel) {
  return CONFIDENCE_META[level].rank >= CONFIDENCE_META[minimum].rank;
}

export function passesBuyBox(opportunity: OpportunitySummary, buyBox: BuyBox) {
  if (!buyBox.basins.includes(opportunity.basin)) return false;
  if (buyBox.counties.length > 0 && !buyBox.counties.includes(opportunity.county)) return false;
  if (!buyBox.assetTypes.includes(opportunity.assetType)) return false;
  if (opportunity.estimatedValue < buyBox.minValue || opportunity.estimatedValue > buyBox.maxValue) return false;
  if (opportunity.irr * 100 < buyBox.minIrr) return false;
  if (opportunity.payoutMonths > buyBox.maxPayoutMonths) return false;
  if (!confidenceMeets(opportunity.confidence.level, buyBox.minConfidence)) return false;
  if (buyBox.requiredSignals.some((signal) => !opportunity.sellerSignals.includes(signal))) return false;
  if (opportunity.pipelineStage === "closed-won" || opportunity.pipelineStage === "closed-lost") return false;
  return true;
}

export function rankForBuyBox(opportunities: OpportunitySummary[], buyBox: BuyBox) {
  return opportunities
    .filter((opportunity) => passesBuyBox(opportunity, buyBox))
    .map((opportunity) => ({
      ...opportunity,
      score: scoreParts(opportunity.scoreParts, buyBox.weights),
    }))
    .sort((a, b) => b.score - a.score);
}

export function isQualified(score: number) {
  return score >= QUALIFIED_SCORE;
}
