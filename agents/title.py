"""Deterministic chain of title for one tract.

Events are applied in date order (effective date, then recording date, then instrument order). The engine never
guesses: over-conveyances, unknown grantors, heir shares that do not sum to 1 and estates that do not total 100%
become conflicts with an explanation, and the affected tract goes to review.

Estates:
- mineral: a fraction of the mineral estate. Mineral owners receive the lease royalty in proportion, less any
  royalty they carved out (burdens follow the mineral interest when it moves).
- royalty: fixed (fraction of production) or floating (fraction of the lease royalty), e.g. an NPRI.
"""

from __future__ import annotations

from collections import defaultdict
from dataclasses import dataclass, field
from datetime import date
from fractions import Fraction

from .interests import nra as nra_of
from .names import compare, normalize

ONE = Fraction(1)


@dataclass(frozen=True)
class Party:
    name: str
    share: Fraction | None = None  # share of what this event conveys; None means equal split


@dataclass(frozen=True)
class Event:
    """One recorded instrument as the chain sees it."""

    ref: str  # document id or instrument number, for citations
    kind: str  # conveyance | royalty | heirship | lease
    when: date | None
    grantors: tuple[Party, ...] = ()
    grantees: tuple[Party, ...] = ()
    fraction: Fraction = ONE  # mineral: share of the whole estate (or of grantor's interest if of_whole is False)
    of_whole: bool = True
    royalty_kind: str = "fixed"  # fixed | floating, for kind == "royalty"
    lease_royalty: Fraction | None = None  # for kind == "lease"
    order: int = 0


@dataclass
class Holding:
    name: str
    mineral: Fraction = Fraction(0)
    fixed_royalty: Fraction = Fraction(0)  # owned, fraction of production
    floating_royalty: Fraction = Fraction(0)  # owned, fraction of the lease royalty
    burden_fixed: Fraction = Fraction(0)  # carved out of this owner's minerals
    burden_floating: Fraction = Fraction(0)
    inherited: bool = False
    steps: list[str] = field(default_factory=list)


@dataclass
class OwnerInterest:
    name: str
    estate: str
    decimal: Fraction
    nri: Fraction | None
    nra: Fraction | None
    inherited: bool
    chain: list[str]


@dataclass
class TitleResult:
    owners: list[OwnerInterest]
    conflicts: list[str]
    mineral_total: Fraction
    lease_royalty: Fraction | None
    fragmented: bool
    notes: list[str] = field(default_factory=list)

    @property
    def balanced(self) -> bool:
        return self.mineral_total == ONE and not self.conflicts


