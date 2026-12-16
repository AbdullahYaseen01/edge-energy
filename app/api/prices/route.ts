import { route } from "@/server/api/handler";
import { pricesQuery } from "@/server/api/schemas";
import { listPrices } from "@/server/services/catalog";

export const dynamic = "force-dynamic";

export const GET = route({ query: pricesQuery, cache: 900 }, ({ query }) => listPrices(query));
