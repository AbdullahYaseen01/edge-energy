"""EDGE valuation engine: decline forecasts, type curves, cash flow valuation, offers, risk and scoring.

All financial math here is deterministic Python. Language models never compute a number; they may only phrase the
summary of numbers this package already produced (see engine.summary).
"""

ENGINE_VERSION = "engine-1.0.1"
DAYS_PER_MONTH = 30.4375
