import { HttpError } from "@/server/auth";
import { route } from "@/server/api/handler";
import { apiNumberParam } from "@/server/api/schemas";
import { getWellDetail } from "@/server/services/wells";

export const dynamic = "force-dynamic";

export const GET = route({ cache: 60 }, async ({ params }) => {
  const detail = await getWellDetail(apiNumberParam.parse(params.api));
  if (!detail) throw new HttpError(404, "well not found");
  return detail;
});
