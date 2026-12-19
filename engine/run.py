"""Nightly engine run: fit every lease, build type curves, value, score, and store the top opportunities.

Reproducibility: each valuation stores its inputs hash, price deck, assumptions digest and engine version. A rerun
with unchanged inputs reuses the stored valuation instead of writing a new one.
"""

from __future__ import annotations

import json
import time
import uuid
from dataclasses import dataclass, field
from datetime import date
from typing import Any

import numpy as np

from engine import ENGINE_VERSION
from engine.appraise import Appraisal, appraise, monthly_arrays
from engine.config import Assumptions, default_assumptions
from engine.data import ORG_ID, Conn, connect, latest_price_month, load_criteria, load_leases, monthly_prices
from engine.decline import FitResult
from engine.forecast import LeaseForecast, LeaseInput, build_new_well_curves, build_type_curves, fit_lease, forecast_lease
from engine.prices import deck_curve, default_deck
from engine.scoring import DEFAULT_CRITERIA, Features, Score, score
from engine.summary import why_this_deal
from engine.valuation import PriceDeck

BASIN_SHORT = {"haynesville": "HV", "permian": "PB", "eagle-ford": "EF", "barnett": "BN"}
STATUS_ORDER = {"qualified": 0, "watchlist": 1, "needs_review": 2, "disqualified": 3}


@dataclass
class Candidate:
    forecast: LeaseForecast
    appraisal: Appraisal
    features: Features
    result: Score


@dataclass
class RunStats:
    leases: int = 0
    valued: int = 0
    stored: int = 0
    statuses: dict[str, int] = field(default_factory=dict)
    seconds: dict[str, float] = field(default_factory=dict)
    deck: str = ""


def fit_quality(forecast: LeaseForecast) -> float:
    """Quality of the product that carries most of the volume-weighted value (oil for oil leases, else gas)."""
    lease = forecast.lease
    main = forecast.oil if lease.oil.sum() * 6 >= lease.gas.sum() else forecast.gas
    if main.mape is None:
        return 0.0
    return max(0.0, 1.0 - main.mape / 0.25) * main.blend_weight + 0.5 * (1.0 - main.blend_weight)


def features_for(forecast: LeaseForecast, appraisal: Appraisal, today: date) -> Features:
    lease = forecast.lease
    total = appraisal.pv["10"]
    last = date.fromisoformat(lease.months[-1])
    return Features(
        irr=appraisal.offer.irr,
        value=total,
        offer=appraisal.offer.recommended,
        payout_months=appraisal.offer.payout_months,
        pdp_share=(appraisal.pdp_pv10 / total) if total > 0 else 0.0,
        signals=[],
        nearby_permits=int(lease.undeveloped.get("permitted", 0)),
        operator_recent_permits=lease.operator_recent_permits,
        type_curve_quality=fit_quality(forecast),
        ownership_verified=0.0,
        fit_quality=fit_quality(forecast),
        evidence_age_days=(today - last).days,
        document_count=0,
        owners_to_contact=1,
        title_conflicts=0,
        contact_available=False,
        basin=lease.basin,
        county_fips=lease.county_fips,
        asset_type="mineral",
        reference_interest=True,
        seller_known=False,
    )


def asset_ref(lease: LeaseInput) -> str:
    return f"{lease.key}"


def evaluate(
    leases: list[LeaseInput],
    assumptions: Assumptions,
    deck: PriceDeck,
    prices: dict[str, tuple[float, float]],
    criteria: dict[str, Any],
    today: date,
    stats: RunStats,
) -> tuple[list[Candidate], dict[tuple[str, str], Any], dict[str, dict[str, FitResult | None]]]:
    started = time.time()
    fits = {lease.lease_id: fit_lease(lease, assumptions) for lease in leases}
    stats.seconds["fit"] = round(time.time() - started, 1)
    curves = build_type_curves(leases, fits, assumptions)
    new_wells = build_new_well_curves(leases, fits, assumptions)
    started = time.time()
    out = []
    for lease in leases:
        if not lease.basin:
            continue
        forecast = forecast_lease(lease, fits[lease.lease_id], curves, new_wells, assumptions)
        nri = assumptions.reference_nri(lease.basin)
        appraisal = appraise(
            forecast,
            nri,
            float(assumptions.section("reference_interest")["nra"]),
            assumptions.unit_acres(lease.basin),
            deck,
            assumptions,
            prices,
            with_risk=False,
        )
        features = features_for(forecast, appraisal, today)
        out.append(Candidate(forecast, appraisal, features, score(features, criteria)))
    stats.seconds["value_and_score"] = round(time.time() - started, 1)
    stats.valued = len(out)
    for candidate in out:
        stats.statuses[candidate.result.status] = stats.statuses.get(candidate.result.status, 0) + 1
    return out, curves, fits


