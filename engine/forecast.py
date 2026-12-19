"""Lease forecasts: robust Arps fits blended with county/basin type curves, plus undeveloped locations.

Texas reports production by lease, so a lease is the forecasting unit. Its decline is restated "from today" (the last
reported month), and short histories lean on the type curve: blend weight = usable months / blend_full_months.
"""

from __future__ import annotations

from collections import defaultdict
from collections.abc import Iterable, Sequence
from dataclasses import dataclass, field

import numpy as np

from engine import DAYS_PER_MONTH
from engine.config import Assumptions
from engine.decline import HYPERBOLIC_MIN_MONTHS, Arps, FitResult, FloatArray, fit_arps, from_today

PRODUCTS = ("oil", "gas")
MIN_CURVE_SAMPLES = 25


@dataclass
class LeaseInput:
    lease_id: str
    key: str  # entity key in production_monthly, e.g. "TX-08-12345"
    name: str
    state: str
    basin: str | None
    county_fips: str | None
    county_name: str | None
    operator_id: str | None
    operator: str | None
    months: list[str]  # ISO first-of-month dates, ascending
    oil: FloatArray  # monthly bbl, aligned with months
    gas: FloatArray  # monthly mcf
    producing_wells: int
    undeveloped: dict[str, int] = field(default_factory=dict)  # permitted / duc / drilling well counts
    lat: float | None = None
    lng: float | None = None
    last_completion: str | None = None
    nearest_permit_miles: float | None = None
    operator_recent_permits: int = 0


@dataclass(frozen=True)
class TypeCurve:
    key: str
    product: str
    percentile: str
    qi_per_well: float  # today's daily rate per producing well
    di: float  # today's instantaneous nominal annual decline
    b: float
    sample_size: int


@dataclass(frozen=True)
class ProductForecast:
    product: str
    model: str
    curve: Arps  # origin = last reported month
    blend_weight: float
    r2: float | None
    mape: float | None
    n_months: int
    type_curve_key: str | None


@dataclass(frozen=True)
class LeaseForecast:
    lease: LeaseInput
    oil: ProductForecast
    gas: ProductForecast
    new_well: dict[str, Arps]  # per-well curve for undeveloped locations, by product


def daily_rates(monthly: FloatArray) -> FloatArray:
    return np.asarray(monthly, dtype=np.float64) / DAYS_PER_MONTH


def fit_lease(lease: LeaseInput, assumptions: Assumptions) -> dict[str, FitResult | None]:
    bounds = assumptions.decline_bounds(lease.basin)
    return {product: fit_arps(daily_rates(getattr(lease, product)), bounds) for product in PRODUCTS}


def _percentile_curve(key: str, product: str, rows: Sequence[tuple[float, float, float]], fallback: dict[str, float]) -> dict[str, TypeCurve]:
    """P10 (optimistic: high rate, low decline), P50, P90 (pessimistic) from (rate_per_well, decline, b) samples."""
    rates = np.array([row[0] for row in rows])
    declines = np.array([row[1] for row in rows])
    bs = np.array([row[2] for row in rows])
    b50 = float(np.median(bs)) if len(bs) else fallback["b"]
    out = {}
    for name, rate_pct, decline_pct in (("P10", 90, 10), ("P50", 50, 50), ("P90", 10, 90)):
        out[name] = TypeCurve(
            key=key,
            product=product,
            percentile=name,
            qi_per_well=float(np.percentile(rates, rate_pct)) if len(rates) else 0.0,
            di=float(np.percentile(declines, decline_pct)) if len(declines) else fallback["di"],
            b=b50,
            sample_size=len(rows),
        )
    return out


def build_type_curves(
    leases: Iterable[LeaseInput], fits: dict[str, dict[str, FitResult | None]], assumptions: Assumptions
) -> dict[tuple[str, str], dict[str, TypeCurve]]:
    """Type curves keyed (curve_key, product): per county when it has enough fitted leases, and per basin.

    Normalization is per producing well: lateral lengths are not on file for most Texas leases, so rates cannot be
    normalized per 1,000 ft of lateral yet. Keys: "basin:<slug>" and "county:<fips>".
    """
    fallback = assumptions.section("fallback_decline")
    samples: dict[tuple[str, str], list[tuple[float, float, float]]] = defaultdict(list)
    for lease in leases:
        fit_by_product = fits.get(lease.lease_id, {})
        for product in PRODUCTS:
            fit = fit_by_product.get(product)
            if fit is None or fit.quality < 0.5 or lease.producing_wells <= 0:
                continue
            row = (fit.current_rate / lease.producing_wells, fit.current_decline, fit.curve.b)
            if lease.basin:
                samples[(f"basin:{lease.basin}", product)].append(row)
            if lease.county_fips:
                samples[(f"county:{lease.county_fips}", product)].append(row)
    curves = {}
    for (key, product), rows in samples.items():
        if len(rows) >= MIN_CURVE_SAMPLES:
            curves[(key, product)] = _percentile_curve(key, product, rows, fallback)
    return curves


