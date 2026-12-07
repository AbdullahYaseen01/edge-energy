"use client";

import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { downloadCsv } from "@/lib/csv";
import type { DailyBrief } from "@/types";

export function ReportActions({ brief }: { brief: DailyBrief }) {
  return (
    <div className="no-print flex gap-2">
      <Button onClick={() => window.print()}>Export PDF</Button>
      <Button variant="outline" onClick={() => { downloadCsv("edge-daily-brief.csv", brief.top.map((item) => ({ asset: item.assetId, county: item.county, score: item.score, value: Math.round(item.estimatedValue), irr: (item.irr * 100).toFixed(1) }))); toast.success("CSV downloaded"); }}>Export CSV</Button>
    </div>
  );
}
