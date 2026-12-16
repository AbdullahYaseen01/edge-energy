# Texas Railroad Commission connector

Checked 2026-12-16 against https://www.rrc.texas.gov/resource-center/research/data-sets-available-for-download/.

## Access and terms

- RRC publishes the data sets free of charge. Every download is a GoAnywhere share link on `https://mft.rrc.texas.gov/link/<uuid>`. RRC re-issues the UUIDs when it republishes, so they live in `ingestion/config.yaml`, not in code.
- `www.rrc.texas.gov/robots.txt` is empty. The site policy (https://www.rrc.texas.gov/site-policies/) does not consent to "robots ... or any other automated process that results in severe degradation of system performance" and reserves the right to block. This connector therefore pulls only the published bulk files, once a day at most, with a 5-second minimum gap between requests, one connection, and an identifying User-Agent. It never queries the interactive web apps.
- **Unverified:** `mft.rrc.texas.gov` did not accept connections from our build machine, so we could not confirm whether a share link returns the file directly or an HTML page. The client refuses HTML responses. When a link does not return a file, download it in a browser and drop it in `.data/inbox/tx_rrc/` as `permits.zip`, `well_layers.zip`, or `pdq.zip`. The connector loads inbox files the same way as downloads.

## Files used

| Data set | Config key | Format | RRC refresh | Manual |
| --- | --- | --- | --- | --- |
| Drilling Permit Master and Trailer, daily, with lat/long | `permits_daily_url` | ASCII fixed width, 510-byte records | Nightly | `drillingpermitmasterpluslatitudeslongitudes_oga049m_july1.pdf` |
| Well Layers by County | `well_layers_url` | Shapefiles, `well<fips>s/b/l.shp`, NAD27 geometry with LAT83/LONG83 attributes | Twice a week | Digital Map Information User Guide |
| Production Data Query dump | `pdq_dump_url` | `PDQ_DSV.zip`, `}`-delimited with a header row, no quoting, about 25 GB unzipped | Last Saturday each month | PDQ Dump User Manual |

## Layouts we rely on

- **Permits:** record `01` holds the operator name (67, 32) and well number (157, 6). Record `02` holds the permit number (5, 7), county code (14, 3), lease name (17, 32), district (49, 2), total depth (57, 5), operator number (62, 6), application type (68, 2), received date (124, 8), issued date (132, 8), directional flag (484), and horizontal flag (496).
- **Two positions are not printed reliably in the manual.** The `02` API number is printed at 505 for 8 bytes, which overruns the 510-byte record, so we read 503–510 and keep it only when its first three digits match the county code. Record `14` coordinates have no printed positions, so we read longitude at 3–14 and latitude at 15–26 (`9(5)V9(7)`, NAD27) and keep them only inside Texas. Both checks drop bad values rather than guessing. Confirm against a real file before relying on permit locations.
- **Well layers:** `API`/`APINUM`, `SYMNUM` (mapped to canonical status in `ingestion/normalize.py`), `LAT83`/`LONG83`, and `STCODE` on lines (H = horizontal, D = directional).
- **PDQ:** `OG_WELL_COMPLETION` links API numbers to leases. `OG_LEASE_CYCLE` gives monthly lease volumes. Oil is oil plus condensate (BBL), and gas is gas-well gas plus casinghead (MCF). Production is per lease, not per well. Texas does not report well-level production.

## Incremental behaviour

Each file's SHA-256 is recorded in `source_records`, and an unchanged file is skipped. Production re-reads the last `revision_months` (6) because operators amend reports. Every write is an upsert on a natural key: API number, (state, permit number), or (entity, month).
