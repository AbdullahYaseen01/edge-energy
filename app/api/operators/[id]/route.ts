import { z } from "zod";
import { HttpError } from "@/server/auth";
import { route } from "@/server/api/handler";
import { getOperator } from "@/server/services/catalog";

export const dynamic = "force-dynamic";

export const GET = route({ cache: 300 }, async ({ params }) => {
  const operator = await getOperator(z.string().uuid().parse(params.id));
  if (!operator) throw new HttpError(404, "operator not found");
  return operator;
});
