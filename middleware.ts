import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";

const PUBLIC_PATHS = ["/login", "/auth/pin"];

export async function middleware(request: NextRequest) {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  // Auth is off until Supabase is configured, so local mock development keeps working.
  if (!url || !key) return NextResponse.next();

  let response = NextResponse.next({ request });
  const supabase = createServerClient(url, key, {
    cookies: {
      getAll: () => request.cookies.getAll(),
      setAll: (items) => {
        items.forEach(({ name, value }) => request.cookies.set(name, value));
        response = NextResponse.next({ request });
        items.forEach(({ name, value, options }) => response.cookies.set(name, value, options));
      },
    },
  });

  // getClaims verifies the ES256 access token locally against the cached JWKS (refreshing it when expired),
  // so a request no longer waits on a round trip to the Auth server from the edge.
  const { data } = await supabase.auth.getClaims();
  const path = request.nextUrl.pathname;
  // app_metadata is writable only with the service role, so a self-registered account never has a desk role.
  const member = Boolean((data?.claims?.app_metadata as { desk_role?: string } | undefined)?.desk_role);
  if (member || PUBLIC_PATHS.some((prefix) => path === prefix || path.startsWith(`${prefix}/`))) return response;

  if (path.startsWith("/api/")) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const login = request.nextUrl.clone();
  login.pathname = "/login";
  login.search = `?next=${encodeURIComponent(path + request.nextUrl.search)}`;
  return NextResponse.redirect(login);
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|icon.svg|art/).*)"],
};
