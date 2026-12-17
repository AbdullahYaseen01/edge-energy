from __future__ import annotations

import os
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path
from typing import Any

import yaml
from dotenv import load_dotenv

ROOT = Path(__file__).resolve().parent.parent


@dataclass(frozen=True)
class AgentSettings:
    raw: dict[str, Any]
    database_url: str | None
    anthropic_key: str | None

    def model(self, tier: str) -> str:
        return str(self.raw["models"][tier])

    def price(self, model: str) -> tuple[float, float]:
        entry = self.raw["pricing"].get(model, {"input": 0.0, "output": 0.0})
        return float(entry["input"]), float(entry["output"])

    def threshold(self, name: str) -> float:
        return float(self.raw["thresholds"][name])

    def budget(self, name: str) -> float:
        return float(self.raw["budgets"][name])

    @property
    def provider(self) -> str:
        return os.environ.get("AGENTS_PROVIDER") or str(self.raw["provider"])

    def path(self, key: str) -> Path:
        return ROOT / str(self.raw["sources"][key])


@lru_cache(maxsize=1)
def load_agent_settings() -> AgentSettings:
    load_dotenv(ROOT / ".env.local")
    raw = yaml.safe_load((Path(__file__).parent / "config.yaml").read_text(encoding="utf-8"))
    url = os.environ.get("DATABASE_URL_DIRECT") or os.environ.get("POSTGRES_URL_NON_POOLING")
    key = os.environ.get("ANTHROPIC_API_KEY")
    return AgentSettings(raw, url.strip().strip('"') if url else None, key.strip() if key else None)
