import { AS_OF_MS, BASE_HH, BASE_WTI, COUNTIES, DAYS_PER_MONTH, FORMATIONS, NETBACK, OPERATORS, PIPELINE_STAGES, type CountyRef } from "@/lib/constants";
import { formatMoney, formatPct, formatShortPlace, signalLabel } from "@/lib/format";
import { destination, haversineMiles } from "@/lib/geo";
import { scoreParts } from "@/lib/scoring";
import { clamp } from "@/lib/utils";
import { headlineFromFlows, monthRate, projectAsset } from "@/lib/valuation";
import type {
  ActivityEvent,
  AgentInfo,
  AssetType,
  BasinId,
  ChainNode,
  Confidence,
  ConfidenceLevel,
  ContactPoint,
  DataSourceInfo,
  OpportunityDetail,
  OutreachDraft,
  Owner,
  OwnerSplit,
  PipelineDeal,
  PipelineStage,
  PricePoint,
  SellerSignal,
  SourceDocument,
  Well,
  WellStatus,
} from "@/types";
import { Rng } from "@/mock/rng";

const FIRST = ["Marjorie", "Calvin", "Inez", "Delia", "Harlan", "June", "Ellis", "Nola", "Percy", "Willa", "Amos", "Ruth", "Leander", "Opal", "Silas", "Cora", "Edith", "Jonas", "Fern", "Lloyd", "Ada", "Homer", "Verna", "Cecil"];
const LAST = ["Hale", "Quint", "Calder", "Ellison", "Pembrook", "Voss", "Lang", "Odell", "Serrano", "Broussard", "Keene", "Tatum", "Morley", "Fenwick", "Alden", "Crowe", "Bishop", "Harlow", "Nash", "Pitts"];
const STREETS = ["Copperline Road", "Ridge Mineral Lane", "Northfork Drive", "Caddo Ridge Road", "Pecos Trail", "Ironwood Court", "Mesa Verde Avenue", "Blackwood Street", "Sabine Range Road", "Trinity Fork Lane"];
const SURVEYS = ["C. Hale", "A. Quint", "J. Calder", "S. Ellison", "M. Pembrook", "R. Voss", "E. Lang", "N. Odell", "P. Serrano", "T. Broussard"];
const CITIES: Record<string, string> = {
  Caddo: "Shreveport", DeSoto: "Mansfield", Bossier: "Benton", "Red River": "Coushatta", Panola: "Carthage", Harrison: "Marshall", Shelby: "Center", Sabine: "Hemphill", Midland: "Midland", Martin: "Stanton", Howard: "Big Spring", Reeves: "Pecos", Loving: "Mentone", Ward: "Monahans", Glasscock: "Garden City", Reagan: "Big Lake", Karnes: "Karnes City", DeWitt: "Cuero", Gonzales: "Gonzales", "La Salle": "Cotulla", McMullen: "Tilden", Webb: "Laredo", Dimmit: "Carrizo Springs", "Live Oak": "George West", Tarrant: "Fort Worth", Wise: "Decatur", Denton: "Denton", Johnson: "Cleburne", Parker: "Weatherford",
};

export interface World {
  opportunities: OpportunityDetail[];
  wells: Well[];
  owners: Owner[];
  deals: PipelineDeal[];
  outreach: OutreachDraft[];
  agents: AgentInfo[];
  sources: DataSourceInfo[];
  activity: ActivityEvent[];
  dailyPrices: PricePoint[];
  monthlyPrices: PricePoint[];
}

function iso(ms: number) {
  return new Date(ms).toISOString();
}

function daysAgo(days: number, hours = 15) {
  return iso(AS_OF_MS - days * 86400000 - hours * 3600000);
}

function monthKeys() {
  const keys: string[] = [];
  for (let index = 23; index >= 0; index -= 1) {
    const date = new Date(Date.UTC(2026, 10 - index, 1));
    keys.push(`${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`);
  }
  return keys;
}

function walk(rng: Rng, start: number, end: number, count: number, vol: number) {
  const raw = [start];
  for (let index = 1; index < count; index += 1) raw.push(Math.max(0.5, raw[index - 1]! * (1 + rng.float(-vol, vol))));
  const shift = end - raw[count - 1]!;
  return raw.map((value, index) => Math.round((value + shift * (index / (count - 1))) * 100) / 100);
}

function familyOf(name: string) {
  return name.replace(/^The Estate of /, "").replace(/ Family Trust$/, "").replace(/ Mineral Holdings$/, "").split(" ").pop() ?? "Hale";
}

function salutation(owner: Owner) {
  if (owner.entityType === "estate") return "Personal Representative";
  if (owner.entityType === "trust") return "Trustee";
  if (owner.entityType === "company") return "Acquisitions Manager";
  return owner.name.split(" ")[0] ?? owner.name;
}

export function buildWorld(seed = 20261207): World {
  const rng = new Rng(seed);
  const months = monthKeys();
  const monthlyWti = walk(rng, 79.4, BASE_WTI, 24, 0.035);
  const monthlyHh = walk(rng, 2.62, BASE_HH, 24, 0.055);
  const monthlyPrices = months.map((date, index) => ({ date, wti: monthlyWti[index]!, hh: monthlyHh[index]! }));
  const dailyWti = walk(rng, BASE_WTI - 2.4, BASE_WTI, 30, 0.012);
  const dailyHh = walk(rng, BASE_HH - 0.18, BASE_HH, 30, 0.02);
  const dailyPrices = dailyWti.map((wti, index) => ({
    date: iso(AS_OF_MS - (29 - index) * 86400000).slice(0, 10),
    wti,
    hh: dailyHh[index]!,
  }));

  const owners = buildOwners(rng);
  const usedApi = new Set<string>();
  const built = buildOpportunities(rng, owners, monthlyPrices, usedApi);
  const wells = [...built.wells, ...buildContextWells(rng, usedApi, 600 - built.wells.length)];
  finalizeSpatial(built.opportunities, wells, owners);
  applyHomeAddresses(rng, owners, built.opportunities);
  const deals = buildDeals(rng, built.opportunities, owners);
  const outreach = buildOutreach(rng, built.opportunities, owners, deals);
  const agents = buildAgents(rng, built.opportunities.length, wells.length, owners.length);
  const sources = buildSources(wells.length);
  const activity = buildActivity(built.opportunities, wells);

  return {
    opportunities: built.opportunities,
    wells,
    owners,
    deals,
    outreach,
    agents,
    sources,
    activity,
    dailyPrices,
    monthlyPrices,
  };
}

