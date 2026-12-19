"""Owner cash flow and value: volumes × realized price × NRI − deductions − severance − ad valorem.

Royalty and mineral interests bear no capex or operating cost, so the only cost-side input is the operator's economic
limit, which ends production. Working interests can be added later by charging LOE and capex into `net`.
Discounting: month t (0-based, first forecast month) is discounted (1 + r)^-((t+1)/12) with r an effective annual rate.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import date

import numpy as np

from engine.config import Assumptions
from engine.decline import FloatArray, arps_rate
from engine.forecast import LeaseForecast


@dataclass(frozen=True)
class PriceDeck:
    name: str
    kind: str
    version: int
    start_month: date
    oil: FloatArray  # $/bbl by month from start_month
    gas: FloatArray  # $/mmbtu ≈ $/mcf by month

    def window(self, start: date, months: int) -> tuple[FloatArray, FloatArray]:
        """Prices for `months` months from `start`; months past the deck hold its last price flat."""
        offset = (start.year - self.start_month.year) * 12 + (start.month - self.start_month.month)
        index = np.clip(np.arange(offset, offset + months), 0, len(self.oil) - 1)
        return self.oil[index], self.gas[index]


@dataclass(frozen=True)
class TaxRates:
    oil_pct: float
    gas_pct: float
    oil_per_bbl: float
    gas_per_mcf: float
    revenue_pct: float  # ad valorem approximation on owner revenue
    sources: tuple[str, ...]


def tax_rates(assumptions: Assumptions, state: str, on: date, completed: date | None = None) -> TaxRates:
    oil_pct = gas_pct = oil_bbl = gas_mcf = revenue = 0.0
    sources = []
    for rule in assumptions.taxes_for(state, on, completed):
        sources.append(rule.source_url)
        hits_oil = rule.product in ("oil", "all")
        hits_gas = rule.product in ("gas", "all")
        if rule.basis == "pct_of_value":
            oil_pct += rule.rate if hits_oil else 0.0
            gas_pct += rule.rate if hits_gas else 0.0
        elif rule.basis == "usd_per_bbl" and hits_oil:
            oil_bbl += rule.rate
        elif rule.basis == "usd_per_mcf" and hits_gas:
            gas_mcf += rule.rate
        elif rule.basis == "pct_of_revenue_approx":
            revenue += rule.rate
    return TaxRates(oil_pct, gas_pct, oil_bbl, gas_mcf, revenue, tuple(dict.fromkeys(sources)))


@dataclass(frozen=True)
class Volumes:
    pdp_oil: FloatArray
    pdp_gas: FloatArray
    und_oil: FloatArray
    und_gas: FloatArray
    und_wells: float


def forecast_volumes(forecast: LeaseForecast, months: int, assumptions: Assumptions, decline_mult: float = 1.0, delay_extra: int = 0) -> Volumes:
    """Gross (8/8ths) monthly volumes: PDP from the lease curve, undeveloped from the basin new-well curve, risked."""
    # The curve origin is the last reported month, so forecast month m sits (m + lag) months after it.
    t = (np.arange(months, dtype=np.float64) + float(assumptions.section("model")["start_lag_months"])) / 12.0
    days = 30.4375
    pdp = {}
    for product in ("oil", "gas"):
        curve = getattr(forecast, product).curve
        pdp[product] = arps_rate(curve.qi, curve.di * decline_mult, curve.b, curve.dmin, t) * days
    und = {"oil": np.zeros(months), "gas": np.zeros(months)}
    wells = 0.0
    settings = assumptions.section("undeveloped")
    for status, count in forecast.lease.undeveloped.items():
        if count <= 0 or status not in settings or not forecast.new_well:
            continue
        risk = float(settings[status]["risk"])
        delay = int(settings[status]["delay_months"]) + delay_extra
        wells += count * risk
        for product, curve in forecast.new_well.items():
            local = np.arange(months, dtype=np.float64) - delay
            rate = np.where(local >= 0, arps_rate(curve.qi, curve.di * decline_mult, curve.b, curve.dmin, (np.maximum(local, 0) + 0.5) / 12.0), 0.0)
            und[product] = und[product] + rate * days * count * risk
    return Volumes(pdp["oil"], pdp["gas"], und["oil"], und["gas"], wells)


@dataclass(frozen=True)
class CashFlow:
    oil_bbl: FloatArray  # gross 8/8ths after economic limit and risking
    gas_mcf: FloatArray
    gross_revenue: FloatArray  # owner share before deductions and taxes
    deductions: FloatArray
    taxes: FloatArray
    net: FloatArray  # owner net cash
    pdp_net: FloatArray
    life_months: int


def _economic_mask(revenue_8_8: FloatArray, monthly_cost: float) -> FloatArray:
    """1 until the first month the operator's revenue no longer covers its cost, then 0 for good."""
    if monthly_cost <= 0:
        return np.ones_like(revenue_8_8)
    return np.asarray(np.cumprod(revenue_8_8 > monthly_cost, axis=-1), dtype=np.float64)


