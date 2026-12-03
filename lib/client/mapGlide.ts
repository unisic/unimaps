import L from "leaflet";
import { easeFly, easeSpring, flyAt, flyDip, glideSeconds, prefersReducedMotion } from "@/lib/client/motion";

/** Leaflet's own frame plumbing, the one flyTo drives (stable across 1.x). A move parks its
 *  frame id in `_flyToFrame`, so `_stop()`, which every drag, pinch, wheel zoom and
 *  setView/flyTo/fitBounds calls first, cancels it exactly like a flyTo. */
type FrameMap = L.Map & {
  _flyToFrame?: number;
  _stop(): L.Map;
  _move(center: L.LatLng, zoom: number): L.Map;
  _moveStart(zoomChanged: boolean, noMoveStart: boolean): L.Map;
  _moveEnd(zoomChanged: boolean): L.Map;
  _animateZoom(center: L.LatLng, zoom: number): void;
  _getCenterOffset(latlng: L.LatLng): L.Point;
};

/** A vector renderer: `_onZoomEnd` re-projects its paths, `_update` redraws them for the view. */
type PathRenderer = L.Renderer & { _update(): void; _onZoomEnd(): void };

/** Farther than this many screens a straight glide smears unloaded tiles: fly out and back in. */
const FLY_SCREENS = 3;
/** Vector renderers pre-draw at most this many screens around the view: every same-zoom glide. */
const MAX_PAD = FLY_SCREENS;
/** px the floating top bar covers (TripLayer pads routes the same) */
const TOP_BAR = 80;
/** right edge of the docked desktop panel: left-3 + w-[400px] (BottomSheet) */
const PANEL_RIGHT = 412;
/** a point this close to the sheet/panel edge counts as covered */
const EDGE = 24;

/** The move in flight per map, closed by `cut` when a drag, pinch, wheel or new move stops it. */
const running = new WeakMap<L.Map, { cut: () => void }>();
const installed = new WeakSet<L.Map>();

/** Container point a focused stop or bus should land on: the middle of the map left visible by
 *  the desktop panel (any `cover` > 0) or the mobile sheet (`cover` = viewport fraction it covers). */
export function focusPoint(map: L.Map, desktop: boolean, cover: number): L.Point {
  const { x: w, y: h } = map.getSize();
  if (cover <= 0) return L.point(w / 2, h / 2);
  return desktop ? L.point((PANEL_RIGHT + w) / 2, h / 2) : L.point(w / 2, (TOP_BAR + h * (1 - cover)) / 2);
}

/** Whether container point `p` sits under the top bar or the panel/sheet `cover` describes. */
export function isCovered(map: L.Map, desktop: boolean, cover: number, p: L.Point): boolean {
  if (p.y < TOP_BAR) return true;
  if (cover <= 0) return false;
  return desktop ? p.x < PANEL_RIGHT + EDGE : p.y > map.getSize().y * (1 - cover) - EDGE;
}

/**
 * Replace Leaflet's CSS zoom animation (wheel, double tap, the +/- buttons, keyboard, pinch
 * release, animated setView/fitBounds) with frame-by-frame zooming around the same point. The
 * CSS one scales a stale basemap canvas, blank at the edges when zooming out until it ends; per
 * frame the GL map renders the real view, as during a pinch. Routes are redrawn on every zoom
 * frame too (pinch, flyTo, these): Leaflet only CSS-scales the SVG until zoomend, a blurry,
 * pixelated route for the whole zoom. Idempotent.
 */
