"""Orchestrator: routes each document through the agents and records every step.

process(document)  OCR -> classify (split) -> extract -> tract -> owners -> QA -> conveyance rows
title(tract)       deterministic chain of title -> ownership_interests, conflicts to review
signals(owners)    seller signals with evidence

Each step writes an agent_runs row with model, prompt version, tokens, cost and errors. Each fact is stored with its
page, quote, box, agent run and status. Nothing low-confidence or conflicting is merged without a review item.
"""

from __future__ import annotations

import hashlib
import json
import mimetypes
import random
import re
import tempfile
import time
from collections.abc import Iterator
from contextlib import contextmanager
from dataclasses import dataclass, field
from datetime import date, timedelta
from fractions import Fraction
from pathlib import Path
from typing import Any

from pydantic import BaseModel

from ingestion.db import Conn

from . import queue
from .config import AgentSettings
from .interests import as_text
from .legal import parse_legal
from .llm import LLM, Usage
from .names import compare, normalize
from .ocr import PageText, extract_pages, locate
from .schemas import ConveyanceExtraction, PartyFact, ProbateExtraction
from .steps import FlatFact, Step, classify, extract, facts, to_event, verify, written_date
from .storage import Storage
from .title import Chain, Event, Party

STATE_FIPS = {"TX": "48", "LA": "22"}
_ADDRESS_STATE = re.compile(r"\b([A-Z]{2})\s+\d{5}(?:-\d{4})?\b")
KEY_FIELDS = {"name", "interest_fraction", "legal_description", "effective_date", "royalty_rate", "share", "decedent", "date_of_death"}


@dataclass
class RunRecord:
    id: str
    usages: list[Usage] = field(default_factory=list)
    prompt_version: str | None = None
    output: Any = None

    def add(self, step: Step[Any]) -> None:
        self.usages.append(step.usage)
        self.prompt_version = step.prompt_version


def _party_json(parties: tuple[Party, ...]) -> str:
    return json.dumps([{"name": p.name, "share": as_text(p.share) if p.share else None} for p in parties])


