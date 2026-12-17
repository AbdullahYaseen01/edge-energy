"""Exact interest math. Every value is a `fractions.Fraction`; floats appear only at the edge for display.

Terms:
- decimal interest: the owner's share of the mineral (or royalty) estate in a tract, 0..1.
- NRA (net royalty acres): normalized to a 1/8 royalty, NRA = NMA x royalty / (1/8) for mineral owners,
  or decimal royalty x gross acres x 8 for royalty owners.
- NRI (net revenue interest) in a unit: decimal x lease royalty (mineral) or decimal (royalty), x tract acres / unit acres.
"""

from __future__ import annotations

import re
from fractions import Fraction

_WORDS = {
    "one": 1, "two": 2, "three": 3, "four": 4, "five": 5, "six": 6, "seven": 7, "eight": 8, "nine": 9, "ten": 10,
    "eleven": 11, "twelve": 12, "sixteen": 16, "thirty-two": 32, "sixty-four": 64,
}
_ORDINALS = {
    "half": 2, "halves": 2, "third": 3, "thirds": 3, "fourth": 4, "fourths": 4, "quarter": 4, "quarters": 4,
    "fifth": 5, "fifths": 5, "sixth": 6, "sixths": 6, "seventh": 7, "sevenths": 7, "eighth": 8, "eighths": 8,
    "ninth": 9, "ninths": 9, "tenth": 10, "tenths": 10, "twelfth": 12, "twelfths": 12, "sixteenth": 16,
    "sixteenths": 16, "thirty-second": 32, "thirty-seconds": 32, "sixty-fourth": 64, "sixty-fourths": 64,
}
_NUMERIC = re.compile(r"(\d+)\s*/\s*(\d+)")
_ORDINAL_RE = "|".join(sorted(_ORDINALS, key=len, reverse=True))
_WORDED = re.compile(r"\b(an?|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)[\s-]+(" + _ORDINAL_RE + r")\b")
_PERCENT = re.compile(r"(\d+(?:\.\d+)?)\s*%")
_DECIMAL = re.compile(r"(?<![\d/.])0?\.(\d{1,10})\b")


class FractionError(ValueError):
    pass


def parse_fraction(text: str) -> Fraction:
    """Parse one interest as written, e.g. "an undivided one-half (1/2)", "1/2 of 1/8", "12.5%", ".0625".

    "of" multiplies, so "1/2 of 1/8" is 1/16. A numeric fraction in parentheses that restates the words
    ("one-half (1/2)") is counted once. Raises FractionError when nothing parses, or when words and
    digits disagree, rather than guessing.
    """
    lowered = text.lower().replace("\u2013", "-").replace("\u2014", "-")
    terms = re.split(r"\bof\b(?!\s+the\s+(?:surface|land))", lowered)
    result = Fraction(1)
    found = False
    for term in terms:
        value = _term(term)
        if value is None:
            continue
        result *= value
        found = True
    if not found:
        raise FractionError(f"No fraction in {text!r}")
    if not 0 < result <= 1:
        raise FractionError(f"Interest {result} from {text!r} is outside (0, 1]")
    return result


def _term(term: str) -> Fraction | None:
    numeric = [Fraction(int(a), int(b)) for a, b in _NUMERIC.findall(term) if int(b) != 0]
    worded = []
    for count, ordinal in _WORDED.findall(term):
        numerator = 1 if count in ("a", "an") else _WORDS[count]
        worded.append(Fraction(numerator, _ORDINALS[ordinal]))
    if worded and numeric and worded[0] != numeric[0]:
        raise FractionError(f"Words say {worded[0]} but digits say {numeric[0]} in {term.strip()!r}")
    if worded or numeric:
        return (worded or numeric)[0]
    if (percent := _PERCENT.search(term)) is not None:
        return Fraction(percent.group(1)) / 100
    if (decimal := _DECIMAL.search(term)) is not None:
        return Fraction("0." + decimal.group(1))
    if re.search(r"\b(all|entire|whole)\b", term):
        return Fraction(1)
    return None


def as_text(value: Fraction) -> str:
    return f"{value.numerator}/{value.denominator}"


def from_text(value: str) -> Fraction:
    return Fraction(value)


def to_decimal(value: Fraction, places: int = 10) -> float:
    return round(float(value), places)


def net_mineral_acres(decimal: Fraction, gross_acres: Fraction) -> Fraction:
    return decimal * gross_acres


def nra(decimal: Fraction, gross_acres: Fraction, *, mineral: bool, lease_royalty: Fraction | None = None) -> Fraction:
    """Net royalty acres on the industry 1/8 basis."""
    if mineral:
        royalty = lease_royalty if lease_royalty is not None else Fraction(1, 8)
        return decimal * gross_acres * royalty / Fraction(1, 8)
    return decimal * gross_acres * 8


def nri(decimal: Fraction, *, mineral: bool, lease_royalty: Fraction | None, tract_acres: Fraction | None = None,
        unit_acres: Fraction | None = None) -> Fraction | None:
    """Unit net revenue interest. Mineral owners need the lease royalty; returns None when it is unknown."""
    if mineral:
        if lease_royalty is None:
            return None
        value = decimal * lease_royalty
    else:
        value = decimal
    if tract_acres is not None and unit_acres:
        value *= tract_acres / unit_acres
    return value
