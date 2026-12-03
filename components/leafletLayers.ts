import type L from "leaflet";

import type { IconDef } from "@/components/icon-paths";

/**
 * Keyed map layers, the way react-leaflet's keyed children behaved: each pass `put`s the layers it wants by key. A
 * known key is updated in place (setLatLngs / setStyle keep its place in the SVG z-order and rebuild nothing), a new
 * one is created and added on top, and `sweep()` removes every key the pass did not put.
 */
export class KeyedLayers {
  private readonly map: L.Map;
  private readonly live = new Map<string, L.Layer>();
  private readonly seen = new Set<string>();

  constructor(map: L.Map) {
    this.map = map;
  }

  /** A key always maps to the layer type its `create` returns. */
  put<T extends L.Layer>(key: string, create: () => T, update: (layer: T) => void): T {
    this.seen.add(key);
    const cur = this.live.get(key) as T | undefined;
    if (cur) {
      update(cur);
      return cur;
    }
    const made = create().addTo(this.map);
    this.live.set(key, made);
    return made;
  }

  sweep(): void {
    for (const [key, layer] of this.live) {
      if (this.seen.has(key)) continue;
      layer.remove();
      this.live.delete(key);
    }
    this.seen.clear();
  }

  clear(): void {
    for (const layer of this.live.values()) layer.remove();
    this.live.clear();
    this.seen.clear();
  }
}

/** A drawn route: the line over a casing in the map's contrast colour (.route-casing), 2 px of it on each side. */
export const ROUTE_CASING: L.PolylineOptions = { color: "#0d1013", className: "route-casing", weight: 10, opacity: 0.85, lineCap: "round", lineJoin: "round" };
export const routeLine = (color: string): L.PolylineOptions => ({ color, className: "route-line", weight: 6, opacity: 1, lineCap: "round", lineJoin: "round" });
/** A stop on a drawn route: a ring in the line colour around a fill in the map's contrast colour (.route-stop), wider than the casing. */
export const routeStop = (color: string): L.CircleMarkerOptions => ({ color, weight: 3, radius: 5.5, opacity: 1, fillColor: "#0d1013", fillOpacity: 1, className: "route-stop" });

/** The line colour as --route-c on the path, for globals.css to lift on the dark basemap: a stroke attribute cannot hold a var(). */
export function setRouteColor(path: L.Path, color: string): void {
  const e = path.getElement();
  if (e instanceof SVGElement) e.style.setProperty("--route-c", color);
}

/** A rail route over its line: dashes in the casing colour along the centre (.route-rail-ties), the railway map symbol. */
export const RAIL_TIES: L.PolylineOptions = { color: "#0d1013", className: "route-rail-ties", weight: 3, opacity: 1, dashArray: "10 10", lineCap: "butt", lineJoin: "round", interactive: false };
/** A station on a drawn rail route: a ring in the map's text colour around a fill of its ground (.route-station). */
export const routeStation = (terminus: boolean): L.CircleMarkerOptions => ({ color: "#e8eaed", weight: 2.5, radius: terminus ? 6.5 : 5, opacity: 1, fillColor: "#0d1013", fillOpacity: 1, className: "route-station" });

/** Tooltip DOM: strings become text nodes (upstream names are never parsed as HTML, as a Leaflet string would be). */
export function el(tag: string, className: string, ...kids: (Node | string)[]): HTMLElement {
  const e = document.createElement(tag);
  if (className) e.className = className;
  e.append(...kids);
  return e;
}

/** An icon for that DOM, as Icon.svelte draws it (bold, 1em, currentColor). Its markup is the generated path set:
 *  never pass it anything built from upstream data. */
export function svgIcon(icon: IconDef, className: string): SVGSVGElement {
  const s = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  for (const [k, v] of Object.entries({ viewBox: "0 0 256 256", width: "1em", height: "1em", fill: "currentColor", "aria-hidden": "true", class: className }))
    s.setAttribute(k, v);
  s.innerHTML = icon.bold;
  return s;
}
