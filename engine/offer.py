"""Offer solver: the price that earns the target IRR, capped by PDP value and months of income, never above walk-away.

Because IRR is defined with the same discounting as PV, the price that earns exactly a target IRR equals the PV of
the cash flows at that rate. That makes the solver exact instead of iterative.
"""

from __future__ import annotations

from dataclasses import dataclass

from engine.decline import FloatArray
from engine.valuation import irr, moic, payout_months, present_value


@dataclass(frozen=True)
class OfferTerms:
    target_irr: float
    min_irr: float
    max_pdp_pv10_multiple: float
    max_cash_flow_months: float
    band: float


@dataclass(frozen=True)
class Offer:
    recommended: float
    low: float
    high: float
    walk_away: float
    binding: str  # which rule set the recommended price
    irr: float | None
    moic: float
    payout_months: int | None
    npv10_at_offer: float


def solve_offer(flows: FloatArray, pdp_pv10: float, current_monthly_income: float, terms: OfferTerms) -> Offer:
    walk_away = max(present_value(flows, terms.min_irr), 0.0)
    candidates = {
        "target_irr": max(present_value(flows, terms.target_irr), 0.0),
        "pdp_pv10_cap": max(pdp_pv10 * terms.max_pdp_pv10_multiple, 0.0),
        "income_months_cap": max(current_monthly_income * terms.max_cash_flow_months, 0.0),
        "walk_away": walk_away,
    }
    binding, recommended = min(candidates.items(), key=lambda item: item[1])
    low = recommended * (1.0 - terms.band)
    high = min(recommended * (1.0 + terms.band), walk_away)
    return Offer(
        recommended=recommended,
        low=low,
        high=max(high, recommended),
        walk_away=walk_away,
        binding=binding,
        irr=irr(recommended, flows) if recommended > 0 else None,
        moic=moic(flows, recommended),
        payout_months=payout_months(flows, recommended) if recommended > 0 else None,
        npv10_at_offer=present_value(flows, 0.10) - recommended,
    )
