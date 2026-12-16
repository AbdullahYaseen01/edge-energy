import { z } from "zod";

const flag = z
  .enum(["true", "false", "1", "0"])
  .optional()
  .transform((value) => value === "true" || value === "1");

const schema = z.object({
  DATABASE_URL: z.string().url().optional(),
  NEXT_PUBLIC_SUPABASE_URL: z.string().url().optional(),
  NEXT_PUBLIC_SUPABASE_ANON_KEY: z.string().min(1).optional(),
  USE_MOCK_DATA: flag,
  USE_MOCK_OPPORTUNITIES: z
    .enum(["true", "false", "1", "0"])
    .optional()
    .transform((value) => value !== "false" && value !== "0"),
});

export type ServerEnv = z.infer<typeof schema>;

export function readEnv(source: Record<string, string | undefined> = process.env): ServerEnv {
  const cleaned: Record<string, string | undefined> = Object.fromEntries(Object.entries(source).map(([key, value]) => [key, value === "" ? undefined : value]));
  // The Vercel Supabase integration names the pooled URL POSTGRES_URL.
  cleaned.DATABASE_URL ??= cleaned.POSTGRES_URL;
  return schema.parse(cleaned);
}

/** Real data is on when a database is configured and USE_MOCK_DATA is not set. */
export function realDataEnabled(env = readEnv()) {
  return Boolean(env.DATABASE_URL) && !env.USE_MOCK_DATA;
}

export function authEnabled(env = readEnv()) {
  return Boolean(env.NEXT_PUBLIC_SUPABASE_URL && env.NEXT_PUBLIC_SUPABASE_ANON_KEY);
}
