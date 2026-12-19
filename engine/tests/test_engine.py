"""Engine tests. Expected values are hand-calculated or come from numpy-financial, never from the engine itself."""

from __future__ import annotations

from datetime import date

import numpy as np
import numpy_financial as npf
import pytest
from hypothesis import given, settings
from hypothesis import strategies as st

from engine.config import DeclineBounds, default_assumptions
from engine.decline import Arps, arps_rate, fit_arps
from engine.forecast import LeaseInput, fit_lease, forecast_lease
from engine.offer import OfferTerms, solve_offer
from engine.risk import monte_carlo
from engine.scoring import Features, score
from engine.valuation import irr, owner_cash, payout_months, present_value, tax_rates

A = default_assumptions()
WIDE = DeclineBounds(di_min=0.01, di_max=5.0, b_min=0.0, b_max=2.0, dmin=0.0)


def test_hyperbolic_fit_recovers_known_parameters() -> None:
    true = Arps(qi=500.0, di=0.9, b=0.8)
    rates = true.rate((np.arange(36) + 0.5) / 12.0)
    fit = fit_arps(rates, WIDE)
    assert fit is not None and fit.model == "hyperbolic"
    assert fit.curve.qi == pytest.approx(500.0, rel=0.01)
    assert fit.curve.di == pytest.approx(0.9, rel=0.02)
    assert fit.curve.b == pytest.approx(0.8, abs=0.03)


def test_short_history_fits_exponential_through_the_data() -> None:
    # 400 bbl/d declining 30%/yr nominal, four months: closed-form log-linear fit must return Di = 0.30.
    rates = 400.0 * np.exp(-0.30 * (np.arange(4) + 0.5) / 12.0)
    fit = fit_arps(rates, WIDE)
    assert fit is not None and fit.model == "exponential"
    assert fit.curve.di == pytest.approx(0.30, rel=1e-6)
    assert fit.quality == pytest.approx(1.0)


def test_shut_in_month_is_ignored_by_the_fit() -> None:
    rates = 300.0 * np.exp(-0.5 * (np.arange(24) + 0.5) / 12.0)
    rates[10] = 5.0  # workover month
    fit = fit_arps(rates, WIDE)
    assert fit is not None and fit.n_used == 23
    assert fit.curve.di == pytest.approx(0.5, rel=0.05)


def test_modified_hyperbolic_declines_at_dmin_after_the_switch() -> None:
    curve = Arps(qi=100.0, di=1.0, b=1.0, dmin=0.1)
    ts = curve.switch_time()  # (1.0 / 0.1 - 1) / (1 * 1.0) = 9 years
    assert ts == pytest.approx(9.0)
    q = curve.rate(np.array([10.0, 11.0]))
    assert q[1] / q[0] == pytest.approx(np.exp(-0.1))
    # Continuous at the switch.
    assert arps_rate(100.0, 1.0, 1.0, 0.1, ts - 1e-9) == pytest.approx(arps_rate(100.0, 1.0, 1.0, 0.1, ts + 1e-9), rel=1e-6)


def test_present_value_matches_numpy_financial() -> None:
    flows = np.linspace(1000, 400, 60)
    monthly = (1.10) ** (1 / 12) - 1
    expected = npf.npv(monthly, np.concatenate([[0.0], flows]))  # npf discounts the first entry at t=0
    assert present_value(flows, 0.10) == pytest.approx(expected, rel=1e-10)


def test_irr_matches_numpy_financial() -> None:
    flows = np.linspace(1000, 400, 60)
    price = 30_000.0
    monthly = npf.irr(np.concatenate([[-price], flows]))
    assert irr(price, flows) == pytest.approx((1 + monthly) ** 12 - 1, rel=1e-6)


def test_payout_counts_the_month_cash_reaches_the_price() -> None:
    assert payout_months(np.array([100.0, 100.0, 100.0]), 250.0) == 3
    assert payout_months(np.array([100.0, 100.0]), 250.0) is None