export function installSmoothZoom(map: L.Map): void {
  if (installed.has(map)) return;
  installed.add(map);
  const m = map as FrameMap;
  // Redraw every vector renderer (SVG routes + Canvas vehicle dots) on smooth zoom frames so Leaflet's
  // CSS scale stays 1 instead of stretching 5 px Canvas dots into giant blurry blobs mid-zoom.
  // Cache renderers via layeradd/layerremove instead of scanning every marker on the map at 60-120 Hz.
  const activeRenderers = new Set<PathRenderer>();
  const trackRenderer = (l: L.Layer) => {
    if (l instanceof L.Renderer) activeRenderers.add(l as PathRenderer);
  };
  m.eachLayer(trackRenderer);
  m.on("layeradd", (e: L.LayerEvent) => trackRenderer(e.layer));
  m.on("layerremove", (e: L.LayerEvent) => {
    if (e.layer instanceof L.Renderer) activeRenderers.delete(e.layer as PathRenderer);
  });
  m.on("zoom", () => {
    for (const l of activeRenderers) {
      l._onZoomEnd();
      l._update();
    }
  });
  const stop = m._stop;
  m._stop = function () {
    const cur = running.get(m);
    running.delete(m);
    // stop Leaflet's frame first so any event emitted by cut() sees a settled map state
    const res = stop.call(m);
    cur?.cut();
    return res;
  };
  // called after _moveStart (by _tryAnimatedZoom, or the pinch that began the zoom)
  m._animateZoom = (center, zoom) => {
    const dz = zoom - m.getZoom();
    if (Math.abs(dz) < 1e-6 || prefersReducedMotion()) {
      m._move(center, zoom);
      m._moveEnd(true);
      return;
    }
    // Leaflet's zoom origin, the one point the zoom leaves in place
    const o = m
      .getSize()
      .divideBy(2)
      .add(m._getCenterOffset(center).divideBy(1 - 1 / m.getZoomScale(zoom)));
    zoomFrames(m, m.containerPointToLatLng(o), o, o, zoom, center, glideSeconds(0, dz) * 1000);
  };
}

function svgRenderersOf(m: L.Map): PathRenderer[] {
  const out: PathRenderer[] = [];
  m.eachLayer((l) => {
    // NEVER grow L.Canvas padding to MAX_PAD (3): a 7x7 canvas exceeds iOS Safari's 16.7 MP limit and OOMs Retina GPUs
    if (l instanceof L.SVG) out.push(l as PathRenderer);
  });
  return out;
}

/**
 * Have SVG route renderers draw `pad` screens around the view: Leaflet draws
 * only the view + 10% and redraws on moveend, so a route sliding into view would show up only
 * after the move. Returns the undo; `redraw` re-fits the renderers to the current view (a
 * cut move, no moveend coming to do it).
 */
function growPaths(m: L.Map, pad: number): (redraw: boolean) => void {
  const grown: [PathRenderer, number | undefined][] = [];
  for (const l of svgRenderersOf(m)) {
    if (pad <= (l.options.padding ?? 0.1)) continue;
    grown.push([l, l.options.padding]);
    l.options.padding = pad;
    l._update();
  }
  return (redraw) => {
    for (const [l, pad] of grown) {
      l.options.padding = pad;
      if (redraw) l._update();
    }
  };
}

/** Screens around today's view that the view at `center`/`zoom` reaches: what to pre-draw. */
function padFor(m: L.Map, center: L.LatLng, zoom: number): number {
  const size = m.getSize();
  if (size.x <= 0 || size.y <= 0) return 0.1;
  const c = m.latLngToContainerPoint(center);
  // half the end view, in today's pixels
  const r = size.divideBy(2 * m.getZoomScale(zoom));
  return Math.min(
    MAX_PAD,
    Math.max((r.x - c.x) / size.x, (c.x + r.x) / size.x - 1, (r.y - c.y) / size.y, (c.y + r.y) / size.y - 1),
  );
}

/** `ll` slides on a straight screen line from `p0` to `at` while the zoom eases to `zoom`, landing
 *  exactly on `end`; each frame re-projects like flyTo and pinch do. Caller fired _moveStart. */
function zoomFrames(m: FrameMap, ll: L.LatLng, p0: L.Point, at: L.Point, zoom: number, end: L.LatLng, ms: number) {
  const z0 = m.getZoom();
  const dz = zoom - z0;
  const half = m.getSize().divideBy(2);
  const shift = at.subtract(p0);
  // the map centre that puts `ll` at container point `p` at zoom `z`
  const centerFor = (p: L.Point, z: number) => m.unproject(m.project(ll, z).subtract(p).add(half), z);
  // the GL basemap waits for zoomend to follow pans again
  running.set(m, { cut: () => m.fire("zoomend") });
  let t0: number | null = null;
  const frame = (now: number) => {
    if (t0 === null) t0 = now;
    const t = ms <= 0 ? 1 : Math.min(1, Math.max(0, (now - t0) / ms));
    if (t < 1) {
      const e = easeSpring(t);
      const z = z0 + dz * e;
      m._flyToFrame = requestAnimationFrame(frame);
      m._move(centerFor(p0.add(shift.multiplyBy(e)), z), z);
      return;
    }
    running.delete(m);
    m._move(end, zoom);
    m._moveEnd(true);
  };
  m._flyToFrame = requestAnimationFrame(frame);
}

