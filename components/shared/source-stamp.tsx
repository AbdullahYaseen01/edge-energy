"use client";

import { Database } from "lucide-react";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { formatRelativeTime } from "@/lib/format";
import type { Provenance } from "@/types";

/** "Updated 3h ago" with the source in a tooltip. Renders nothing for mock data (no provenance). */
export function SourceStamp({ provenance }: { provenance?: Provenance }) {
  if (!provenance) return null;
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button type="button" suppressHydrationWarning className="inline-flex shrink-0 items-center gap-1 text-[11px] text-muted-foreground hover:text-foreground">
          <Database className="h-3 w-3" />
          {/* Real sync times: measure from now, not the sample book's fixed date. */}
          {provenance.asOf ? `Updated ${formatRelativeTime(provenance.asOf, Date.now())}` : "Not synced yet"}
        </button>
      </TooltipTrigger>
      <TooltipContent>
        <p className="font-medium">{provenance.source}</p>
        <p className="mt-1 text-muted-foreground">{provenance.asOf ? `Last successful sync ${new Date(provenance.asOf).toLocaleString("en-US")}.` : "No successful ingestion run yet."}</p>
        {provenance.note ? <p className="mt-1 text-muted-foreground">{provenance.note}</p> : null}
      </TooltipContent>
    </Tooltip>
  );
}

export function SampleTag() {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span className="inline-flex items-center rounded-full border border-border bg-muted px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">Sample</span>
      </TooltipTrigger>
      <TooltipContent>Sample value. No real source is connected for this figure yet.</TooltipContent>
    </Tooltip>
  );
}
