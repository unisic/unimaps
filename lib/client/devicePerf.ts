/**
 * Adaptive device-tier budgets for map tiles, WebGL, and canvas marker rendering.
 * Pure `detectDevicePerf(env)` takes explicit hardware hints so node:test can pin every tier;
 * `getDevicePerf()` caches the browser's profile once per page load.
 */

export type PerfTier = "low" | "mid" | "high";

export interface DeviceEnv {
  /** navigator.hardwareConcurrency (logical CPU cores); undefined when unavailable */
  cores?: number;
  /** navigator.deviceMemory (GB, Chromium/Android); undefined on Safari/Firefox */
  memoryGb?: number;
  /** window.devicePixelRatio */
  dpr?: number;
  /** matchMedia("(pointer: coarse)").matches (phones / tablets) */
  coarsePointer?: boolean;
  /** navigator.connection?.saveData */
  saveData?: boolean;
  /** navigator.connection?.effectiveType ("slow-2g" | "2g" | "3g" | "4g") */
  effectiveType?: string;
}

export interface DevicePerfProfile {
  tier: PerfTier;
  /** WebGL basemap pixelRatio (caps GPU fill rate on high-DPR phones and weak GPUs) */
  glPixelRatio: number;
  /** 2D canvas pixelRatio for vehicle & stop layers */
  canvasPixelRatio: number;
  /** MapLibre maxTileCacheSize (keeps GPU/RAM bounded on low-memory devices) */
  maxTileCacheSize: number;
  /** maplibre-gl-leaflet updateInterval during drags (ms) */
  glUpdateIntervalMs: number;
  /** MapLibre Web Worker count (1 on low/mid to save ~20 MB RAM/worker; 2 on desktop high) */
  glWorkerCount: number;
  /** WebGL powerPreference hint */
  glPowerPreference: "low-power" | "default";
  /** Strip heavy decorative basemap layers (minor POIs, footpath labels, park outlines) */
  pruneDetailLayers: boolean;
  /** Minimum interval (ms) between fleet animation frames (~15 Hz low, ~30 Hz mid/high) */
  minFleetFrameMs: number;
  /** Above this many vehicles in view below zoom 14.5, render dots instead of overlapping pills */
  maxPillsInView: number;
  /** LRU cap for cached offscreen pill & stop sprites */
  spriteCacheLimit: number;
  /** Raster fallback: defer tile loads until pan ends on low-end devices */
  rasterUpdateWhenIdle: boolean;
  /** Raster fallback: tiles kept beyond viewport edge */
  rasterKeepBuffer: number;
  /** Canvas overscan padding fraction around viewport (trades memory for smooth mid-drag pan) */
  canvasPad: number;
}

export function detectDevicePerf(env: DeviceEnv): DevicePerfProfile {
  const dpr = Math.max(1, Number.isFinite(env.dpr) ? (env.dpr as number) : 1);
  const cores = env.cores;
  const mem = env.memoryGb;
  const coarse = env.coarsePointer === true;
  const saveData = env.saveData === true;
  const slowNet = env.effectiveType === "slow-2g" || env.effectiveType === "2g" || env.effectiveType === "3g";

  const veryLow =
    saveData ||
    (mem !== undefined && mem <= 2) ||
    (cores !== undefined && cores <= 2);

  const isLow =
    veryLow ||
    slowNet ||
    (mem !== undefined && mem <= 4 && (coarse || (cores !== undefined && cores <= 4))) ||
    (cores !== undefined && cores <= 4 && coarse);

  const tier: PerfTier = isLow ? "low" : coarse || (cores !== undefined && cores <= 4) || (mem !== undefined && mem <= 4) ? "mid" : "high";

  if (tier === "low") {
    return {
      tier,
      glPixelRatio: Math.min(dpr, veryLow ? 1 : 1.5),
      canvasPixelRatio: Math.min(dpr, veryLow ? 1.25 : 1.5),
      maxTileCacheSize: veryLow ? 48 : 64,
      glUpdateIntervalMs: 32,
      glWorkerCount: 1,
      glPowerPreference: "low-power",
      pruneDetailLayers: true,
      minFleetFrameMs: 66,
      maxPillsInView: 120,
      spriteCacheLimit: 128,
      rasterUpdateWhenIdle: true,
      rasterKeepBuffer: 1,
      canvasPad: 0.15,
    };
  }

  if (tier === "mid") {
    return {
      tier,
      glPixelRatio: Math.min(dpr, 1.75),
      canvasPixelRatio: Math.min(dpr, 2),
      maxTileCacheSize: 128,
      glUpdateIntervalMs: 16,
      glWorkerCount: 1,
      glPowerPreference: "default",
      pruneDetailLayers: false,
      minFleetFrameMs: 33,
      maxPillsInView: 180,
      spriteCacheLimit: 256,
      rasterUpdateWhenIdle: false,
      rasterKeepBuffer: 2,
      canvasPad: 0.18,
    };
  }

  return {
    tier,
    glPixelRatio: Math.min(dpr, 2),
    canvasPixelRatio: Math.min(dpr, 2),
    maxTileCacheSize: 512,
    glUpdateIntervalMs: 16,
    glWorkerCount: cores !== undefined && cores >= 6 ? 2 : 1,
    glPowerPreference: "default",
    pruneDetailLayers: false,
    minFleetFrameMs: 33,
    maxPillsInView: 280,
    spriteCacheLimit: 512,
    rasterUpdateWhenIdle: false,
    rasterKeepBuffer: 2,
    canvasPad: 0.2,
  };
}

let cached: DevicePerfProfile | null = null;

/** Browser profile, resolved once and reused across basemap, canvas layers, and animator. */
export function getDevicePerf(): DevicePerfProfile {
  if (cached) return cached;
  if (typeof window === "undefined" || typeof navigator === "undefined") {
    cached = detectDevicePerf({});
    return cached;
  }
  const nav = navigator as Navigator & {
    deviceMemory?: number;
    connection?: { saveData?: boolean; effectiveType?: string };
  };
  cached = detectDevicePerf({
    cores: typeof nav.hardwareConcurrency === "number" ? nav.hardwareConcurrency : undefined,
    memoryGb: typeof nav.deviceMemory === "number" ? nav.deviceMemory : undefined,
    dpr: window.devicePixelRatio,
    coarsePointer: typeof window.matchMedia === "function" && window.matchMedia("(pointer: coarse)").matches,
    saveData: nav.connection?.saveData,
    effectiveType: nav.connection?.effectiveType,
  });
  return cached;
}
