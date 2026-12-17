"""Gold-set evaluation: classification accuracy, field exact match, decimal-interest accuracy and cost per document.

Each case in gold/ is JSON:
  {"id": "...", "file": "docs/x.pdf" | null, "pages": ["page 1 text", ...], "doc_type": "mineral_deed",
   "expected": {"grantors[0].name": "Alice Moore", "interest_fraction": "1/2", ...},
   "mock": {"classify": {...}, "extract": {...}}}      # recorded answers, used only with --provider mock

Fractions are compared as exact rationals after deterministic parsing; dates as dates; names after normalization;
other text case- and space-insensitively. The report is written to eval/reports/ with the prompt versions used.
"""

from __future__ import annotations

import json
import re
import sys
from collections import defaultdict
from collections.abc import Callable
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from ..config import load_agent_settings
from ..interests import FractionError, parse_fraction
from ..llm import LLM, Call, Ledger, MockProvider, Provider, build_provider
from ..names import normalize
from ..ocr import PageText, extract_pages
from ..prompts import prompt
from ..steps import EXTRACTORS, classify, extract, facts, written_date

HERE = Path(__file__).parent
KEY_FIELDS = re.compile(r"(^|\.)(name|interest_fraction|legal_description|effective_date|recording_date|royalty_rate|share|decedent)$")


def _same(field: str, got: str | None, want: str) -> bool:
    if got is None:
        return False
    if field.endswith(("fraction", "share", "royalty_rate")):
        try:
            return parse_fraction(got) == parse_fraction(want)
        except FractionError:
            return False
    if field.endswith(("date", "date_of_death")):
        return written_date(got) is not None and written_date(got) == written_date(want)
    if field.endswith(("name", "decedent")):
        return normalize(got).key == normalize(want).key
    return _squash(got) == _squash(want)


def _squash(text: str) -> str:
    return re.sub(r"\s+", " ", text).strip().lower()


def _recorded(case: dict[str, Any]) -> Callable[[Call], dict[str, Any]]:
    def answer(call: Call) -> dict[str, Any]:
        return dict(case["mock"]["classify" if call.agent == "classifier" else "extract"])

    return answer


def _pages(case: dict[str, Any]) -> list[PageText]:
    if case.get("file"):
        return extract_pages(HERE / "gold" / case["file"], ["native", "tesseract", "vision"]).pages
    return [PageText(i, text, [], 612, 792, "native", 1.0) for i, text in enumerate(case["pages"], start=1)]


def evaluate(cases: list[dict[str, Any]], provider: Provider) -> dict[str, Any]:
    settings = load_agent_settings()
    per_type: dict[str, dict[str, float]] = defaultdict(lambda: defaultdict(float))
    totals: dict[str, float] = defaultdict(float)
    misses: list[str] = []
    for case in cases:
        llm = LLM(settings, provider, Ledger(settings))
        if isinstance(provider, MockProvider):
            provider.script = _recorded(case)
        pages = _pages(case)
        kind = case["doc_type"]
        stats = per_type[kind]
        stats["documents"] += 1
        predicted = classify(llm, pages).output.segments[0].doc_type
        stats["classified_right"] += predicted == kind
        if predicted != kind:
            misses.append(f"{case['id']}: classified {predicted}, expected {kind}")
        step = extract(llm, kind, pages) if kind in EXTRACTORS else None
        got = {f.field: f.value for f in facts(step.output)} if step else {}
        for field, want in case.get("expected", {}).items():
            ok = _same(field, got.get(field), str(want))
            stats["fields"] += 1
            stats["fields_right"] += ok
            if KEY_FIELDS.search(field):
                stats["key_fields"] += 1
                stats["key_right"] += ok
            if field.endswith("interest_fraction"):
                stats["decimals"] += 1
                stats["decimals_right"] += ok
            stats["extracted"] += got.get(field) is not None
            if not ok:
                misses.append(f"{case['id']}: {field} = {got.get(field)!r}, expected {want!r}")
        stats["cost"] += sum(u.cost_usd for _, _, u in llm.ledger.usage)
    for stats in per_type.values():
        for name, value in stats.items():
            totals[name] += value
    return {"per_type": per_type, "totals": totals, "misses": misses}


def _pct(right: float, total: float) -> str:
    return f"{right / total:.1%}" if total else "n/a"


def report(result: dict[str, Any], provider_name: str) -> str:
    settings = load_agent_settings()
    t = result["totals"]
    classification = t["classified_right"] / t["documents"] if t["documents"] else 0.0
    key = t["key_right"] / t["key_fields"] if t["key_fields"] else 0.0
    passed = classification >= 0.95 and key >= 0.90 and t["documents"] >= 50
    lines = [
        f"# Agent eval report, {datetime.now(UTC):%Y-%m-%d %H:%M} UTC",
        "",
        f"Provider: {provider_name}. Models: {settings.model('fast')} (classify), {settings.model('standard')} (extract).",
        "Prompts: " + ", ".join(prompt(name).version for name in ("classify", "extract_conveyance", "extract_lease", "extract_probate")),
        "",
        f"**Gate {'passed' if passed else 'not passed'}.** Needs >= 50 documents, classification >= 95% and key fields >= 90%. "
        f"This run: {int(t['documents'])} documents, classification {_pct(t['classified_right'], t['documents'])}, "
        f"key fields {_pct(t['key_right'], t['key_fields'])}.",
        "",
        "| Type | Docs | Classification | Field recall | Field precision | Key fields | Decimal interest | Cost / doc |",
        "| --- | --- | --- | --- | --- | --- | --- | --- |",
    ]
    for kind, s in sorted(result["per_type"].items()) + [("**all**", t)]:
        lines.append(
            f"| {kind} | {int(s['documents'])} | {_pct(s['classified_right'], s['documents'])} | {_pct(s['fields_right'], s['fields'])} | "
            f"{_pct(s['fields_right'], s['extracted'])} | {_pct(s['key_right'], s['key_fields'])} | {_pct(s['decimals_right'], s['decimals'])} | "
            f"${s['cost'] / s['documents']:.4f} |" if s["documents"] else f"| {kind} | 0 |"
        )
    if result["misses"]:
        lines += ["", "## Misses", "", *[f"- {m}" for m in result["misses"]]]
    return "\n".join(lines) + "\n"


def load_cases() -> list[dict[str, Any]]:
    return [json.loads(p.read_text(encoding="utf-8")) for p in sorted((HERE / "gold").glob("*.json"))]


def main(provider_name: str | None = None) -> int:
    settings = load_agent_settings()
    name = provider_name or settings.provider
    provider: Provider = MockProvider(lambda call: {}) if name == "mock" else build_provider(settings)
    cases = load_cases()
    if name != "mock":
        cases = [c for c in cases if not c.get("synthetic")]
        if not cases:
            print("No real gold documents yet; add labeled cases to agents/eval/gold/ (see README there).", file=sys.stderr)
            return 1
    text = report(evaluate(cases, provider), name)
    out = HERE / "reports" / f"{datetime.now(UTC):%Y%m%d-%H%M}-{name}.md"
    out.parent.mkdir(exist_ok=True)
    out.write_text(text, encoding="utf-8")
    (HERE / "reports" / f"latest-{name}.md").write_text(text, encoding="utf-8")
    print(text)
    return 0


__all__ = ["main", "evaluate", "report"]
