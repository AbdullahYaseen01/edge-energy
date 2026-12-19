import "server-only";

import { cache } from "react";
import { AS_OF, AS_OF_MS, BASIN_META, DEFAULT_BUY_BOX, QUALIFIED_SCORE, priorWindow, rangeStartMs } from "@/lib/constants";
import { filterOpportunities } from "@/lib/filters";
import { formatMoney, formatPct, formatShortPlace } from "@/lib/format";
import type { OwnerListItem, OwnerProfile } from "@/lib/owner-types";
import { getWorld } from "@/mock";
import { getSession, roleAllows } from "@/server/auth";
import { realDataEnabled } from "@/server/env";
import * as real from "@/server/data/real";
import * as agents from "@/server/services/agents";
import * as engineData from "@/server/services/opportunities";
import { searchReal } from "@/server/services/search";
import { listDataSources } from "@/server/services/sources";
import type {
  AgentInfo,
  AppNotification,
  BasinId,
  BuyBox,
  CommandCenterData,
  DailyBrief,
  DataSourceInfo,
  GlobalQuery,
  KpiMetric,
  MarketData,
  OpportunityDetail,
  OpportunityFilters,
  OpportunitySummary,
  OutreachDraft,
  Owner,
  PipelineDeal,
  PipelineStage,
  PricePoint,
  SearchItem,
  SellerSignal,
  Well,
} from "@/types";

export type { OwnerListItem, OwnerProfile };

function toSummary(opportunity: OpportunityDetail): OpportunitySummary {
  const { thesis, bullets, economics, chain, documents, audit, nearby, offset, wells, ...summary } = opportunity;
  void thesis;
  void bullets;
  void economics;
  void chain;
  void documents;
  void audit;
  void nearby;
  void offset;
  void wells;
  return summary;
}

function isOpen(opportunity: { pipelineStage: PipelineStage | null }) {
  return opportunity.pipelineStage !== "closed-won" && opportunity.pipelineStage !== "closed-lost";
}

function inSpan(iso: string, start: number, end: number) {
  const time = Date.parse(iso);
  return time >= start && time < end;
}

function change(current: number, prior: number) {
  if (prior === 0) return current === 0 ? 0 : 100;
  return ((current - prior) / Math.abs(prior)) * 100;
}

function mean(values: number[]) {
  if (values.length === 0) return 0;
  return values.reduce((total, value) => total + value, 0) / values.length;
}

function verificationOf(owner: Owner): OwnerListItem["verification"] {
  const points = [...owner.addresses, ...owner.phones, ...owner.emails];
  if (points.some((point) => point.status === "verified")) return "verified";
  if (points.some((point) => point.status === "probable")) return "probable";
  return "unverified";
}

function progressIndex(stage: PipelineStage) {
  if (stage === "closed-lost") return 4;
  if (stage === "contacted") return 3;
  if (stage === "offer-sent") return 4;
  const order: Record<PipelineStage, number> = {
    identified: 0,
    researched: 1,
    valued: 2,
    "outreach-approved": 3,
    contacted: 3,
    negotiating: 4,
    "offer-sent": 4,
    "under-contract": 5,
    "closed-won": 6,
    "closed-lost": 4,
  };
  return order[stage];
}

/**
 * The engine's opportunity book (engine/run.py writes it nightly). Null when there is no database or the engine has not run,
 * in which case the desk shows the sample book.
 */
const engineBook = cache(async (): Promise<OpportunitySummary[] | null> => {
  if (!realDataEnabled()) return null;
  const book = await engineData.listEngineOpportunities();
  return book.length ? book : null;
});

/** Opportunities that pass the buy box: qualified or watchlist. */
function passing(book: OpportunitySummary[]) {
  return book.filter((item) => item.status === "qualified" || item.status === "watchlist");
}

export async function getOpportunities(filters: OpportunityFilters = {}) {
  return filterOpportunities((await engineBook()) ?? getWorld().opportunities.map(toSummary), filters);
}

export async function getOpportunity(id: string) {
  // Sample pipeline deals still point at sample assets, so those ids fall back to the sample book.
  if (realDataEnabled() && !id.startsWith("EDG-")) {
    const live = await engineData.getEngineOpportunity(id);
    if (live) return live;
  }
  return getWorld().opportunities.find((opportunity) => opportunity.id === id || opportunity.assetId === id) ?? null;
}

/** Seller signals the owner-signals agent writes, mapped onto the pills the desk already shows. */
const LIVE_SIGNALS: Record<string, SellerSignal> = {
  inherited_recently: "inherited",
  held_by_decedent: "probate",
  fragmented_interest: "fragmented",
  absentee_owner: "out-of-state",
  unclaimed_funds: "unclaimed",
};

