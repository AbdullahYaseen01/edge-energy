import { searchGlobal } from "@/lib/data";

export async function GET(request: Request) {
  const query = new URL(request.url).searchParams.get("q") ?? "";
  const results = await searchGlobal(query);
  return Response.json(results);
}
