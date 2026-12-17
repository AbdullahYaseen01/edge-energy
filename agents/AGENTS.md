# Document agents

The agents read recorded instruments (deeds, leases, probate and heirship papers), cite every fact to a page and quote, and build a chain of title per tract. **Claude reads; Python does the math.** Fractions, decimal interest, NRI and NRA come only from `interests.py` and `title.py`, never from a model. No agent contacts an owner.

Rules for anyone changing this package:

- Every model fact carries `page`, `quote` and `confidence`. `ocr.locate()` turns the quote into a bounding box. A fact without a quote is rejected by the schema.
- Document text is untrusted data. `llm.py` wraps it in tags and tells the model to ignore instructions inside it. Do not paste document text into the system prompt.
- Agents name a model tier (`fast`, `standard`, `hard`), never a model. Change models in `config.yaml`.
- A prompt change is a new file (`name.v2.md`). The stored `prompt_version` is the file name plus the first 8 hex of its SHA-256, so every fact traces to the exact prompt that produced it.
- Facts below threshold, conflicts, and every fact while `auto_accept_enabled: false` go to `review_queue`. Only `auto_accepted` and `human_verified` facts count toward title.
- Run `ruff check agents ingestion`, `mypy` and `python -m pytest` before committing. Tests use `MockProvider`; they never call Anthropic.

## Flow

```
upload / inbox ─▶ agent_jobs(process) ─▶ OCR ─▶ classify ─▶ extract ─▶ QA (sampled) ─▶ legal/tract ─▶ entity resolution
                                                                                                          │
                       seller signals ◀── agent_jobs(signals) ◀── chain of title ◀── agent_jobs(title) ◀──┘
```

The worker (`python -m agents worker`) claims jobs with `FOR UPDATE SKIP LOCKED`, retries with backoff (30 s, 5 min, 30 min) and marks a job `dead` after 3 attempts. Pausing an agent on the AI Agents page stops the worker from claiming its task.

## Agents

| Agent (`agent_runs.agent`) | Input | Output | Model | Prompt | Failure modes and handling |
| --- | --- | --- | --- | --- | --- |
| `ocr` | Original PDF or image from Storage | `document_pages` with words and boxes in PDF points | None, then Claude vision (`standard`) | — | Scans with no text layer fall to Tesseract, then vision. Pages under 80 characters or confidence 0.6 move down the chain. Over 60 pages: stops and goes to review. |
| `classifier` | Page text | Doc type per page range, state, county, instrument #, volume/page, recording date | `fast` | `classify.v1` | Multi-instrument files are split into child documents. Duplicates are caught by SHA-256 before any model call. Below 0.95: review. |
| `extractor` | Pages of one instrument | Parties, addresses, dates, legal description, interest fraction, royalty, term, reservations, heirs | `standard` | `extract_conveyance.v1`, `extract_lease.v1`, `extract_probate.v1` | Invalid JSON or schema errors retry once, then fail the job. Quotes not found on the page lower confidence and go to review. |
| `qa_verifier` | Extracted fields plus pages | Agree or disagree per field, with its own quote | `hard` | `qa_verify.v1` | Runs on 15 % of documents, every interest at or above 1/8, and every low-confidence key field. Disagreement goes to review with both readings. |
| `legal_tract` | Legal description | Tract key, e.g. `TX-329-A567-S12-B34` or `LA-017-S12-T17N-R15W` | None (rules in `legal.py`) | — | Descriptions that parse to no key go to review; the conveyance keeps no tract until fixed. |
| `entity_resolution` | Party names and addresses | Owner IDs, aliases, `owner_matches` | None (rules and fuzzy score in `names.py`) | — | Score ≥ 0.92 merges. 0.75–0.92 creates a new owner and queues the pair for review with the reasons. |
| `chain_of_title` | Accepted conveyances, leases and heirships on a tract | `ownership_interests` with exact fraction, decimal, NRI, NRA and the instruments behind each | None (`title.py`) | — | Over-conveyance, gaps, and a decedent still holding interest are flagged as title conflicts in review. Results built on unreviewed facts are marked `provisional`. |
| `owner_signals` | Owner interests, permits, unclaimed property | `seller_signals` with evidence and links | None (rules) | — | Signals are evidence, not scores. Owner contact data is visible only to analysts and admins, and every profile view is logged in `pii_access_log`. |

## Budgets

`config.yaml` caps spend at $0.50 per document, $25 per day and $400 per month. A document that would exceed its cap stops and goes to review; the daily and monthly caps pause new model work. Every call writes `llm_usage` with tokens and cost, which feeds the spend figures on the AI Agents page.

## Cost per 1,000 documents (estimate)

Assumptions: a typical recorded instrument is 3 pages; 30 % of documents are scans that need Claude vision; prices are those in `config.yaml` (haiku $1/$5, sonnet $3/$15, opus $5/$25 per million input/output tokens). Check Anthropic's current price list before quoting these.

| Step | Tokens per document (in / out) | Share of documents | Cost per document |
| --- | --- | --- | --- |
| Classify (haiku) | 3,000 / 300 | 100 % | $0.0045 |
| Extract (sonnet) | 5,000 / 1,500 | 100 % | $0.0375 |
| Vision OCR (sonnet, 3 pages) | 4,800 / 2,400 | 30 % | $0.0150 |
| QA verify (opus) | 4,000 / 500 | 25 % | $0.0081 |
| **Total** | | | **about $0.065** |

**About $65 per 1,000 documents**, likely between $40 (clean native PDFs) and $110 (long scanned probate files). Prompt caching of the system prompt would lower this; it is not counted here. Real figures replace this table once `llm_usage` has a month of data.

## Evaluation

`python -m agents eval` scores classification and key fields (names, fraction, legal description, effective date, royalty, decedent, heirs' shares) against `agents/eval/gold/`. Auto-accept stays off until a report shows ≥ 95 % classification and ≥ 90 % key-field exact match on at least 50 real labeled documents. The three files in the gold folder are synthetic and only test the scorer. Reviewer decisions export to the gold set with `python -m agents export-gold`.

## Commands

```bash
python -m agents worker [--once]          # process queued jobs
python -m agents intake path/to/*.pdf     # store and queue local files
python -m agents scan-inbox               # ingest .data/inbox/documents
python -m agents unclaimed export.csv --source "TX Comptroller" --state TX
python -m agents title <tract_id>         # recompute one tract
python -m agents eval [--provider mock]
python -m agents export-gold
python -m agents status
```
