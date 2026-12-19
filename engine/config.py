"""Loads engine assumptions and tax rules from YAML. Nothing numeric is hard-coded elsewhere."""

from __future__ import annotations

import hashlib
import json
from dataclasses import dataclass
from datetime import date
from functools import lru_cache
from pathlib import Path
from typing import Any

import yaml

CONFIG_DIR = Path(__file__).parent / "config"
EARLIEST = date(1900, 1, 1)


@dataclass(frozen=True)
class DeclineBounds:
    di_min: float
    di_max: float
    b_min: float
    b_max: float
    dmin: float


@dataclass(frozen=True)
class TaxRule:
    state: str
    tax_type: str
    product: str
    rate: float
    basis: str
    effective_from: date
    effective_to: date | None
    applies_to_royalty: bool
    source_url: str
    notes: str
    condition: str | None = None  # "completed_before:YYYY-MM-DD" or "completed_on_or_after:YYYY-MM-DD"

    def matches_completion(self, completed: date | None) -> bool:
        """Rules split by well completion date. An unknown date takes the completed_before (older, usually higher) rate."""
        if not self.condition:
            return True
        kind, _, when = self.condition.partition(":")
        cutoff = date.fromisoformat(when)
        if kind == "completed_before":
            return completed is None or completed < cutoff
        if kind == "completed_on_or_after":
            return completed is not None and completed >= cutoff
        raise ValueError(f"unknown tax rule condition {self.condition!r}")


@dataclass(frozen=True)
class Assumptions:
    raw: dict[str, Any]
    tax_rules: tuple[TaxRule, ...]

    def section(self, name: str) -> dict[str, Any]:
        value = self.raw[name]
        assert isinstance(value, dict)
        return value

    def by_basin(self, section: str, basin: str | None) -> dict[str, Any]:
        """Basin entry merged over the section default."""
        table = self.section(section)
        merged = dict(table["default"])
        if basin and basin in table:
            merged.update(table[basin])
        return merged

    def decline_bounds(self, basin: str | None) -> DeclineBounds:
        values = self.by_basin("decline_bounds", basin)
        return DeclineBounds(**{key: float(values[key]) for key in ("di_min", "di_max", "b_min", "b_max", "dmin")})

    def unit_acres(self, basin: str | None) -> float:
        table = self.section("reference_interest")["unit_acres"]
        return float(table.get(basin or "", table["default"]))

    def reference_nri(self, basin: str | None) -> float:
        ref = self.section("reference_interest")
        return float(ref["nra"]) * float(ref["standard_royalty"]) / self.unit_acres(basin)

    def taxes_for(self, state: str, on: date, completed: date | None = None) -> list[TaxRule]:
        return [
            rule
            for rule in self.tax_rules
            if rule.state == state
            and rule.applies_to_royalty
            and rule.effective_from <= on
            and (rule.effective_to is None or on <= rule.effective_to)
            and rule.matches_completion(completed)
        ]

    def digest(self) -> str:
        """Hash of every assumption, stored with each valuation so a rerun with the same inputs is recognizable."""
        payload = {"raw": self.raw, "tax": [rule.__dict__ for rule in self.tax_rules]}
        return hashlib.sha256(json.dumps(payload, sort_keys=True, default=str).encode()).hexdigest()[:16]


def _date(value: Any) -> date | None:
    if value in (None, "", "null"):
        return None
    if isinstance(value, date):
        return value
    return date.fromisoformat(str(value))


def parse_tax_rules(data: dict[str, Any]) -> tuple[TaxRule, ...]:
    rules = []
    for item in data.get("rules", []):
        # A rule whose start date the source does not publish (e.g. the Texas gas cleanup fee) is treated as in force
        # since before any production we hold.
        start = _date(item.get("effective_from")) or EARLIEST
        rules.append(
            TaxRule(
                state=str(item["state"]),
                tax_type=str(item["tax_type"]),
                product=str(item["product"]),
                rate=float(item["rate"]),
                basis=str(item["basis"]),
                effective_from=start,
                effective_to=_date(item.get("effective_to")),
                applies_to_royalty=bool(item.get("applies_to_royalty", True)),
                source_url=str(item["source_url"]),
                notes=str(item.get("notes") or ""),
                condition=item.get("condition"),
            )
        )
    return tuple(rules)


def load_assumptions(path: Path | None = None, tax_path: Path | None = None) -> Assumptions:
    raw = yaml.safe_load((path or CONFIG_DIR / "assumptions.yaml").read_text(encoding="utf-8"))
    tax_file = tax_path or CONFIG_DIR / "tax_rules.yaml"
    tax = yaml.safe_load(tax_file.read_text(encoding="utf-8")) if tax_file.exists() else {"rules": []}
    return Assumptions(raw=raw, tax_rules=parse_tax_rules(tax))


@lru_cache(maxsize=1)
def default_assumptions() -> Assumptions:
    return load_assumptions()
