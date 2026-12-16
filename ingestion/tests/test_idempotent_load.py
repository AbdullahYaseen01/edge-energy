"""Re-running a load must not create duplicates. Needs a migrated PostGIS database:

    TEST_DATABASE_URL=postgres://... pytest ingestion/tests/test_idempotent_load.py

Everything runs inside one transaction that is rolled back, so it is safe against a dev database.
"""

import os
from datetime import date

import pytest

from ingestion.config import load_settings
from ingestion.connectors.eia.connector import EiaConnector, PriceRow
from ingestion.connectors.tx_rrc.connector import TxRrcConnector
from ingestion.connectors.tx_rrc.parsers import LeaseMonth, PermitRecord, WellLine, WellPoint

URL = os.environ.get("TEST_DATABASE_URL")
pytestmark = pytest.mark.skipif(not URL, reason="TEST_DATABASE_URL is not set")


@pytest.fixture
def conn():  # type: ignore[no-untyped-def]
    from ingestion.db import connect

    assert URL
    with connect(URL) as connection:
        transaction = connection.transaction()
        transaction.__enter__()
        source = connection.execute(
            "INSERT INTO source_records (source_system, source_url, payload_hash, parser_version) VALUES ('test','t','h','v') RETURNING id::text AS id"
        ).fetchone()
        connection.source_id = source["id"]  # type: ignore[attr-defined]
        yield connection
        transaction.__exit__(RuntimeError, RuntimeError("rollback"), None)


def _count(conn, table: str) -> int:  # type: ignore[no-untyped-def]
    return int(conn.execute(f"SELECT count(*)::int AS n FROM {table}").fetchone()["n"])


def test_price_reload_is_idempotent(conn) -> None:  # type: ignore[no-untyped-def]
    rows = [PriceRow(date=date(1999, 1, 4), benchmark="wti", price=12.5), PriceRow(date=date(1999, 1, 4), benchmark="henry_hub", price=1.9)]
    first = EiaConnector(load_settings())
    first.load(conn, rows, conn.source_id)
    before = _count(conn, "commodity_prices")
    second = EiaConnector(load_settings())
    second.load(conn, rows, conn.source_id)
    assert (first.stats.inserted, second.stats.inserted, second.stats.skipped) == (2, 0, 2)
    assert _count(conn, "commodity_prices") == before
    third = EiaConnector(load_settings())
    third.load(conn, [PriceRow(date=date(1999, 1, 4), benchmark="wti", price=12.75)], conn.source_id)
    assert third.stats.updated == 1


def test_rrc_reload_is_idempotent(conn) -> None:  # type: ignore[no-untyped-def]
    rows = [
        WellPoint("4236599991", None, "365", 5, "producing", "gas", 32.17, -94.31, "NAD83"),
        WellLine("4236599991", [(-94.31, 32.17), (-94.31, 32.12)], "horizontal"),
        WellLine("4236599991", [(-94.31, 32.17)], "horizontal"),  # one point is not a line: fails alone
        PermitRecord("9999991", "365", "TEST UNIT", "1H", "06", "990001", "Test Operating, LLC", 15000, "drill",
                     date(2026, 1, 2), date(2026, 1, 9), True, False, "4236599991", 32.17, -94.31),
        ("4236599991", "G-06-999991"),
        LeaseMonth("G-06-999991", date(2026, 1, 1), 10.0, 5000.0, "TEST UNIT", "990001", "TEST OPERATING LLC"),
    ]
    tables = ("wells", "permits", "leases", "production_monthly", "operators")
    first = TxRrcConnector(load_settings())
    first.load(conn, list(rows), conn.source_id)
    assert first.stats.failed == 1
    assert conn.execute("SELECT \"lateral\" IS NOT NULL AS ok FROM wells WHERE api10 = '4236599991'").fetchone()["ok"]
    counts = {table: _count(conn, table) for table in tables}
    again = TxRrcConnector(load_settings())
    again.load(conn, list(rows), conn.source_id)
    assert {table: _count(conn, table) for table in tables} == counts
    assert again.stats.inserted == 0 and again.stats.failed == 1
    production = conn.execute(
        "SELECT l.operator_id IS NOT NULL AS has_operator FROM production_monthly p JOIN leases l ON l.id = p.lease_id WHERE p.entity_key = 'TX-G-06-999991'"
    ).fetchone()
    assert production is not None and production["has_operator"]
    # "Test Operating, LLC" and "TEST OPERATING LLC" resolve to one operator.
    assert _count(conn, "operators") == counts["operators"]
