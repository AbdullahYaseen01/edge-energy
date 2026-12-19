"""One lease (or owner interest) end to end: forecast → cash flow → value → offer → risk, with an inputs hash."""

from __future__ import annotations

import hashlib
import json
from dataclasses import asdict, dataclass
from datetime import date
from typing import Any

import numpy as np

from engine import ENGINE_VERSION
from engine.config import Assumptions
from engine.decline import FloatArray
from engine.forecast import LeaseForecast
from engine.offer import Offer, OfferTerms, solve_offer
from engine.risk import MonteCarlo, decline_grid, monte_carlo, price_discount_grid
from engine.valuation import CashFlow, PriceDeck, TaxRates, annual_totals, cash_flow, forecast_volumes, owner_cash, present_value, tax_rates

PV_RATES = (0.08, 0.10, 0.12, 0.15, 0.20)


@dataclass(frozen=True)
class Appraisal:
    forecast: LeaseForecast
    nri: float
    nra: float
    unit_acres: float
    start_month: date
    deck: PriceDeck
    taxes: TaxRates
    flows: CashFlow
    pv: dict[str, float]
    pdp_pv10: float
    undeveloped_pv10: float
    current_monthly_income: float
    ltm_income: float
    ltm_months: int
    offer: Offer
    remaining: dict[str, float]
    grid: dict[str, Any] | None
    decline: dict[str, Any] | None
    mc: MonteCarlo | None
    inputs_hash: str
    terms: dict[str, Any]

    def outputs(self) -> dict[str, Any]:
        """JSON stored on the valuation row: every number the desk shows, so it can be reproduced and audited."""
        f = self.forecast
        return {
            "engine_version": ENGINE_VERSION,
            "start_month": self.start_month.isoformat(),
            "life_months": self.flows.life_months,
            "nri": self.nri,
            "nra": self.nra,
            "unit_acres": self.unit_acres,
            "deck": {
                "name": self.deck.name,
                "kind": self.deck.kind,
                "version": self.deck.version,
                "oil_first": float(self.deck.oil[0]),
                "gas_first": float(self.deck.gas[0]),
            },
            "taxes": asdict(self.taxes),
            "forecast": {
                product: {
                    "model": getattr(f, product).model,
                    "qi": getattr(f, product).curve.qi,
                    "di": getattr(f, product).curve.di,
                    "b": getattr(f, product).curve.b,
                    "dmin": getattr(f, product).curve.dmin,
                    "blend_weight": getattr(f, product).blend_weight,
                    "r2": getattr(f, product).r2,
                    "mape": getattr(f, product).mape,
                    "n_months": getattr(f, product).n_months,
                    "type_curve_key": getattr(f, product).type_curve_key,
                }
                for product in ("oil", "gas")
            },
            "new_well": {product: asdict(curve) for product, curve in f.new_well.items()},
            "undeveloped": f.lease.undeveloped,
            "pv": self.pv,
            "pdp_pv10": self.pdp_pv10,
            "undeveloped_pv10": self.undeveloped_pv10,
            "current_monthly_income": self.current_monthly_income,
            "ltm_income": self.ltm_income,
            "ltm_months": self.ltm_months,
            "offer": asdict(self.offer),
            "remaining": self.remaining,
            "annual_net_cash": annual_totals(self.flows.net),
            "sensitivity": {"price_discount": self.grid, "decline": self.decline},
            "monte_carlo": None if self.mc is None else asdict(self.mc),
            "terms": self.terms,
        }


def inputs_hash(forecast: LeaseForecast, nri: float, deck: PriceDeck, assumptions: Assumptions, target_irr: float, min_irr: float) -> str:
    lease = forecast.lease
    payload = {
        "engine": ENGINE_VERSION,
        "lease": lease.key,
        "months": lease.months,
        "oil": [round(float(value), 3) for value in lease.oil],
        "gas": [round(float(value), 3) for value in lease.gas],
        "wells": lease.producing_wells,
        "undeveloped": lease.undeveloped,
        "nri": round(nri, 10),
        "deck": [deck.name, deck.version],
        "assumptions": assumptions.digest(),
        "targets": [target_irr, min_irr],
    }
    return hashlib.sha256(json.dumps(payload, sort_keys=True).encode()).hexdigest()[:24]


def historical_income(forecast: LeaseForecast, nri: float, prices: dict[str, tuple[float, float]], taxes: TaxRates, assumptions: Assumptions) -> list[float]:
    """Owner net cash for each reported month at that month's average WTI and Henry Hub."""
    lease = forecast.lease
    out = []
    for index, month in enumerate(lease.months):
        if month not in prices:
            continue
        wti, hh = prices[month]
        *_, net, _ = owner_cash(
            lease.oil[index : index + 1], lease.gas[index : index + 1], np.array([wti]), np.array([hh]), nri, lease.basin, taxes, assumptions
        )
        out.append(float(net[0]))
    return out


