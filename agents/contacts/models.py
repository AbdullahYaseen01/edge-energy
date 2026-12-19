"""Plain records shared by the runner, the repository and the compliance rules."""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime


@dataclass(frozen=True)
class OwnerRecord:
    id: str
    name: str
    normalized_name: str = ""
    entity_kind: str = "individual"
    do_not_contact: bool = False
    is_deceased: bool = False
    mailing_address: str | None = None  # as recorded in a Week 3 document
    address_document_id: str | None = None  # the document that recorded it


@dataclass(frozen=True)
class ExistingContact:
    id: str
    opted_out: bool
    consent_status: str


@dataclass(frozen=True)
class ContactRecord:
    """One row of `contacts`. Every row carries where it came from, when, and for what permitted use."""

    owner_id: str
    kind: str  # address | phone | email
    value: str
    normalized_value: str
    status: str  # verified | likely | unverified
    confidence: float
    source: str
    source_ref: str
    obtained_at: datetime
    permissible_use: str
    line_type: str | None = None  # phones: mobile | landline | voip | unknown
    dnc_status: str | None = None  # phones: clear | not_scrubbed | internal_dnc | national_dnc
    dnc_checked_at: datetime | None = None
    opted_out: bool = False
    consent_status: str = "none"  # email consent; only a human records consent
    for_heir_of: str | None = None  # decedent owner id when this contact is for an heir


@dataclass(frozen=True)
class DncEntry:
    kind: str  # owner | phone | email | address
    value_normalized: str
    source: str  # internal | opt_out | national_dnc | legal
    expires_at: datetime | None = None
    reason: str | None = None