function liveSignals(types: string[]) {
  return [...new Set(types.map((type) => LIVE_SIGNALS[type]).filter((signal): signal is SellerSignal => Boolean(signal)))];
}

function liveEntity(kind: string): Owner["entityType"] {
  return kind === "estate" || kind === "trust" || kind === "company" ? kind : "individual";
}

/** Owners come from the title agents once any exist; until then the desk shows the sample book. */
async function liveOwnersEnabled() {
  return realDataEnabled() && (await agents.countRealOwners()) > 0;
}

export async function getOwners(): Promise<OwnerListItem[]> {
  if (await liveOwnersEnabled()) {
    return (await agents.listRealOwners()).map((owner) => ({
      id: owner.id,
      name: owner.name,
      entityType: liveEntity(owner.entityKind),
      doNotContact: false,
      sellerSignals: liveSignals(owner.signals),
      opportunityCount: owner.interests,
      places: "",
      verification: "unverified",
    }));
  }
  const world = getWorld();
  const places = new Map(world.opportunities.map((opportunity) => [opportunity.id, formatShortPlace(opportunity.county, opportunity.countyKind)]));
  return world.owners
    .map((owner) => {
      const uniquePlaces = [...new Set(owner.opportunityIds.map((id) => places.get(id)).filter(Boolean))];
      return {
        id: owner.id,
        name: owner.name,
        entityType: owner.entityType,
        doNotContact: owner.doNotContact,
        sellerSignals: owner.sellerSignals,
        opportunityCount: owner.opportunityIds.length,
        places: uniquePlaces.slice(0, 3).join(" · "),
        verification: verificationOf(owner),
      } satisfies OwnerListItem;
    })
    .sort((a, b) => b.opportunityCount - a.opportunityCount || a.name.localeCompare(b.name));
}

export async function getOwner(id: string): Promise<OwnerProfile | null> {
  if (await liveOwnersEnabled()) {
    const session = await getSession();
    const real = await agents.getRealOwner(id, { userId: session?.userId ?? null, canSeePii: Boolean(session && roleAllows(session.role, "analyst")) });
    if (!real) return null;
    const address = real.mailingAddress
      ? [{ id: `${real.id}-mail`, kind: "address" as const, value: real.mailingAddress, masked: real.mailingAddress.replace(/^[^,]*/, "•••"), status: "unverified" as const, source: "Recorded document", asOf: new Date().toISOString() }]
      : [];
    return {
      owner: {
        id: real.id,
        name: real.name,
        entityType: liveEntity(real.entityKind),
        doNotContact: false,
        sellerSignals: liveSignals(real.signals.map((signal) => signal.type)),
        addresses: address,
        phones: [],
        emails: [],
        relatives: real.related.map((relative) => ({ ownerId: relative.id, name: relative.name, relation: relative.relation })),
        contactHistory: [],
        opportunityIds: [],
      },
      interests: [],
      verification: "unverified",
      live: { tracts: real.interests, evidence: real.signals, aliases: real.aliases, isDeceased: real.isDeceased, totalNra: real.totalNra },
    };
  }
  const world = getWorld();
  const owner = world.owners.find((item) => item.id === id);
  if (!owner) return null;
  const interests = world.opportunities.filter((opportunity) => opportunity.ownerIds.includes(owner.id)).map(toSummary);
  return { owner, interests, verification: verificationOf(owner) };
}

export async function getWells(basin: BasinId | "all" = "all") {
  return getWorld().wells.filter((well) => basin === "all" || well.basin === basin);
}

/**
 * With a database, wells and permits load by viewport on the client (`live`), so the server sends none.
 * Opportunities come from the engine book once it has run.
 */
export async function getMapData(basin: BasinId | "all" = "all") {
  const world = getWorld();
  const live = realDataEnabled();
  return {
    opportunities: ((await engineBook()) ?? world.opportunities.map(toSummary)).filter((opportunity) => basin === "all" || opportunity.basin === basin),
    wells: live ? [] : world.wells.filter((well) => basin === "all" || well.basin === basin),
    live,
  };
}

export async function getPipeline(): Promise<PipelineDeal[]> {
  return getWorld().deals;
}

export async function getOutreach(): Promise<OutreachDraft[]> {
  return getWorld().outreach;
}

export async function getAgents(): Promise<{ agents: AgentInfo[]; dashboard: agents.AgentDashboard | null }> {
  if (!realDataEnabled()) return { agents: getWorld().agents, dashboard: null };
  const dashboard = await agents.getAgentDashboard();
  return { agents: dashboard.agents, dashboard };
}