/** Out, across and back in to `end` at `zoom` (flyAt), 0.9-1.8 s by depth on easeFly. The pan runs in
 *  `z0` pixels, so it crosses mostly while zoomed out. Caller fired _moveStart. */
function flyFrames(m: FrameMap, end: L.LatLng, zoom: number) {
  const z0 = m.getZoom();
  const from = m.project(m.getCenter(), z0);
  const to = m.project(end, z0);
  const size = m.getSize();
  const minSide = Math.max(1, Math.min(size.x, size.y));
  const dip = Math.max(m.getMinZoom(), flyDip(z0, zoom, from.distanceTo(to), minSide));
  const ms = Math.min(1.8, 0.9 + 0.2 * (Math.max(z0, zoom) - dip)) * 1000;
  running.set(m, { cut: () => m.fire("zoomend") });
  let t0: number | null = null;
  const frame = (now: number) => {
    if (t0 === null) t0 = now;
    const t = ms <= 0 ? 1 : Math.min(1, Math.max(0, (now - t0) / ms));
    if (t < 1) {
      const [p, z] = flyAt(easeFly(t), z0, zoom, dip);
      m._flyToFrame = requestAnimationFrame(frame);
      m._move(m.unproject(from.add(to.subtract(from).multiplyBy(p)), z0), z);
      return;
    }
    running.delete(m);
    m._move(end, zoom);
    m._moveEnd(true);
  };
  m._flyToFrame = requestAnimationFrame(frame);
}

/**
 * Bring `target` to container point `at` at `zoom`: the target slides along a straight screen
 * line while the zoom eases in step, on the sheet's spring curve, 0.3-0.6 s by distance. No
 * zoom-out arc (flyTo's hop) unless the target is over FLY_SCREENS away; `fly` always backs out
 * (flyFrames). Same zoom: the map pane slides (Leaflet's own pan path, the GL basemap just moves).
 */
export function glideTo(map: L.Map, target: L.LatLngExpression, zoom: number, at: L.Point, fly = false): void {
  installSmoothZoom(map);
  const m = map as FrameMap;
  m._stop();
  const ll = L.latLng(target);
  const size = m.getSize();
  if (size.x <= 0 || size.y <= 0) {
    m.setView(ll, zoom, { animate: false });
    return;
  }
  const half = size.divideBy(2);
  const p0 = m.latLngToContainerPoint(ll);
  const end = m.unproject(m.project(ll, zoom).subtract(at).add(half), zoom);
  const screens = p0.distanceTo(at) / Math.min(size.x, size.y);
  if (prefersReducedMotion()) {
    m.setView(end, zoom, { animate: false });
    return;
  }
  if (fly) {
    m._moveStart(true, false);
    flyFrames(m, end, zoom);
    return;
  }
  if (screens > FLY_SCREENS) {
    m.flyTo(end, zoom, { duration: 0.8 });
    // after flyTo's own _stop; a cut fly owes the zoomend its zoomstart promised, like a cut zoom
    const fly = { cut: () => m.fire("zoomend") };
    running.set(m, fly);
    m.once("zoomend", () => {
      if (running.get(m) === fly) running.delete(m);
    });
    return;
  }
  const dz = zoom - m.getZoom();
  if (!dz && p0.distanceTo(at) < 1) return;
  const ms = glideSeconds(screens, dz) * 1000;

  if (dz) {
    m._moveStart(true, false);
    zoomFrames(m, ll, p0, at, zoom, end, ms);
    return;
  }

  const pane = m.getPanes().mapPane;
  const from = L.DomUtil.getPosition(pane);
  const shift = at.subtract(p0);
  const restore = growPaths(m, padFor(m, end, zoom));
  running.set(m, {
    cut: () => {
      // snap pane to integer pixels and close the movestart pair cleanly
      L.DomUtil.setPosition(pane, L.DomUtil.getPosition(pane).round());
      restore(true);
      m.fire("moveend");
    },
  });
  m.fire("movestart");
  let t0: number | null = null;
  const pan = (now: number) => {
    if (t0 === null) t0 = now;
    const t = ms <= 0 ? 1 : Math.min(1, Math.max(0, (now - t0) / ms));
    const pos = from.add(shift.multiplyBy(easeSpring(t)));
    L.DomUtil.setPosition(pane, t < 1 ? pos : pos.round());
    if (t < 1) {
      // schedule BEFORE firing `move`: if any `move` listener calls `_stop()`, the scheduled frame is cancelled
      m._flyToFrame = requestAnimationFrame(pan);
      m.fire("move");
      return;
    }
    running.delete(m);
    restore(false);
    m.fire("move");
    m.fire("moveend");
  };
  m._flyToFrame = requestAnimationFrame(pan);
}

