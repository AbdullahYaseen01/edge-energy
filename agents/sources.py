"""Document sources, same pattern as the Week 2 connectors: each yields files to hand to Pipeline.intake.

Working now: FolderSource (watched inbox and bulk upload). County clerk and probate providers need a paid
subscription; `ProviderSource` is the seam they plug into once credentials exist (see DATA_SOURCES.md).
"""

from __future__ import annotations

import csv
import shutil
from collections.abc import Iterator
from dataclasses import dataclass
from pathlib import Path
from typing import Protocol

from ingestion.db import Conn

from .names import normalize

SUPPORTED = {".pdf", ".png", ".jpg", ".jpeg", ".tif", ".tiff"}


@dataclass
class SourceFile:
    path: Path
    source_kind: str
    source_ref: str


class DocumentSource(Protocol):
    name: str

    def pending(self) -> Iterator[SourceFile]: ...

    def done(self, item: SourceFile) -> None: ...


class FolderSource:
    """Files dropped into the inbox are ingested once, then moved to inbox/processed."""

    name = "folder"

    def __init__(self, inbox: Path) -> None:
        self.inbox = inbox
        self.processed = inbox / "processed"

    def pending(self) -> Iterator[SourceFile]:
        self.inbox.mkdir(parents=True, exist_ok=True)
        for path in sorted(self.inbox.iterdir()):
            if path.is_file() and path.suffix.lower() in SUPPORTED:
                yield SourceFile(path, "folder", path.name)

    def done(self, item: SourceFile) -> None:
        self.processed.mkdir(parents=True, exist_ok=True)
        shutil.move(str(item.path), self.processed / item.path.name)


class ProviderSource:
    """County clerk / probate index provider. Not configured: every candidate provider needs a subscription."""

    name = "provider"

    def __init__(self, provider: str) -> None:
        raise NotImplementedError(
            f"{provider} needs a paid account and its terms reviewed before automated access. See DATA_SOURCES.md, 'Recorded documents'."
        )


# ---------- unclaimed property ----------

# Column names differ by export; map what each official file calls the fields we keep.
UNCLAIMED_COLUMNS = {
    "owner_name": ("owner_name", "OWNER_NAME", "Owner Name", "NAME"),
    "property_type": ("property_type", "PROPERTY_TYPE", "Property Type", "PROP_TYPE"),
    "holder_name": ("holder_name", "HOLDER_NAME", "Holder Name", "REPORTED_BY"),
    "amount_band": ("amount_band", "AMOUNT", "Amount", "VALUE_RANGE"),
    "last_known_city": ("city", "CITY", "Owner City", "LAST_KNOWN_CITY"),
    "external_id": ("property_id", "PROPERTY_ID", "Property ID", "ID"),
}
OIL_GAS_HINTS = ("royalt", "mineral", "oil", "gas", "working interest", "lease bonus", "ms04", "ms05", "ms06")


def _pick(row: dict[str, str], names: tuple[str, ...]) -> str | None:
    for name in names:
        if row.get(name):
            return row[name].strip()
    return None


def import_unclaimed(conn: Conn, org_id: str, path: Path, source: str, state: str) -> int:
    """Load an official unclaimed property export (CSV). Keeps only oil and gas related property types."""
    loaded = 0
    with path.open(encoding="utf-8-sig", newline="") as handle:
        for row in csv.DictReader(handle):
            name = _pick(row, UNCLAIMED_COLUMNS["owner_name"])
            kind = (_pick(row, UNCLAIMED_COLUMNS["property_type"]) or "").lower()
            holder = (_pick(row, UNCLAIMED_COLUMNS["holder_name"]) or "").lower()
            if not name or not any(hint in kind or hint in holder for hint in OIL_GAS_HINTS):
                continue
            external = _pick(row, UNCLAIMED_COLUMNS["external_id"]) or f"{name}|{holder}|{kind}"
            result = conn.execute(
                """INSERT INTO unclaimed_property (org_id, source, state_code, owner_name, normalized_name, property_type, holder_name,
                     amount_band, last_known_city, external_id)
                   VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s) ON CONFLICT (source, external_id) DO NOTHING""",
                (org_id, source, state, name, normalize(name).key, kind or None, _pick(row, UNCLAIMED_COLUMNS["holder_name"]),
                 _pick(row, UNCLAIMED_COLUMNS["amount_band"]), _pick(row, UNCLAIMED_COLUMNS["last_known_city"]), external),
            )
            loaded += result.rowcount
    return loaded