export async function getDataSources(): Promise<DataSourceInfo[]> {
  if (realDataEnabled()) return listDataSources();
  return getWorld().sources;
}

export async function getPrices(): Promise<PricePoint[]> {
  if (realDataEnabled()) return real.realDailyPrices();
  return getWorld().dailyPrices;
}

export async function searchGlobal(query: string, { owners = false }: { owners?: boolean } = {}): Promise<SearchItem[]> {
  const q = query.trim().toLowerCase();
  const items = searchItems();
  if (!q) return items.filter((item) => item.group === "Opportunities").slice(0, 6);
  const sample = items.filter((item) => item.keywords.includes(q) || item.label.toLowerCase().includes(q));
  if (!realDataEnabled()) return sample.slice(0, 24);
  // Real records first. The sample book's wells, operators, counties and people are fictional, so only its opportunities stay.
  const opportunities = sample.filter((item) => item.group === "Opportunities").slice(0, 5).map((item) => ({ ...item, hint: `${item.hint} · sample` }));
  return [...(await searchReal(query, { owners })), ...opportunities];
}

export async function getNotifications(): Promise<AppNotification[]> {
  const fresh = getWorld()
    .opportunities.filter((opportunity) => opportunity.score >= QUALIFIED_SCORE && Date.parse(opportunity.discoveredAt) > AS_OF_MS - 86400000)
    .sort((a, b) => b.score - a.score)
    .slice(0, 5);
  return fresh.map((opportunity, index) => ({
    id: `NOTE-${opportunity.id}`,
    title: `${opportunity.assetId} · score ${opportunity.score}`,
    body: `${formatShortPlace(opportunity.county, opportunity.countyKind)} · ${formatMoney(opportunity.estimatedValue, true)} est. · ${formatPct(opportunity.irr)} IRR`,
    href: `/assets/${opportunity.id}`,
    at: opportunity.discoveredAt,
    unread: index < 3,
    tone: opportunity.score >= 85 ? "positive" : "pending",
  }));
}

export async function getShellData() {
  const world = getWorld();
  const [notifications] = await Promise.all([getNotifications()]);
  return {
    notifications,
    pendingOutreach: world.outreach.filter((item) => item.status === "pending").length,
    deals: world.deals,
    outreach: world.outreach,
    doNotContact: Object.fromEntries(world.owners.map((owner) => [owner.id, owner.doNotContact])) as Record<string, boolean>,
  };
}