function buildOwners(rng: Rng): Owner[] {
  const owners: Owner[] = [];
  for (let index = 0; index < 180; index += 1) {
    const first = rng.pick(FIRST);
    const last = rng.pick(LAST);
    const roll = rng.next();
    const entityType = roll < 0.62 ? "individual" : roll < 0.78 ? "estate" : roll < 0.92 ? "trust" : "company";
    const name =
      entityType === "individual"
        ? `${first}${rng.chance(0.3) ? ` ${rng.pick(["A", "J", "M", "R"])}.` : ""} ${last}`
        : entityType === "estate"
          ? `The Estate of ${first} ${last}`
          : entityType === "trust"
            ? `${last} Family Trust`
            : `${last} Mineral Holdings`;
    const signals = new Set<SellerSignal>();
    if (entityType === "estate" || rng.chance(0.28)) signals.add("inherited");
    if (entityType === "estate" || rng.chance(0.16)) signals.add("probate");
    if (rng.chance(0.22)) signals.add("absentee");
    if (rng.chance(0.18)) signals.add("out-of-state");
    if (rng.chance(0.1)) signals.add("unclaimed");
    if (entityType === "individual" && rng.chance(0.18)) signals.add("elderly");
    const remote = signals.has("out-of-state") || signals.has("absentee");
    const area = remote ? rng.pick(["720", "404", "615", "918"]) : rng.pick(["318", "903", "432", "830", "817"]);
    const phoneStatus = rng.weighted(["verified", "probable", "unverified"] as const, [6, 3, 1]);
    const phone = `(${area}) 555-${String(rng.int(100, 199)).padStart(4, "0")}`;
    const emailLocal = `${first}.${last}`.toLowerCase();
    const email = `${emailLocal}${rng.int(2, 90)}@mail.test`;
    const phones: ContactPoint[] = [
      {
        id: `PH-${index}-1`,
        kind: "phone",
        value: phone,
        masked: `(${area}) 555-••••`,
        status: phoneStatus,
        source: phoneStatus === "verified" ? "Contact Verification Agent · carrier match" : "Clerk index · probable match",
        asOf: daysAgo(rng.int(4, 240)),
      },
    ];
    const emails: ContactPoint[] = [
      {
        id: `EM-${index}-1`,
        kind: "email",
        value: email,
        masked: `${emailLocal.slice(0, 1)}••••@mail.test`,
        status: rng.chance(0.45) ? "verified" : "probable",
        source: "Contact Verification Agent",
        asOf: daysAgo(rng.int(4, 200)),
      },
    ];
    const history = rng.chance(0.48)
      ? Array.from({ length: rng.int(1, 3) }, (_, event) => ({
          id: `CH-${index}-${event}`,
          date: daysAgo(rng.int(12, 200)),
          channel: rng.pick(["Phone", "Letter", "Email"]),
          note: rng.pick([
            "Introduced EDGE Energy and asked whether the interest is something the family would sell.",
            "Confirmed the mailing address on the division order.",
            "Owner asked for the legal description before any number was discussed.",
            "Left a message. No price was quoted.",
          ]),
          outcome: rng.pick(["No answer", "Voicemail left", "Requested the deed", "Asked for email only", "Call back next week"]),
        }))
      : [];
    owners.push({
      id: `OWN-${1001 + index}`,
      name,
      entityType,
      doNotContact: rng.chance(0.04),
      sellerSignals: [...signals],
      addresses: [],
      phones,
      emails,
      relatives: [],
      contactHistory: history,
      opportunityIds: [],
    });
  }

  const groups = new Map<string, Owner[]>();
  owners.forEach((owner) => {
    const family = familyOf(owner.name);
    groups.set(family, [...(groups.get(family) ?? []), owner]);
  });
  groups.forEach((group) => {
    if (group.length < 2) return;
    const relations = ["sibling", "cousin", "child", "co-trustee", "spouse"];
    group.forEach((owner, index) => {
      const other = group[(index + 1) % group.length];
      if (!other || other.id === owner.id) return;
      owner.relatives.push({ ownerId: other.id, name: other.name, relation: relations[index % relations.length]! });
    });
  });
  return owners;
}

