"""Texas Railroad Commission bulk files: drilling permits, well layers, and PDQ lease production."""

from __future__ import annotations

import io
import shutil
import zipfile
from collections.abc import Iterable, Iterator
from dataclasses import dataclass
from datetime import date
from pathlib import Path
from typing import Any

from ingestion.base import BaseConnector, Mode, QualityCheck, RawFile
from ingestion.db import Conn, upsert
from ingestion.http import FetchError, sha256_file
from ingestion.logging import log
from ingestion.matching import OperatorResolver
from ingestion.normalize import display_name
from ingestion.quality import duplicate_api, invalid_coordinates, null_rate

from .godrive import GoDrive
from .parsers import (
    LeaseMonth,
    PermitRecord,
    WellLine,
    WellPoint,
    parse_lease_cycle,
    parse_permit_lines,
    parse_well_lines,
    parse_well_points,
    read_dsv,
    well_lease_links,
)

Row = PermitRecord | WellPoint | WellLine | LeaseMonth | tuple[str, str]


@dataclass
class _Ctx:
    resolver: OperatorResolver | None = None


BATCH_SIZE = 2000

PERMIT_SQL = """INSERT INTO permits (state_code, permit_number, api10, operator_id, county_fips, basin_slug, well_name,
     filed_date, approved_date, permit_type, proposed_depth_ft, location, source_record_id)
   VALUES ('TX', %(permit)s, %(api10)s, %(operator)s, %(fips)s, %(basin)s, %(name)s, %(filed)s, %(approved)s, %(type)s,
     %(depth)s, %(location)s::geometry, %(source)s)
   ON CONFLICT (state_code, permit_number) DO UPDATE SET api10 = COALESCE(EXCLUDED.api10, permits.api10),
     operator_id = EXCLUDED.operator_id, approved_date = EXCLUDED.approved_date, permit_type = EXCLUDED.permit_type,
     proposed_depth_ft = EXCLUDED.proposed_depth_ft, location = COALESCE(EXCLUDED.location, permits.location),
     source_record_id = EXCLUDED.source_record_id
   WHERE (permits.approved_date, permits.permit_type, permits.proposed_depth_ft, permits.operator_id)
     IS DISTINCT FROM (EXCLUDED.approved_date, EXCLUDED.permit_type, EXCLUDED.proposed_depth_ft, EXCLUDED.operator_id)
     OR (permits.location IS NULL AND EXCLUDED.location IS NOT NULL)
   RETURNING (xmax = 0) AS inserted"""

WELL_SQL = """INSERT INTO wells (api10, api14, state_code, county_fips, basin_slug, status, well_type, surface, source_record_id)
   VALUES (%(api10)s, %(api14)s, 'TX', %(fips)s, %(basin)s, %(status)s, %(type)s,
     ST_SetSRID(ST_MakePoint(%(lng)s, %(lat)s), 4326), %(source)s)
   ON CONFLICT (api10) DO UPDATE SET status = EXCLUDED.status, well_type = EXCLUDED.well_type,
     surface = EXCLUDED.surface, api14 = COALESCE(EXCLUDED.api14, wells.api14), source_record_id = EXCLUDED.source_record_id
   WHERE (wells.status, wells.well_type) IS DISTINCT FROM (EXCLUDED.status, EXCLUDED.well_type)
     OR wells.surface IS NULL OR NOT ST_Equals(wells.surface, EXCLUDED.surface)
   RETURNING (xmax = 0) AS inserted"""

# Layer lines are NAD27; transform so they sit on NAD83 surface points.
# LATERAL is a reserved word in Postgres, so the column name must be quoted.
LATERAL_SQL = """UPDATE wells SET "lateral" = ST_Transform(ST_SetSRID(ST_GeomFromText(%(wkt)s), 4267), 4326),
     orientation = %(orientation)s::well_orientation
   WHERE api10 = %(api10)s AND ("lateral" IS NULL OR orientation <> %(orientation)s::well_orientation)
   RETURNING false AS inserted"""

WELL_LEASE_SQL = """WITH lease AS (
     INSERT INTO leases (state_code, state_lease_id, district) VALUES ('TX', %(key)s, %(district)s)
     ON CONFLICT (state_code, state_lease_id) DO UPDATE SET district = EXCLUDED.district
     RETURNING id)
   UPDATE wells SET lease_id = (SELECT id FROM lease)
   WHERE api10 = %(api10)s AND lease_id IS DISTINCT FROM (SELECT id FROM lease)
   RETURNING false AS inserted"""

