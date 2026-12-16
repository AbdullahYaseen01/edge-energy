"use client";

import dynamic from "next/dynamic";
import type { BasinId, OpportunitySummary, Well } from "@/types";

const MapExperience = dynamic(() => import("./map-experience").then((mod) => mod.MapExperience), {
  ssr: false,
  loading: () => <div className="skeleton h-[calc(100dvh-var(--shell-offset))]" />,
});

export function MapLoader(props: { opportunities: OpportunitySummary[]; wells: Well[]; basin: BasinId | "all"; highlightApi?: string; live?: boolean }) {
  return <MapExperience {...props} />;
}