function buildOpportunities(rng: Rng, owners: Owner[], monthlyPrices: PricePoint[], usedApi: Set<string>) {
  const primaries = [...owners];
  for (let index = primaries.length - 1; index > 0; index -= 1) {
    const swap = rng.int(0, index);
    [primaries[index], primaries[swap]] = [primaries[swap]!, primaries[index]!];
  }
  const primaryPlan = Array.from({ length: 250 }, (_, index) => primaries[index % primaries.length]!);
  const opportunities: OpportunityDetail[] = [];
  const wells: Well[] = [];
  const sequence: Record<BasinId, number> = { haynesville: 1000, permian: 1000, "eagle-ford": 1000, barnett: 1000 };
  const weights = [80, 75, 55, 40];

  for (let index = 0; index < 250; index += 1) {
    const county = rng.weighted(COUNTIES, COUNTIES.map((item) => weights[["haynesville", "permian", "eagle-ford", "barnett"].indexOf(item.basin)]!));
    const basin = county.basin;
    sequence[basin] += 1;
    const assetId = `EDG-${basin === "haynesville" ? "HV" : basin === "permian" ? "PB" : basin === "eagle-ford" ? "EF" : "BN"}-${sequence[basin]}`;
    const assetType = rng.weighted<AssetType>(["royalty", "mineral", "orri", "working-interest"], [42, 30, 16, 12]);
    const producing = rng.chance(basin === "barnett" ? 0.52 : basin === "permian" ? 0.7 : 0.64);
    const unitAcres = rng.weighted([640, 1280, 320], [6, 2, 1]);
    let nra = Math.round((2.6 + Math.pow(rng.next(), 1.15) * 32) * 100) / 100;
    if (rng.chance(0.07)) nra = Math.round(nra * rng.float(2, 2.8) * 100) / 100;
    if (assetType === "working-interest") nra = Math.round(nra * 1.35 * 100) / 100;
    const royaltyCap = assetType === "working-interest" ? 0.45 : 0.18;
    if (nra > unitAcres * royaltyCap) nra = Math.round(unitAcres * rng.float(0.02, royaltyCap) * 100) / 100;
    const royaltyRate = assetType === "working-interest" ? 0.25 : rng.weighted([0.1875, 0.2, 0.25, 0.125], [4, 3, 2, 2]);
    const netMineralAcres = assetType === "working-interest" ? nra : Math.round((nra / royaltyRate) * 100) / 100;
    const nri = assetType === "working-interest" ? (nra / unitAcres) * 0.75 : nra / unitAcres;
    const grossAcres = Math.round((netMineralAcres / rng.float(0.22, 0.92)) * 10) / 10;
    const ageMonths = producing ? rng.int(24, basin === "barnett" ? 90 : 58) : 0;
    const delayMonths = producing ? 0 : rng.int(4, 12);
    const riskFactor = producing ? 1 : rng.float(0.48, 0.7);
    const diAnnual = basin === "barnett" ? rng.float(0.28, 0.48) : rng.float(0.48, 0.76);
    const bFactor = rng.float(0.85, 1.3);
    const oilShare = basin === "permian" ? rng.float(0.58, 0.8) : basin === "eagle-ford" ? rng.float(0.38, 0.66) : basin === "barnett" ? rng.float(0.08, 0.2) : rng.float(0.04, 0.12);
    const target = rng.float(...targetRevenue(basin)) * (producing ? 1 : 0.8);
    const life = producing ? ageMonths : 0;
    const dailyRevenue = target / DAYS_PER_MONTH;
    const currentOil = (dailyRevenue * oilShare) / BASE_WTI;
    const currentGas = (dailyRevenue * (1 - oilShare)) / BASE_HH;
    const t = life / 12;
    const growth = bFactor <= 0.001 ? Math.exp(diAnnual * t) : Math.pow(1 + bFactor * diAnnual * t, 1 / bFactor);
    const grossOilQiPerDay = currentOil * growth;
    const grossGasQiPerDay = currentGas * growth;
    const economics = {
      ageMonths,
      forecastOrigin: producing ? ageMonths + 1 : 0,
      diAnnual,
      bFactor,
      nri,
      delayMonths,
      riskFactor,
      grossOilQiPerDay,
      grossGasQiPerDay,
      baseWti: BASE_WTI,
      baseHenryHub: BASE_HH,
      netback: NETBACK,
      marketFactor: rng.float(0.82, 0.94),
      waterCut: basin === "permian" ? rng.float(1.8, 3.8) : rng.float(0.35, 1.4),
      history: [] as OpportunityDetail["economics"]["history"],
    };
    if (producing) {
      economics.history = monthlyPrices.map((price, month) => {
        const lifeIndex = ageMonths - 23 + month;
        const noise = 1 + Math.sin((index + 1) * (month + 3)) * 0.035;
        const oilBbl = monthRate(grossOilQiPerDay, diAnnual, bFactor, lifeIndex) * DAYS_PER_MONTH * noise;
        const gasMcf = monthRate(grossGasQiPerDay, diAnnual, bFactor, lifeIndex) * DAYS_PER_MONTH * noise;
        const waterBbl = oilBbl * economics.waterCut + gasMcf * 0.012;
        return {
          month: price.date,
          oilBbl,
          gasMcf,
          waterBbl,
          wti: price.wti,
          hh: price.hh,
          netCash: (oilBbl * price.wti + gasMcf * price.hh) * nri * NETBACK,
        };
      });
    }
    let flows = projectAsset(economics).netCash;
    let headlines = headlineFromFlows(flows, economics.marketFactor, rng.float(0.84, 0.95));
    if (headlines.estimatedValue < 40000 || headlines.estimatedValue > 4200000) {
      const target = headlines.estimatedValue < 40000 ? rng.float(42000, 90000) : rng.float(1800000, 3800000);
      const scale = target / Math.max(headlines.estimatedValue, 1);
      economics.grossOilQiPerDay *= scale;
      economics.grossGasQiPerDay *= scale;
      economics.history = economics.history.map((month) => ({
        ...month,
        oilBbl: month.oilBbl * scale,
        gasMcf: month.gasMcf * scale,
        waterBbl: month.waterBbl * scale,
        netCash: month.netCash * scale,
      }));
      flows = projectAsset(economics).netCash;
      headlines = headlineFromFlows(flows, economics.marketFactor, headlines.recommendedOffer / Math.max(headlines.estimatedValue, 1));
    }
    const primary = primaryPlan[index]!;
    const splits: OwnerSplit[] = [{ ownerId: primary.id, share: 1 }];
    if (rng.chance(0.3)) {
      const second = rng.pick(owners.filter((owner) => owner.id !== primary.id));
      const share = rng.float(0.22, 0.48);
      splits[0]!.share = 1 - share;
      splits.push({ ownerId: second.id, share });
      if (rng.chance(0.22)) {
        const third = rng.pick(owners.filter((owner) => !splits.some((split) => split.ownerId === owner.id)));
        const thirdShare = splits[1]!.share * 0.4;
        splits[1]!.share -= thirdShare;
        splits.push({ ownerId: third.id, share: thirdShare });
      }
    }
    splits.forEach((split) => {
      const owner = owners.find((item) => item.id === split.ownerId);
      if (owner && !owner.opportunityIds.includes(assetId)) owner.opportunityIds.push(assetId);
    });
    const sellerSignals = [...new Set(splits.flatMap((split) => owners.find((owner) => owner.id === split.ownerId)?.sellerSignals ?? []))];
    if (splits.length > 1 && !sellerSignals.includes("fragmented")) sellerSignals.push("fragmented");
    const lat = county.lat + rng.float(-county.spread, county.spread) * 0.72;
    const lng = county.lng + rng.float(-county.spread, county.spread) * 0.72;
    const operator = rng.pick(OPERATORS);
    const formation = rng.pick(FORMATIONS[basin]);
    const legal = legalDescription(rng, county);
    const linked = producing ? (rng.chance(0.15) ? 3 : rng.int(1, 2)) : rng.chance(0.4) ? 1 : 0;
    const linkedWells: Well[] = [];
    for (let wellIndex = 0; wellIndex < linked; wellIndex += 1) {
      const share = 1 / linked;
      const status: WellStatus = producing ? "producing" : "permitted";
      const wellLat = lat + rng.float(-0.04, 0.04);
      const wellLng = lng + rng.float(-0.04, 0.04);
      const oilNow = monthRate(economics.grossOilQiPerDay, diAnnual, bFactor, producing ? ageMonths : 0) * share;
      const gasNow = monthRate(economics.grossGasQiPerDay, diAnnual, bFactor, producing ? ageMonths : 0) * share;
      linkedWells.push(
        makeWell(rng, usedApi, {
          county,
          operator,
          formation,
          status,
          lat: wellLat,
          lng: wellLng,
          opportunityId: assetId,
          lease: `${familyOf(primary.name)} ${county.name.split(" ")[0]}`,
          recentOil: producing ? oilNow : null,
          recentGas: producing ? gasNow : null,
          ageMonths,
        }),
      );
    }
    wells.push(...linkedWells);
    const evidenceDays = producing ? rng.int(4, 80) : rng.int(20, 340);
    const lastEvidenceAt = daysAgo(evidenceDays);
    const phone = primary.phones[0]?.status === "verified";
    let confidenceScore = 46 + (producing ? 16 : 0) + (evidenceDays < 70 ? 14 : evidenceDays < 180 ? 6 : 0) + (phone ? 8 : 0) + (sellerSignals.includes("probate") ? 4 : 0);
    confidenceScore = clamp(confidenceScore + rng.int(-3, 3), 38, 96);
    const level: ConfidenceLevel = confidenceScore >= 80 ? "high" : confidenceScore >= 62 ? "medium" : "low";
    const confidence = buildConfidence(level, confidenceScore, county, producing, sellerSignals, lastEvidenceAt);
    const detail: OpportunityDetail = {
      id: assetId,
      assetId,
      name: `${county.name} ${assetType === "working-interest" ? "WI" : assetType === "orri" ? "ORRI" : assetType === "mineral" ? "Minerals" : "Royalty"}`,
      basin,
      state: county.state,
      county: county.name,
      countyKind: county.kind,
      assetType,
      producing,
      legalDescription: legal,
      operator,
      formation,
      nra,
      nri,
      grossAcres,
      netMineralAcres,
      royaltyRate,
      unitAcres,
      ...headlines,
      score: 0,
      scoreParts: {
        irr: headlines.irr,
        payoutMonths: headlines.payoutMonths,
        confidenceScore,
        signalCount: sellerSignals.length,
        nearestPermitMiles: 12,
        evidenceAgeDays: evidenceDays,
      },
      confidence,
      sellerSignals,
      ownerIds: splits.map((split) => split.ownerId),
      primaryOwnerId: primary.id,
      primaryOwnerName: primary.name,
      ownerSplits: splits,
      wellCount: linkedWells.length,
      lat,
      lng,
      discoveredAt: daysAgo(Math.floor(Math.pow(rng.next(), 0.7) * 320)),
      lastEvidenceAt,
      nearestPermitMiles: 12,
      lastNetCash: economics.history.at(-1)?.netCash ?? 0,
      pipelineStage: null,
      headline: "",
      thesis: "",
      bullets: [],
      economics,
      chain: [],
      documents: [],
      audit: [],
      nearby: [],
      offset: { wellCount: 0, avgOilBblPerDay: 0, avgGasMcfPerDay: 0 },
      wells: linkedWells,
    };
    opportunities.push(detail);
  }
  return { opportunities, wells };
}

