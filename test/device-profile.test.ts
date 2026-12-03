import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { computeDeviceProfile, isSoftwareWebGL } from "../lib/client/deviceProfile";

describe("computeDeviceProfile", () => {
  it("classifies budget low-RAM phones into the low tier with DPR cap and 16ms GL throttle", () => {
    const p = computeDeviceProfile({ deviceMemory: 2, hardwareConcurrency: 4, dpr: 3, coarsePointer: true });
    assert.equal(p.tier, "low");
    assert.equal(p.glPixelRatio, 1.5);
    assert.equal(p.canvasDprCap, 1.5);
    assert.equal(p.maxTileCacheSize, 64);
    assert.equal(p.glUpdateInterval, 16);
    assert.equal(p.markerBoundsPad, 0.15);
    assert.equal(p.reducedEffects, true);
  });

  it("caps software WebGL renderers to DPR 1 even on high-DPI displays", () => {
    const p = computeDeviceProfile({ deviceMemory: 16, hardwareConcurrency: 12, dpr: 2, softwareWebGL: true });
    assert.equal(p.tier, "low");
    assert.equal(p.glPixelRatio, 1);
    assert.equal(p.canvasDprCap, 1);
    assert.equal(p.glUpdateInterval, 16);
    assert.equal(p.reducedEffects, true);
  });

  it("respects Save-Data as low tier", () => {
    const p = computeDeviceProfile({ deviceMemory: 8, hardwareConcurrency: 8, saveData: true, dpr: 2 });
    assert.equal(p.tier, "low");
    assert.equal(p.glPixelRatio, 1.5);
  });

  it("gives modern flagship phones balanced tier with unthrottled glUpdateInterval: 0 for 120 Hz smoothness", () => {
    const p = computeDeviceProfile({ deviceMemory: 8, hardwareConcurrency: 6, dpr: 3, coarsePointer: true });
    assert.equal(p.tier, "balanced");
    assert.equal(p.glPixelRatio, 2);
    assert.equal(p.canvasDprCap, 2);
    assert.equal(p.glUpdateInterval, 0);
    assert.equal(p.maxTileCacheSize, 128);
    assert.equal(p.reducedEffects, false);
  });

  it("gives desktop workstations high tier with large tile cache and unthrottled rAF", () => {
    const p = computeDeviceProfile({ deviceMemory: 16, hardwareConcurrency: 8, dpr: 2, coarsePointer: false });
    assert.equal(p.tier, "high");
    assert.equal(p.glPixelRatio, 2);
    assert.equal(p.maxTileCacheSize, 1024);
    assert.equal(p.glUpdateInterval, 0);
    assert.equal(p.markerBoundsPad, 0.25);
    assert.equal(p.reducedEffects, false);
  });

  it("propagates prefers-reduced-motion to reducedEffects on balanced/high tiers", () => {
    const p = computeDeviceProfile({ deviceMemory: 16, hardwareConcurrency: 8, dpr: 2, reducedMotion: true });
    assert.equal(p.tier, "high");
    assert.equal(p.reducedEffects, true);
  });

  it("handles missing or NaN hints gracefully", () => {
    const p = computeDeviceProfile({ dpr: Number.NaN, deviceMemory: 0, hardwareConcurrency: -1 });
    assert.equal(p.glPixelRatio, 1);
    assert.equal(p.canvasDprCap, 1);
  });
});

describe("isSoftwareWebGL", () => {
  const fakeGl = (renderer: string, useDebug = true) =>
    ({
      RENDERER: 0x1f01,
      getExtension: (name: string) =>
        useDebug && name === "WEBGL_debug_renderer_info" ? { UNMASKED_RENDERER_WEBGL: 0x9246 } : null,
      getParameter: (param: number) => (param === 0x9246 || param === 0x1f01 ? renderer : null),
    }) as unknown as WebGLRenderingContext;

  it("returns false for null context", () => {
    assert.equal(isSoftwareWebGL(null), false);
  });

  it("detects SwiftShader, llvmpipe, and Microsoft Basic Render Driver", () => {
    assert.equal(isSoftwareWebGL(fakeGl("ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device))")), true);
    assert.equal(isSoftwareWebGL(fakeGl("llvmpipe (LLVM 15.0.7, 256 bits)")), true);
    assert.equal(isSoftwareWebGL(fakeGl("Microsoft Basic Render Driver", false)), true);
  });

  it("returns false for hardware GPUs", () => {
    assert.equal(isSoftwareWebGL(fakeGl("Apple GPU")), false);
    assert.equal(isSoftwareWebGL(fakeGl("ANGLE (NVIDIA, NVIDIA GeForce RTX 4070)")), false);
    assert.equal(isSoftwareWebGL(fakeGl("Adreno (TM) 740")), false);
  });
});
