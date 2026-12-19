"""Contact discovery run: scope -> Do Not Contact -> heir routing -> skip trace -> validation -> verification -> store.

Owners in scope are those on an active opportunity scored `qualified` or `watchlist`. A deceased owner is never looked
up; the heirs named in probate_cases are, when they exist as owners, and their contacts carry `for_heir_of`.
Every billable call is checked against the daily and monthly caps first and logged in contact_provider_usage after.
"""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass, field
from datetime import UTC, datetime
from functools import partial
from typing import Any, TypeVar

from ingestion.db import Conn

from .compliance import Budget, BudgetExceeded, DncList, phone_dnc_status
from .config import ContactSettings, load_contact_settings
from .models import ContactRecord, ExistingContact, OwnerRecord
from .normalize import normalize_address, normalize_value
from .providers import Billed, ContactCandidate, Providers, build_providers
from .repository import PostgresRepository, Repository, usage_report
from .verify import Sighting, Thresholds, verify_contact

R = TypeVar("R", bound=Billed)


@dataclass
class RunSummary:
    owners_in_scope: int = 0
    looked_up: list[str] = field(default_factory=list)  # owner ids skip-traced (heirs included)
    skipped: list[tuple[str, str]] = field(default_factory=list)  # (owner id, reason)
    heirs_without_owner: list[tuple[str, str]] = field(default_factory=list)  # (decedent owner id, heir name) recorded, not looked up
    contacts_written: int = 0
    dnc_skipped: int = 0  # values found on dnc_list and not stored
    opt_outs_kept: int = 0  # values already opted out; left untouched
    cost_usd: float = 0.0
    stopped: str | None = None  # set when a budget cap stopped the run
    planned: list[dict[str, Any]] = field(default_factory=list)  # dry run only

    def describe(self) -> dict[str, Any]:
        return {
            "owners_in_scope": self.owners_in_scope, "looked_up": len(self.looked_up), "skipped": self.skipped,
            "heirs_without_owner": self.heirs_without_owner, "contacts_written": self.contacts_written, "dnc_skipped": self.dnc_skipped,
            "opt_outs_kept": self.opt_outs_kept, "cost_usd": round(self.cost_usd, 4), "stopped": self.stopped, "planned": self.planned,
        }


def thresholds(settings: ContactSettings) -> Thresholds:
    return Thresholds(settings.verification("verified_at"), settings.verification("likely_at"),
                      int(settings.verification("fresh_days")), int(settings.verification("stale_days")))


