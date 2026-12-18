import Link from "next/link";
import { ArrowDownRight, ArrowUpRight } from "lucide-react";
import { ConfidenceBadge } from "@/components/shared/confidence-badge";
import { Sparkline } from "@/components/shared/indicators";
import { SampleTag, SourceStamp } from "@/components/shared/source-stamp";
import type { KpiMetric } from "@/types";

export function KpiCard({ metric }: { metric: KpiMetric }) {
  // Payout is months to earn the price back, so a drop is the improvement.
  const improved = metric.id === "payout" ? metric.delta <= 0 : metric.delta >= 0;
  const Icon = metric.delta >= 0 ? ArrowUpRight : ArrowDownRight;
  return (
    <Link href={metric.href} className="surface-card lift-card group flex min-h-[148px] flex-col justify-between p-4">
      <div className="flex items-start justify-between gap-3">
        <p className="text-[11px] font-medium uppercase tracking-[0.14em] text-muted-foreground">{metric.label}</p>
        <span className="flex shrink-0 items-center gap-1">
          {metric.sample ? <SampleTag /> : null}
          <ConfidenceBadge level={metric.confidence} note={metric.confidenceNote} compact />
        </span>
      </div>
      <div className="-mt-1">
        <SourceStamp provenance={metric.provenance} />
      </div>
      <div className="mt-3 flex items-end justify-between gap-3">
        <div>
          <p className="num text-2xl font-semibold tracking-tight">{metric.value}</p>
          {metric.provenance && metric.delta === 0 ? (
            // A real figure with nothing to compare against: no arrow, no "0.0%".
            <p className="mt-1 text-xs text-muted-foreground">{metric.deltaLabel}</p>
          ) : (
            <p className={`mt-1 flex items-center gap-1 text-xs ${improved ? "text-positive" : "text-risk"}`}>
              <Icon className="h-3.5 w-3.5" />
              <span className="num">{metric.delta > 0 ? "+" : ""}{metric.delta.toFixed(1)}%</span>
              <span className="text-muted-foreground">{metric.deltaLabel}</span>
            </p>
          )}
        </div>
        <Sparkline values={metric.spark} positive={improved} />
      </div>
    </Link>
  );
}