def next_month(iso: str, lag: int) -> date:
    year, month = int(iso[:4]), int(iso[5:7])
    total = year * 12 + (month - 1) + lag
    return date(total // 12, total % 12 + 1, 1)


def appraise(
    forecast: LeaseForecast,
    nri: float,
    nra: float,
    unit_acres: float,
    deck: PriceDeck,
    assumptions: Assumptions,
    history_prices: dict[str, tuple[float, float]],
    target_irr: float | None = None,
    min_irr: float | None = None,
    with_risk: bool = True,
) -> Appraisal:
    model = assumptions.section("model")
    offer_cfg = assumptions.section("offer")
    target = float(offer_cfg["target_irr"] if target_irr is None else target_irr)
    floor = float(offer_cfg["min_irr"] if min_irr is None else min_irr)
    lease = forecast.lease
    months = int(model["max_life_months"])
    start = next_month(lease.months[-1], int(model["start_lag_months"]))
    completed = date.fromisoformat(lease.last_completion[:10]) if lease.last_completion else None
    taxes = tax_rates(assumptions, lease.state, start, completed)
    oil, gas = deck.window(start, months)
    volumes = forecast_volumes(forecast, months, assumptions)
    flows = cash_flow(volumes, oil, gas, nri, forecast, taxes, assumptions)
    pv = {f"{int(rate * 100)}": present_value(flows.net, rate) for rate in PV_RATES}
    pdp_pv10 = present_value(flows.pdp_net, 0.10)
    history = historical_income(forecast, nri, history_prices, taxes, assumptions)
    recent = [value for value in history[-3:]]
    current = float(np.mean(recent)) if recent else float(flows.pdp_net[0])
    ltm_window = history[-12:]
    ltm = float(np.sum(ltm_window) * 12.0 / len(ltm_window)) if ltm_window else 0.0
    terms = OfferTerms(target, floor, float(offer_cfg["max_pdp_pv10_multiple"]), float(offer_cfg["max_cash_flow_months"]), float(offer_cfg["band"]))
    offer = solve_offer(flows.net, pdp_pv10, current, terms)
    remaining = {
        "gross_oil_bbl": float(flows.oil_bbl.sum()),
        "gross_gas_mcf": float(flows.gas_mcf.sum()),
        "net_oil_bbl": float(flows.oil_bbl.sum() * nri),
        "net_gas_mcf": float(flows.gas_mcf.sum() * nri),
    }
    grid = decline = None
    mc = None
    if with_risk:
        grid = price_discount_grid(forecast, oil, gas, nri, taxes, assumptions)
        decline = decline_grid(forecast, oil, gas, nri, taxes, assumptions)
        mc = monte_carlo(forecast, oil, gas, nri, taxes, assumptions, offer.recommended, target)
    return Appraisal(
        forecast=forecast,
        nri=nri,
        nra=nra,
        unit_acres=unit_acres,
        start_month=start,
        deck=deck,
        taxes=taxes,
        flows=flows,
        pv=pv,
        pdp_pv10=pdp_pv10,
        undeveloped_pv10=pv["10"] - pdp_pv10,
        current_monthly_income=current,
        ltm_income=ltm,
        ltm_months=len(ltm_window),
        offer=offer,
        remaining=remaining,
        grid=grid,
        decline=decline,
        mc=mc,
        inputs_hash=inputs_hash(forecast, nri, deck, assumptions, target, floor),
        terms=cash_terms(forecast, assumptions, target, floor),
    )


def cash_terms(forecast: LeaseForecast, assumptions: Assumptions, target: float, floor: float) -> dict[str, Any]:
    """Everything besides the curves and the deck that the cash flow uses, so another runtime can recompute it exactly."""
    model = assumptions.section("model")
    offer = assumptions.section("offer")
    basin = forecast.lease.basin
    return {
        "differentials": assumptions.by_basin("differentials", basin),
        "deductions": assumptions.by_basin("deductions", basin),
        "operating_cost_per_well_month": float(model["operating_cost_per_well_month"]),
        "start_lag_months": int(model["start_lag_months"]),
        "max_life_months": int(model["max_life_months"]),
        "producing_wells": forecast.lease.producing_wells,
        "undeveloped_settings": assumptions.section("undeveloped"),
        "offer": {**offer, "target_irr": target, "min_irr": floor},
    }


def monthly_arrays(appraisal: Appraisal) -> dict[str, FloatArray]:
    """Monthly series trimmed to the economic life, for valuation_cashflows."""
    life = max(appraisal.flows.life_months, 1)
    f = appraisal.flows
    return {
        "oil_bbl": f.oil_bbl[:life],
        "gas_mcf": f.gas_mcf[:life],
        "gross_revenue": f.gross_revenue[:life],
        "taxes": f.taxes[:life],
        "deductions": f.deductions[:life],
        "net_cash": f.net[:life],
        "pdp_net_cash": f.pdp_net[:life],
    }
