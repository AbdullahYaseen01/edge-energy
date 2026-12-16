"""Louisiana SONRIS (Department of Energy and Natural Resources).

Blocked on purpose. As of 2026-12-16, every SONRIS host (www.sonris.com, sonris-gis.dnr.la.gov,
sonris-www.dnr.state.la.us) answers non-browser clients with a Cloudflare 403, and DENR publishes no
documented API or bulk download. The brief says to stop rather than work around access controls, so
this connector records a failed run with that reason until DENR grants a permitted access method.
See ingestion/connectors/la_sonris/README.md.
"""

from __future__ import annotations

from collections.abc import Iterable, Iterator

from ingestion.base import BaseConnector, Mode, RawFile, SourceBlocked
from ingestion.db import Conn

REASON = (
    "SONRIS blocks automated clients (Cloudflare 403) and DENR publishes no documented API or bulk export. "
    "Not ingesting until DENR grants a permitted access method."
)


class LaSonrisConnector(BaseConnector[dict[str, str], dict[str, str]]):
    name = "la_sonris"
    parser_version = "la-sonris-v0"
    tables = ()

    def fetch(self, mode: Mode, cursor: dict[str, str]) -> list[RawFile]:
        raise SourceBlocked(REASON)

    def parse(self, raw: RawFile) -> Iterator[dict[str, str]]:
        return iter(())

    def normalize(self, records: Iterable[dict[str, str]]) -> Iterator[dict[str, str]]:
        return iter(())

    def load(self, conn: Conn, rows: Iterable[dict[str, str]], source_record_id: str) -> None:
        return None
