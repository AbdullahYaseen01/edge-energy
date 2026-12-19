"""Plain-English "why this deal" text built only from computed numbers, each with a citation.

This is a fixed template, so it cannot state a number the engine did not produce. A language model may later
rephrase it (see VALUATION.md), but must keep every citation; it never supplies a figure.
"""

from __future__ import annotations

from typing import Any

from engine.appraise import Appraisal
from engine.scoring import Score


def _money(value: float) -> str:
    if abs(value) >= 1_000_000:
        return f"${value / 1_000_000:.2f}M"
    if abs(value) >= 1_000:
        return f"${value / 1_000:.1f}K"
    return f"${value:,.0f}"


def why_this_deal(appraisal: Appraisal, result: Score, reference_interest: bool) -> tuple[str, list[dict[str, Any]]]:
    lease = appraisal.forecast.lease
    offer = appraisal.offer
    citations: list[dict[str, Any]] = []

    def cite(text: str, source: str, field: str) -> str:
        citations.append({"n": len(citations) + 1, "text": text, "source": source, "field": field})
        return f"{text} [{len(citations)}]"

    position = f"a {appraisal.nra:g} NRA reference interest" if reference_interest else f"a {appraisal.nri:.6f} NRI interest"
    production = "producing" if lease.months else "undeveloped"
    parts = [
        f"{lease.name} ({lease.key}) is a {production} lease operated by {lease.operator or 'an unreported operator'} "
        f"in {f'{lease.county_name} County' if lease.county_name else 'Texas'}.",
        f"For {position}, "
        + cite(f"PV10 is {_money(appraisal.pv['10'])}", "valuation engine", "pv.10")
        + ", of which "
        + cite(f"{_money(appraisal.pdp_pv10)} comes from producing wells", "valuation engine", "pdp_pv10")
        + ".",
        "The recommended offer is "
        + cite(f"{_money(offer.recommended)}", "offer solver", "offer.recommended")
        + f", set by the {offer.binding.replace('_', ' ')} rule, which earns "
        + cite(f"{(offer.irr or 0) * 100:.1f}% IRR", "offer solver", "offer.irr")
        + (f" and pays back in {offer.payout_months} months" if offer.payout_months else "")
        + ". Never pay more than "
        + cite(f"{_money(offer.walk_away)}", "offer solver", "offer.walk_away")
        + ".",
        "Current owner income is about "
        + cite(f"{_money(appraisal.current_monthly_income)} a month", "Texas RRC production × EIA prices", "current_monthly_income")
        + ", based on the latest reported production month "
        + cite(lease.months[-1][:7], "Texas RRC production", "lease.months[-1]")
        + ".",
    ]
    if appraisal.mc is not None:
        parts.append(
            "Across price and decline uncertainty, "
            + cite(f"{appraisal.mc.prob_target_irr * 100:.0f}% of simulations reach the target IRR", "Monte Carlo", "monte_carlo.prob_target_irr")
            + "."
        )
    if result.positives:
        parts.append("Strengths: " + "; ".join(result.positives) + ".")
    if result.negatives:
        parts.append("Watch: " + "; ".join(result.negatives) + ".")
    return " ".join(parts), citations
