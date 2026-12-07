import { buildWorld } from "@/mock/world";
import { irrAnnual, npv, projectAsset } from "@/lib/valuation";

const world = buildWorld();
const irr = world.opportunities.map((item) => item.irr).sort((a, b) => a - b);
const scores = world.opportunities.map((item) => item.score).sort((a, b) => a - b);
const pct = (values: number[], p: number) => values[Math.floor((values.length - 1) * p)] ?? 0;
const fresh = world.opportunities.filter((item) => Date.parse(item.discoveredAt) > Date.parse("2026-12-06T15:00:00.000Z"));
const qualified = world.opportunities.filter((item) => item.score >= 70);
let mismatches = 0;
let ordering = 0;
for (const item of world.opportunities) {
  const flows = projectAsset(item.economics).netCash;
  const pv10 = npv(flows, 0.1);
  const solved = irrAnnual(item.recommendedOffer, flows);
  if (Math.abs(pv10 - item.pv10) > 1) mismatches += 1;
  if (solved == null || Math.abs(solved - item.irr) > 1e-6) mismatches += 1;
  if (!(item.recommendedOffer < item.estimatedValue && item.estimatedValue <= item.pv10 + 1)) ordering += 1;
  if (!Number.isFinite(item.irr) || !Number.isFinite(item.estimatedValue)) mismatches += 1;
}
const ownersWithout = world.owners.filter((owner) => owner.opportunityIds.length === 0).length;
const apis = new Set(world.wells.map((well) => well.api));
console.log({
  opportunities: world.opportunities.length,
  wells: world.wells.length,
  owners: world.owners.length,
  deals: world.deals.length,
  outreach: world.outreach.length,
  uniqueApis: apis.size,
  ownersWithout,
  fresh: fresh.length,
  freshQualified: fresh.filter((item) => item.score >= 70).length,
  qualified: qualified.length,
  irr: { min: irr[0], p50: pct(irr, 0.5), p90: pct(irr, 0.9), max: irr.at(-1) },
  score: { min: scores[0], p50: pct(scores, 0.5), p90: pct(scores, 0.9), max: scores.at(-1) },
  mismatches,
  ordering,
  payout: {
    min: Math.min(...world.opportunities.map((item) => item.payoutMonths)),
    p50: pct(world.opportunities.map((item) => item.payoutMonths).sort((a, b) => a - b), 0.5),
    max: Math.max(...world.opportunities.map((item) => item.payoutMonths)),
  },
  value: {
    min: Math.min(...world.opportunities.map((item) => item.estimatedValue)),
    max: Math.max(...world.opportunities.map((item) => item.estimatedValue)),
  },
});
if (mismatches || ordering || apis.size !== world.wells.length || ownersWithout) {
  process.exitCode = 1;
}