/** Real permits, prices, and well KPIs over the mock opportunity book. Opportunity KPIs are marked Sample. */
export async function getCommandCenter(query: GlobalQuery): Promise<CommandCenterData> {
  const base = await mockCommandCenter(query);
  if (!realDataEnabled()) return base;
  const [permitSeries, prices, headline, permits, priceSource] = await Promise.all([
    real.realPermitWeeks(16),
    real.realDailyPrices(30),
    real.realHeadline(),
    real.provenance("tx_rrc"),
    real.provenance("eia"),
  ]);
  const last = prices.at(-1);
  const first = prices[0];
  const realKpis: KpiMetric[] = [
    { ...kpi("permits30", "New permits (30 days)", headline.permits30.toLocaleString("en-US"), headline.permits30, headline.comparable ? change(headline.permits30, headline.permitsPrior) : 0, headline.comparable ? "vs prior 30 days" : "trend after 60 days of loads", permitSeries.slice(-12).map((week) => week.haynesville + week.permian + week.eagleFord + week.barnett), "high", "Drilling permits approved in the configured counties and parishes.", "/map"), provenance: permits },
    { ...kpi("producing", "Producing wells", headline.producing.toLocaleString("en-US"), headline.producing, 0, "Texas wells in scope", [], "high", "Wells whose latest regulatory status is producing.", "/map"), provenance: permits },
    { ...kpi("wti", "WTI spot", last ? `$${last.wti.toFixed(2)}` : "—", last?.wti ?? 0, last && first ? change(last.wti, first.wti) : 0, "30-day change", prices.map((point) => point.wti), "high", `Henry Hub ${last ? `$${last.hh.toFixed(2)}` : "—"}/MMBtu on the same day.`, "/market"), provenance: priceSource },
  ];
  const book = await engineBook();
  if (!book) {
    return {
      ...base,
      kpis: [...realKpis, ...base.kpis.map((metric) => ({ ...metric, sample: true }))],
      permitSeries,
      prices,
      provenance: { permits, prices: priceSource },
    };
  }
  const inScope = book.filter((item) => query.basin === "all" || item.basin === query.basin);
  const pass = passing(inScope).sort((a, b) => b.score - a.score);
  const run = await engineData.lastEngineRun();
  const engineSource = { source: "EDGE valuation engine (Texas RRC production, engine price deck)", asOf: run?.finishedAt ?? permits.asOf };
  const coverage = run ? `${inScope.length.toLocaleString("en-US")} highest-ranked of ${run.valued.toLocaleString("en-US")} leases valued last night` : `${inScope.length.toLocaleString("en-US")} valued leases`;
  const engineKpis: KpiMetric[] = [
    { ...kpi("qualified", "Leases passing the buy box", pass.length.toLocaleString("en-US"), pass.length, 0, `${inScope.filter((item) => item.status === "qualified").length} qualified · ${inScope.filter((item) => item.status === "watchlist").length} watchlist`, [], "medium", `Qualified or watchlist under the saved investment criteria. Shown: the ${coverage}.`, "/opportunities"), provenance: engineSource },
    { ...kpi("value", "PV10 of passing leases", formatMoney(sum(pass.map((item) => item.pv10)), true), sum(pass.map((item) => item.pv10)), 0, "reference interests", [], "medium", "Sum of PV10 for passing leases, each valued for a 20 NRA reference interest until owners are traced.", "/opportunities"), provenance: engineSource },
    { ...kpi("irr", "Avg. IRR at offer", formatPct(mean(pass.map((item) => item.irr))), mean(pass.map((item) => item.irr)) * 100, 0, "passing leases", [], "medium", "Pre-tax IRR if each recommended offer is paid, on the price deck named on each asset page.", "/valuation"), provenance: engineSource },
    { ...kpi("payout", "Avg. payout period", `${Math.round(mean(pass.map((item) => Math.min(item.payoutMonths, 360))))} mo`, mean(pass.map((item) => item.payoutMonths)), 0, "shorter is better", [], "medium", "Months of forecast net cash needed to recover the recommended offer.", "/valuation"), provenance: engineSource },
  ];
  const sampleKpis = base.kpis.filter((metric) => !["qualified", "value", "irr", "payout"].includes(metric.id)).map((metric) => ({ ...metric, sample: true }));
  return {
    ...base,
    newQualified24h: pass.filter((item) => item.status === "qualified" && Date.parse(item.discoveredAt) > Date.now() - 86400000).length,
    kpis: [...realKpis, ...engineKpis, ...sampleKpis],
    topOpportunities: pass.slice(0, 10),
    compositionTitle: "Passing leases by basin",
    composition: (["haynesville", "permian", "eagle-ford", "barnett"] as BasinId[]).map((id) => ({
      label: BASIN_META[id].label,
      count: pass.filter((item) => item.basin === id).length,
      value: sum(pass.filter((item) => item.basin === id).map((item) => item.pv10)),
    })),
    hotspots: pass.slice(0, 60).map((item) => ({ id: item.id, lat: item.lat, lng: item.lng, score: item.score, label: `${item.assetId} · ${item.score}` })),
    permitSeries,
    prices,
    provenance: { permits, prices: priceSource },
  };
}

