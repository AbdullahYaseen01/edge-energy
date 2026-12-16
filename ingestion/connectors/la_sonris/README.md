# Louisiana SONRIS connector: blocked

**Status: not ingesting.** The connector exists so the Data Sources page shows the gap. Each run fails with the reason below.

Checked 2026-12-16:

- The agency is now the Department of Energy and Natural Resources (https://www.denr.louisiana.gov/). Its "Online Data (SONRIS)" link points to http://www.sonris.com/.
- `sonris.com/robots.txt` allows general crawling (`Content-Signal: search=yes, ai-train=no, use=reference`) but disallows named AI crawlers.
- Every SONRIS host we tried (`www.sonris.com`, `sonris-gis.dnr.la.gov/arcgis/rest/services`, `sonris-www.dnr.state.la.us`) returned a Cloudflare 403 "Sorry, you have been blocked" to a non-browser client, whatever the User-Agent.
- DENR publishes no documented API or bulk download for wells, permits, or production. The ArcGIS service listed on ArcGIS Online (`.../MapSvc/OC/MapServer`) was registered by a third party, and it was also blocked.

The brief says to stop rather than work around access controls, so we do not scrape, spoof browsers, or use unofficial mirrors.

## To unblock

1. Ask DENR (SONRIS help desk) for a permitted automated access method: a bulk export, an allow-listed IP for the ArcGIS REST services, or a data subscription.
2. Or license a commercial feed that redistributes SONRIS data with the right to do so.
3. Implement `fetch`/`parse` in `connector.py` against that method. `normalize` and `load` can follow the Texas connector, using API state code `17` and parish FIPS from `config.yaml`.
