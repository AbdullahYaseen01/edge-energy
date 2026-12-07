"use client";

import { Info } from "lucide-react";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import type { Confidence, ConfidenceLevel } from "@/types";

const label: Record<ConfidenceLevel, string> = { high: "High", medium: "Medium", low: "Low" };

export function ConfidenceBadge({ level, note, sources, compact = false }: { level: ConfidenceLevel; note?: string; sources?: Confidence["sources"]; compact?: boolean }) {
  const tone = level === "high" ? "text-positive border-positive/30 bg-positive/10" : level === "medium" ? "text-pending border-pending/30 bg-pending/10" : "text-risk border-risk/30 bg-risk/10";
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button type="button" className={`inline-flex items-center gap-1 rounded-full border px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide ${tone}`} aria-label={`Confidence ${label[level]}`}>
          {label[level]}
          <Info className="h-3 w-3" />
        </button>
      </TooltipTrigger>
      <TooltipContent>
        <p className="font-medium">Every number is traceable</p>
        {note ? <p className="mt-1 text-muted-foreground">{note}</p> : null}
        {!compact && sources && sources.length > 0 ? (
          <ul className="mt-2 space-y-1">
            {sources.map((source) => (
              <li key={source.name}>
                <span className="font-medium">{source.name}.</span> {source.detail}
              </li>
            ))}
          </ul>
        ) : null}
      </TooltipContent>
    </Tooltip>
  );
}
