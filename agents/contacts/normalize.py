"""Normalized forms used for de-duplication (contacts unique index) and Do Not Contact matching (dnc_list.value_normalized)."""

from __future__ import annotations

import re

from ..names import normalize as normalize_name

_WORDS = {
    "STREET": "ST", "AVENUE": "AVE", "ROAD": "RD", "DRIVE": "DR", "LANE": "LN", "BOULEVARD": "BLVD", "COURT": "CT",
    "CIRCLE": "CIR", "PLACE": "PL", "PARKWAY": "PKWY", "HIGHWAY": "HWY", "TRAIL": "TRL", "TERRACE": "TER", "SUITE": "STE",
    "APARTMENT": "APT", "NORTH": "N", "SOUTH": "S", "EAST": "E", "WEST": "W",
}


def normalize_phone(raw: str) -> str | None:
    """US numbers to E.164 (`+14325550123`). Anything that is not 10 digits after dropping a leading 1 is None."""
    digits = re.sub(r"\D", "", raw)
    if len(digits) == 11 and digits.startswith("1"):
        digits = digits[1:]
    return f"+1{digits}" if len(digits) == 10 else None


def normalize_email(raw: str) -> str | None:
    value = raw.strip().lower()
    return value if re.fullmatch(r"[^@\s]+@[^@\s]+\.[a-z]{2,}", value) else None


def normalize_address(raw: str) -> str | None:
    """Upper case, no punctuation, USPS street abbreviations, ZIP+4 cut to ZIP. `12 Elm Street, Tulsa, OK 74103-1234` -> `12 ELM ST TULSA OK 74103`."""
    text = re.sub(r"\b(\d{5})-\d{4}\b", r"\1", raw.upper())
    text = re.sub(r"[^\w\s]", " ", text).replace("_", " ")
    text = re.sub(r"\b(P\s*O|POST\s+OFFICE)\s+BOX\b", "PO BOX", text)
    words = [_WORDS.get(word, word) for word in text.split()]
    value = " ".join(word for word in words if word)
    return value or None


def normalize_value(kind: str, raw: str) -> str | None:
    if kind == "phone":
        return normalize_phone(raw)
    if kind == "email":
        return normalize_email(raw)
    if kind == "address":
        return normalize_address(raw)
    if kind == "owner":
        return normalize_name(raw).key or None
    raise ValueError(f"Unknown contact kind {kind!r}")