def test_owner_oil_cash_hand_calculated_texas() -> None:
    taxes = tax_rates(A, "TX", date(2027, 1, 1))
    gross, deductions, tax, net, _ = owner_cash(np.array([1000.0]), np.array([0.0]), np.array([80.0]), np.array([3.0]), 0.01, "eagle-ford", taxes, A)
    # Realized $79 (−$1 Eagle Ford differential) × 1000 bbl × 1% NRI = $790.
    assert gross[0] == pytest.approx(790.0)
    assert deductions[0] == pytest.approx(0.0)
    # 4.6% severance + $0.00625/bbl cleanup fee on 10 net bbl + 2.5% ad valorem approximation.
    assert tax[0] == pytest.approx(790 * 0.046 + 10 * 0.00625 + 790 * 0.025)
    assert net[0] == pytest.approx(790 - tax[0])


def test_owner_gas_cash_hand_calculated_with_shrink_and_deductions() -> None:
    taxes = tax_rates(A, "TX", date(2027, 1, 1))
    gross, deductions, tax, net, _ = owner_cash(np.array([0.0]), np.array([10_000.0]), np.array([80.0]), np.array([3.0]), 0.01, "eagle-ford", taxes, A)
    sold = 10_000 * 0.92  # Eagle Ford shrink
    value = sold * (3.0 - 0.30) * 0.01
    assert gross[0] == pytest.approx(value)  # $248.40
    assert deductions[0] == pytest.approx(0.01 * sold * 0.35)  # default $0.35/mcf gathering
    assert tax[0] == pytest.approx(value * 0.075 + 0.01 * sold * 0.000667 + value * 0.025)
    assert net[0] == pytest.approx(value - deductions[0] - tax[0])


def test_louisiana_oil_rate_follows_completion_date() -> None:
    assert tax_rates(A, "LA", date(2027, 1, 1)).oil_pct == pytest.approx(0.125)  # unknown date: older rate
    assert tax_rates(A, "LA", date(2027, 1, 1), date(2025, 6, 30)).oil_pct == pytest.approx(0.125)
    assert tax_rates(A, "LA", date(2027, 1, 1), date(2025, 7, 1)).oil_pct == pytest.approx(0.065)


TERMS = OfferTerms(target_irr=0.18, min_irr=0.12, max_pdp_pv10_multiple=10.0, max_cash_flow_months=1000.0, band=0.07)


def test_offer_at_target_irr_earns_exactly_the_target() -> None:
    flows = np.full(120, 1000.0)
    offer = solve_offer(flows, pdp_pv10=1e9, current_monthly_income=1000.0, terms=TERMS)
    assert offer.binding == "target_irr"
    assert offer.recommended == pytest.approx(present_value(flows, 0.18))
    assert offer.irr == pytest.approx(0.18, abs=1e-6)
    assert offer.walk_away == pytest.approx(present_value(flows, 0.12))
    assert offer.low < offer.recommended <= offer.high <= offer.walk_away


def test_offer_cap_on_months_of_income_binds() -> None:
    flows = np.full(120, 1000.0)
    terms = OfferTerms(0.18, 0.12, 10.0, 24.0, 0.07)
    offer = solve_offer(flows, pdp_pv10=1e9, current_monthly_income=1000.0, terms=terms)
    assert offer.binding == "income_months_cap"
    assert offer.recommended == pytest.approx(24_000.0)
    assert (offer.irr or 0) > 0.18


@settings(max_examples=60, deadline=None)
@given(
    st.lists(st.floats(min_value=0, max_value=1e5, allow_nan=False), min_size=1, max_size=240),
    st.floats(min_value=0.0, max_value=0.5),
    st.floats(min_value=0.01, max_value=0.5),
)
def test_higher_discount_rate_never_raises_pv(flows: list[float], low: float, step: float) -> None:
    array = np.array(flows)
    assert present_value(array, low + step) <= present_value(array, low) + 1e-6


