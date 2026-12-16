from __future__ import annotations

import json
import sys
from datetime import UTC, datetime
from typing import Any


class StructuredLogger:
    """One JSON object per line on stderr, so a hosted worker can ship logs as-is."""

    def _emit(self, level: str, event: str, fields: dict[str, Any]) -> None:
        record = {"ts": datetime.now(UTC).isoformat(timespec="seconds"), "level": level, "event": event, **fields}
        sys.stderr.write(json.dumps(record, default=str) + "\n")

    def info(self, event: str, **fields: Any) -> None:
        self._emit("info", event, fields)

    def warning(self, event: str, **fields: Any) -> None:
        self._emit("warning", event, fields)

    def error(self, event: str, **fields: Any) -> None:
        self._emit("error", event, fields)


log = StructuredLogger()
