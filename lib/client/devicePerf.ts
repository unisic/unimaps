/**
 * Device budgets for map tiles, WebGL, and canvas marker rendering.
 * Pure `detectDevicePerf(env)` takes explicit hardware hints so node:test can pin every value;
 * `getDevicePerf()` caches the browser's hints once per page load and reads the pixel ratio live.
 * Only weak hardware hints (Save-Data, <= 2 GB, <= 2 cores) and the user's "Tryb oszczędny" trade quality for cost; a coarse
 * pointer sizes memory budgets but never lowers a pixel ratio.
 */
import { getLite } from "./lite";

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
  /** "Tryb oszczędny" (lib/client/lite.ts) as the page loaded */
  lite?: boolean;
}

export interface DevicePerfProfile {
  /** WebGL basemap pixelRatio: min(dpr, 2) on every device (a software renderer gets 1 in VectorBaseLayer) */
  glPixelRatio: number;
  /** 2D canvas pixelRatio for vehicle & stop layers and their sprites */
  canvasPixelRatio: number;
  /** MapLibre maxTileCacheSize (keeps GPU/RAM bounded on low-memory devices) */
  maxTileCacheSize: number;
  /** maplibre-gl-leaflet updateInterval during drags (ms) */
  glUpdateIntervalMs: number;
  /** MapLibre Web Worker count (2 only on a desktop with >= 6 cores: ~20 MB RAM per worker) */
  glWorkerCount: number;
  /** WebGL powerPreference hint */
  glPowerPreference: "low-power" | "default";
  /** Strip heavy decorative basemap layers (minor POIs, footpath labels, park outlines) */
  pruneDetailLayers: boolean;
  /** Minimum interval (ms) between fleet animation frames (~15 Hz weak, ~30 Hz otherwise) */
  minFleetFrameMs: number;
  /** Above this many vehicles in view below zoom 14.5, render dots instead of overlapping pills */
  maxPillsInView: number;
  /**
   * LRU budget in bytes (width * height * 4) for each renderer's offscreen pill & stop sprites. Sprites of the
   * current and previous frame are never evicted, so the steady state is max(budget, one frame's working set):
   * below zoom 14.5 at most maxPillsInView distinct pills of ~113.5 KB (mobile pill at DPR 3), ~30.3 MiB
   * (weak ~13 MiB), briefly up to twice that (~60.6 MiB, weak ~26 MiB) when one frame replaces the whole set.
   */
  spriteCacheBytes: number;
  /** Raster fallback: defer tile loads until pan ends on low-end devices */
  rasterUpdateWhenIdle: boolean;
  /** Raster fallback: tiles kept beyond viewport edge */
  rasterKeepBuffer: number;
  /** Canvas overscan padding fraction around viewport (trades memory for smooth mid-drag pan) */
  canvasPad: number;
}

const MB = 1024 * 1024;

export function detectDevicePerf(env: DeviceEnv): DevicePerfProfile {
  // a browser zoomed out reports dpr < 1: render at it rather than oversample
  const dpr = env.dpr !== undefined && Number.isFinite(env.dpr) && env.dpr > 0 ? env.dpr : 1;
  const cores = env.cores;
  const mem = env.memoryGb;
  const coarse = env.coarsePointer === true;
  const glPixelRatio = Math.min(dpr, 2);
  const canvasPixelRatio = Math.min(dpr, 3);

  const weak =
    env.lite === true ||
    env.saveData === true ||
    (mem !== undefined && mem <= 2) ||
    (cores !== undefined && cores <= 2);

  if (weak) {
    return {
      glPixelRatio,
      canvasPixelRatio,
      maxTileCacheSize: 48,
      glUpdateIntervalMs: 32,
      glWorkerCount: 1,
      glPowerPreference: "low-power",
      pruneDetailLayers: true,
      minFleetFrameMs: 66,
      maxPillsInView: 120,
      spriteCacheBytes: 8 * MB,
      rasterUpdateWhenIdle: true,
      rasterKeepBuffer: 1,
      canvasPad: 0.15,
    };
  }

  return {
    glPixelRatio,
    canvasPixelRatio,
    maxTileCacheSize: coarse ? 128 : 512,
    glUpdateIntervalMs: 16,
    glWorkerCount: !coarse && cores !== undefined && cores >= 6 ? 2 : 1,
    glPowerPreference: "default",
    pruneDetailLayers: false,
    minFleetFrameMs: 33,
    maxPillsInView: 280,
    spriteCacheBytes: 16 * MB,
    rasterUpdateWhenIdle: false,
    rasterKeepBuffer: 2,
    canvasPad: 0.2,
  };
}

let hints: DeviceEnv | null = null;
let cached: DevicePerfProfile | null = null;
let cachedDpr = Number.NaN;

/** Browser profile. Re-read the pixel ratios after `onPixelRatioChange`: they follow the live devicePixelRatio. */
export function getDevicePerf(): DevicePerfProfile {
  if (typeof window === "undefined" || typeof navigator === "undefined") {
    cached ??= detectDevicePerf({});
    return cached;
  }
  if (!hints) {
    const nav = navigator as Navigator & {
      deviceMemory?: number;
      connection?: { saveData?: boolean };
    };
    hints = {
      cores: typeof nav.hardwareConcurrency === "number" ? nav.hardwareConcurrency : undefined,
      memoryGb: typeof nav.deviceMemory === "number" ? nav.deviceMemory : undefined,
      coarsePointer: typeof window.matchMedia === "function" && window.matchMedia("(pointer: coarse)").matches,
      saveData: nav.connection?.saveData,
      lite: getLite(),
    };
  }
  const dpr = window.devicePixelRatio;
  if (!cached || dpr !== cachedDpr) {
    cached = detectDevicePerf({ ...hints, dpr });
    cachedDpr = dpr;
  }
  return cached;
}

/**
 * Calls `fn` after every devicePixelRatio change (another monitor, browser zoom, leaving device
 * emulation). One `(resolution)` query listener at a time, re-armed at the new ratio after each
 * change; the returned function removes it.
 */
export function onPixelRatioChange(fn: () => void): () => void {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return () => {};
  let mq: MediaQueryList;
  const onChange = (): void => {
    arm();
    fn();
  };
  const arm = (): void => {
    mq = window.matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`);
    mq.addEventListener("change", onChange, { once: true });
  };
  arm();
  return () => mq.removeEventListener("change", onChange);
}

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
