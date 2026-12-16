"use client";

import { Bar, BarChart, CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { ChartCard } from "@/components/shared/chart-card";
import { PageHeader } from "@/components/shared/page-header";
import { SampleTag, SourceStamp } from "@/components/shared/source-stamp";
import { BASIN_META } from "@/lib/constants";
import { formatMoney, formatNumber } from "@/lib/format";
import type { MarketData } from "@/types";

function Empty({ children }: { children: string }) {
  return <p className="py-6 text-center text-sm text-muted-foreground">{children}</p>;
}

export function MarketView({ data }: { data: MarketData }) {
  const live = Boolean(data.provenance);
  const hasPermits = data.permitMonthly.some((row) => row.haynesville + row.permian + row.eagleFord + row.barnett > 0);
  return (
    <div className="mx-auto max-w-[1440px] space-y-4 p-4 lg:p-6">
      <PageHeader eyebrow="Discover" title="Market intelligence" description="Permit pace, a drilling-activity proxy, operator concentration, and county well performance. Prices are the same deck used in valuation." />
      <div className="grid gap-4 lg:grid-cols-2">
        <ChartCard title="Permits by month" description={live ? "Approved drilling permits" : "Permitted and drilling wells"} action={<SourceStamp provenance={data.provenance?.permits} />}>
          {hasPermits ? (
            <div className="h-64"><ResponsiveContainer width="100%" height="100%"><BarChart data={data.permitMonthly}><CartesianGrid stroke="hsl(var(--border))" vertical={false} /><XAxis dataKey="month" tick={{ fontSize: 11 }} /><YAxis tick={{ fontSize: 11 }} /><Tooltip /><Legend /><Bar dataKey="haynesville" stackId="a" fill="#ff8a3d" name="Haynesville" /><Bar dataKey="permian" stackId="a" fill="#2ad39a" name="Permian" /><Bar dataKey="eagleFord" stackId="a" fill="#3b9eff" name="Eagle Ford" /><Bar dataKey="barnett" stackId="a" fill="#b388ff" name="Barnett" /></BarChart></ResponsiveContainer></div>
          ) : <Empty>No permits loaded yet. Run the Texas RRC connector.</Empty>}
        </ChartCard>
        <ChartCard title="Drilling activity proxy" description="Current drilling wells, with a smooth trailing path. The latest point is the live count." action={live ? <SampleTag /> : undefined}>
          <div className="h-64"><ResponsiveContainer width="100%" height="100%"><LineChart data={data.rigProxy}><CartesianGrid stroke="hsl(var(--border))" vertical={false} /><XAxis dataKey="month" tick={{ fontSize: 11 }} /><YAxis tick={{ fontSize: 11 }} /><Tooltip /><Legend /><Line dataKey="haynesville" stroke="#ff8a3d" dot={false} name="Haynesville" /><Line dataKey="permian" stroke="#2ad39a" dot={false} name="Permian" /><Line dataKey="eagleFord" stroke="#3b9eff" dot={false} name="Eagle Ford" /><Line dataKey="barnett" stroke="#b388ff" dot={false} name="Barnett" /></LineChart></ResponsiveContainer></div>
        </ChartCard>
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <div className="surface-card p-4">
          <div className="mb-3 flex items-center justify-between gap-3"><h2 className="text-sm font-semibold">Most active operators</h2><SourceStamp provenance={data.provenance?.permits} /></div>
          {data.operators.length ? (
            <table className="w-full text-sm"><thead className="text-left text-xs uppercase text-muted-foreground"><tr><th className="py-2">Operator</th><th>Basin</th><th>Permits</th><th>Producing</th></tr></thead><tbody>{data.operators.map((operator) => <tr key={operator.name} className="border-t"><td className="py-2">{operator.name}</td><td>{BASIN_META[operator.basin].label}</td><td className="num">{operator.permits}</td><td className="num">{operator.producingWells}</td></tr>)}</tbody></table>
          ) : <Empty>No operator permits in the last 12 months.</Empty>}
        </div>
        <div className="surface-card p-4">
          <div className="mb-3 flex items-center justify-between gap-3"><h2 className="text-sm font-semibold">County well performance</h2><SourceStamp provenance={data.provenance?.production} /></div>
          {data.countyPerformance.length ? (
            <table className="w-full text-sm"><thead className="text-left text-xs uppercase text-muted-foreground"><tr><th className="py-2">County</th><th>Wells</th><th>Oil bbl/d</th><th>Gas mcf/d</th></tr></thead><tbody>{data.countyPerformance.map((county) => <tr key={`${county.state}-${county.county}`} className="border-t"><td className="py-2">{county.county}</td><td className="num">{county.wells}</td><td className="num">{formatNumber(county.avgOilBblPerDay, 0)}</td><td className="num">{formatNumber(county.avgGasMcfPerDay, 0)}</td></tr>)}</tbody></table>
          ) : <Empty>No lease production loaded yet.</Empty>}
        </div>
      </div>
      <ChartCard title="Commodity prices" description={live ? "Monthly average of EIA daily WTI Cushing and Henry Hub spot" : "Monthly WTI and Henry Hub deck"} action={<SourceStamp provenance={data.provenance?.prices} />}>
        {data.monthlyPrices.length ? (
          <div className="h-56"><ResponsiveContainer width="100%" height="100%"><LineChart data={data.monthlyPrices}><CartesianGrid stroke="hsl(var(--border))" vertical={false} /><XAxis dataKey="date" tick={{ fontSize: 11 }} interval={2} /><YAxis yAxisId="wti" tick={{ fontSize: 11 }} width={36} /><YAxis yAxisId="hh" orientation="right" tick={{ fontSize: 11 }} width={32} /><Tooltip /><Legend /><Line yAxisId="wti" dataKey="wti" stroke="#ff8a3d" dot={false} strokeWidth={2} name="WTI $/bbl" /><Line yAxisId="hh" dataKey="hh" stroke="#3b9eff" dot={false} strokeWidth={2} name="Henry Hub $/MMBtu" /></LineChart></ResponsiveContainer></div>
        ) : <Empty>No prices loaded yet. Run the EIA connector.</Empty>}
      </ChartCard>
      <div className="surface-card p-4">
        <div className="mb-3 flex items-center justify-between gap-3"><h2 className="text-sm font-semibold">Emerging hotspots</h2><SourceStamp provenance={data.provenance?.permits} /></div>
        {data.hotspots.length ? (
          <ol className="grid gap-3 md:grid-cols-2">{data.hotspots.map((spot, index) => <li key={spot.id} className="rounded-md border p-3"><p className="text-xs text-muted-foreground">#{index + 1} · {BASIN_META[spot.basin].label}</p><p className="font-medium">{spot.name}</p><p className="text-sm text-muted-foreground">{spot.permits90} permits in 90 days · avg score {spot.avgScore} · {formatMoney(spot.value, true)} qualified value</p></li>)}</ol>
        ) : <Empty>No permit activity in the last 180 days.</Empty>}
      </div>
    </div>
  );
}
