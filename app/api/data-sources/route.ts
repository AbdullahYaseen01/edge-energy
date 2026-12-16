import { route } from "@/server/api/handler";
import { listDataSources } from "@/server/services/sources";

export const dynamic = "force-dynamic";

export const GET = route({ cache: 30 }, async () => ({ items: await listDataSources(), asOf: new Date().toISOString() }));