# Names and operators come with every month; only touch the lease when they change.
PRODUCTION_SQL = """WITH touch AS (
     UPDATE leases SET name = %(name)s, operator_id = %(operator)s
     WHERE state_code = 'TX' AND state_lease_id = %(key)s
       AND (name, operator_id) IS DISTINCT FROM (%(name)s::text, %(operator)s::uuid))
   INSERT INTO production_monthly (entity_type, entity_key, lease_id, month, oil_bbl, gas_mcf, source_record_id)
   VALUES ('lease', %(entity)s, (SELECT id FROM leases WHERE state_code = 'TX' AND state_lease_id = %(key)s),
     %(month)s, %(oil)s, %(gas)s, %(source)s)
   ON CONFLICT (entity_type, entity_key, month) DO UPDATE SET oil_bbl = EXCLUDED.oil_bbl, gas_mcf = EXCLUDED.gas_mcf,
     source_record_id = EXCLUDED.source_record_id
   WHERE (production_monthly.oil_bbl, production_monthly.gas_mcf) IS DISTINCT FROM (EXCLUDED.oil_bbl, EXCLUDED.gas_mcf)
   RETURNING (xmax = 0) AS inserted"""


# The well layers carry no operator and many permits carry no coordinates. Fill both from rows we already hold:
# a well's operator is its lease's current operator, and a permit without a position sits on its well's surface point.
LINK_SQL = (
    """UPDATE wells w SET operator_id = l.operator_id FROM leases l
       WHERE w.lease_id = l.id AND l.operator_id IS NOT NULL AND w.operator_id IS DISTINCT FROM l.operator_id""",
    """UPDATE permits p SET location = w.surface FROM wells w
       WHERE p.api10 = w.api10 AND p.location IS NULL AND w.surface IS NOT NULL""",
)


