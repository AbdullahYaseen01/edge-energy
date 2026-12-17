import { z } from "zod";
import { getSession, HttpError } from "@/server/auth";
import { route } from "@/server/api/handler";
import { decideReview, listReviews } from "@/server/services/agents";

export const dynamic = "force-dynamic";

export const GET = route({ role: "analyst" }, async () => listReviews());

const body = z.object({
  id: z.string().uuid(),
  decision: z.enum(["approve", "reject", "edit"]),
  edits: z.record(z.string(), z.string().max(2000)).optional(),
});

export const POST = route({ role: "analyst" }, async ({ request }) => {
  const input = body.parse(await request.json());
  const session = await getSession();
  try {
    await decideReview(input.id, { decision: input.decision, edits: input.edits, userId: session?.userId ?? null });
  } catch (error) {
    if (error instanceof Error && error.message.startsWith("This item")) throw new HttpError(409, error.message);
    throw error;
  }
  return { ok: true };
});
