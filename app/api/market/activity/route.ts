import { route } from "@/server/api/handler";
import { marketQuery } from "@/server/api/schemas";
import { getMarketActivity } from "@/server/services/market";

export const dynamic = "force-dynamic";

export const GET = route({ query: marketQuery, cache: 300 }, ({ query }) => getMarketActivity(query.basin, query.weeks));
