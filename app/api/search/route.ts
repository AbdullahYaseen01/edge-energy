import { searchGlobal } from "@/lib/data";
import { getSession, roleAllows } from "@/server/auth";
import { errorResponse } from "@/server/api/handler";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const query = (new URL(request.url).searchParams.get("q") ?? "").slice(0, 100);
    const session = await getSession();
    const results = await searchGlobal(query, { owners: Boolean(session && roleAllows(session.role, "analyst")) });
    return Response.json(results);
  } catch (error) {
    return errorResponse(error);
  }
}
