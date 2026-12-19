"""CLI: python -m agents <command>

  worker [--once]           run queued jobs (process, title, signals); honors pause controls and budgets
  intake PATH...            add documents (PDF or images) and queue them
  scan-inbox                ingest files dropped into the watched inbox folder
  unclaimed CSV --source S --state TX|LA   load an official unclaimed property export
  title TRACT_ID            recompute the chain of title for one tract
  eval [--provider mock]    run the gold-set evaluation and write the report
  export-gold               turn fully reviewed documents into gold eval cases
  status                    queue depth, spend today and this month
  contacts run [--limit N] [--dry-run] | contacts report   Week 4 contact discovery; see CONTACTS_COMPLIANCE.md
"""

from __future__ import annotations

import argparse
import json
import sys
import time
import traceback
from pathlib import Path

from ingestion.db import Conn, connect

from . import queue
from .config import load_agent_settings
from .llm import LLM, BudgetExceeded, Ledger, LLMError, build_provider
from .pipeline import Pipeline
from .sources import FolderSource, import_unclaimed
from .storage import Storage

TASK_AGENT = {"process": "document_pipeline", "title": "chain_of_title", "signals": "owner_signals"}


def _org(conn: Conn) -> str:
    row = conn.execute("SELECT id::text AS id FROM orgs ORDER BY created_at LIMIT 1").fetchone()
    if row is None:
        raise SystemExit("No org exists; run the Week 2 seed first.")
    return str(row["id"])


def _spend(conn: Conn) -> tuple[float, float]:
    row = conn.execute(
        """SELECT COALESCE(sum(cost_usd) FILTER (WHERE created_at >= date_trunc('day', now() AT TIME ZONE 'utc')), 0)::float AS today,
                  COALESCE(sum(cost_usd) FILTER (WHERE created_at >= date_trunc('month', now() AT TIME ZONE 'utc')), 0)::float AS month
           FROM llm_usage"""
    ).fetchone()
    assert row is not None
    return float(row["today"]), float(row["month"])


def _pipeline(conn: Conn, need_llm: bool) -> Pipeline:
    settings = load_agent_settings()
    llm = None
    if need_llm:
        today, month = _spend(conn)
        llm = LLM(settings, build_provider(settings), Ledger(settings, today, month))
    storage = Storage(str(settings.raw["storage"]["bucket"]))
    return Pipeline(conn, settings, llm, _org(conn), storage)


def worker(once: bool) -> int:
    settings = load_agent_settings()
    assert settings.database_url
    backoff = [int(s) for s in settings.raw["queue"]["backoff_seconds"]]
    processed = 0
    with connect(settings.database_url) as conn:
        Storage(str(settings.raw["storage"]["bucket"])).ensure_bucket()
        while True:
            paused = {r["agent"] for r in conn.execute("SELECT agent FROM agent_controls WHERE paused").fetchall()}
            tasks = [task for task, agent in TASK_AGENT.items() if agent not in paused]
            job = queue.claim(conn, tasks) if tasks else None
            conn.commit()
            if job is None:
                if once:
                    return processed
                time.sleep(10)
                continue
            try:
                with conn.transaction():
                    pipeline = _pipeline(conn, need_llm=job["task"] == "process")
                    if job["task"] == "process":
                        pipeline.process(job["document_id"])
                    elif job["task"] == "title":
                        pipeline.title(job["payload"]["tract_id"])
                    elif job["task"] == "signals":
                        pipeline.signals(job["payload"]["owner_ids"])
                    queue.complete(conn, job["id"])
                conn.commit()
                processed += 1
                print(f"done {job['task']} {job['document_id'] or job['payload']}", flush=True)
            except Exception as error:  # noqa: BLE001 - every failure lands on the job and the document
                conn.rollback()
                retryable = not isinstance(error, BudgetExceeded | LookupError) and not (isinstance(error, LLMError) and "not set" in str(error))
                status = queue.fail(conn, job, f"{type(error).__name__}: {error}", backoff, retryable)
                if job["document_id"]:
                    conn.execute("UPDATE documents SET stage = %s, last_error = %s WHERE id = %s",
                                 ("failed" if status == "dead" else "queued", str(error)[:1000], job["document_id"]))
                conn.commit()
                print(f"{status} {job['task']}: {error}", file=sys.stderr, flush=True)
                if isinstance(error, BudgetExceeded) or (isinstance(error, LLMError) and "not set" in str(error)):
                    traceback.print_exc()
                    return processed


