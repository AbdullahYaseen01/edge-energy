from __future__ import annotations

import time
from dataclasses import dataclass

from ingestion.base import BaseConnector, LoadStats, Mode, QualityCheck
from ingestion.config import Settings
from ingestion.db import connect, finish_run, read_cursor, record_source, start_run, write_cursor
from ingestion.logging import log
from ingestion.quality import row_count_delta, table_counts


@dataclass
class RunResult:
    source: str
    run_id: str
    status: str
    stats: LoadStats
    checks: list[QualityCheck]


def run_connector(settings: Settings, connector: BaseConnector[object, object], mode: Mode) -> RunResult:
    """Run one connector end to end.

    The run row is written on its own autocommit connection so it survives a rollback. All data writes
    happen in one transaction: a failure leaves the database as it was before the run.
    """
    if not settings.database_url:
        raise SystemExit("DATABASE_URL is not set. Copy .env.example to .env.local and fill it in.")
    name = connector.name
    started = time.monotonic()
    with connect(settings.database_url, autocommit=True) as meta:
        run_id = start_run(meta, name, mode)
        log.info("run.start", source=name, mode=mode, run_id=run_id)
        stats = connector.stats
        checks: list[QualityCheck] = []
        try:
            with connect(settings.database_url) as conn, conn.transaction():
                before = table_counts(conn, connector.tables)
                cursor = read_cursor(conn, name)
                raws = connector.fetch(mode, cursor)
                for raw in raws:
                    source_id, seen = record_source(conn, name, raw.url, raw.sha256, connector.parser_version, run_id)
                    if seen and mode == "incremental":
                        log.info("file.unchanged", source=name, file=raw.name or raw.url)
                        continue
                    connector.load(conn, connector.normalize(connector.parse(raw)), source_id)
                    log.info("file.loaded", source=name, file=raw.name or raw.url, **stats.as_counts())
                write_cursor(conn, name, connector.next_cursor(cursor, raws))
                checks = row_count_delta(before, table_counts(conn, connector.tables)) + connector.quality_checks(conn)
            meta.execute("SELECT app.refresh_activity_aggregates()")
            status = "partial" if stats.failed else "success"
        except Exception as error:  # noqa: BLE001 - every failure must land in ingestion_runs
            status = "failed"
            stats.errors.insert(0, f"{type(error).__name__}: {error}")
            log.error("run.failed", source=name, run_id=run_id, error=str(error))
        finally:
            connector.http.close()
        finish_run(meta, run_id, status, stats.as_counts(), stats.errors, [check.as_dict() for check in checks])
        failed_checks = [check.name for check in checks if not check.passed]
        log.info(
            "run.finish",
            source=name,
            run_id=run_id,
            status=status,
            seconds=round(time.monotonic() - started, 1),
            failed_checks=failed_checks,
            **stats.as_counts(),
        )
        return RunResult(name, run_id, status, stats, checks)
