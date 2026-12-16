from __future__ import annotations

import os
from functools import cached_property
from pathlib import Path
from typing import Any

import yaml
from dotenv import load_dotenv
from pydantic import BaseModel, Field

ROOT = Path(__file__).resolve().parent
CONFIG_PATH = ROOT / "config.yaml"


class County(BaseModel):
    fips: str = Field(pattern=r"^\d{5}$")
    name: str
    state: str
    kind: str = "county"
    basin: str

    @property
    def county_code(self) -> str:
        return self.fips[2:]


class BasinScope(BaseModel):
    eia_basin: str
    plays: list[str] = []


class Scope(BaseModel):
    counties: list[County]
    basins: dict[str, BasinScope]

    def counties_in(self, state: str) -> list[County]:
        return [county for county in self.counties if county.state == state]

    def by_fips(self) -> dict[str, County]:
        return {county.fips: county for county in self.counties}


class Settings(BaseModel):
    scope: Scope
    sources: dict[str, dict[str, Any]]
    schedule: dict[str, dict[str, str]] = {}
    database_url: str | None = None
    eia_api_key: str | None = None
    data_dir: Path = ROOT.parent / ".data"
    user_agent: str = "EDGE-Energy-Ingestion/0.2 (+contact: data@edge-energy.example)"

    def source(self, name: str) -> dict[str, Any]:
        return self.sources.get(name, {})

    @cached_property
    def inbox(self) -> Path:
        return self.data_dir / "inbox"


def load_settings(path: Path = CONFIG_PATH) -> Settings:
    load_dotenv(ROOT.parent / ".env.local")
    load_dotenv(ROOT.parent / ".env")
    raw = yaml.safe_load(path.read_text(encoding="utf-8"))
    raw["database_url"] = (
        os.environ.get("DATABASE_URL_DIRECT")
        or os.environ.get("POSTGRES_URL_NON_POOLING")  # Vercel Supabase integration
        or os.environ.get("DATABASE_URL")
    )
    raw["eia_api_key"] = os.environ.get("EIA_API_KEY")
    # Secrets piped in from shells can carry a trailing newline.
    for key in ("database_url", "eia_api_key"):
        raw[key] = raw[key].strip() if raw[key] else None
    if os.environ.get("INGESTION_DATA_DIR"):
        raw["data_dir"] = Path(os.environ["INGESTION_DATA_DIR"])
    if os.environ.get("INGESTION_USER_AGENT"):
        raw["user_agent"] = os.environ["INGESTION_USER_AGENT"]
    return Settings.model_validate(raw)
