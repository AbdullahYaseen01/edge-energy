"""Week 4 contact discovery: verification math, compliance rules and the runner over an in-memory repository. No database."""

import copy
from dataclasses import replace
from datetime import UTC, date, datetime, timedelta

import pytest

from agents.contacts.compliance import Budget, BudgetExceeded, DncList, may_call, phone_dnc_status
from agents.contacts.config import ContactSettings, read_contact_settings
from agents.contacts.models import ContactRecord, DncEntry, ExistingContact, OwnerRecord
from agents.contacts.normalize import normalize_address, normalize_email, normalize_phone
from agents.contacts.providers import MockSkipTrace, build_providers
from agents.contacts.run import ContactRunner
from agents.contacts.verify import Sighting, verify_contact

NOW = datetime(2026, 12, 18, 12, tzinfo=UTC)
RECORDED = "12 Elm Street, Tulsa, OK 74103"


class FakeRepo:
    def __init__(self, owners: list[OwnerRecord], dnc: list[DncEntry] | None = None, heirs: dict[str, list[str]] | None = None,
                 others: list[OwnerRecord] | None = None, spent: tuple[float, float] = (0.0, 0.0)) -> None:
        self.owners = owners
        self.dnc = dnc or []
        self.heirs = heirs or {}
        self.others = others or []
        self.spent = spent
        self.contacts: dict[tuple[str, str, str], ContactRecord] = {}
        self.verifications: list[tuple[str, str]] = []
        self.usage: list[tuple[str, str, str | None, float]] = []

    def scoped_owners(self, limit: int | None) -> list[OwnerRecord]:
        return self.owners[:limit]

    def heir_names(self, decedent_owner_id: str) -> list[str]:
        return self.heirs.get(decedent_owner_id, [])

    def owners_named(self, normalized_name: str, exclude_id: str) -> list[OwnerRecord]:
        return [o for o in self.owners + self.others if o.normalized_name == normalized_name and o.id != exclude_id]

    def dnc_entries(self) -> list[DncEntry]:
        return self.dnc

    def spend(self) -> tuple[float, float]:
        return self.spent

    def existing_contacts(self, owner_id: str) -> dict[tuple[str, str], ExistingContact]:
        return {(k, v): ExistingContact(f"{o}:{k}:{v}", c.opted_out, c.consent_status) for (o, k, v), c in self.contacts.items() if o == owner_id}

    def upsert_contact(self, record: ContactRecord) -> str:  # mirrors the SQL: an opt-out is never cleared
        key = (record.owner_id, record.kind, record.normalized_value)
        prior = self.contacts.get(key)
        self.contacts[key] = replace(record, opted_out=record.opted_out or bool(prior and prior.opted_out))
        return ":".join(key)

    def add_verification(self, contact_id: str, verification: object, provider: str) -> None:
        self.verifications.append((contact_id, provider))

    def mark_dnc(self, owner_id: str, kind: str, normalized_value: str, dnc_status: str | None, opted_out: bool) -> None:
        key = (owner_id, kind, normalized_value)
        c = self.contacts[key]
        self.contacts[key] = replace(c, dnc_status=dnc_status or c.dnc_status, opted_out=c.opted_out or opted_out)

    def log_usage(self, provider: str, operation: str, owner_id: str | None, cost_usd: float, request_ref: str | None) -> None:
        assert request_ref
        self.usage.append((provider, operation, owner_id, cost_usd))

    def checkpoint(self) -> None:
        pass


def settings(**budgets: float) -> ContactSettings:
    raw = copy.deepcopy(read_contact_settings().raw)
    raw["budgets"].update(budgets)
    return ContactSettings(raw)


def owner(oid: str, name: str, **kw: object) -> OwnerRecord:
    from agents.names import normalize

    return OwnerRecord(oid, name, normalize(name).key, **kw)  # type: ignore[arg-type]


def runner(repo: FakeRepo, s: ContactSettings | None = None) -> ContactRunner:
    s = s or settings()
    providers = build_providers(s)
    providers.skip_trace = [MockSkipTrace("mock", s.mock_cost("skip_trace"), NOW.date())]
    return ContactRunner(repo, providers, s, NOW)


# ---------- verification (hand-worked) ----------

def test_recorded_address_two_providers_recent_is_verified() -> None:
    norm = normalize_address(RECORDED)
    assert norm == "12 ELM ST TULSA OK 74103"
    seen = [Sighting("a", NOW, date(2026, 11, 1)), Sighting("b", NOW, date(2026, 6, 1))]
    v = verify_contact("address", norm, seen, NOW, recorded_address=norm, address_document_id="doc-1", validation="deliverable")
    # 0.40*1 (document) + 0.30*0.75 (two providers) + 0.20*1 (47 days) + 0.10*1 (deliverable) = 0.925
    assert v.confidence == pytest.approx(0.925) and v.status == "verified" and v.verification_status == "verified"
    assert v.evidence["document"]["document_id"] == "doc-1" and v.evidence["agreement"]["providers"] == ["a", "b"]
    assert v.evidence["recency"]["age_days"] == 47


