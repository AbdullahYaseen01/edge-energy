"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Line, LineChart, ResponsiveContainer } from "recharts";
import { toast } from "sonner";
import { PageHeader } from "@/components/shared/page-header";
import { StatusPill } from "@/components/shared/indicators";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { formatRelativeTime } from "@/lib/format";
import type { AgentInfo, AgentLogLine } from "@/types";

export interface AgentDashboardSummary {
  queue: Record<string, number>;
  spendToday: number;
  spendMonth: number;
  documentsToday: number;
  openReviews: number;
  llmConfigured: boolean;
}

export function AgentMonitor({ agents, dashboard = null }: { agents: AgentInfo[]; dashboard?: AgentDashboardSummary | null }) {
  const router = useRouter();
  const live = Boolean(dashboard);
  const [rows, setRows] = useState(agents);
  const [logs, setLogs] = useState<AgentInfo | null>(null);
  useEffect(() => setRows(agents), [agents]);

  function patch(id: string, status: AgentInfo["status"]) {
    setRows((current) => current.map((agent) => (agent.id === id ? { ...agent, status, lastRun: new Date().toISOString() } : agent)));
  }

  async function control(agent: AgentInfo, action: "pause" | "resume" | "run") {
    const response = await fetch("/api/agents", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ agent: agent.id, action }) });
    if (!response.ok) {
      toast.error(response.status === 403 ? "Only an admin can control agents." : "The request failed.");
      return;
    }
    toast.success(action === "run" ? `${agent.name}: queued work will retry now` : `${agent.name} ${action === "pause" ? "paused" : "resumed"}`);
    router.refresh();
  }

  const relative = (iso: string) => (live ? (Date.parse(iso) === 0 ? "Never" : formatRelativeTime(iso, Date.now())) : formatRelativeTime(iso));

  return (
    <div className="mx-auto max-w-[1440px] p-4 lg:p-6">
      <PageHeader eyebrow="System" title="AI agents" description="Research agents can be paused or run. None of them contact an owner." />
      {dashboard ? (
        <div className="mb-4 space-y-3">
          {dashboard.llmConfigured ? null : (
            <p className="rounded-md border border-pending/40 bg-pending/10 p-3 text-sm">
              Claude is not connected yet. Uploads are stored and queued, and they process once ANTHROPIC_API_KEY is set for the worker.
            </p>
          )}
          <dl className="grid grid-cols-2 gap-3 text-sm md:grid-cols-5">
            <Stat label="Queued jobs" value={String((dashboard.queue.queued ?? 0) + (dashboard.queue.running ?? 0))} />
            <Stat label="Failed jobs" value={String(dashboard.queue.dead ?? 0)} />
            <Stat label="Documents (24h)" value={String(dashboard.documentsToday)} />
            <Stat label="Claude spend today / month" value={`$${dashboard.spendToday.toFixed(2)} / $${dashboard.spendMonth.toFixed(2)}`} />
            <Stat label="Open reviews" value={String(dashboard.openReviews)} href="/review" />
          </dl>
        </div>
      ) : null}
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        {rows.map((agent) => (
          <article key={agent.id} className="surface-card flex flex-col gap-3 p-4">
            <div className="flex items-start justify-between gap-2">
              <h2 className="font-semibold">{agent.name}</h2>
              <StatusPill tone={agent.status === "running" ? "positive" : agent.status === "error" ? "risk" : "pending"}>{agent.status}</StatusPill>
            </div>
            <p className="text-sm text-muted-foreground">{agent.mandate}</p>
            <dl className="grid grid-cols-2 gap-2 text-xs">
              <div><dt className="text-muted-foreground">Last run</dt><dd>{relative(agent.lastRun)}</dd></div>
              <div><dt className="text-muted-foreground">Records</dt><dd className="num">{agent.recordsProcessed.toLocaleString("en-US")}</dd></div>
              <div><dt className="text-muted-foreground">Success</dt><dd className="num">{(agent.successRate * 100).toFixed(1)}%</dd></div>
              <div><dt className="text-muted-foreground">Cadence</dt><dd>{agent.cadence}</dd></div>
            </dl>
            <div className="h-14">
              <ResponsiveContainer width="100%" height="100%"><LineChart data={agent.history}><Line dataKey="successRate" stroke={agent.status === "error" ? "#fb7185" : "#2dd4bf"} dot={false} strokeWidth={2} /></LineChart></ResponsiveContainer>
            </div>
            {live ? (
              <div className="flex gap-2">
                <Button size="sm" variant="outline" onClick={() => control(agent, agent.cadence === "Paused" ? "resume" : "pause")}>{agent.cadence === "Paused" ? "Resume" : "Pause"}</Button>
                <Button size="sm" onClick={() => control(agent, "run")}>Run now</Button>
                <Button size="sm" variant="ghost" onClick={() => setLogs(agent)}>Logs</Button>
              </div>
            ) : (
            <div className="flex gap-2">
              <Button size="sm" variant="outline" onClick={() => patch(agent.id, agent.status === "idle" ? "running" : "idle")}>{agent.status === "idle" ? "Resume" : "Pause"}</Button>
              <Button size="sm" onClick={() => { const line: AgentLogLine = { at: new Date().toISOString(), level: "info", message: "Manual run finished. No owner was contacted." }; setRows((current) => current.map((item) => item.id === agent.id ? { ...item, status: "running", logs: [line, ...item.logs] } : item)); toast.success(`${agent.name} ran`); }}>Run now</Button>
              <Button size="sm" variant="ghost" onClick={() => setLogs(agent)}>Logs</Button>
            </div>
            )}
          </article>
        ))}
      </div>
      <Sheet open={Boolean(logs)} onOpenChange={(open) => { if (!open) setLogs(null); }}>
        <SheetContent>
          <SheetHeader><SheetTitle>{logs?.name} logs</SheetTitle></SheetHeader>
          <ul className="space-y-3 text-sm">{logs?.logs.map((line, index) => <li key={`${line.at}-${index}`}><p className="text-xs uppercase text-muted-foreground">{line.level} · {relative(line.at)}</p><p>{line.message}</p></li>)}</ul>
          {logs && logs.logs.length === 0 ? <p className="text-sm text-muted-foreground">No runs yet.</p> : null}
        </SheetContent>
      </Sheet>
    </div>
  );
}

function Stat({ label, value, href }: { label: string; value: string; href?: string }) {
  const body = (
    <>
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="num text-lg font-semibold">{value}</dd>
    </>
  );
  return <div className="surface-card p-3">{href ? <Link href={href}>{body}</Link> : body}</div>;
}
