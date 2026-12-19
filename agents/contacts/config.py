from __future__ import annotations

from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path
from typing import Any

import yaml

CONFIG_PATH = Path(__file__).parent / "config.yaml"


@dataclass(frozen=True)
class ContactSettings:
    raw: dict[str, Any]

    def skip_trace_providers(self) -> list[str]:
        names = self.raw["providers"]["skip_trace"]
        return [str(name) for name in (names if isinstance(names, list) else [names])]

    def provider(self, category: str) -> str:
        """Configured provider name for `address`, `phone`, `email` or `national_dnc`."""
        return str(self.raw["providers"][category])

    def mock_cost(self, category: str) -> float:
        return float(self.raw["mock_costs"][category])

    def budget(self, name: str) -> float:
        return float(self.raw["budgets"][name])

    @property
    def permissible_use(self) -> str:
        return str(self.raw["permissible_use"]).strip()

    def verification(self, name: str) -> float:
        return float(self.raw["verification"][name])


def read_contact_settings(path: Path = CONFIG_PATH) -> ContactSettings:
    return ContactSettings(yaml.safe_load(path.read_text(encoding="utf-8")))


@lru_cache(maxsize=1)
def load_contact_settings() -> ContactSettings:
    return read_contact_settings()