def _vector(values: np.ndarray[Any, Any]) -> list[float]:
    return [round(float(value), 2) for value in values]


def store(
    conn: Conn,
    candidates: list[Candidate],
    curves: dict[tuple[str, str], Any],
    deck: PriceDeck,
    prices: dict[str, tuple[float, float]],
    assumptions: Assumptions,
    criteria_version: int | None,
    stats: RunStats,
) -> str:
    """Writes the run in one transaction with batched statements (ids are generated here, so no per-row RETURNING).

    The database is remote, so every round trip costs hundreds of milliseconds; executemany pipelines each table.
    """
    cfg = assumptions.section("storage")
    run_id = str(uuid.uuid4())
    conn.execute("INSERT INTO engine_runs (id, kind, engine_version) VALUES (%s, 'nightly', %s)", (run_id, ENGINE_VERSION))

    deck_row = conn.execute(
        """INSERT INTO price_decks (name, kind, version, effective_date, oil, gas, source_url, notes)
           VALUES (%s, %s, %s, %s, %s, %s, %s, %s)
           ON CONFLICT (name, version) DO UPDATE SET oil = EXCLUDED.oil, gas = EXCLUDED.gas RETURNING id::text""",
        (
            deck.name,
            deck.kind,
            deck.version,
            deck.start_month,
            json.dumps(_vector(deck.oil[:240])),
            json.dumps(_vector(deck.gas[:240])),
            "https://www.eia.gov/outlooks/steo/" if deck.kind == "eia_steo" else None,
            "Monthly $/bbl WTI and $/MMBtu Henry Hub from effective_date; months past the forecast hold flat.",
        ),
    ).fetchone()
    deck_id = deck_row["id"]  # type: ignore[index]

    with conn.cursor() as cur:
        cur.executemany(
            """INSERT INTO tax_rules (state_code, tax_type, product, rate, basis, effective_from, effective_to, source_url, notes)
               VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s)
               ON CONFLICT (state_code, tax_type, product, effective_from) DO UPDATE
               SET rate = EXCLUDED.rate, basis = EXCLUDED.basis, effective_to = EXCLUDED.effective_to,
                   source_url = EXCLUDED.source_url, notes = EXCLUDED.notes""",
            [(r.state, r.tax_type, r.product, r.rate, r.basis, r.effective_from, r.effective_to, r.source_url, r.notes) for r in assumptions.tax_rules],
        )
        cur.executemany(
            """INSERT INTO deduction_assumptions (scope_kind, scope_key, oil_per_bbl, gas_per_mcf, gas_pct, cost_free, effective_from, source)
               VALUES (%s, %s, %s, %s, %s, %s, %s, 'engine/config/assumptions.yaml')
               ON CONFLICT (scope_kind, scope_key, effective_from) DO UPDATE
               SET oil_per_bbl = EXCLUDED.oil_per_bbl, gas_per_mcf = EXCLUDED.gas_per_mcf, gas_pct = EXCLUDED.gas_pct, cost_free = EXCLUDED.cost_free""",
            [
                ("default" if scope == "default" else "basin", scope, v["oil_per_bbl"], v["gas_per_mcf"], v["gas_pct"], bool(v["cost_free"]), date(2026, 1, 1))
                for scope, v in assumptions.section("deductions").items()
            ],
        )
        cur.execute("DELETE FROM type_curves")
        cur.executemany(
            """INSERT INTO type_curves (curve_key, basin_slug, county_fips, formation, product, percentile, qi, di, b, sample_size,
                                         normalization, engine_version)
               VALUES (%s, %s, %s, NULL, %s, %s, %s, %s, %s, %s, 'per producing well', %s)""",
            [
                (
                    curve.key,
                    curve.key.split(":", 1)[1] if curve.key.startswith("basin:") else "",
                    curve.key.split(":", 1)[1] if curve.key.startswith("county:") else None,
                    curve.product,
                    curve.percentile,
                    curve.qi_per_well,
                    curve.di,
                    curve.b,
                    curve.sample_size,
                    ENGINE_VERSION,
                )
                for by_pct in curves.values()
                for curve in by_pct.values()
            ],
        )
        # County curves need the basin: take the county's most common well basin.
        cur.execute(
            """UPDATE type_curves t SET basin_slug = s.basin FROM (
                 SELECT DISTINCT ON (county_fips) county_fips, basin_slug AS basin FROM wells WHERE basin_slug IS NOT NULL
                 GROUP BY county_fips, basin_slug ORDER BY county_fips, count(*) DESC) s
               WHERE t.county_fips = s.county_fips AND t.basin_slug = ''"""
        )

    # Passing leases first (qualified, watchlist), then needs_review, then disqualified; score then PV10 within each.
    ranked = sorted(candidates, key=lambda item: (-STATUS_ORDER[item.result.status], item.result.score, item.appraisal.pv["10"]), reverse=True)[
        : int(cfg["max_opportunities"])
    ]
    detailed = int(cfg["cashflows_top"])
    existing = conn.execute(
        "SELECT o.asset_ref, o.id::text AS id, s.status FROM opportunities o LEFT JOIN opportunity_scores s ON s.opportunity_id = o.id WHERE o.org_id = %s",
        (ORG_ID,),
    ).fetchall()
    ids = {row["asset_ref"]: row["id"] for row in existing}
    previous = {row["asset_ref"]: row["status"] for row in existing}
    known = {
        (row["opportunity_id"], row["inputs_hash"], bool(row["detailed"])): row["id"]
        for row in conn.execute(
            """SELECT id::text AS id, opportunity_id::text AS opportunity_id, inputs_hash, (outputs ? 'monte_carlo') AS detailed
               FROM valuations WHERE org_id = %s""",
            (ORG_ID,),
        ).fetchall()
    }

    opp_rows: list[tuple[Any, ...]] = []
    forecast_rows: list[tuple[Any, ...]] = []
    val_rows: list[tuple[Any, ...]] = []
    cash_rows: list[tuple[Any, ...]] = []
    sens_rows: list[tuple[Any, ...]] = []
    reused: list[tuple[Any, ...]] = []
    links: list[tuple[Any, ...]] = []
    score_rows: list[tuple[Any, ...]] = []
    history_rows: list[tuple[Any, ...]] = []
    training_rows: list[tuple[Any, ...]] = []
    kept: list[str] = []
    started = time.time()

    for rank, candidate in enumerate(ranked, start=1):
        lease = candidate.forecast.lease
        appraisal = candidate.appraisal
        is_detailed = rank <= detailed
        if is_detailed:
            # Risk analysis only for the top of the list: it is the expensive part and only they are acted on.
            appraisal = appraise(candidate.forecast, appraisal.nri, appraisal.nra, appraisal.unit_acres, deck, assumptions, prices, with_risk=True)
        result = candidate.result
        summary, citations = why_this_deal(appraisal, result, reference_interest=True)
        ref = asset_ref(lease)
        kept.append(ref)
        opp_id = ids.get(ref) or str(uuid.uuid4())
        quality = round(candidate.features.fit_quality or 0.0, 3)
        evidence: list[dict[str, Any]] = [
            {"kind": "production", "date": lease.months[-1], "source": "Texas RRC production data", "detail": f"{len(lease.months)} reported months"}
        ]
        if lease.undeveloped.get("permitted"):
            evidence.append(
                {"kind": "permit", "date": None, "source": "Texas RRC drilling permits", "detail": f"{lease.undeveloped['permitted']} permit(s) on the lease"}
            )
        opp_rows.append(
            (
                opp_id,
                ORG_ID,
                ref,
                lease.name,
                lease.county_fips,
                lease.basin,
                lease.lng,
                lease.lng,
                lease.lat,
                quality,
                lease.lease_id,
                lease.operator_id,
                appraisal.nri,
                appraisal.nra,
                appraisal.unit_acres,
                True,
                lease.producing_wells,
                date.fromisoformat(lease.months[-1]),
                json.dumps(evidence),
            )
        )
        for product in ("oil", "gas"):
            pf = getattr(candidate.forecast, product)
            forecast_rows.append(
                (
                    lease.key,
                    lease.lease_id,
                    product,
                    pf.model,
                    pf.curve.qi,
                    pf.curve.di,
                    pf.curve.b,
                    pf.curve.dmin,
                    pf.blend_weight,
                    pf.r2,
                    pf.mape,
                    pf.n_months,
                    pf.type_curve_key,
                    ENGINE_VERSION,
                    run_id,
                )
            )

        key = (opp_id, appraisal.inputs_hash, is_detailed)
        if key in known:
            valuation_id = known[key]
            reused.append((run_id, valuation_id))
        else:
            valuation_id = str(uuid.uuid4())
            outputs = appraisal.outputs()
            if not is_detailed:
                outputs.pop("monte_carlo", None)
            val_rows.append(
                (
                    valuation_id,
                    ORG_ID,
                    opp_id,
                    appraisal.pv["10"],
                    appraisal.offer.irr,
                    appraisal.offer.payout_months,
                    appraisal.offer.recommended,
                    json.dumps(
                        {
                            "inputs_hash": appraisal.inputs_hash,
                            "assumptions": assumptions.digest(),
                            "deck": deck.name,
                            "nri": appraisal.nri,
                            "nra": appraisal.nra,
                            "months": lease.months,
                            "oil": _vector(lease.oil),
                            "gas": _vector(lease.gas),
                            "wells": lease.producing_wells,
                            "undeveloped": lease.undeveloped,
                        }
                    ),
                    quality,
                    run_id,
                    ENGINE_VERSION,
                    deck_id,
                    appraisal.inputs_hash,
                    json.dumps(outputs, default=float),
                    appraisal.pdp_pv10,
                    appraisal.undeveloped_pv10,
                    appraisal.offer.low,
                    appraisal.offer.high,
                    appraisal.offer.walk_away,
                    appraisal.offer.moic,
                    appraisal.current_monthly_income,
                    appraisal.ltm_income,
                    summary,
                    json.dumps(citations),
                )
            )
            if is_detailed:
                arrays = monthly_arrays(appraisal)
                cash_rows.append(
                    (
                        valuation_id,
                        ORG_ID,
                        appraisal.start_month,
                        *[_vector(arrays[name]) for name in ("oil_bbl", "gas_mcf", "gross_revenue", "taxes", "deductions", "net_cash", "pdp_net_cash")],
                    )
                )
                for kind, payload in (("price_discount", appraisal.grid), ("decline", appraisal.decline), ("monte_carlo", outputs.get("monte_carlo"))):
                    if payload is not None:
                        sens_rows.append((ORG_ID, valuation_id, kind, json.dumps(payload, default=float)))
        links.append((valuation_id, opp_id))
        score_rows.append(
            (
                ORG_ID,
                opp_id,
                result.score,
                json.dumps(candidate.features.as_dict()),
                f"rules:{ENGINE_VERSION}",
                quality,
                criteria_version,
                json.dumps(result.components),
                json.dumps({"positives": result.positives, "negatives": result.negatives, "filters_failed": result.filters_failed}),
                result.status,
                result.reason,
                rank,
            )
        )
        if previous.get(ref) != result.status:
            history_rows.append((ORG_ID, opp_id, result.status, result.reason, criteria_version))
            training_rows.append((ORG_ID, opp_id, json.dumps(candidate.features.as_dict()), result.score))
    stats.seconds["risk"] = round(time.time() - started, 1)

    with conn.cursor() as cur:
        cur.executemany(
            """INSERT INTO opportunities (id, org_id, asset_ref, name, interest_type, county_fips, basin_slug, location, confidence, verification_status,
                                          kind, lease_id, operator_id, nri, nra, unit_acres, producing, well_count, last_evidence_at, evidence, active)
               VALUES (%s, %s, %s, %s, 'mineral', %s, %s, CASE WHEN %s::float IS NULL THEN NULL ELSE ST_SetSRID(ST_MakePoint(%s, %s), 4326) END,
                       %s, 'unverified', 'lease_reference', %s, %s, %s, %s, %s, %s, %s, %s, %s, true)
               ON CONFLICT (org_id, asset_ref) DO UPDATE SET name = EXCLUDED.name, county_fips = EXCLUDED.county_fips, basin_slug = EXCLUDED.basin_slug,
                 location = EXCLUDED.location, confidence = EXCLUDED.confidence, operator_id = EXCLUDED.operator_id, nri = EXCLUDED.nri, nra = EXCLUDED.nra,
                 unit_acres = EXCLUDED.unit_acres, producing = EXCLUDED.producing, well_count = EXCLUDED.well_count,
                 last_evidence_at = EXCLUDED.last_evidence_at, evidence = EXCLUDED.evidence, active = true, updated_at = now()""",
            opp_rows,
        )
        cur.executemany(
            """INSERT INTO forecasts (entity_type, entity_key, lease_id, product, model, qi, di, b, dmin, blend_weight, r2, mape, n_months, type_curve_key,
                                      engine_version, run_id)
               VALUES ('lease', %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
               ON CONFLICT (entity_type, entity_key, product) DO UPDATE SET model = EXCLUDED.model, qi = EXCLUDED.qi, di = EXCLUDED.di, b = EXCLUDED.b,
                 dmin = EXCLUDED.dmin, blend_weight = EXCLUDED.blend_weight, r2 = EXCLUDED.r2, mape = EXCLUDED.mape, n_months = EXCLUDED.n_months,
                 type_curve_key = EXCLUDED.type_curve_key, engine_version = EXCLUDED.engine_version, run_id = EXCLUDED.run_id, fitted_at = now()""",
            forecast_rows,
        )
        if val_rows:
            cur.executemany(
                """INSERT INTO valuations (id, org_id, opportunity_id, pv10, irr, payout_months, recommended_offer, inputs, confidence, verification_status,
                                           run_id, model_version, price_deck_id, inputs_hash, outputs, pdp_pv10, undeveloped_pv10, offer_low, offer_high,
                                           walk_away, moic, current_monthly_income, ltm_income, summary, summary_citations)
                   VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, 'unverified', %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)""",
                val_rows,
            )
        if cash_rows:
            cur.executemany(
                """INSERT INTO valuation_cashflows (valuation_id, org_id, start_month, oil_bbl, gas_mcf, gross_revenue, taxes,
                                                    deductions, net_cash, pdp_net_cash)
                   VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s) ON CONFLICT (valuation_id) DO NOTHING""",
                cash_rows,
            )
        if sens_rows:
            cur.executemany(
                """INSERT INTO sensitivity_results (org_id, valuation_id, kind, result) VALUES (%s, %s, %s, %s)
                   ON CONFLICT (valuation_id, kind) DO UPDATE SET result = EXCLUDED.result""",
                sens_rows,
            )
        if reused:
            cur.executemany("UPDATE valuations SET run_id = %s, updated_at = now() WHERE id = %s", reused)
        cur.executemany("UPDATE opportunities SET latest_valuation_id = %s WHERE id = %s", links)
        # Keep the current valuation plus the two most recent before it; the database has a hard size cap.
        cur.execute(
            """DELETE FROM valuations v USING (
                 SELECT val.id, row_number() OVER (PARTITION BY val.opportunity_id
                                                   ORDER BY (val.id = o.latest_valuation_id) DESC, val.created_at DESC) AS rn
                 FROM valuations val JOIN opportunities o ON o.id = val.opportunity_id WHERE val.org_id = %s) r
               WHERE v.id = r.id AND r.rn > 3""",
            (ORG_ID,),
        )
        # Leases that dropped out of the stored book keep only their latest valuation.
        cur.execute(
            """DELETE FROM valuations v USING opportunities o
               WHERE o.id = v.opportunity_id AND o.org_id = %s AND NOT o.active AND v.id IS DISTINCT FROM o.latest_valuation_id
                 AND NOT (o.asset_ref = ANY(%s))""",
            (ORG_ID, kept),
        )
        cur.executemany(
            """INSERT INTO opportunity_scores (org_id, opportunity_id, score, parts, model, confidence, verification_status,
                                               criteria_version, components, explanations, status, status_reason, rank)
               VALUES (%s, %s, %s, %s, %s, %s, 'unverified', %s, %s, %s, %s, %s, %s)
               ON CONFLICT (opportunity_id) DO UPDATE SET score = EXCLUDED.score, parts = EXCLUDED.parts, model = EXCLUDED.model,
                 confidence = EXCLUDED.confidence, criteria_version = EXCLUDED.criteria_version, components = EXCLUDED.components,
                 explanations = EXCLUDED.explanations, status = EXCLUDED.status, status_reason = EXCLUDED.status_reason, rank = EXCLUDED.rank,
                 updated_at = now()""",
            score_rows,
        )
        if history_rows:
            cur.executemany(
                "INSERT INTO opportunity_status_history (org_id, opportunity_id, status, reason, criteria_version) VALUES (%s, %s, %s, %s, %s)",
                history_rows,
            )
            cur.executemany(
                "INSERT INTO scoring_training_events (org_id, opportunity_id, event, features, score) VALUES (%s, %s, 'status_change', %s, %s)",
                training_rows,
            )
        cur.execute(
            "UPDATE opportunities SET active = false WHERE org_id = %s AND kind = 'lease_reference' AND NOT (asset_ref = ANY(%s))",
            (ORG_ID, kept),
        )
    stats.stored = len(kept)
    conn.execute(
        "UPDATE engine_runs SET status = 'success', finished_at = now(), stats = %s WHERE id = %s",
        (
            json.dumps(
                {
                    "leases": stats.leases,
                    "valued": stats.valued,
                    "stored": stats.stored,
                    "statuses": stats.statuses,
                    "seconds": stats.seconds,
                    "deck": stats.deck,
                }
            ),
            run_id,
        ),
    )
    conn.commit()
    return run_id


