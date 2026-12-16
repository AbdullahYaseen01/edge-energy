"""Entity resolution v1: deterministic keys first, then fuzzy name matching with a review queue."""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any, Literal

from psycopg import Connection
from rapidfuzz import fuzz, process

from ingestion.normalize import display_name, normalize_operator_name

AUTO_MERGE = 95.0
REVIEW_FLOOR = 85.0

Decision = Literal["merge", "review", "new"]


def classify_match(score: float) -> Decision:
    """>= 95 merges as an alias, 85-95 creates a new operator and queues a review, < 85 is a new operator."""
    if score >= AUTO_MERGE:
        return "merge"
    if score >= REVIEW_FLOOR:
        return "review"
    return "new"


def best_match(normalized: str, candidates: dict[str, str]) -> tuple[str, float] | None:
    """Return (operator id, score) for the closest normalized name, or None when there are no candidates."""
    if not candidates:
        return None
    result = process.extractOne(normalized, candidates, scorer=fuzz.token_sort_ratio)
    if result is None:
        return None
    _name, score, key = result
    return str(key), float(score)


@dataclass
class OperatorResolver:
    """Resolves source operator names and regulatory IDs to operators.id inside one load transaction."""

    conn: Connection[dict[str, Any]]
    source: str
    by_reg_id: dict[str, str] = field(default_factory=dict)
    by_name: dict[str, str] = field(default_factory=dict)
    names: dict[str, str] = field(default_factory=dict)
    reviews: int = 0

    def __post_init__(self) -> None:
        rows = self.conn.execute(
            "SELECT id::text AS id, normalized_name, regulatory_ids FROM operators"
        ).fetchall()
        for row in rows:
            self.by_name[row["normalized_name"]] = row["id"]
            self.names[row["id"]] = row["normalized_name"]
            for key, value in (row["regulatory_ids"] or {}).items():
                self.by_reg_id[f"{key}:{value}"] = row["id"]
        for row in self.conn.execute("SELECT operator_id::text AS id, normalized_alias FROM operator_aliases").fetchall():
            self.by_name.setdefault(row["normalized_alias"], row["id"])

    def resolve(self, name: str | None, reg_key: str | None = None, reg_id: str | None = None) -> str | None:
        if reg_key and reg_id and f"{reg_key}:{reg_id}" in self.by_reg_id:
            return self.by_reg_id[f"{reg_key}:{reg_id}"]
        if not name or not name.strip():
            return None
        normalized = normalize_operator_name(name)
        if not normalized:
            return None
        operator_id = self.by_name.get(normalized)
        if operator_id is None:
            match = best_match(normalized, self.names)
            decision = classify_match(match[1]) if match else "new"
            if match and decision == "merge":
                operator_id = match[0]
                self._alias(operator_id, name, normalized)
            else:
                operator_id = self._create(name, normalized)
                if match and decision == "review":
                    self._review(name, match[0], match[1])
        if reg_key and reg_id:
            self._attach_reg_id(operator_id, reg_key, reg_id)
        return operator_id

    def _create(self, name: str, normalized: str) -> str:
        row = self.conn.execute(
            """INSERT INTO operators (name, normalized_name) VALUES (%s, %s)
               ON CONFLICT (normalized_name) DO UPDATE SET normalized_name = EXCLUDED.normalized_name
               RETURNING id::text AS id""",
            (display_name(name), normalized),
        ).fetchone()
        assert row is not None
        self.by_name[normalized] = row["id"]
        self.names[row["id"]] = normalized
        return str(row["id"])

    def _alias(self, operator_id: str, alias: str, normalized: str) -> None:
        self.conn.execute(
            """INSERT INTO operator_aliases (operator_id, alias, normalized_alias, source) VALUES (%s, %s, %s, %s)
               ON CONFLICT (normalized_alias) DO NOTHING""",
            (operator_id, alias, normalized, self.source),
        )
        self.by_name[normalized] = operator_id

    def _review(self, candidate: str, matched_id: str, score: float) -> None:
        self.reviews += 1
        self.conn.execute(
            """INSERT INTO entity_match_reviews (entity_type, candidate, matched_id, matched_name, score, source)
               VALUES ('operator', %s, %s, %s, %s, %s)
               ON CONFLICT (entity_type, candidate, source) DO UPDATE SET score = EXCLUDED.score, matched_id = EXCLUDED.matched_id""",
            (candidate, matched_id, self.names.get(matched_id), score, self.source),
        )

    def _attach_reg_id(self, operator_id: str, reg_key: str, reg_id: str) -> None:
        composite = f"{reg_key}:{reg_id}"
        if self.by_reg_id.get(composite) == operator_id:
            return
        self.conn.execute(
            "UPDATE operators SET regulatory_ids = regulatory_ids || jsonb_build_object(%s::text, %s::text) WHERE id = %s",
            (reg_key, reg_id, operator_id),
        )
        self.by_reg_id[composite] = operator_id
