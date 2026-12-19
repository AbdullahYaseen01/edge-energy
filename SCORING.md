# Opportunity scoring

Every valued lease gets a score from 0 to 100, a status, and the reasons behind both. Scoring is rules, not a trained model: `engine/scoring.py`, mirrored in `lib/engine.ts` so the Investment Criteria page can rescore the stored book without a new engine run. Each status change is written to `opportunity_status_history` and `scoring_training_events`, which will become training data once deals close.

## Five components (each 0–100)

| Component | Default weight | Built from |
| --- | ---: | --- |
| Economics | 35 | IRR at the offer (8%→0, 30%→100), value spread over the offer, payout speed (120→36 months), share of value already producing |
| Seller | 20 | Seller signals such as inheritance, probate, absentee owner, unclaimed funds. **Left out of the average until owners are traced** (shown as "not scored") |
| Momentum | 15 | Recent permits on the lease, operator permits in the last 180 days, type-curve quality |
| Confidence | 20 | Decline-fit quality (1 − MAPE/25%) and evidence freshness (full credit within 183 days); ownership verification and documents once title work exists |
| Feasibility | 10 | Owners to contact, title conflicts, whether contact details exist |

Score = weighted average of the components that apply. Only the ratio between weights matters.

## Status

Checked in this order:

1. **Disqualified** if any buy-box filter fails: basin, county, asset type, value outside $10,000–$5,000,000, IRR under 12%, payout over 84 months, missing a required signal.
2. **Needs review** if the latest evidence is over 183 days old, or the decline fit is weak (quality under 0.3), or the recommended offer is under 10% of value (recent income does not support the forecast, usually a one-month spike or a shut-in lease). These apply only when the score would otherwise reach the watchlist.
3. **Qualified** at score 70 or more.
4. **Watchlist** at 55 or more.
5. Otherwise **Disqualified** (score below the watchlist bar).

Every threshold is editable on Investment Criteria. **Preview** shows how many leases land in each status and which ones move; **Save and rescore** (admins only) writes a new criteria version and updates the stored book at once. The next nightly run uses the latest version.

## Explanations

Each score stores up to three factors helping and three hurting, plus the first failed filter. They appear on the asset page ("Why the score is …") and in the Explorer quick view.

## Latest distribution

From `reports/scoring_distribution.md` after the 18 Dec 2026 run across 58,179 valued leases: 41 qualified, 11,484 watchlist, 181 needs review, 46,473 disqualified. Most disqualifications are value under $10,000, which is expected for a 20 NRA reference interest on small leases.
