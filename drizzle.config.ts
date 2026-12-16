import { defineConfig } from "drizzle-kit";

export default defineConfig({
  schema: "./server/db/schema.ts",
  out: "./drizzle",
  dialect: "postgresql",
  // Migrations need a session connection, not the transaction pooler.
  dbCredentials: {
    url: process.env.DATABASE_URL_DIRECT ?? process.env.POSTGRES_URL_NON_POOLING ?? process.env.DATABASE_URL ?? "postgres://localhost:5432/edge",
  },
  extensionsFilters: ["postgis"],
  strict: true,
});
