"""Sensitivity grids and a vectorized Monte Carlo over price, decline and undeveloped timing.

The Monte Carlo uses a fixed seed from assumptions, so the same inputs always give the same P10/P50/P90.
P10 here is the optimistic case (exceeded by 10% of runs), matching reserve-reporting convention.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any

import numpy as np

from engine.config import Assumptions
from engine.decline import FloatArray, arps_rate
from engine.forecast import LeaseForecast
from engine.valuation import TaxRates, _economic_mask, cash_flow, forecast_volumes, owner_cash, present_value, present_value_batch


def price_discount_grid(forecast: LeaseForecast, oil: FloatArray, gas: FloatArray, nri: float, taxes: TaxRates, assumptions: Assumptions) -> dict[str, Any]:
    cfg = assumptions.section("risk")
    months = len(oil)
    volumes = forecast_volumes(forecast, months, assumptions)
    rows = []
    for mult in cfg["price_multipliers"]:
        flows = cash_flow(volumes, oil * mult, gas * mult, nri, forecast, taxes, assumptions).net
        rows.append([round(present_value(flows, rate), 2) for rate in cfg["discount_rates"]])
    return {"price_multipliers": cfg["price_multipliers"], "discount_rates": cfg["discount_rates"], "pv": rows}


def decline_grid(forecast: LeaseForecast, oil: FloatArray, gas: FloatArray, nri: float, taxes: TaxRates, assumptions: Assumptions) -> dict[str, Any]:
    cfg = assumptions.section("risk")
    months = len(oil)
    values = []
    for mult in cfg["decline_multipliers"]:
        volumes = forecast_volumes(forecast, months, assumptions, decline_mult=mult)
        values.append(round(present_value(cash_flow(volumes, oil, gas, nri, forecast, taxes, assumptions).net, 0.10), 2))
    return {"decline_multipliers": cfg["decline_multipliers"], "pv10": values}


@dataclass(frozen=True)
class MonteCarlo:
    runs: int
    p10: float
    p50: float
    p90: float
    mean: float
    prob_target_irr: float
    histogram: dict[str, list[float]]


def monte_carlo(
    forecast: LeaseForecast, oil: FloatArray, gas: FloatArray, nri: float, taxes: TaxRates, assumptions: Assumptions, offer: float, target_irr: float
) -> MonteCarlo:
    cfg = assumptions.section("risk")
    runs = int(cfg["monte_carlo_runs"])
    rng = np.random.default_rng(int(cfg["seed"]))
    months = len(oil)
    rho = float(cfg["price_correlation"])
    z1 = rng.standard_normal(runs)
    z2 = rho * z1 + np.sqrt(1 - rho**2) * rng.standard_normal(runs)
    s_oil, s_gas, s_dec = float(cfg["oil_price_sigma"]), float(cfg["gas_price_sigma"]), float(cfg["decline_sigma"])
    oil_mult = np.exp(s_oil * z1 - s_oil**2 / 2)  # lognormal with mean 1
    gas_mult = np.exp(s_gas * z2 - s_gas**2 / 2)
    dec_mult = np.exp(s_dec * rng.standard_normal(runs) - s_dec**2 / 2)
    delay = rng.integers(0, int(cfg["undeveloped_delay_max_months"]) + 1, runs)

    lag = float(assumptions.section("model")["start_lag_months"])
    t = (np.arange(months, dtype=np.float64) + lag)[None, :] / 12.0
    days = 30.4375
    pdp = {}
    for product in ("oil", "gas"):
        curve = getattr(forecast, product).curve
        pdp[product] = arps_rate(curve.qi, curve.di * dec_mult[:, None], curve.b, curve.dmin, t) * days
    und = {"oil": np.zeros((runs, months)), "gas": np.zeros((runs, months))}
    und_wells = 0.0
    settings = assumptions.section("undeveloped")
    index = np.arange(months, dtype=np.float64)[None, :]
    for status, count in forecast.lease.undeveloped.items():
        if count <= 0 or status not in settings or not forecast.new_well:
            continue
        risk = float(settings[status]["risk"])
        local = index - (int(settings[status]["delay_months"]) + delay[:, None])
        und_wells += count * risk
        for product, curve in forecast.new_well.items():
            rate = arps_rate(curve.qi, curve.di * dec_mult[:, None], curve.b, curve.dmin, (np.maximum(local, 0) + 0.5) / 12.0)
            und[product] = und[product] + np.where(local >= 0, rate, 0.0) * days * count * risk

    oil_price = oil[None, :] * oil_mult[:, None]
    gas_price = gas[None, :] * gas_mult[:, None]
    cost = float(assumptions.section("model")["operating_cost_per_well_month"])
    basin = forecast.lease.basin
    *_, rev_pdp = owner_cash(pdp["oil"], pdp["gas"], oil_price, gas_price, 1.0, basin, taxes, assumptions)
    pdp_mask = _economic_mask(rev_pdp, cost * max(forecast.lease.producing_wells, 1))
    if und_wells > 0:
        *_, rev_und = owner_cash(und["oil"], und["gas"], oil_price, gas_price, 1.0, basin, taxes, assumptions)
        und_mask = _economic_mask(rev_und, cost * und_wells)
    else:
        und_mask = np.ones_like(pdp_mask)
    *_, net, _ = owner_cash(
        pdp["oil"] * pdp_mask + und["oil"] * und_mask, pdp["gas"] * pdp_mask + und["gas"] * und_mask, oil_price, gas_price, nri, basin, taxes, assumptions
    )
    pv10 = present_value_batch(net, 0.10)
    at_target = present_value_batch(net, target_irr)
    counts, edges = np.histogram(pv10, bins=20)
    return MonteCarlo(
        runs=runs,
        p10=float(np.percentile(pv10, 90)),
        p50=float(np.percentile(pv10, 50)),
        p90=float(np.percentile(pv10, 10)),
        mean=float(pv10.mean()),
        prob_target_irr=float(np.mean(at_target >= offer)) if offer > 0 else 0.0,
        histogram={"edges": [round(float(edge), 2) for edge in edges], "counts": [float(count) for count in counts]},
    )
