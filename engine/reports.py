"""Reports written to reports/ from what the last engine run stored: scoring distribution, golden valuations, contact cost."""

from __future__ import annotations

from pathlib import Path
from typing import Any

import yaml

from engine.data import ORG_ID, Conn, connect

CONTACTS_CONFIG = Path(__file__).resolve().parent.parent / "agents" / "contacts" / "config.yaml"


def _money(value: float | None) -> str:
    return "n/a" if value is None else f"${value:,.0f}"


def _pct(value: float | None) -> str:
    return "n/a" if value is None else f"{value * 100:.1f}%"


def scoring_distribution(conn: Conn) -> str:
    run = conn.execute("SELECT finished_at, stats FROM engine_runs WHERE status = 'success' ORDER BY started_at DESC LIMIT 1").fetchone()
    if not run:
        return "# Scoring distribution\n\nNo successful engine run yet.\n"
    stats: dict[str, Any] = run["stats"]
    statuses: dict[str, int] = stats.get("statuses", {})
    valued = sum(statuses.values()) or 1
    lines = [
        "# Scoring distribution",
        "",
        f"Engine run finished {run['finished_at']:%Y-%m-%d %H:%M} UTC. It valued {stats.get('valued', 0):,} of {stats.get('leases', 0):,} leases "
        f"and stored the top {stats.get('stored', 0):,} by score.",
        "",
        "## Status across every valued lease",
        "",
        "| Status | Leases | Share |",
        "| --- | ---: | ---: |",
    ]
    for status in ("qualified", "watchlist", "needs_review", "disqualified"):
        count = statuses.get(status, 0)
        lines.append(f"| {status.replace('_', ' ')} | {count:,} | {count / valued:.1%} |")
    rows = conn.execute(
        """SELECT width_bucket(s.score, 0, 100, 10) AS bucket, count(*) AS n FROM opportunity_scores s
           JOIN opportunities o ON o.id = s.opportunity_id WHERE o.org_id = %s AND o.active GROUP BY 1 ORDER BY 1""",
        (ORG_ID,),
    ).fetchall()
    lines += ["", "## Score histogram (stored book)", "", "| Score | Leases |", "| --- | ---: |"]
    for row in rows:
        low = min((int(row["bucket"]) - 1) * 10, 100)
        lines.append(f"| {low}–{min(low + 9, 100)} | {row['n']:,} |")
    reasons = conn.execute(
        """SELECT regexp_replace(s.status_reason, '[0-9$,.%%]+', '#', 'g') AS reason, count(*) AS n FROM opportunity_scores s
           JOIN opportunities o ON o.id = s.opportunity_id WHERE o.org_id = %s AND o.active AND s.status = 'disqualified'
           GROUP BY 1 ORDER BY 2 DESC LIMIT 6""",
        (ORG_ID,),
    ).fetchall()
    if reasons:
        lines += ["", "## Most common disqualification reasons (stored book)", "", "| Reason | Leases |", "| --- | ---: |"]
        lines += [f"| {row['reason']} | {row['n']:,} |" for row in reasons]
    lines += [
        "",
        "Seller signals are not scored yet: no owners are traced, so the seller component is left out of the weighted average.",
        "",
    ]
    return "\n".join(lines)


def golden_valuations(conn: Conn, count: int = 10) -> str:
    rows = conn.execute(
        """SELECT o.asset_ref, o.name, o.basin_slug, v.pv10, v.recommended_offer, v.walk_away, v.irr, v.payout_months, v.current_monthly_income,
                  v.inputs_hash, v.outputs -> 'offer' ->> 'binding' AS binding, s.score, s.status
           FROM opportunities o JOIN valuations v ON v.id = o.latest_valuation_id JOIN opportunity_scores s ON s.opportunity_id = o.id
           WHERE o.org_id = %s AND o.active ORDER BY s.rank LIMIT %s""",
        (ORG_ID, count),
    ).fetchall()
    lines = [
        "# Golden valuations",
        "",
        f"The {len(rows)} highest-ranked real Texas leases from the last run, each valued for a 20 NRA reference interest at a 1/8 royalty. "
        "The inputs hash pins the exact production history, deck, and assumptions; rerunning the engine on the same inputs must reproduce these numbers.",
        "",
        "| Lease | Basin | Score | Status | PV10 | Offer | Walk-away | IRR | Payout | Income/mo | Offer set by | Inputs hash |",
        "| --- | --- | ---: | --- | ---: | ---: | ---: | ---: | ---: | ---: | --- | --- |",
    ]
    for r in rows:
        payout = "never" if r["payout_months"] is None else f"{int(r['payout_months'])} mo"
        cells = [
            f"{r['asset_ref']} ({r['name']})",
            r["basin_slug"],
            str(int(r["score"])),
            r["status"],
            _money(r["pv10"]),
            _money(r["recommended_offer"]),
            _money(r["walk_away"]),
            _pct(r["irr"]),
            payout,
            _money(r["current_monthly_income"]),
            r["binding"],
            f"`{str(r['inputs_hash'])[:12]}`",
        ]
        lines.append("| " + " | ".join(cells) + " |")
    lines += [
        "",
        "Reconciliation against real closed deals is still open: it needs the client's past purchases (lease, interest, price, date).",
        "",
    ]
    return "\n".join(lines)


def contact_cost(conn: Conn) -> str:
    config = yaml.safe_load(CONTACTS_CONFIG.read_text(encoding="utf-8"))
    costs: dict[str, float] = config["mock_costs"]
    per_owner = costs["skip_trace"] * len(config["providers"]["skip_trace"]) + costs["address"] + 2 * costs["phone"] + costs["email"]
    used = conn.execute("SELECT coalesce(sum(cost_usd), 0) AS spent, count(*) AS calls FROM contact_provider_usage").fetchone() or {"spent": 0, "calls": 0}
    budgets = config["budgets"]
    lines = [
        "# Contact lookup cost",
        "",
        "Prices are placeholders until the client picks providers from the shortlist in DATA_SOURCES.md. No paid provider is connected.",
        "",
        "| Step per owner | Calls | Cost |",
        "| --- | ---: | ---: |",
        f"| Skip trace | {len(config['providers']['skip_trace'])} | ${costs['skip_trace'] * len(config['providers']['skip_trace']):.3f} |",
        f"| Address check | 1 | ${costs['address']:.3f} |",
        f"| Phone check (assume 2 numbers) | 2 | ${2 * costs['phone']:.3f} |",
        f"| Email check | 1 | ${costs['email']:.3f} |",
        f"| **Total per owner** | | **${per_owner:.3f}** |",
        "",
        f"About **${per_owner * 1000:,.0f} per 1,000 owners**. The budget caps of ${budgets['per_day_usd']:.0f}/day and ${budgets['per_month_usd']:.0f}/month "
        f"allow about {int(budgets['per_month_usd'] / per_owner):,} owners a month.",
        "",
        f"Recorded so far: {int(used['calls']):,} provider calls, ${float(used['spent']):.2f} (mock providers cost nothing real).",
        "",
    ]
    return "\n".join(lines)


def write_reports(folder: Path) -> str:
    folder.mkdir(exist_ok=True)
    with connect() as conn:
        written = {
            "scoring_distribution.md": scoring_distribution(conn),
            "golden_valuations.md": golden_valuations(conn),
            "contact_cost.md": contact_cost(conn),
        }
    for name, body in written.items():
        (folder / name).write_text(body, encoding="utf-8")
    return "\n".join(f"wrote reports/{name}" for name in written)
