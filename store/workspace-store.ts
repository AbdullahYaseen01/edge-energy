"use client";

import { create } from "zustand";
import type { OutreachDraft, PipelineDeal, PipelineStage } from "@/types";

interface WorkspaceState {
  ready: boolean;
  deals: PipelineDeal[];
  outreach: OutreachDraft[];
  doNotContact: Record<string, boolean>;
  revealed: Record<string, boolean>;
  hydrate: (payload: { deals: PipelineDeal[]; outreach: OutreachDraft[]; doNotContact: Record<string, boolean> }) => void;
  moveDeal: (id: string, stage: PipelineStage) => void;
  addDeals: (deals: PipelineDeal[]) => void;
  enqueueOutreach: (drafts: OutreachDraft[]) => void;
  updateOutreach: (id: string, patch: Partial<OutreachDraft>) => void;
  setDoNotContact: (ownerId: string, value: boolean) => void;
  reveal: (id: string) => void;
}

export const useWorkspace = create<WorkspaceState>((set) => ({
  ready: false,
  deals: [],
  outreach: [],
  doNotContact: {},
  revealed: {},
  hydrate: (payload) => set((state) => (state.ready ? state : { ...payload, ready: true })),
  moveDeal: (id, stage) =>
    set((state) => ({
      deals: state.deals.map((deal) => (deal.id === id ? { ...deal, stage, daysInStage: 0, stageEnteredAt: new Date().toISOString() } : deal)),
    })),
  addDeals: (incoming) =>
    set((state) => {
      const existing = new Set(state.deals.map((deal) => deal.opportunityId));
      return { deals: [...incoming.filter((deal) => !existing.has(deal.opportunityId)), ...state.deals] };
    }),
  enqueueOutreach: (incoming) =>
    set((state) => {
      const existing = new Set(state.outreach.map((draft) => draft.opportunityId));
      const fresh = incoming.filter((draft) => !existing.has(draft.opportunityId));
      return { outreach: [...fresh, ...state.outreach] };
    }),
  updateOutreach: (id, patch) => set((state) => ({ outreach: state.outreach.map((item) => (item.id === id ? { ...item, ...patch } : item)) })),
  setDoNotContact: (ownerId, value) => set((state) => ({ doNotContact: { ...state.doNotContact, [ownerId]: value } })),
  reveal: (id) => set((state) => ({ revealed: { ...state.revealed, [id]: true } })),
}));
