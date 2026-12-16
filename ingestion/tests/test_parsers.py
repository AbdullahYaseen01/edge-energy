import io
import json
from datetime import date
from pathlib import Path

import shapefile

from ingestion.base import RawFile
from ingestion.config import load_settings
from ingestion.connectors.boundaries.connector import BoundariesConnector
from ingestion.connectors.eia.connector import EiaConnector
from ingestion.connectors.tx_rrc.parsers import (
    lease_key,
    parse_lease_cycle,
    parse_permit_lines,
    parse_well_lines,
    parse_well_points,
    read_dsv,
    well_lease_links,
)

FIXTURES = Path(__file__).parent / "fixtures"


def _raw(name: str) -> RawFile:
    body = (FIXTURES / name).read_bytes()
    return RawFile(url=name, sha256="x", name=name, content=body)


# ---------- EIA ----------


def test_eia_parses_real_api_responses_into_benchmarks() -> None:
    connector = EiaConnector(load_settings())
    rows = list(connector.normalize(connector.parse(_raw("eia_wti.json")))) + list(
        connector.normalize(connector.parse(_raw("eia_hh.json")))
    )
    assert {row.benchmark for row in rows} == {"wti", "henry_hub"}
    hh = {row.date: row.price for row in rows if row.benchmark == "henry_hub"}
    assert hh[date(2026, 11, 20)] == 3.29  # value arrives as the string "3.29"
    assert all(row.price > 0 for row in rows)


def test_eia_skips_blank_values_and_unknown_series() -> None:
    connector = EiaConnector(load_settings())
    payload = {"response": {"data": [
        {"period": "2026-01-02", "series": "RWTC", "value": None},
        {"period": "2026-01-02", "series": "RBRTE", "value": "80.1"},
        {"period": "2026-01-03", "series": "RWTC", "value": "71.5"},
    ]}}
    raw = RawFile(url="x", sha256="x", content=json.dumps(payload).encode())
    rows = list(connector.normalize(connector.parse(raw)))
    assert [(row.date, row.price) for row in rows] == [(date(2026, 1, 3), 71.5)]
    assert connector.stats.skipped == 2


def test_eia_cursor_tracks_latest_period() -> None:
    connector = EiaConnector(load_settings())
    cursor = connector.next_cursor({}, [_raw("eia_wti.json"), _raw("eia_hh.json")])
    periods = [item["period"] for item in json.loads((FIXTURES / "eia_hh.json").read_bytes())["response"]["data"]]
    assert cursor["last_period"] == max(periods)


# ---------- boundaries ----------


def test_boundaries_keeps_configured_counties_and_tags_basins() -> None:
    connector = BoundariesConnector(load_settings())
    raw = _raw("tiger_counties.geojson")
    raw.meta["layer"] = "counties"
    rows = list(connector.normalize(connector.parse(raw)))
    by_fips = {row.key: row for row in rows}
    assert set(by_fips) == {"48301", "22017"}
    assert by_fips["22017"].kind == "parish" and by_fips["22017"].basin_slug == "haynesville"
    assert by_fips["48301"].basin_slug == "permian"
    assert json.loads(by_fips["48301"].geometry_json)["type"] in {"Polygon", "MultiPolygon"}


def test_boundaries_maps_eia_play_to_basin() -> None:
    connector = BoundariesConnector(load_settings())
    raw = _raw("eia_plays.geojson")
    raw.meta["layer"] = "plays"
    rows = list(connector.normalize(connector.parse(raw)))
    assert [(row.key, row.basin_slug) for row in rows] == [("Barnett", "barnett")]


# ---------- TX RRC drilling permits ----------


def _put(line: list[str], start: int, text: str) -> None:
    line[start - 1 : start - 1 + len(text)] = list(text)


def _permit_records() -> list[str]:
    root = [" "] * 510
    _put(root, 1, "01")
    _put(root, 67, "COMSTOCK OIL & GAS, LLC")
    permit = [" "] * 510
    _put(permit, 1, "02")
    _put(permit, 5, "0912345")
    _put(permit, 14, "365")
    _put(permit, 17, "BOSWELL UNIT")
    _put(permit, 49, "06")
    _put(permit, 51, "  3H  ")
    _put(permit, 57, "17250")
    _put(permit, 62, "172345")
    _put(permit, 68, "01")
    _put(permit, 124, "20261201")
    _put(permit, 132, "20261210")
    _put(permit, 496, "Y")
    _put(permit, 503, "36512345")
    gis = [" "] * 510
    _put(gis, 1, "14")
    _put(gis, 3, "000943000000")  # 94.3 W
    _put(gis, 15, "000321600000")  # 32.16 N
    other_county = permit.copy()
    _put(other_county, 5, "0999999")
    _put(other_county, 503, "00000000")
    bad_gis = [" "] * 510
    _put(bad_gis, 1, "14")
    _put(bad_gis, 3, "000010000000")  # 1.0 W: outside Texas, must be dropped
    _put(bad_gis, 15, "000321600000")
    return ["".join(root), "".join(permit), "".join(gis), "".join(other_county), "".join(bad_gis)]


