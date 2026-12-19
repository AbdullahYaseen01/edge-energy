"""Opportunity scoring: 0-100 from five weighted, explainable components, plus hard filters and a status.

Each component is 0-100 and built from named factors, so the desk can show the breakdown and the top positive and
negative reasons in plain English. Weights and hard filters come from the Investment Criteria (versioned per org).
The feature vector is returned so it can be logged to scoring_training_events for a learned model later.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any

COMPONENTS = ("economics", "seller", "momentum", "confidence", "feasibility")

DEFAULT_WEIGHTS = {"economics": 35.0, "seller": 20.0, "momentum": 15.0, "confidence": 20.0, "feasibility": 10.0}

DEFAULT_CRITERIA: dict[str, Any] = {
    "weights": DEFAULT_WEIGHTS,
    "basins": ["haynesville", "permian", "eagle-ford", "barnett"],
    "counties": [],
    "asset_types": ["mineral", "royalty", "orri"],
    "min_value": 10_000,
    "max_value": 5_000_000,
    "min_irr": 0.12,
    "max_payout_months": 84,
    "max_evidence_age_days": 183,
    "qualified_score": 70,
    "watchlist_score": 55,
    "required_signals": [],
}


def _clamp(value: float, low: float = 0.0, high: float = 100.0) -> float:
    return max(low, min(high, value))


def _scale(value: float, worst: float, best: float) -> float:
    """Linear 0-100 between worst and best (works when best < worst too)."""
    if best == worst:
        return 100.0 if value == best else 0.0
    return _clamp((value - worst) / (best - worst) * 100.0)


@dataclass(frozen=True)
class Features:
    irr: float | None
    value: float
    offer: float
    payout_months: int | None
    pdp_share: float  # PDP PV10 / total PV10
    signals: list[str]
    nearby_permits: int  # permits within the lease area / county window
    operator_recent_permits: int
    type_curve_quality: float  # 0-1, from fit R² and blend weight
    ownership_verified: float  # 0-1 share of interest verified by title work (0 until Week 3 data exists)
    fit_quality: float | None  # 0-1 from forecast error (see engine.decline.FitResult.quality)
    evidence_age_days: int
    document_count: int
    owners_to_contact: int
    title_conflicts: int
    contact_available: bool
    basin: str | None
    county_fips: str | None
    asset_type: str
    reference_interest: bool  # valued for the reference position, no recorded owner yet
    seller_known: bool = True  # False until title work finds the owner: seller likelihood is then not scored

    def as_dict(self) -> dict[str, Any]:
        return dict(self.__dict__)


@dataclass
class Factor:
    component: str
    text: str
    impact: float  # signed points contributed relative to a neutral 50


@dataclass
class Score:
    score: int
    components: dict[str, float]
    status: str  # qualified | watchlist | needs_review | disqualified
    reason: str
    positives: list[str] = field(default_factory=list)
    negatives: list[str] = field(default_factory=list)
    filters_failed: list[str] = field(default_factory=list)


SIGNAL_WEIGHT = {
    "inherited_recently": 30,
    "inherited": 30,
    "fragmented_interest": 20,
    "fragmented": 20,
    "absentee_owner": 20,
    "out-of-state": 15,
    "estate": 25,
    "trust": 15,
    "unclaimed_funds": 25,
    "unclaimed": 25,
    "held_by_decedent": 30,
    "probate": 30,
    "long_term_holding": 15,
}


def _component_scores(f: Features) -> tuple[dict[str, float], list[Factor]]:
    factors: list[Factor] = []

    irr = f.irr if f.irr is not None else 0.0
    irr_pts = _scale(irr, 0.08, 0.30)
    spread = (f.value - f.offer) / f.value if f.value > 0 else 0.0
    spread_pts = _scale(spread, 0.0, 0.35)
    payout_pts = _scale(float(f.payout_months or 240), 120.0, 36.0)
    pdp_pts = _scale(f.pdp_share, 0.3, 1.0)
    economics = 0.40 * irr_pts + 0.20 * spread_pts + 0.25 * payout_pts + 0.15 * pdp_pts
    factors.append(Factor("economics", f"{irr * 100:.1f}% IRR at the recommended offer", (irr_pts - 50) * 0.40))
    factors.append(Factor("economics", f"payout in {f.payout_months or 'over 240'} months", (payout_pts - 50) * 0.25))
    factors.append(Factor("economics", f"{f.pdp_share * 100:.0f}% of value from producing wells", (pdp_pts - 50) * 0.15))

    seller = _clamp(sum(SIGNAL_WEIGHT.get(signal, 10) for signal in set(f.signals)))
    if not f.seller_known:
        factors.append(Factor("seller", "seller likelihood not scored until title work identifies the owner", 0.0))
    elif f.signals:
        factors.append(Factor("seller", "seller signals: " + ", ".join(sorted(set(f.signals))).replace("_", " "), seller - 50))
    else:
        factors.append(Factor("seller", "no seller signals on file yet", -25.0))

    permit_pts = _scale(float(f.nearby_permits), 0.0, 6.0)
    operator_pts = _scale(float(f.operator_recent_permits), 0.0, 20.0)
    curve_pts = _clamp(f.type_curve_quality * 100.0)
    momentum = 0.45 * permit_pts + 0.30 * operator_pts + 0.25 * curve_pts
    if f.nearby_permits:
        factors.append(Factor("momentum", f"{f.nearby_permits} new permit(s) on or near the lease", (permit_pts - 50) * 0.45))
    else:
        factors.append(Factor("momentum", "no recent permits on the lease", -22.0))

    fit_pts = _clamp((f.fit_quality or 0.0) * 100.0)
    fresh_pts = 100.0 if f.evidence_age_days <= 183 else _scale(float(f.evidence_age_days), 365.0, 183.0)
    doc_pts = _scale(float(f.document_count), 0.0, 3.0)
    verify_pts = _clamp(f.ownership_verified * 100.0)
    if f.reference_interest:  # noqa: SIM108 - two weightings read better as branches
        # No recorded owner yet: verification and document coverage are unknown, not failures. Score what exists.
        confidence = 0.55 * fit_pts + 0.45 * fresh_pts
    else:
        confidence = 0.30 * verify_pts + 0.30 * fit_pts + 0.25 * fresh_pts + 0.15 * doc_pts
    factors.append(Factor("confidence", f"forecast fit quality {(f.fit_quality or 0) * 100:.0f}%", (fit_pts - 50) * 0.30))
    factors.append(Factor("confidence", f"latest evidence {f.evidence_age_days} days old", (fresh_pts - 50) * 0.25))
    if f.reference_interest:
        factors.append(Factor("confidence", "ownership not yet traced from deeds (reference interest)", -15.0))

    owners_pts = _scale(float(max(f.owners_to_contact, 1)), 10.0, 1.0)
    conflict_pts = 100.0 if f.title_conflicts == 0 else _scale(float(f.title_conflicts), 3.0, 0.0)
    contact_pts = 100.0 if f.contact_available else 40.0
    feasibility = 0.40 * owners_pts + 0.35 * conflict_pts + 0.25 * contact_pts
    if f.title_conflicts:
        factors.append(Factor("feasibility", f"{f.title_conflicts} open title conflict(s)", -(100 - conflict_pts) * 0.35))

    components = {"economics": economics, "seller": seller, "momentum": momentum, "confidence": confidence, "feasibility": feasibility}
    return {key: round(value, 1) for key, value in components.items()}, factors


def hard_filters(f: Features, criteria: dict[str, Any]) -> list[str]:
    failed = []
    if criteria.get("basins") and f.basin not in criteria["basins"]:
        failed.append(f"basin {f.basin or 'unknown'} is outside the buy box")
    if criteria.get("counties") and f.county_fips not in criteria["counties"]:
        failed.append("county is outside the buy box")
    if criteria.get("asset_types") and f.asset_type not in criteria["asset_types"]:
        failed.append(f"asset type {f.asset_type} is excluded")
    if f.value < float(criteria.get("min_value", 0)):
        failed.append(f"value ${f.value:,.0f} is below the ${float(criteria['min_value']):,.0f} minimum")
    if f.value > float(criteria.get("max_value", float("inf"))):
        failed.append(f"value ${f.value:,.0f} is above the ${float(criteria['max_value']):,.0f} maximum")
    if (f.irr or 0.0) < float(criteria.get("min_irr", 0)):
        failed.append(f"IRR {(f.irr or 0) * 100:.1f}% is below the {float(criteria['min_irr']) * 100:.0f}% minimum")
    if (f.payout_months or 10_000) > float(criteria.get("max_payout_months", 10_000)):
        failed.append(f"payout {f.payout_months or 'never'} months exceeds {criteria['max_payout_months']}")
    missing = [signal for signal in criteria.get("required_signals", []) if signal not in f.signals]
    if missing:
        failed.append("missing required signal(s): " + ", ".join(missing))
    return failed


def score(f: Features, criteria: dict[str, Any] | None = None) -> Score:
    crit = {**DEFAULT_CRITERIA, **(criteria or {})}
    weights = {**DEFAULT_WEIGHTS, **crit.get("weights", {})}
    components, factors = _component_scores(f)
    used = [name for name in COMPONENTS if name != "seller" or f.seller_known]
    total_weight = sum(max(weights[name], 0.0) for name in used) or 1.0
    value = sum(components[name] * max(weights[name], 0.0) for name in used) / total_weight
    if not f.seller_known:
        components["seller"] = -1.0  # shown as "not scored"
    total = int(round(_clamp(value)))
    failed = hard_filters(f, crit)
    ranked = sorted(factors, key=lambda item: item.impact)
    negatives = [item.text for item in ranked if item.impact < 0][:3]
    positives = [item.text for item in reversed(ranked) if item.impact > 0][:3]
    if failed:
        status, reason = "disqualified", failed[0]
    elif f.evidence_age_days > int(crit["max_evidence_age_days"]):
        status, reason = "needs_review", f"latest evidence is {f.evidence_age_days} days old (over {crit['max_evidence_age_days']})"
    elif (f.fit_quality or 0.0) < 0.3 and total >= int(crit["watchlist_score"]):
        status, reason = "needs_review", "decline fit is weak; check the production history before acting"
    elif f.value > 0 and f.offer < 0.1 * f.value and total >= int(crit["watchlist_score"]):
        # Recent income far below the forecast usually means a one-month spike or a shut-in lease in the history.
        status, reason = "needs_review", "recent income supports under 10% of the forecast value; check the production history"
    elif total >= int(crit["qualified_score"]):
        status, reason = "qualified", f"score {total} meets the {crit['qualified_score']} bar and passes every filter"
    elif total >= int(crit["watchlist_score"]):
        status, reason = "watchlist", f"score {total} is within reach of the {crit['qualified_score']} bar"
    else:
        status, reason = "disqualified", f"score {total} is below the {crit['watchlist_score']} watchlist bar"
    return Score(total, components, status, reason, positives, negatives, failed)
