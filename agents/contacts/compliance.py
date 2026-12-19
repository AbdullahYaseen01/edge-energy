"""Contact compliance rules enforced in code: Do Not Contact, opt-outs, calling permission and spend caps.

There is deliberately no dialing, texting or emailing code in this package. `may_call` only answers whether a person may
place a manual call; it never places one.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import UTC, datetime, timedelta

from .models import ContactRecord, DncEntry, OwnerRecord
from .normalize import normalize_value

SCRUB_MAX_AGE = timedelta(days=31)  # the Telemarketing Sales Rule requires a fresh registry download at least every 31 days
BLOCKED_DNC = {"internal_dnc", "national_dnc"}


class DncList:
    """Active entries from dnc_list, matched on (kind, normalized value). Expired entries are ignored."""

    def __init__(self, entries: list[DncEntry], now: datetime) -> None:
        self.entries = {(e.kind, e.value_normalized): e for e in entries if e.expires_at is None or e.expires_at > now}

    def match(self, kind: str, normalized_value: str) -> DncEntry | None:
        return self.entries.get((kind, normalized_value))

    def blocks_owner(self, owner: OwnerRecord) -> str | None:
        """Why this owner must not be contacted, or None. `owner` entries match the owner id or the normalized name."""
        if owner.do_not_contact:
            return "owner marked do_not_contact"
        name = owner.normalized_name or normalize_value("owner", owner.name) or ""
        for value in (owner.id, name):
            entry = self.match("owner", value)
            if entry:
                return f"owner on dnc_list ({entry.source})"
        return None


def phone_dnc_status(entry: DncEntry | None, national_status: str, checked_at: datetime | None) -> tuple[str, datetime | None]:
    """dnc_status for a phone: internal list first, then the national scrub. `not_scrubbed` until a real scrub runs."""
    if entry is not None:
        return ("national_dnc" if entry.source == "national_dnc" else "internal_dnc"), None
    if national_status == "listed":
        return "national_dnc", checked_at
    if national_status == "clear" and checked_at is not None:
        return "clear", checked_at
    return "not_scrubbed", None


def may_call(contact: ContactRecord, now: datetime | None = None) -> tuple[bool, str]:
    """Whether a person may place a manual call to this number. False unless it is a phone, not opted out, and scrubbed
    clear against the National DNC Registry within 31 days. Never permits autodialed, prerecorded or text contact."""
    when = now or datetime.now(UTC)
    if contact.kind != "phone":
        return False, "not a phone number"
    if contact.opted_out:
        return False, "opted out"
    if contact.dnc_status in BLOCKED_DNC:
        return False, f"on Do Not Call list ({contact.dnc_status})"
    if contact.dnc_status != "clear":
        return False, f"not scrubbed against the National DNC Registry ({contact.dnc_status or 'no status'})"
    if contact.dnc_checked_at is None or when - contact.dnc_checked_at > SCRUB_MAX_AGE:
        return False, "National DNC scrub is missing or older than 31 days"
    if contact.line_type in (None, "unknown"):
        return False, "line type unknown"
    note = "; mobile: no autodialer, prerecorded voice or text without prior express written consent" if contact.line_type == "mobile" else ""
    return True, f"manual call permitted: DNC clear as of {contact.dnc_checked_at.date().isoformat()}{note}"


class BudgetExceeded(RuntimeError):
    pass


@dataclass
class Budget:
    """Daily and monthly USD caps on paid lookups. `spent_*` are loaded from contact_provider_usage."""

    per_day_usd: float
    per_month_usd: float
    spent_today: float = 0.0
    spent_month: float = 0.0

    def ensure(self, cost: float, what: str) -> None:
        """Raise before a call that would take spend past either cap."""
        for period, cap, spent in (("daily", self.per_day_usd, self.spent_today), ("monthly", self.per_month_usd, self.spent_month)):
            if spent + cost > cap + 1e-9:
                raise BudgetExceeded(f"{what} (${cost:.4f}) would pass the {period} contact lookup cap of ${cap:.2f} (spent ${spent:.4f}).")

    def record(self, cost: float) -> None:
        self.spent_today += cost
        self.spent_month += cost