function targetRevenue(basin: BasinId): [number, number] {
  if (basin === "haynesville") return [220000, 900000];
  if (basin === "permian") return [260000, 1100000];
  if (basin === "eagle-ford") return [180000, 780000];
  return [120000, 320000];
}

function legalDescription(rng: Rng, county: CountyRef) {
  if (county.state === "LA") {
    return `Section ${rng.int(1, 36)}, Township ${rng.int(11, 23)}N, Range ${rng.int(11, 16)}W, ${county.name} Parish, Louisiana`;
  }
  if (county.basin === "permian") {
    return `Section ${rng.int(1, 36)}, Block ${rng.int(1, 44)}, ${rng.pick(SURVEYS)} Survey, ${county.name} County, Texas`;
  }
  return `Abstract ${rng.int(48, 1860)}, ${rng.pick(SURVEYS)} Survey, ${county.name} County, Texas`;
}

function makeWell(
  rng: Rng,
  usedApi: Set<string>,
  input: {
    county: CountyRef;
    operator: string;
    formation: string;
    status: WellStatus;
    lat: number;
    lng: number;
    opportunityId: string | null;
    lease: string;
    recentOil: number | null;
    recentGas: number | null;
    ageMonths: number;
  },
): Well {
  const stateCode = input.county.state === "TX" ? "42" : "17";
  let api = "";
  do {
    api = `${stateCode}-${input.county.code}-${rng.int(10000, 99999)}`;
  } while (usedApi.has(api));
  usedApi.add(api);
  const permitDays = input.status === "producing" ? input.ageMonths * 30 + 40 : rng.int(3, 360);
  const bearingBase = input.county.basin === "haynesville" ? 172 : input.county.basin === "permian" ? 8 : input.county.basin === "eagle-ford" ? 154 : 324;
  const toe = destination(input.lat, input.lng, bearingBase + rng.float(-16, 16), rng.float(0.9, 2.3));
  return {
    id: `WEL-${api}`,
    api,
    name: `${input.lease} ${rng.int(1, 5)}H`,
    basin: input.county.basin,
    state: input.county.state,
    county: input.county.name,
    operator: input.operator,
    status: input.status,
    lat: input.lat,
    lng: input.lng,
    permitDate: daysAgo(permitDays),
    spudDate: input.status === "permitted" ? null : daysAgo(Math.max(10, permitDays - 20)),
    completionDate: input.status === "producing" ? daysAgo(input.ageMonths * 30) : null,
    lateral: input.status === "plugged" ? [] : [[input.lng, input.lat], toe],
    opportunityId: input.opportunityId,
    formation: input.formation,
    recentOilBblPerDay: input.recentOil,
    recentGasMcfPerDay: input.recentGas,
  };
}

function buildContextWells(rng: Rng, usedApi: Set<string>, count: number) {
  const wells: Well[] = [];
  const statuses: WellStatus[] = ["permitted", "permitted", "permitted", "drilling", "duc", "plugged", "producing"];
  for (let index = 0; index < count; index += 1) {
    const county = rng.pick(COUNTIES);
    const status = rng.pick(statuses);
    const lat = county.lat + rng.float(-county.spread, county.spread) * 0.8;
    const lng = county.lng + rng.float(-county.spread, county.spread) * 0.8;
    wells.push(
      makeWell(rng, usedApi, {
        county,
        operator: rng.pick(OPERATORS),
        formation: rng.pick(FORMATIONS[county.basin]),
        status,
        lat,
        lng,
        opportunityId: null,
        lease: `${rng.pick(LAST)} ${county.name.split(" ")[0]}`,
        recentOil: status === "producing" ? rng.float(20, 480) : null,
        recentGas: status === "producing" ? rng.float(400, 9000) : null,
        ageMonths: rng.int(6, 70),
      }),
    );
  }
  return wells;
}

function buildConfidence(
  level: ConfidenceLevel,
  score: number,
  county: CountyRef,
  producing: boolean,
  signals: SellerSignal[],
  asOf: string,
): Confidence {
  const agency = county.state === "LA" ? "Louisiana SONRIS" : "Texas Railroad Commission";
  const sources = [
    { name: agency, detail: "Well header, permit, and completion identifiers" },
    { name: county.kind === "parish" ? "Parish clerk" : "County clerk", detail: "Deed and legal description image" },
  ];
  if (producing) sources.push({ name: "Northstar production feed", detail: "Monthly oil, gas, and water volumes" });
  if (signals.includes("probate") || signals.includes("inherited")) {
    sources.push({ name: "Probate Agent", detail: "Succession or estate filing matched to the deed name" });
  }
  sources.push({ name: "Valuation Agent", detail: "10-year pre-tax decline case on the base price deck" });
  return { level, score, asOf, sources };
}

