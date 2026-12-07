import { AS_OF_MS } from "@/lib/constants";
import type { OpportunityFilters, OpportunitySummary } from "@/types";

export function filterOpportunities(opportunities: OpportunitySummary[], filters: OpportunityFilters = {}) {
  const query = filters.query?.trim().toLowerCase();
  return opportunities.filter((opportunity) => {
    if (filters.hideClosed !== false) {
      if (opportunity.pipelineStage === "closed-won" || opportunity.pipelineStage === "closed-lost") return false;
    }
    if (filters.basin && filters.basin !== "all" && opportunity.basin !== filters.basin) return false;
    if (filters.state && filters.state !== "all" && opportunity.state !== filters.state) return false;
    if (filters.county && opportunity.county !== filters.county) return false;
    if (filters.operator && opportunity.operator !== filters.operator) return false;
    if (filters.assetTypes && filters.assetTypes.length > 0 && !filters.assetTypes.includes(opportunity.assetType)) {
      return false;
    }
    if (filters.producing === "producing" && !opportunity.producing) return false;
    if (filters.producing === "non-producing" && opportunity.producing) return false;
    if (filters.nraMin != null && opportunity.nra < filters.nraMin) return false;
    if (filters.nraMax != null && opportunity.nra > filters.nraMax) return false;
    if (filters.valueMin != null && opportunity.estimatedValue < filters.valueMin) return false;
    if (filters.valueMax != null && opportunity.estimatedValue > filters.valueMax) return false;
    if (filters.irrMin != null && opportunity.irr * 100 < filters.irrMin) return false;
    if (filters.irrMax != null && opportunity.irr * 100 > filters.irrMax) return false;
    if (filters.payoutMax != null && opportunity.payoutMonths > filters.payoutMax) return false;
    if (filters.scoreMin != null && opportunity.score < filters.scoreMin) return false;
    if (filters.confidence && filters.confidence.length > 0 && !filters.confidence.includes(opportunity.confidence.level)) {
      return false;
    }
    if (filters.sellerSignals && filters.sellerSignals.length > 0) {
      if (!filters.sellerSignals.every((signal) => opportunity.sellerSignals.includes(signal))) return false;
    }
    if (filters.permitWithinMiles != null && opportunity.nearestPermitMiles > filters.permitWithinMiles) return false;
    if (filters.evidenceWithinMonths != null) {
      const age = (AS_OF_MS - Date.parse(opportunity.lastEvidenceAt)) / (86400000 * 30.4);
      if (age > filters.evidenceWithinMonths) return false;
    }
    if (query) {
      const haystack = [
        opportunity.assetId,
        opportunity.name,
        opportunity.county,
        opportunity.operator,
        opportunity.legalDescription,
        opportunity.basin,
      ]
        .join(" ")
        .toLowerCase();
      if (!haystack.includes(query)) return false;
    }
    return true;
  });
}