def export_gold(conn: Conn) -> int:
    """Documents whose every fact a reviewer verified or corrected become gold cases (text pages, no mock answers)."""
    gold = Path(__file__).parent / "eval" / "gold"
    docs = conn.execute(
        """SELECT d.id::text AS id, d.doc_type FROM documents d
           WHERE EXISTS (SELECT 1 FROM document_extractions e WHERE e.document_id = d.id)
             AND NOT EXISTS (SELECT 1 FROM document_extractions e WHERE e.document_id = d.id AND e.status IN ('needs_review', 'auto_accepted'))"""
    ).fetchall()
    for doc in docs:
        pages = [r["text"] or "" for r in conn.execute("SELECT text FROM document_pages WHERE document_id = %s ORDER BY page_number", (doc["id"],)).fetchall()]
        expected = {r["field"]: r["value"] for r in conn.execute(
            "SELECT field, value FROM document_extractions WHERE document_id = %s AND status = 'human_verified' AND field <> 'doc_type'",
            (doc["id"],)).fetchall()}
        case = {"id": f"review-{doc['id']}", "pages": pages, "doc_type": doc["doc_type"], "expected": expected}
        (gold / f"review-{doc['id']}.json").write_text(json.dumps(case, indent=2), encoding="utf-8")
    return len(docs)


def main() -> int:
    parser = argparse.ArgumentParser(prog="python -m agents")
    sub = parser.add_subparsers(dest="command", required=True)
    w = sub.add_parser("worker")
    w.add_argument("--once", action="store_true")
    i = sub.add_parser("intake")
    i.add_argument("paths", nargs="+", type=Path)
    sub.add_parser("scan-inbox")
    u = sub.add_parser("unclaimed")
    u.add_argument("csv", type=Path)
    u.add_argument("--source", required=True)
    u.add_argument("--state", required=True, choices=["TX", "LA"])
    t = sub.add_parser("title")
    t.add_argument("tract_id")
    e = sub.add_parser("eval")
    e.add_argument("--provider", default=None)
    sub.add_parser("status")
    sub.add_parser("export-gold")
    c = sub.add_parser("contacts")
    c.add_argument("action", choices=["run", "report"])
    c.add_argument("--limit", type=int, default=None)
    c.add_argument("--dry-run", action="store_true")
    args = parser.parse_args()
    settings = load_agent_settings()
    if not settings.database_url and args.command != "eval":
        raise SystemExit("Set POSTGRES_URL_NON_POOLING or DATABASE_URL_DIRECT.")

    if args.command == "worker":
        print(f"processed {worker(args.once)} jobs")
        return 0
    if args.command == "eval":
        from .eval.run import main as run_eval

        return int(run_eval(args.provider))
    assert settings.database_url
    with connect(settings.database_url) as conn:
        if args.command == "intake":
            pipeline = _pipeline(conn, need_llm=False)
            for path in args.paths:
                doc_id, duplicate = pipeline.intake(path)
                print(f"{'duplicate' if duplicate else 'queued'} {doc_id} {path.name}")
        elif args.command == "scan-inbox":
            pipeline = _pipeline(conn, need_llm=False)
            source = FolderSource(settings.path("upload_inbox"))
            for item in source.pending():
                doc_id, duplicate = pipeline.intake(item.path, item.source_kind, item.source_ref)
                source.done(item)
                print(f"{'duplicate' if duplicate else 'queued'} {doc_id} {item.path.name}")
        elif args.command == "unclaimed":
            print(f"loaded {import_unclaimed(conn, _org(conn), args.csv, args.source, args.state)} oil and gas records")
        elif args.command == "title":
            print(_pipeline(conn, need_llm=False).title(args.tract_id))
        elif args.command == "export-gold":
            print(f"wrote {export_gold(conn)} gold cases")
        elif args.command == "status":
            today, month = _spend(conn)
            print({"queue": queue.depth(conn), "spend_today_usd": round(today, 4), "spend_month_usd": round(month, 4)})
        elif args.command == "contacts":
            from .contacts.run import cli as contacts_cli

            contacts_cli(conn, _org(conn), args.action, args.limit, args.dry_run)
        conn.commit()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
