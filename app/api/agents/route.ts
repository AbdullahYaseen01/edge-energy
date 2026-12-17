import { z } from "zod";
import { route } from "@/server/api/handler";
import { AGENT_CATALOG, getAgentDashboard, setAgentControl } from "@/server/services/agents";

export const dynamic = "force-dynamic";

export const GET = route({ role: "viewer" }, async () => getAgentDashboard());

const body = z.object({
  agent: z.enum(AGENT_CATALOG.map((agent) => agent.id) as [string, ...string[]]),
  action: z.enum(["pause", "resume", "run"]),
});

export const POST = route({ role: "admin" }, async ({ request }) => {
  const { agent, action } = body.parse(await request.json());
  await setAgentControl(agent, action);
  return { ok: true };
});
