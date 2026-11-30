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
    assert.deepEqual(["bb", "gzm", "rybnik", "warsaw", "constructor", null].map(isFleetCity), [true, true, true, false, false, false]);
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