class Pipeline:
    def __init__(self, conn: Conn, settings: AgentSettings, llm: LLM | None, org_id: str, storage: Storage | None = None) -> None:
        self.conn = conn
        self.settings = settings
        self.llm = llm
        self.org_id = org_id
        self.storage = storage

    # ---------- bookkeeping ----------

    @contextmanager
    def run(self, agent: str, document_id: str | None) -> Iterator[RunRecord]:
        row = self.conn.execute("INSERT INTO agent_runs (org_id, agent, document_id) VALUES (%s, %s, %s) RETURNING id::text AS id",
                                (self.org_id, agent, document_id)).fetchone()
        assert row is not None
        record = RunRecord(row["id"])
        started = time.monotonic()
        status, error = "success", None
        try:
            yield record
        except Exception as exc:
            status, error = "failed", f"{type(exc).__name__}: {exc}"
            raise
        finally:
            tokens_in = sum(u.tokens_in for u in record.usages)
            tokens_out = sum(u.tokens_out for u in record.usages)
            cost = sum(u.cost_usd for u in record.usages)
            self.conn.execute(
                """UPDATE agent_runs SET status = %s, finished_at = now(), duration_ms = %s, tokens_in = %s, tokens_out = %s,
                     cost_usd = %s, error = %s, model = %s, prompt_version = %s, output = %s WHERE id = %s""",
                (status, int((time.monotonic() - started) * 1000), tokens_in, tokens_out, cost, error,
                 record.usages[-1].model if record.usages else None, record.prompt_version,
                 json.dumps(record.output, default=str) if record.output is not None else None, record.id),
            )
            for usage in record.usages:
                self.conn.execute(
                    """INSERT INTO llm_usage (org_id, agent_run_id, agent, document_id, provider, model, tokens_in, tokens_out, cost_usd)
                       VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s)""",
                    (self.org_id, record.id, agent, document_id, self.llm.provider.name if self.llm else "none", usage.model,
                     usage.tokens_in, usage.tokens_out, usage.cost_usd),
                )

    def review(self, item_type: str, reason: str, *, document_id: str | None = None, item_id: str | None = None,
               payload: dict[str, Any] | None = None, priority: int = 5) -> None:
        self.conn.execute(
            """INSERT INTO review_queue (org_id, item_type, item_id, document_id, reason, payload, priority)
               SELECT %s, %s, %s, %s, %s, %s, %s
               WHERE NOT EXISTS (SELECT 1 FROM review_queue WHERE item_type = %s AND reason = %s AND decision IS NULL
                                 AND document_id IS NOT DISTINCT FROM %s::uuid AND item_id IS NOT DISTINCT FROM %s::uuid)""",
            (self.org_id, item_type, item_id, document_id, reason, json.dumps(payload or {}, default=str), priority,
             item_type, reason, document_id, item_id),
        )

    def _status(self, confidence: float, threshold: str) -> str:
        auto = bool(self.settings.raw["thresholds"].get("auto_accept_enabled"))
        return "auto_accepted" if auto and confidence >= self.settings.threshold(threshold) else "needs_review"

    def _stage(self, document_id: str, stage: str, error: str | None = None) -> None:
        self.conn.execute("UPDATE documents SET stage = %s, last_error = %s WHERE id = %s", (stage, error, document_id))

    # ---------- 1. intake ----------

    def intake(self, path: Path, source_kind: str = "upload", source_ref: str | None = None, title: str | None = None) -> tuple[str, bool]:
        """Hash, dedup, store the original, and queue processing. Returns (document id, was_duplicate)."""
        data = path.read_bytes()
        digest = hashlib.sha256(data).hexdigest()
        existing = self.conn.execute("SELECT id::text AS id FROM documents WHERE org_id = %s AND sha256 = %s", (self.org_id, digest)).fetchone()
        if existing:
            return existing["id"], True
        mime = mimetypes.guess_type(path.name)[0] or "application/octet-stream"
        storage_path = None
        if self.storage is not None:
            storage_path = self.storage.put(f"{self.org_id}/{digest}{path.suffix.lower()}", data, mime)
        row = self.conn.execute(
            """INSERT INTO documents (org_id, title, doc_type, storage_path, sha256, mime_type, byte_size, source_kind, source_ref)
               VALUES (%s, %s, 'unclassified', %s, %s, %s, %s, %s, %s) RETURNING id::text AS id""",
            (self.org_id, title or path.name, storage_path, digest, mime, len(data), source_kind, source_ref or str(path)),
        ).fetchone()
        assert row is not None
        queue.enqueue(self.conn, self.org_id, "process", row["id"])
        return row["id"], False

    # ---------- 2-8. process one document ----------

    def _file(self, doc: dict[str, Any]) -> Path:
        if doc["storage_path"] and self.storage is not None:
            target = Path(tempfile.gettempdir()) / "edge-docs" / Path(doc["storage_path"]).name
            if not target.exists():
                target.parent.mkdir(parents=True, exist_ok=True)
                target.write_bytes(self.storage.get(doc["storage_path"]))
            return target
        return Path(doc["source_ref"])

    def _pages(self, doc: dict[str, Any]) -> list[PageText]:
        rows = self.conn.execute(
            "SELECT page_number, text, words, width, height, ocr_engine, ocr_confidence FROM document_pages WHERE document_id = %s ORDER BY page_number",
            (doc["id"],),
        ).fetchall()
        if rows:
            pages = [PageText(r["page_number"], r["text"] or "", r["words"], r["width"] or 0, r["height"] or 0, r["ocr_engine"],
                              r["ocr_confidence"] or 0) for r in rows]
            if any(p.needs_vision for p in pages):  # vision pages need their image again; it is not stored
                rendered = {p.number: p for p in self._ocr(self._file(doc))}
                for page in pages:
                    if page.needs_vision and page.number in rendered:
                        page.image_png = rendered[page.number].image_png
            return pages
        with self.run("ocr", doc["id"]) as record:
            pages = self._ocr(self._file(doc))
            for page in pages:
                self.conn.execute(
                    """INSERT INTO document_pages (org_id, document_id, page_number, text, words, width, height, ocr_engine, ocr_confidence)
                       VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s) ON CONFLICT (document_id, page_number) DO NOTHING""",
                    (self.org_id, doc["id"], page.number, page.text, json.dumps(page.words), page.width, page.height, page.engine, page.confidence),
                )
            self.conn.execute("UPDATE documents SET pages = %s WHERE id = %s", (len(pages), doc["id"]))
            record.output = {"pages": len(pages), "engines": {p.engine for p in pages}}
        return pages

    def _ocr(self, path: Path) -> list[PageText]:
        cfg = self.settings.raw["ocr"]
        return extract_pages(path, list(cfg["chain"]), int(cfg["min_chars"]), float(cfg["min_confidence"]), int(cfg["max_pages"])).pages

    def process(self, document_id: str) -> str:
        """Run one document end to end. Returns its final stage."""
        doc = self.conn.execute(
            "SELECT id::text AS id, storage_path, source_ref, doc_type, parent_document_id::text AS parent, page_start FROM documents WHERE id = %s",
                                (document_id,)).fetchone()
        if doc is None:
            raise LookupError(f"document {document_id} not found")
        if self.llm is None:
            raise RuntimeError("No LLM provider is configured; set ANTHROPIC_API_KEY.")
        self._stage(document_id, "ocr")
        pages = self._pages(doc)
        if not any(p.text.strip() or p.needs_vision for p in pages):
            self._stage(document_id, "needs_review", "No readable text on any page.")
            self.review("document", "No readable text; OCR and vision both failed.", document_id=document_id, priority=3)
            return "needs_review"

        doc_type = doc["doc_type"]
        if doc_type == "unclassified":
            doc_type = self._classify(doc, pages)
            if doc_type is None:  # split into child documents, each queued on its own
                return "done"
        self._stage(document_id, "classified")

        flagged = False
        step = extract(self.llm, doc_type, pages, document_id)
        if step is not None:
            with self.run("extractor", document_id) as record:
                record.add(step)
                record.output = step.output.model_dump()
                flat = facts(step.output)
                flagged |= self._store_facts(document_id, flat, pages, record, step.prompt_version)
            self._stage(document_id, "extracted")
            flagged |= self._qa(document_id, pages, flat, step.output)
            flagged |= self._record(document_id, doc_type, step.output)
        self._stage(document_id, "needs_review" if flagged else "done")
        return "needs_review" if flagged else "done"

    def _classify(self, doc: dict[str, Any], pages: list[PageText]) -> str | None:
        assert self.llm is not None
        step = classify(self.llm, pages, doc["id"])
        out = step.output
        with self.run("classifier", doc["id"]) as record:
            record.add(step)
            record.output = out.model_dump()
            segments = sorted(out.segments, key=lambda s: s.start_page)
            if len(segments) > 1 and not doc["parent"]:
                for segment in segments:
                    child = self.conn.execute(
                        """INSERT INTO documents (org_id, title, doc_type, storage_path, sha256, mime_type, source_kind, source_ref,
                             parent_document_id, page_start, pages, classification_confidence, stage)
                           SELECT org_id, title || ' (pp. ' || %s || '-' || %s || ')', %s, storage_path, sha256 || ':' || %s, mime_type,
                             source_kind, source_ref, id, %s, %s, %s, 'classified' FROM documents WHERE id = %s RETURNING id::text AS id""",
                        (segment.start_page, segment.end_page, segment.doc_type, segment.start_page, segment.start_page,
                         segment.end_page - segment.start_page + 1, segment.confidence, doc["id"]),
                    ).fetchone()
                    assert child is not None
                    for page in pages:
                        if segment.start_page <= page.number <= segment.end_page:
                            self.conn.execute(
                                """INSERT INTO document_pages (org_id, document_id, page_number, text, words, width, height, ocr_engine, ocr_confidence)
                                   VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s)""",
                                (self.org_id, child["id"], page.number, page.text, json.dumps(page.words), page.width, page.height,
                                 page.engine, page.confidence),
                            )
                    queue.enqueue(self.conn, self.org_id, "process", child["id"])
                self.conn.execute("UPDATE documents SET doc_type = 'multi_instrument', stage = 'done' WHERE id = %s", (doc["id"],))
                return None
            segment = segments[0]
            raw_state = (out.state.value or "").strip().upper().rstrip(".")
            state = {"TEXAS": "TX", "TEX": "TX", "LOUISIANA": "LA", "LA": "LA", "TX": "TX"}.get(raw_state)
            county = self._county_fips(state, out.county.value)
            self.conn.execute(
                """UPDATE documents SET doc_type = %s, classification_confidence = %s, state_code = %s, county_fips = %s,
                     instrument_number = %s, volume = %s, book_page = %s, recorded_date = %s WHERE id = %s""",
                (segment.doc_type, segment.confidence, state, county, out.instrument_number.value, out.volume.value,
                 out.book_page.value, written_date(out.recording_date.value), doc["id"]),
            )
            self._store_facts(doc["id"], [FlatFact("doc_type", segment.doc_type, segment.start_page, None, segment.confidence)],
                              pages, record, step.prompt_version, threshold="classification_auto_accept")
            if self._status(segment.confidence, "classification_auto_accept") == "needs_review":
                self.review("classification", f"Classified as {segment.doc_type} at {segment.confidence:.2f} confidence.",
                            document_id=doc["id"], payload={"doc_type": segment.doc_type, "confidence": segment.confidence})
            return segment.doc_type

    def _county_fips(self, state: str | None, county: str | None) -> str | None:
        if not state or not county or state not in STATE_FIPS:
            return None
        name = re.sub(r"\b(county|parish)\b", "", county, flags=re.I).strip()
        row = self.conn.execute("SELECT fips FROM counties_parishes WHERE state_code = %s AND lower(name) = lower(%s)", (state, name)).fetchone()
        return str(row["fips"]) if row else None

    def _store_facts(self, document_id: str, flat: list[FlatFact], pages: list[PageText], record: RunRecord, version: str,
                     threshold: str = "field_auto_accept") -> bool:
        by_number = {p.number: p for p in pages}
        flagged = False
        for fact in flat:
            if fact.value is None:
                continue
            page = by_number.get(fact.page or 0)
            box = locate(fact.quote, page.words) if page else None
            confidence = fact.confidence if (page is None or page.needs_vision or box is not None or not fact.quote) else min(fact.confidence, 0.5)
            status = self._status(confidence, threshold)
            flagged |= status == "needs_review"
            self.conn.execute(
                """INSERT INTO document_extractions (org_id, document_id, field, value, page, model, confidence, bbox, text_span,
                     agent_run_id, agent, prompt_version, status)
                   VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)""",
                (self.org_id, document_id, fact.field, fact.value, fact.page, record.usages[-1].model if record.usages else None,
                 confidence, json.dumps(box) if box else None, fact.quote, record.id,
                 "classifier" if threshold == "classification_auto_accept" else "extractor", version, status),
            )
        pending = [f.field for f in flat if f.value is not None]
        if flagged and threshold == "field_auto_accept":
            self.review("extraction", f"{len(pending)} extracted fields await review before they count.", document_id=document_id,
                        payload={"fields": pending}, priority=4)
        return flagged

    def _qa(self, document_id: str, pages: list[PageText], flat: list[FlatFact], output: BaseModel) -> bool:
        """Re-check high-impact or low-confidence fields with another prompt and model tier."""
        assert self.llm is not None
        large = self.settings.threshold("large_interest")
        big = False
        if isinstance(output, ConveyanceExtraction):
            converted = to_event("mineral_deed", output, document_id)
            big = converted.event is not None and converted.event.fraction >= Fraction(large).limit_denominator(1000)
        low = [f for f in flat if f.value is not None and f.confidence < self.settings.threshold("field_auto_accept")]
        if not (big or low or random.random() < self.settings.threshold("qa_sample_rate")):
            return False
        key = [f for f in flat if f.value is not None and f.field.rsplit('.', 1)[-1].split('[')[0] in KEY_FIELDS]
        checked = (key or low)[:20]
        if not checked:
            return False
        step = verify(self.llm, pages, checked, document_id)
        disagreements = []
        with self.run("qa_verifier", document_id) as record:
            record.add(step)
            record.output = step.output.model_dump()
            for check in step.output.checks:
                if not check.agrees:
                    disagreements.append(check)
                    self.conn.execute(
                        "UPDATE document_extractions SET status = 'needs_review' WHERE document_id = %s AND field = %s AND status <> 'human_verified'",
                        (document_id, check.field),
                    )
        for check in disagreements:
            self.review("extraction", f"QA disagrees on {check.field}.", document_id=document_id,
                        payload={"field": check.field, "qa_value": check.correct_value, "qa_page": check.page, "qa_quote": check.quote}, priority=2)
        return bool(disagreements)

    # ---------- tracts, owners and chain events ----------

    def _record(self, document_id: str, doc_type: str, output: BaseModel) -> bool:
        """Persist the instrument as a conveyance row, link its tract and owners, and queue the chain of title."""
        flagged = False
        doc = self.conn.execute("SELECT state_code, county_fips, recorded_date FROM documents WHERE id = %s", (document_id,)).fetchone()
        assert doc is not None
        state = doc["state_code"] or "TX"
        converted = to_event(doc_type, output, document_id)
        for error in converted.errors:
            flagged = True
            self.review("extraction", error, document_id=document_id, priority=3)
        legal_fact = getattr(output, "legal_description", None)
        tract_id = None
        if legal_fact is not None and legal_fact.value:
            tract_id = self._tract(legal_fact.value, state, doc["county_fips"], document_id)
            flagged |= tract_id is None
        parties = self._owners_for(output, document_id)
        if isinstance(output, ProbateExtraction):
            self._probate(document_id, doc, output)
        if converted.event is None:
            return flagged
        event = converted.event
        interest_type = "royalty" if event.kind == "royalty" else "orri" if doc_type == "orri_assignment" else "mineral"
        confidence = min((f.confidence for f in facts(output) if f.value is not None), default=0.0)
        self.conn.execute(
            """INSERT INTO conveyances (org_id, document_id, tract_id, kind, interest_type, fraction_text, fraction, of_whole, royalty_kind,
                 grantors, grantees, effective_date, recorded_date, reservations, confidence, fact_status)
               VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)""",
            (self.org_id, document_id, tract_id, event.kind, interest_type,
             getattr(getattr(output, "interest_fraction", None), "value", None) or getattr(getattr(output, "royalty_rate", None), "value", None),
             as_text(event.lease_royalty if event.kind == "lease" and event.lease_royalty else event.fraction), event.of_whole, event.royalty_kind,
             _party_json(event.grantors), _party_json(event.grantees), event.when, doc["recorded_date"],
             "; ".join(r.value for r in getattr(output, "reservations", []) if r.value) or None,
             confidence, self._status(confidence, "field_auto_accept")),
        )
        if tract_id:
            queue.enqueue(self.conn, self.org_id, "title", payload={"tract_id": tract_id}, priority=4)
        if parties:
            queue.enqueue(self.conn, self.org_id, "signals", payload={"owner_ids": sorted(parties)}, priority=6)
        return flagged

    def _tract(self, legal: str, state: str, county_fips: str | None, document_id: str) -> str | None:
        with self.run("legal_tract", document_id) as record:
            parsed = parse_legal(legal, state)
            key = parsed.tract_key(county_fips)
            record.output = {"key": key, "parsed": parsed.__dict__}
            if key is None:
                self.review("tract", "Legal description has no abstract, section/block or section-township-range to match on.",
                            document_id=document_id, payload={"legal_description": legal}, priority=4)
                return None
            row = self.conn.execute(
                """INSERT INTO tracts (org_id, state_code, county_fips, tract_key, legal_description, gross_acres, confidence)
                   VALUES (%s, %s, %s, %s, %s, %s, 0.9)
                   ON CONFLICT (org_id, tract_key) DO UPDATE SET gross_acres = COALESCE(tracts.gross_acres, EXCLUDED.gross_acres)
                   RETURNING id::text AS id""",
                (self.org_id, state, county_fips, key, legal, parsed.acres),
            ).fetchone()
            assert row is not None
            return str(row["id"])

    def _owners_for(self, output: BaseModel, document_id: str) -> set[str]:
        parties: list[PartyFact] = []
        for name in ("grantors", "grantees", "lessors"):
            parties.extend(getattr(output, name, []) or [])
        if isinstance(output, ProbateExtraction):
            parties.extend(PartyFact(name=h.name, address=h.address) for h in output.heirs)
            parties.append(PartyFact(name=output.decedent))
        ids = set()
        with self.run("entity_resolution", document_id) as record:
            decisions = []
            for party in parties:
                if not party.name.value:
                    continue
                owner_id, decision = self.resolve_owner(party.name.value, document_id, party.address.value if party.address else None)
                ids.add(owner_id)
                decisions.append({"name": party.name.value, "owner_id": owner_id, "decision": decision})
            record.output = decisions
        return ids

    def resolve_owner(self, name: str, document_id: str | None, address: str | None = None) -> tuple[str, str]:
        norm = normalize(name)
        rows = self.conn.execute(
            """SELECT o.id::text AS id, o.name, a.alias FROM owners o LEFT JOIN owner_aliases a ON a.owner_id = o.id
               WHERE o.org_id = %s AND (o.normalized_name = %s OR a.normalized_alias = %s
                 OR split_part(o.normalized_name, ' ', -1) = %s OR o.entity_kind <> 'individual')""",
            (self.org_id, norm.key, norm.key, norm.last or norm.key),
        ).fetchall()
        best: tuple[str, Any] | None = None
        for row in rows:
            for candidate in {row["name"], row["alias"]} - {None}:
                match = compare(norm, normalize(candidate))
                if best is None or match.score > best[1].score:
                    best = (row["id"], match)
        if best and best[1].decision == "same":
            owner_id, decision = best[0], "matched"
        else:
            kind = norm.kind
            created = self.conn.execute(
                """INSERT INTO owners (org_id, name, normalized_name, entity_kind, is_deceased) VALUES (%s, %s, %s, %s, %s)
                   RETURNING id::text AS id""",
                (self.org_id, name, norm.key, kind, kind == "estate"),
            ).fetchone()
            assert created is not None
            owner_id, decision = created["id"], "created"
            if best and best[1].decision == "review":
                match_row = self.conn.execute(
                    """INSERT INTO owner_matches (org_id, candidate_name, owner_id, matched_owner_id, score, method, explanation, document_id)
                       VALUES (%s, %s, %s, %s, %s, 'rules+fuzzy', %s, %s) RETURNING id::text AS id""",
                    (self.org_id, name, owner_id, best[0], best[1].score, json.dumps(best[1].reasons), document_id),
                ).fetchone()
                assert match_row is not None
                self.review("owner_match", f"{name} may be the same owner (score {best[1].score:.2f}).", document_id=document_id,
                            item_id=match_row["id"], payload={"candidate": name, "owner_id": owner_id, "matched_owner_id": best[0], "reasons": best[1].reasons})
                decision = "review"
        self.conn.execute(
            """INSERT INTO owner_aliases (org_id, owner_id, alias, normalized_alias, document_id) VALUES (%s, %s, %s, %s, %s)
               ON CONFLICT (org_id, owner_id, normalized_alias) DO NOTHING""",
            (self.org_id, owner_id, name, norm.key, document_id),
        )
        if address:
            found = _ADDRESS_STATE.search(address)
            self.conn.execute(
                """UPDATE owners SET mailing_address = %s, mailing_state = %s, address_document_id = %s
                   WHERE id = %s AND mailing_address IS DISTINCT FROM %s""",
                (address, found.group(1) if found else None, document_id, owner_id, address),
            )
        return owner_id, decision

    def _probate(self, document_id: str, doc: dict[str, Any], output: ProbateExtraction) -> None:
        if not output.decedent.value:
            return
        decedent_id, _ = self.resolve_owner(output.decedent.value, document_id)
        death = written_date(output.date_of_death.value)
        self.conn.execute("UPDATE owners SET is_deceased = true, date_of_death = COALESCE(date_of_death, %s) WHERE id = %s", (death, decedent_id))
        heirs = [{"name": h.name.value, "share": h.share.value, "relation": h.relation} for h in output.heirs if h.name.value]
        confidence = min((f.confidence for f in facts(output) if f.value is not None), default=0.0)
        self.conn.execute(
            """INSERT INTO probate_cases (org_id, decedent_owner_id, decedent_name, date_of_death, state_code, county_fips, case_number, kind,
                 document_id, heirs, confidence)
               VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)""",
            (self.org_id, decedent_id, output.decedent.value, death, doc["state_code"], doc["county_fips"], output.case_number.value,
             "heirship", document_id, json.dumps(heirs), confidence),
        )

    # ---------- chain of title ----------

    def title(self, tract_id: str) -> dict[str, Any]:
        tract = self.conn.execute("SELECT id::text AS id, gross_acres, state_code FROM tracts WHERE id = %s", (tract_id,)).fetchone()
        if tract is None:
            raise LookupError(f"tract {tract_id} not found")
        rows = self.conn.execute(
            """SELECT c.id::text AS id, c.document_id::text AS document_id, c.kind, c.fraction, c.of_whole, c.royalty_kind, c.grantors,
                 c.grantees, c.effective_date, c.recorded_date, c.fact_status::text AS status, d.instrument_number
               FROM conveyances c JOIN documents d ON d.id = c.document_id
               WHERE c.tract_id = %s AND c.fact_status <> 'rejected' ORDER BY c.effective_date NULLS LAST, c.recorded_date NULLS LAST, c.created_at""",
            (tract_id,),
        ).fetchall()
        events = []
        for order, row in enumerate(rows):
            def parties(items: list[dict[str, Any]]) -> tuple[Party, ...]:
                return tuple(Party(p["name"], Fraction(p["share"]) if p.get("share") else None) for p in items)
            fraction = Fraction(row["fraction"]) if row["fraction"] else Fraction(1)
            ref = row["instrument_number"] or row["document_id"]
            events.append(Event(f"{ref}", row["kind"], row["effective_date"] or row["recorded_date"], parties(row["grantors"]), parties(row["grantees"]),
                                fraction if row["kind"] != "lease" else Fraction(1), row["of_whole"], row["royalty_kind"] or "fixed",
                                fraction if row["kind"] == "lease" else None, order))
        provisional = any(row["status"] == "needs_review" for row in rows)
        with self.run("chain_of_title", None) as record:
            acres = Fraction(str(tract["gross_acres"])) if tract["gross_acres"] else None
            result = Chain(acres).apply(events)
            self.conn.execute("DELETE FROM ownership_interests WHERE tract_id = %s", (tract_id,))
            owner_ids = set()
            for owner in result.owners:
                owner_id, _ = self.resolve_owner(owner.name, None)
                owner_ids.add(owner_id)
                held_by_decedent = bool(self.conn.execute("SELECT is_deceased FROM owners WHERE id = %s", (owner_id,)).fetchone()["is_deceased"])  # type: ignore[index]
                self.conn.execute(
                    """INSERT INTO ownership_interests (org_id, owner_id, tract_id, tract_ref, interest_type, decimal_interest, fraction, nri, nra,
                         status, inherited, held_by_decedent, chain, confidence, verification_status)
                       VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)""",
                    (self.org_id, owner_id, tract_id, tract_id, "mineral" if owner.estate == "mineral" else "royalty", float(owner.decimal),
                     as_text(owner.decimal), float(owner.nri) if owner.nri is not None else None, float(owner.nra) if owner.nra is not None else None,
                     "provisional" if provisional or result.conflicts else "current", owner.inherited, held_by_decedent,
                     json.dumps(owner.chain), 0.6 if provisional else 0.9, "unverified" if provisional else "probable"),
                )
                if held_by_decedent and owner.decimal > 0:
                    self.review("title", f"{owner.name} is deceased but still holds {as_text(owner.decimal)}; no probate or heirship found.",
                                item_id=tract_id, payload={"owner_id": owner_id}, priority=3)
            for conflict in result.conflicts:
                self.review("title", conflict, item_id=tract_id, payload={"tract_id": tract_id}, priority=2)
            if result.fragmented:
                self.review("title", "Ownership is heavily fragmented; confirm the heir chain before valuation.", item_id=tract_id, priority=5)
            summary = {"tract_id": tract_id, "owners": len(result.owners), "mineral_total": as_text(result.mineral_total), "conflicts": result.conflicts,
                       "notes": result.notes, "fragmented": result.fragmented, "provisional": provisional}
            record.output = summary
        if owner_ids:
            queue.enqueue(self.conn, self.org_id, "signals", payload={"owner_ids": sorted(owner_ids)}, priority=6)
        return summary

    # ---------- owner signals ----------

    def signals(self, owner_ids: list[str]) -> int:
        """Rule-based seller signals, each with evidence and source links."""
        written = 0
        today = date.today()
        with self.run("owner_signals", None) as record:
            for owner_id in owner_ids:
                owner = self.conn.execute("SELECT id, name, entity_kind, is_deceased, mailing_state FROM owners WHERE id = %s", (owner_id,)).fetchone()
                if owner is None:
                    continue
                interests = self.conn.execute(
                    """SELECT i.tract_id::text AS tract_id, i.decimal_interest, i.nra, i.inherited, i.held_by_decedent, i.chain,
                         t.state_code, t.county_fips, t.tract_key FROM ownership_interests i LEFT JOIN tracts t ON t.id = i.tract_id
                       WHERE i.owner_id = %s""",
                    (owner_id,),
                ).fetchall()
                found: dict[str, tuple[float, str, list[str]]] = {}
                total_nra = sum(i["nra"] or 0 for i in interests)
                self.conn.execute("UPDATE owners SET total_nra = %s WHERE id = %s", (total_nra or None, owner_id))
                for interest in interests:
                    links = [interest["tract_key"] or interest["tract_id"]]
                    if interest["inherited"]:
                        found["inherited_recently"] = (0.8, f"Inherited an interest in {interest['tract_key']}.", links)
                    if interest["held_by_decedent"]:
                        found["held_by_decedent"] = (0.9, f"Interest in {interest['tract_key']} is still in a deceased owner's name.", links)
                    if interest["decimal_interest"] and interest["decimal_interest"] < 1 / 256:
                        found["fragmented_interest"] = (0.6, f"Holds {interest['decimal_interest']:.8f} of {interest['tract_key']}.", links)
                    if owner["mailing_state"] and interest["state_code"] and owner["mailing_state"] != interest["state_code"]:
                        found["absentee_owner"] = (0.7, f"Mailing address is in {owner['mailing_state']}; the interest is in {interest['state_code']}.", links)
                    if interest["county_fips"]:
                        permits = self.conn.execute(
                            "SELECT count(*)::int AS n FROM permits WHERE county_fips = %s AND approved_date >= %s",
                            (interest["county_fips"], today - timedelta(days=90)),
                        ).fetchone()
                        if permits and permits["n"]:
                            evidence = f"{permits['n']} drilling permits approved in the same county in 90 days (county-level; tract geometry pending)."
                            found["new_permits_nearby"] = (min(0.9, 0.4 + permits["n"] / 50), evidence, links)
                if owner["entity_kind"] in ("estate", "trust"):
                    found["estate_or_trust"] = (0.6, f"Owner is a{'n' if owner['entity_kind'] == 'estate' else ''} {owner['entity_kind']}.", [])
                unclaimed = self.conn.execute(
                    """SELECT count(*)::int AS n, max(source) AS source FROM unclaimed_property
                       WHERE normalized_name = (SELECT normalized_name FROM owners WHERE id = %s)""",
                    (owner_id,),
                ).fetchone()
                if unclaimed and unclaimed["n"]:
                    found["unclaimed_funds"] = (0.85, f"{unclaimed['n']} unclaimed property records under this name ({unclaimed['source']}).", [])
                self.conn.execute("DELETE FROM seller_signals WHERE owner_id = %s", (owner_id,))
                for kind, (strength, evidence, links) in found.items():
                    self.conn.execute(
                        "INSERT INTO seller_signals (org_id, owner_id, type, strength, evidence, source_links) VALUES (%s, %s, %s, %s, %s, %s)",
                        (self.org_id, owner_id, kind, strength, evidence, json.dumps(links)),
                    )
                    written += 1
            record.output = {"owners": len(owner_ids), "signals": written}
        return written

