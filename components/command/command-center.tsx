"use client";

import { motion } from "framer-motion";
import dynamic from "next/dynamic";
import Link from "next/link";
import { Area, AreaChart, CartesianGrid, Cell, Line, LineChart, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { ChartCard } from "@/components/shared/chart-card";
import { ConfidenceBadge } from "@/components/shared/confidence-badge";
import { KpiCard } from "@/components/shared/kpi-card";
import { SourceStamp } from "@/components/shared/source-stamp";
import { ScoreRing } from "@/components/shared/indicators";
import { PageHelp } from "@/components/shared/page-help";
import { ASSET_TYPE_META, BASIN_META } from "@/lib/constants";
import { formatMoney, formatPct, formatRelativeTime, formatShortPlace } from "@/lib/format";
import type { CommandCenterData } from "@/types";

const HotspotMap = dynamic(() => import("@/components/maps/hotspot-map"), {
  ssr: false,
  loading: () => <div className="skeleton h-[360px] rounded-lg" />,
});

const COLORS = ["#ff7a4d", "#2ee6c7", "#38bdf8", "#c084fc", "#fb7185"];

export function CommandCenter({ data }: { data: CommandCenterData }) {
  return (
    <div className="mx-auto flex max-w-[1600px] flex-col gap-5 p-4 lg:p-6">
      <motion.section className="hero-stage p-5 sm:p-7" initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.45 }}>
        <img src="/art/basin-dawn.jpg" alt="" />
        <div className="hero-shade" />
        <div className="relative max-w-2xl">
          <p className="text-[11px] font-medium uppercase tracking-[0.18em] text-[#b8fff3]">Welcome back, Nathan</p>
          <h1 className="mt-1 text-3xl font-semibold tracking-tight sm:text-4xl">Command Center</h1>
          <p className="mt-2 text-sm text-white/80">
            AI found {data.newQualified24h} new qualified {data.newQualified24h === 1 ? "opportunity" : "opportunities"} in the last 24 hours. They are already counted in Qualified opportunities below. Review them before approving outreach.
          </p>
          <Link href="/opportunities" className="mt-4 inline-flex h-9 items-center rounded-md bg-brand px-3 text-sm font-semibold text-brand-ink">Review new targets</Link>
        </div>
      </motion.section>
      <div className="-mt-3"><PageHelp /></div>

      <section className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4 2xl:grid-cols-7" aria-label="Key metrics">
        {data.kpis.map((metric, index) => (
          <motion.div key={metric.id} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.05 * index, duration: 0.35 }}>
            <KpiCard metric={metric} />
          </motion.div>
        ))}
      </section>

      <section className="grid gap-4 xl:grid-cols-5">
        <ChartCard className="xl:col-span-3" title="Opportunity hotspots" description="Open targets sized by score. The full map adds wells, permits, and laterals.">
          <HotspotMap points={data.hotspots} />
        </ChartCard>
        <div className="surface-card xl:col-span-2">
          <div className="flex items-center justify-between px-4 pt-4">
            <div><h2 className="text-sm font-semibold">Top 10 opportunities</h2><p className="text-[11px] text-muted-foreground">Ring = score out of 99 (70+ qualifies) · value · IRR · confidence</p></div>
            <Link href="/opportunities" className="text-xs text-muted-foreground hover:text-foreground">View all</Link>
          </div>
          <ol className="divide-y divide-border">
            {data.topOpportunities.map((opportunity) => (
              <li key={opportunity.id}>
                <Link href={`/assets/${opportunity.id}`} className="flex items-center gap-3 px-4 py-2.5 hover:bg-muted/60">
                  <ScoreRing score={opportunity.score} size={36} />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium">{opportunity.assetId}</p>
                    <p className="truncate text-xs text-muted-foreground">{formatShortPlace(opportunity.county, opportunity.countyKind)} · {ASSET_TYPE_META[opportunity.assetType].short}</p>
                  </div>
                  <div className="text-right">
                    <p className="num text-sm">{formatMoney(opportunity.estimatedValue, true)}</p>
                    <p className="num text-xs text-positive">{formatPct(opportunity.irr)}</p>
                  </div>
                  <ConfidenceBadge level={opportunity.confidence.level} sources={opportunity.confidence.sources} compact />
                </Link>
              </li>
            ))}
          </ol>
        </div>
      </section>

      <section className="grid gap-4 lg:grid-cols-3">
        <ChartCard title={data.compositionTitle} description="Open qualified book">
          <div className="h-56">
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie data={data.composition} dataKey="value" nameKey="label" innerRadius={52} outerRadius={78} paddingAngle={2}>
                  {data.composition.map((entry, index) => <Cell key={entry.label} fill={COLORS[index % COLORS.length]} />)}
                </Pie>
                <Tooltip formatter={(value) => formatMoney(Number(value), true)} />
              </PieChart>
            </ResponsiveContainer>
          </div>
        </ChartCard>
        <ChartCard title="New permits per week" description={data.provenance?.permits ? "Approved drilling permits" : "Permitted and drilling wells"} action={<SourceStamp provenance={data.provenance?.permits} />}>
          <div className="h-56">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={data.permitSeries}>
                <CartesianGrid stroke="hsl(var(--border))" vertical={false} />
                <XAxis dataKey="week" tick={{ fontSize: 11, fill: "hsl(var(--muted-foreground))" }} interval={3} />
                <YAxis tick={{ fontSize: 11, fill: "hsl(var(--muted-foreground))" }} width={28} />
                <Tooltip />
                <Area type="monotone" dataKey="haynesville" stackId="1" stroke="#ff8a3d" fill="#ff8a3d" fillOpacity={0.35} name="Haynesville" />
                <Area type="monotone" dataKey="permian" stackId="1" stroke="#2ad39a" fill="#2ad39a" fillOpacity={0.3} name="Permian" />
                <Area type="monotone" dataKey="eagleFord" stackId="1" stroke="#3b9eff" fill="#3b9eff" fillOpacity={0.3} name="Eagle Ford" />
                <Area type="monotone" dataKey="barnett" stackId="1" stroke="#b388ff" fill="#b388ff" fillOpacity={0.3} name="Barnett" />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </ChartCard>
        <ChartCard title="Pipeline funnel" description="Deals that have reached each stage">
          <div className="space-y-2">
            {data.funnel.map((step) => {
              const max = Math.max(...data.funnel.map((item) => item.count), 1);
              return (
                <div key={step.stage}>
                  <div className="mb-1 flex justify-between text-xs"><span>{step.stage}</span><span className="num">{step.count}</span></div>
                  <div className="h-2 rounded-full bg-muted"><div className="h-2 rounded-full bg-brand" style={{ width: `${(step.count / max) * 100}%` }} /></div>
                </div>
              );
            })}
          </div>
        </ChartCard>
      </section>

      <section className="grid gap-4 lg:grid-cols-5">
        <ChartCard className="lg:col-span-3" title="Commodity strip" description={data.provenance?.prices ? "EIA WTI Cushing and Henry Hub spot, last 30 trading days. Valuation uses $74.20 / $3.18." : "Indicative WTI and Henry Hub, last 30 days. Valuation uses $74.20 / $3.18."} action={<SourceStamp provenance={data.provenance?.prices} />}>
          <div className="h-56">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={data.prices}>
                <CartesianGrid stroke="hsl(var(--border))" vertical={false} />
                <XAxis dataKey="date" tick={{ fontSize: 11, fill: "hsl(var(--muted-foreground))" }} interval={6} />
                <YAxis yAxisId="wti" tick={{ fontSize: 11, fill: "hsl(var(--muted-foreground))" }} width={36} />
                <YAxis yAxisId="hh" orientation="right" tick={{ fontSize: 11, fill: "hsl(var(--muted-foreground))" }} width={32} />
                <Tooltip />
                <Line yAxisId="wti" type="monotone" dataKey="wti" stroke="#ff8a3d" dot={false} strokeWidth={2} name="WTI" />
                <Line yAxisId="hh" type="monotone" dataKey="hh" stroke="#3b9eff" dot={false} strokeWidth={2} name="Henry Hub" />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </ChartCard>
        <div className="surface-card p-4 lg:col-span-2">
          <h2 className="text-sm font-semibold">AI agent activity</h2>
          <ol className="mt-3 space-y-3">
            {data.activity.map((event) => (
              <li key={event.id} className="border-l-2 border-primary/50 pl-3">
                <p className="text-sm font-medium">{event.title}</p>
                <p className="text-xs text-muted-foreground">{event.detail}</p>
                <p className="mt-1 text-[11px] text-muted-foreground">{event.agent} · {formatRelativeTime(event.at)}{event.basin ? ` · ${BASIN_META[event.basin].label}` : ""}</p>
              </li>
            ))}
          </ol>
        </div>
      </section>
    </div>
  );
}
