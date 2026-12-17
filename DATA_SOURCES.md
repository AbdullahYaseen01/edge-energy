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
