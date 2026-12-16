"""Canonical forms for API numbers, operator names, dates, and well statuses."""

from __future__ import annotations

import re
from datetime import date

STATE_API_CODES = {"TX": "42", "LA": "17"}
_API_STATE_TO_CODE = {value: key for key, value in STATE_API_CODES.items()}

WELL_STATUSES = ("producing", "permitted", "duc", "plugged", "drilling", "shut_in", "unknown")


class ApiNumber(tuple[str, str | None]):
    """(api10, api14 or None)."""

    @property
    def api10(self) -> str:
        return self[0]

    @property
    def api14(self) -> str | None:
        return self[1]


def normalize_api(raw: str | int | None, state: str | None = None) -> ApiNumber | None:
    """Standardize an API number to 10 digits (state + county + unique), keeping a 14-digit form when present.

    Accepts dashed or plain input: 8 digits (county+unique, as RRC files carry), 10, 12, or 14 digits.
    Returns None for blank, all-zero, or malformed values.
    """
    if raw is None:
        return None
    digits = re.sub(r"\D", "", str(raw))
    if not digits or set(digits) == {"0"}:
        return None
    if len(digits) == 8:
        if state not in STATE_API_CODES:
            return None
        digits = STATE_API_CODES[state] + digits
    if len(digits) not in (10, 12, 14):
        return None
    api10 = digits[:10]
    if api10[:2] not in _API_STATE_TO_CODE or api10[2:5] == "000" or api10[5:] == "00000":
        return None
    if state and _API_STATE_TO_CODE[api10[:2]] != state:
        return None
    api14 = digits.ljust(14, "0") if len(digits) > 10 else None
    return ApiNumber((api10, api14))


def format_api(api10: str) -> str:
    return f"{api10[:2]}-{api10[2:5]}-{api10[5:10]}"


_SUFFIXES = {
    "LLC", "L L C", "INC", "INCORPORATED", "CORP", "CORPORATION", "CO", "COMPANY", "LP", "L P", "LTD", "LIMITED",
    "LLP", "PLLC", "PC", "THE",
}
_PUNCT = re.compile(r"[^A-Z0-9 ]+")
_SPACE = re.compile(r"\s+")


def normalize_operator_name(name: str) -> str:
    """Uppercase, drop punctuation and legal-entity suffixes. 'Comstock Oil & Gas, L.L.C.' -> 'COMSTOCK OIL AND GAS'."""
    text = name.upper().replace("&", " AND ")
    text = text.replace("L.L.C.", "LLC").replace("L.P.", "LP")
    text = _SPACE.sub(" ", _PUNCT.sub(" ", text)).strip()
    words = text.split(" ")
    while words and words[0] == "THE":
        words.pop(0)
    while len(words) > 1:
        tail2 = " ".join(words[-2:])
        if tail2 in _SUFFIXES:
            words = words[:-2]
        elif words[-1] in _SUFFIXES:
            words = words[:-1]
        else:
            break
    return " ".join(words)


def display_name(name: str) -> str:
    """Title-case an all-caps regulatory name for display, keeping short acronyms."""
    words = _SPACE.sub(" ", name.strip()).split(" ")
    return " ".join(word if (len(word) <= 3 and word.isupper() and word not in {"AND", "OF", "THE"}) else word.capitalize() for word in words)


def parse_date(raw: str | None) -> date | None:
    """Parse YYYYMMDD, YYYY-MM-DD, or MM/DD/YYYY. Zero-filled and blank values are None."""
    if raw is None:
        return None
    text = raw.strip()
    if not text or set(text) <= {"0", " ", "-", "/"}:
        return None
    try:
        if re.fullmatch(r"\d{8}", text):
            return date(int(text[:4]), int(text[4:6]), int(text[6:8]))
        if re.fullmatch(r"\d{4}-\d{2}-\d{2}", text):
            return date.fromisoformat(text)
        match = re.fullmatch(r"(\d{1,2})/(\d{1,2})/(\d{4})", text)
        if match:
            return date(int(match.group(3)), int(match.group(1)), int(match.group(2)))
    except ValueError:
        return None
    return None


def month_start(year_month: str) -> date | None:
    """'202403' -> date(2024, 3, 1)."""
    if not re.fullmatch(r"\d{6}", year_month or ""):
        return None
    month = int(year_month[4:])
    if not 1 <= month <= 12:
        return None
    return date(int(year_month[:4]), month, 1)


# RRC map layer SYMNUM -> (canonical status, well type). Source: RRC Digital Map Information User Guide,
# "OIL & GAS WELLS (SYMNUM)". Codes not listed fall back to ("unknown", "other").
RRC_SYMNUM: dict[int, tuple[str, str]] = {
    2: ("permitted", "unknown"),
    3: ("plugged", "other"),
    4: ("producing", "oil"),
    5: ("producing", "gas"),
    6: ("producing", "oil_gas"),
    7: ("plugged", "oil"),
    8: ("plugged", "gas"),
    9: ("unknown", "unknown"),
    10: ("plugged", "oil_gas"),
    11: ("unknown", "injection"),
    19: ("shut_in", "oil"),
    20: ("shut_in", "gas"),
    21: ("unknown", "injection"),
    22: ("unknown", "injection"),
    23: ("unknown", "injection"),
    86: ("unknown", "unknown"),
    87: ("unknown", "unknown"),
}


def rrc_status(symnum: int | None) -> tuple[str, str]:
    if symnum is None:
        return ("unknown", "unknown")
    return RRC_SYMNUM.get(symnum, ("unknown", "other"))


def canonical_status(raw: str | None) -> str:
    """Map free-text statuses from any source to the canonical enum."""
    if not raw:
        return "unknown"
    text = raw.strip().lower()
    table = {
        "producing": ("producing", "active", "prod", "completed"),
        "permitted": ("permitted", "permit", "approved", "location"),
        "drilling": ("drilling", "spudded", "spud"),
        "duc": ("duc", "drilled uncompleted", "waiting on completion"),
        "plugged": ("plugged", "p&a", "plugged and abandoned", "abandoned", "dry"),
        "shut_in": ("shut in", "shut-in", "shutin", "inactive", "temporarily abandoned"),
    }
    for status, keys in table.items():
        if any(text == key or text.startswith(key) for key in keys):
            return status
    return "unknown"
