from __future__ import annotations

from typing import Any

import psycopg
from psycopg.rows import dict_row
from psycopg.types.json import Jsonb

Conn = psycopg.Connection[dict[str, Any]]


def connect(url: str, autocommit: bool = False) -> Conn:
    # prepare_threshold=None keeps this compatible with Supabase's transaction pooler.
    return psycopg.connect(url, row_factory=dict_row, autocommit=autocommit, prepare_threshold=None)


def upsert(conn: Conn, query: str, params: tuple[Any, ...] | dict[str, Any]) -> str:
    """Run an INSERT ... ON CONFLICT DO UPDATE ... WHERE <changed> RETURNING (xmax = 0) AS inserted.

    Returns "inserted", "updated", or "skipped" (the row existed and nothing changed).
    """
    row = conn.execute(query, params).fetchone()
    if row is None:
        return "skipped"
    return "inserted" if row["inserted"] else "updated"


def start_run(conn: Conn, source: str, mode: str) -> str:
    row = conn.execute(
        "INSERT INTO ingestion_runs (source, mode, status) VALUES (%s, %s, 'running') RETURNING id::text AS id",
        (source, mode),
    ).fetchone()
    assert row is not None
    return str(row["id"])


def finish_run(
    conn: Conn,
    run_id: str,
    status: str,
    counts: dict[str, int],
    errors: list[str],
    checks: list[dict[str, Any]],
) -> None:
    conn.execute(
        """UPDATE ingestion_runs SET status = %s, finished_at = now(), rows_inserted = %s, rows_updated = %s,
             rows_skipped = %s, rows_failed = %s, error_log = %s, quality_checks = %s WHERE id = %s""",
        (
            status,
            counts.get("inserted", 0),
            counts.get("updated", 0),
            counts.get("skipped", 0),
            counts.get("failed", 0),
            Jsonb(errors[:200]),
            Jsonb(checks),
            run_id,
        ),
    )


def read_cursor(conn: Conn, source: str) -> dict[str, str]:
    row = conn.execute("SELECT cursor FROM ingestion_cursors WHERE source = %s", (source,)).fetchone()
    return dict(row["cursor"]) if row else {}


def write_cursor(conn: Conn, source: str, cursor: dict[str, str]) -> None:
    conn.execute(
        """INSERT INTO ingestion_cursors (source, cursor) VALUES (%s, %s)
           ON CONFLICT (source) DO UPDATE SET cursor = EXCLUDED.cursor""",
        (source, Jsonb(cursor)),
    )


def record_source(
    conn: Conn, system: str, url: str, payload_hash: str, parser_version: str, run_id: str
) -> tuple[str, bool]:
    """Insert or find the lineage row for one fetched payload. Returns (id, already_seen)."""
    row = conn.execute(
        """INSERT INTO source_records (source_system, source_url, payload_hash, parser_version, ingestion_run_id)
           VALUES (%s, %s, %s, %s, %s)
           ON CONFLICT (source_system, payload_hash, parser_version) DO UPDATE SET fetched_at = now()
           RETURNING id::text AS id, (xmax = 0) AS inserted""",
        (system, url, payload_hash, parser_version, run_id),
    ).fetchone()
    assert row is not None
    return str(row["id"]), not row["inserted"]
