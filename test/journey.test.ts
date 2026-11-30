import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { CITY, inRegion, REGION } from "../lib/client/city";
import { operatorColor } from "../lib/client/format";
import { distinctRoutes, journeySegments, legCity, legMode, routeKey } from "../lib/client/journey";
import type { ConnectionItinerary, ConnectionLeg } from "../lib/client/types";

const leg = (o: Partial<ConnectionLeg>): ConnectionLeg => ({
  line: "1", tripId: "1", headsign: "", fromStopId: "a", fromStopName: "", toStopId: "b", toStopName: "",
  departureTime: "", arrivalTime: "", departureSecs: 0, arrivalSecs: 0, durationMins: 0, stopsCount: 0, ...o,
});
const trip = (legs: ConnectionLeg[], o: Partial<ConnectionItinerary> = {}): ConnectionItinerary => ({
  type: legs.length > 1 ? "transfer" : "direct", departureTime: "", arrivalTime: "", departureSecs: 0, arrivalSecs: 0,
  totalDurationMins: 0, transfersCount: legs.length - 1, legs, ...o,
});
const H = 8 * 3600;

describe("journeySegments", () => {
  it("lays out access walk, rides, the transfer's walk and wait, egress walk", () => {
    const it2 = trip(
      [
        leg({ line: "T11", departureSecs: H, arrivalSecs: H + 18 * 60 }),
        leg({ line: "663", departureSecs: H + 24 * 60, arrivalSecs: H + 32 * 60, walkMins: 3 }),
      ],
      { accessWalkMins: 4, egressWalkMins: 2 },
    );
    assert.deepEqual(
      journeySegments(it2).map((s) => [s.kind, s.mins]),
      [["walk", 4], ["ride", 18], ["walk", 3], ["wait", 3], ["ride", 8], ["walk", 2]],
    );
  });

  it("a same-stop transfer is a wait only, a ride never rounds to 0", () => {
    const it2 = trip([
      leg({ departureSecs: H, arrivalSecs: H + 20 }),
      leg({ departureSecs: H + 5 * 60, arrivalSecs: H + 9 * 60 }),
    ]);
    assert.deepEqual(journeySegments(it2).map((s) => [s.kind, s.mins]), [["ride", 1], ["wait", 5], ["ride", 4]]);
  });
});

describe("distinctRoutes", () => {
  it("keeps the first itinerary of each route, in order, up to max", () => {
    const t7a = trip([leg({ line: "T7" })], { departureTime: "22:13" });
    const t20 = trip([leg({ line: "T20" })]);
    const t7b = trip([leg({ line: "T7" })], { departureTime: "22:43" });
    const xfer = trip([leg({ line: "T11" }), leg({ line: "663", fromStopId: "c", toStopId: "d" })]);
    assert.equal(routeKey(t7a), routeKey(t7b));
    assert.deepEqual(distinctRoutes([t7a, t20, t7b, xfer], 8), [t7a, t20, xfer]);
    assert.deepEqual(distinctRoutes([t7a, t20, t7b, xfer], 2), [t7a, t20]);
  });
});

describe("region legs", () => {
  it("the region is Bielsko-Biała, GZM and Koleje Śląskie", () => {
    assert.deepEqual(REGION, ["bb", "gzm", "ks"]);
    assert.equal(REGION.every(inRegion), true);
    assert.equal(inRegion("krakow"), false);
  });

  it("a leg's network comes from its trip id on a region page, from the page everywhere else", () => {
    assert.equal(legCity(leg({ tripId: "ks:1_2" }), "bb"), "ks");
    assert.equal(legCity(leg({ tripId: "gzm:9" }), "ks"), "gzm");
    assert.equal(legCity(leg({ tripId: "50763989_KB" }), "gzm"), "bb");
    assert.equal(legCity(leg({ tripId: "mzk:777:3" }), "gzm"), "bb");
    assert.equal(legCity(leg({ tripId: "whatever" }), "krakow"), "krakow");
  });

  it("colours a leg by its own network, not the page's", () => {
    const ks = leg({ tripId: "ks:1", operator: "GZM", line: "S1" });
    assert.equal(operatorColor(ks.operator, ks.line, legCity(ks, "bb")), CITY.ks.lineColors?.S1);
    assert.equal(operatorColor("GZM", "999", legCity(ks, "gzm")), CITY.ks.color);
    assert.equal(operatorColor("GZM", "999", legCity(leg({ tripId: "gzm:1" }), "ks")), CITY.gzm.color);
    // Bielsko-Biała legs keep their operator colours on any page
    assert.equal(operatorColor("KB", "120", "gzm"), operatorColor("KB", "120"));
  });

  it("reads the mode from the route type; a rail network's leg is a train", () => {
    assert.equal(legMode(leg({ tripId: "gzm:1", operator: "GZM", vehicle_type: 0 }), "bb"), "tram");
    assert.equal(legMode(leg({ tripId: "gzm:1", operator: "GZM", vehicle_type: 11 }), "bb"), "trolleybus");
    assert.equal(legMode(leg({ tripId: "gzm:1", operator: "GZM", vehicle_type: 2 }), "bb"), "train");
    assert.equal(legMode(leg({ tripId: "ks:1", operator: "GZM" }), "gzm"), "train");
    assert.equal(legMode(leg({ tripId: "1_KB", operator: "KB", vehicle_type: 0 }), "gzm"), "bus");
  });
});
