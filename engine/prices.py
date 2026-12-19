"""Price decks: flat, escalating, and the EIA Short-Term Energy Outlook forward deck. Every deck is versioned."""

from __future__ import annotations

import os
import sys
from datetime import date
from typing import Any

import httpx
import numpy as np

from engine.config import Assumptions
from engine.valuation import PriceDeck

STEO_URL = "https://api.eia.gov/v2/steo/data/"
DECK_MONTHS = 400


def _months_from(start: date, count: int) -> list[date]:
    out = []
    total = start.year * 12 + start.month - 1
    for offset in range(count):
        value = total + offset
        out.append(date(value // 12, value % 12 + 1, 1))
    return out


def flat_deck(assumptions: Assumptions, start: date) -> PriceDeck:
    cfg = assumptions.section("prices")["flat"]
    return PriceDeck("flat", "flat", 1, start, np.full(DECK_MONTHS, float(cfg["oil"])), np.full(DECK_MONTHS, float(cfg["gas"])))


def escalating_deck(assumptions: Assumptions, start: date) -> PriceDeck:
    cfg = assumptions.section("prices")["escalating"]
    years = np.arange(DECK_MONTHS) // 12
    growth = np.power(1.0 + float(cfg["annual_escalation"]), years)
    oil = np.minimum(float(cfg["oil"]) * growth, float(cfg["cap_oil"]))
    gas = np.minimum(float(cfg["gas"]) * growth, float(cfg["cap_gas"]))
    return PriceDeck("escalating", "escalating", 1, start, oil, gas)


def fetch_steo(assumptions: Assumptions, start: date, api_key: str | None = None, client: httpx.Client | None = None) -> PriceDeck | None:
    """EIA STEO monthly forecast for WTI and Henry Hub from `start`; months past its horizon hold flat. None on failure."""
    key = api_key or os.environ.get("EIA_API_KEY")
    if not key:
        return None
    cfg = assumptions.section("prices").get("steo", {})
    oil_id, gas_id = str(cfg.get("oil_series", "WTIPUUS")), str(cfg.get("gas_series", "NGHHUUS"))
    params: list[tuple[str, str | int | float | bool | None]] = [
        ("api_key", key.strip().strip('"')),
        ("frequency", "monthly"),
        ("data[0]", "value"),
        ("facets[seriesId][]", oil_id),
        ("facets[seriesId][]", gas_id),
        ("start", f"{start.year}-{start.month:02d}"),
        ("sort[0][column]", "period"),
        ("sort[0][direction]", "asc"),
        ("length", "5000"),
    ]
    owns = client is None
    http = client or httpx.Client(timeout=30)
    try:
        response = http.get(STEO_URL, params=params)
        response.raise_for_status()
        rows: list[dict[str, Any]] = response.json()["response"]["data"]
    except (httpx.HTTPError, KeyError, ValueError):
        return None
    finally:
        if owns:
            http.close()
    series: dict[str, dict[str, float]] = {oil_id: {}, gas_id: {}}
    for row in rows:
        if row.get("seriesId") in series and row.get("value") not in (None, ""):
            series[row["seriesId"]][str(row["period"])] = float(row["value"])
    if not series[oil_id] or not series[gas_id]:
        return None
    oil, gas = [], []
    last_oil = next(iter(series[oil_id].values()))
    last_gas = next(iter(series[gas_id].values()))
    for month in _months_from(start, DECK_MONTHS):
        period = f"{month.year}-{month.month:02d}"
        last_oil = series[oil_id].get(period, last_oil)
        last_gas = series[gas_id].get(period, last_gas)
        oil.append(last_oil)
        gas.append(last_gas)
    horizon = max(series[oil_id])
    return PriceDeck(f"eia_steo:{horizon}", "eia_steo", 1, start, np.array(oil), np.array(gas))


def default_deck(assumptions: Assumptions, start: date) -> PriceDeck:
    kind = str(assumptions.section("prices")["default_deck"])
    if kind == "eia_steo":
        deck = fetch_steo(assumptions, start)
        if deck is not None:
            return deck
        print("warning: EIA STEO deck unavailable (no key, rate limit, or API error); using the flat deck", file=sys.stderr)
        kind = "flat"
    return escalating_deck(assumptions, start) if kind == "escalating" else flat_deck(assumptions, start)


def deck_curve(deck: PriceDeck, months: int = 60) -> dict[str, list[float]]:
    """First `months` of a deck, for storing and display."""
    return {"oil": [round(float(value), 4) for value in deck.oil[:months]], "gas": [round(float(value), 4) for value in deck.gas[:months]]}