@settings(max_examples=60, deadline=None)
@given(st.floats(min_value=0.02, max_value=1.5), st.integers(min_value=12, max_value=240))
def test_paying_pv_at_a_rate_earns_that_rate(rate: float, months: int) -> None:
    flows = np.full(months, 500.0)
    assert irr(present_value(flows, rate), flows) == pytest.approx(rate, abs=1e-6)


def _lease() -> LeaseInput:
    oil = 3000 * np.exp(-0.4 * (np.arange(4) + 0.5) / 12.0)
    return LeaseInput(
        lease_id="L1",
        key="TX-08-1",
        name="Test 1",
        state="TX",
        basin="permian",
        county_fips="48317",
        county_name="Martin",
        operator_id=None,
        operator="Op",
        months=["2026-06-01", "2026-07-01", "2026-08-01", "2026-09-01"],
        oil=oil,
        gas=oil * 2,
        producing_wells=2,
        undeveloped={},
    )


def test_monte_carlo_is_deterministic_for_the_same_inputs() -> None:
    lease = _lease()
    forecast = forecast_lease(lease, fit_lease(lease, A), {}, {}, A)
    taxes = tax_rates(A, "TX", date(2026, 10, 1))
    oil, gas = np.full(360, 75.0), np.full(360, 3.0)
    first = monte_carlo(forecast, oil, gas, 0.002, taxes, A, offer=10_000, target_irr=0.18)
    second = monte_carlo(forecast, oil, gas, 0.002, taxes, A, offer=10_000, target_irr=0.18)
    assert first.p50 == second.p50
    assert first.p90 <= first.p50 <= first.p10


def _features(**overrides: object) -> Features:
    base = dict(
        irr=0.25,
        value=100_000.0,
        offer=70_000.0,
        payout_months=40,
        pdp_share=1.0,
        signals=["probate"],
        nearby_permits=3,
        operator_recent_permits=10,
        type_curve_quality=0.8,
        ownership_verified=1.0,
        fit_quality=0.9,
        evidence_age_days=60,
        document_count=3,
        owners_to_contact=1,
        title_conflicts=0,
        contact_available=True,
        basin="permian",
        county_fips="48317",
        asset_type="mineral",
        reference_interest=False,
    )
    base.update(overrides)
    return Features(**base)  # type: ignore[arg-type]


def test_score_hand_calculated_components() -> None:
    result = score(_features())
    # IRR 25% → (0.25−0.08)/0.22 = 77.27; spread 30% → 85.71; payout 40 mo → (120−40)/84 = 95.24; PDP 100% → 100.
    assert result.components["economics"] == pytest.approx(0.40 * 77.27 + 0.20 * 85.71 + 0.25 * 95.24 + 0.15 * 100, abs=0.1)
    assert result.components["seller"] == 30.0  # probate
    assert result.status in {"qualified", "watchlist"}


def test_hard_filter_failure_disqualifies_with_the_reason() -> None:
    result = score(_features(value=5_000.0, offer=3_000.0))
    assert result.status == "disqualified"
    assert "below the $10,000 minimum" in result.reason


def test_offer_far_below_value_goes_to_review_not_qualified() -> None:
    # A one-month spike then zero: the income cap sets a tiny offer against a large forecast value.
    result = score(_features(value=100_000.0, offer=9_000.0))
    assert result.status == "needs_review"
    assert "under 10%" in result.reason
    assert score(_features(value=100_000.0, offer=11_000.0)).status != "needs_review"


def test_unknown_seller_is_excluded_not_scored_as_zero() -> None:
    known_none = score(_features(signals=[], seller_known=True))
    unknown = score(_features(signals=[], seller_known=False))
    assert unknown.score > known_none.score
    assert unknown.components["seller"] == -1.0
