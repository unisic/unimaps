/**
 * Prioritized pointer hit-test, click dispatch, and hover cursor coordinator for canvas map layers
 * (fleet vehicles at priority 20, stops at priority 10).
 *
 * Keeps interactive behavior identical to Leaflet DOM markers:
 *  - Vehicles sit above stops and win clicks, hover, and long-press suppression;
 *  - Controls, popups, tooltips, and DOM markers in higher panes (`tripVehicle`, journey pins/callouts)
 *    are never intercepted;
 *  - Drags and pinch-zooms never fire accidental taps;
 *  - Mouse and pen hover; touch pointer moves do no hover work;
 *  - A tap on markers that overlap (vehicles, stops, stations) asks the map's pick handler, when one is set, to let
 *    the rider choose from the list instead of aiming between them.
 */
import type L from "leaflet";

import type { Stop, Vehicle } from "./types";

/** One marker under a tap: what the picker lists. */
export type MapPick = { kind: "vehicle"; v: Vehicle } | { kind: "stop"; s: Stop };

export interface CanvasHitLayer {
  /** Higher priority wins (e.g. vehicles = 20, stops = 10). */
  priority: number;
  /** Test whether `(cx, cy)` in map-container pixels hits an item in this layer. */
  hitTest(cx: number, cy: number, touch: boolean): boolean;
  /** Handle a confirmed tap/click at `(cx, cy)`. Return true if handled. */
  onClick(cx: number, cy: number, touch: boolean): boolean;
  /** Mouse or pen hover update. Return true if this layer claims hover at `(cx, cy)` (pass NaN to clear). */
  onHover?(cx: number, cy: number): boolean;
  /** Every item of this layer under `(cx, cy)` worth naming in the picker, the one `onClick` would open first. */
  picksAt?(cx: number, cy: number, touch: boolean): MapPick[];
}

const SKIP_TARGET_SELECTOR =
  ".leaflet-control, .leaflet-popup, .leaflet-tooltip, .leaflet-tripVehicle-pane, .journey-callout-marker, .journey-pin-marker";

interface MapCoordinator {
  layers: CanvasHitLayer[];
  dispose: () => void;
}

const coordinators = new WeakMap<L.Map, MapCoordinator>();
/* apart from the coordinator: it lives only while a layer is registered, the handler for the map's life */
const pickHandlers = new WeakMap<L.Map, (picks: MapPick[]) => void>();

function shouldIgnoreTarget(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest(SKIP_TARGET_SELECTOR) !== null;
}

function containerCoords(container: HTMLElement, clientX: number, clientY: number): [number, number] {
  const r = container.getBoundingClientRect();
  return [clientX - r.left, clientY - r.top];
}

