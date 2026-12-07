import { AgentMonitor } from "@/components/agents/agent-monitor";
import { getAgents } from "@/lib/data";

export const metadata = { title: "AI Agents" };

export default async function Page() {
  return <AgentMonitor agents={await getAgents()} />;
}
