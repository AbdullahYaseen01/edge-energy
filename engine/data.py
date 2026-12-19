"""Loads engine inputs from Postgres in a few bulk queries (no per-lease round trips)."""

from __future__ import annotations

import os
from collections import defaultdict
from datetime import date
from typing import Any

import numpy as np
import psycopg
from psycopg.rows import dict_row

from engine.forecast import LeaseInput

ORG_ID = "00000000-0000-0000-0000-000000000001"
Conn = psycopg.Connection[dict[str, Any]]


def connect() -> Conn:
    url = os.environ.get("DATABASE_URL_DIRECT") or os.environ.get("POSTGRES_URL_NON_POOLING")
    if not url:
        raise SystemExit("Set DATABASE_URL_DIRECT (or POSTGRES_URL_NON_POOLING) to run the engine against the database.")
    return psycopg.connect(url.strip().strip('"'), row_factory=dict_row, prepare_threshold=None)


def load_leases(conn: Conn, recent_permit_days: int = 180, limit: int | None = None) -> list[LeaseInput]:
    """Leases with at least one reported month, their monthly volumes, wells, permits and operator activity."""
    meta = {
        row["lease_id"]: row
        for row in conn.execute(
            """SELECT l.id::text AS lease_id, l.state_code || '-' || l.state_lease_id AS key, coalesce(l.name, l.state_lease_id) AS name,
                      l.state_code AS state, coalesce(l.county_fips, w.county_fips) AS county_fips, c.name AS county_name,
                      l.operator_id::text AS operator_id, o.name AS operator
               FROM leases l
               LEFT JOIN LATERAL (SELECT county_fips FROM wells WHERE lease_id = l.id AND county_fips IS NOT NULL
                                  GROUP BY county_fips ORDER BY count(*) DESC LIMIT 1) w ON true
               LEFT JOIN operators o ON o.id = l.operator_id LEFT JOIN counties_parishes c ON c.fips = coalesce(l.county_fips, w.county_fips)
               WHERE EXISTS (SELECT 1 FROM production_monthly p WHERE p.lease_id = l.id)"""
        ).fetchall()
    }
    wells = {
        row["lease_id"]: row
        for row in conn.execute(
            """SELECT lease_id::text AS lease_id,
                      count(*) FILTER (WHERE status = 'producing')::int AS producing,
                      count(*) FILTER (WHERE status = 'permitted')::int AS permitted,
                      count(*) FILTER (WHERE status = 'drilling')::int AS drilling,
                      count(*) FILTER (WHERE status = 'duc')::int AS duc,
                      mode() WITHIN GROUP (ORDER BY basin_slug) AS basin,
                      avg(ST_Y(surface)) AS lat, avg(ST_X(surface)) AS lng, max(completion_date)::text AS last_completion
               FROM wells WHERE lease_id IS NOT NULL GROUP BY lease_id"""
        ).fetchall()
    }
    permits = {
        row["lease_id"]: int(row["n"])
        for row in conn.execute(
            """SELECT w.lease_id::text AS lease_id, count(DISTINCT p.id) AS n FROM permits p JOIN wells w ON w.api10 = p.api10
               WHERE w.lease_id IS NOT NULL AND p.approved_date >= current_date - %s::int GROUP BY 1""",
            (recent_permit_days,),
        ).fetchall()
    }
    operator_permits = {
        row["operator_id"]: int(row["n"])
        for row in conn.execute(
            """SELECT operator_id::text AS operator_id, count(*) AS n FROM permits
               WHERE approved_date >= current_date - %s::int AND operator_id IS NOT NULL GROUP BY 1""",
            (recent_permit_days,),
        ).fetchall()
    }
    # The RRC file carries rows for months operators have not reported yet, all zero. Cut every series at the last
    # month in which any lease reported volume, so "not reported yet" is never read as "shut in".
    reported = conn.execute("SELECT max(month) AS m FROM production_monthly WHERE coalesce(oil_bbl, 0) + coalesce(gas_mcf, 0) > 0").fetchone()
    last_reported = reported["m"] if reported and reported["m"] else date.max
    series: dict[str, list[tuple[str, float, float]]] = defaultdict(list)
    with conn.cursor(name="production_stream") as cur:
        cur.itersize = 20000
        cur.execute(
            """SELECT lease_id::text AS lease_id, month, coalesce(oil_bbl, 0) AS oil, coalesce(gas_mcf, 0) AS gas
               FROM production_monthly WHERE lease_id IS NOT NULL AND month <= %s ORDER BY lease_id, month""",
            (last_reported,),
        )
        for row in cur:
            series[row["lease_id"]].append((row["month"].isoformat(), float(row["oil"]), float(row["gas"])))
    out = []
    for lease_id, rows in series.items():
        info = meta.get(lease_id)
        if info is None or not any(oil > 0 or gas > 0 for _, oil, gas in rows):
            continue
        well = wells.get(lease_id, {})
        undeveloped = {key: int(well.get(key) or 0) for key in ("permitted", "drilling", "duc") if well.get(key)}
        out.append(
            LeaseInput(
                lease_id=lease_id,
                key=str(info["key"]),
                name=str(info["name"] or info["key"]),
                state=str(info["state"]),
                basin=well.get("basin"),
                county_fips=info["county_fips"],
                county_name=info["county_name"],
                operator_id=info["operator_id"],
                operator=info["operator"],
                months=[month for month, _, _ in rows],
                oil=np.array([oil for _, oil, _ in rows]),
                gas=np.array([gas for _, _, gas in rows]),
                producing_wells=max(int(well.get("producing") or 0), 1),
                undeveloped=undeveloped,
                lat=None if well.get("lat") is None else float(well["lat"]),
                lng=None if well.get("lng") is None else float(well["lng"]),
                last_completion=well.get("last_completion"),
                nearest_permit_miles=0.0 if permits.get(lease_id) else None,
                operator_recent_permits=operator_permits.get(info["operator_id"] or "", 0),
            )
        )
        out[-1].undeveloped.setdefault("permitted", 0)
        out[-1].undeveloped["permitted"] = max(out[-1].undeveloped["permitted"], permits.get(lease_id, 0))
        if limit and len(out) >= limit:
            break
    return out


def monthly_prices(conn: Conn) -> dict[str, tuple[float, float]]:
    """Average WTI and Henry Hub by month ('YYYY-MM-01'), for historical income."""
    rows = conn.execute(
        """SELECT date_trunc('month', date)::date AS month,
                  avg(price) FILTER (WHERE benchmark = 'wti') AS wti, avg(price) FILTER (WHERE benchmark = 'henry_hub') AS hh
           FROM commodity_prices GROUP BY 1 ORDER BY 1"""
    ).fetchall()
    out: dict[str, tuple[float, float]] = {}
    for row in rows:
        if row["wti"] is not None and row["hh"] is not None:
            out[row["month"].isoformat()] = (float(row["wti"]), float(row["hh"]))
    return out


def latest_price_month(prices: dict[str, tuple[float, float]]) -> date:
    return date.fromisoformat(max(prices)) if prices else date.today().replace(day=1)


def load_criteria(conn: Conn) -> tuple[int | None, dict[str, Any] | None]:
    row = conn.execute("SELECT version, criteria FROM investment_criteria WHERE org_id = %s ORDER BY version DESC LIMIT 1", (ORG_ID,)).fetchone()
    return (None, None) if row is None else (int(row["version"]), dict(row["criteria"]))