function getOrCreate(map: L.Map): MapCoordinator {
  let coord = coordinators.get(map);
  if (coord) return coord;

  const layers: CanvasHitLayer[] = [];
  const container = map.getContainer();

  let downX = 0;
  let downY = 0;
  let lastPointerType = "mouse";
  let moved = false;
  const activePointerIds = new Set<number>();
  let hoverRaf = 0;
  let hoverX = NaN;
  let hoverY = NaN;
  let hoverClaimed = false;

  const clearHover = () => {
    if (hoverRaf) {
      cancelAnimationFrame(hoverRaf);
      hoverRaf = 0;
    }
    if (!hoverClaimed) return;
    hoverClaimed = false;
    for (const l of layers) l.onHover?.(NaN, NaN);
    if (container.style.cursor === "pointer") container.style.cursor = "";
  };

  const onPointerDown = (e: PointerEvent) => {
    lastPointerType = e.pointerType || "mouse";
    activePointerIds.add(e.pointerId);
    if (activePointerIds.size > 1) {
      moved = true;
      return;
    }
    downX = e.clientX;
    downY = e.clientY;
    moved = false;
  };

  const onPointerMoveGuard = (e: PointerEvent) => {
    if (activePointerIds.size === 1 && !moved) {
      const dx = e.clientX - downX;
      const dy = e.clientY - downY;
      if (dx * dx + dy * dy > 36) moved = true;
    }
  };

  const onPointerUp = (e: PointerEvent) => {
    activePointerIds.delete(e.pointerId);
  };

  const onWindowBlur = () => {
    activePointerIds.clear();
    clearHover();
  };

  // a programmatic pan or zoom (follow-me fires one about every second) must not swallow a tap in flight
  const onMoveStart = () => clearHover();
  const onDragStart = () => {
    moved = true;
    clearHover();
  };

  // Capture-phase click: lets vehicles/stops above SVG polylines claim clicks before overlayPane paths
  const onClick = (e: MouseEvent) => {
    if (moved || e.button !== 0 || shouldIgnoreTarget(e.target)) return;
    const [cx, cy] = containerCoords(container, e.clientX, e.clientY);
    const touch = lastPointerType !== "mouse";
    const pick = pickHandlers.get(map);
    if (pick) {
      // priority order: the vehicles above the stops
      const picks = layers.flatMap((l) => l.picksAt?.(cx, cy, touch) ?? []);
      if (picks.length > 1) {
        e.stopPropagation();
        pick(picks);
        return;
      }
    }
    for (const l of layers) {
      if (l.onClick(cx, cy, touch)) {
        e.stopPropagation();
        return;
      }
    }
  };

  // Suppress native right-click / Android long-press menu on vehicles & stops
  const onContextMenu = (e: MouseEvent) => {
    if (shouldIgnoreTarget(e.target)) return;
    const [cx, cy] = containerCoords(container, e.clientX, e.clientY);
    const touch = lastPointerType !== "mouse";
    for (const l of layers) {
      if (l.hitTest(cx, cy, touch)) {
        e.preventDefault();
        e.stopPropagation();
        return;
      }
    }
  };

  const flushHover = () => {
    hoverRaf = 0;
    if (Number.isNaN(hoverX)) {
      clearHover();
      return;
    }
    let owner: CanvasHitLayer | null = null;
    for (const l of layers) {
      if (!owner && l.onHover?.(hoverX, hoverY)) {
        owner = l;
      } else {
        l.onHover?.(NaN, NaN);
      }
    }
    hoverClaimed = owner !== null;
    container.style.cursor = owner ? "pointer" : "";
  };

  // per event, not per device: a 2-in-1 or a page loaded under touch emulation also has a mouse
  const onHoverMove = (e: PointerEvent) => {
    if (e.pointerType === "touch" || activePointerIds.size > 0 || shouldIgnoreTarget(e.target)) {
      if (hoverClaimed) clearHover();
      return;
    }
    const [cx, cy] = containerCoords(container, e.clientX, e.clientY);
    hoverX = cx;
    hoverY = cy;
    if (!hoverRaf) hoverRaf = requestAnimationFrame(flushHover);
  };

  // pointerleave, not mouseleave: a pen leaving hover range may send no compatibility mouse event
  const onPointerLeave = () => {
    hoverX = NaN;
    hoverY = NaN;
    clearHover();
  };

  container.addEventListener("pointerdown", onPointerDown, { passive: true, capture: true });
  container.addEventListener("pointermove", onPointerMoveGuard, { passive: true, capture: true });
  document.addEventListener("pointerup", onPointerUp, { passive: true, capture: true });
  document.addEventListener("pointercancel", onPointerUp, { passive: true, capture: true });
  window.addEventListener("blur", onWindowBlur);
  container.addEventListener("click", onClick, true);
  container.addEventListener("contextmenu", onContextMenu, true);
  container.addEventListener("pointermove", onHoverMove, { passive: true });
  container.addEventListener("pointerleave", onPointerLeave, { passive: true });
  map.on("dragstart", onDragStart);
  map.on("zoomstart movestart", onMoveStart);

  coord = {
    layers,
    dispose: () => {
      clearHover();
      activePointerIds.clear();
      container.removeEventListener("pointerdown", onPointerDown, true);
      container.removeEventListener("pointermove", onPointerMoveGuard, true);
      document.removeEventListener("pointerup", onPointerUp, true);
      document.removeEventListener("pointercancel", onPointerUp, true);
      window.removeEventListener("blur", onWindowBlur);
      container.removeEventListener("click", onClick, true);
      container.removeEventListener("contextmenu", onContextMenu, true);
      container.removeEventListener("pointermove", onHoverMove);
      container.removeEventListener("pointerleave", onPointerLeave);
      map.off("dragstart", onDragStart);
      map.off("zoomstart movestart", onMoveStart);
    },
  };
  coordinators.set(map, coord);
  return coord;
}

export function registerCanvasHitLayer(map: L.Map, layer: CanvasHitLayer): () => void {
  const coord = getOrCreate(map);
  coord.layers.push(layer);
  coord.layers.sort((a, b) => b.priority - a.priority);
  return () => {
    const idx = coord.layers.indexOf(layer);
    if (idx >= 0) coord.layers.splice(idx, 1);
    if (coord.layers.length === 0) {
      coord.dispose();
      coordinators.delete(map);
    }
  };
}

/** Check whether any registered canvas layer hits Leaflet container point `pt` (e.g. iOS tapHold contextmenu). */
export function hasCanvasHitAt(map: L.Map, pt: L.Point): boolean {
  const coord = coordinators.get(map);
  if (!coord) return false;
  for (const l of coord.layers) {
    if (l.hitTest(pt.x, pt.y, true)) return true;
  }
  return false;
}

/** Route a tap on overlapping markers to `fn` (more than one under it); without one the top marker opens. Returns
 *  the unset. */
export function setCanvasPickHandler(map: L.Map, fn: (picks: MapPick[]) => void): () => void {
  pickHandlers.set(map, fn);
  return () => {
    if (pickHandlers.get(map) === fn) pickHandlers.delete(map);
  };
}
