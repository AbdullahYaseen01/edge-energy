"""Forecast backtest: hide the last N reported months of a sample of leases, forecast them, compare with actuals.

Error metric per lease and product: (forecast volume − actual volume) / actual volume over the hidden window, so a
positive bias means the engine over-forecasts. Reported by basin as median absolute error and median bias.
"""

from __future__ import annotations

import random
from collections import defaultdict
from dataclasses import replace
from typing import Any

import numpy as np

from engine.config import Assumptions
from engine.forecast import PRODUCTS, LeaseInput, build_new_well_curves, build_type_curves, fit_lease, forecast_lease
from engine.valuation import forecast_volumes


def backtest(leases: list[LeaseInput], assumptions: Assumptions, holdout: int, sample: int = 3000, seed: int = 7) -> dict[str, Any]:
    eligible = [lease for lease in leases if len(lease.months) >= holdout + 3 and lease.basin]
    rng = random.Random(seed)
    chosen = rng.sample(eligible, min(sample, len(eligible)))
    truncated = [replace(lease, months=lease.months[:-holdout], oil=lease.oil[:-holdout], gas=lease.gas[:-holdout], undeveloped={}) for lease in chosen]
    fits = {lease.lease_id: fit_lease(lease, assumptions) for lease in truncated}
    curves = build_type_curves(truncated, fits, assumptions)
    new_wells = build_new_well_curves(truncated, fits, assumptions)
    errors: dict[tuple[str, str], list[float]] = defaultdict(list)
    for original, short in zip(chosen, truncated, strict=True):
        forecast = forecast_lease(short, fits[short.lease_id], curves, new_wells, assumptions)
        volumes = forecast_volumes(forecast, holdout, assumptions)
        for product in PRODUCTS:
            actual = float(np.sum(getattr(original, product)[-holdout:]))
            if actual <= 100:  # skip trivially small series; percentage error is meaningless there
                continue
            predicted = float(np.sum(getattr(volumes, f"pdp_{product}")))
            errors[(original.basin or "", product)].append((predicted - actual) / actual)
    by_basin = []
    for (basin, product), values in sorted(errors.items()):
        array = np.array(values)
        by_basin.append(
            {
                "basin": basin,
                "product": product,
                "leases": len(values),
                "median_abs_error": round(float(np.median(np.abs(array))), 4),
                "median_bias": round(float(np.median(array)), 4),
                "within_20pct": round(float(np.mean(np.abs(array) <= 0.2)), 4),
            }
        )
    return {"holdout_months": holdout, "sample": len(chosen), "eligible": len(eligible), "by_basin": by_basin}


def to_markdown(result: dict[str, Any]) -> str:
    lines = [
        "| Basin | Product | Leases | Median abs. error | Median bias | Within ±20% |",
        "| --- | --- | ---: | ---: | ---: | ---: |",
    ]
    for row in result["by_basin"]:
        lines.append(
            f"| {row['basin']} | {row['product']} | {row['leases']:,} | {row['median_abs_error'] * 100:.1f}% "
            f"| {row['median_bias'] * 100:+.1f}% | {row['within_20pct'] * 100:.0f}% |"
        )
    return "\n".join(lines)
