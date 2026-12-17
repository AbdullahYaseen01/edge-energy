import { AgentMonitor } from "@/components/agents/agent-monitor";
import { getAgents } from "@/lib/data";

export const metadata = { title: "AI Agents" };
export const dynamic = "force-dynamic";

export default async function Page() {
  const { agents, dashboard } = await getAgents();
  return <AgentMonitor agents={agents} dashboard={dashboard} />;
}
