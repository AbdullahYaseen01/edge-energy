# Forecast backtest

Held out the last 1 reported months of 3,000 randomly chosen leases (of 58,138 eligible), forecast them from the remaining history, and compared total volume with what was reported.

| Basin | Product | Leases | Median abs. error | Median bias | Within ±20% |
| --- | --- | ---: | ---: | ---: | ---: |
| barnett | gas | 586 | 6.8% | +1.9% | 77% |
| barnett | oil | 5 | 29.0% | -29.0% | 40% |
| eagle-ford | gas | 767 | 12.5% | +0.1% | 65% |
| eagle-ford | oil | 461 | 12.5% | +1.3% | 65% |
| haynesville | gas | 279 | 8.6% | +2.1% | 71% |
| haynesville | oil | 21 | 11.6% | -3.8% | 67% |
| permian | gas | 837 | 16.6% | +0.4% | 57% |
| permian | oil | 818 | 13.6% | +0.6% | 64% |

Error = (forecast − actual) / actual over the hidden months. Positive bias means over-forecasting.