class TxRrcConnector(BaseConnector[Row, Row]):
    name = "tx_rrc"
    parser_version = "tx-rrc-v1"
    tables = ("wells", "permits", "leases", "production_monthly")
    min_interval = 5.0

    def __init__(self, *args: Any, **kwargs: Any) -> None:
        super().__init__(*args, **kwargs)
        self.ctx = _Ctx()
        counties = self.settings.scope.counties_in("TX")
        self.county_codes = {county.county_code for county in counties}
        self.basin_by_code = {county.county_code: county.basin for county in counties}

    # ---------- fetch ----------

    def _raw(self, kind: str, path: Path, url: str) -> RawFile:
        return RawFile(url=url, sha256=sha256_file(path), name=path.name, path=path, meta={"kind": kind})

    def _obtain(self, kind: str, url_key: str, filenames: list[str]) -> list[RawFile]:
        """Use files already in the inbox, else download `filenames` from the configured GoDrive share link."""
        self.inbox.mkdir(parents=True, exist_ok=True)
        existing = sorted(self.inbox.glob(f"{kind}*"), key=lambda path: path.stat().st_mtime, reverse=True)
        if existing:
            return [self._raw(kind, path, path.as_uri()) for path in existing if path.is_file()]
        url = str(self.config.get(url_key, ""))
        if not url:
            return []
        drive = GoDrive(self.http, url)
        raws = []
        try:
            listed = {file.name.lower(): file for file in drive.listing()}
            for filename in filenames:
                file = listed.get(filename.lower())
                if file is None:
                    self.stats.fail(f"{kind}: {filename} is not listed at {url}.")
                    continue
                path = drive.download(file, self.settings.data_dir / "download" / self.name / f"{kind}_{file.name}")
                raws.append(self._raw(kind, path, f"{url}#{file.name}"))
        except FetchError as error:
            self.stats.fail(f"{kind}: {error} Place the file in {self.inbox} with a name starting '{kind}' to load it.")
        return raws

    def fetch(self, mode: Mode, cursor: dict[str, str]) -> list[RawFile]:
        # The PDQ dump is 3.5 GB and RRC rebuilds it monthly, so fetch it on backfill or once per month.
        this_month = date.today().strftime("%Y%m")
        want_pdq = mode == "backfill" or cursor.get("last_pdq_month") != this_month
        found = [
            *self._obtain("well_layers", "well_layers_url", [f"well{code}.zip" for code in sorted(self.county_codes)]),
            *self._obtain("permits", "permits_daily_url", ["daf420.dat"]),
            *(self._obtain("pdq", "pdq_dump_url", ["PDQ_DSV.zip"]) if want_pdq else []),
        ]
        if not found:
            raise FetchError(f"No RRC files could be downloaded or found in {self.inbox}.")
        self._mode = mode
        self._cursor = cursor
        return found

    # ---------- parse ----------

    def parse(self, raw: RawFile) -> Iterator[Row]:
        assert raw.path is not None
        kind = raw.meta["kind"]
        if kind == "permits":
            yield from self._parse_permits(raw.path)
        elif kind == "well_layers":
            yield from self._parse_layers(raw.path)
        else:
            yield from self._parse_pdq(raw.path)

    def _parse_permits(self, path: Path) -> Iterator[PermitRecord]:
        def lines() -> Iterator[str]:
            if zipfile.is_zipfile(path):
                with zipfile.ZipFile(path) as archive:
                    for member in archive.namelist():
                        with archive.open(member) as handle:
                            yield from io.TextIOWrapper(handle, encoding="latin-1")
            else:
                with path.open(encoding="latin-1") as handle:
                    yield from handle

        for record in parse_permit_lines(lines()):
            if record.county_code in self.county_codes:
                yield record

    def _parse_layers(self, path: Path) -> Iterator[WellPoint | WellLine]:
        """Read one county's `wellNNN.zip`, or an archive of several, keeping only configured counties."""
        work = self.settings.data_dir / "work" / "tx_rrc_layers" / path.stem
        shutil.rmtree(work, ignore_errors=True)
        work.mkdir(parents=True)
        with zipfile.ZipFile(path) as archive:
            archive.extractall(work)
        for inner in list(work.rglob("*.zip")):
            if inner.stem.lower()[4:] in self.county_codes:
                with zipfile.ZipFile(inner) as archive:
                    archive.extractall(work / inner.stem)
        shapefiles = {shp.name.lower(): shp for shp in work.rglob("*") if shp.suffix.lower() == ".shp"}
        for code in sorted(self.county_codes):
            if (points := shapefiles.get(f"well{code}s.shp")) is not None:
                yield from parse_well_points(points, code)
            if (lines := shapefiles.get(f"well{code}l.shp")) is not None:
                yield from parse_well_lines(lines)
        shutil.rmtree(work, ignore_errors=True)

    def _parse_pdq(self, path: Path) -> Iterator[LeaseMonth | tuple[str, str]]:
        with zipfile.ZipFile(path) as archive:
            names = {Path(name).name.upper(): name for name in archive.namelist()}

            def table(name: str) -> Iterator[dict[str, str]]:
                member = names.get(f"{name}_DATA_TABLE.DSV")
                if member is None:
                    raise FetchError(f"{name} is missing from the PDQ dump")
                with archive.open(member) as handle:
                    yield from read_dsv(io.TextIOWrapper(handle, encoding="latin-1", newline=""))

            links = well_lease_links(table("OG_WELL_COMPLETION"), self.county_codes)
            yield from links.items()
            months = int(self.config.get("revision_months", 6))
            if self._mode == "backfill" or "last_cycle" not in self._cursor:
                since = str(self.config.get("backfill_start_month", "201901"))
            else:
                last = self._cursor["last_cycle"]
                year, month = int(last[:4]), int(last[4:]) - months
                while month <= 0:
                    year, month = year - 1, month + 12
                since = f"{year}{month:02d}"
            yield from parse_lease_cycle(table("OG_LEASE_CYCLE"), set(links.values()), since)

    # ---------- normalize & load ----------

    def normalize(self, records: Iterable[Row]) -> Iterator[Row]:
        yield from records

    def load(self, conn: Conn, rows: Iterable[Row], source_record_id: str) -> None:
        if self.ctx.resolver is None:
            self.ctx.resolver = OperatorResolver(conn, self.name)
        batch: list[Row] = []
        for row in rows:
            if batch and (type(row) is not type(batch[0]) or len(batch) >= BATCH_SIZE):
                self._load_batch(conn, batch, source_record_id)
                batch = []
            batch.append(row)
        if batch:
            self._load_batch(conn, batch, source_record_id)
        for statement in LINK_SQL:
            conn.execute(statement)

    def _load_batch(self, conn: Conn, batch: list[Row], source_id: str) -> None:
        """Send same-type rows as one pipelined executemany; Supabase is a round trip away, so per-row
        statements cap a load at about 40 rows a second. If any row fails, redo the batch row by row
        so only that row is lost."""
        statements = []
        for row in batch:
            try:
                statements.append((row, self._statement(row, source_id)))  # resolves operators outside the savepoint
            except Exception as error:  # noqa: BLE001
                self.stats.fail(f"{type(row).__name__}: {error}")
        if not statements:
            return
        query = statements[0][1][0]
        try:
            with conn.transaction(), conn.cursor() as cur:
                cur.executemany(query, [params for _, (_, params) in statements], returning=True)
                results = []
                while True:
                    found = cur.fetchone()
                    results.append("skipped" if found is None else "inserted" if found["inserted"] else "updated")
                    if not cur.nextset():
                        break
        except Exception:  # noqa: BLE001
            for row, (one_query, params) in statements:
                try:
                    with conn.transaction():
                        self.stats.count(upsert(conn, one_query, params))
                except Exception as error:  # noqa: BLE001
                    self.stats.fail(f"{type(row).__name__}: {error}")
            return
        for result in results:
            self.stats.count(result)

    def _statement(self, row: Row, source_id: str) -> tuple[str, dict[str, Any]]:
        """One upsert per row, each returning `inserted` (or no row when nothing changed)."""
        resolver = self.ctx.resolver
        assert resolver is not None
        if isinstance(row, PermitRecord):
            return PERMIT_SQL, {
                "permit": row.permit_number, "api10": row.api10,
                "operator": resolver.resolve(row.operator_name, "tx_rrc_p5", row.operator_number or None),
                "fips": "48" + row.county_code, "basin": self.basin_by_code.get(row.county_code),
                "name": f"{display_name(row.lease_name)} {row.well_number}".strip(), "filed": row.received,
                "approved": row.issued, "type": row.application_type, "depth": row.total_depth_ft,
                "location": f"SRID=4326;POINT({row.lng} {row.lat})" if row.lat is not None else None, "source": source_id,
            }
        if isinstance(row, WellPoint):
            return WELL_SQL, {
                "api10": row.api10, "api14": row.api14, "fips": "48" + row.county_code,
                "basin": self.basin_by_code.get(row.county_code), "status": row.status, "type": row.well_type,
                "lng": row.lng, "lat": row.lat, "source": source_id,
            }
        if isinstance(row, WellLine):
            wkt = "LINESTRING(" + ", ".join(f"{x} {y}" for x, y in row.coords) + ")"
            return LATERAL_SQL, {"wkt": wkt, "orientation": row.orientation, "api10": row.api10}
        if isinstance(row, tuple):
            api10, key = row
            return WELL_LEASE_SQL, {"key": key, "district": key.split("-")[1], "api10": api10}
        return PRODUCTION_SQL, {
            "key": row.lease_key, "name": display_name(row.lease_name),
            "operator": resolver.resolve(row.operator_name, "tx_rrc_p5", row.operator_number or None),
            "entity": "TX-" + row.lease_key, "month": row.month, "oil": row.oil_bbl, "gas": row.gas_mcf, "source": source_id,
        }

    def next_cursor(self, cursor: dict[str, str], raws: list[RawFile]) -> dict[str, str]:
        today = date.today()
        month = f"{today.year}{today.month:02d}"
        loaded_pdq = any(raw.meta["kind"] == "pdq" for raw in raws)
        return {**cursor, "last_cycle": month, "last_run": today.isoformat(),
                **({"last_pdq_month": month} if loaded_pdq else {})}

    def quality_checks(self, conn: Conn) -> list[QualityCheck]:
        checks = [
            null_rate(conn, "wells", "surface", "state_code = 'TX'", 0.02),
            null_rate(conn, "wells", "operator_id", "state_code = 'TX' AND status = 'producing'", 0.5),
            null_rate(conn, "permits", "location", "state_code = 'TX'", 0.25),
            invalid_coordinates(conn, "wells", "surface", "state_code = 'TX'"),
            invalid_coordinates(conn, "permits", "location", "state_code = 'TX'"),
            duplicate_api(conn),
        ]
        if self.ctx.resolver and self.ctx.resolver.reviews:
            log.info("operators.review_queued", count=self.ctx.resolver.reviews)
        return checks
