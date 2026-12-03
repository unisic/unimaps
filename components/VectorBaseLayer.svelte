<script module lang="ts">
  import L from "leaflet";
  import { setWorkerUrl, type MapStyleImageMissingEvent } from "maplibre-gl";
  import "maplibre-gl/dist/maplibre-gl.css";
  import "@maplibre/maplibre-gl-leaflet";

  import type { BasemapStatus } from "@/components/topbar";

  /* maplibre-gl 6 looks for its worker next to its own module (import.meta.url), a file
     the bundler never emits: every map failed with "Worker failed to load" and fell back
     to raster tiles. new URL(…, import.meta.url) makes the bundler ship it as an asset. */
  setWorkerUrl(new URL("../node_modules/maplibre-gl/dist/maplibre-gl-worker.mjs", import.meta.url).href);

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

  /** OpenFreeMap labels read `coalesce(name_en, name)`: "Warsaw", "Krakow" next to Polish street names */
  const polishLabel = (e: unknown): unknown =>
    Array.isArray(e) ? (e[0] === "get" && e[1] === "name_en" ? ["get", "name:pl"] : e.map(polishLabel)) : e;

  /** style JSON never arrived after this long: give up and let the caller fall back */
  const STYLE_TIMEOUT_MS = 5_000;
</script>