function finalizeSpatial(opportunities: OpportunityDetail[], wells: Well[], owners: Owner[]) {
  const ownerName = new Map(owners.map((owner) => [owner.id, owner.name]));
  const permits = wells.filter((well) => well.status === "permitted" || well.status === "drilling");
  opportunities.forEach((opportunity) => {
    let nearest = 40;
    permits.forEach((well) => {
      if (well.basin !== opportunity.basin) return;
      nearest = Math.min(nearest, haversineMiles(opportunity.lat, opportunity.lng, well.lat, well.lng));
    });
    opportunity.nearestPermitMiles = Math.round(nearest * 10) / 10;
    opportunity.scoreParts.nearestPermitMiles = opportunity.nearestPermitMiles;
    opportunity.score = scoreParts(opportunity.scoreParts);
    const nearby = wells
      .filter((well) => well.opportunityId !== opportunity.id && well.basin === opportunity.basin)
      .map((well) => ({
        well,
        distance: haversineMiles(opportunity.lat, opportunity.lng, well.lat, well.lng),
      }))
      .filter((item) => item.distance <= 12)
      .sort((a, b) => a.distance - b.distance)
      .slice(0, 8);
    opportunity.nearby = nearby.map(({ well, distance }) => ({
      id: well.id,
      api: well.api,
      name: well.name,
      status: well.status,
      operator: well.operator,
      distanceMiles: Math.round(distance * 10) / 10,
      permitDate: well.permitDate,
      recentOilBblPerDay: well.recentOilBblPerDay,
      recentGasMcfPerDay: well.recentGasMcfPerDay,
    }));
    const producingNearby = opportunity.nearby.filter((well) => well.status === "producing" && well.recentGasMcfPerDay != null);
    opportunity.offset = {
      wellCount: producingNearby.length,
      avgOilBblPerDay: producingNearby.length ? producingNearby.reduce((total, well) => total + (well.recentOilBblPerDay ?? 0), 0) / producingNearby.length : 0,
      avgGasMcfPerDay: producingNearby.length ? producingNearby.reduce((total, well) => total + (well.recentGasMcfPerDay ?? 0), 0) / producingNearby.length : 0,
    };
  });

  const fresh = opportunities
    .filter((opportunity) => opportunity.score >= 70)
    .sort((a, b) => b.score - a.score)
    .slice(6, 20);
  fresh.forEach((opportunity, index) => {
    opportunity.discoveredAt = iso(AS_OF_MS - (40 + index * 70) * 60000);
  });

  opportunities.forEach((opportunity) => narrate(opportunity, ownerName));
}

function narrate(opportunity: OpportunityDetail, ownerName: Map<string, string>) {
  const place = formatShortPlace(opportunity.county, opportunity.countyKind);
  const kind = opportunity.assetType === "working-interest" ? "working interest" : opportunity.assetType === "orri" ? "overriding royalty" : opportunity.assetType === "mineral" ? "mineral interest" : "royalty interest";
  opportunity.headline = `${place} · ${formatMoney(opportunity.estimatedValue, true)} est. · ${formatPct(opportunity.irr)} IRR`;
  opportunity.bullets = [
    {
      text: `${opportunity.producing ? "Producing" : "Undeveloped"} ${kind}, ${opportunity.nra.toFixed(2)} ${opportunity.assetType === "working-interest" ? "net acres" : "NRA"}, in ${opportunity.legalDescription}.`,
      source: opportunity.state === "LA" ? "Deed/OCR Agent · parish clerk" : "Deed/OCR Agent · county clerk",
    },
    {
      text: `PV10 ${formatMoney(opportunity.pv10)} and PV15 ${formatMoney(opportunity.pv15)} on a flat $${BASE_WTI.toFixed(2)} WTI / $${BASE_HH.toFixed(2)} Henry Hub deck. Market value is ${(opportunity.economics.marketFactor * 100).toFixed(0)}% of PV10. Recommended offer ${formatMoney(opportunity.recommendedOffer)}.`,
      source: "Valuation Agent",
    },
    {
      text: `At that offer the case implies ${formatPct(opportunity.irr)} pre-tax IRR, a ${opportunity.payoutMonths}-month payout, and a ${opportunity.multiple.toFixed(2)}× cash multiple over 10 years.`,
      source: "Valuation Agent",
    },
    opportunity.producing
      ? {
          text: `Last reported month netted ${formatMoney(opportunity.lastNetCash)} across ${opportunity.wellCount} well${opportunity.wellCount === 1 ? "" : "s"} operated by ${opportunity.operator}.`,
          source: "Production Agent · Northstar feed",
        }
      : {
          text: `No reported production. The development case waits ${opportunity.economics.delayMonths} months and risks volumes to ${(opportunity.economics.riskFactor * 100).toFixed(0)}% of the offset initial rate.`,
          source: "Valuation Agent",
        },
  ];
  if (opportunity.nearestPermitMiles <= 12) {
    opportunity.bullets.push({
      text: `Nearest permit or active drill is ${opportunity.nearestPermitMiles.toFixed(1)} miles from the tract.`,
      source: opportunity.state === "LA" ? "Permit Agent · SONRIS" : "Permit Agent · Texas RRC",
    });
  }
  if (opportunity.sellerSignals.length) {
    opportunity.bullets.push({
      text: `Seller signals on the offered interest: ${opportunity.sellerSignals.map((signal) => signalLabel(signal)).join(", ")}.`,
      source: "Ownership Matching Agent",
    });
  }
  opportunity.thesis = `${opportunity.assetId} is a ${kind} in ${place} (${opportunity.formation}), operated by ${opportunity.operator}. ${
    opportunity.producing
      ? `Production is on a fitted hyperbolic decline, and the recommended offer of ${formatMoney(opportunity.recommendedOffer)} sits under the ${formatMoney(opportunity.estimatedValue)} market value.`
      : `The interest is undeveloped, so value is a risked development case rather than a producing decline.`
  } Model confidence is ${opportunity.confidence.level}.`;
  opportunity.chain = buildChain(opportunity, ownerName);
  opportunity.documents = buildDocuments(opportunity);
  opportunity.audit = opportunity.bullets.map((bullet, index) => ({
    id: `${opportunity.id}-AUD-${index + 1}`,
    at: iso(AS_OF_MS - (index + 1) * 3600000 * 5),
    agent: bullet.source.split("·")[0]!.trim(),
    finding: bullet.text,
    source: bullet.source,
    confidence: opportunity.confidence.level,
  }));
}

function buildChain(opportunity: OpportunityDetail, ownerName: Map<string, string>): ChainNode[] {
  const family = familyOf(ownerName.get(opportunity.primaryOwnerId) ?? "Hale");
  const root: ChainNode = {
    id: `${opportunity.id}-chain-root`,
    name: `Prior grantor · ${family}`,
    role: "Original mineral owner",
    share: null,
    parentId: null,
    note: "Taken from the deed chain. This person is not a contact.",
  };
  const nodes = [root];
  const inherited = opportunity.sellerSignals.includes("inherited") || opportunity.sellerSignals.includes("probate");
  const parentId = inherited
    ? `${opportunity.id}-chain-estate`
    : root.id;
  if (inherited) {
    nodes.push({
      id: parentId,
      name: `Estate / succession of ${family}`,
      role: "Probate or succession",
      share: null,
      parentId: root.id,
      note: "Matched by the Probate Agent. Confirm the judgment before outreach.",
    });
  }
  opportunity.ownerSplits.forEach((split, index) => {
    nodes.push({
      id: `${opportunity.id}-chain-${index}`,
      name: ownerName.get(split.ownerId) ?? split.ownerId,
      role: index === 0 ? "Offered interest · primary" : "Offered interest",
      share: split.share,
      parentId,
      ownerId: split.ownerId,
      note: `${(split.share * 100).toFixed(1)}% of the interest being offered.`,
    });
  });
  return nodes;
}