def build_new_well_curves(leases: Iterable[LeaseInput], fits: dict[str, dict[str, FitResult | None]], assumptions: Assumptions) -> dict[tuple[str, str], Arps]:
    """Per-basin curve for a new location: single-well leases still declining fast (>= 40%/yr) are recent wells.

    Their current rate is below a true initial rate, so this proxy is conservative; replace with completion IP data
    once completions are ingested.
    """
    rows: dict[tuple[str, str], list[tuple[float, float, float]]] = defaultdict(list)
    for lease in leases:
        if lease.producing_wells != 1 or not lease.basin:
            continue
        for product in PRODUCTS:
            fit = fits.get(lease.lease_id, {}).get(product)
            if fit is not None and fit.quality >= 0.6 and fit.current_decline >= 0.4:
                rows[(lease.basin, product)].append((fit.current_rate, fit.current_decline, fit.curve.b))
    out = {}
    for (basin, product), items in rows.items():
        if len(items) < 10:
            continue
        dmin = assumptions.decline_bounds(basin).dmin
        out[(basin, product)] = Arps(
            qi=float(np.percentile([item[0] for item in items], 50)),
            di=float(np.median([item[1] for item in items])),
            b=float(np.median([item[2] for item in items])),
            dmin=dmin,
        )
    return out


def pick_type_curve(curves: dict[tuple[str, str], dict[str, TypeCurve]], lease: LeaseInput, product: str) -> TypeCurve | None:
    for key in (f"county:{lease.county_fips}", f"basin:{lease.basin}"):
        found = curves.get((key, product))
        if found:
            return found["P50"]
    return None


def recent_rate(monthly: FloatArray) -> float:
    """Mean daily rate of the last three positive months."""
    positive = [value for value in np.asarray(monthly, dtype=np.float64) if value > 0][-3:]
    return float(np.mean(positive)) / DAYS_PER_MONTH if positive else 0.0


def forecast_product(lease: LeaseInput, product: str, fit: FitResult | None, curve: TypeCurve | None, assumptions: Assumptions) -> ProductForecast:
    model_cfg = assumptions.section("model")
    bounds = assumptions.decline_bounds(lease.basin)
    fallback = assumptions.section("fallback_decline")
    monthly = getattr(lease, product)
    tc_di = curve.di if curve else float(fallback["di"])
    tc_b = curve.b if curve else float(fallback["b"])
    if fit is None or fit.n_used < int(model_cfg["min_history_months"]):
        weight = 0.0
    else:
        weight = min(1.0, fit.n_used / float(model_cfg["blend_full_months"])) * (0.5 + 0.5 * fit.quality)
    fit_di = min(max(fit.current_decline, bounds.di_min), bounds.di_max) if fit else tc_di
    di = weight * fit_di + (1.0 - weight) * tc_di
    # A short history fits only an exponential, so its b-factor says nothing; borrow the type curve's.
    fit_b = fit.curve.b if (fit is not None and fit.n_used >= HYPERBOLIC_MIN_MONTHS) else tc_b
    b = weight * fit_b + (1.0 - weight) * tc_b
    rate_now = fit.current_rate if (fit is not None and fit.quality >= 0.5) else recent_rate(monthly)
    if weight >= 0.999:
        model = fit.model if fit else "type_curve"
    elif weight <= 0.0:
        model = "type_curve"
    else:
        model = "blend"
    return ProductForecast(
        product=product,
        model=model,
        curve=from_today(rate_now, di, b, bounds.dmin),
        blend_weight=round(weight, 4),
        r2=None if fit is None else round(fit.r2, 4),
        mape=None if fit is None else round(fit.mape, 4),
        n_months=0 if fit is None else fit.n_used,
        type_curve_key=curve.key if curve else None,
    )


def forecast_lease(
    lease: LeaseInput,
    fits: dict[str, FitResult | None],
    curves: dict[tuple[str, str], dict[str, TypeCurve]],
    new_wells: dict[tuple[str, str], Arps],
    assumptions: Assumptions,
) -> LeaseForecast:
    by_product = {product: forecast_product(lease, product, fits.get(product), pick_type_curve(curves, lease, product), assumptions) for product in PRODUCTS}
    new_well = {product: new_wells[(lease.basin or "", product)] for product in PRODUCTS if (lease.basin or "", product) in new_wells}
    return LeaseForecast(lease=lease, oil=by_product["oil"], gas=by_product["gas"], new_well=new_well)
