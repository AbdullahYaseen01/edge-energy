"""Postgres job queue on agent_jobs. Workers claim with FOR UPDATE SKIP LOCKED, so several can run without Redis."""

from __future__ import annotations

import json
from typing import Any

from ingestion.db import Conn


def enqueue(conn: Conn, org_id: str, task: str, document_id: str | None = None, payload: dict[str, Any] | None = None,
            priority: int = 5, max_attempts: int = 3) -> str:
    """Queue a task unless the same task is already waiting for the same document."""
    row = conn.execute(
        """INSERT INTO agent_jobs (org_id, task, document_id, payload, priority, max_attempts)
           SELECT %s, %s, %s, %s, %s, %s
           WHERE NOT EXISTS (SELECT 1 FROM agent_jobs WHERE task = %s AND document_id IS NOT DISTINCT FROM %s::uuid
                             AND payload = %s::jsonb AND status = 'queued')
           RETURNING id::text AS id""",
        (org_id, task, document_id, json.dumps(payload or {}), priority, max_attempts, task, document_id, json.dumps(payload or {})),
    ).fetchone()
    return str(row["id"]) if row else ""


def claim(conn: Conn, tasks: list[str] | None = None) -> dict[str, Any] | None:
    """Take the next ready job. The caller must commit before running it so the claim is visible."""
    return conn.execute(
        """UPDATE agent_jobs SET status = 'running', attempts = attempts + 1
           WHERE id = (SELECT id FROM agent_jobs WHERE status = 'queued' AND run_after <= now()
                         AND (%s::text[] IS NULL OR task = ANY(%s::text[]))
                       ORDER BY priority, run_after FOR UPDATE SKIP LOCKED LIMIT 1)
           RETURNING id::text AS id, org_id::text AS org_id, task, document_id::text AS document_id, payload, attempts, max_attempts""",
        (tasks, tasks),
    ).fetchone()


def complete(conn: Conn, job_id: str) -> None:
    conn.execute("UPDATE agent_jobs SET status = 'done', last_error = NULL WHERE id = %s", (job_id,))


def fail(conn: Conn, job: dict[str, Any], error: str, backoff: list[int], retryable: bool = True) -> str:
    """Retry with backoff, or move to the dead letter state after max_attempts. Returns the new status."""
    dead = not retryable or job["attempts"] >= job["max_attempts"]
    delay = backoff[min(job["attempts"], len(backoff)) - 1] if backoff else 60
    status = "dead" if dead else "queued"
    conn.execute(
        "UPDATE agent_jobs SET status = %s, last_error = %s, run_after = now() + make_interval(secs => %s) WHERE id = %s",
        (status, error[:2000], 0 if dead else delay, job["id"]),
    )
    return status


def depth(conn: Conn) -> dict[str, int]:
    rows = conn.execute("SELECT status::text AS status, count(*)::int AS n FROM agent_jobs GROUP BY status").fetchall()
    return {row["status"]: row["n"] for row in rows}
