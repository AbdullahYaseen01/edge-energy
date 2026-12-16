# Texas Railroad Commission connector

Checked 2026-12-16 against https://www.rrc.texas.gov/resource-center/research/data-sets-available-for-download/.

## Access and terms

- RRC publishes the data sets free of charge. Every download is a GoAnywhere share link on `https://mft.rrc.texas.gov/link/<uuid>`. RRC re-issues the UUIDs when it republishes, so they live in `ingestion/config.yaml`, not in code.
- `www.rrc.texas.gov/robots.txt` is empty. The site policy (https://www.rrc.texas.gov/site-policies/) does not consent to "robots ... or any other automated process that results in severe degradation of system performance" and reserves the right to block. This connector therefore pulls only the published bulk files, once a day at most, with a 5-second minimum gap between requests, one connection, and an identifying User-Agent. It never queries the interactive web apps.
- A share link opens a GoAnywhere "GoDrive" folder page, not the file. `godrive.py` reads the listing and downloads one file the way a browser click does: it submits the page's `fileList` form with that row's link id and the page's ViewState. We fetch `daf420.dat` (the current daily permits), `well<code>.zip` for each configured Texas county, and `PDQ_DSV.zip` (3.5 GB) only on backfill or once a month.
- `mft.rrc.texas.gov` does not accept connections from some networks, including our build machine; GitHub Actions runners reach it. A file that cannot be downloaded can be dropped into `.data/inbox/tx_rrc/` with a name starting `permits`, `well_layers`, or `pdq`, and the connector loads it instead of downloading.

## Files used

| Data set | Config key | Format | RRC refresh | Manual |
| --- | --- | --- | --- | --- |
| Drilling Permit Master and Trailer, daily, with lat/long | `permits_daily_url` | ASCII fixed width, 510-byte records | Nightly | `drillingpermitmasterpluslatitudeslongitudes_oga049m_july1.pdf` |
| Well Layers by County | `well_layers_url` | Shapefiles, `well<fips>s/b/l.shp`, NAD27 geometry with LAT83/LONG83 attributes | Twice a week | Digital Map Information User Guide |
| Production Data Query dump | `pdq_dump_url` | `PDQ_DSV.zip`, `}`-delimited with a header row, no quoting, about 25 GB unzipped | Last Saturday each month | PDQ Dump User Manual |

## Layouts we rely on

- **Permits** (checked against a real `daf420.dat`, December 2026): record `01` holds the operator name (67, 32). Record `02` holds the permit number (3, 7), county code (12, 3), lease name (15, 32), district (47, 2), well number (49, 6), total depth (55, 5), operator number (60, 6), application type (66, 2), received date (122, 8), issued date (130, 8), directional flag (482), horizontal flag (494), and the API number in its last 8 bytes (503). These sit two bytes before the printed copybook positions.
- Record `14` is text, not fixed width: `14: -95.4881978  31.6541114`, surface longitude then latitude in decimal degrees. Record `15` gives the bottom hole the same way. We keep the API only when its first three digits match the county code, and coordinates only inside Texas.
- **Well layers:** `API`/`APINUM`, `SYMNUM` (mapped to canonical status in `ingestion/normalize.py`), `LAT83`/`LONG83`, and `STCODE` on lines (H = horizontal, D = directional).
- **PDQ:** `OG_WELL_COMPLETION` links API numbers to leases. `OG_LEASE_CYCLE` gives monthly lease volumes. Oil is oil plus condensate (BBL), and gas is gas-well gas plus casinghead (MCF). Production is per lease, not per well. Texas does not report well-level production.

## Incremental behaviour

Each file's SHA-256 is recorded in `source_records`, and an unchanged file is skipped. Production re-reads the last `revision_months` (6) because operators amend reports. Every write is an upsert on a natural key: API number, (state, permit number), or (entity, month).
