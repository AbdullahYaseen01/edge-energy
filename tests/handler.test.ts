import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";

const session = vi.hoisted(() => ({ role: "viewer" as "viewer" | "analyst" | "admin" | null }));

vi.mock("@/server/auth", async () => {
  const actual = await vi.importActual<typeof import("@/server/auth")>("@/server/auth");
  return {
    ...actual,
    requireRole: async (needed: "viewer" | "analyst" | "admin") => {
      if (!session.role) throw new actual.HttpError(401, "unauthorized");
      if (!actual.roleAllows(session.role, needed)) throw new actual.HttpError(403, "forbidden");
      return { userId: "u", email: null, role: session.role };
    },
  };
});

const { route, searchParamsObject } = await import("@/server/api/handler");
const { permitsQuery } = await import("@/server/api/schemas");

const ctx = { params: Promise.resolve({}) };
const request = (query: string) => new NextRequest(`http://localhost/api/test${query}`);

describe("route wrapper", () => {
  beforeEach(() => {
    session.role = "viewer";
    vi.stubEnv("DATABASE_URL", "postgres://user:pass@localhost:5432/edge");
    vi.stubEnv("USE_MOCK_DATA", "");
  });
  afterEach(() => vi.unstubAllEnvs());

  it("validates the query, runs the service, and validates the output", async () => {
    const run = vi.fn(async ({ query }: { query: z.infer<typeof permitsQuery> }) => ({ days: query.days }));
    const handler = route({ query: permitsQuery, output: z.object({ days: z.number() }), cache: 60 }, run);
    const response = await handler(request("?days=30"), ctx);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ days: 30 });
    expect(response.headers.get("cache-control")).toContain("max-age=60");
  });

  it("returns 400 with issue paths for a bad query and never calls the service", async () => {
    const run = vi.fn();
    const response = await route({ query: permitsQuery }, run)(request("?days=45"), ctx);
    expect(response.status).toBe(400);
    const body = await response.json();
    expect(body.error).toBe("invalid_request");
    expect(body.issues[0].path).toBe("days");
    expect(run).not.toHaveBeenCalled();
  });

  it("fails closed when the service returns a shape the output schema rejects", async () => {
    const response = await route({ output: z.object({ days: z.number() }) }, async () => ({ days: "30" }) as never)(request(""), ctx);
    expect(response.status).toBe(500);
  });

  it("enforces roles before touching data", async () => {
    const run = vi.fn();
    session.role = null;
    expect((await route({}, run)(request(""), ctx)).status).toBe(401);
    session.role = "viewer";
    expect((await route({ role: "analyst" }, run)(request(""), ctx)).status).toBe(403);
    session.role = "analyst";
    run.mockResolvedValue({ ok: true });
    expect((await route({ role: "analyst" }, run)(request(""), ctx)).status).toBe(200);
  });

  it("returns 503 when no database is configured", async () => {
    vi.stubEnv("DATABASE_URL", "");
    const run = vi.fn();
    expect((await route({}, run)(request(""), ctx)).status).toBe(503);
    expect(run).not.toHaveBeenCalled();
  });

  it("turns repeated keys into arrays", () => {
    expect(searchParamsObject(new URLSearchParams("status=a&status=b&basin=permian"))).toEqual({ status: ["a", "b"], basin: "permian" });
  });
});
