import { route } from "@/server/api/handler";
import { paged, permitRow, permitsQuery } from "@/server/api/schemas";
import { listPermits } from "@/server/services/catalog";

export const dynamic = "force-dynamic";

export const GET = route({ query: permitsQuery, output: paged(permitRow), cache: 60 }, ({ query }) => listPermits(query));