async function mockCommandCenter(query: GlobalQuery): Promise<CommandCenterData> {
  const world = getWorld();
  const basin = query.basin;
  const start = rangeStartMs(query.range);
  const prior = priorWindow(query.range);
  const opportunities = world.opportunities.filter((opportunity) => basin === "all" || opportunity.basin === basin);
  const deals = world.deals.filter((deal) => basin === "all" || deal.basin === basin);
  const openQualified = opportunities.filter((opportunity) => opportunity.score >= QUALIFIED_SCORE && isOpen(opportunity));
  const inCurrent = openQualified.filter((opportunity) => inSpan(opportunity.discoveredAt, start, AS_OF_MS));
  const inPrior = openQualified.filter((opportunity) => inSpan(opportunity.discoveredAt, prior.start, prior.end));
  const verifiedOwners = world.owners.filter((owner) => {
    const linked = opportunities.some((opportunity) => isOpen(opportunity) && opportunity.ownerIds.includes(owner.id));
    return linked && (owner.phones.some((phone) => phone.status === "verified") || owner.addresses.some((address) => address.status === "verified"));
  });
  const negotiating = deals.filter((deal) => deal.stage === "negotiating" || deal.stage === "offer-sent");
  const ytd = deals.filter((deal) => deal.stage === "closed-won" && deal.stageEnteredAt >= "2026-01-01").reduce((total, deal) => total + (deal.closedPrice ?? 0), 0);
  const priorYear = deals.filter((deal) => deal.stage === "closed-won" && deal.stageEnteredAt >= "2025-01-01" && deal.stageEnteredAt < "2026-01-01").reduce((total, deal) => total + (deal.closedPrice ?? 0), 0);
  const sparkQualified = weekly(openQualified, 12, () => 1, true);
  const kpis: KpiMetric[] = [
    kpi("qualified", "Qualified opportunities", String(openQualified.length), openQualified.length, change(inCurrent.length, inPrior.length), "vs prior period", sparkQualified, "high", "Open targets scored 70 or above. The change is new qualified discoveries versus the previous window.", "/opportunities"),
    kpi("value", "Portfolio value of targets", formatMoney(sum(openQualified.map((item) => item.estimatedValue)), true), sum(openQualified.map((item) => item.estimatedValue)), change(sum(inCurrent.map((item) => item.estimatedValue)), sum(inPrior.map((item) => item.estimatedValue))), "new value vs prior", weekly(openQualified, 12, (item) => item.estimatedValue, false), "medium", "Sum of estimated market value on open qualified targets. Not a mark on closed deals.", "/opportunities"),
    kpi("irr", "Avg. projected IRR", formatPct(mean(openQualified.map((item) => item.irr))), mean(openQualified.map((item) => item.irr)) * 100, change(mean(inCurrent.map((item) => item.irr)), mean(inPrior.map((item) => item.irr))), "new cohort vs prior", weekly(openQualified, 12, (item) => item.irr * 100, false), "medium", "Pre-tax IRR at the recommended offer on a 10-year decline case. Base deck $74.20 WTI / $3.18 Henry Hub.", "/valuation"),
    kpi("payout", "Avg. payout period", `${Math.round(mean(openQualified.map((item) => item.payoutMonths)))} mo`, mean(openQualified.map((item) => item.payoutMonths)), change(mean(inCurrent.map((item) => item.payoutMonths)), mean(inPrior.map((item) => item.payoutMonths))), "vs prior period, shorter is better", weekly(openQualified, 12, (item) => item.payoutMonths, false), "medium", "Months of modeled net cash required to recover the recommended offer.", "/valuation"),
    kpi("owners", "Owners verified", String(verifiedOwners.length), verifiedOwners.length, change(verifiedOwners.filter((owner) => owner.phones.some((phone) => inSpan(phone.asOf, start, AS_OF_MS))).length, verifiedOwners.filter((owner) => owner.phones.some((phone) => inSpan(phone.asOf, prior.start, prior.end))).length), "newly verified vs prior", weeklyOwners(verifiedOwners), "high", "Owners with a verified phone or address on an open target. Unverified contacts stay masked.", "/owners"),
    kpi("negotiation", "Deals in negotiation", String(negotiating.length), negotiating.length, change(negotiating.filter((deal) => inSpan(deal.stageEnteredAt, start, AS_OF_MS)).length, negotiating.filter((deal) => inSpan(deal.stageEnteredAt, prior.start, prior.end)).length), "entered vs prior", [2, 3, 3, 4, 4, 5, 4, 5, 6, 5, 6, negotiating.length], "high", "Stages Negotiating and Offer Sent. Counts come from the pipeline board.", "/pipeline"),
    kpi("capital", "Capital deployed (YTD)", formatMoney(ytd, true), ytd, change(ytd, priorYear), "vs 2025", monthlyCapital(deals), "high", "Closed-won purchase prices with a 2026 closing date. This card stays year-to-date.", "/pipeline"),
  ];
  const composition = basin === "all"
    ? (["haynesville", "permian", "eagle-ford", "barnett"] as BasinId[]).map((id) => ({
        label: BASIN_META[id].label,
        count: openQualified.filter((item) => item.basin === id).length,
        value: sum(openQualified.filter((item) => item.basin === id).map((item) => item.estimatedValue)),
      }))
    : (["mineral", "royalty", "orri", "working-interest"] as const).map((type) => ({
        label: type === "working-interest" ? "Working interest" : type === "orri" ? "ORRI" : type[0]!.toUpperCase() + type.slice(1),
        count: openQualified.filter((item) => item.assetType === type).length,
        value: sum(openQualified.filter((item) => item.assetType === type).map((item) => item.estimatedValue)),
      }));
  return {
    newQualified24h: opportunities.filter((opportunity) => opportunity.score >= QUALIFIED_SCORE && Date.parse(opportunity.discoveredAt) > AS_OF_MS - 86400000).length,
    kpis,
    topOpportunities: [...openQualified].sort((a, b) => b.score - a.score).slice(0, 10).map(toSummary),
    compositionTitle: basin === "all" ? "Qualified targets by basin" : "Qualified targets by interest",
    composition,
    permitSeries: permitWeeks(world.wells),
    funnel: [
      ["Identified", 0],
      ["Researched", 1],
      ["Valued", 2],
      ["Outreach", 3],
      ["Negotiating", 4],
      ["Under Contract", 5],
      ["Closed", 6],
    ].map(([stage, index]) => ({ stage: String(stage), count: deals.filter((deal) => progressIndex(deal.stage) >= Number(index)).length })),
    prices: world.dailyPrices,
    activity: (basin === "all" ? world.activity : world.activity.filter((event) => !event.basin || event.basin === basin)).slice(0, 8),
    hotspots: [...opportunities].filter(isOpen).sort((a, b) => b.score - a.score).slice(0, 60).map((opportunity) => ({
      id: opportunity.id,
      lat: opportunity.lat,
      lng: opportunity.lng,
      score: opportunity.score,
      label: `${opportunity.assetId} · ${opportunity.score}`,
    })),
  };
}

