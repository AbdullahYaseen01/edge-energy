from datetime import date

import pytest

from ingestion.matching import best_match, classify_match
from ingestion.normalize import (
    canonical_status,
    format_api,
    month_start,
    normalize_api,
    normalize_operator_name,
    parse_date,
    rrc_status,
)


@pytest.mark.parametrize(
    ("raw", "state", "api10", "api14"),
    [
        ("42-301-12345", None, "4230112345", None),
        ("4230112345", "TX", "4230112345", None),
        ("30112345", "TX", "4230112345", None),  # RRC files carry county+unique only
        ("42-301-12345-01-00", None, "4230112345", "42301123450100"),
        ("423011234501", None, "4230112345", "42301123450100"),  # 12-digit sidetrack form padded to 14
        ("17-017-20001", "LA", "1701720001", None),
    ],
)
def test_normalize_api_accepts_common_forms(raw: str, state: str | None, api10: str, api14: str | None) -> None:
    result = normalize_api(raw, state)
    assert result is not None
    assert (result.api10, result.api14) == (api10, api14)


@pytest.mark.parametrize(
    ("raw", "state"),
    [
        ("", None),
        ("00000000", "TX"),
        ("30112345", None),  # 8 digits are ambiguous without a state
        ("4230112", None),  # too short
        ("42-000-12345", None),  # county 000
        ("42-301-00000", None),  # unique 00000
        ("35-019-12345", None),  # Oklahoma is out of scope
        ("42-301-12345", "LA"),  # state mismatch
    ],
)
def test_normalize_api_rejects_bad_values(raw: str, state: str | None) -> None:
    assert normalize_api(raw, state) is None


def test_format_api() -> None:
    assert format_api("4230112345") == "42-301-12345"


@pytest.mark.parametrize(
    ("raw", "expected"),
    [
        ("Comstock Oil & Gas, L.L.C.", "COMSTOCK OIL AND GAS"),
        ("COMSTOCK OIL & GAS LLC", "COMSTOCK OIL AND GAS"),
        ("The Exploration Co.", "EXPLORATION"),
        ("EOG RESOURCES, INC.", "EOG RESOURCES"),
        ("Aethon Energy Operating, L.P.", "AETHON ENERGY OPERATING"),
        ("CO", "CO"),  # never strips a name down to nothing
    ],
)
def test_normalize_operator_name(raw: str, expected: str) -> None:
    assert normalize_operator_name(raw) == expected


def test_parse_date_formats() -> None:
    assert parse_date("20240315") == date(2024, 3, 15)
    assert parse_date("2024-03-15") == date(2024, 3, 15)
    assert parse_date("3/5/2024") == date(2024, 3, 5)
    assert parse_date("00000000") is None
    assert parse_date("20241345") is None
    assert parse_date("   ") is None


def test_month_start() -> None:
    assert month_start("202403") == date(2024, 3, 1)
    assert month_start("202413") is None
    assert month_start("2024") is None


def test_rrc_symnum_maps_to_canonical_status() -> None:
    assert rrc_status(2) == ("permitted", "unknown")
    assert rrc_status(5) == ("producing", "gas")
    assert rrc_status(8) == ("plugged", "gas")
    assert rrc_status(20) == ("shut_in", "gas")
    assert rrc_status(999) == ("unknown", "other")
    assert rrc_status(None) == ("unknown", "unknown")


def test_canonical_status() -> None:
    assert canonical_status("Plugged and Abandoned") == "plugged"
    assert canonical_status("SHUT-IN") == "shut_in"
    assert canonical_status("Active") == "producing"
    assert canonical_status("weird") == "unknown"


def test_match_thresholds() -> None:
    assert classify_match(97) == "merge"
    assert classify_match(95) == "merge"
    assert classify_match(90) == "review"
    assert classify_match(84.9) == "new"


def test_best_match_prefers_close_name_and_flags_distant_ones() -> None:
    candidates = {"op-1": "COMSTOCK OIL AND GAS", "op-2": "COMSTOCK RESOURCES"}
    match = best_match("COMSTOCK OIL GAS", candidates)
    assert match is not None and match[0] == "op-1" and classify_match(match[1]) != "new"
    distant = best_match("AETHON ENERGY OPERATING", candidates)
    assert distant is not None and classify_match(distant[1]) == "new"
    assert best_match("ANY", {}) is None
