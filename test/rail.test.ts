import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

import { isReplacementBus, RAIL_SMOOTH_M, RAIL_SNAP_M, splitTrainName, trainLabel, viaText } from "../lib/client/rail";
import { decodePolyline, preparePolyline, projectOnPolyline, smoothRoute, snapStopsOnto, type LatLng } from "../lib/shared/polyline";

describe("splitTrainName / trainLabel", () => {
  it("splits the number from the name", () => {
    assert.deepEqual(splitTrainName("40124 Rawa"), { no: "40124", name: "Rawa" });
    assert.deepEqual(splitTrainName("12801 ESKO S7"), { no: "12801", name: "ESKO S7" });
    assert.deepEqual(splitTrainName("4405 ZSSK"), { no: "4405", name: "ZSSK" });
    assert.deepEqual(splitTrainName("40607"), { no: "40607", name: null });
    assert.deepEqual(splitTrainName("34050/1 Gibki Cug"), { no: "34050/1", name: "Gibki Cug" });
    assert.deepEqual(splitTrainName("  40124   Rawa "), { no: "40124", name: "Rawa" });
    assert.deepEqual(splitTrainName("Sprinter"), { no: "Sprinter", name: null });
  });

  it("labels with the category", () => {
    assert.equal(trainLabel("40124 Rawa"), "KŚ 40124 Rawa");
    assert.equal(trainLabel("12801 ESKO S7"), "KŚ 12801 ESKO S7");
    assert.equal(trainLabel("40607"), "KŚ 40607");
    assert.equal(trainLabel(""), "");
  });
});

describe("isReplacementBus / viaText", () => {
  it("knows a ZKA line or a BUS platform", () => {
    assert.equal(isReplacementBus("ZKA S1"), true);
    assert.equal(isReplacementBus("S1", "BUS"), true);
    assert.equal(isReplacementBus("S1", "2"), false);
    assert.equal(isReplacementBus("S1"), false);
  });

  it("lists the stations a train runs through", () => {
    assert.equal(viaText(["Katowice", "Sosnowiec Główny"]), "przez: Katowice, Sosnowiec Główny");
    assert.equal(viaText([]), null);
    assert.equal(viaText(undefined), null);
  });
});

/* one real S1 trip (52 stations, 783 shape points) from the KS feed: the drawing constants hold on it */
describe("rail drawing on a real KS shape", () => {
  const fx = JSON.parse(readFileSync(new URL("./fixtures/ks-shape-s1.json", import.meta.url), "utf8")) as {
    shape: string;
    stations: LatLng[];
  };
  const raw = decodePolyline(fx.shape);
  const rawPl = preparePolyline(raw)!;
  const smooth = smoothRoute(raw, fx.stations, RAIL_SMOOTH_M);

  it("keeps the smoothed line within the smoothing bound of the track", () => {
    let worst = 0;
    for (const p of smooth) worst = Math.max(worst, projectOnPolyline(rawPl, p[0], p[1])!.d);
    assert.ok(worst <= RAIL_SMOOTH_M, `worst ${worst.toFixed(1)} m`);
    assert.ok(smooth.length > raw.length, "bends became curves");
  });

  it("snaps every station onto the drawn line", () => {
    const pl = preparePolyline(smooth)!;
    const at = snapStopsOnto(smooth, fx.stations, RAIL_SNAP_M);
    at.forEach((p, i) => {
      assert.notDeepEqual(p, fx.stations[i], `station ${i} kept its own point`);
      assert.ok(projectOnPolyline(pl, p[0], p[1])!.d < 0.5, `station ${i} off the line`);
    });
  });
});
