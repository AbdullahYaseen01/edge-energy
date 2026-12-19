"""Contact data provider interfaces, deterministic mocks and the registry that picks providers by name from config.

Every call returns what it cost in USD and the provider's request reference so it can be logged in contact_provider_usage.
No paid provider is integrated yet; the client chooses from a shortlist. To add one, implement the Protocol for its
category, add a factory to REGISTRY under a new name, and name it in agents/contacts/config.yaml.
"""

from __future__ import annotations

import hashlib
from collections.abc import Callable
from dataclasses import dataclass, field
from datetime import UTC, date, datetime, timedelta
from typing import Any, Literal, Protocol

from .config import ContactSettings
from .models import OwnerRecord
from .normalize import normalize_address, normalize_email, normalize_phone

LineType = Literal["mobile", "landline", "voip", "unknown"]
EmailVerdict = Literal["deliverable", "risky", "invalid"]
DncVerdict = Literal["clear", "listed", "not_scrubbed"]


@dataclass(frozen=True)
class Billed:
    provider: str  # configured provider name
    source: str  # stored in contacts.source; mocks always say "mock"
    cost_usd: float
    request_ref: str


@dataclass(frozen=True)
class ContactCandidate:
    kind: str  # address | phone | email
    value: str
    provider: str
    source: str
    request_ref: str
    last_seen: date | None = None
    record_address: str | None = None  # the address on the provider's person record that this phone or email came with


@dataclass(frozen=True)
class SkipTraceResult(Billed):
    candidates: list[ContactCandidate] = field(default_factory=list)


@dataclass(frozen=True)
class AddressResult(Billed):
    address: str = ""
    standardized: str | None = None
    deliverable: bool = False
    moved: bool = False  # NCOA change of address on file


@dataclass(frozen=True)
class PhoneResult(Billed):
    phone: str = ""
    line_type: LineType = "unknown"
    valid: bool = False


@dataclass(frozen=True)
class EmailResult(Billed):
    email: str = ""
    result: EmailVerdict = "invalid"


@dataclass(frozen=True)
class DncResult(Billed):
    phone: str = ""
    status: DncVerdict = "not_scrubbed"
    checked_at: datetime | None = None


class SkipTraceProvider(Protocol):
    name: str
    estimated_cost: float  # checked against the budget before the call

    def lookup(self, owner: OwnerRecord) -> SkipTraceResult: ...


class AddressValidator(Protocol):
    name: str
    estimated_cost: float

    def validate(self, address: str) -> AddressResult: ...


class PhoneValidator(Protocol):
    name: str
    estimated_cost: float

    def lookup(self, phone: str) -> PhoneResult: ...


class EmailValidator(Protocol):
    name: str
    estimated_cost: float

    def validate(self, email: str) -> EmailResult: ...


class NationalDncChecker(Protocol):
    """Scrubs a phone against the National Do Not Call Registry.

    A real scrub needs the org's own Subscription Account Number (SAN) from telemarketing.donotcall.gov, an annual fee per
    area code, and a re-scrub at least every 31 days. Until one exists, MockNationalDnc answers `not_scrubbed`, so
    `compliance.may_call` refuses every number.
    """

    name: str
    estimated_cost: float

    def check(self, phone: str) -> DncResult: ...


def _digest(*parts: str) -> bytes:
    return hashlib.sha256("|".join(parts).encode()).digest()


_STREETS = ["Main St", "Elm St", "Oak Ave", "Ranch Rd", "Wall St", "Big Spring St", "Andrews Hwy", "County Rd 1250"]
_CITIES = [("Midland", "TX", "79701"), ("Odessa", "TX", "79761"), ("Tulsa", "OK", "74103"), ("Lafayette", "LA", "70501"), ("Dallas", "TX", "75201")]


class MockSkipTrace:
    """Deterministic skip trace. Values come from the owner name only, so two mocks with different names mostly agree;
    which values each mock returns and when it last saw them depend on the mock's name. Phones are 555-01xx (fictional)
    and emails use example.com, so nothing here can reach a real person."""

    source = "mock"

    def __init__(self, name: str, cost: float, today: date | None = None) -> None:
        self.name = name
        self.estimated_cost = cost
        self.today = today
        self.calls: list[OwnerRecord] = []

    def lookup(self, owner: OwnerRecord) -> SkipTraceResult:
        self.calls.append(owner)
        key = owner.normalized_name or owner.name.lower()
        h = _digest("skip_trace", key)
        today = self.today or datetime.now(UTC).date()
        if owner.mailing_address and h[0] % 10 < 7:
            address = owner.mailing_address
        else:
            city, state, zip_code = _CITIES[h[1] % len(_CITIES)]
            address = f"{100 + (h[2] * 7) % 900} {_STREETS[h[3] % len(_STREETS)]}, {city}, {state} {zip_code}"
        values: list[tuple[str, str]] = [("address", address), ("phone", f"(432) 555-01{h[4] % 100:02d}")]
        if h[5] % 2:
            values.append(("phone", f"(918) 555-01{h[6] % 100:02d}"))
        words = [w for w in key.replace("&", " ").split() if w.isalnum()] or ["owner"]
        values.append(("email", f"{words[0]}.{words[-1]}{h[7] % 100}@example.com"))

        ref = f"mock-st-{_digest(self.name, owner.id, key).hex()[:12]}"
        candidates = []
        for kind, value in values:
            p = _digest(self.name, kind, value)
            if p[0] % 10 == 0:  # each mock misses about one value in ten
                continue
            last_seen = today - timedelta(days=(p[1] * 8) % 2000)
            candidates.append(ContactCandidate(kind, value, self.name, self.source, ref, last_seen, address if kind != "address" else None))
        return SkipTraceResult(self.name, self.source, self.estimated_cost, ref, candidates)


