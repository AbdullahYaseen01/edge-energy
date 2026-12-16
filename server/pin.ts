import "server-only";

import { createHash, timingSafeEqual } from "node:crypto";
import { sql } from "drizzle-orm";
import { getDb } from "@/server/db/client";

export const MAX_FAILURES = 5;
export const LOCK_MINUTES = 15;

export function pinLoginEnabled() {
  return Boolean(process.env.LOGIN_PIN && process.env.PIN_LOGIN_EMAIL && process.env.PIN_LOGIN_PASSWORD);
}

/** Constant-time compare on hashes, so neither length nor content leaks through timing. */
export function pinMatches(candidate: string, expected: string) {
  const digest = (value: string) => createHash("sha256").update(value).digest();
  return timingSafeEqual(digest(candidate), digest(expected));
}

/** Seconds left on a lockout for this IP, or 0. */
export async function lockedFor(ip: string) {
  const [row] = await getDb().execute(sql`SELECT extract(epoch FROM locked_until - now())::int AS s FROM pin_attempts WHERE ip = ${ip} AND locked_until > now()`);
  return Number(row?.s ?? 0);
}

/** Records a failure. The fifth consecutive failure locks the IP and resets the counter. Returns attempts left. */
export async function recordFailure(ip: string) {
  const [row] = await getDb().execute(sql`
    INSERT INTO pin_attempts (ip, failures) VALUES (${ip}, 1)
    ON CONFLICT (ip) DO UPDATE SET failures = CASE WHEN pin_attempts.failures + 1 >= ${MAX_FAILURES} THEN 0 ELSE pin_attempts.failures + 1 END,
      locked_until = CASE WHEN pin_attempts.failures + 1 >= ${MAX_FAILURES} THEN now() + make_interval(mins => ${LOCK_MINUTES}) ELSE pin_attempts.locked_until END
    RETURNING failures, locked_until > now() AS locked`);
  return row?.locked ? 0 : MAX_FAILURES - Number(row?.failures ?? 0);
}

export async function clearFailures(ip: string) {
  await getDb().execute(sql`DELETE FROM pin_attempts WHERE ip = ${ip}`);
}
