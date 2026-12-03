<script module lang="ts">
  import L from "leaflet";
  import {
    setWorkerCount,
    setWorkerUrl,
    type MapStyleImageMissingEvent,
    type StyleSpecification,
  } from "maplibre-gl";
  import "maplibre-gl/dist/maplibre-gl.css";
  import "@maplibre/maplibre-gl-leaflet";

  import type { BasemapStatus } from "@/components/topbar";
  import { getDevicePerf, isSoftwareWebGL, onPixelRatioChange } from "@/lib/client/devicePerf";
  import { optimizeVectorStyle } from "@/lib/client/styleOptimize";

  /* maplibre-gl 6 looks for its worker next to its own module (import.meta.url), a file
     the bundler never emits: every map failed with "Worker failed to load" and fell back
     to raster tiles. new URL(…, import.meta.url) makes the bundler ship it as an asset. */
  setWorkerUrl(new URL("../node_modules/maplibre-gl/dist/maplibre-gl-worker.mjs", import.meta.url).href);
  setWorkerCount(getDevicePerf().glWorkerCount);

  const EMPTY_SPRITE_IMAGE = {
    width: 1,
    height: 1,
    data: new Uint8Array(4), // transparent 1x1 pixel fallback for missing sprite icons
  };

  /** `maplibre Map options` are forwarded verbatim into `new maplibregl.Map()`; the bridge reads three of its own */
  type BridgeOptions = L.LeafletMaplibreGLOptions & {
    attribution: string;
    /** bridge option: render this fraction of the viewport beyond each edge so
     *  panning reveals already-drawn map instead of blank tiles */
    padding: number;
    /** bridge option: ms between GL re-centres while the map moves (default 32) */
    updateInterval: number;
  };

  const OFM_ATTRIBUTION =
    '<a href="https://openfreemap.org" target="_blank" rel="noopener">OpenFreeMap</a> ' +
    '<a href="https://www.openmaptiles.org/" target="_blank" rel="noopener">&copy; OpenMapTiles</a> ' +
    'Data <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">&copy; OpenStreetMap</a>';

  /** style JSON never arrived after this long: give up and let the caller fall back */
  const STYLE_TIMEOUT_MS = 5_000;
  /** wait this long for a lost WebGL context to restore before falling back to raster tiles */
  const CONTEXT_RESTORE_MS = 1_500;
</script>