def test_single_provider_old_is_unverified() -> None:
    v = verify_contact("phone", "+14325550101", [Sighting("a", NOW, date(2020, 1, 1))], NOW, recorded_address="12 ELM ST TULSA OK 74103",
                       validation="valid")
    # 0 (not tied to the recorded address) + 0.30*0.25 + 0.20*0 (older than 1095 days) + 0.10*1 = 0.175
    assert v.confidence == pytest.approx(0.175) and v.status == "unverified"


def test_phone_tied_to_recorded_address_is_likely() -> None:
    rec = "12 ELM ST TULSA OK 74103"
    seen = [Sighting("a", NOW, date(2026, 12, 1), rec), Sighting("b", NOW, date(2025, 6, 1))]
    v = verify_contact("phone", "+14325550101", seen, NOW, recorded_address=rec, validation="valid")
    # 0.40*0.5 + 0.30*0.75 + 0.20*1 + 0.10*1 = 0.725, just under verified_at 0.75
    assert v.confidence == pytest.approx(0.725) and v.status == "likely" and v.verification_status == "probable"


def test_moved_or_invalid_values_are_capped() -> None:
    rec = "12 ELM ST TULSA OK 74103"
    seen = [Sighting("a", NOW, date(2026, 12, 1)), Sighting("b", NOW, date(2026, 12, 1))]
    moved = verify_contact("address", rec, seen, NOW, recorded_address=rec, validation="deliverable", moved=True)
    assert moved.confidence == 0.30 and moved.status == "unverified" and moved.evidence["caps"]
    bad = verify_contact("email", "a@example.com", seen, NOW, validation="invalid")
    assert bad.confidence == 0.10
    stale = verify_contact("email", "a@example.com", [Sighting("a", NOW, NOW.date() - timedelta(days=500))], NOW, validation="risky")
    assert stale.confidence == pytest.approx(0.075 + 0.10 + 0.05)  # half recency, half validation


def test_normalizers() -> None:
    assert normalize_phone("(432) 555-0101") == normalize_phone("1-432-555-0101") == "+14325550101"
    assert normalize_phone("555-0101") is None
    assert normalize_email(" Ivy.Hale@Example.COM ") == "ivy.hale@example.com" and normalize_email("nope") is None
    assert normalize_address("P.O. Box 12, Midland, Texas 79701-1234") == "PO BOX 12 MIDLAND TEXAS 79701"


# ---------- providers ----------

def test_mock_providers_are_deterministic_and_marked() -> None:
    s = settings()
    alice = owner("o1", "Alice Moore", mailing_address=RECORDED)
    a, b = MockSkipTrace("mock", 0.15, NOW.date()).lookup(alice), MockSkipTrace("mock", 0.15, NOW.date()).lookup(alice)
    assert a == b and a.candidates and a.source == "mock" and a.cost_usd == s.mock_cost("skip_trace") == 0.15
    assert all(c.source == "mock" for c in a.candidates)
    assert all(c.value.endswith("@example.com") or "555-01" in c.value for c in a.candidates if c.kind != "address")
    p = build_providers(s)
    assert p.phone.lookup("4325550101") == p.phone.lookup("4325550101") and p.phone.lookup("4325550101").cost_usd == 0.008
    assert p.address.validate(RECORDED).cost_usd == 0.01 and p.email.validate("x@example.com").cost_usd == 0.005
    assert p.national_dnc.check("+14325550101").status == "not_scrubbed"


def test_registry_rejects_unknown_provider() -> None:
    s = settings()
    s.raw["providers"]["phone"] = "acme"
    with pytest.raises(ValueError, match="No phone provider named 'acme'"):
        build_providers(s)


# ---------- compliance ----------

def _phone(**kw: object) -> ContactRecord:
    base = ContactRecord("o1", "phone", "(432) 555-0101", "+14325550101", "verified", 0.9, "mock", "r", NOW, "use", line_type="landline")
    return replace(base, **kw)  # type: ignore[arg-type]


def test_may_call_requires_a_fresh_clear_scrub() -> None:
    assert may_call(_phone(dnc_status="not_scrubbed"), NOW) == (False, "not scrubbed against the National DNC Registry (not_scrubbed)")
    assert not may_call(_phone(line_type="mobile", dnc_status="not_scrubbed"), NOW)[0]
    assert not may_call(_phone(line_type="mobile", dnc_status=None), NOW)[0]
    assert not may_call(_phone(dnc_status="internal_dnc"), NOW)[0]
    assert not may_call(_phone(dnc_status="clear", dnc_checked_at=NOW - timedelta(days=40)), NOW)[0]
    assert not may_call(_phone(dnc_status="clear", dnc_checked_at=NOW, opted_out=True), NOW)[0]
    assert not may_call(replace(_phone(dnc_status="clear", dnc_checked_at=NOW), kind="email"), NOW)[0]
    ok, reason = may_call(_phone(line_type="mobile", dnc_status="clear", dnc_checked_at=NOW - timedelta(days=3)), NOW)
    assert ok and "prior express written consent" in reason
    assert phone_dnc_status(DncEntry("phone", "+14325550101", "internal"), "clear", NOW) == ("internal_dnc", None)
    assert phone_dnc_status(None, "not_scrubbed", None) == ("not_scrubbed", None)


