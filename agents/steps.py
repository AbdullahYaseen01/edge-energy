"""LLM agents with no database access, so they can be tested with a scripted provider.

classify -> extract -> verify each make one structured call. `facts` flattens an extraction into cited fields, and
`to_event` turns it into a chain-of-title event with deterministic fraction parsing.
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from datetime import date
from fractions import Fraction
from typing import Any, Generic, TypeVar

from pydantic import BaseModel

from .interests import FractionError, parse_fraction
from .llm import LLM, Call, Usage, document_block
from .ocr import PageText
from .prompts import prompt
from .schemas import (
    CONVEYANCE_TYPES,
    DOC_TYPES,
    LEASE_TYPES,
    PROBATE_TYPES,
    Classification,
    ConveyanceExtraction,
    Fact,
    LeaseExtraction,
    PartyFact,
    ProbateExtraction,
    QAVerdict,
)
from .title import Event, Party

T = TypeVar("T", bound=BaseModel)


@dataclass
class Step(Generic[T]):
    output: T
    usage: Usage
    prompt_version: str
    agent: str


def _call(llm: LLM, agent: str, tier: str, name: str, pages: list[PageText], schema: type[Any], document_id: str | None, **values: str) -> Step[Any]:
    template = prompt(name)
    text = template.render(document=document_block([(p.number, p.text or "[page image attached]") for p in pages]), **values)
    images = [p.image_png for p in pages if p.needs_vision and p.image_png]
    output, usage = llm.ask(Call(agent, tier, text, schema, images), schema, document_id)
    return Step(output, usage, template.version, agent)


def classify(llm: LLM, pages: list[PageText], document_id: str | None = None) -> Step[Classification]:
    return _call(llm, "classifier", "fast", "classify", pages, Classification, document_id, doc_types=", ".join(DOC_TYPES))


EXTRACTORS: dict[str, tuple[str, type[BaseModel]]] = {
    **{t: ("extract_conveyance", ConveyanceExtraction) for t in CONVEYANCE_TYPES},
    **{t: ("extract_lease", LeaseExtraction) for t in LEASE_TYPES},
    **{t: ("extract_probate", ProbateExtraction) for t in PROBATE_TYPES},
}


def extract(llm: LLM, doc_type: str, pages: list[PageText], document_id: str | None = None) -> Step[Any] | None:
    """None for types with no extraction schema (power of attorney, release, other); they are filed, not parsed."""
    if doc_type not in EXTRACTORS:
        return None
    name, schema = EXTRACTORS[doc_type]
    return _call(llm, "extractor", "standard", name, pages, schema, document_id, doc_type=doc_type.replace("_", " "))


@dataclass
class FlatFact:
    field: str
    value: str | None
    page: int | None
    quote: str | None
    confidence: float


def facts(model: BaseModel, prefix: str = "") -> list[FlatFact]:
    """Every Fact in a model, with dotted field paths such as grantors[0].name."""
    out: list[FlatFact] = []
    for name in type(model).model_fields:
        value = getattr(model, name)
        path = f"{prefix}{name}"
        if isinstance(value, Fact):
            out.append(FlatFact(path, value.value, value.page, value.quote, value.confidence))
        elif isinstance(value, BaseModel):
            out.extend(facts(value, path + "."))
        elif isinstance(value, list):
            for i, item in enumerate(value):
                if isinstance(item, Fact):
                    out.append(FlatFact(f"{path}[{i}]", item.value, item.page, item.quote, item.confidence))
                elif isinstance(item, BaseModel):
                    out.extend(facts(item, f"{path}[{i}]."))
    return out


def verify(llm: LLM, pages: list[PageText], checked: list[FlatFact], document_id: str | None = None) -> Step[QAVerdict]:
    """Independent re-read with a different prompt and model tier than the extractor."""
    fields = "\n".join(f"- {f.field}: {f.value!r}" for f in checked)
    return _call(llm, "qa_verifier", "hard", "qa_verify", pages, QAVerdict, document_id, fields=fields)


# ---------- deterministic conversion to chain events ----------


_MONTHS = {m: i for i, m in enumerate(["january", "february", "march", "april", "may", "june", "july", "august", "september",
                                       "october", "november", "december"], start=1)}
_WRITTEN = re.compile(r"(?:(\d{1,2})(?:st|nd|rd|th)?\s+day\s+of\s+([a-z]+),?\s+(\d{4}))|(?:([a-z]+)\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4}))", re.I)


def written_date(text: str | None) -> date | None:
    """ISO, MM/DD/YYYY, "January 5, 1980" or "the 5th day of January, 1980". Anything else is None, never guessed."""
    from ingestion.normalize import parse_date as parse

    if not text:
        return None
    if (simple := parse(text.strip())) is not None:
        return simple
    match = _WRITTEN.search(text)
    if not match:
        return None
    day, month, year = (match.group(1), match.group(2), match.group(3)) if match.group(1) else (match.group(5), match.group(4), match.group(6))
    abbreviations = {name[:3]: n for name, n in _MONTHS.items()} | {"sept": 9}
    month_number = _MONTHS.get(month.lower()) or abbreviations.get(month.lower())
    try:
        return date(int(year), month_number, int(day)) if month_number else None
    except ValueError:
        return None


def parse_date(fact: Fact | None) -> date | None:
    return written_date(fact.value) if fact else None


def _parties(parties: list[PartyFact]) -> tuple[Party, ...]:
    return tuple(Party(p.name.value) for p in parties if p.name.value)


@dataclass
class Converted:
    event: Event | None
    errors: list[str]


def to_event(doc_type: str, output: BaseModel, ref: str, order: int = 0) -> Converted:
    errors: list[str] = []
    if isinstance(output, ConveyanceExtraction):
        when = parse_date(output.effective_date) or parse_date(output.recording_date)
        kind_text = (output.interest_kind.value or "").lower()
        royalty = "royalty" in kind_text or doc_type in ("royalty_deed", "orri_assignment")
        try:
            fraction = parse_fraction(output.interest_fraction.value or "")
        except FractionError as error:
            return Converted(None, [f"Interest conveyed could not be read exactly: {error}"])
        of_whole = (output.of_whole.value or "whole").lower().startswith("whole")
        floating = "float" in (output.royalty_kind.value or "").lower() or "of the royalty" in (output.interest_fraction.value or "").lower()
        royalty_kind = "floating" if floating else "fixed"
        if doc_type == "lease_assignment":
            return Converted(None, [])  # moves the leasehold, not the mineral estate
        return Converted(Event(ref, "royalty" if royalty else "conveyance", when, _parties(output.grantors), _parties(output.grantees),
                               fraction, of_whole, royalty_kind, order=order), errors)
    if isinstance(output, ProbateExtraction):
        heirs: list[Party] = []
        for heir in output.heirs:
            if not heir.name.value:
                continue
            try:
                share: Fraction | None = parse_fraction(heir.share.value or "")
            except FractionError:
                share = None
                if heir.share.value and "equal" not in heir.share.value.lower():
                    errors.append(f"Share for {heir.name.value} could not be read: {heir.share.value!r}")
            heirs.append(Party(heir.name.value, share))
        if any(h.share is None for h in heirs) and any(h.share is not None for h in heirs):
            errors.append("Some heir shares are stated and some are not; the split needs review.")
            heirs = [Party(h.name) for h in heirs]
        when = parse_date(output.date_of_death)
        decedent = (Party(output.decedent.value),) if output.decedent.value else ()
        return Converted(Event(ref, "heirship", when, decedent, tuple(heirs), order=order), errors)
    if isinstance(output, LeaseExtraction):
        try:
            rate = parse_fraction(output.royalty_rate.value or "")
        except FractionError as error:
            return Converted(None, [f"Lease royalty could not be read: {error}"])
        return Converted(Event(ref, "lease", parse_date(output.effective_date), lease_royalty=rate, order=order), errors)
    return Converted(None, errors)