/** Real permits, operators, county production, and prices. Hotspot scores and values still come from the mock book. */
export async function getMarket(basin: BasinId | "all" = "all"): Promise<MarketData> {
  const base = await mockMarket(basin);
  if (!realDataEnabled()) return base;
  const world = getWorld();
  const [permitMonthly, operators, countyPerformance, monthlyPrices, momentum, permits, prices] = await Promise.all([
    real.realPermitMonths(12),
    real.realOperators(basin),
    real.realCountyPerformance(basin),
    real.realMonthlyPrices(24),
    real.realMomentum(basin),
    real.provenance("tx_rrc"),
    real.provenance("eia"),
  ]);
  const hotspots = momentum.slice(0, 8).map((row) => {
    const related = world.opportunities.filter((item) => item.county === row.county && item.state === row.state);
    return {
      id: row.countyFips,
      name: row.county ?? row.countyFips,
      basin: row.basin as BasinId,
      county: row.county ?? row.countyFips,
      state: (row.state ?? "TX") as "TX" | "LA",
      momentum: row.momentum,
      permits90: row.permits90,
      avgScore: Math.round(mean(related.map((item) => item.score))),
      value: sum(related.filter((item) => item.score >= QUALIFIED_SCORE && isOpen(item)).map((item) => item.estimatedValue)),
    };
  });
  return {
    ...base,
    permitMonthly,
    operators,
    countyPerformance,
    monthlyPrices,
    hotspots,
    provenance: { permits, production: permits, prices },
  };
}

async function mockMarket(basin: BasinId | "all" = "all"): Promise<MarketData> {
  const world = getWorld();
  const wells = world.wells.filter((well) => basin === "all" || well.basin === basin);
  const months = lastMonths(12);
  const permitMonthly = months.map((month) => ({
    month: month.label,
    haynesville: countPermits(world.wells, "haynesville", month.key),
    permian: countPermits(world.wells, "permian", month.key),
    eagleFord: countPermits(world.wells, "eagle-ford", month.key),
    barnett: countPermits(world.wells, "barnett", month.key),
  }));
  const rigProxy = months.map((month, index) => {
    const point = (id: BasinId) => {
      const current = world.wells.filter((well) => well.basin === id && well.status === "drilling").length;
      const wave = Math.sin(index / 1.7 + id.length) * 1.4 + (index - 11) * 0.12;
      return Math.max(0, Math.round(current + wave));
    };
    return { month: month.label, haynesville: point("haynesville"), permian: point("permian"), eagleFord: point("eagle-ford"), barnett: point("barnett") };
  });
  const operatorMap = new Map<string, { name: string; basin: BasinId; permits: number; producingWells: number }>();
  wells.forEach((well) => {
    const current = operatorMap.get(well.operator) ?? { name: well.operator, basin: well.basin, permits: 0, producingWells: 0 };
    if (well.status === "permitted" || well.status === "drilling") current.permits += 1;
    if (well.status === "producing") current.producingWells += 1;
    operatorMap.set(well.operator, current);
  });
  const countyMap = new Map<string, { county: string; state: "TX" | "LA"; basin: BasinId; oil: number[]; gas: number[] }>();
  wells.filter((well) => well.status === "producing").forEach((well) => {
    const key = `${well.state}-${well.county}`;
    const current = countyMap.get(key) ?? { county: well.county, state: well.state, basin: well.basin, oil: [], gas: [] };
    if (well.recentOilBblPerDay != null) current.oil.push(well.recentOilBblPerDay);
    if (well.recentGasMcfPerDay != null) current.gas.push(well.recentGasMcfPerDay);
    countyMap.set(key, current);
  });
  const hotspots = [...countyMap.values()].map((county) => {
    const permits90 = wells.filter((well) => well.county === county.county && well.state === county.state && (well.status === "permitted" || well.status === "drilling") && well.permitDate && Date.parse(well.permitDate) > AS_OF_MS - 90 * 86400000).length;
    const related = world.opportunities.filter((opportunity) => opportunity.county === county.county && opportunity.state === county.state);
    return {
      id: `${county.state}-${county.county}`,
      name: county.county,
      basin: county.basin,
      county: county.county,
      state: county.state,
      momentum: Math.round(permits90 * 8 + mean(related.map((item) => item.score)) / 5),
      permits90,
      avgScore: Math.round(mean(related.map((item) => item.score))),
      value: sum(related.filter((item) => item.score >= QUALIFIED_SCORE && isOpen(item)).map((item) => item.estimatedValue)),
    };
  }).sort((a, b) => b.momentum - a.momentum).slice(0, 8);
  return {
    permitMonthly: basin === "all" ? permitMonthly : permitMonthly,
    rigProxy,
    operators: [...operatorMap.values()].sort((a, b) => b.permits - a.permits || b.producingWells - a.producingWells).slice(0, 8),
    countyPerformance: [...countyMap.values()].map((county) => ({
      county: county.county,
      state: county.state,
      basin: county.basin,
      wells: county.oil.length,
      avgOilBblPerDay: mean(county.oil),
      avgGasMcfPerDay: mean(county.gas),
    })).sort((a, b) => b.avgGasMcfPerDay + b.avgOilBblPerDay - (a.avgGasMcfPerDay + a.avgOilBblPerDay)).slice(0, 10),
    monthlyPrices: world.monthlyPrices,
    hotspots,
  };
}

