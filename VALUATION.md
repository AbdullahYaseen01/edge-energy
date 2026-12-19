# Valuation engine

The engine values every producing Texas lease each night from reported production, and recommends what to pay for a royalty interest in it. It runs in Python (`engine/`). The web app shows the stored results and recalculates them in the browser with a TypeScript copy (`lib/engine.ts`) when someone moves a slider in Valuation Studio. `tests/engine-parity.test.ts` fails if the two copies disagree.

```bash
python -m engine run [--limit N] [--dry-run]   # fit, value, score and store (nightly in .github/workflows/ingest.yml)
python -m engine backtest [--holdout 1]        # reports/forecast_backtest.md
python -m engine report                        # reports/scoring_distribution.md, golden_valuations.md, contact_cost.md
python -m engine deck                          # the price deck the next run will use
```

Every number the engine uses lives in `engine/config/assumptions.yaml` or `engine/config/tax_rules.yaml`. A change to either changes each valuation's `inputs_hash`, so the next run writes a new valuation and keeps the old one (the last three per lease are kept).

## What is valued

Texas reports production by lease, not by well, so the **lease is the unit**. Owners are not traced yet, so each lease is valued for a **reference interest**: 20 net royalty acres at a 1/8 royalty over the basin's assumed unit size (640 acres; 1,280 Permian; 320 Barnett). That gives an NRI such as 20 × 0.125 / 640 = 0.0039. Values scale in proportion to NRI, so a real owner's value is the reference value × (their NRI ÷ reference NRI). The screens say "reference interest" wherever this applies.

## Steps

1. **Load.** Monthly oil and gas per lease from `production_monthly`. Months the operators have not reported yet arrive as zeros, so every series stops at the last month with any reported volume.
2. **Fit a decline.** Arps hyperbolic (rate = qi / (1 + b·Di·t)^(1/b)), switching to exponential at the terminal decline Dmin. Bounds per basin are in the config. Short histories cannot pin down b, so leases with under 13 months use a closed-form exponential fit and borrow b from the type curve. The forecast blends the lease fit with the type curve, weighted by history length (full weight at 24 months).
3. **Type curves.** Per county where there are enough fitted leases, otherwise per basin: P10, P50 and P90 per producing well. Shown on Market Intelligence.
4. **Undeveloped locations.** Permits, DUCs and wells being drilled on the lease add a new-well curve, risked (75–90%) and delayed (3–9 months).
5. **Cash flow, monthly for up to 30 years.** Price deck plus basin differential, gas shrink, post-production deductions, severance and ad valorem tax, all at the owner's NRI. Production stops at the operator's economic limit ($3,000 per well per month of operating cost against 8/8ths revenue).
6. **Value.** PV at 8–20%, PV10 split into producing (PDP) and undeveloped, remaining reserves, last-12-month income.
7. **Offer.** Recommended = the lowest of: the price that earns the 18% target IRR, PDP PV10 (no credit for undrilled locations), and 60 months of current income. Walk-away = the price that earns the 12% minimum IRR. Range = recommended ± 7%, never above walk-away. The asset page names the rule that set the price.
8. **Risk (top 250 leases).** Price × discount-rate grid, decline ±20%, and 1,000 Monte Carlo runs (correlated lognormal oil and gas price, decline and timing, fixed seed). P10/P50/P90 and the chance of earning the target IRR at the offer.
9. **Score and store.** See [SCORING.md](SCORING.md). Every lease is valued; the 2,000 best (passing statuses first) are stored as opportunities to stay under the 500 MB database cap.

## Prices and taxes

The default deck is the EIA Short-Term Energy Outlook (WTI `WTIPUUS`, Henry Hub `NGHHUUS`), held flat after its last forecast month. If STEO cannot be fetched (no key, rate limit, API error) the run falls back to the flat deck ($74.20 WTI / $3.18 Henry Hub), prints a warning, and records the deck name in `engine_runs.stats.deck`; the asset page always names the deck. **The 18 Dec 2026 book uses the flat deck** because the EIA key was rate-limited during that run. An escalating deck is also in the config.

| State | Oil | Gas | Other | Status |
| --- | --- | --- | --- | --- |
| Texas | 4.6% severance | 7.5% severance | $0.00625/bbl and $0.000667/mcf regulatory fees; ad valorem approximated at 2.5% of revenue | Verified on Comptroller pages |
| Louisiana | 12.5% (6.5% for wells completed from 2025-07-01) | $0.1052/mcf | Ad valorem 0 | **Not verified**: Louisiana sites blocked automated reads; rates come from an archived copy, and the gas rate for July 2026 onward was not found |

Louisiana leases are not valued yet (no SONRIS production is loaded), so its rates do not affect any current number.

## Accuracy

`python -m engine backtest` hides each lease's last reported month, forecasts it from the earlier months, and compares. Latest result on 3,000 random leases: median absolute error 7–17% by basin and product, bias within ±2% (Barnett oil, 5 leases, is too small to read). The database keeps only 7 months of production because of its size cap, so longer holdouts are not possible yet; expect larger errors over longer horizons.

## Known limits

- One-month spikes in the RRC file can inflate a forecast. When the recommended offer is under 10% of value, the lease goes to **Needs review** instead of qualifying.
- No lateral length or well-level production, so type curves are per producing well, not per 1,000 ft of lateral.
- Golden valuations (`reports/golden_valuations.md`) are not yet reconciled against real purchases; that needs the client's past deals.
