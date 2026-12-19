import { z } from "zod";
import { route } from "@/server/api/handler";
import { getSession } from "@/server/auth";
import { listScenarios, saveScenario } from "@/server/services/opportunities";

export const dynamic = "force-dynamic";

export const GET = route({ role: "viewer", query: z.object({ opportunity: z.string().uuid() }) }, async ({ query }) => listScenarios(query.opportunity));

const body = z.object({
  opportunityId: z.string().uuid(),
  name: z.string().trim().min(1).max(80),
  inputs: z.record(z.string(), z.number().finite()),
  outputs: z.record(z.string(), z.number().finite().nullable()),
});

export const POST = route({ role: "analyst" }, async ({ request }) => {
  const input = body.parse(await request.json());
  const session = await getSession();
  await saveScenario(input.opportunityId, input.name, input.inputs, input.outputs, session?.userId ?? null);
  return listScenarios(input.opportunityId);
});
