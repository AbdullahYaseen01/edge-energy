"""Contact verification: pure functions, no I/O.

Each contact point is scored on four factors, each 0 to 1, then weighted into a 0 to 1 confidence:

  document    0.40  matches the mailing address recorded in a Week 3 document (owners.mailing_address)
  agreement   0.30  how many independent providers returned the same normalized value
  recency     0.20  how recently a provider last saw it (or obtained it, when no last-seen date is given)
  validation  0.10  the category validator's verdict (deliverable address, valid phone, deliverable email)

Hard caps: an invalid or undeliverable value is capped at 0.10; an address with an NCOA move on file is capped at 0.30.
Status: `verified` at or above `verified_at`, `likely` at or above `likely_at`, else `unverified`.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import date, datetime
from typing import Any

WEIGHTS = {"document": 0.40, "agreement": 0.30, "recency": 0.20, "validation": 0.10}
AGREEMENT = {0: 0.0, 1: 0.25, 2: 0.75}  # three or more providers score 1.0
GOOD = {"deliverable", "valid"}
BAD = {"invalid", "undeliverable"}
STATUS_TO_DB = {"verified": "verified", "likely": "probable", "unverified": "unverified"}


@dataclass(frozen=True)
class Thresholds:
    verified_at: float = 0.75
    likely_at: float = 0.45
    fresh_days: int = 365
    stale_days: int = 1095


@dataclass(frozen=True)
class Sighting:
    """One provider returning one contact point."""

    provider: str
    obtained_at: datetime
    last_seen: date | None = None
    record_address: str | None = None  # normalized address on the provider record this phone/email came with


@dataclass(frozen=True)
class Verification:
    status: str  # verified | likely | unverified
    confidence: float
    evidence: dict[str, Any]

    @property
    def verification_status(self) -> str:
        """The value for the `verification_status` enum column."""
        return STATUS_TO_DB[self.status]


def document_factor(kind: str, normalized_value: str, recorded_address: str | None, address_document_id: str | None,
                    sightings: list[Sighting]) -> tuple[float, dict[str, Any]]:
    evidence: dict[str, Any] = {"recorded_address": recorded_address, "document_id": address_document_id}
    if not recorded_address:
        return 0.0, {**evidence, "detail": "no mailing address recorded in documents"}
    if kind == "address":
        if normalized_value == recorded_address:
            return 1.0, {**evidence, "detail": "same as the recorded mailing address"}
        number, zip_a = normalized_value.split()[0], normalized_value.split()[-1]
        if number == recorded_address.split()[0] and zip_a == recorded_address.split()[-1] and zip_a.isdigit():
            return 0.5, {**evidence, "detail": "same house number and ZIP as the recorded address, different text"}
        return 0.0, {**evidence, "detail": "differs from the recorded mailing address"}
    if any(s.record_address == recorded_address for s in sightings):
        return 0.5, {**evidence, "detail": "a provider returned it with the recorded mailing address"}
    return 0.0, {**evidence, "detail": "no provider linked it to the recorded mailing address"}


def agreement_factor(sightings: list[Sighting]) -> tuple[float, dict[str, Any]]:
    providers = sorted({s.provider for s in sightings})
    score = AGREEMENT.get(len(providers), 1.0)
    return score, {"providers": providers, "count": len(providers), "detail": f"{len(providers)} provider(s) returned it"}


def recency_factor(sightings: list[Sighting], now: datetime, thresholds: Thresholds) -> tuple[float, dict[str, Any]]:
    seen = [s.last_seen for s in sightings if s.last_seen] or [s.obtained_at.date() for s in sightings]
    if not seen:
        return 0.0, {"detail": "no sighting"}
    latest = max(seen)
    age = (now.date() - latest).days
    basis = "last_seen" if any(s.last_seen for s in sightings) else "obtained_at"
    if age <= thresholds.fresh_days:
        score, detail = 1.0, f"seen {age} days ago (within {thresholds.fresh_days})"
    elif age <= thresholds.stale_days:
        score, detail = 0.5, f"seen {age} days ago (within {thresholds.stale_days})"
    else:
        score, detail = 0.0, f"seen {age} days ago (older than {thresholds.stale_days})"
    return score, {"latest": latest.isoformat(), "age_days": age, "basis": basis, "detail": detail}


def validation_factor(validation: str | None) -> tuple[float, dict[str, Any]]:
    if validation is None:
        return 0.0, {"result": None, "detail": "not validated"}
    if validation in GOOD:
        return 1.0, {"result": validation, "detail": "validator accepted it"}
    if validation == "risky":
        return 0.5, {"result": validation, "detail": "validator rated it risky"}
    return 0.0, {"result": validation, "detail": "validator rejected it"}


def status_for(confidence: float, thresholds: Thresholds) -> str:
    if confidence >= thresholds.verified_at:
        return "verified"
    if confidence >= thresholds.likely_at:
        return "likely"
    return "unverified"


def verify_contact(kind: str, normalized_value: str, sightings: list[Sighting], now: datetime, *, recorded_address: str | None = None,
                   address_document_id: str | None = None, validation: str | None = None, moved: bool = False,
                   thresholds: Thresholds | None = None) -> Verification:
    """Score one contact point. `recorded_address` must already be normalized with `normalize_address`."""
    limits = thresholds or Thresholds()
    factors = {
        "document": document_factor(kind, normalized_value, recorded_address, address_document_id, sightings),
        "agreement": agreement_factor(sightings),
        "recency": recency_factor(sightings, now, limits),
        "validation": validation_factor(validation),
    }
    confidence = sum(WEIGHTS[name] * score for name, (score, _) in factors.items())
    evidence: dict[str, Any] = {name: {**detail, "score": score, "weight": WEIGHTS[name]} for name, (score, detail) in factors.items()}
    caps: list[str] = []
    if validation in BAD:
        confidence = min(confidence, 0.10)
        caps.append(f"capped at 0.10: validator said {validation}")
    if kind == "address" and moved:
        confidence = min(confidence, 0.30)
        caps.append("capped at 0.30: NCOA change of address on file")
    confidence = round(confidence, 4)
    evidence["caps"] = caps
    evidence["thresholds"] = {"verified_at": limits.verified_at, "likely_at": limits.likely_at}
    return Verification(status_for(confidence, limits), confidence, evidence)