<script lang="ts">
  import { untrack } from "svelte";

  import { getDeviceProfile, isSoftwareWebGL } from "@/lib/client/deviceProfile";

  /**
   * Renders an OpenFreeMap vector style (MapLibre GL) as the Leaflet base layer:
   * the same free, keyless, crisp basemap zbiorkom.live uses. The GL canvas draws
   * into Leaflet's `tilePane` (z-index 200), so vehicle/stop markers and trip
   * routes stay on top untouched.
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
    /** paint overrides by layer id (BaseLayer.paint), applied when the style loads */
    paint?: Record<string, Record<string, string>>;
    /** basemap readiness for the caller's loading veil / raster fallback; an effect dependency */
    onStatus?: (s: BasemapStatus) => void;
  } = $props();

  const LEGACY_FILTER_OPS = new Set(["==", "!=", "<", "<=", ">", ">=", "in", "!in", "has", "!has"]);
  const isLegacyFilter = (f: unknown): boolean =>
    Array.isArray(f) && typeof f[0] === "string" && LEGACY_FILTER_OPS.has(f[0]) && typeof f[1] === "string";

  $effect(() => {
    const report = onStatus;
    const profile = getDeviceProfile();
    const opts: BridgeOptions = {
      style,
      attribution: OFM_ATTRIBUTION,
      // ---- smoothness tuning ----
      // moderate padding: keep enough margin for fluid panning without overloading initial network download
      padding: 0.08,
      // 0 ms on balanced/high = re-centre every rAF (120 Hz ProMotion); 16 ms cap on low-end
      updateInterval: profile.glUpdateInterval,
      // no cross-fade: freshly loaded tiles snap in instead of ghosting for 300ms
      fadeDuration: 0,
      /* a phone's DPR 3 canvas is 2.25x the pixels of a DPR 2 one, repainted on every pan frame: panning at 4x CPU
         throttle left the main thread 66 % idle (2026-11-13), so the cost on a phone is the GPU's fill rate */
      pixelRatio: profile.glPixelRatio,
      // keep lots of already-rendered tiles so zoom-out/in & back-pan are instant; tuned to device RAM class
      maxTileCacheSize: profile.maxTileCacheSize,
      // don't re-download still-valid tiles mid-session
      refreshExpiredTiles: false,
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
       We do NOT block on areTilesLoaded() across the entire surrounding region,
       allowing the progressive vector basemap to display immediately. */
    // the caller's handler reads its own state: tracked here, it would re-create the layer
    untrack(() => report?.("loading"));
    const gl = layer.getMaplibreMap(); // _glMap exists synchronously after addTo
    const canvas = gl.getCanvas();
    // If running on a software WebGL rasterizer (SwiftShader/llvmpipe), cap pixelRatio to 1 to avoid stutter
    try {
      const ctx = (canvas.getContext("webgl2") ?? canvas.getContext("webgl")) as
        | WebGLRenderingContext
        | WebGL2RenderingContext
        | null;
      if (isSoftwareWebGL(ctx) && gl.getPixelRatio() > 1) gl.setPixelRatio(1);
    } catch {
      // ignore context inspection failures
    }

    let settled = false;
    let disposed = false;
    let styleRaf = 0;
    let ctxLostTimer = 0;

    const settle = (s: BasemapStatus) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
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

    const onRender = () => {
      if (settled) return;
      if (gl.isStyleLoaded()) settle("ready");
    };

    type Filter = Parameters<typeof gl.setFilter>[1];
    type PaintProp = Parameters<typeof gl.setPaintProperty>[1];
    const onStyleLoad = () => {
      for (const l of gl.getStyle().layers) {
        for (const [prop, value] of Object.entries(paint?.[l.id] ?? {})) gl.setPaintProperty(l.id, prop as PaintProp, value);
        // text-field is a symbol layer's layout property
        const f = l.type === "symbol" ? l.layout?.["text-field"] : undefined;
        if (JSON.stringify(f ?? null).includes('"name_en"')) gl.setLayoutProperty(l.id, "text-field", polishLabel(f) as typeof f);
        /* the basemap's own stop and station icons sit under (and collide with) our stop markers, and its train
           station icon stood beside our rail station marker as a twin: all of them go, on every page. Subclasses as
           OpenFreeMap's tiles carry them (decoded 2026-11-08: bus/bus_stop, bus/bus_station, railway/tram_stop;
           2026-12-01: railway/station, railway/halt); "Jasna" draws them through poi_transit and poi_r1, "Ciemna"
           has no poi layer */
        if (l.type === "symbol" && l["source-layer"] === "poi") {
          const notStop: Filter = [
            "!",
            [
              "any",
              ["match", ["get", "subclass"], ["bus_stop", "bus_station", "tram_stop"], true, false],
              ["all", ["==", ["get", "class"], "railway"], ["match", ["get", "subclass"], ["station", "halt"], true, false]],
            ],
          ];
          /* OpenFreeMap's filters are expressions; a legacy one cannot be combined with one, so skip legacy filters
             to avoid triggering a spurious MapLibre validation error event */
          if (!l.filter) gl.setFilter(l.id, notStop);
          else if (!isLegacyFilter(l.filter)) gl.setFilter(l.id, ["all", l.filter, notStop] as Filter);
        }
      }
    };
    gl.once("style.load", onStyleLoad);

    let styleArrived = false;
    const onStyleData = () => {
      styleArrived = true;
      styleRaf = requestAnimationFrame(checkReady);
    };
    gl.once("styledata", onStyleData);
    gl.once("load", checkReady);
    gl.on("render", onRender);
    gl.once("idle", onIdle);

    const onContextLost = (e: Event) => {
      e.preventDefault();
      window.clearTimeout(ctxLostTimer);
      ctxLostTimer = window.setTimeout(() => {
        if (!disposed) report?.("failed");
      }, 2500);
    };
    const onContextRestored = () => {
      window.clearTimeout(ctxLostTimer);
      if (!disposed) {
        gl.resize();
        gl.triggerRepaint();
      }
    };
    canvas.addEventListener("webglcontextlost", onContextLost);
    canvas.addEventListener("webglcontextrestored", onContextRestored);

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
      if (styleRaf) cancelAnimationFrame(styleRaf);
      window.clearTimeout(timer);
      window.clearTimeout(ctxLostTimer);
      canvas.removeEventListener("webglcontextlost", onContextLost);
      canvas.removeEventListener("webglcontextrestored", onContextRestored);
      gl.off("styleimagemissing", onImageMissing);
      gl.off("idle", onIdle);
      gl.off("render", onRender);
      gl.off("load", checkReady);
      gl.off("error", onErr);
      gl.off("styledata", onStyleData);
      gl.off("style.load", onStyleLoad);
      map.removeLayer(layer);
    };
  });
</script>
