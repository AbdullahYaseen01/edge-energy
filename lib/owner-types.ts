import type { OpportunitySummary, Owner } from "@/types";

export interface OwnerListItem {
  id: string;
  name: string;
  entityType: Owner["entityType"];
  doNotContact: boolean;
  sellerSignals: Owner["sellerSignals"];
  opportunityCount: number;
  places: string;
  verification: "verified" | "probable" | "unverified";
}

export interface TractInterest {
  tractId: string | null;
  tractKey: string | null;
  interestType: string;
  fraction: string | null;
  decimal: number | null;
  nra: number | null;
  inherited: boolean;
}

export interface OwnerProfile {
  owner: Owner;
  interests: OpportunitySummary[];
  verification: OwnerListItem["verification"];
  /** Real owners only: interests from the chain of title, and why each seller signal fired. */
  live?: { tracts: TractInterest[]; evidence: { type: string; strength: number; evidence: string }[]; aliases: string[]; isDeceased: boolean; totalNra: number | null };
}
