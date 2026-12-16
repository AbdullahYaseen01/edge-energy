import { route } from "@/server/api/handler";
import { paged, wellRow, wellsQuery } from "@/server/api/schemas";
import { listWells } from "@/server/services/wells";

export const dynamic = "force-dynamic";

export const GET = route({ query: wellsQuery, output: paged(wellRow), cache: 60 }, ({ query }) => listWells(query));
