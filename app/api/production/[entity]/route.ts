import { z } from "zod";
import { route } from "@/server/api/handler";
import { productionParams, productionPoint } from "@/server/api/schemas";
import { getProduction } from "@/server/services/wells";

export const dynamic = "force-dynamic";

export const GET = route({ output: z.object({ entity: z.string(), months: z.array(productionPoint) }), cache: 3600 }, async ({ params }) => {
  const { entity } = productionParams.parse({ entity: decodeURIComponent(params.entity ?? "") });
  return { entity, months: await getProduction(entity) };
});
