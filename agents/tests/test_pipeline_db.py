"""End to end through the orchestrator with a scripted model. Needs a migrated database:

    TEST_DATABASE_URL=postgres://... pytest agents/tests/test_pipeline_db.py

Runs in one transaction that is rolled back.
"""

import json
import os
from typing import Any

import pytest

from agents.config import load_agent_settings
from agents.llm import LLM, Call, Ledger, MockProvider
from agents.pipeline import Pipeline

from .test_agents_mocked import DEED, fact

URL = os.environ.get("TEST_DATABASE_URL")
pytestmark = pytest.mark.skipif(not URL, reason="TEST_DATABASE_URL is not set")

CLASSIFIED = {
    "segments": [{"start_page": 1, "end_page": 1, "doc_type": "mineral_deed", "confidence": 0.97}],
    "state": fact("Texas"), "county": fact("Midland County"), "instrument_number": fact("1980-00123"),
    "volume": fact("412"), "book_page": fact("88"), "recording_date": fact("01/09/1980"),
}


def script(call: Call) -> dict[str, Any]:
    if call.agent == "classifier":
        return CLASSIFIED
    if call.agent == "qa_verifier":
        return {"checks": [{"field": "interest_fraction", "agrees": True, "confidence": 0.9}]}
    return DEED


@pytest.fixture
def conn():  # type: ignore[no-untyped-def]
    from ingestion.db import connect

    assert URL
    with connect(URL) as connection:
        tx = connection.transaction()
        tx.__enter__()
        yield connection
        tx.__exit__(RuntimeError, RuntimeError("rollback"), None)


def test_deed_runs_end_to_end_with_citations_and_review(conn) -> None:  # type: ignore[no-untyped-def]
    settings = load_agent_settings()
    org = conn.execute("SELECT id::text AS id FROM orgs ORDER BY created_at LIMIT 1").fetchone()["id"]
    llm = LLM(settings, MockProvider(script), Ledger(settings))
    pipeline = Pipeline(conn, settings, llm, org)
    doc = conn.execute(
        "INSERT INTO documents (org_id, title, doc_type, sha256) VALUES (%s, 'test deed', 'unclassified', 'test-sha-1') RETURNING id::text AS id", (org,)
    ).fetchone()["id"]
    text = "MINERAL DEED Alice Moore grants to Bob Hale an undivided one-half (1/2) interest"
    words = [{"t": t, "x0": i * 30.0, "y0": 100.0, "x1": i * 30.0 + 25, "y1": 110.0} for i, t in enumerate(text.split())]
    conn.execute(
        "INSERT INTO document_pages (org_id, document_id, page_number, text, words, width, height, ocr_engine, ocr_confidence) VALUES (%s, %s, 1, %s, %s, 612, 792, 'native', 1)",
        (org, doc, text, json.dumps(words)),
    )

    assert pipeline.process(doc) == "needs_review"  # auto-accept stays off until evals pass
    row = conn.execute("SELECT doc_type, state_code, county_fips, instrument_number FROM documents WHERE id = %s", (doc,)).fetchone()
    assert (row["doc_type"], row["state_code"], row["county_fips"], row["instrument_number"]) == ("mineral_deed", "TX", "48329", "1980-00123")

    cited = conn.execute("SELECT bbox, agent_run_id, prompt_version, status FROM document_extractions WHERE document_id = %s AND field = 'interest_fraction'", (doc,)).fetchone()
    assert cited["bbox"] == {"x0": 240.0, "y0": 100.0, "x1": 385.0, "y1": 110.0}  # words 8-12
    assert cited["agent_run_id"] and cited["prompt_version"].startswith("extract_conveyance.v1@") and cited["status"] == "needs_review"

    runs = {r["agent"] for r in conn.execute("SELECT agent FROM agent_runs WHERE document_id = %s", (doc,)).fetchall()}
    assert {"classifier", "extractor", "legal_tract", "entity_resolution"} <= runs
    assert conn.execute("SELECT count(*)::int AS n FROM llm_usage WHERE document_id = %s", (doc,)).fetchone()["n"] >= 2

    tract = conn.execute("SELECT t.id::text AS id, t.tract_key FROM tracts t JOIN conveyances c ON c.tract_id = t.id WHERE c.document_id = %s", (doc,)).fetchone()
    assert tract["tract_key"] == "TX-329-A567-S12-B34"
    summary = pipeline.title(tract["id"])
    assert summary["mineral_total"] == "1/1" and summary["provisional"]
    held = {r["name"]: r["fraction"] for r in conn.execute(
        "SELECT o.name, i.fraction FROM ownership_interests i JOIN owners o ON o.id = i.owner_id WHERE i.tract_id = %s", (tract["id"],)).fetchall()}
    assert held == {"Alice Moore": "1/2", "Bob Hale": "1/2"}

    alice = conn.execute("SELECT id::text AS id, mailing_state FROM owners WHERE org_id = %s AND name = 'Alice Moore'", (org,)).fetchone()
    assert alice["mailing_state"] == "OK"
    pipeline.signals([alice["id"]])
    types = {r["type"] for r in conn.execute("SELECT type FROM seller_signals WHERE owner_id = %s", (alice["id"],)).fetchall()}
    assert "absentee_owner" in types
    assert conn.execute("SELECT count(*)::int AS n FROM review_queue WHERE document_id = %s AND decision IS NULL", (doc,)).fetchone()["n"] >= 1