def run(limit: int | None = None, dry_run: bool = False) -> RunStats:
    assumptions = default_assumptions()
    stats = RunStats()
    started = time.time()
    with connect() as conn:
        leases = load_leases(conn, limit=limit)
        prices = monthly_prices(conn)
        version, saved = load_criteria(conn)
        stats.leases = len(leases)
        stats.seconds["load"] = round(time.time() - started, 1)
        last_month = max(lease.months[-1] for lease in leases) if leases else latest_price_month(prices).isoformat()
        year, month = int(last_month[:4]), int(last_month[5:7])
        start = date(year + month // 12, month % 12 + 1, 1)
        deck = default_deck(assumptions, start)
        stats.deck = deck.name
        criteria = {**DEFAULT_CRITERIA, **(saved or {})}
        candidates, curves, _ = evaluate(leases, assumptions, deck, prices, criteria, date.today(), stats)
        if not dry_run:
            begin = time.time()
            store(conn, candidates, curves, deck, prices, assumptions, version, stats)
            stats.seconds["store"] = round(time.time() - begin, 1)
    stats.seconds["total"] = round(time.time() - started, 1)
    return stats


def deck_preview(assumptions: Assumptions | None = None) -> dict[str, Any]:
    a = assumptions or default_assumptions()
    deck = default_deck(a, date.today().replace(day=1))
    return {"name": deck.name, "kind": deck.kind, **deck_curve(deck, 24)}
