/**
 * Pure unit tests for the low-end map rendering optimizations:
 *  - device capability tier budgets (devicePerf.ts)
 *  - pre-commit MapLibre vector style optimizer (styleOptimize.ts)
 *  - spatial hash grid for viewport stop culling (spatialGrid.ts)
 *  - zero-allocation EPSG:3857 Mercator projection (mercator.ts)
 *  - adaptive vehicle pill density fallback (fleetMarkers.ts)
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { detectDevicePerf } from "../lib/client/devicePerf";
import { fleetMarkers, PILL_FORCE_ZOOM, PILL_MIN_ZOOM, shouldUseDots } from "../lib/client/fleetMarkers";
import { mercatorScale, projectMercator } from "../lib/client/mercator";
import { buildSpatialGrid } from "../lib/client/spatialGrid";
import { optimizeVectorStyle, polishLabelExpr, type VectorStyleSpec } from "../lib/client/styleOptimize";

describe("device performance profiling", () => {
  it("classifies a low-RAM budget phone into the low tier with tight DPR, tile cache, and pruning", () => {
    const p = detectDevicePerf({ cores: 4, memoryGb: 2, dpr: 3, coarsePointer: true });
    assert.equal(p.tier, "low");
    assert.equal(p.glPixelRatio, 1);
    assert.equal(p.maxTileCacheSize, 48);
    assert.equal(p.glUpdateIntervalMs, 32);
    assert.equal(p.pruneDetailLayers, true);
    assert.equal(p.glPowerPreference, "low-power");
    assert.equal(p.minFleetFrameMs, 66);
    assert.equal(p.rasterUpdateWhenIdle, true);
  });

  it("caps DPR and prunes detail layers on a 4-core 4 GB Android phone or saveData mode", () => {
    const phone = detectDevicePerf({ cores: 4, memoryGb: 4, dpr: 2.75, coarsePointer: true });
    assert.equal(phone.tier, "low");
    assert.equal(phone.glPixelRatio, 1.5);
    assert.equal(phone.maxTileCacheSize, 64);

    const saved = detectDevicePerf({ cores: 8, memoryGb: 8, dpr: 2, saveData: true });
    assert.equal(saved.tier, "low");
    assert.equal(saved.glPixelRatio, 1);
  });

  it("assigns modern high-spec phones to mid tier and multi-core desktops to high tier", () => {
    const phone = detectDevicePerf({ cores: 8, memoryGb: 8, dpr: 3, coarsePointer: true });
    assert.equal(phone.tier, "mid");
    assert.equal(phone.glPixelRatio, 1.75);
    assert.equal(phone.maxTileCacheSize, 128);
    assert.equal(phone.pruneDetailLayers, false);

    const desktop = detectDevicePerf({ cores: 8, memoryGb: 16, dpr: 2, coarsePointer: false });
    assert.equal(desktop.tier, "high");
    assert.equal(desktop.glPixelRatio, 2);
    assert.equal(desktop.maxTileCacheSize, 512);
    assert.equal(desktop.glWorkerCount, 2);
    assert.equal(desktop.pruneDetailLayers, false);
  });
});

describe("pre-commit MapLibre vector style optimizer", () => {
  const sampleStyle = (): VectorStyleSpec => ({
    version: 8,
    sources: {
      ne2_shaded: { type: "raster", tiles: ["https://tiles.openfreemap.org/natural_earth/{z}/{x}/{y}.png"] },
      openmaptiles: { type: "vector", url: "https://tiles.openfreemap.org/planet" },
    },
    layers: [
      { id: "background", type: "background", paint: { "background-color": "#0c0c0c" } },
      { id: "natural_earth", type: "raster", source: "ne2_shaded", maxzoom: 7 },
      { id: "park_outline", type: "line", source: "openmaptiles", "source-layer": "park" },
      { id: "building", type: "fill", source: "openmaptiles", "source-layer": "building", minzoom: 13, maxzoom: 14 },
      { id: "building-3d", type: "fill-extrusion", source: "openmaptiles", "source-layer": "building", minzoom: 14 },
      { id: "highway-shield-us-interstate", type: "symbol", source: "openmaptiles", "source-layer": "transportation_name" },
      { id: "poi_r20", type: "symbol", source: "openmaptiles", "source-layer": "poi", minzoom: 17 },
      {
        id: "poi_transit",
        type: "symbol",
        source: "openmaptiles",
        "source-layer": "poi",
        filter: ["all", ["has", "name"], ["==", ["get", "class"], "railway"]],
        layout: { "text-field": ["coalesce", ["get", "name_en"], ["get", "name"]] },
      },
      {
        id: "poi_legacy",
        type: "symbol",
        source: "openmaptiles",
        "source-layer": "poi",
        filter: ["==", "class", "shop"],
      },
    ],
  });

  it("strips 3D building extrusions, natural_earth raster source, and US shields without mutating input", () => {
    const orig = sampleStyle();
    const snap = JSON.stringify(orig);
    const out = optimizeVectorStyle(orig, { paint: { background: { "background-color": "#0a0a0e" } } });

    assert.equal(JSON.stringify(orig), snap, "input style must never be mutated");
    const ids = (out.layers ?? []).map((l) => l.id);
    assert.ok(!ids.includes("building-3d"), "fill-extrusion must be removed");
    assert.ok(!ids.includes("natural_earth"), "natural_earth raster must be removed");
    assert.ok(!ids.includes("highway-shield-us-interstate"), "US shields must be removed");
    assert.ok(!("ne2_shaded" in (out.sources ?? {})), "unused raster source must be dropped");
    assert.ok("openmaptiles" in (out.sources ?? {}), "active vector source must be kept");

    const bldg = out.layers?.find((l) => l.id === "building");
    assert.ok(bldg);
    assert.equal(bldg.maxzoom, undefined, "flat 2D building layer must extend past z14 once 3D is removed");
    assert.equal(bldg.minzoom, 13);

    const bg = out.layers?.find((l) => l.id === "background");
    assert.equal(bg?.paint?.["background-color"], "#0a0a0e", "paint overrides merged pre-commit");

    const transit = out.layers?.find((l) => l.id === "poi_transit");
    assert.deepEqual(transit?.layout?.["text-field"], ["coalesce", ["get", "name:pl"], ["get", "name"]]);
    assert.equal((transit?.filter as unknown[])?.[0], "all", "expression filter with ['has','name'] receives transit exclusion");
    assert.equal((transit?.filter as unknown[])?.length, 3);

    const legacy = out.layers?.find((l) => l.id === "poi_legacy");
    assert.deepEqual(legacy?.filter, ["==", "class", "shop"], "legacy filter left untouched for MapLibre validation");

    // Idempotent when MapLibre re-runs transformStyle on WebGL context restore
    const second = optimizeVectorStyle(out, { paint: { background: { "background-color": "#0a0a0e" } } });
    assert.deepEqual(
      second.layers?.find((l) => l.id === "poi_transit")?.filter,
      transit?.filter,
      "restoring an already-transformed style must not re-wrap POI filters",
    );
  });

  it("prunes minor decorative layers and raises building minzoom on low-end devices", () => {
    const out = optimizeVectorStyle(sampleStyle(), { pruneDetailLayers: true });
    const ids = (out.layers ?? []).map((l) => l.id);
    assert.ok(!ids.includes("poi_r20"));
    assert.ok(!ids.includes("park_outline"));
    const bldg = out.layers?.find((l) => l.id === "building");
    assert.equal(bldg?.minzoom, 14.5);
  });

  it("polishLabelExpr rewrites nested name_en getters and preserves identity when absent", () => {
    const untouched = ["get", "name"];
    assert.equal(polishLabelExpr(untouched), untouched);
    assert.deepEqual(polishLabelExpr(["coalesce", ["get", "name_en"], ["get", "name"]]), [
      "coalesce",
      ["get", "name:pl"],
      ["get", "name"],
    ]);
  });
});

describe("spatial hash grid", () => {
  it("returns the exact same items as a brute-force scan over 7,500 GZM-like stops", () => {
    const items = Array.from({ length: 7500 }, (_, i) => ({
      id: i,
      // Spread across Silesia (50.0..50.6 N, 18.4..19.5 E) deterministically
      lat: 50.0 + ((i * 2654435761) % 6000) / 10000,
      lon: 18.4 + ((i * 2246822519) % 11000) / 10000,
    }));
    const grid = buildSpatialGrid(items);
    assert.equal(grid.size, 7500);

    const boxes = [
      { s: 50.24, w: 19.0, n: 50.28, e: 19.06 }, // Katowice z15 viewport
      { s: 50.25, w: 19.02, n: 50.255, e: 19.025 }, // tiny z18 viewport
      { s: 49.0, w: 17.0, n: 52.0, e: 22.0 }, // full zoomed-out fallback
      { s: 51.0, w: 20.0, n: 51.1, e: 20.1 }, // empty region
    ];

    for (const box of boxes) {
      const expected = items
        .filter((it) => it.lat >= box.s && it.lat <= box.n && it.lon >= box.w && it.lon <= box.e)
        .map((it) => it.id)
        .sort((a, b) => a - b);
      const actual = grid
        .query(box)
        .map((it) => it.id)
        .sort((a, b) => a - b);
      assert.deepEqual(actual, expected);
    }
  });
});

describe("zero-allocation Mercator projection", () => {
  it("matches EPSG:3857 world coordinates across Polish cities and zooms", () => {
    const out = { x: 0, y: 0 };
    for (const [lat, lon, z] of [
      [0, 0, 0],
      [49.8225, 19.0444, 15], // Bielsko-Biała
      [50.2649, 19.0238, 13.5], // Katowice
      [52.2297, 21.0122, 17], // Warsaw
    ] as const) {
      const scale = mercatorScale(z);
      const ox = 123.5;
      const oy = 456.25;
      projectMercator(lat, lon, scale, ox, oy, out);
      const refX = scale * (lon / 360 + 0.5) - ox;
      const rad = (lat * Math.PI) / 180;
      const refY = scale * (0.5 - Math.log(Math.tan(Math.PI / 4 + rad / 2)) / (2 * Math.PI)) - oy;
      assert.ok(Math.abs(out.x - refX) < 1e-6, `x mismatch at z=${z}`);
      assert.ok(Math.abs(out.y - refY) < 1e-6, `y mismatch at z=${z}`);
    }
  });
});

describe("adaptive fleetMarkers density fallback", () => {
  const box = { s: 52.1, w: 20.9, n: 52.3, e: 21.1 };
  const dense = Array.from({ length: 200 }, (_, i) => ({ id: i, lat: 52.2, lon: 21.0 }));

  it("falls back to dots below PILL_FORCE_ZOOM when visible count exceeds maxPills, and always draws pills at PILL_FORCE_ZOOM+", () => {
    assert.equal(shouldUseDots(PILL_MIN_ZOOM - 0.1, 1, 120), true);
    assert.equal(shouldUseDots(PILL_MIN_ZOOM, 120, 120), false);
    assert.equal(shouldUseDots(PILL_MIN_ZOOM, 121, 120), true);
    assert.equal(shouldUseDots(PILL_FORCE_ZOOM, 500, 120), false);

    const capped = fleetMarkers(dense, PILL_MIN_ZOOM, box, 120);
    assert.equal(capped.dots, true);
    assert.equal(capped.list.length, 200);

    const underCap = fleetMarkers(dense.slice(0, 80), PILL_MIN_ZOOM, box, 120);
    assert.equal(underCap.dots, false);
    assert.equal(underCap.list.length, 80);

    const zoomedIn = fleetMarkers(dense, PILL_FORCE_ZOOM, box, 120);
    assert.equal(zoomedIn.dots, false);
    assert.equal(zoomedIn.list.length, 200);
  });
});
