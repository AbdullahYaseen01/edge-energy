import "server-only";

import { drizzle, type PostgresJsDatabase } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { readEnv } from "@/server/env";
import * as schema from "./schema";

export type Db = PostgresJsDatabase<typeof schema>;

const globalForDb = globalThis as unknown as { edgeDb?: Db };

/** One pooled connection per server process. Supabase's transaction pooler needs prepare: false. */
export function getDb(): Db {
  if (globalForDb.edgeDb) return globalForDb.edgeDb;
  const url = readEnv().DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is not set");
  const client = postgres(url, { max: 5, prepare: false, idle_timeout: 20 });
  globalForDb.edgeDb = drizzle(client, { schema });
  return globalForDb.edgeDb;
}
