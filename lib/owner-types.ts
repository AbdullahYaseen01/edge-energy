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

export interface OwnerProfile {
  owner: Owner;
  interests: OpportunitySummary[];
  verification: OwnerListItem["verification"];
}