class ContactRunner:
    def __init__(self, repo: Repository, providers: Providers, settings: ContactSettings, now: datetime | None = None) -> None:
        self.repo = repo
        self.providers = providers
        self.settings = settings
        self.now = now
        self.thresholds = thresholds(settings)

    def run(self, limit: int | None = None, dry_run: bool = False) -> RunSummary:
        """Dry run: resolve scope, Do Not Contact and heirs, and estimate skip-trace cost, with no provider call and no write."""
        now = self.now or datetime.now(UTC)
        dnc = DncList(self.repo.dnc_entries(), now)
        today, month = self.repo.spend()
        budget = Budget(self.settings.budget("per_day_usd"), self.settings.budget("per_month_usd"), today, month)
        summary = RunSummary()
        for owner in self.repo.scoped_owners(limit):
            summary.owners_in_scope += 1
            try:
                for target, heir_of in self.targets(owner, dnc, summary):
                    if dry_run:
                        estimate = sum(p.estimated_cost for p in self.providers.skip_trace)
                        summary.planned.append({"owner_id": target.id, "name": target.name, "for_heir_of": heir_of, "skip_trace_usd": estimate})
                    else:
                        self.lookup(target, heir_of, dnc, budget, summary, now)
            except BudgetExceeded as error:
                summary.stopped = str(error)
                self.repo.checkpoint()
                break
            self.repo.checkpoint()
        return summary

    def targets(self, owner: OwnerRecord, dnc: DncList, summary: RunSummary) -> list[tuple[OwnerRecord, str | None]]:
        """Who to look up for this owner: the owner, or for a decedent the heirs that exist as owners. Never the decedent."""
        reason = dnc.blocks_owner(owner)
        if reason:
            summary.skipped.append((owner.id, reason))
            return []
        if not owner.is_deceased:
            return [(owner, None)]
        names = self.repo.heir_names(owner.id)
        if not names:
            summary.skipped.append((owner.id, "deceased; no heirs recorded in probate_cases"))
        heirs: dict[str, tuple[OwnerRecord, str | None]] = {}
        for name in names:
            key = normalize_value("owner", name) or ""
            heir = next((m for m in self.repo.owners_named(key, owner.id) if not m.is_deceased), None) if key else None
            if heir is None:
                summary.heirs_without_owner.append((owner.id, name))
                continue
            why = dnc.blocks_owner(heir)
            if why:
                summary.skipped.append((heir.id, f"heir of {owner.id}: {why}"))
                continue
            heirs[heir.id] = (heir, owner.id)
        return list(heirs.values())

    def _bill(self, budget: Budget, estimated: float, provider: str, operation: str, owner_id: str, call: Callable[[], R], summary: RunSummary) -> R:
        budget.ensure(estimated, f"{operation} via {provider}")
        result = call()
        budget.record(result.cost_usd)
        summary.cost_usd += result.cost_usd
        if result.cost_usd > 0:
            self.repo.log_usage(result.provider, operation, owner_id, result.cost_usd, result.request_ref)
        return result

    def lookup(self, target: OwnerRecord, heir_of: str | None, dnc: DncList, budget: Budget, summary: RunSummary, now: datetime) -> None:
        groups: dict[tuple[str, str], list[ContactCandidate]] = {}
        for provider in self.providers.skip_trace:
            result = self._bill(budget, provider.estimated_cost, provider.name, "skip_trace", target.id, partial(provider.lookup, target), summary)
            for candidate in result.candidates:
                norm = normalize_value(candidate.kind, candidate.value)
                if norm:
                    groups.setdefault((candidate.kind, norm), []).append(candidate)
        summary.looked_up.append(target.id)
        existing = self.repo.existing_contacts(target.id)
        for (kind, norm), found in groups.items():
            prior = existing.get((kind, norm))
            entry = dnc.match(kind, norm)
            if entry:
                summary.dnc_skipped += 1
                if prior:
                    status = ("national_dnc" if entry.source == "national_dnc" else "internal_dnc") if kind == "phone" else None
                    self.repo.mark_dnc(target.id, kind, norm, status, entry.source == "opt_out")
                continue
            if prior and prior.opted_out:
                summary.opt_outs_kept += 1  # never re-enabled, never re-validated
                continue
            self._store(target, heir_of, kind, norm, found, prior, budget, summary, now)

    def _store(self, target: OwnerRecord, heir_of: str | None, kind: str, norm: str, found: list[ContactCandidate], prior: ExistingContact | None,
               budget: Budget, summary: RunSummary, now: datetime) -> None:
        p = self.providers
        refs = [c.request_ref for c in found]
        validation: str | None = None
        moved = False
        line_type: str | None = None
        dnc_status: str | None = None
        checked_at: datetime | None = None
        who = target.id
        if kind == "address":
            check = partial(p.address.validate, found[0].value)
            address = self._bill(budget, p.address.estimated_cost, p.address.name, "address_validate", who, check, summary)
            validation, moved = ("deliverable" if address.deliverable else "undeliverable"), address.moved
            refs.append(address.request_ref)
        elif kind == "phone":
            phone = self._bill(budget, p.phone.estimated_cost, p.phone.name, "phone_lookup", who, partial(p.phone.lookup, norm), summary)
            validation, line_type = ("valid" if phone.valid else "invalid"), phone.line_type
            scrub = self._bill(budget, p.national_dnc.estimated_cost, p.national_dnc.name, "national_dnc", who, partial(p.national_dnc.check, norm), summary)
            dnc_status, checked_at = phone_dnc_status(None, scrub.status, scrub.checked_at)
            refs.extend([phone.request_ref, scrub.request_ref])
        elif kind == "email":
            email = self._bill(budget, p.email.estimated_cost, p.email.name, "email_validate", who, partial(p.email.validate, norm), summary)
            validation = email.result
            refs.append(email.request_ref)
        sightings = [Sighting(c.provider, now, c.last_seen, normalize_address(c.record_address) if c.record_address else None) for c in found]
        recorded = normalize_address(target.mailing_address) if target.mailing_address else None
        result = verify_contact(kind, norm, sightings, now, recorded_address=recorded, address_document_id=target.address_document_id,
                                validation=validation, moved=moved, thresholds=self.thresholds)
        record = ContactRecord(
            owner_id=target.id, kind=kind, value=found[0].value, normalized_value=norm, status=result.status, confidence=result.confidence,
            source=",".join(sorted({c.source for c in found})), source_ref=";".join(dict.fromkeys(refs)), obtained_at=now,
            permissible_use=self.settings.permissible_use, line_type=line_type, dnc_status=dnc_status, dnc_checked_at=checked_at,
            opted_out=False, consent_status=prior.consent_status if prior else "none", for_heir_of=heir_of,
        )
        contact_id = self.repo.upsert_contact(record)
        self.repo.add_verification(contact_id, result, ",".join(sorted({c.provider for c in found})))
        summary.contacts_written += 1


def cli(conn: Conn, org_id: str, action: str, limit: int | None, dry_run: bool) -> None:
    """`python -m agents contacts run [--limit N] [--dry-run]` and `python -m agents contacts report`."""
    if action == "report":
        rows = usage_report(conn, org_id)
        if not rows:
            print("no contact lookups logged in contact_provider_usage")
        print(f"{'day':<11} {'provider':<14} {'operation':<17} {'calls':>6} {'owners':>6} {'cost_usd':>10} {'per_call':>9} {'per_owner':>9}")
        for r in rows:
            per_owner = r["cost_usd"] / r["owners"] if r["owners"] else 0.0
            print(f"{r['day']:<11} {r['provider']:<14} {r['operation']:<17} {r['calls']:>6} {r['owners']:>6} "
                  f"{r['cost_usd']:>10.4f} {r['cost_per_call']:>9.4f} {per_owner:>9.4f}")
        return
    settings = load_contact_settings()
    runner = ContactRunner(PostgresRepository(conn, org_id, commit_each=not dry_run), build_providers(settings), settings)
    summary = runner.run(limit, dry_run)
    print(("dry run: " if dry_run else "") + str(summary.describe()))