function buildDocuments(opportunity: OpportunityDetail): SourceDocument[] {
  const docs: SourceDocument[] = [
    {
      id: `${opportunity.id}-deed`,
      title: `Mineral deed · ${opportunity.county}`,
      type: "deed",
      date: daysAgo(rngFree(opportunity, 400, 2400)),
      pages: 4,
      source: opportunity.state === "LA" ? "Parish clerk image" : "County clerk image",
      excerpt: opportunity.legalDescription,
      ocrFields: [
        { label: "Legal description", value: opportunity.legalDescription, confidence: "high" },
        { label: "County / parish", value: opportunity.county, confidence: "high" },
        { label: "Gross acres recited", value: opportunity.grossAcres.toFixed(1), confidence: "medium" },
      ],
    },
  ];
  if (opportunity.producing) {
    docs.push({
      id: `${opportunity.id}-do`,
      title: `Division order · ${opportunity.operator}`,
      type: "division-order",
      date: opportunity.lastEvidenceAt,
      pages: 6,
      source: "Division order library",
      excerpt: `Decimal interest ${opportunity.nri.toFixed(6)} in the ${opportunity.formation}.`,
      ocrFields: [
        { label: "Decimal interest", value: opportunity.nri.toFixed(6), confidence: "high" },
        { label: "Operator", value: opportunity.operator, confidence: "high" },
        { label: "Formation", value: opportunity.formation, confidence: "medium" },
      ],
    });
  }
  if (opportunity.sellerSignals.includes("probate") || opportunity.sellerSignals.includes("inherited")) {
    docs.push({
      id: `${opportunity.id}-probate`,
      title: `Succession / probate extract · ${opportunity.county}`,
      type: "probate",
      date: daysAgo(rngFree(opportunity, 40, 420)),
      pages: 9,
      source: "Probate Agent",
      excerpt: "Heirs and devisees listed on the filed judgment. Independent confirmation is still required.",
      ocrFields: [
        { label: "Matter", value: `Succession linked to ${opportunity.county}`, confidence: "medium" },
        { label: "Asset", value: opportunity.assetId, confidence: "high" },
      ],
    });
  }
  docs.push({
    id: `${opportunity.id}-permit`,
    title: `Nearby regulatory activity · ${opportunity.county}`,
    type: "permit",
    date: daysAgo(Math.round(opportunity.nearestPermitMiles * 3 + 8)),
    pages: 2,
    source: opportunity.state === "LA" ? "SONRIS" : "Texas RRC",
    excerpt: `Nearest permit or drill is ${opportunity.nearestPermitMiles.toFixed(1)} miles from the tract.`,
    ocrFields: [
      { label: "Distance", value: `${opportunity.nearestPermitMiles.toFixed(1)} mi`, confidence: "high" },
      { label: "Operator of record", value: opportunity.operator, confidence: "medium" },
    ],
  });
  return docs;
}

function rngFree(opportunity: OpportunityDetail, min: number, max: number) {
  const hash = opportunity.assetId.split("").reduce((total, char) => total + char.charCodeAt(0), 0);
  return min + (hash % (max - min));
}

function applyHomeAddresses(rng: Rng, owners: Owner[], opportunities: OpportunityDetail[]) {
  owners.forEach((owner) => {
    const interest = opportunities.find((opportunity) => opportunity.primaryOwnerId === owner.id) ?? opportunities.find((opportunity) => opportunity.ownerIds.includes(owner.id));
    const county = interest ? COUNTIES.find((item) => item.name === interest.county && item.state === interest.state) : rng.pick(COUNTIES);
    const remote = owner.sellerSignals.includes("out-of-state") || owner.sellerSignals.includes("absentee");
    const remoteCity = rng.pick([
      ["Denver", "CO"],
      ["Atlanta", "GA"],
      ["Phoenix", "AZ"],
      ["Nashville", "TN"],
      ["Tulsa", "OK"],
    ] as const);
    const localCity = county ? CITIES[county.name] ?? county.name : "Midland";
    const localState = county?.state ?? "TX";
    const street = `${rng.int(120, 2480)} ${rng.pick(STREETS)}`;
    const value = remote ? `${street}, ${remoteCity[0]}, ${remoteCity[1]}` : `${street}, ${localCity}, ${localState}`;
    const status = owner.phones[0]?.status === "verified" ? "verified" : "probable";
    owner.addresses = [
      {
        id: `${owner.id}-addr`,
        kind: "address",
        value,
        masked: `•••• ${street.split(" ").slice(1).join(" ")}, ${remote ? remoteCity[0] : localCity}`,
        status,
        source: status === "verified" ? "Contact Verification Agent · USPS match" : "Clerk mailing index",
        asOf: owner.phones[0]?.asOf ?? daysAgo(30),
      },
    ];
  });
}

function buildDeals(rng: Rng, opportunities: OpportunityDetail[], owners: Owner[]): PipelineDeal[] {
  const fresh = new Set(
    opportunities
      .filter((opportunity) => Date.parse(opportunity.discoveredAt) > AS_OF_MS - 86400000)
      .map((opportunity) => opportunity.id),
  );
  const pool = opportunities.filter((opportunity) => !fresh.has(opportunity.id)).sort((a, b) => b.score - a.score).slice(0, 40);
  const wonDates = ["2025-03-12", "2025-06-02", "2025-08-19", "2025-11-03", "2026-02-17", "2026-05-08", "2026-08-21", "2026-11-12"];
  let wonCursor = 0;
  const lostReasons = [
    "Seller countered above PV10. Pass and keep the file warm.",
    "Title failed on a missing heir. Closed lost.",
    "Owner said the interest is not for sale.",
  ];
  return pool.map((opportunity, index) => {
    const stage = stageFor(index);
    const owner = owners.find((item) => item.id === opportunity.primaryOwnerId)!;
    opportunity.pipelineStage = stage;
    const entered = stage === "closed-won" ? `${wonDates[wonCursor++]!}T16:00:00.000Z` : daysAgo(rng.int(3, 46));
    const meta = PIPELINE_STAGES.find((item) => item.id === stage)!;
    return {
      id: `DEAL-${1001 + index}`,
      opportunityId: opportunity.id,
      ownerId: owner.id,
      stage,
      offer: Math.round(opportunity.recommendedOffer),
      value: Math.round(opportunity.estimatedValue),
      daysInStage: Math.max(1, Math.round((AS_OF_MS - Date.parse(entered)) / 86400000)),
      nextAction: stage === "closed-lost" ? lostReasons[index % lostReasons.length]! : meta.hint,
      stageEnteredAt: entered,
      closedPrice: stage === "closed-won" ? Math.round(opportunity.recommendedOffer * rng.float(0.98, 1.03)) : null,
      assetId: opportunity.assetId,
      assetName: opportunity.name,
      ownerName: owner.name,
      county: opportunity.county,
      state: opportunity.state,
      basin: opportunity.basin,
      assetType: opportunity.assetType,
      score: opportunity.score,
    };
  });
}

