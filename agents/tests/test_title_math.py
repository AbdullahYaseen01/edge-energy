"""Deterministic math: fractions, NRA/NRI, chain of title, names and legal descriptions.

Expected values are worked by hand in the comments, not taken from the code.
"""

from datetime import date
from fractions import Fraction as F

import pytest

from agents.interests import FractionError, nra, nri, parse_fraction
from agents.legal import parse_legal
from agents.names import compare, normalize
from agents.title import Chain, Event, Party


@pytest.mark.parametrize(
    ("text", "expected"),
    [
        ("an undivided one-half (1/2) interest", F(1, 2)),
        ("an undivided 1/2 of 1/8 royalty", F(1, 16)),  # "of" multiplies
        ("one-third of the minerals", F(1, 3)),
        ("three-sixteenths (3/16)", F(3, 16)),
        ("12.5% of production", F(1, 8)),
        ("a .0625 interest", F(1, 16)),
        ("0.5 of the estate", F(1, 2)),
        ("all of grantor's right, title and interest", F(1)),
    ],
)
def test_parse_fraction(text: str, expected: F) -> None:
    assert parse_fraction(text) == expected


def test_parse_fraction_refuses_words_and_digits_that_disagree() -> None:
    with pytest.raises(FractionError):
        parse_fraction("one-third (1/4) interest")
    with pytest.raises(FractionError):
        parse_fraction("the surface estate only")


def test_nra_and_nri() -> None:
    # 1/4 of 640 acres = 160 NMA; at a 1/4 lease royalty that is 160 x (1/4)/(1/8) = 320 NRA.
    assert nra(F(1, 4), F(640), mineral=True, lease_royalty=F(1, 4)) == 320
    # A 1/64 fixed royalty on 640 acres = 640 x 8 / 64 = 80 NRA.
    assert nra(F(1, 64), F(640), mineral=False) == 80
    # 1/4 mineral, 3/16 royalty, tract 160 of a 640-acre unit: 1/4 x 3/16 x 1/4 = 3/256.
    assert nri(F(1, 4), mineral=True, lease_royalty=F(3, 16), tract_acres=F(160), unit_acres=F(640)) == F(3, 256)
    assert nri(F(1, 4), mineral=True, lease_royalty=None) is None


def _chain_events() -> list[Event]:
    return [
        Event("D1", "conveyance", date(1980, 1, 5), (Party("Alice Moore"),), (Party("Bob Hale"),), F(1, 2)),
        Event("D2", "royalty", date(1985, 3, 1), (Party("MOORE, ALICE"),), (Party("Dan Ortiz"),), F(1, 32), royalty_kind="fixed"),
        Event("D3", "conveyance", date(1990, 6, 1), (Party("Bob Hale"),), (Party("Carla Reyes"),), F(1, 2), of_whole=False),
        Event("L1", "lease", date(2018, 2, 2), lease_royalty=F(1, 4)),
        Event("H1", "heirship", date(2020, 9, 9), (Party("Alice Moore, deceased"),),
              (Party("Eve Moore", F(2, 3)), Party("Frank Moore", F(1, 3)))),
    ]


def test_chain_of_title_with_burdens_and_heirs() -> None:
    result = Chain(gross_acres=F(640)).apply(_chain_events())
    by_name = {(o.name, o.estate): o for o in result.owners}
    # Alice starts with all; Bob takes 1/2 of the whole; Bob passes half of his 1/2 to Carla.
    assert by_name["Bob Hale", "mineral"].decimal == F(1, 4)
    assert by_name["Carla Reyes", "mineral"].decimal == F(1, 4)
    # Alice's remaining 1/2 goes 2/3 : 1/3, and so does her 1/32 fixed-royalty burden.
    eve, frank = by_name["Eve Moore", "mineral"], by_name["Frank Moore", "mineral"]
    assert (eve.decimal, frank.decimal) == (F(1, 3), F(1, 6))
    assert eve.inherited and frank.inherited
    # NRI at a 1/4 lease royalty: Eve 1/3 x 1/4 - 1/48 = 1/16; Frank 1/6 x 1/4 - 1/96 = 1/32.
    assert (eve.nri, frank.nri) == (F(1, 16), F(1, 32))
    assert by_name["Bob Hale", "mineral"].nri == F(1, 16)
    assert by_name["Dan Ortiz", "royalty"].nri == F(1, 32)
    # Everything ties out: minerals total 1, NRIs total the lease royalty (2+1+2+2+1)/32 = 1/4.
    assert result.mineral_total == 1
    assert result.balanced, result.conflicts
    assert result.notes == ["D1: chain starts here; earlier title was not provided."]
    # NRA: Bob's 1/4 of 640 at a 1/4 royalty = 320.
    assert by_name["Bob Hale", "mineral"].nra == 320


def test_chain_flags_over_conveyance_and_bad_heir_shares() -> None:
    events = _chain_events() + [
        Event("D4", "conveyance", date(2021, 1, 1), (Party("Carla Reyes"),), (Party("Gus Lee"),), F(1, 2)),
        Event("H2", "heirship", date(2022, 1, 1), (Party("Bob Hale"),), (Party("Ivy Hale", F(1, 2)), Party("Jon Hale", F(1, 3)))),
    ]
    result = Chain().apply(events)
    assert not result.balanced
    assert any("D4" in c and "holds only 1/4" in c for c in result.conflicts)
    assert any("H2" in c and "sum to 5/6" in c for c in result.conflicts)
    # The over-conveyance is capped at what Carla held, so minerals still total 1.
    assert result.mineral_total == 1


def test_chain_flags_unknown_grantor() -> None:
    events = _chain_events() + [Event("D5", "conveyance", date(2023, 1, 1), (Party("Zed Stranger"),), (Party("Bob Hale"),), F(1, 8))]
    result = Chain().apply(events)
    assert any("Zed Stranger" in c and "no recorded mineral interest" in c for c in result.conflicts)


@pytest.mark.parametrize(
    ("a", "b", "decision"),
    [
        ("SMITH, JOHN A.", "John A Smith et ux", "same"),
        ("John A. Smith, Jr.", "JOHN A SMITH", "same"),
        ("J. A. Smith", "John A Smith", "review"),  # an initial is not proof
        ("John B Smith", "John A Smith", "different"),  # conflicting middle initials
        ("Estate of John A Smith", "John A Smith", "same"),
        ("Smith Minerals, LLC", "Smith Minerals L.L.C.", "same"),
        ("Smith Family Trust", "John Smith", "different"),
    ],
)
def test_name_matching(a: str, b: str, decision: str) -> None:
    match = compare(normalize(a), normalize(b))
    assert match.decision == decision, match.reasons
    assert match.reasons


def test_legal_descriptions() -> None:
    tx = parse_legal("All of Section 12, Block 34, T&P RR Co Survey, Abstract No. 567, Midland County, Texas, containing 640 acres", "TX")
    assert tx.tract_key("48329") == "TX-329-A567-S12-B34"
    assert tx.acres == 640
    la = parse_legal("The NE/4 of Section 12, Township 17 North, Range 15 West, Caddo Parish, 160.00 acres", "LA")
    assert la.tract_key("22017") == "LA-017-S12-T17N-R15W"
    assert parse_legal("12-17N-15W", "LA").tract_key("22017") == "LA-017-S12-T17N-R15W"
    assert parse_legal("the old Johnson place near the creek", "TX").tract_key("48329") is None
