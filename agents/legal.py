"""Legal description normalization into a canonical tract key.

Texas land is described by survey and abstract (A-123), often with section and block (railroad surveys).
Louisiana uses the Public Land Survey System: section, township (N/S), range (E/W).
Anything without a recognizable anchor is returned unmatched for review, never guessed.
"""

from __future__ import annotations

import re
from dataclasses import dataclass

_ABSTRACT = re.compile(r"\b(?:abstract|abst|a)\s*(?:no\.?|number|#)?\s*[-\s]?\s*(\d{1,5})\b", re.I)
_SECTION = re.compile(r"\b(?:section|sec|sect)\.?\s*(\d{1,3})\b", re.I)
_BLOCK = re.compile(r"\b(?:block|blk)\.?\s*([a-z]?-?\d{1,3}[a-z]?)\b", re.I)
_TOWNSHIP = re.compile(r"\b(?:township|twp|t)\.?\s*(\d{1,2})\s*(north|south|n|s)\b", re.I)
_RANGE = re.compile(r"\b(?:range|rng|r)\.?\s*(\d{1,2})\s*(east|west|e|w)\b", re.I)
_ACRES = re.compile(r"(\d{1,6}(?:,\d{3})*(?:\.\d+)?)\s*(?:gross\s+)?acres", re.I)
_SURVEY = re.compile(r"([A-Z][A-Za-z.&' ]{2,60}?)\s+survey", re.I)
_STR_COMPACT = re.compile(r"\b(\d{1,2})-(\d{1,2})([NS])-(\d{1,2})([EW])\b", re.I)


@dataclass(frozen=True)
class LegalDescription:
    raw: str
    state: str
    abstract: str | None = None
    survey: str | None = None
    section: str | None = None
    block: str | None = None
    township: str | None = None
    range: str | None = None
    acres: float | None = None

    @property
    def matched(self) -> bool:
        if self.state == "LA":
            return bool(self.section and self.township and self.range)
        return bool(self.abstract or (self.section and self.block))

    def tract_key(self, county_fips: str | None) -> str | None:
        if not self.matched:
            return None
        county = (county_fips or "")[2:] or "000"
        if self.state == "LA":
            return f"LA-{county}-S{int(self.section or 0)}-T{self.township}-R{self.range}"
        parts = [f"TX-{county}"]
        if self.abstract:
            parts.append(f"A{int(self.abstract)}")
        if self.section:
            parts.append(f"S{int(self.section)}")
        if self.block:
            parts.append(f"B{self.block.upper()}")
        return "-".join(parts)


def parse_legal(raw: str, state: str) -> LegalDescription:
    text = " ".join(raw.split())
    acres_match = _ACRES.search(text)
    acres = float(acres_match.group(1).replace(",", "")) if acres_match else None
    section = _SECTION.search(text)
    if state == "LA":
        compact = _STR_COMPACT.search(text)
        if compact:
            return LegalDescription(raw, "LA", section=compact.group(1), township=f"{int(compact.group(2))}{compact.group(3).upper()}",
                                    range=f"{int(compact.group(4))}{compact.group(5).upper()}", acres=acres)
        township = _TOWNSHIP.search(text)
        range_ = _RANGE.search(text)
        return LegalDescription(
            raw, "LA",
            section=section.group(1) if section else None,
            township=f"{int(township.group(1))}{township.group(2)[0].upper()}" if township else None,
            range=f"{int(range_.group(1))}{range_.group(2)[0].upper()}" if range_ else None,
            acres=acres,
        )
    abstract = _ABSTRACT.search(text)
    block = _BLOCK.search(text)
    survey = _SURVEY.search(text)
    return LegalDescription(
        raw, "TX",
        abstract=abstract.group(1) if abstract else None,
        survey=" ".join(survey.group(1).split()).upper() if survey else None,
        section=section.group(1) if section else None,
        block=block.group(1) if block else None,
        acres=acres,
    )
