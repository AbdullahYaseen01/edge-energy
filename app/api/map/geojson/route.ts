import { route } from "@/server/api/handler";
import { geojsonQuery } from "@/server/api/schemas";
import { layerGeoJson } from "@/server/services/map";

export const dynamic = "force-dynamic";

export const GET = route({ query: geojsonQuery, cache: 120 }, ({ query }) => layerGeoJson(query.layer, query.bbox, query.days, query.limit));