class Chain:
    def __init__(self, gross_acres: Fraction | None = None, seed: dict[str, Fraction] | None = None) -> None:
        self.gross_acres = gross_acres
        self.holdings: dict[str, Holding] = {}
        self.conflicts: list[str] = []
        self.notes: list[str] = []
        self.lease_royalty: Fraction | None = None
        self._seeded = bool(seed)
        for name, share in (seed or {}).items():
            self._holder(name).mineral += share

    # ---------- names ----------

    def _key(self, name: str) -> str:
        """Match a name to an existing holder: exact normalized key, else an auto-accept fuzzy match."""
        norm = normalize(name)
        if norm.key in self.holdings:
            return norm.key
        best = None
        for key in self.holdings:
            match = compare(norm, normalize(self.holdings[key].name))
            if match.decision == "same" and (best is None or match.score > best[1]):
                best = (key, match.score)
        return best[0] if best else norm.key

    def _holder(self, name: str) -> Holding:
        key = self._key(name)
        if key not in self.holdings:
            self.holdings[key] = Holding(name)
        return self.holdings[key]

    # ---------- events ----------

    def apply(self, events: list[Event]) -> TitleResult:
        ordered = sorted(events, key=lambda e: (e.when or date.max, e.order))
        for index, event in enumerate(ordered):
            if index == 0 and not self._seeded and event.kind in ("conveyance", "royalty") and not self.holdings:
                # The chain starts at this instrument: its grantors are taken to hold the full mineral estate.
                for party, share in self._split(event.grantors, event.ref):
                    self._holder(party.name).mineral += share
                self.notes.append(f"{event.ref}: chain starts here; earlier title was not provided.")
            getattr(self, f"_{event.kind}")(event)
        return self._result()

    def _split(self, parties: tuple[Party, ...], ref: str) -> list[tuple[Party, Fraction]]:
        if not parties:
            return []
        if all(p.share is None for p in parties):
            return [(p, Fraction(1, len(parties))) for p in parties]
        shares = [(p, p.share or Fraction(0)) for p in parties]
        total = sum((s for _, s in shares), Fraction(0))
        if total != ONE:
            self.conflicts.append(f"{ref}: party shares sum to {total}, not 1.")
            return [(p, s / total) for p, s in shares] if total else []
        return shares

    def _conveyance(self, event: Event) -> None:
        grantors = [(self._holder(p.name), share) for p, share in self._split(event.grantors, event.ref)]
        for holder, share in grantors:
            want = event.fraction * share if event.of_whole else holder.mineral * event.fraction * share
            if holder.mineral == 0:
                self.conflicts.append(f"{event.ref}: {holder.name} conveys {want} but holds no recorded mineral interest.")
                continue
            if want > holder.mineral:
                self.conflicts.append(f"{event.ref}: {holder.name} conveys {want} but holds only {holder.mineral}; capped.")
                want = holder.mineral
            portion = want / holder.mineral
            moved_fixed, moved_floating = holder.burden_fixed * portion, holder.burden_floating * portion
            holder.mineral -= want
            holder.burden_fixed -= moved_fixed
            holder.burden_floating -= moved_floating
            holder.steps.append(f"{event.ref}: conveyed {want} mineral")
            for party, grantee_share in self._split(event.grantees, event.ref):
                grantee = self._holder(party.name)
                grantee.mineral += want * grantee_share
                grantee.burden_fixed += moved_fixed * grantee_share
                grantee.burden_floating += moved_floating * grantee_share
                grantee.steps.append(f"{event.ref}: received {want * grantee_share} mineral from {holder.name}")

    def _royalty(self, event: Event) -> None:
        for holder, share in [(self._holder(p.name), s) for p, s in self._split(event.grantors, event.ref)]:
            amount = event.fraction * share
            floating = event.royalty_kind == "floating"
            owned = holder.floating_royalty if floating else holder.fixed_royalty
            if owned >= amount:  # re-conveying a royalty already owned
                if floating:
                    holder.floating_royalty -= amount
                else:
                    holder.fixed_royalty -= amount
            elif holder.mineral > 0:  # carving a new royalty out of minerals
                if floating:
                    holder.burden_floating += amount
                else:
                    holder.burden_fixed += amount
            else:
                self.conflicts.append(f"{event.ref}: {holder.name} conveys royalty {amount} without a mineral or royalty interest.")
                continue
            for party, grantee_share in self._split(event.grantees, event.ref):
                grantee = self._holder(party.name)
                if floating:
                    grantee.floating_royalty += amount * grantee_share
                else:
                    grantee.fixed_royalty += amount * grantee_share
                grantee.steps.append(f"{event.ref}: received {event.royalty_kind} royalty {amount * grantee_share} from {holder.name}")

    def _heirship(self, event: Event) -> None:
        if not event.grantors:
            self.conflicts.append(f"{event.ref}: heirship document names no decedent.")
            return
        decedent = self._holder(event.grantors[0].name)
        heirs = self._split(event.grantees, event.ref)
        if not heirs:
            self.conflicts.append(f"{event.ref}: heirship document names no heirs.")
            return
        estate = (decedent.mineral, decedent.fixed_royalty, decedent.floating_royalty, decedent.burden_fixed, decedent.burden_floating)
        for party, share in heirs:
            heir = self._holder(party.name)
            heir.mineral += estate[0] * share
            heir.fixed_royalty += estate[1] * share
            heir.floating_royalty += estate[2] * share
            heir.burden_fixed += estate[3] * share
            heir.burden_floating += estate[4] * share
            heir.inherited = True
            heir.steps.append(f"{event.ref}: inherited {share} of {decedent.name}'s interest")
        decedent.mineral = decedent.fixed_royalty = decedent.floating_royalty = decedent.burden_fixed = decedent.burden_floating = Fraction(0)
        decedent.steps.append(f"{event.ref}: estate distributed to {len(heirs)} heirs")

    def _lease(self, event: Event) -> None:
        if event.lease_royalty is not None:
            self.lease_royalty = event.lease_royalty

    # ---------- result ----------

    def _result(self) -> TitleResult:
        royalty = self.lease_royalty
        mineral_total = sum((h.mineral for h in self.holdings.values()), Fraction(0))
        if mineral_total != ONE:
            kind = "gap" if mineral_total < ONE else "overlap"
            self.conflicts.append(f"Mineral interests total {mineral_total} ({float(mineral_total):.6f}): {kind} of {abs(ONE - mineral_total)}.")
        owners: list[OwnerInterest] = []
        for holder in self.holdings.values():
            if holder.mineral:
                nri = None
                if royalty is not None:
                    nri = holder.mineral * royalty - holder.burden_fixed - holder.burden_floating * royalty
                    if nri < 0:
                        self.conflicts.append(f"{holder.name}'s royalty burdens exceed their share of the lease royalty.")
                acres = nra_of(holder.mineral, self.gross_acres, mineral=True, lease_royalty=royalty) if self.gross_acres else None
                owners.append(OwnerInterest(holder.name, "mineral", holder.mineral, nri, acres, holder.inherited, holder.steps))
            royalty_decimal = holder.fixed_royalty + (holder.floating_royalty * royalty if royalty is not None else Fraction(0))
            if holder.fixed_royalty or holder.floating_royalty:
                nri = royalty_decimal if (royalty is not None or not holder.floating_royalty) else None
                acres = nra_of(royalty_decimal, self.gross_acres, mineral=False) if self.gross_acres and nri is not None else None
                owners.append(OwnerInterest(holder.name, "royalty", holder.fixed_royalty + holder.floating_royalty, nri, acres, holder.inherited, holder.steps))
        if royalty is not None:
            total_nri = sum((o.nri for o in owners if o.nri is not None), Fraction(0))
            if total_nri != royalty and mineral_total == ONE:
                self.conflicts.append(f"Royalty NRIs total {total_nri}, but the lease royalty is {royalty}.")
        owners.sort(key=lambda o: (-o.decimal, o.name))
        fragmented = len(owners) >= 8 or any(0 < o.decimal < Fraction(1, 256) for o in owners)
        return TitleResult(owners, self.conflicts, mineral_total, royalty, fragmented, self.notes)


def holders_by_owner(result: TitleResult) -> dict[str, list[OwnerInterest]]:
    grouped: dict[str, list[OwnerInterest]] = defaultdict(list)
    for owner in result.owners:
        grouped[owner.name].append(owner)
    return grouped
