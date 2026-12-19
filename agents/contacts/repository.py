"""Database access for contact discovery. The runner talks to the `Repository` Protocol so tests can use an in-memory fake."""

from __future__ import annotations

from typing import Any, Protocol

from psycopg.types.json import Jsonb

from ingestion.db import Conn

from .models import ContactRecord, DncEntry, ExistingContact, OwnerRecord
from .verify import STATUS_TO_DB, Verification

_OWNER_COLUMNS = """o.id::text AS id, o.name, o.normalized_name, o.entity_kind, o.do_not_contact, o.is_deceased, o.mailing_address,
                    o.address_document_id::text AS address_document_id"""


def _owner(row: dict[str, Any]) -> OwnerRecord:
    return OwnerRecord(row["id"], row["name"], row["normalized_name"], row["entity_kind"], bool(row["do_not_contact"]), bool(row["is_deceased"]),
                       row["mailing_address"], row["address_document_id"])


class Repository(Protocol):
    def scoped_owners(self, limit: int | None) -> list[OwnerRecord]: ...
    def heir_names(self, decedent_owner_id: str) -> list[str]: ...
    def owners_named(self, normalized_name: str, exclude_id: str) -> list[OwnerRecord]: ...
    def dnc_entries(self) -> list[DncEntry]: ...
    def spend(self) -> tuple[float, float]: ...
    def existing_contacts(self, owner_id: str) -> dict[tuple[str, str], ExistingContact]: ...
    def upsert_contact(self, record: ContactRecord) -> str: ...
    def add_verification(self, contact_id: str, verification: Verification, provider: str) -> None: ...
    def mark_dnc(self, owner_id: str, kind: str, normalized_value: str, dnc_status: str | None, opted_out: bool) -> None: ...
    def log_usage(self, provider: str, operation: str, owner_id: str | None, cost_usd: float, request_ref: str | None) -> None: ...
    def checkpoint(self) -> None: ...


