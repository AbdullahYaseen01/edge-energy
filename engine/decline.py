"""Arps decline curves: exponential, hyperbolic and modified hyperbolic, plus a robust least-squares fit.

Time is in years, rates are daily (bbl/d or mcf/d), Di is the nominal annual decline. Monthly volume is the mid-month
rate times the average days in a month, which keeps forecasts deterministic and vectorizable.
"""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np
from numpy.typing import ArrayLike, NDArray
from scipy.optimize import least_squares

from engine import DAYS_PER_MONTH
from engine.config import DeclineBounds

FloatArray = NDArray[np.float64]
HYPERBOLIC_MIN_MONTHS = 13


def arps_rate(qi: ArrayLike, di: ArrayLike, b: ArrayLike, dmin: ArrayLike, t: ArrayLike) -> FloatArray:
    """Daily rate at time t (years) for broadcastable Arps parameters; modified hyperbolic when dmin > 0.

    Decline never falls below dmin: hyperbolic until the instantaneous decline reaches dmin, exponential after.
    An exponential curve (b = 0) declines at max(di, dmin).
    """
    qi_a, di_a, b_a, dmin_a, t_a = np.broadcast_arrays(*(np.asarray(value, dtype=np.float64) for value in (qi, di, b, dmin, t)))
    t_a = np.maximum(t_a, 0.0)
    exponential = b_a <= 1e-6
    b_safe = np.where(exponential, 1.0, b_a)
    hyper = qi_a / np.power(1.0 + b_safe * di_a * t_a, 1.0 / b_safe)
    expo = qi_a * np.exp(-np.maximum(di_a, dmin_a) * t_a)
    switches = (~exponential) & (dmin_a > 0) & (di_a > dmin_a)
    ts = np.where(switches, (di_a / np.where(dmin_a > 0, dmin_a, 1.0) - 1.0) / (b_safe * di_a), np.inf)
    ts_finite = np.where(np.isfinite(ts), ts, 0.0)
    q_switch = qi_a / np.power(1.0 + b_safe * di_a * ts_finite, 1.0 / b_safe)
    tail = q_switch * np.exp(-dmin_a * (t_a - ts_finite))
    rate = np.where(exponential, expo, np.where(t_a <= ts, hyper, tail))
    return np.asarray(np.where(qi_a > 0, rate, 0.0), dtype=np.float64)


@dataclass(frozen=True)
class Arps:
    """q(t) = qi / (1 + b·Di·t)^(1/b), switching to exponential decline at Dmin (modified hyperbolic)."""

    qi: float
    di: float
    b: float
    dmin: float = 0.0

    def switch_time(self) -> float:
        """Years until the instantaneous decline falls to Dmin; inf when it never does."""
        if self.dmin <= 0 or self.di <= self.dmin or self.b <= 1e-6:
            return float("inf")
        return (self.di / self.dmin - 1.0) / (self.b * self.di)

    def rate(self, t: FloatArray) -> FloatArray:
        return arps_rate(self.qi, self.di, self.b, self.dmin, t)

    def instantaneous_decline(self, t: float) -> float:
        """Nominal annual decline at time t (used to restate a fit from today's point)."""
        if self.b <= 1e-6:
            return max(self.di, self.dmin)
        d = self.di / (1.0 + self.b * self.di * max(t, 0.0))
        return max(d, self.dmin)

    def monthly_volumes(self, months: int, start_month: int = 0) -> FloatArray:
        t = (np.arange(start_month, start_month + months, dtype=np.float64) + 0.5) / 12.0
        return self.rate(t) * DAYS_PER_MONTH


@dataclass(frozen=True)
class FitResult:
    model: str  # exponential | hyperbolic
    curve: Arps  # origin at the first usable month
    r2: float
    mape: float
    n_used: int
    current_rate: float  # fitted rate at the last observed month (daily)
    current_decline: float  # instantaneous nominal annual decline at the last observed month

    @property
    def quality(self) -> float:
        """0-1 fit quality from mean absolute percentage error: 0% error = 1, 25% or worse = 0.

        R² is kept for reference but misleads on flat, mature wells, where the mean already explains the data.
        """
        return max(0.0, 1.0 - self.mape / 0.25)


def clean_series(daily_rates: FloatArray) -> NDArray[np.bool_]:
    """Months to use: positive, and not a shut-in/workover dip (below 30% of the series median)."""
    rates = np.asarray(daily_rates, dtype=np.float64)
    positive = rates > 0
    if positive.sum() == 0:
        return positive
    median = float(np.median(rates[positive]))
    return positive & (rates >= 0.3 * median)