function stageFor(index: number): PipelineStage {
  if (index < 4) return "negotiating";
  if (index < 7) return "offer-sent";
  if (index < 10) return "under-contract";
  if (index < 14) return "outreach-approved";
  if (index < 18) return "contacted";
  if (index < 22) return "valued";
  if (index < 26) return "researched";
  if (index < 29) return "identified";
  if (index < 37) return "closed-won";
  return "closed-lost";
}

function buildOutreach(rng: Rng, opportunities: OpportunityDetail[], owners: Owner[], deals: PipelineDeal[]): OutreachDraft[] {
  const drafts: OutreachDraft[] = [];
  const push = (opportunity: OpportunityDetail, status: OutreachDraft["status"], channel: OutreachDraft["channel"]) => {
    const owner = owners.find((item) => item.id === opportunity.primaryOwnerId);
    if (!owner || owner.doNotContact) return;
    const place = formatShortPlace(opportunity.county, opportunity.countyKind);
    drafts.push({
      id: `OUT-${1001 + drafts.length}`,
      opportunityId: opportunity.id,
      ownerId: owner.id,
      channel,
      subject: `${place} mineral offer · ${opportunity.assetId}`,
      body: letterBody(owner, opportunity, place),
      status,
      scheduledFor: status === "scheduled" ? daysAgo(-rng.int(2, 12)) : null,
      createdAt: daysAgo(rng.int(1, 18)),
      justifications: opportunity.bullets.slice(0, 3),
      ownerName: owner.name,
      assetId: opportunity.assetId,
      assetName: opportunity.name,
      county: opportunity.county,
      state: opportunity.state,
      offer: Math.round(opportunity.recommendedOffer),
      score: opportunity.score,
    });
  };
  deals.filter((deal) => deal.stage === "valued").forEach((deal) => {
    const opportunity = opportunities.find((item) => item.id === deal.opportunityId);
    if (opportunity) push(opportunity, "pending", rng.chance(0.5) ? "letter" : "email");
  });
  opportunities
    .filter((opportunity) => !opportunity.pipelineStage && opportunity.score >= 74 && opportunity.producing)
    .slice(0, 6)
    .forEach((opportunity) => push(opportunity, "pending", "letter"));
  deals.filter((deal) => deal.stage === "outreach-approved").forEach((deal) => {
    const opportunity = opportunities.find((item) => item.id === deal.opportunityId);
    if (opportunity) push(opportunity, "approved", "letter");
  });
  deals.filter((deal) => deal.stage === "contacted").slice(0, 2).forEach((deal) => {
    const opportunity = opportunities.find((item) => item.id === deal.opportunityId);
    if (opportunity) push(opportunity, "scheduled", "email");
  });
  deals.filter((deal) => deal.stage === "closed-lost").slice(0, 2).forEach((deal) => {
    const opportunity = opportunities.find((item) => item.id === deal.opportunityId);
    if (opportunity) push(opportunity, "rejected", "letter");
  });
  return drafts;
}

function letterBody(owner: Owner, opportunity: OpportunityDetail, place: string) {
  return [
    `Dear ${salutation(owner)},`,
    "",
    `EDGE Energy buys mineral, royalty, and related interests in ${place}. Public records list an interest in ${opportunity.legalDescription} that appears to be connected to ${owner.name}.`,
    "",
    `We are prepared to offer ${formatMoney(opportunity.recommendedOffer)} for that interest, subject to title confirmation. The number comes from a 10-year pre-tax model at $${BASE_WTI.toFixed(2)} WTI and $${BASE_HH.toFixed(2)} Henry Hub. It is below our ${formatMoney(opportunity.estimatedValue)} estimate of market value. Modeled pre-tax IRR at this offer is ${formatPct(opportunity.irr)}.`,
    "",
    "This note is a draft for your approval. Nothing is sent, and nothing becomes a binding offer, until you approve it and a purchase agreement is signed. The owner can decline and we will close the file.",
    "",
    "Respectfully,",
    "Alex Moreau",
    "Director of Acquisitions",
    "EDGE Energy",
  ].join("\n");
}

function buildAgents(rng: Rng, opportunities: number, wells: number, owners: number): AgentInfo[] {
  const specs: { id: string; name: string; mandate: string; status: AgentInfo["status"]; records: number; rate: number }[] = [
    { id: "permit", name: "Permit Agent", mandate: "Watches RRC and SONRIS for new permits and drilling starts.", status: "running", records: wells, rate: 0.986 },
    { id: "production", name: "Production Agent", mandate: "Pulls monthly oil, gas, and water and fits the decline.", status: "running", records: opportunities * 24, rate: 0.974 },
    { id: "probate", name: "Probate Agent", mandate: "Matches estates and successions to mineral owners.", status: "running", records: 860, rate: 0.952 },
    { id: "deed", name: "Deed/OCR Agent", mandate: "Reads deeds and division orders into structured fields.", status: "error", records: 1420, rate: 0.901 },
    { id: "owner", name: "Ownership Matching Agent", mandate: "Links fractional interests to a single owner identity.", status: "running", records: owners, rate: 0.968 },
    { id: "contact", name: "Contact Verification Agent", mandate: "Checks addresses, phones, and emails before anyone can be contacted.", status: "idle", records: owners * 3, rate: 0.944 },
    { id: "value", name: "Valuation Agent", mandate: "Runs PV10, offer, IRR, and payout for every qualified tract.", status: "running", records: opportunities, rate: 0.991 },
    { id: "report", name: "Report Agent", mandate: "Assembles the daily desk brief and the weekly basin note.", status: "idle", records: 48, rate: 0.98 },
  ];
  return specs.map((spec) => ({
    id: spec.id,
    name: spec.name,
    mandate: spec.mandate,
    status: spec.status,
    lastRun: spec.status === "idle" ? daysAgo(1, 2) : daysAgo(0, rng.int(1, 6)),
    recordsProcessed: spec.records,
    successRate: spec.rate,
    cadence: spec.status === "idle" ? "Nightly" : "Every 2 hours",
    history: Array.from({ length: 14 }, (_, index) => ({
      day: iso(AS_OF_MS - (13 - index) * 86400000).slice(5, 10),
      runs: spec.status === "error" && index > 10 ? rng.int(2, 6) : rng.int(8, 18),
      successRate: Math.round((spec.rate - (spec.status === "error" && index > 11 ? 0.08 : 0.01) + rng.float(-0.01, 0.01)) * 1000) / 10,
    })),
    logs:
      spec.status === "error"
        ? [
            { at: daysAgo(0, 3), level: "error", message: "Red River Parish image portal timed out after 30s. Batch paused." },
            { at: daysAgo(0, 5), level: "warn", message: "Retry 2 of 3 queued for 42 deed images." },
            { at: daysAgo(0, 8), level: "info", message: "Parsed 180 division-order decimals before the timeout." },
          ]
        : [
            { at: daysAgo(0, 2), level: "info", message: `Processed ${spec.records.toLocaleString("en-US")} records. Success ${(spec.rate * 100).toFixed(1)}%.` },
            { at: daysAgo(0, 7), level: "info", message: "Checkpoint written. No schema drift." },
          ],
  }));
}