def owner_cash(
    oil: FloatArray,
    gas: FloatArray,
    oil_price: FloatArray,
    gas_price: FloatArray,
    nri: float,
    basin: str | None,
    taxes: TaxRates,
    assumptions: Assumptions,
) -> tuple[FloatArray, FloatArray, FloatArray, FloatArray, FloatArray]:
    """Owner gross revenue, deductions, taxes and net for gross volumes. Prices broadcast over leading axes."""
    diff = assumptions.by_basin("differentials", basin)
    ded = assumptions.by_basin("deductions", basin)
    realized_oil = np.maximum(oil_price + float(diff["oil"]), 0.0)
    realized_gas = np.maximum(gas_price + float(diff["gas"]), 0.0)
    sold_gas = gas * float(diff["gas_shrink"])
    oil_value = oil * realized_oil * nri
    gas_value = sold_gas * realized_gas * nri
    gross = oil_value + gas_value
    if ded.get("cost_free"):
        deductions = np.zeros_like(gross)
    else:
        deductions = nri * (oil * float(ded["oil_per_bbl"]) + sold_gas * float(ded["gas_per_mcf"])) + gas_value * float(ded["gas_pct"])
    tax = oil_value * taxes.oil_pct + gas_value * taxes.gas_pct + nri * oil * taxes.oil_per_bbl + nri * sold_gas * taxes.gas_per_mcf + gross * taxes.revenue_pct
    net = gross - deductions - tax
    return gross, deductions, tax, net, realized_oil * oil + realized_gas * sold_gas


def cash_flow(
    volumes: Volumes, oil_price: FloatArray, gas_price: FloatArray, nri: float, forecast: LeaseForecast, taxes: TaxRates, assumptions: Assumptions
) -> CashFlow:
    lease = forecast.lease
    cost = float(assumptions.section("model")["operating_cost_per_well_month"])
    *_, revenue_pdp = owner_cash(volumes.pdp_oil, volumes.pdp_gas, oil_price, gas_price, 1.0, lease.basin, taxes, assumptions)
    pdp_mask = _economic_mask(revenue_pdp, cost * max(lease.producing_wells, 1))
    *_, revenue_und = owner_cash(volumes.und_oil, volumes.und_gas, oil_price, gas_price, 1.0, lease.basin, taxes, assumptions)
    und_mask = _economic_mask(revenue_und, cost * volumes.und_wells) if volumes.und_wells > 0 else np.ones_like(revenue_und)
    oil = volumes.pdp_oil * pdp_mask + volumes.und_oil * und_mask
    gas = volumes.pdp_gas * pdp_mask + volumes.und_gas * und_mask
    gross, deductions, tax, net, _ = owner_cash(oil, gas, oil_price, gas_price, nri, lease.basin, taxes, assumptions)
    *_, pdp_net, _ = owner_cash(volumes.pdp_oil * pdp_mask, volumes.pdp_gas * pdp_mask, oil_price, gas_price, nri, lease.basin, taxes, assumptions)
    alive = np.nonzero(net > 0)[0]
    return CashFlow(oil, gas, gross, deductions, tax, net, pdp_net, int(alive[-1] + 1) if len(alive) else 0)


def discount_factors(months: int, annual_rate: float) -> FloatArray:
    return np.asarray(np.power(1.0 + annual_rate, -(np.arange(months, dtype=np.float64) + 1.0) / 12.0), dtype=np.float64)


def present_value(flows: FloatArray, annual_rate: float) -> float:
    flows = np.asarray(flows, dtype=np.float64)
    return float(flows @ discount_factors(len(flows), annual_rate))


def present_value_batch(flows: FloatArray, annual_rate: float | FloatArray) -> FloatArray:
    """PV of each row of a (runs, months) array; annual_rate may be a scalar or one rate per row."""
    flows = np.atleast_2d(np.asarray(flows, dtype=np.float64))
    rates = np.broadcast_to(np.asarray(annual_rate, dtype=np.float64), (flows.shape[0],))
    exponents = -(np.arange(flows.shape[1], dtype=np.float64) + 1.0) / 12.0
    factors = np.power(1.0 + rates[:, None], exponents[None, :])
    return np.asarray(np.sum(flows * factors, axis=1), dtype=np.float64)


def irr(price: float, flows: FloatArray, low: float = -0.95, high: float = 10.0) -> float | None:
    """Effective annual IRR of paying `price` today for monthly `flows` (bisection; PV is monotone in the rate)."""
    flows = np.asarray(flows, dtype=np.float64)
    if price <= 0 or flows.sum() <= 0:
        return None
    if present_value(flows, low) < price:
        return None
    if present_value(flows, high) > price:
        return high
    for _ in range(100):
        mid = (low + high) / 2.0
        if present_value(flows, mid) > price:
            low = mid
        else:
            high = mid
    return (low + high) / 2.0


def payout_months(flows: FloatArray, price: float) -> int | None:
    reached = np.nonzero(np.cumsum(flows) >= price)[0]
    return int(reached[0] + 1) if len(reached) else None


def moic(flows: FloatArray, price: float) -> float:
    return float(np.sum(flows) / price) if price > 0 else 0.0


def annual_totals(flows: FloatArray) -> list[float]:
    years = int(np.ceil(len(flows) / 12))
    padded = np.zeros(years * 12)
    padded[: len(flows)] = flows
    return [round(float(value), 2) for value in padded.reshape(years, 12).sum(axis=1)]
