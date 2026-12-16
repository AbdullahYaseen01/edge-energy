"""Connector contract: fetch -> parse -> normalize -> load, with lineage recorded at each step."""

from __future__ import annotations

from abc import ABC, abstractmethod
from collections.abc import Iterable, Iterator
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, ClassVar, Generic, Literal, TypeVar

from ingestion.config import Settings
from ingestion.db import Conn
from ingestion.http import HttpClient

Mode = Literal["backfill", "incremental"]
ParsedT = TypeVar("ParsedT")
CanonicalT = TypeVar("CanonicalT")


@dataclass
class RawFile:
    """One fetched payload. Either content (small API responses) or path (bulk downloads) is set."""

    url: str
    sha256: str
    name: str = ""
    content: bytes | None = None
    path: Path | None = None
    meta: dict[str, str] = field(default_factory=dict)


@dataclass
class LoadStats:
    inserted: int = 0
    updated: int = 0
    skipped: int = 0
    failed: int = 0
    errors: list[str] = field(default_factory=list)

    def count(self, outcome: str) -> None:
        setattr(self, outcome, getattr(self, outcome) + 1)

    def fail(self, message: str) -> None:
        self.failed += 1
        if len(self.errors) < 200:
            self.errors.append(message)

    def as_counts(self) -> dict[str, int]:
        return {"inserted": self.inserted, "updated": self.updated, "skipped": self.skipped, "failed": self.failed}


@dataclass
class QualityCheck:
    name: str
    passed: bool
    detail: str

    def as_dict(self) -> dict[str, Any]:
        return {"name": self.name, "passed": self.passed, "detail": self.detail}


class SourceBlocked(RuntimeError):
    """The source cannot be accessed legally or reliably by automation. The run fails with this reason."""


class BaseConnector(ABC, Generic[ParsedT, CanonicalT]):
    name: ClassVar[str]
    parser_version: ClassVar[str]
    #: Tables whose row counts the runner compares before and after a run.
    tables: ClassVar[tuple[str, ...]] = ()
    min_interval: ClassVar[float] = 1.0

    def __init__(self, settings: Settings, http: HttpClient | None = None) -> None:
        self.settings = settings
        self.config = settings.source(self.name)
        self.http = http or HttpClient(settings.user_agent, float(self.config.get("min_interval_seconds", self.min_interval)))
        self.stats = LoadStats()

    @property
    def inbox(self) -> Path:
        """Files dropped here by hand are loaded like downloads (for sources a browser must fetch)."""
        return self.settings.inbox / self.name

    @abstractmethod
    def fetch(self, mode: Mode, cursor: dict[str, str]) -> list[RawFile]: ...

    @abstractmethod
    def parse(self, raw: RawFile) -> Iterator[ParsedT]: ...

    @abstractmethod
    def normalize(self, records: Iterable[ParsedT]) -> Iterator[CanonicalT]: ...

    @abstractmethod
    def load(self, conn: Conn, rows: Iterable[CanonicalT], source_record_id: str) -> None: ...

    def next_cursor(self, cursor: dict[str, str], raws: list[RawFile]) -> dict[str, str]:
        return cursor

    def quality_checks(self, conn: Conn) -> list[QualityCheck]:
        return []