class PostgresRepository:
    def __init__(self, conn: Conn, org_id: str, commit_each: bool = False) -> None:
        self.conn = conn
        self.org_id = org_id
        self.commit_each = commit_each  # the CLI commits after each owner so usage logs survive a later failure

    def scoped_owners(self, limit: int | None) -> list[OwnerRecord]:
        """Owners on an active opportunity whose latest score is qualified or watchlist."""
        rows = self.conn.execute(
            f"""SELECT DISTINCT {_OWNER_COLUMNS} FROM owners o
                JOIN opportunities p ON p.owner_id = o.id AND p.active
                JOIN LATERAL (SELECT s.status FROM opportunity_scores s WHERE s.opportunity_id = p.id ORDER BY s.created_at DESC LIMIT 1) s
                  ON s.status IN ('qualified', 'watchlist')
                WHERE o.org_id = %s ORDER BY o.name, id LIMIT %s""",
            (self.org_id, limit),
        ).fetchall()
        return [_owner(row) for row in rows]

    def heir_names(self, decedent_owner_id: str) -> list[str]:
        rows = self.conn.execute("SELECT heirs FROM probate_cases WHERE org_id = %s AND decedent_owner_id = %s ORDER BY created_at",
                                 (self.org_id, decedent_owner_id)).fetchall()
        names: list[str] = []
        for row in rows:
            for heir in row["heirs"] or []:
                name = heir.get("name") if isinstance(heir, dict) else heir
                if isinstance(name, str) and name.strip() and name.strip() not in names:
                    names.append(name.strip())
        return names

    def owners_named(self, normalized_name: str, exclude_id: str) -> list[OwnerRecord]:
        rows = self.conn.execute(f"SELECT {_OWNER_COLUMNS} FROM owners o WHERE o.org_id = %s AND o.normalized_name = %s AND o.id <> %s LIMIT 5",
                                 (self.org_id, normalized_name, exclude_id)).fetchall()
        return [_owner(row) for row in rows]

    def dnc_entries(self) -> list[DncEntry]:
        rows = self.conn.execute(
            "SELECT kind, value_normalized, source, expires_at, reason FROM dnc_list WHERE org_id = %s AND (expires_at IS NULL OR expires_at > now())",
            (self.org_id,),
        ).fetchall()
        return [DncEntry(r["kind"], r["value_normalized"], r["source"], r["expires_at"], r["reason"]) for r in rows]

    def spend(self) -> tuple[float, float]:
        row = self.conn.execute(
            """SELECT COALESCE(sum(cost_usd) FILTER (WHERE created_at >= date_trunc('day', now() AT TIME ZONE 'utc') AT TIME ZONE 'utc'), 0)::float AS today,
                      COALESCE(sum(cost_usd) FILTER (WHERE created_at >= date_trunc('month', now() AT TIME ZONE 'utc') AT TIME ZONE 'utc'), 0)::float AS month
               FROM contact_provider_usage WHERE org_id = %s""",
            (self.org_id,),
        ).fetchone()
        assert row is not None
        return float(row["today"]), float(row["month"])

    def existing_contacts(self, owner_id: str) -> dict[tuple[str, str], ExistingContact]:
        rows = self.conn.execute(
            """SELECT id::text AS id, kind, normalized_value, opted_out, consent_status FROM contacts
               WHERE org_id = %s AND owner_id = %s AND normalized_value IS NOT NULL""",
            (self.org_id, owner_id),
        ).fetchall()
        return {(r["kind"], r["normalized_value"]): ExistingContact(r["id"], bool(r["opted_out"]), r["consent_status"]) for r in rows}

    def upsert_contact(self, record: ContactRecord) -> str:
        """Insert or refresh a contact. An opt-out is never cleared and consent is never changed by a lookup."""
        row = self.conn.execute(
            """INSERT INTO contacts (org_id, owner_id, kind, value, normalized_value, confidence, verification_status, status, source, source_ref,
                 obtained_at, permissible_use, line_type, dnc_status, dnc_checked_at, opted_out, consent_status, for_heir_of)
               VALUES (%s, %s, %s, %s, %s, %s, %s::verification_status, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
               ON CONFLICT (org_id, owner_id, kind, normalized_value) DO UPDATE SET
                 value = EXCLUDED.value, confidence = EXCLUDED.confidence, verification_status = EXCLUDED.verification_status,
                 status = EXCLUDED.status, source = EXCLUDED.source, source_ref = EXCLUDED.source_ref, obtained_at = EXCLUDED.obtained_at,
                 permissible_use = EXCLUDED.permissible_use, line_type = COALESCE(EXCLUDED.line_type, contacts.line_type),
                 dnc_status = EXCLUDED.dnc_status, dnc_checked_at = EXCLUDED.dnc_checked_at,
                 opted_out = contacts.opted_out OR EXCLUDED.opted_out,
                 for_heir_of = COALESCE(EXCLUDED.for_heir_of, contacts.for_heir_of), updated_at = now()
               RETURNING id::text AS id""",
            (self.org_id, record.owner_id, record.kind, record.value, record.normalized_value, record.confidence,
             STATUS_TO_DB[record.status], record.status, record.source, record.source_ref,
             record.obtained_at, record.permissible_use, record.line_type, record.dnc_status, record.dnc_checked_at, record.opted_out,
             record.consent_status, record.for_heir_of),
        ).fetchone()
        assert row is not None
        return str(row["id"])

    def add_verification(self, contact_id: str, verification: Verification, provider: str) -> None:
        self.conn.execute(
            """INSERT INTO contact_verifications (org_id, contact_id, method, result, confidence, verification_status, provider, evidence)
               VALUES (%s, %s, 'cross_check', %s, %s, %s::verification_status, %s, %s)""",
            (self.org_id, contact_id, verification.status, verification.confidence, verification.verification_status, provider, Jsonb(verification.evidence)),
        )

    def mark_dnc(self, owner_id: str, kind: str, normalized_value: str, dnc_status: str | None, opted_out: bool) -> None:
        self.conn.execute(
            """UPDATE contacts SET dnc_status = COALESCE(%s, dnc_status), opted_out = opted_out OR %s, updated_at = now()
               WHERE org_id = %s AND owner_id = %s AND kind = %s AND normalized_value = %s""",
            (dnc_status, opted_out, self.org_id, owner_id, kind, normalized_value),
        )

    def log_usage(self, provider: str, operation: str, owner_id: str | None, cost_usd: float, request_ref: str | None) -> None:
        self.conn.execute(
            "INSERT INTO contact_provider_usage (org_id, provider, operation, owner_id, cost_usd, request_ref) VALUES (%s, %s, %s, %s, %s, %s)",
            (self.org_id, provider, operation, owner_id, cost_usd, request_ref),
        )

    def checkpoint(self) -> None:
        if self.commit_each:
            self.conn.commit()


def usage_report(conn: Conn, org_id: str) -> list[dict[str, Any]]:
    """Cost per call and per owner looked up, by UTC day, provider and operation."""
    return conn.execute(
        """SELECT (created_at AT TIME ZONE 'utc')::date::text AS day, provider, operation, count(*)::int AS calls,
                  count(DISTINCT owner_id)::int AS owners, sum(cost_usd)::float AS cost_usd, avg(cost_usd)::float AS cost_per_call
           FROM contact_provider_usage WHERE org_id = %s GROUP BY 1, 2, 3 ORDER BY 1 DESC, 2, 3""",
        (org_id,),
    ).fetchall()
