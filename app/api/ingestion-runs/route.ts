import { route } from "@/server/api/handler";
import { runsQuery } from "@/server/api/schemas";
import { listIngestionRuns } from "@/server/services/catalog";

export const dynamic = "force-dynamic";

export const GET = route({ query: runsQuery, cache: 30 }, async ({ query }) => ({
  items: await listIngestionRuns(query.source, query.page, query.pageSize),
  page: query.page,
  pageSize: query.pageSize,
}));
