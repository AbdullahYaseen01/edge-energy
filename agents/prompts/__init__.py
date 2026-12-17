"""Versioned prompt templates. A version is `<name>.v<N>@<sha8>`, so any edit to a template changes the recorded version."""

from __future__ import annotations

import hashlib
from dataclasses import dataclass
from functools import cache
from pathlib import Path

HERE = Path(__file__).parent


@dataclass(frozen=True)
class Prompt:
    name: str
    version: str
    template: str

    def render(self, **values: str) -> str:
        return self.template.format(**values)


@cache
def prompt(name: str) -> Prompt:
    """Load the highest version of `name` (files are `<name>.v<N>.md`)."""
    files = sorted(HERE.glob(f"{name}.v*.md"), key=lambda path: int(path.stem.rsplit(".v", 1)[1]))
    if not files:
        raise FileNotFoundError(f"No prompt named {name}")
    path = files[-1]
    text = path.read_text(encoding="utf-8-sig")
    digest = hashlib.sha256(text.encode()).hexdigest()[:8]
    return Prompt(name, f"{path.stem}@{digest}", text)
