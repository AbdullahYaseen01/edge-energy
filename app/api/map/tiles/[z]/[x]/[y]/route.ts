import type { NextRequest } from "next/server";
import { requireRole } from "@/server/auth";
import { errorResponse } from "@/server/api/handler";
import { tileParams } from "@/server/api/schemas";
import { realDataEnabled } from "@/server/env";
import { wellTile } from "@/server/services/map";

export const dynamic = "force-dynamic";

/** Mapbox Vector Tile of wells for z/x/y (y may end in .pbf or .mvt). */
export async function GET(_request: NextRequest, ctx: { params: Promise<{ z: string; x: string; y: string }> }) {
  try {
    await requireRole("viewer");
    if (!realDataEnabled()) return new Response(null, { status: 204 });
    const raw = await ctx.params;
    const { z, x, y } = tileParams.parse({ z: raw.z, x: raw.x, y: raw.y.replace(/\.(pbf|mvt)$/, "") });
    const tile = await wellTile(z, x, y);
    // A 204 must not carry a body; Response throws if it does, which turned empty tiles into 500s.
    return new Response(tile.length ? new Uint8Array(tile) : null, {
      status: tile.length ? 200 : 204,
      headers: { "Content-Type": "application/vnd.mapbox-vector-tile", "Cache-Control": "private, max-age=3600" },
    });
  } catch (error) {
    return errorResponse(error);
  }
}
