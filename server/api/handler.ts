import "server-only";

import { NextResponse, type NextRequest } from "next/server";
import { ZodError, type z } from "zod";
import { HttpError, requireRole, type Role } from "@/server/auth";
import { realDataEnabled } from "@/server/env";

/** Turns repeated query keys into arrays so zod sees ?status=a&status=b as ["a","b"]. */
export function searchParamsObject(params: URLSearchParams) {
  const out: Record<string, string | string[]> = {};
  params.forEach((value, key) => {
    const current = out[key];
    out[key] = current == null ? value : Array.isArray(current) ? [...current, value] : [current, value];
  });
  return out;
}

interface RouteOptions<Q extends z.ZodTypeAny, O extends z.ZodTypeAny> {
  role?: Role;
  query?: Q;
  output?: O;
  /** Seconds the CDN may cache the response. */
  cache?: number;
}

type Ctx = { params: Promise<Record<string, string>> };

/**
 * Thin route wrapper: role check, zod-validated input, zod-validated output, consistent errors.
 * Business logic stays in /server/services.
 */
export function route<Q extends z.ZodTypeAny, O extends z.ZodTypeAny>(
  options: RouteOptions<Q, O>,
  run: (input: { query: z.infer<Q>; params: Record<string, string>; request: NextRequest }) => Promise<z.input<O>>,
) {
  return async (request: NextRequest, ctx: Ctx) => {
    try {
      await requireRole(options.role ?? "viewer");
      if (!realDataEnabled()) throw new HttpError(503, "The database is not configured. Set DATABASE_URL.");
      const query = options.query ? options.query.parse(searchParamsObject(request.nextUrl.searchParams)) : {};
      const params = (await ctx?.params) ?? {};
      const body = await run({ query, params, request });
      const checked = options.output ? options.output.safeParse(body) : { success: true as const, data: body };
      // A response that breaks its own contract is a server bug, not a bad request.
      if (!checked.success) throw new Error(`response failed output schema: ${checked.error.message}`);
      const data = checked.data;
      return NextResponse.json(data, {
        headers: options.cache ? { "Cache-Control": `private, max-age=${options.cache}, stale-while-revalidate=${options.cache * 4}` } : undefined,
      });
    } catch (error) {
      return errorResponse(error);
    }
  };
}

export function errorResponse(error: unknown) {
  if (error instanceof ZodError) {
    return NextResponse.json({ error: "invalid_request", issues: error.issues.map((issue) => ({ path: issue.path.join("."), message: issue.message })) }, { status: 400 });
  }
  if (error instanceof HttpError) return NextResponse.json({ error: error.message }, { status: error.status });
  console.error(error);
  return NextResponse.json({ error: "internal_error" }, { status: 500 });
}
