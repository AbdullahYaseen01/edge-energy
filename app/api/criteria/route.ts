import { revalidatePath } from "next/cache";
import { z } from "zod";
import { SCORE_COMPONENTS } from "@/lib/engine";
import { route } from "@/server/api/handler";
import { getSession, HttpError } from "@/server/auth";
import { loadCriteria, saveCriteriaAndRescore } from "@/server/services/opportunities";

export const dynamic = "force-dynamic";

export const GET = route({ role: "viewer" }, async () => loadCriteria());

const criteria = z.object({
  weights: z.object(Object.fromEntries(SCORE_COMPONENTS.map((name) => [name, z.number().min(0).max(100)])) as Record<(typeof SCORE_COMPONENTS)[number], z.ZodNumber>),
  basins: z.array(z.string()).max(10),
  counties: z.array(z.string()).max(200),
  asset_types: z.array(z.string()).max(10),
  min_value: z.number().min(0),
  max_value: z.number().min(0),
  min_irr: z.number().min(0).max(1),
  max_payout_months: z.number().min(1).max(600),
  max_evidence_age_days: z.number().min(30).max(3650),
  qualified_score: z.number().min(0).max(100),
  watchlist_score: z.number().min(0).max(100),
  required_signals: z.array(z.string()).max(20),
});

const body = z.object({ criteria, dryRun: z.boolean().default(false) });

/** Preview (dryRun) is open to analysts; saving a new version and rescoring the book needs an admin. */
export const POST = route({ role: "analyst" }, async ({ request }) => {
  const input = body.parse(await request.json());
  const session = await getSession();
  if (!input.dryRun && session?.role !== "admin") throw new HttpError(403, "Only an admin can save criteria.");
  const result = await saveCriteriaAndRescore(input.criteria, session?.userId ?? null, input.dryRun);
  if (!input.dryRun) ["/", "/opportunities", "/criteria", "/map"].forEach((path) => revalidatePath(path));
  return result;
});