def test_dnc_listed_values_and_owners_are_skipped() -> None:
    alice = owner("o1", "Alice Moore", mailing_address=RECORDED)
    found = MockSkipTrace("mock", 0.15, NOW.date()).lookup(alice).candidates
    phone = next(normalize_phone(c.value) for c in found if c.kind == "phone")
    assert phone
    dnc = [DncEntry("phone", phone, "internal"), DncEntry("owner", "bob hale", "legal"),
           DncEntry("owner", "carl ray", "opt_out", expires_at=NOW - timedelta(days=1))]  # expired: ignored
    repo = FakeRepo([alice, owner("o2", "Bob Hale"), owner("o3", "Dee Fox", do_not_contact=True), owner("o4", "Carl Ray")], dnc)
    summary = runner(repo).run()
    assert dict(summary.skipped) == {"o2": "owner on dnc_list (legal)", "o3": "owner marked do_not_contact"}
    assert summary.looked_up == ["o1", "o4"] and summary.dnc_skipped >= 1
    assert ("o1", "phone", phone) not in repo.contacts
    stored = list(repo.contacts.values())
    assert stored and all(c.source == "mock" and c.source_ref and c.obtained_at == NOW and c.permissible_use for c in stored)
    assert all(c.dnc_status == "not_scrubbed" and c.line_type for c in stored if c.kind == "phone")
    assert all(c.consent_status == "none" for c in stored)
    assert {u[1] for u in repo.usage} >= {"skip_trace", "address_validate", "phone_lookup", "email_validate"}
    assert sum(u[3] for u in repo.usage) == pytest.approx(summary.cost_usd)


def test_opt_out_survives_a_new_lookup() -> None:
    alice = owner("o1", "Alice Moore", mailing_address=RECORDED)
    repo = FakeRepo([alice])
    runner(repo).run()
    key = next(k for k in repo.contacts if k[1] == "email")
    repo.contacts[key] = replace(repo.contacts[key], opted_out=True, consent_status="revoked")
    before = repo.contacts[key]
    summary = runner(repo).run()
    assert summary.opt_outs_kept == 1 and repo.contacts[key] == before
    repo.upsert_contact(replace(before, opted_out=False))  # even a direct refresh cannot clear it
    assert repo.contacts[key].opted_out


def test_deceased_owner_routes_to_heirs_and_is_never_looked_up() -> None:
    bob = owner("dec", "Bob Hale", is_deceased=True, mailing_address="9 Oak Ave, Midland, TX 79701")
    ivy = owner("ivy", "Ivy Hale")
    repo = FakeRepo([bob], heirs={"dec": ["Ivy Hale", "Jon Hale"]}, others=[ivy])
    r = runner(repo)
    summary = r.run()
    tracer = r.providers.skip_trace[0]
    assert isinstance(tracer, MockSkipTrace) and [o.id for o in tracer.calls] == ["ivy"]
    assert summary.looked_up == ["ivy"] and summary.heirs_without_owner == [("dec", "Jon Hale")]
    assert repo.contacts and all(k[0] == "ivy" and c.for_heir_of == "dec" for k, c in repo.contacts.items())
    assert all(u[2] == "ivy" for u in repo.usage)

    dry = runner(FakeRepo([bob], heirs={"dec": ["Ivy Hale"]}, others=[ivy])).run(dry_run=True)
    assert dry.planned == [{"owner_id": "ivy", "name": "Ivy Hale", "for_heir_of": "dec", "skip_trace_usd": 0.15}] and not dry.looked_up


def test_budget_cap_stops_lookups() -> None:
    owners = [owner("o1", "Alice Moore", mailing_address=RECORDED), owner("o2", "Eve Stone")]
    repo = FakeRepo(owners)
    summary = runner(repo, settings(per_day_usd=0.30)).run()
    assert summary.looked_up == ["o1"] and summary.stopped and "daily" in summary.stopped
    assert 0.15 < sum(u[3] for u in repo.usage) <= 0.30

    repo = FakeRepo(owners, spent=(0.0, 149.9))
    summary = runner(repo).run()
    assert summary.looked_up == [] and summary.stopped and "monthly" in summary.stopped and repo.usage == []

    budget = Budget(1.0, 10.0, spent_today=0.9)
    budget.ensure(0.1, "x")
    with pytest.raises(BudgetExceeded):
        budget.ensure(0.11, "x")


def test_dnc_list_ignores_expired_entries() -> None:
    entries = [DncEntry("email", "a@example.com", "opt_out", NOW + timedelta(days=1)), DncEntry("email", "b@example.com", "opt_out", NOW)]
    dnc = DncList(entries, NOW)
    assert dnc.match("email", "a@example.com") and dnc.match("email", "b@example.com") is None
