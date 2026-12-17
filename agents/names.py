"""Owner name normalization and matching: deterministic rules first, then fuzzy, with reasons for every score."""

from __future__ import annotations

import re
from dataclasses import dataclass, field

from rapidfuzz import fuzz

_SPOUSE = re.compile(r",?\s*\b(et\s*ux|et\s*vir|and\s+wife|and\s+husband|his\s+wife|her\s+husband)\b.*$", re.I)
_ET_AL = re.compile(r",?\s*\bet\s*al\b\.?", re.I)
_SUFFIX = re.compile(r",?\s*\b(jr|sr|ii|iii|iv|md|phd|esq)\b\.?", re.I)
_ENTITY = {
    "llc": "llc", "l l c": "llc", "inc": "inc", "incorporated": "inc", "corp": "corp", "corporation": "corp",
    "co": "co", "company": "co", "lp": "lp", "ltd": "ltd", "limited": "ltd", "partnership": "lp", "llp": "llp",
}
_TRUST = re.compile(r"\b(trust|trustee|trustees|tr|revocable|irrevocable|living|family trust)\b", re.I)
_ESTATE = re.compile(r"\b(estate of|the estate of|deceased|dec'?d|heirs of|succession of)\b", re.I)


@dataclass(frozen=True)
class NormalizedName:
    raw: str
    key: str
    kind: str  # individual | trust | estate | entity
    first: str = ""
    last: str = ""
    initials: str = ""
    co_owners: bool = False


def normalize(raw: str) -> NormalizedName:
    text = raw.strip().replace(".", "")  # "L.L.C." -> "LLC", "J. A." -> "J A"
    co_owners = bool(_ET_AL.search(text) or _SPOUSE.search(text))
    text = _SPOUSE.sub("", _ET_AL.sub("", text))
    kind = "individual"
    if _ESTATE.search(text):
        kind = "estate"
        text = _ESTATE.sub("", text)
    elif _TRUST.search(text):
        kind = "trust"
    lowered = re.sub(r"[^\w\s&,]", " ", text.lower())
    words = lowered.replace(",", " , ").split()
    if any(word in _ENTITY for word in words) and kind == "individual":
        kind = "entity"
    if kind == "entity":
        words = [_ENTITY.get(word, word) for word in words if word != ","]
        return NormalizedName(raw, " ".join(words), kind, co_owners=co_owners)
    if kind == "individual":
        lowered = _SUFFIX.sub("", lowered)
        if "," in lowered:  # "SMITH, JOHN A" -> "john a smith"
            last, _, rest = lowered.partition(",")
            lowered = f"{rest} {last}"
        parts = [word for word in lowered.replace(",", " ").split() if word not in ("mr", "mrs", "ms", "dr")]
        first = parts[0] if parts else ""
        last = parts[-1] if len(parts) > 1 else ""
        initials = "".join(word[0] for word in parts[1:-1])
        key = " ".join(part for part in (first, initials, last) if part)
        return NormalizedName(raw, key, kind, first, last, initials, co_owners)
    return NormalizedName(raw, " ".join(word for word in words if word != ","), kind, co_owners=co_owners)


@dataclass
class Match:
    score: float
    decision: str  # same | review | different
    reasons: list[str] = field(default_factory=list)


def compare(a: NormalizedName, b: NormalizedName, *, auto: float = 0.92, review: float = 0.75) -> Match:
    """Score two names 0..1 with explanations. `auto` and above is the same owner; below `review` is different."""
    reasons: list[str] = []
    if a.key == b.key:
        return Match(1.0, "same", ["Normalized names are identical."])
    if a.kind != b.kind and {a.kind, b.kind} != {"individual", "estate"}:
        reasons.append(f"Different entity kinds: {a.kind} vs {b.kind}.")
        return Match(0.0, "different", reasons)
    if a.kind in ("individual", "estate") and b.kind in ("individual", "estate"):
        if a.last and b.last and a.last != b.last:
            last = fuzz.ratio(a.last, b.last) / 100
            if last < 0.85:
                return Match(round(last * 0.5, 3), "different", [f"Surnames differ: {a.last} vs {b.last}."])
            reasons.append(f"Surnames nearly match ({last:.2f}); possible spelling variant.")
        first_a, first_b = a.first, b.first
        if first_a == first_b:
            reasons.append("Same first name.")
            score = 0.9
        elif len(first_a) == 1 or len(first_b) == 1:
            if first_a[:1] == first_b[:1]:
                reasons.append("First name is an initial that matches.")
                score = 0.8
            else:
                return Match(0.2, "different", ["First initials differ."])
        else:
            ratio = fuzz.ratio(first_a, first_b) / 100
            reasons.append(f"First names similar at {ratio:.2f}.")
            score = 0.55 + 0.35 * ratio
        if a.initials and b.initials:
            if a.initials == b.initials:
                score += 0.08
                reasons.append("Middle initials match.")
            else:
                score -= 0.3
                reasons.append("Middle initials conflict.")
        if a.kind != b.kind:
            reasons.append("One name is the estate of the other; treated as the same person.")
        score = max(0.0, min(1.0, score))
    else:
        score = fuzz.token_sort_ratio(a.key, b.key) / 100
        reasons.append(f"Token similarity {score:.2f}.")
    decision = "same" if score >= auto else "review" if score >= review else "different"
    return Match(round(score, 3), decision, reasons)