def _r2(observed: FloatArray, fitted: FloatArray) -> float:
    ss_res = float(np.sum((observed - fitted) ** 2))
    ss_tot = float(np.sum((observed - observed.mean()) ** 2))
    if ss_tot <= 1e-12:
        return 1.0 if ss_res <= 1e-9 else 0.0
    return 1.0 - ss_res / ss_tot


def fit_arps(daily_rates: FloatArray, bounds: DeclineBounds, month_index: FloatArray | None = None) -> FitResult | None:
    """Fit exponential and hyperbolic curves in log space with a soft-L1 loss; keep the better one.

    Returns None when fewer than three usable months exist. Histories under HYPERBOLIC_MIN_MONTHS cannot identify a
    b-factor, so they get a closed-form exponential fit (log-linear least squares) and the caller borrows b from the
    type curve.
    """
    rates = np.asarray(daily_rates, dtype=np.float64)
    months = np.arange(len(rates), dtype=np.float64) if month_index is None else np.asarray(month_index, dtype=np.float64)
    mask = clean_series(rates)
    if mask.sum() < 3:
        return None
    t = (months[mask] - months[mask][0] + 0.5) / 12.0
    y = rates[mask]
    log_y = np.log(y)
    q_max = float(np.max(y))
    if mask.sum() < HYPERBOLIC_MIN_MONTHS:
        slope, intercept = np.polyfit(t, log_y, 1)
        di = float(np.clip(-slope, bounds.di_min, bounds.di_max))
        # Re-anchor qi on the clamped decline so the curve passes through the data on average.
        qi = float(np.exp(np.mean(log_y + di * t)))
        curve = Arps(qi=qi, di=di, b=0.0)
        fitted = curve.rate(t)
        last_t = float(t[-1])
        return FitResult(
            model="exponential",
            curve=Arps(qi, di, 0.0, bounds.dmin),
            r2=_r2(y, fitted),
            mape=float(np.mean(np.abs(fitted - y) / y)),
            n_used=int(mask.sum()),
            current_rate=float(curve.rate(np.array([last_t]))[0]),
            current_decline=di,
        )

    def run(b_fixed: float | None) -> tuple[Arps, float]:
        def residual(params: FloatArray) -> FloatArray:
            qi, di = params[0], params[1]
            b = b_fixed if b_fixed is not None else params[2]
            curve = Arps(qi=qi, di=di, b=b)
            return np.asarray(np.log(np.maximum(curve.rate(t), 1e-9)) - log_y, dtype=np.float64)

        lower = [q_max * 0.3, bounds.di_min]
        upper = [q_max * 4.0, bounds.di_max]
        start = [q_max, min(max(0.5, bounds.di_min * 2), bounds.di_max * 0.9)]
        if b_fixed is None:
            lower.append(max(bounds.b_min, 1e-3))
            upper.append(max(bounds.b_max, 2e-3))
            start.append((lower[2] + upper[2]) / 2)
        result = least_squares(residual, np.array(start), bounds=(np.array(lower), np.array(upper)), loss="soft_l1", f_scale=0.1, max_nfev=400)
        params = result.x
        curve = Arps(qi=float(params[0]), di=float(params[1]), b=b_fixed if b_fixed is not None else float(params[2]))
        return curve, float(np.sum(result.fun**2))

    candidates: list[tuple[str, Arps, float]] = []
    exp_curve, exp_sse = run(0.0)
    candidates.append(("exponential", exp_curve, exp_sse))
    if mask.sum() >= 4 and bounds.b_max > 0:
        hyp_curve, hyp_sse = run(None)
        # One extra parameter must buy a clearly better fit (simple parsimony penalty).
        candidates.append(("hyperbolic", hyp_curve, hyp_sse * 1.15))
    model, curve, _ = min(candidates, key=lambda item: item[2])
    fitted = curve.rate(t)
    last_t = float(t[-1])
    return FitResult(
        model=model,
        curve=Arps(curve.qi, curve.di, curve.b, bounds.dmin),
        r2=_r2(y, fitted),
        mape=float(np.mean(np.abs(fitted - y) / y)),
        n_used=int(mask.sum()),
        current_rate=float(curve.rate(np.array([last_t]))[0]),
        current_decline=curve.instantaneous_decline(last_t),
    )


def from_today(rate_now: float, decline_now: float, b: float, dmin: float) -> Arps:
    """A curve whose origin is today: today's rate and today's instantaneous decline."""
    return Arps(qi=max(rate_now, 0.0), di=max(decline_now, 1e-4), b=b, dmin=dmin)
