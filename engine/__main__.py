"""Engine CLI.

python -m engine run [--limit N] [--dry-run]     fit, value, score and store opportunities
python -m engine backtest [--holdout 3]          forecast backtest report (writes reports/forecast_backtest.md)
python -m engine report                          scoring distribution and golden valuations (writes reports/)
python -m engine deck                            show the price deck the next run will use
"""

from __future__ import annotations

import argparse
import json
from pathlib import Path

from engine.config import default_assumptions

REPORTS = Path(__file__).resolve().parent.parent / "reports"


def main() -> None:
    parser = argparse.ArgumentParser(prog="python -m engine")
    sub = parser.add_subparsers(dest="command", required=True)
    run_p = sub.add_parser("run")
    run_p.add_argument("--limit", type=int)
    run_p.add_argument("--dry-run", action="store_true")
    back = sub.add_parser("backtest")
    back.add_argument("--holdout", type=int, default=1)
    back.add_argument("--sample", type=int, default=3000)
    sub.add_parser("report")
    sub.add_parser("deck")
    args = parser.parse_args()

    if args.command == "run":
        from engine.run import run

        stats = run(limit=args.limit, dry_run=args.dry_run)
        print(json.dumps(stats.__dict__, indent=2))
    elif args.command == "backtest":
        from engine.backtest import backtest, to_markdown
        from engine.data import connect, load_leases

        with connect() as conn:
            leases = load_leases(conn)
        result = backtest(leases, default_assumptions(), args.holdout, args.sample)
        REPORTS.mkdir(exist_ok=True)
        body = (
            f"# Forecast backtest\n\nHeld out the last {result['holdout_months']} reported months of {result['sample']:,} randomly chosen leases "
            f"(of {result['eligible']:,} eligible), forecast them from the remaining history, and compared total volume with what was reported.\n\n"
            f"{to_markdown(result)}\n\nError = (forecast − actual) / actual over the hidden months. Positive bias means over-forecasting.\n"
        )
        (REPORTS / "forecast_backtest.md").write_text(body, encoding="utf-8")
        print(body)
    elif args.command == "report":
        from engine.reports import write_reports

        print(write_reports(REPORTS))
    elif args.command == "deck":
        from engine.run import deck_preview

        print(json.dumps(deck_preview(), indent=2))


if __name__ == "__main__":
    main()
