import { describe, expect, it } from "vitest";
import fixture from "./fixtures/engine-parity.json";
import { cashFlow, modelFromOutputs, presentValue, scoreOpportunity, solveOffer, type EngineCriteria, type ScoreFeatures } from "@/lib/engine";

// Expected numbers come from the Python engine (written by a script into the fixture), not from this module.
describe("TypeScript engine matches the Python engine", () => {
  it.each(fixture.valuations.map((item, index) => [index, item] as const))("valuation case %i", (_index, item) => {
    const model = modelFromOutputs(item.outputs as Record<string, unknown> as Record<string, never>, item.deckOil, item.deckGas);
    const flows = cashFlow(model);
    expect(presentValue(flows.net, 0.1)).toBeCloseTo(item.expected.pv10, 2);
    expect(presentValue(flows.pdpNet, 0.1)).toBeCloseTo(item.expected.pdp_pv10, 2);
    const offer = solveOffer(model, flows);
    expect(offer.binding).toBe(item.expected.binding);
    expect(offer.recommended).toBeCloseTo(item.expected.offer, 2);
    expect(offer.walkAway).toBeCloseTo(item.expected.walk_away, 2);
  });

  it.each(fixture.scores.map((item, index) => [index, item] as const))("score case %i", (_index, item) => {
    const result = scoreOpportunity(item.features as ScoreFeatures, fixture.criteria as unknown as EngineCriteria);
    expect(result.score).toBe(item.expected.score);
    expect(result.status).toBe(item.expected.status);
    expect(result.components).toEqual(item.expected.components);
  });
});
