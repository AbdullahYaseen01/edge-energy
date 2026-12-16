"""CLI: python -m ingestion run <source|all> [--backfill|--incremental] | status | schedule"""

from __future__ import annotations

import argparse
import sys

from ingestion.config import load_settings
from ingestion.connectors import ORDER, REGISTRY
from ingestion.db import connect
from ingestion.runner import run_connector


def cmd_run(source: str, mode: str) -> int:
    settings = load_settings()
    names = ORDER if source == "all" else [source]
    unknown = [name for name in names if name not in REGISTRY]
    if unknown:
        print(f"Unknown source: {', '.join(unknown)}. Choose from: {', '.join(ORDER)}, all", file=sys.stderr)
        return 2
    failed = 0
    for name in names:
        result = run_connector(settings, REGISTRY[name](settings), mode)  # type: ignore[arg-type]
        print(f"{name}: {result.status} {result.stats.as_counts()}")
        failed += result.status == "failed"
    return 1 if failed else 0


def cmd_status() -> int:
    settings = load_settings()
    if not settings.database_url:
        print("DATABASE_URL is not set.", file=sys.stderr)
        return 2
    with connect(settings.database_url, autocommit=True) as conn:
        rows = conn.execute(
            """SELECT DISTINCT ON (source) source, status::text AS status, mode, started_at, finished_at,
                 rows_inserted, rows_updated, rows_skipped, rows_failed, error_log->>0 AS first_error
               FROM ingestion_runs ORDER BY source, started_at DESC"""
        ).fetchall()
    seen = {row["source"]: row for row in rows}
    for name in ORDER:
        row = seen.get(name)
        if row is None:
            print(f"{name:<11} never run")
            continue
        print(
            f"{name:<11} {row['status']:<8} {row['mode']:<11} {row['started_at']:%Y-%m-%d %H:%M} "
            f"+{row['rows_inserted']} ~{row['rows_updated']} ={row['rows_skipped']} !{row['rows_failed']}"
            + (f"  {row['first_error']}" if row["first_error"] else "")
        )
    return 0


def cmd_seed() -> int:
    """Load the real-data fixtures (EIA prices, two Census counties, the Barnett play) without network access."""
    from pathlib import Path
    from typing import Any

    from ingestion.base import BaseConnector, RawFile
    from ingestion.connectors.boundaries.connector import BoundariesConnector
    from ingestion.connectors.eia.connector import EiaConnector
    from ingestion.db import finish_run, record_source, start_run
    from ingestion.http import sha256_bytes

    settings = load_settings()
    if not settings.database_url:
        print("DATABASE_URL is not set.", file=sys.stderr)
        return 2
    fixtures = Path(__file__).parent / "tests" / "fixtures"
    plan: list[tuple[type[BaseConnector[Any, Any]], str, dict[str, str]]] = [
        (EiaConnector, "eia_wti.json", {}),
        (EiaConnector, "eia_hh.json", {}),
        (BoundariesConnector, "tiger_counties.geojson", {"layer": "counties"}),
        (BoundariesConnector, "eia_plays.geojson", {"layer": "plays"}),
    ]
    with connect(settings.database_url, autocommit=True) as meta, connect(settings.database_url) as conn:
        for connector_cls, name, extra in plan:
            connector = connector_cls(settings)
            run_id = start_run(meta, connector.name, "seed")
            body = (fixtures / name).read_bytes()
            raw = RawFile(url=f"fixture:{name}", sha256=sha256_bytes(body), name=name, content=body, meta=dict(extra))
            with conn.transaction():
                source_id, _ = record_source(conn, connector.name, raw.url, raw.sha256, connector.parser_version, run_id)
                connector.load(conn, connector.normalize(connector.parse(raw)), source_id)
            finish_run(meta, run_id, "success", connector.stats.as_counts(), connector.stats.errors, [])
            connector.http.close()
            print(f"{name}: {connector.stats.as_counts()}")
        meta.execute("SELECT app.refresh_activity_aggregates()")
    return 0


def cmd_schedule() -> int:
    from apscheduler.schedulers.blocking import BlockingScheduler

    settings = load_settings()
    scheduler = BlockingScheduler(timezone="America/Chicago")
    for name, cron in settings.schedule.items():
        scheduler.add_job(cmd_run, "cron", args=[name, "incremental"], id=name, max_instances=1, coalesce=True, **cron)
    print(f"Scheduled: {', '.join(settings.schedule)}. Ctrl+C to stop.")
    scheduler.start()
    return 0


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="python -m ingestion")
    sub = parser.add_subparsers(dest="command", required=True)
    run = sub.add_parser("run", help="run one source or all")
    run.add_argument("source")
    group = run.add_mutually_exclusive_group()
    group.add_argument("--backfill", action="store_true")
    group.add_argument("--incremental", action="store_true")
    sub.add_parser("status", help="last run per source")
    sub.add_parser("schedule", help="run the APScheduler loop")
    sub.add_parser("seed", help="load the small real-data fixtures for local development")
    args = parser.parse_args(argv)
    if args.command == "run":
        return cmd_run(args.source, "backfill" if args.backfill else "incremental")
    if args.command == "status":
        return cmd_status()
    if args.command == "seed":
        return cmd_seed()
    return cmd_schedule()


if __name__ == "__main__":
    raise SystemExit(main())