function buildSources(wells: number): DataSourceInfo[] {
  return [
    { id: "rrc", name: "Texas Railroad Commission", coverage: "Permits, completions, production identifiers", status: "healthy", lastSync: daysAgo(0, 2), recordCount: Math.round(wells * 0.72), freshnessHours: 3, errorCount: 0, note: "Nightly full pull plus an hourly permit delta." },
    { id: "sonris", name: "Louisiana SONRIS", coverage: "Haynesville permits and well headers", status: "healthy", lastSync: daysAgo(0, 4), recordCount: Math.round(wells * 0.28), freshnessHours: 5, errorCount: 1, note: "One parish query retried successfully." },
    { id: "clerks", name: "County and parish clerk images", coverage: "Deeds and legal descriptions", status: "delayed", lastSync: daysAgo(1, 2), recordCount: 18640, freshnessHours: 30, errorCount: 4, note: "Red River Parish images are a day behind." },
    { id: "probate", name: "Probate and succession filings", coverage: "Estates, heirs, and judgments", status: "healthy", lastSync: daysAgo(0, 8), recordCount: 4280, freshnessHours: 10, errorCount: 0, note: "Caddo, DeSoto, and Midland were refreshed this morning." },
    { id: "division", name: "Division order library", coverage: "Decimal interests and pay status", status: "healthy", lastSync: daysAgo(0, 6), recordCount: 6120, freshnessHours: 8, errorCount: 0, note: "Used to confirm NRI before an offer is drafted." },
    { id: "northstar", name: "Northstar production feed", coverage: "Monthly oil, gas, and water", status: "healthy", lastSync: daysAgo(0, 5), recordCount: 148000, freshnessHours: 6, errorCount: 0, note: "Fictional commercial feed. Swap the connector in Week 3." },
    { id: "prairie", name: "Prairie Title Plant", coverage: "Runsheets and ownership chains", status: "error", lastSync: daysAgo(2, 1), recordCount: 9900, freshnessHours: 54, errorCount: 12, note: "Vendor export for Harrison County failed checksum." },
    { id: "treasury", name: "State treasurer rolls", coverage: "Unclaimed and suspended mineral proceeds", status: "healthy", lastSync: daysAgo(3, 0), recordCount: 2140, freshnessHours: 72, errorCount: 0, note: "Weekly file. Names are matched, never dialed, from this source alone." },
  ];
}

function buildActivity(opportunities: OpportunityDetail[], wells: Well[]): ActivityEvent[] {
  const top = [...opportunities].sort((a, b) => b.score - a.score)[0];
  const haynesvillePermits = wells.filter((well) => well.basin === "haynesville" && well.status === "permitted").length;
  const caddo = opportunities.find((opportunity) => opportunity.county === "Caddo" && opportunity.sellerSignals.includes("probate"));
  const events: ActivityEvent[] = [
    {
      id: "ACT-1",
      at: iso(AS_OF_MS - 25 * 60000),
      agent: "Permit Agent",
      basin: "haynesville",
      tone: "permitted",
      title: `Permit Agent detected Haynesville permits`,
      detail: `${Math.min(6, haynesvillePermits)} new Haynesville permits cleared the morning delta. The closest sit in Caddo, DeSoto, and Harrison.`,
      href: "/map?basin=haynesville",
    },
    {
      id: "ACT-2",
      at: iso(AS_OF_MS - 70 * 60000),
      agent: "Probate Agent",
      basin: caddo?.basin,
      tone: "pending",
      title: caddo ? `Probate Agent matched heirs in ${caddo.county}` : "Probate Agent matched 3 heirs in Caddo Parish",
      detail: caddo ? `${caddo.assetId} has a succession signal. Outreach stays in the approval queue.` : "Three heir records in Caddo Parish were linked to mineral deeds. None were contacted.",
      href: caddo ? `/assets/${caddo.id}` : "/owners",
    },
    {
      id: "ACT-3",
      at: iso(AS_OF_MS - 3 * 3600000),
      agent: "Valuation Agent",
      basin: top?.basin,
      tone: "positive",
      title: top ? `${top.assetId} revalued at ${formatMoney(top.estimatedValue, true)}` : "Valuation batch finished",
      detail: top ? `Score ${top.score}. Recommended offer ${formatMoney(top.recommendedOffer)} at ${formatPct(top.irr)} pre-tax IRR.` : "The morning valuation batch finished.",
      href: top ? `/assets/${top.id}` : "/opportunities",
    },
    {
      id: "ACT-4",
      at: iso(AS_OF_MS - 5 * 3600000),
      agent: "Production Agent",
      basin: "permian",
      tone: "producing",
      title: "Production Agent posted November volumes",
      detail: "November oil and gas for Permian and Eagle Ford packages is in the decline fit. December is still open.",
      href: "/market",
    },
    {
      id: "ACT-5",
      at: iso(AS_OF_MS - 8 * 3600000),
      agent: "Deed/OCR Agent",
      basin: "haynesville",
      tone: "risk",
      title: "Deed/OCR Agent paused on Red River Parish",
      detail: "The parish image portal timed out. 42 deeds are queued for retry. No fields from that batch were marked high confidence.",
      href: "/agents",
    },
    {
      id: "ACT-6",
      at: iso(AS_OF_MS - 14 * 3600000),
      agent: "Contact Verification Agent",
      tone: "royalty",
      title: "Contact Verification Agent confirmed 18 addresses",
      detail: "USPS-level matches only. Unverified numbers stay masked on the owner record.",
      href: "/owners",
    },
    {
      id: "ACT-7",
      at: iso(AS_OF_MS - 22 * 3600000),
      agent: "Ownership Matching Agent",
      basin: "eagle-ford",
      tone: "royalty",
      title: "Fragmented Karnes interest rolled into one package",
      detail: "Three fractional deeds now point at a single offered interest. The split is visible on the ownership tab.",
      href: "/opportunities",
    },
    {
      id: "ACT-8",
      at: iso(AS_OF_MS - 30 * 3600000),
      agent: "Report Agent",
      tone: "positive",
      title: "Daily desk brief is ready for review",
      detail: "The brief uses the same figures as the Command Center. Export is still a local action.",
      href: "/reports",
    },
  ];
  return events;
}
