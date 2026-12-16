"""U.S. EIA API v2: daily WTI Cushing (RWTC) and Henry Hub (RNGWHHD) spot prices."""

from __future__ import annotations

import json
from collections.abc import Iterable, Iterator
from datetime import date, timedelta
from typing import Any

from pydantic import BaseModel, field_validator

from ingestion.base import BaseConnector, Mode, QualityCheck, RawFile, SourceBlocked
from ingestion.db import Conn, upsert
from ingestion.http import sha256_bytes

BASE = "https://api.eia.gov/v2"
# Henry Hub lives under natural-gas/pri/fut, not petroleum/pri/spt (verified against the live API).
SERIES = {
    "wti": ("petroleum/pri/spt", "RWTC"),
    "henry_hub": ("natural-gas/pri/fut", "RNGWHHD"),
}
PAGE = 5000


class EiaRow(BaseModel):
    period: str
    series: str
    value: float | None

    @field_validator("value", mode="before")
    @classmethod
    def blank_is_none(cls, value: Any) -> Any:
        return None if value in (None, "", "NA", ".") else value


class PriceRow(BaseModel):
    date: date
    benchmark: str
    price: float


def benchmark_for(series: str) -> str | None:
    return next((key for key, (_, code) in SERIES.items() if code == series), None)


class EiaConnector(BaseConnector[EiaRow, PriceRow]):
    name = "eia"
    parser_version = "eia-v2.1"
    tables = ("commodity_prices",)

    def fetch(self, mode: Mode, cursor: dict[str, str]) -> list[RawFile]:
        key = self.settings.eia_api_key
        if not key:
            raise SourceBlocked("EIA_API_KEY is not set. Register a free key at https://www.eia.gov/opendata/register.php")
        if mode == "backfill" or "last_period" not in cursor:
            start = str(self.config.get("backfill_start", "2021-01-01"))
        else:
            # Re-read a short window so EIA revisions overwrite earlier values.
            last = date.fromisoformat(cursor["last_period"])
            start = (last - timedelta(days=int(self.config.get("revision_days", 14)))).isoformat()
        raws: list[RawFile] = []
        for route, series in SERIES.values():
            offset = 0
            while True:
                url = f"{BASE}/{route}/data/"
                params = {
                    "api_key": key,
                    "frequency": "daily",
                    "data[0]": "value",
                    "facets[series][]": series,
                    "start": start,
                    "sort[0][column]": "period",
                    "sort[0][direction]": "asc",
                    "length": PAGE,
                    "offset": offset,
                }
                body = self.http.get_bytes(url, params)
                source_url = f"{url}?series={series}&start={start}&offset={offset}"
                raws.append(RawFile(url=source_url, sha256=sha256_bytes(body), name=f"{series}@{offset}", content=body))
                rows = json.loads(body).get("response", {}).get("data", [])
                if len(rows) < PAGE:
                    break
                offset += PAGE
        return raws

    def parse(self, raw: RawFile) -> Iterator[EiaRow]:
        assert raw.content is not None
        payload = json.loads(raw.content)
        if "error" in payload:
            raise RuntimeError(f"EIA error: {payload['error']}")
        for item in payload.get("response", {}).get("data", []):
            try:
                yield EiaRow.model_validate(item)
            except ValueError as error:
                self.stats.fail(f"{raw.name}: {error}")

    def normalize(self, records: Iterable[EiaRow]) -> Iterator[PriceRow]:
        for record in records:
            benchmark = benchmark_for(record.series)
            if benchmark is None or record.value is None:
                self.stats.count("skipped")
                continue
            yield PriceRow(date=date.fromisoformat(record.period), benchmark=benchmark, price=record.value)

    def load(self, conn: Conn, rows: Iterable[PriceRow], source_record_id: str) -> None:
        for row in rows:
            outcome = upsert(
                conn,
                """INSERT INTO commodity_prices (date, benchmark, price, source_record_id) VALUES (%s, %s, %s, %s)
                   ON CONFLICT (date, benchmark) DO UPDATE SET price = EXCLUDED.price, source_record_id = EXCLUDED.source_record_id
                   WHERE commodity_prices.price IS DISTINCT FROM EXCLUDED.price
                   RETURNING (xmax = 0) AS inserted""",
                (row.date, row.benchmark, row.price, source_record_id),
            )
            self.stats.count(outcome)

    def next_cursor(self, cursor: dict[str, str], raws: list[RawFile]) -> dict[str, str]:
        periods = [
            item["period"]
            for raw in raws
            if raw.content
            for item in json.loads(raw.content).get("response", {}).get("data", [])
        ]
        return {**cursor, "last_period": max(periods)} if periods else cursor

    def quality_checks(self, conn: Conn) -> list[QualityCheck]:
        row = conn.execute(
            "SELECT count(*)::int AS n FROM commodity_prices WHERE price <= 0 AND benchmark = 'henry_hub' OR price < -50"
        ).fetchone()
        bad = int(row["n"]) if row else 0
        return [QualityCheck("price_range", bad == 0, f"{bad} implausible prices")]
