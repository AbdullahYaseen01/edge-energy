"""Pure parsers for Texas RRC bulk files. No I/O beyond the paths and lines they are given."""

from __future__ import annotations

import csv
import io
from collections.abc import Iterable, Iterator
from dataclasses import dataclass
from datetime import date
from pathlib import Path

import shapefile

from ingestion.normalize import normalize_api, parse_date, rrc_status

# ---------- drilling permits (Drilling Permit Master and Trailer, manual OGA049) ----------

RECORD_LENGTH = 510


@dataclass
class PermitRecord:
    permit_number: str
    county_code: str
    lease_name: str
    well_number: str
    district: str
    operator_number: str
    operator_name: str | None
    total_depth_ft: int | None
    application_type: str
    received: date | None
    issued: date | None
    horizontal: bool
    directional: bool
    api10: str | None
    lat: float | None = None
    lng: float | None = None


def _field(line: str, start: int, length: int) -> str:
    """1-based start position, as the RRC manuals print them."""
    return line[start - 1 : start - 1 + length]


def _date_parts(line: str, start: int) -> date | None:
    return parse_date(_field(line, start, 8))


def _int(text: str) -> int | None:
    text = text.strip()
    return int(text) if text.isdigit() and int(text) > 0 else None


def _coord(text: str) -> tuple[float | None, float | None]:
    """Record 14 text after "14:": longitude then latitude in decimal degrees."""
    try:
        lng, lat = (float(part) for part in text.split())
    except ValueError:
        return None, None
    return lng, lat


APPLICATION_TYPES = {
    "01": "drill",
    "05": "other",
    "07": "re-enter",
    "09": "field transfer",
    "11": "directional/sidetrack",
    "12": "horizontal drill",
    "13": "horizontal sidetrack",
    "14": "recompletion",
    "15": "reclass",
}


def parse_permit_lines(lines: Iterable[str]) -> Iterator[PermitRecord]:
    """Group 01 (status root), 02 (permit), and 14 (surface GIS) records into one permit each.

    Positions are checked against a real daf420.dat: the 02 fields sit two bytes before the printed
    copybook's, the API is the record's last 8 bytes, and record 14 is text, "14: <lng>  <lat>" in
    decimal degrees. Values that fail validation are dropped, never guessed.
    """
    root: dict[str, str] = {}
    current: PermitRecord | None = None
    for raw in lines:
        line = raw.rstrip("\r\n").ljust(RECORD_LENGTH)
        kind = line[:2]
        if kind == "01":
            if current:
                yield current
                current = None
            root = {
                "operator_name": _field(line, 67, 32).strip(),
                "well_number": _field(line, 157, 6).strip(),
            }
        elif kind == "02":
            if current:
                yield current
            county = _field(line, 12, 3)
            api_digits = _field(line, 503, 8).strip()
            api = normalize_api(api_digits, "TX") if len(api_digits) == 8 and api_digits[:3] == county else None
            current = PermitRecord(
                permit_number=_field(line, 3, 7).strip().lstrip("0"),
                county_code=county,
                lease_name=_field(line, 15, 32).strip(),
                well_number=_field(line, 49, 6).strip() or root.get("well_number", ""),
                district=_field(line, 47, 2),
                operator_number=_field(line, 60, 6).strip(),
                operator_name=root.get("operator_name") or None,
                total_depth_ft=_int(_field(line, 55, 5)),
                application_type=APPLICATION_TYPES.get(_field(line, 66, 2), _field(line, 66, 2).strip()),
                received=_date_parts(line, 122),
                issued=_date_parts(line, 130),
                directional=_field(line, 482, 1) == "Y",
                horizontal=_field(line, 494, 1) == "Y",
                api10=api.api10 if api else None,
            )
        elif kind == "14" and current and current.lat is None:
            lng, lat = _coord(line[3:])
            if lng is not None and lat is not None and -106.7 <= lng <= -93.5 and 25.8 <= lat <= 36.6:
                current.lng, current.lat = lng, lat
    if current:
        yield current


# ---------- well layers (Digital Map Information User Guide) ----------


@dataclass
class WellPoint:
    api10: str
    api14: str | None
    county_code: str
    symnum: int | None
    status: str
    well_type: str
    lat: float
    lng: float
    datum: str


@dataclass
class WellLine:
    api10: str
    coords: list[tuple[float, float]]
    orientation: str


def _record_dict(reader: shapefile.Reader, record: shapefile._Record) -> dict[str, object]:
    names = [field[0] for field in reader.fields[1:]]
    return dict(zip(names, list(record), strict=False))