<script lang="ts">
  import { untrack } from "svelte";

  /**
   * Renders an OpenFreeMap vector style (MapLibre GL) as the Leaflet base layer:
   * the same free, keyless, crisp basemap zbiorkom.live uses, tuned for low-end
   * devices:
   *  - `transformStyle` strips 3D building extrusions, unused raster sources, and
   *    (on constrained devices) minor clutter AND applies DARK_PAINT / Polish labels /
   *    transit POI filters BEFORE commit, so tile workers parse each tile only once;
   *  - pixel ratio min(dpr, 2) (1 on a software renderer), following DPR changes; tile cache
   *    size, worker count, powerPreference and drag update cadence follow the device hints
   *    (`lib/client/devicePerf.ts`);
   *  - WebGL context loss restores in place or falls back to raster without a reload.
   */
  let {
    map,
    style,
    filter,
    paint,
    onStatus,
  }: {
    map: L.Map;
    style: string;
    /** CSS filter applied to the basemap canvas only (e.g. "brightness(.8)") */
    filter?: string;
    /** paint overrides by layer id (BaseLayer.paint), merged pre-commit in transformStyle */
    paint?: Record<string, Record<string, string>>;
    /** basemap readiness for the caller's loading veil / raster fallback; an effect dependency */
    onStatus?: (s: BasemapStatus) => void;
  } = $props();

  $effect(() => {
    const report = onStatus;
    const perf = getDevicePerf();
    const paintOverrides = paint;
    const opts: BridgeOptions = {
      style,
      attribution: OFM_ATTRIBUTION,
      // ---- smoothness & low-end device tuning ----
      // moderate padding: keep enough margin for fluid panning without overloading initial network download
      padding: 0.08,
      // 16 ms on capable hardware, 32 ms on low-end (Leaflet's CSS pane transform still slides the canvas at 60 fps)
      updateInterval: perf.glUpdateIntervalMs,
      // no cross-fade: freshly loaded tiles snap in instead of burning 300 ms of alpha-fade frames
      fadeDuration: 0,
      // strictly 2D Leaflet basemap: skip 3D pitch/rotation handlers, multi-world wrap, and cross-source collision
      maxPitch: 0,
      pitchWithRotate: false,
      dragRotate: false,
      // trackResize stays on: the bridge only resizes its wrapper div and relies on MapLibre's ResizeObserver for the canvas
      renderWorldCopies: false,
      crossSourceCollisions: false,
      collectResourceTiming: false,
      // abort superseded lower-zoom tile decodes during fast pinch / glide zoom
      cancelPendingTileRequestsWhileZooming: true,
      validateStyle: process.env.NODE_ENV !== "production",
      canvasContextAttributes: {
        antialias: false,
        powerPreference: perf.glPowerPreference,
        preserveDrawingBuffer: false,
      },
      // capped at 2: on a DPR 3 phone the cost of a pan is the GPU's fill rate
      pixelRatio: perf.glPixelRatio,
      // bound tile VRAM by device hints so low-RAM phones never lose their WebGL context
      maxTileCacheSize: perf.maxTileCacheSize,
      // don't re-download still-valid tiles mid-session
      refreshExpiredTiles: false,
      // rewrite style once before commit (0 post-load setFilter / setLayoutProperty tile reparses)
      transformStyle: (_prev, next) =>
        optimizeVectorStyle(next as unknown as Record<string, unknown>, {
          paint: paintOverrides,
          pruneDetailLayers: perf.pruneDetailLayers,
        }) as unknown as StyleSpecification,
    };

    let layer: ReturnType<typeof L.maplibreGL> | undefined;
    try {
      layer = L.maplibreGL(opts);
      layer.addTo(map);
    } catch {
      // WebGL disabled or context creation failed: roll back partial Leaflet registration before falling back to raster
      if (layer) {
        const raw = layer as unknown as {
          _glMap?: { remove(): void } | null;
          _container?: HTMLElement | null;
          _map?: L.Map | null;
          _leaflet_id?: number;
          getEvents?: () => Record<string, L.LeafletEventHandlerFn>;
        };
        try {
          if (raw._glMap) {
            map.removeLayer(layer);
          } else {
            const evs = raw.getEvents?.();
            if (evs) {
              for (const [ev, fn] of Object.entries(evs)) map.off(ev, fn, layer);
            }
            raw._container?.remove();
            const mapLayers = (map as unknown as { _layers?: Record<number, L.Layer> })._layers;
            if (mapLayers && raw._leaflet_id != null) delete mapLayers[raw._leaflet_id];
            raw._map = null;
          }
        } catch {
          /* best-effort rollback */
        }
      }
      untrack(() => report?.("failed"));
      return;
    }

    // filter the GL container, not the markers/routes in the other panes
    const container = layer.getContainer();
    container.style.filter = filter ?? "";

    /* readiness: style loaded + first paint frame rendered = visible map.
       We do NOT block waiting for every surrounding tile across the region,
       allowing the progressive vector basemap to display immediately. */
    // the caller's handler reads its own state: tracked here, it would re-create the layer
    untrack(() => report?.("loading"));
    const gl = layer.getMaplibreMap(); // _glMap exists synchronously after addTo
    const canvas = gl.getCanvas();
    // If running on a software WebGL rasterizer (SwiftShader/llvmpipe), cap pixelRatio to 1 to avoid stutter
    let software = false;
    try {
      const ctx = (canvas.getContext("webgl2") ?? canvas.getContext("webgl")) as
        | WebGLRenderingContext
        | WebGL2RenderingContext
        | null;
      software = isSoftwareWebGL(ctx);
      if (software && gl.getPixelRatio() > 1) gl.setPixelRatio(1);
    } catch {
      // ignore context inspection failures
    }
    // the option above is a fixed override: another monitor or browser zoom would keep the old ratio
    const unsubDpr = onPixelRatioChange(() => gl.setPixelRatio(software ? 1 : getDevicePerf().glPixelRatio));

    let settled = false;
    let disposed = false;
    let styleRaf = 0;
    let contextLostTimer = 0;

    const onRender = () => {
      if (settled) return;
      if (gl.isStyleLoaded()) settle("ready");
    };

    const settle = (s: BasemapStatus) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      // detach per-frame listener immediately once settled
      gl.off("render", onRender);
      report?.(s);
    };

    const checkReady = () => {
      if (settled) return;
      if (gl.isStyleLoaded()) settle("ready");
    };

    const onIdle = () => {
      if (settled) return;
      if (gl.isStyleLoaded()) settle("ready");
      else gl.once("idle", onIdle);
    };

    let styleArrived = false;
    const onStyleData = () => {
      styleArrived = true;
      styleRaf = requestAnimationFrame(checkReady);
    };
    gl.once("styledata", onStyleData);
    gl.once("load", checkReady);
    gl.on("render", onRender);
    gl.once("idle", onIdle);

    const onErr = () => {
      if (!styleArrived) settle("failed");
    };
    const timer = window.setTimeout(() => settle(gl.isStyleLoaded() ? "ready" : "failed"), STYLE_TIMEOUT_MS);
    const onImageMissing = (e: MapStyleImageMissingEvent) => {
      const id = e.id;
      if (!id) return;
      try {
        if (!gl.hasImage(id)) {
          gl.addImage(id, EMPTY_SPRITE_IMAGE);
        }
      } catch {
        // ignore duplicate addImage
      }
    };
    gl.on("styleimagemissing", onImageMissing);
    gl.on("error", onErr);

    // Low-RAM mobile GPUs can evict the WebGL context in background: clear the fallback timer only
    // when MapLibre itself confirms painter recovery via its map-level webglcontextrestored event.
    const onContextLost = (e: { originalEvent?: Event }) => {
      e.originalEvent?.preventDefault();
      window.clearTimeout(contextLostTimer);
      contextLostTimer = window.setTimeout(() => {
        if (!disposed) report?.("failed");
      }, CONTEXT_RESTORE_MS);
    };
    const onContextRestored = () => {
      window.clearTimeout(contextLostTimer);
      if (!disposed) {
        gl.resize();
        gl.triggerRepaint();
      }
    };
    gl.on("webglcontextlost", onContextLost);
    gl.on("webglcontextrestored", onContextRestored);

    /* re-measure once layout settles (dvh on mobile): a canvas created from a
       stale container size renders a mis-sized patch until something resizes */
    const raf = requestAnimationFrame(() => {
      if (!disposed) gl.resize();
    });

    return () => {
      // unhook GL listeners before removeLayer: onRemove nulls the GL map
      disposed = true;
      settled = true;
      cancelAnimationFrame(raf);
      unsubDpr();
      if (styleRaf) cancelAnimationFrame(styleRaf);
      window.clearTimeout(timer);
      window.clearTimeout(contextLostTimer);
      gl.off("webglcontextlost", onContextLost);
      gl.off("webglcontextrestored", onContextRestored);
      gl.off("styleimagemissing", onImageMissing);
      gl.off("idle", onIdle);
      gl.off("render", onRender);
      gl.off("load", checkReady);
      gl.off("error", onErr);
      gl.off("styledata", onStyleData);
      map.removeLayer(layer);
    };
  });
</script>
