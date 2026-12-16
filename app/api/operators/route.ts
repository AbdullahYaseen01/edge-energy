import { route } from "@/server/api/handler";
import { operatorsQuery } from "@/server/api/schemas";
import { listOperators } from "@/server/services/catalog";

export const dynamic = "force-dynamic";

export const GET = route({ query: operatorsQuery, cache: 300 }, ({ query }) => listOperators(query));
