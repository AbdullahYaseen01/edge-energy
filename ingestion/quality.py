"""Post-load data quality checks. Failures are written to ingestion_runs.quality_checks."""

from __future__ import annotations

from ingestion.base import QualityCheck
from ingestion.db import Conn

# Generous box around Texas and Louisiana; points outside it are bad coordinates or datum errors.
TX_LA_BOX = (-107.0, 25.5, -88.5, 36.6)


def table_counts(conn: Conn, tables: tuple[str, ...]) -> dict[str, int]:
    counts: dict[str, int] = {}
    for table in tables:
        row = conn.execute(f"SELECT count(*)::int AS n FROM {table}").fetchone()  # noqa: S608 - fixed identifiers
        counts[table] = int(row["n"]) if row else 0
    return counts


def row_count_delta(before: dict[str, int], after: dict[str, int]) -> list[QualityCheck]:
    """Loads only upsert, so a table that shrank means something deleted rows outside the pipeline."""
    checks = []
    for table, prior in before.items():
        current = after.get(table, 0)
        checks.append(
            QualityCheck(f"row_count:{table}", current >= prior, f"{prior} -> {current} ({current - prior:+d})")
        )
    return checks


def null_rate(conn: Conn, table: str, column: str, where: str, max_rate: float) -> QualityCheck:
    row = conn.execute(
        f"SELECT count(*)::int AS n, count(*) FILTER (WHERE {column} IS NULL)::int AS nulls FROM {table} WHERE {where}"  # noqa: S608
    ).fetchone()
    total = int(row["n"]) if row else 0
    nulls = int(row["nulls"]) if row else 0
    rate = nulls / total if total else 0.0
    return QualityCheck(f"null_rate:{table}.{column}", rate <= max_rate, f"{rate:.1%} null of {total} (max {max_rate:.0%})")


def invalid_coordinates(conn: Conn, table: str, column: str, where: str) -> QualityCheck:
    west, south, east, north = TX_LA_BOX
    row = conn.execute(
        f"""SELECT count(*)::int AS n FROM {table} WHERE {where} AND {column} IS NOT NULL
            AND NOT ({column} && ST_MakeEnvelope(%s, %s, %s, %s, 4326))""",  # noqa: S608
        (west, south, east, north),
    ).fetchone()
    bad = int(row["n"]) if row else 0
    return QualityCheck(f"invalid_coordinates:{table}.{column}", bad == 0, f"{bad} points outside TX/LA")


def duplicate_api(conn: Conn) -> QualityCheck:
    """api10 is unique by constraint; this catches the same 14-digit API on two well rows."""
    row = conn.execute(
        "SELECT count(*)::int AS n FROM (SELECT api14 FROM wells WHERE api14 IS NOT NULL GROUP BY api14 HAVING count(*) > 1) d"
    ).fetchone()
    dupes = int(row["n"]) if row else 0
    return QualityCheck("duplicate_api", dupes == 0, f"{dupes} duplicated API-14 numbers")
