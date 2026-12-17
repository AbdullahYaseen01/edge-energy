import { z } from "zod";
import { HttpError } from "@/server/auth";
import { route } from "@/server/api/handler";
import { getDocument } from "@/server/services/agents";

export const dynamic = "force-dynamic";

export const GET = route({ role: "analyst" }, async ({ params }) => {
  const id = z.string().uuid().safeParse(params.id);
  const document = id.success ? await getDocument(id.data) : null;
  if (!document) throw new HttpError(404, "not found");
  return document;
});
