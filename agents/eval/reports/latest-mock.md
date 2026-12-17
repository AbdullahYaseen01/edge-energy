# Agent eval report, 2026-12-17 06:41 UTC

Provider: mock. Models: claude-haiku-5-5 (classify), claude-sonnet-5-5 (extract).
Prompts: classify.v1@bbb54e2a, extract_conveyance.v1@f367727b, extract_lease.v1@cdebdeda, extract_probate.v1@ac7ff49e

**Gate not passed.** Needs >= 50 documents, classification >= 95% and key fields >= 90%. This run: 3 documents, classification 100.0%, key fields 91.7%.

| Type | Docs | Classification | Field recall | Field precision | Key fields | Decimal interest | Cost / doc |
| --- | --- | --- | --- | --- | --- | --- | --- |
| affidavit_of_heirship | 1 | 100.0% | 100.0% | 100.0% | 100.0% | n/a | $0.0047 |
| mineral_deed | 1 | 100.0% | 100.0% | 100.0% | 100.0% | 100.0% | $0.0049 |
| royalty_deed | 1 | 100.0% | 66.7% | 66.7% | 66.7% | 0.0% | $0.0049 |
| **all** | 3 | 100.0% | 92.3% | 92.3% | 91.7% | 50.0% | $0.0049 |

## Misses

- sample-royalty-deed: interest_fraction = 'one-sixteenth (1/16)', expected '1/32'
