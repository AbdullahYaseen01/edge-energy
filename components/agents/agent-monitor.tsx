"use client";

import { useState } from "react";
import { Line, LineChart, ResponsiveContainer } from "recharts";
import { toast } from "sonner";
import { PageHeader } from "@/components/shared/page-header";
import { StatusPill } from "@/components/shared/indicators";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { formatRelativeTime } from "@/lib/format";
import type { AgentInfo, AgentLogLine } from "@/types";

export function AgentMonitor({ agents }: { agents: AgentInfo[] }) {
  const [rows, setRows] = useState(agents);
  const [logs, setLogs] = useState<AgentInfo | null>(null);

  function patch(id: string, status: AgentInfo["status"]) {
    setRows((current) => current.map((agent) => (agent.id === id ? { ...agent, status, lastRun: new Date().toISOString() } : agent)));
  }

  return (
    <div className="mx-auto max-w-[1440px] p-4 lg:p-6">
      <PageHeader eyebrow="System" title="AI agents" description="Research agents can be paused or run. None of them contact an owner." />
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        {rows.map((agent) => (
          <article key={agent.id} className="surface-card flex flex-col gap-3 p-4">
            <div className="flex items-start justify-between gap-2">
              <h2 className="font-semibold">{agent.name}</h2>
              <StatusPill tone={agent.status === "running" ? "positive" : agent.status === "error" ? "risk" : "pending"}>{agent.status}</StatusPill>
            </div>
            <p className="text-sm text-muted-foreground">{agent.mandate}</p>
            <dl className="grid grid-cols-2 gap-2 text-xs">
              <div><dt className="text-muted-foreground">Last run</dt><dd>{formatRelativeTime(agent.lastRun)}</dd></div>
              <div><dt className="text-muted-foreground">Records</dt><dd className="num">{agent.recordsProcessed.toLocaleString("en-US")}</dd></div>
              <div><dt className="text-muted-foreground">Success</dt><dd className="num">{(agent.successRate * 100).toFixed(1)}%</dd></div>
              <div><dt className="text-muted-foreground">Cadence</dt><dd>{agent.cadence}</dd></div>
            </dl>
            <div className="h-14">
              <ResponsiveContainer width="100%" height="100%"><LineChart data={agent.history}><Line dataKey="successRate" stroke={agent.status === "error" ? "#fb7185" : "#2dd4bf"} dot={false} strokeWidth={2} /></LineChart></ResponsiveContainer>
            </div>
            <div className="flex gap-2">
              <Button size="sm" variant="outline" onClick={() => patch(agent.id, agent.status === "idle" ? "running" : "idle")}>{agent.status === "idle" ? "Resume" : "Pause"}</Button>
              <Button size="sm" onClick={() => { const line: AgentLogLine = { at: new Date().toISOString(), level: "info", message: "Manual run finished. No owner was contacted." }; setRows((current) => current.map((item) => item.id === agent.id ? { ...item, status: "running", logs: [line, ...item.logs] } : item)); toast.success(`${agent.name} ran`); }}>Run now</Button>
              <Button size="sm" variant="ghost" onClick={() => setLogs(agent)}>Logs</Button>
            </div>
          </article>
        ))}
      </div>
      <Sheet open={Boolean(logs)} onOpenChange={(open) => { if (!open) setLogs(null); }}>
        <SheetContent>
          <SheetHeader><SheetTitle>{logs?.name} logs</SheetTitle></SheetHeader>
          <ul className="space-y-3 text-sm">{logs?.logs.map((line, index) => <li key={`${line.at}-${index}`}><p className="text-xs uppercase text-muted-foreground">{line.level} · {formatRelativeTime(line.at)}</p><p>{line.message}</p></li>)}</ul>
        </SheetContent>
      </Sheet>
    </div>
  );
}
