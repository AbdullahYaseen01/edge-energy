import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { realDataEnabled } from "@/server/env";
import { clearFailures, LOCK_MINUTES, lockedFor, pinLoginEnabled, pinMatches, recordFailure } from "@/server/pin";

export const dynamic = "force-dynamic";

const body = z.object({ pin: z.string().regex(/^\d{4,8}$/, "Enter the numeric PIN.") });

/** Exchanges the desk PIN for a normal Supabase session as the PIN account, with per-IP lockout. */
export async function POST(request: NextRequest) {
  if (!pinLoginEnabled() || !realDataEnabled()) return NextResponse.json({ error: "PIN sign-in is not configured." }, { status: 404 });
  const parsed = body.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Enter the numeric PIN." }, { status: 400 });

  const ip = (request.headers.get("x-forwarded-for") ?? "").split(",")[0]?.trim() || "unknown";
  const wait = await lockedFor(ip);
  if (wait > 0) return NextResponse.json({ error: `Too many wrong PINs. Try again in ${Math.ceil(wait / 60)} min.` }, { status: 429 });

  if (!pinMatches(parsed.data.pin, process.env.LOGIN_PIN!.trim())) {
    const left = await recordFailure(ip);
    const error = left > 0 ? `Wrong PIN. ${left} ${left === 1 ? "try" : "tries"} left.` : `Too many wrong PINs. Try again in ${LOCK_MINUTES} min.`;
    return NextResponse.json({ error }, { status: left > 0 ? 401 : 429 });
  }

  const supabase = await createSupabaseServerClient();
  const { error } = (await supabase?.auth.signInWithPassword({ email: process.env.PIN_LOGIN_EMAIL!.trim(), password: process.env.PIN_LOGIN_PASSWORD!.trim() })) ?? { error: new Error("no client") };
  if (error) {
    console.error("pin sign-in failed", error.message);
    return NextResponse.json({ error: "Sign-in failed. Try again in a minute." }, { status: 500 });
  }
  await clearFailures(ip);
  return NextResponse.json({ ok: true });
}