def test_permit_fixed_width_records() -> None:
    first, second = list(parse_permit_lines(_permit_records()))
    assert first.permit_number == "0912345"
    assert first.county_code == "365"
    assert first.operator_name == "COMSTOCK OIL & GAS, LLC"
    assert first.well_number == "3H"
    assert first.total_depth_ft == 17250
    assert first.application_type == "drill"
    assert (first.received, first.issued) == (date(2026, 12, 1), date(2026, 12, 10))
    assert first.horizontal and not first.directional
    assert first.api10 == "4236512345"
    assert (first.lng, first.lat) == (-94.3, 32.16)
    # A zero API and an out-of-state coordinate are dropped rather than stored.
    assert second.permit_number == "0999999"
    assert second.api10 is None
    assert second.lat is None


# ---------- TX RRC well layers ----------


def _write_layers(folder: Path) -> tuple[Path, Path]:
    points = folder / "well365s"
    with shapefile.Writer(str(points), shapeType=shapefile.POINT) as writer:
        writer.field("API", "C", 8)
        writer.field("APINUM", "C", 12)
        writer.field("SYMNUM", "N", 5)
        writer.field("LAT83", "N", 18, 8)
        writer.field("LONG83", "N", 18, 8)
        writer.point(-94.31, 32.17)
        writer.record("36512345", "423651234500", 5, 32.1701, -94.3102)
        writer.point(-94.2, 32.0)
        writer.record("36500001", "", 7, 0, 0)  # no NAD83 attrs: falls back to geometry
        writer.point(-94.2, 32.0)
        writer.record("", "", 4, 0, 0)  # no API: skipped
    lines = folder / "well365l"
    with shapefile.Writer(str(lines), shapeType=shapefile.POLYLINE) as writer:
        writer.field("API10", "C", 10)
        writer.field("STCODE", "C", 2)
        writer.line([[[-94.31, 32.17], [-94.31, 32.12]]])
        writer.record("3651234500", "H1")
    return points.with_suffix(".shp"), lines.with_suffix(".shp")


def test_well_layer_points_and_lines(tmp_path: Path) -> None:
    point_shp, line_shp = _write_layers(tmp_path)
    wells = list(parse_well_points(point_shp, "365"))
    assert [(well.api10, well.status, well.well_type, well.datum) for well in wells] == [
        ("4236512345", "producing", "gas", "NAD83"),
        ("4236500001", "plugged", "oil", "NAD27"),
    ]
    assert (wells[0].lat, wells[0].lng) == (32.1701, -94.3102)
    (line,) = list(parse_well_lines(line_shp))
    assert line.api10 == "4236512345" and line.orientation == "horizontal" and len(line.coords) == 2


# ---------- TX RRC PDQ dump ----------

COMPLETIONS = """OIL_GAS_CODE}DISTRICT_NO}LEASE_NO}WELL_NO}API_COUNTY_CODE}API_UNIQUE_NO
G}06}281234}3H}365}12345
O}08}41234}1}329}00042
O}08}41235}1}001}00099
"""

LEASE_CYCLE = """OIL_GAS_CODE}DISTRICT_NO}LEASE_NO}CYCLE_YEAR_MONTH}OPERATOR_NO}OPERATOR_NAME}LEASE_NAME}LEASE_OIL_PROD_VOL}LEASE_GAS_PROD_VOL}LEASE_COND_PROD_VOL}LEASE_CSGD_PROD_VOL
G}06}281234}202609}172345}COMSTOCK OIL & GAS, LLC}BOSWELL UNIT}0}410000}120}
O}08}041234}202609}999001}DIAMONDBACK E&P LLC}SCHARBAUER}9100}0}0}15200
O}08}41234}201801}999001}DIAMONDBACK E&P LLC}SCHARBAUER}1}1}1}1
O}08}41235}202609}999001}DIAMONDBACK E&P LLC}OUT OF SCOPE}5}5}5}5
G}06}281234}short row
"""


def test_pdq_dsv_links_wells_to_leases_and_sums_volumes() -> None:
    links = well_lease_links(read_dsv(io.StringIO(COMPLETIONS)), {"365", "329"})
    assert links == {"4236512345": "G-06-281234", "4232900042": "O-08-41234"}
    months = list(parse_lease_cycle(read_dsv(io.StringIO(LEASE_CYCLE)), set(links.values()), "201901"))
    by_key = {(month.lease_key, month.month): month for month in months}
    assert set(by_key) == {("G-06-281234", date(2026, 9, 1)), ("O-08-41234", date(2026, 9, 1))}
    gas = by_key[("G-06-281234", date(2026, 9, 1))]
    assert (gas.oil_bbl, gas.gas_mcf) == (120.0, 410000.0)  # condensate counts as oil
    oil = by_key[("O-08-41234", date(2026, 9, 1))]
    assert (oil.oil_bbl, oil.gas_mcf) == (9100.0, 15200.0)  # casinghead counts as gas; leading zero ignored


def test_lease_key_is_stable_across_padding() -> None:
    assert lease_key("o", "8", "041234") == lease_key("O", "08", "41234") == "O-08-41234"
