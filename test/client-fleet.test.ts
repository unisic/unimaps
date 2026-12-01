import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { cityOfSide, isFleetCity, localUpdatedAt, readBrygadyCity, type FleetApiResponse } from "../lib/client/fleet";

const res = (updatedAt: number, extra: Partial<FleetApiResponse> = {}): FleetApiResponse =>
  ({ stats: { updatedAt } as FleetApiResponse["stats"], count: 0, vehicles: [], ...extra });

describe("readBrygadyCity", () => {
  // no window here: loadCity() reads as nothing stored
  it("takes any fleet city from ?city=, so a Rybnik side that looks like a GZM key stays in Rybnik", () => {
    assert.equal(readBrygadyCity("?city=rybnik&tabor=3_12"), "rybnik");
    assert.equal(readBrygadyCity("?city=rybnik&tabor=3_JASTRZEBIE_103"), "rybnik");
    assert.equal(readBrygadyCity("?city=gzm"), "gzm");
    assert.equal(readBrygadyCity("?city=ks&tabor=2_EN57AK_-224"), "ks");
    assert.equal(readBrygadyCity("?city=bb&tabor=2_4293"), "bb");
  });

  it("falls back to the side number for a city without a fleet or no city at all, else BB", () => {
    assert.equal(readBrygadyCity("?city=warsaw&tabor=2_4293"), "gzm");
    assert.equal(readBrygadyCity("?tabor=262"), "bb");
    assert.equal(readBrygadyCity("?city=warsaw"), "bb");
    assert.equal(readBrygadyCity(""), "bb");
  });

  it("cityOfSide keeps the old rule; isFleetCity follows cities.json", () => {
    assert.equal(cityOfSide("2_4293"), "gzm");
    assert.equal(cityOfSide("262"), "bb");
    assert.deepEqual(
      ["bb", "gzm", "rybnik", "ks", "warsaw", "constructor", null].map(isFleetCity),
      [true, true, true, true, false, false, false],
    );
  });
});

describe("localUpdatedAt", () => {
  it("maps the server's update time onto a device clock 5 min ahead", () => {
    // updated 10 s before the body was built; the device clock runs 300 s ahead of the server
    assert.equal(localUpdatedAt(res(1000, { serverNow: 1010, receivedAt: 1310 })), 1300);
  });

  it("keeps 0 (no update yet) and falls back to the raw value without a server clock", () => {
    assert.equal(localUpdatedAt(res(0, { serverNow: 1010, receivedAt: 1310 })), 0);
    assert.equal(localUpdatedAt(res(1000)), 1000);
  });
});

describe("rail fleet wording (KS)", () => {
  it("formats the series data and counts trains only for the rail fleet", async () => {
    const { fleetCount, fleetOf, fmtCars, fmtMetres, isRailFleet } = await import("../components/brygady/common");
    assert.equal(fmtMetres(64.97), "64,97 m");
    assert.equal(fmtMetres(75), "75 m");
    assert.deepEqual([1, 3, 5].map(fmtCars), ["1 człon", "3 człony", "5 członów"]);
    assert.deepEqual((["bb", "gzm", "ks"] as const).map((c) => isRailFleet(c)), [false, false, true]);
    assert.equal(fleetCount("ks", 2), "2 pociągi KŚ widziane dziś");
    assert.equal(fleetOf("ks", 40), "40 pociągów widzianych dziś");
    assert.equal(fleetOf("gzm", 40), "40 pojazdów widzianych dziś");
  });
});

describe("vehicle card map link", () => {
  it("keeps the rail network's city, which the map resolves to a page city", async () => {
    const { mapHref } = await import("../components/brygady/common");
    const { resolveCity } = await import("../lib/client/city");
    const ks = mapHref("ks", 50.2576, 19.0174);
    assert.equal(ks, "/?city=ks&map=50.25760,19.01740,16");
    assert.equal(resolveCity(ks.slice(1), null), "gzm");
    assert.equal(resolveCity(ks.slice(1), "rybnik"), "rybnik");
    assert.equal(mapHref("bb", 49.8, 19.05), "/?map=49.80000,19.05000,16");
    assert.equal(mapHref("gzm", 50.2, 19), "/?city=gzm&map=50.20000,19.00000,16");
  });
});

describe("rail number plate", () => {
  it("splits the printed number at its last dash", async () => {
    const { splitRailLabel } = await import("../components/brygady/common");
    assert.deepEqual(splitRailLabel("EN57AKŚ-224"), { series: "EN57AKŚ", unit: "224" });
    assert.deepEqual(splitRailLabel("31WEbc-021"), { series: "31WEbc", unit: "021" });
    assert.deepEqual(splitRailLabel("SA137-012-2"), { series: "SA137-012", unit: "2" });
    assert.deepEqual(splitRailLabel("224"), { series: null, unit: "224" });
    assert.deepEqual(splitRailLabel("EN57-"), { series: null, unit: "EN57-" });
  });
});
