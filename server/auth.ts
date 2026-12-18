import "server-only";

import { and, eq } from "drizzle-orm";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getDb } from "@/server/db/client";
import { memberships } from "@/server/db/schema";
import { authEnabled, realDataEnabled } from "@/server/env";

export type Role = "admin" | "analyst" | "viewer";

const RANK: Record<Role, number> = { viewer: 1, analyst: 2, admin: 3 };

export function roleAllows(role: Role, needed: Role) {
  return RANK[role] >= RANK[needed];
}

export interface Session {
  userId: string | null;
  email: string | null;
  role: Role;
}

export const DEFAULT_ORG_ID = "00000000-0000-0000-0000-000000000001";

export async function getSession(): Promise<Session | null> {
  // Without Supabase configured, the app runs as a local single-user desk.
  if (!authEnabled()) return { userId: null, email: null, role: "admin" };
  const supabase = await createSupabaseServerClient();
  // Verified locally against the project's ES256 signing key; no Auth server round trip per request.
  const { data } = (await supabase?.auth.getClaims()) ?? { data: null };
  const claims = data?.claims;
  if (!claims?.sub) return null;
  if (!realDataEnabled()) return null;
  const [row] = await getDb()
    .select({ role: memberships.role })
    .from(memberships)
    .where(and(eq(memberships.userId, claims.sub), eq(memberships.orgId, DEFAULT_ORG_ID)))
    .limit(1);
  // A signed-in account with no membership (for example, one created through the public signup API) gets nothing.
  if (!row) return null;
  return { userId: claims.sub, email: claims.email ?? null, role: row.role };
}

export class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

export async function requireRole(needed: Role) {
  const session = await getSession();
  if (!session) throw new HttpError(401, "unauthorized");
  if (!roleAllows(session.role, needed)) throw new HttpError(403, "forbidden");
  return session;
}
