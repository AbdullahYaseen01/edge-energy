# Data sources

Three of the four public sources load automatically. **Louisiana SONRIS is blocked:** it refuses automated clients and has no documented API, so Louisiana wells, permits, and production are missing until DENR grants access. Facts below were checked on 2026-12-16.

| Source | Provides | Access method | Refresh (ours) | Status |
| --- | --- | --- | --- | --- |
| U.S. EIA API v2 | Daily WTI Cushing (`RWTC`) and Henry Hub (`RNGWHHD`) spot prices | Documented JSON API with a free key | Daily 07:15 CT, re-reading 14 days for revisions | Automated |
| Texas Railroad Commission | Drilling permits, well locations and laterals, lease production | Official bulk files on `mft.rrc.texas.gov` share links | Daily 03:30 CT; production monthly | Automated with caveats |
| Census TIGERweb | County and parish polygons | ArcGIS REST query, GeoJSON | Weekly (changes yearly) | Automated |
| EIA energy atlas | Basin and shale play outlines | EIA's ArcGIS FeatureServer, GeoJSON | Weekly (last changed 2016–2022) | Automated |
| Louisiana SONRIS (DENR) | Wells, permits, production for Haynesville parishes | No permitted automated method found | — | Blocked |

## U.S. EIA

- Endpoints: `https://api.eia.gov/v2/petroleum/pri/spt/data/` for WTI and `https://api.eia.gov/v2/natural-gas/pri/fut/data/` for Henry Hub. Henry Hub is not under the petroleum route.
- Terms: public domain (https://www.eia.gov/about/copyrights_reuse.php).
- Limitations: data lags about a week. A response holds at most 5,000 rows, so the connector pages with `offset`. Values arrive as strings. Responses can carry an "incomplete return" warning even when complete. The per-hour limit for a registered key is not published, so the client spaces requests by 1 second and retries with backoff.

## Valuation inputs (Week 4)

- **EIA Short-Term Energy Outlook** (`https://api.eia.gov/v2/steo/data/`, series `WTIPUUS` and `NGHHUUS`, monthly $/bbl and $/MMBtu). Same key as the spot prices. The engine reads it once per run and holds the last forecast month flat; on failure it falls back to the flat deck in `engine/config/assumptions.yaml`.
- **Severance and production taxes** in `engine/config/tax_rules.yaml`, each with its source URL. Texas rates come from the Comptroller's crude oil and natural gas pages. Louisiana rates come from an Internet Archive copy of LDR pages because the live site blocked automated reads; they are not verified and no Louisiana lease is valued yet.
## Texas Railroad Commission

See [ingestion/connectors/tx_rrc/README.md](ingestion/connectors/tx_rrc/README.md) for file layouts.

- Terms: free data sets. The site policy objects to automated access that degrades the system, so we pull bulk files only, at most daily, with a 5-second gap between requests.
- Limitations:
  - The `mft` host refuses some networks, so ingestion runs on GitHub Actions. Files that cannot be downloaded can be dropped into `.data/inbox/tx_rrc/`.
  - Production is reported per lease, not per well.
  - The permit file's real positions differ from the printed manual by two bytes; the parser follows the real file.
  - Horizontal wells' surface locations (RRC symbol 86) carry no status, so they show as "unknown".
  - Map layers are NAD27; we prefer the NAD83 attributes and transform the laterals.

## Census TIGERweb

- Layer: `https://tigerweb.geo.census.gov/arcgis/rest/services/TIGERweb/State_County/MapServer/1`, filtered by `GEOID` (5-digit FIPS) from `ingestion/config.yaml`.
- Terms: public domain.
- Limitations: we request simplified geometry (0.0005°) to keep payloads small.

## EIA basins and plays

- Basins: `.../SedimentaryBasins_US_EIA/FeatureServer/109`. The layer id is 109, not 0.
- Plays: `.../TightOil_ShaleGas_Plays_Lower48_EIA/FeatureServer/0`.
- Limitations: the outlines are coarse regional boundaries, not lease-level acreage. The basin-to-play mapping lives in `config.yaml`.

## Louisiana SONRIS

See [ingestion/connectors/la_sonris/README.md](ingestion/connectors/la_sonris/README.md). Every SONRIS host returned a Cloudflare 403 to non-browser clients, and DENR publishes no API or bulk export. We are not working around it. The Data Sources page shows the source as an error with this reason after each scheduled run.

## Recorded documents (Week 3)

**What works today:** documents you already hold. Upload them on the Review Queue page, or drop them in `.data/inbox/documents` and run `python -m agents scan-inbox`. Every file is stored once (SHA-256), with its source recorded on the document row.

**What needs an account:** pulling instruments directly from county clerks and parish clerks of court. None of the providers below publishes a free API, and their terms forbid scraping, so we do not automate them without a contract. `agents/sources.py` has a `ProviderSource` stub that a licensed feed plugs into. Prices and terms below come from the providers' public pages and were **not verified with the vendors**; confirm before buying.

| Provider | Coverage | Access | Cost (unverified) |
| --- | --- | --- | --- |
| TexasFile | Most Texas counties, index and images | Web account; bulk and API by agreement | Per-page fees (about $1 per page) or a subscription |
| CourthouseDirect | Texas and Louisiana counties and parishes | Web account; data licensing by agreement | Subscription plus per-image fees |
| iDocMarket | Many Texas counties | Web account, per county | Per-page fees, some counties by subscription |
| Louisiana parish clerks (e.g. Caddo, DeSoto, Bossier remote access) | One parish each | Parish remote-access subscription | Monthly subscription per parish |
| Probate records | Texas county courts and Louisiana succession records | Same clerk channels; some counties only on request | Per-page or per-search fees |

Until one of these is in place, the agents run on documents the team supplies.

## Unclaimed property

A match against state unclaimed-property lists is a seller signal (`unclaimed_funds`). Both states run public search sites for individual lookups; neither publishes a bulk download.

| Source | Access | Status |
| --- | --- | --- |
| Texas Comptroller, ClaimItTexas | Public name search at claimittexas.gov. Bulk holder data needs a public information request. | Import ready; waiting on an export |
| Louisiana Treasury, LaCashClaim | Public name search at lacashclaim.org. Bulk data needs a public records request. | Import ready; waiting on an export |

Load an official export with `python -m agents unclaimed export.csv --source "TX Comptroller" --state TX`. The importer keeps only oil and gas property types and matches owners by normalized name. We do not scrape the search sites.

## Not yet connected

Opportunities, valuations, pipeline and outreach still come from the seeded mock book (`USE_MOCK_OPPORTUNITIES=true`). Owners switch to real data as soon as the agents find one in a document.

## Contact discovery and verification providers (Week 4 shortlist)

We look up mineral owners only to send them purchase offers. That is marketing, not a consumer-report use: we never use the data to decide anyone's eligibility for credit, insurance, employment, housing or a government benefit, so no provider below may be used as a consumer reporting agency under the FCRA. Prices and terms come from the providers' public pages, fetched on 2026-12-18. They were **not verified with the vendors**, so confirm before buying. TLOxp (TransUnion) and Endato/Enformion pages returned 403 to our fetcher and were not reviewed.

### 1. Skip trace and people data

| Provider | Pricing | Coverage | Terms / permissible use notes | Source link |
| --- | --- | --- | --- | --- |
| BatchData | Billed per matched record; no charge for no-match. Pay-as-you-go, or monthly plans for 100,000 to 3,000,000 skip traces (quote). Property-data plans are $1,000 to $10,000 a month. | Starts from a property address or APN plus county. Returns up to 3 people per property with phones, emails and mailing address; each phone carries DNC and TCPA flags. LLCs and trusts are matched through the owner's mailing address. | Terms last updated 2026-12-03. The service is "not consumer reports", and the terms require a pre-use certification of no FCRA use. They require a documented DPPA permissible purpose where it applies, ban GLBA pretexting, and allow marketing only in strict compliance with TCPA, TSR, CAN-SPAM and the DNC registries. The data is not consent. Requires Daniel's Law suppression and 5-year compliance records, and allows audits. | https://batchdata.io/skip-tracing, https://batchdata.io/pricing, https://batchdata.io/terms-of-service |
| IDI (idiCORE) | Quote only. | Claims "nearly 100% of the adult U.S. population"; lists skip tracing and marketing as use cases. | IDI states that it is not a CRA and that its services may not be used as a factor in eligibility decisions. Account credentialing and GLBA/DPPA purpose selection are standard but were not confirmed on a public page. | https://ididata.com/solutions/idicore/ |
| LexisNexis Accurint | Quote only; contract and credentialing required. | Public records for identity verification, investigations and collections. | The site states that Accurint is not a CRA and must not be used for eligibility decisions. It is marketed for collections, legal, PI, insurance and government. We did not find marketing or solicitation listed as a permitted use, so ask before signing. | https://www.accurint.com/ |

### 2. Address validation (CASS / NCOA)

| Provider | Pricing | Coverage | Terms / permissible use notes | Source link |
| --- | --- | --- | --- | --- |
| Smarty | 42-day free trial with 1,000 lookups. Professional from $552 a year for 12,000 lookups, with tiers up to 1M. No overage charges; custom plans by quote. | US street-address verification with ZIP+4 geocodes and up to 55 metadata fields. NCOA was not listed on the pricing page. | Plain SaaS terms; no data-use restrictions noted for addresses we already hold. | https://www.smarty.com/pricing |
| Lob | US verifications are $0.05 each on the free tier, 1,000 included for $25 a month then $0.025, or 50,000 included for $450 a month then $0.009. Print and mail starts at $0.634 to $0.834 per letter. | US and international verification, plus a print-and-mail API for sending the offer letters. | Useful if offers go out by mail through Lob. | https://www.lob.com/pricing/address-verification |
| Melissa | US Address Verification (CASS and DPV certified): $40 for 10,000 credits pay-as-you-go, $5,145 a year for 1M records, or $16,000 unlimited. NCOALink (SmartMover) is sold separately; price not captured. | US and global address verification, plus NCOA change-of-address. | NCOALink use is governed by USPS licensee rules and may only be used for mail-list hygiene. | https://www.melissa.com/pricing |

### 3. Phone validation and line type

| Provider | Pricing | Coverage | Terms / permissible use notes | Source link |
| --- | --- | --- | --- | --- |
| Twilio Lookup | Formatting is free. Line type intelligence is $0.008 a request. Line status is $0.007 a request, falling with volume. Reassigned-number risk is $0.02 a request, falling to $0.0015 at volume. Prices stated as current December 2026. | Carrier and line type: mobile, landline, fixed or non-fixed VoIP, toll-free. | The reassigned-number check helps meet TCPA safe-harbor practice for numbers that have changed hands. | https://www.twilio.com/en-us/user-authentication-identity/pricing/lookup |
| Telnyx Number Lookup | LRN is $0.0015 a query, CNAM $0.003, enhanced caller name $0.02, caller identity $0.044. | US carrier routing (LRN) and caller name. | Pay as you go; volume rates by quote. | https://telnyx.com/pricing/number-lookup |
| Numverify | Free for 100 requests a month. Paid plans are $479.88, $599.88 or $719.88 a year billed annually. | Validation against numbering plans, with carrier and line type. It does not report live line status or reassignment. | Cheapest option, but the weakest signal. | https://numverify.com/product |

### 4. Email validation

| Provider | Pricing | Coverage | Terms / permissible use notes | Source link |
| --- | --- | --- | --- | --- |
| ZeroBounce | Pay-as-you-go from $39 for 2,000 credits, about $0.0138 a credit at higher volume. Subscriptions start at $99 a month for at least 10,000 credits. 100 free a month with a business domain. "Unknown" results are free. | Validation, scoring and email finder. Email finder costs 20 credits a lookup. | Credits expire unless you hold a subscription. | https://www.zerobounce.net/email-validation-pricing |
| NeverBounce | $8 per 1,000 credits; credits expire 12 months after purchase. | Bulk and API verification. | Free test credits. | https://neverbounce.com/pricing |
| Kickbox | 100 free, then $10 for 1,000, $70 for 10,000, $500 for 100,000, or $2,999 for 1M. "Unknown" results are free. | Bulk and API verification. | Credit packs with no subscription. | https://kickbox.com/pricing/ |

### Do Not Call and TCPA

- Before any telemarketing call, the seller must pay for and download the area codes it will call from the National Do Not Call Registry at https://telemarketing.donotcall.gov/. The account gets a Subscription Account Number (SAN). The fee is $85 per area code a year, the first five area codes are free, and the cap is $23,425 (16 CFR 310.8, current eCFR text: https://www.ecfr.gov/current/title-16/part-310/section-310.8). Access lasts 12 months, and registrants must certify that they will use it only to comply with the rules. Access paid by ACH takes 3 business days to clear.
- Unsolicited offers to buy minerals count as telemarketing. The TCPA (47 CFR 64.1200) applies to both calls and texts: autodialed or prerecorded calls and texts to mobiles need prior express written consent, and DNC-listed numbers must be suppressed. Skip-trace data is not consent; BatchData's terms say so explicitly. Email outreach falls under CAN-SPAM.

### Recommended picks

- **Skip trace: BatchData.** Its published terms explicitly cover our use (marketing with TCPA and DNC compliance, no FCRA use). It bills only for matches, has an API, and flags DNC and TCPA status per phone. IDI is the fallback for owners BatchData misses.
- **Address: Melissa.** It is CASS and DPV certified, adds NCOA (mineral owners' addresses are often stale), and its $40 pay-as-you-go pack is cheap at our volume. Use Lob instead if we choose it to print and mail the offers.
- **Phone: Twilio Lookup.** Line type at $0.008 plus the reassigned-number check gives the strongest TCPA posture.
- **Email: Kickbox.** Small credit packs, free "unknown" results, and no subscription for a low-volume list.