class MockAddressValidator:
    source = "mock"

    def __init__(self, name: str, cost: float) -> None:
        self.name = name
        self.estimated_cost = cost

    def validate(self, address: str) -> AddressResult:
        standardized = normalize_address(address)
        h = _digest("address", standardized or "")
        ref = f"mock-addr-{h.hex()[:12]}"
        return AddressResult(self.name, self.source, self.estimated_cost, ref, address, standardized,
                             deliverable=standardized is not None and h[0] % 10 != 0, moved=h[1] % 20 == 0)


class MockPhoneValidator:
    source = "mock"

    def __init__(self, name: str, cost: float) -> None:
        self.name = name
        self.estimated_cost = cost

    def lookup(self, phone: str) -> PhoneResult:
        normalized = normalize_phone(phone)
        h = _digest("phone", normalized or phone)
        line_types: list[LineType] = ["mobile", "mobile", "landline", "voip"]
        return PhoneResult(self.name, self.source, self.estimated_cost, f"mock-ph-{h.hex()[:12]}", phone,
                           line_types[h[0] % 4] if normalized else "unknown", valid=normalized is not None and h[1] % 15 != 0)


class MockEmailValidator:
    source = "mock"

    def __init__(self, name: str, cost: float) -> None:
        self.name = name
        self.estimated_cost = cost

    def validate(self, email: str) -> EmailResult:
        normalized = normalize_email(email)
        h = _digest("email", normalized or email)
        verdict: EmailVerdict = "invalid" if normalized is None or h[0] % 10 == 0 else "risky" if h[0] % 10 < 3 else "deliverable"
        return EmailResult(self.name, self.source, self.estimated_cost, f"mock-em-{h.hex()[:12]}", email, verdict)


class MockNationalDnc:
    """Stands in for a National DNC Registry scrub. Always `not_scrubbed` and free: we hold no SAN, so we know nothing."""

    source = "mock"

    def __init__(self, name: str, cost: float = 0.0) -> None:
        self.name = name
        self.estimated_cost = cost

    def check(self, phone: str) -> DncResult:
        return DncResult(self.name, self.source, 0.0, f"mock-dnc-{_digest('dnc', phone).hex()[:12]}", phone, "not_scrubbed", None)


@dataclass
class Providers:
    skip_trace: list[SkipTraceProvider]
    address: AddressValidator
    phone: PhoneValidator
    email: EmailValidator
    national_dnc: NationalDncChecker


Factory = Callable[[str, ContactSettings], Any]

# category -> provider name -> factory(name, settings). Real providers are added here once the client picks them.
REGISTRY: dict[str, dict[str, Factory]] = {
    "skip_trace": {"mock": lambda name, s: MockSkipTrace(name, s.mock_cost("skip_trace"))},
    "address": {"mock": lambda name, s: MockAddressValidator(name, s.mock_cost("address"))},
    "phone": {"mock": lambda name, s: MockPhoneValidator(name, s.mock_cost("phone"))},
    "email": {"mock": lambda name, s: MockEmailValidator(name, s.mock_cost("email"))},
    "national_dnc": {"mock": lambda name, s: MockNationalDnc(name)},
}


def _make(category: str, name: str, settings: ContactSettings) -> Any:
    factory = REGISTRY[category].get(name)
    if factory is None:
        raise ValueError(f"No {category} provider named {name!r}; known: {sorted(REGISTRY[category])}")
    return factory(name, settings)


def build_providers(settings: ContactSettings) -> Providers:
    return Providers(
        skip_trace=[_make("skip_trace", name, settings) for name in settings.skip_trace_providers()],
        address=_make("address", settings.provider("address"), settings),
        phone=_make("phone", settings.provider("phone"), settings),
        email=_make("email", settings.provider("email"), settings),
        national_dnc=_make("national_dnc", settings.provider("national_dnc"), settings),
    )