export async function getDailyBrief(query: GlobalQuery): Promise<DailyBrief> {
  const center = await getCommandCenter(query);
  const scope = query.basin === "all" ? "Haynesville, Permian, Eagle Ford, and Barnett" : BASIN_META[query.basin].label;
  const top = center.topOpportunities[0];
  return {
    generatedAt: AS_OF,
    headline: `${center.newQualified24h} qualified ${center.newQualified24h === 1 ? "target" : "targets"} cleared the model in the last 24 hours.`,
    paragraphs: [
      `This brief covers ${scope}. Figures are the same ones on the Command Center, computed from the mock record set as of December 7, 2026.`,
      top
        ? `The highest open score is ${top.assetId} in ${formatShortPlace(top.county, top.countyKind)} at ${top.score}. Estimated market value ${formatMoney(top.estimatedValue)} and a recommended offer of ${formatMoney(top.recommendedOffer)} (${formatPct(top.irr)} pre-tax IRR).`
        : "No open qualified target is in the current scope.",
      "Outreach is still a draft until you approve it. Agents can research, value, and write. They do not send.",
    ],
    highlights: center.kpis.slice(0, 4).map((item) => ({ label: item.label, value: item.value })),
    top: center.topOpportunities.slice(0, 5),
  };
}

export async function getDefaultCriteria(): Promise<BuyBox> {
  return DEFAULT_BUY_BOX;
}

export async function getTypeCurves(basin: BasinId | "all" = "all") {
  if (!realDataEnabled()) return [];
  return (await engineData.listTypeCurves()).filter((curve) => basin === "all" || curve.basin === basin);
}

/** Saved engine criteria, when the engine book exists. */
export async function getEngineCriteria() {
  if (!(await engineBook())) return null;
  const [saved, session] = await Promise.all([engineData.loadCriteria(), getSession()]);
  return { ...saved, canSave: session?.role === "admin" };
}

function kpi(
  id: string,
  label: string,
  value: string,
  raw: number,
  delta: number,
  deltaLabel: string,
  spark: number[],
  confidence: KpiMetric["confidence"],
  confidenceNote: string,
  href: string,
): KpiMetric {
  return { id, label, value, raw, delta: Number.isFinite(delta) ? delta : 0, deltaLabel, spark, confidence, confidenceNote, href };
}

function sum(values: number[]) {
  return values.reduce((total, value) => total + value, 0);
}

function weekly<T extends { discoveredAt: string }>(items: T[], weeks: number, pick: (item: T) => number, count: boolean) {
  const buckets: number[][] = Array.from({ length: weeks }, () => []);
  items.forEach((item) => {
    const index = weeks - 1 - Math.floor((AS_OF_MS - Date.parse(item.discoveredAt)) / (7 * 86400000));
    if (index >= 0 && index < weeks) buckets[index]!.push(pick(item));
  });
  let carry = mean(items.map(pick)) || 0;
  return buckets.map((bucket) => {
    if (count) return bucket.length;
    if (bucket.length) carry = mean(bucket);
    return carry;
  });
}