def parse_well_points(shp: Path, county_code: str) -> Iterator[WellPoint]:
    """well<fips>s.shp surface points. Prefers NAD83 attributes; falls back to the NAD27 geometry."""
    with shapefile.Reader(str(shp)) as reader:
        for shape_record in reader.iterShapeRecords():
            attrs = _record_dict(reader, shape_record.record)
            api = normalize_api(str(attrs.get("APINUM") or attrs.get("API") or ""), "TX")
            if api is None:
                continue
            lat83, lng83 = attrs.get("LAT83"), attrs.get("LONG83")
            if isinstance(lat83, float) and isinstance(lng83, float) and lat83 and lng83:
                lat, lng, datum = lat83, lng83, "NAD83"
            elif shape_record.shape.points:
                lng, lat = shape_record.shape.points[0]
                datum = "NAD27"
            else:
                continue
            symnum_raw = attrs.get("SYMNUM")
            symnum = int(symnum_raw) if isinstance(symnum_raw, int | float) else None
            status, well_type = rrc_status(symnum)
            yield WellPoint(api.api10, api.api14, county_code, symnum, status, well_type, float(lat), float(lng), datum)


def parse_well_lines(shp: Path) -> Iterator[WellLine]:
    """well<fips>l.shp surface-to-bottom lines (laterals). STCODE position 1: D/H/W."""
    with shapefile.Reader(str(shp)) as reader:
        for shape_record in reader.iterShapeRecords():
            attrs = _record_dict(reader, shape_record.record)
            # Line-layer API10 is county(3) + unique(5) + sidetrack(2), with no state prefix.
            api = normalize_api(str(attrs.get("API10") or attrs.get("API") or "")[:8], "TX")
            points = [(float(x), float(y)) for x, y in shape_record.shape.points]
            if api is None or len(points) < 2:
                continue
            code = str(attrs.get("STCODE") or "")[:1]
            orientation = {"H": "horizontal", "D": "directional", "W": "vertical"}.get(code, "unknown")
            yield WellLine(api.api10, points, orientation)


# ---------- PDQ dump ('}'-delimited, header row, no quoting) ----------


def read_dsv(stream: io.TextIOBase | Iterable[str]) -> Iterator[dict[str, str]]:
    reader = csv.reader(stream, delimiter="}", quoting=csv.QUOTE_NONE)
    header = next(reader, None)
    if header is None:
        return
    header = [name.strip() for name in header]
    for row in reader:
        if len(row) != len(header):
            continue
        yield {key: value.strip() for key, value in zip(header, row, strict=True)}


@dataclass
class LeaseMonth:
    lease_key: str  # "<O|G>-<district>-<lease_no>"
    month: date
    oil_bbl: float
    gas_mcf: float
    lease_name: str
    operator_number: str
    operator_name: str


def lease_key(oil_gas_code: str, district: str, lease_no: str) -> str:
    return f"{oil_gas_code.strip().upper()}-{district.strip().zfill(2)}-{lease_no.strip().lstrip('0') or '0'}"


def _num(text: str) -> float:
    try:
        return float(text) if text else 0.0
    except ValueError:
        return 0.0


def parse_lease_cycle(rows: Iterable[dict[str, str]], leases: set[str], since: str) -> Iterator[LeaseMonth]:
    """OG_LEASE_CYCLE rows for the given leases from YYYYMM `since` on. Oil = oil + condensate,
    gas = gas-well gas + casinghead gas (BBL and MCF per the PDQ manual)."""
    from ingestion.normalize import month_start

    for row in rows:
        cycle = row.get("CYCLE_YEAR_MONTH", "")
        if cycle < since:
            continue
        key = lease_key(row.get("OIL_GAS_CODE", ""), row.get("DISTRICT_NO", ""), row.get("LEASE_NO", ""))
        if key not in leases:
            continue
        month = month_start(cycle)
        if month is None:
            continue
        volumes = [row.get(field, "").strip() for field in ("LEASE_OIL_PROD_VOL", "LEASE_COND_PROD_VOL", "LEASE_GAS_PROD_VOL", "LEASE_CSGD_PROD_VOL")]
        if not any(volumes):
            continue  # the operator has not reported this month yet; a blank is not a zero
        yield LeaseMonth(
            lease_key=key,
            month=month,
            oil_bbl=_num(row.get("LEASE_OIL_PROD_VOL", "")) + _num(row.get("LEASE_COND_PROD_VOL", "")),
            gas_mcf=_num(row.get("LEASE_GAS_PROD_VOL", "")) + _num(row.get("LEASE_CSGD_PROD_VOL", "")),
            lease_name=row.get("LEASE_NAME", ""),
            operator_number=row.get("OPERATOR_NO", ""),
            operator_name=row.get("OPERATOR_NAME", ""),
        )


def well_lease_links(rows: Iterable[dict[str, str]], county_codes: set[str]) -> dict[str, str]:
    """OG_WELL_COMPLETION -> {api10: lease_key} for wells in the configured counties."""
    links: dict[str, str] = {}
    for row in rows:
        county = row.get("API_COUNTY_CODE", "").zfill(3)
        if county not in county_codes:
            continue
        api = normalize_api(county + row.get("API_UNIQUE_NO", "").zfill(5), "TX")
        if api:
            links[api.api10] = lease_key(row.get("OIL_GAS_CODE", ""), row.get("DISTRICT_NO", ""), row.get("LEASE_NO", ""))
    return links
