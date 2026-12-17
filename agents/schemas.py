"""Structured outputs. Every extracted value is a `Fact`: the value as written, the page, the exact quote, a confidence."""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, Field

DocType = Literal[
    "mineral_deed", "royalty_deed", "warranty_deed", "oil_gas_lease", "lease_assignment", "orri_assignment",
    "division_order", "ratification", "stipulation_of_interest", "affidavit_of_heirship", "judgment_of_possession",
    "probate_order", "power_of_attorney", "release", "other",
]
DOC_TYPES: tuple[str, ...] = DocType.__args__  # type: ignore[attr-defined]
CONVEYANCE_TYPES = {"mineral_deed", "royalty_deed", "warranty_deed", "orri_assignment", "lease_assignment", "stipulation_of_interest"}
PROBATE_TYPES = {"affidavit_of_heirship", "judgment_of_possession", "probate_order"}
LEASE_TYPES = {"oil_gas_lease"}


class Fact(BaseModel):
    value: str | None = Field(description="The value exactly as written, or null if absent or illegible.")
    page: int | None = Field(default=None, description="1-based page number where the value appears.")
    quote: str | None = Field(default=None, description="The exact words on the page that support the value.")
    confidence: float = Field(ge=0, le=1, description="0..1; lower it for poor scans, handwriting or ambiguity.")


class PartyFact(BaseModel):
    name: Fact
    address: Fact | None = Field(default=None, description="Mailing address printed in the document, if any.")
    capacity: str | None = Field(default=None, description="e.g. individually, as trustee, as independent executor")


class Segment(BaseModel):
    start_page: int
    end_page: int
    doc_type: DocType
    confidence: float = Field(ge=0, le=1)


class Classification(BaseModel):
    segments: list[Segment] = Field(description="One entry per instrument; a single document has one segment.")
    state: Fact
    county: Fact
    instrument_number: Fact
    volume: Fact
    book_page: Fact
    recording_date: Fact


class ConveyanceExtraction(BaseModel):
    grantors: list[PartyFact]
    grantees: list[PartyFact]
    effective_date: Fact
    recording_date: Fact
    legal_description: Fact
    gross_acres: Fact
    interest_fraction: Fact = Field(description='Interest conveyed as written, e.g. "an undivided one-half (1/2)".')
    of_whole: Fact = Field(description='"whole" if the fraction is of the whole estate, "grantor" if of grantor\'s interest.')
    interest_kind: Fact = Field(description="mineral, royalty, overriding royalty, or working interest")
    term: Fact = Field(description="perpetual, or the term as written")
    royalty_kind: Fact = Field(description="For royalty: fixed (of production) or floating (of royalty); else null.")
    reservations: list[Fact] = Field(default_factory=list)


class LeaseExtraction(BaseModel):
    lessors: list[PartyFact]
    lessee: PartyFact
    effective_date: Fact
    recording_date: Fact
    legal_description: Fact
    gross_acres: Fact
    royalty_rate: Fact
    primary_term: Fact
    pugh_clause: Fact = Field(description='"yes" or "no"')


class Heir(BaseModel):
    name: Fact
    share: Fact = Field(description="Share of the decedent's estate as written")
    relation: str | None = None
    address: Fact | None = None


class ProbateExtraction(BaseModel):
    decedent: Fact
    date_of_death: Fact
    case_number: Fact
    heirs: list[Heir]
    legal_description: Fact


class QACheck(BaseModel):
    field: str
    agrees: bool
    correct_value: str | None = None
    page: int | None = None
    quote: str | None = None
    confidence: float = Field(ge=0, le=1)


class QAVerdict(BaseModel):
    checks: list[QACheck]