/** The lock's own frame pans: no user move, so MapApp keeps marker CSS glides running. */
const locking = new WeakSet<L.Map>();
/** Farther off its spot than this many px the lock glides there (a new focus, a zoom, the start). */
const LOCK_JUMP = 48;
/** A gap this small (rounding) closes at once. */
const LOCK_EXACT = 2;
/** While the lock pans, moveend (URL, stop/vehicle culling, route clipping) runs at most this often. */
const LOCK_MOVEEND_MS = 500;

const chebyshev = (p: L.Point) => Math.max(Math.abs(p.x), Math.abs(p.y));

export function isLockMove(map: L.Map): boolean {
  return locking.has(map);
}

/**
 * Keep `target()` drawn at container point `at()` on every frame: the map pane shifts with the
 * marker by whole pixels (markers sit on rounded layer points), so the bus stays put and the map
 * moves under it. A far spot is reached with glideTo; the lock rests while a glide or a zoom
 * runs. Returns the stop function.
 */
export function lockOn(map: L.Map, target: () => L.LatLng | null, at: () => L.Point): () => void {
  const pane = map.getPanes().mapPane;
  let dirty = false;
  let lastEnd = 0;
  let lastNow = 0;
  let raf = 0;
  let stopped = false;
  // the target's rounded layer point last frame: its own motion is followed at once, the rest
  // (a new focus point, what a glide left over) closes over a few frames
  let prev: L.Point | null = null;
  const frame = (now: number) => {
    raf = 0;
    if (stopped || (typeof document !== "undefined" && document.hidden)) return;
    raf = requestAnimationFrame(frame);
    const dt = lastNow > 0 ? Math.min(100, Math.max(4, now - lastNow)) : 16.67;
    lastNow = now;
    const rawMap = map as unknown as { _animatingZoom?: boolean; touchZoom?: { _zooming?: boolean } };
    const zooming = rawMap._animatingZoom === true || rawMap.touchZoom?._zooming === true;
    if (zooming || running.has(map)) {
      prev = null;
      return;
    }
    const ll = target();
    if (!ll) {
      prev = null;
      return;
    }
    const lp = map.latLngToLayerPoint(ll).round();
    const pos = L.DomUtil.getPosition(pane);
    const want = at().round().subtract(lp);
    if (chebyshev(want.subtract(pos)) > LOCK_JUMP) {
      prev = null;
      glideTo(map, ll, map.getZoom(), at());
      return;
    }
    // a pixel-origin reset (setView) shifts every layer point: no motion to follow then
    const moved = prev && chebyshev(prev.subtract(lp)) <= LOCK_JUMP ? prev.subtract(lp) : L.point(0, 0);
    prev = lp;
    const rest = want.subtract(pos).subtract(moved);
    // dt-normalized exponential damping: identical convergence speed on 30, 60 and 120 Hz screens
    const alpha = 1 - Math.pow(0.75, dt / 16.67);
    const step = moved.add(chebyshev(rest) <= LOCK_EXACT ? rest : rest.multiplyBy(alpha).round());
    if (step.x || step.y) {
      L.DomUtil.setPosition(pane, pos.add(step));
      locking.add(map);
      try {
        map.fire("move");
      } finally {
        locking.delete(map);
      }
      dirty = true;
    }
    if (dirty && now - lastEnd >= LOCK_MOVEEND_MS) {
      lastEnd = now;
      dirty = false;
      map.fire("moveend");
    }
  };
  const onVis = () => {
    if (stopped) return;
    if (document.hidden) {
      if (raf) cancelAnimationFrame(raf);
      raf = 0;
      lastNow = 0;
    } else if (!raf) {
      raf = requestAnimationFrame(frame);
    }
  };
  if (typeof document !== "undefined") document.addEventListener("visibilitychange", onVis);
  if (typeof document === "undefined" || !document.hidden) raf = requestAnimationFrame(frame);
  return () => {
    stopped = true;
    if (raf) cancelAnimationFrame(raf);
    if (typeof document !== "undefined") document.removeEventListener("visibilitychange", onVis);
    if (dirty) map.fire("moveend");
  };
}
