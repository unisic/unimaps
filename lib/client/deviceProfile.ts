/**
 * Adaptive device capability profile, computed once per page load.
 * Keeps low-end phones (low RAM / few cores / slow GPU / Save-Data) smooth without
 * throttling high-end 120 Hz ProMotion / desktop hardware.
 */

export type DeviceTier = "low" | "balanced" | "high";

export interface DeviceProfile {
  tier: DeviceTier;
  /** Cap for MapLibre GL pixelRatio (DPR 3 = 9x fill rate on budget phones). */
  glPixelRatio: number;
  /** Cap for Leaflet Canvas dot renderer DPR. */
  canvasDprCap: number;
  /** MapLibre maxTileCacheSize tuned to RAM class. */
  maxTileCacheSize: number;
  /** ms between MapLibre re-centres during pan/zoom (0 = every rAF for 120 Hz smoothness). */
  glUpdateInterval: number;
  /** Viewport pad fraction for DOM markers (smaller on low-end = fewer offscreen DOM nodes). */
  markerBoundsPad: number;
  /** Soft cap for simultaneous DOM markers before degrading aggressiveness. */
  reducedEffects: boolean;
}

export interface DeviceHints {
  deviceMemory?: number;
  hardwareConcurrency?: number;
  saveData?: boolean;
  dpr?: number;
  coarsePointer?: boolean;
  reducedMotion?: boolean;
  softwareWebGL?: boolean;
}

export function computeDeviceProfile(h: DeviceHints): DeviceProfile {
  const dpr = Math.max(1, Number.isFinite(h.dpr) ? h.dpr! : 1);
  const mem = typeof h.deviceMemory === "number" && h.deviceMemory > 0 ? h.deviceMemory : null;
  const cores = typeof h.hardwareConcurrency === "number" && h.hardwareConcurrency > 0 ? h.hardwareConcurrency : null;
  const coarse = Boolean(h.coarsePointer);
  const saveData = Boolean(h.saveData);
  const reducedMotion = Boolean(h.reducedMotion);
  const software = Boolean(h.softwareWebGL);

  const isLow =
    software ||
    saveData ||
    (mem !== null && mem <= 3) ||
    (cores !== null && cores <= 4 && coarse) ||
    (cores !== null && cores <= 2);

  if (isLow) {
    return {
      tier: "low",
      glPixelRatio: software ? 1 : Math.min(dpr, 1.5),
      canvasDprCap: software ? 1 : Math.min(dpr, 1.5),
      maxTileCacheSize: coarse ? 64 : 128,
      glUpdateInterval: 16,
      markerBoundsPad: 0.15,
      reducedEffects: true,
    };
  }

  const isHigh = !coarse && (mem === null || mem >= 8) && (cores === null || cores >= 6);
  if (isHigh) {
    return {
      tier: "high",
      glPixelRatio: Math.min(dpr, 2),
      canvasDprCap: Math.min(dpr, 2),
      maxTileCacheSize: 1024,
      glUpdateInterval: 0,
      markerBoundsPad: 0.25,
      reducedEffects: reducedMotion,
    };
  }

  return {
    tier: "balanced",
    glPixelRatio: Math.min(dpr, 2),
    canvasDprCap: Math.min(dpr, 2),
    maxTileCacheSize: coarse ? 128 : 512,
    glUpdateInterval: 0,
    markerBoundsPad: coarse ? 0.2 : 0.25,
    reducedEffects: reducedMotion,
  };
}

let cached: DeviceProfile | null = null;

/** Detect whether the given WebGL context uses a slow software rasterizer. */
export function isSoftwareWebGL(gl: WebGLRenderingContext | WebGL2RenderingContext | null): boolean {
  if (!gl) return false;
  try {
    const ext = gl.getExtension("WEBGL_debug_renderer_info");
    const renderer = String(ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER) ?? "");
    return /swiftshader|llvmpipe|softpipe|mesa offscreen|microsoft basic render/i.test(renderer);
  } catch {
    return false;
  }
}

export function getDeviceProfile(): DeviceProfile {
  if (cached) return cached;
  if (typeof window === "undefined") {
    cached = computeDeviceProfile({});
    return cached;
  }
  const nav = navigator as Navigator & {
    deviceMemory?: number;
    connection?: { saveData?: boolean };
  };
  cached = computeDeviceProfile({
    deviceMemory: nav.deviceMemory,
    hardwareConcurrency: nav.hardwareConcurrency,
    saveData: nav.connection?.saveData,
    dpr: window.devicePixelRatio,
    coarsePointer: window.matchMedia?.("(pointer: coarse)")?.matches,
    reducedMotion: window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches,
  });
  return cached;
}
