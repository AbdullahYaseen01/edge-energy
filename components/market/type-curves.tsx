"use client";

import { useMemo, useState } from "react";
import { CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { ChartCard } from "@/components/shared/chart-card";
import { arpsRate } from "@/lib/engine";

export interface TypeCurveRow { key: string; basin: string; county: string | null; product: "oil" | "gas"; percentile: "P10" | "P50" | "P90"; qi: number; di: number; b: number; samples: number }

const COLORS = { P10: "#2dd4bf", P50: "#ff8a3d", P90: "#fb7185" } as const;
const tick = { fontSize: 11, fill: "hsl(var(--muted-foreground))" };

/** Per-well type curves the engine builds each night from fitted leases, drawn over five years. */
export function TypeCurves({ curves }: { curves: TypeCurveRow[] }) {
  const groups = useMemo(() => [...new Set(curves.map((curve) => `${curve.key}|${curve.product}`))], [curves]);
  const [selected, setSelected] = useState(groups.find((item) => item.endsWith("|oil")) ?? groups[0] ?? "");
  const chosen = curves.filter((curve) => `${curve.key}|${curve.product}` === selected);
  const unit = chosen[0]?.product === "gas" ? "mcf/d" : "bbl/d";
  const data = Array.from({ length: 61 }, (_, month) => {
    const row: Record<string, number> = { month };
    chosen.forEach((curve) => { row[curve.percentile] = Math.round(arpsRate({ qi: curve.qi, di: curve.di, b: curve.b, dmin: 0.06 }, month / 12) * 10) / 10; });
    return row;
  });
  const label = (group: string) => {
    const [key, product] = group.split("|");
    const curve = curves.find((item) => item.key === key);
    return `${curve?.county ? `${curve.county} County` : `${curve?.basin ?? key} basin`} · ${product}`;
  };
  if (!groups.length) return null;
  return (
    <ChartCard
      title="Type curves (per producing well)"
      description={`Expected daily rate per well, from ${chosen[0]?.samples ?? 0} fitted leases. P10 is a strong well, P50 typical, P90 weak. Leases with short histories borrow these curves.`}
      action={
        <select className="h-8 max-w-[220px] rounded-md border bg-card px-2 text-xs" value={selected} onChange={(event) => setSelected(event.target.value)} aria-label="Type curve">
          {groups.map((group) => <option key={group} value={group}>{label(group)}</option>)}
        </select>
      }
    >
      <div className="h-64">
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={data}>
            <CartesianGrid stroke="hsl(var(--border))" vertical={false} />
            <XAxis dataKey="month" tick={tick} interval={11} tickFormatter={(month: number) => `Y${month / 12}`} />
            <YAxis tick={tick} />
            <Tooltip labelFormatter={(month) => `Month ${month}`} formatter={(value) => `${value} ${unit}`} contentStyle={{ background: "hsl(var(--card))", border: "1px solid hsl(var(--border))", fontSize: 12 }} />
            <Legend wrapperStyle={{ fontSize: 12 }} />
            {(["P10", "P50", "P90"] as const).map((p) => <Line key={p} dataKey={p} stroke={COLORS[p]} dot={false} strokeWidth={p === "P50" ? 2 : 1.5} />)}
          </LineChart>
        </ResponsiveContainer>
      </div>
    </ChartCard>
  );
}
