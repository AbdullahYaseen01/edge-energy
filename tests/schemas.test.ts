import { describe, expect, it } from "vitest";
import { apiNumberParam, bboxParam, geojsonQuery, permitsQuery, productionParams, tileParams, wellsQuery } from "@/server/api/schemas";

describe("bboxParam", () => {
  it("parses west,south,east,north", () => {
    expect(bboxParam.parse("-94.5,31.8,-93.2,32.9")).toEqual({ west: -94.5, south: 31.8, east: -93.2, north: 32.9 });
  });
  it.each(["-93,31,-94,32", "-94,33,-93,32", "-94,31,-93", "a,b,c,d", "-190,31,-93,32"])("rejects %s", (value) => {
    expect(bboxParam.safeParse(value).success).toBe(false);
  });
});

describe("wellsQuery", () => {
  it("applies defaults and coerces numbers", () => {
    const query = wellsQuery.parse({ page: "2" });
    expect(query).toMatchObject({ page: 2, pageSize: 100, basin: "all", sort: "api", order: "asc" });
  });
  it("accepts one status or a repeated list", () => {
    expect(wellsQuery.parse({ status: "producing" }).status).toEqual(["producing"]);
    expect(wellsQuery.parse({ status: ["producing", "plugged"] }).status).toEqual(["producing", "plugged"]);
    expect(wellsQuery.safeParse({ status: "flowing" }).success).toBe(false);
  });
  it("requires a 5-digit county FIPS and caps page size", () => {
    expect(wellsQuery.safeParse({ county: "365" }).success).toBe(false);
    expect(wellsQuery.safeParse({ county: "48365" }).success).toBe(true);
    expect(wellsQuery.safeParse({ pageSize: "5001" }).success).toBe(false);
  });
  it("rejects impossible dates formats", () => {
    expect(wellsQuery.safeParse({ spudFrom: "12/01/2026" }).success).toBe(false);
  });
});

describe("apiNumberParam", () => {
  it("strips punctuation and keeps the 10-digit stem", () => {
    expect(apiNumberParam.parse("42-365-12345-01-00")).toBe("4236512345");
    expect(apiNumberParam.parse("4236512345")).toBe("4236512345");
  });
  it("rejects short numbers", () => {
    expect(apiNumberParam.safeParse("365-12345").success).toBe(false);
  });
});

describe("permitsQuery", () => {
  it("allows only the 30/90/180-day windows", () => {
    expect(permitsQuery.parse({}).days).toBe(90);
    expect(permitsQuery.parse({ days: "30" }).days).toBe(30);
    expect(permitsQuery.safeParse({ days: "45" }).success).toBe(false);
  });
});

describe("map and production params", () => {
  it("keeps tiles inside their zoom level", () => {
    expect(tileParams.safeParse({ z: "3", x: "7", y: "7" }).success).toBe(true);
    expect(tileParams.safeParse({ z: "3", x: "8", y: "0" }).success).toBe(false);
  });
  it("limits GeoJSON layers", () => {
    expect(geojsonQuery.safeParse({ layer: "owners" }).success).toBe(false);
    expect(geojsonQuery.parse({ layer: "permits" })).toMatchObject({ days: 180, limit: 5000 });
  });
  it("accepts well and lease entities only", () => {
    expect(productionParams.safeParse({ entity: "lease:TX-G-06-281234" }).success).toBe(true);
    expect(productionParams.safeParse({ entity: "well:4236512345" }).success).toBe(true);
    expect(productionParams.safeParse({ entity: "owner:1" }).success).toBe(false);
    expect(productionParams.safeParse({ entity: "lease:1;drop" }).success).toBe(false);
  });
});