function weeklyOwners(owners: Owner[]) {
  const buckets = Array.from({ length: 12 }, () => 0);
  owners.forEach((owner) => {
    const asOf = owner.phones[0]?.asOf;
    if (!asOf) return;
    const index = 11 - Math.floor((AS_OF_MS - Date.parse(asOf)) / (7 * 86400000));
    if (index >= 0 && index < 12) buckets[index] += 1;
  });
  return buckets;
}

function monthlyCapital(deals: PipelineDeal[]) {
  const buckets = Array.from({ length: 12 }, () => 0);
  deals.filter((deal) => deal.stage === "closed-won" && deal.closedPrice).forEach((deal) => {
    const date = new Date(deal.stageEnteredAt);
    if (date.getUTCFullYear() !== 2026) return;
    const index = date.getUTCMonth() - 0;
    if (index >= 0 && index < 12) buckets[index] += deal.closedPrice ?? 0;
  });
  return buckets.map((value) => value / 1000);
}

function permitWeeks(wells: Well[]) {
  const weeks = Array.from({ length: 16 }, (_, index) => {
    const start = AS_OF_MS - (15 - index) * 7 * 86400000;
    return { start, label: new Date(start).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" }) };
  });
  return weeks.map((week) => {
    const inWeek = (basin: BasinId) =>
      wells.filter((well) => well.basin === basin && (well.status === "permitted" || well.status === "drilling") && well.permitDate && Date.parse(well.permitDate) >= week.start && Date.parse(well.permitDate) < week.start + 7 * 86400000).length;
    return { week: week.label, haynesville: inWeek("haynesville"), permian: inWeek("permian"), eagleFord: inWeek("eagle-ford"), barnett: inWeek("barnett") };
  });
}

function lastMonths(count: number) {
  const months: { key: string; label: string }[] = [];
  for (let index = count - 1; index >= 0; index -= 1) {
    const date = new Date(Date.UTC(2026, 11 - index, 1));
    months.push({
      key: `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`,
      label: date.toLocaleDateString("en-US", { month: "short", timeZone: "UTC" }),
    });
  }
  return months;
}

function countPermits(wells: Well[], basin: BasinId, key: string) {
  return wells.filter((well) => {
    if (well.basin !== basin || !well.permitDate || (well.status !== "permitted" && well.status !== "drilling")) return false;
    return well.permitDate.slice(0, 7) === key;
  }).length;
}

function searchItems(): SearchItem[] {
  const world = getWorld();
  const opportunities: SearchItem[] = world.opportunities.map((opportunity) => ({
    id: opportunity.id,
    group: "Opportunities",
    label: `${opportunity.assetId} · ${opportunity.name}`,
    hint: `${formatShortPlace(opportunity.county, opportunity.countyKind)} · ${opportunity.operator}`,
    href: `/assets/${opportunity.id}`,
    keywords: `${opportunity.assetId} ${opportunity.name} ${opportunity.county} ${opportunity.operator} ${opportunity.legalDescription}`.toLowerCase(),
  }));
  const owners: SearchItem[] = world.owners.map((owner) => ({
    id: owner.id,
    group: "Owners",
    label: owner.name,
    hint: owner.entityType,
    href: `/owners/${owner.id}`,
    keywords: `${owner.name} ${owner.entityType}`.toLowerCase(),
  }));
  const wells: SearchItem[] = world.wells.map((well) => ({
    id: well.id,
    group: "Wells",
    label: well.api,
    hint: `${well.name} · ${well.county}`,
    href: well.opportunityId ? `/assets/${well.opportunityId}?tab=activity` : `/map?api=${encodeURIComponent(well.api)}`,
    keywords: `${well.api} ${well.name} ${well.operator} ${well.county}`.toLowerCase(),
  }));
  const counties: SearchItem[] = [...new Map(world.opportunities.map((opportunity) => [`${opportunity.state}-${opportunity.county}`, opportunity])).values()].map((opportunity) => ({
    id: `county-${opportunity.state}-${opportunity.county}`,
    group: "Counties",
    label: formatShortPlace(opportunity.county, opportunity.countyKind),
    hint: BASIN_META[opportunity.basin].label,
    href: `/opportunities?county=${encodeURIComponent(opportunity.county)}&state=${opportunity.state}`,
    keywords: `${opportunity.county} ${opportunity.state}`.toLowerCase(),
  }));
  const operators: SearchItem[] = [...new Set(world.opportunities.map((opportunity) => opportunity.operator))].map((operator) => ({
    id: `op-${operator}`,
    group: "Operators",
    label: operator,
    hint: "Operator",
    href: `/opportunities?operator=${encodeURIComponent(operator)}`,
    keywords: operator.toLowerCase(),
  }));
  return [...opportunities, ...owners, ...wells, ...counties, ...operators];
}
