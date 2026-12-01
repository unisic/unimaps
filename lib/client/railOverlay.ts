/**
 * The rail network (Koleje Śląskie) drawn over every city's map: its stations, its trains, its lines in the
 * search and its alerts in "Utrudnienia", whatever the page's city (lib/client/city.ts). Pure helpers: the
 * gates that keep its polls off where nobody can see it, and the merge of its hits after the page's own.
 */
import type { VehiclesClock } from "./vehicleAnimator";

/** The overlay network: the one `rail` entry of lib/shared/cities.json. */
export const RAIL_NET = "ks" as const;

export interface BBox {
  s: number;
  w: number;
  n: number;
  e: number;
}

/** The extent of a stop list; null while it is empty. */
export function stopsBBox(stops: readonly { lat: number; lon: number }[]): BBox | null {
  if (!stops.length) return null;
  const b = { s: Infinity, w: Infinity, n: -Infinity, e: -Infinity };
  for (const { lat, lon } of stops) {
    if (lat < b.s) b.s = lat;
    if (lat > b.n) b.n = lat;
    if (lon < b.w) b.w = lon;
    if (lon > b.e) b.e = lon;
  }
  return b;
}

/** `b` grown by `frac` of its own size on every side (Leaflet's `LatLngBounds.pad`). */
export function padBBox(b: BBox, frac: number): BBox {
  const dLat = (b.n - b.s) * frac;
  const dLon = (b.e - b.w) * frac;
  return { s: b.s - dLat, w: b.w - dLon, n: b.n + dLat, e: b.e + dLon };
}

const intersects = (a: BBox, b: BBox): boolean => a.s <= b.n && b.s <= a.n && a.w <= b.e && b.w <= a.e;

/** The trains are polled only while the map's view, padded by a quarter, touches the network and the tab is
 *  shown: a page elsewhere in Poland, or in the background, asks nothing. */
export function railPollOn(view: BBox | null, net: BBox | null, hidden: boolean): boolean {
  return !hidden && view != null && net != null && intersects(padBBox(view, 0.25), net);
}

/** The network's alerts join "Utrudnienia" on a page whose city centre lies within 0.3 deg of the network. */
export function railNewsOn(center: readonly [number, number], net: BBox | null): boolean {
  if (!net) return false;
  const [lat, lon] = center;
  return lat >= net.s - 0.3 && lat <= net.n + 0.3 && lon >= net.w - 0.3 && lon <= net.e + 0.3;
}

/** The clock of a fleet merged from two polls: the newer receive. Both polls come from the same server, so either
 *  pairs a receive time with the same server clock; the newer one is the poll that just changed the merge, whose
 *  fixes arrived at that time (the older poll's vehicles are unchanged and keep the fixes they already have). */
export function newerClock(a: VehiclesClock | undefined, b: VehiclesClock | undefined): VehiclesClock | null {
  if (!a || !b) return a ?? b ?? null;
  return b.recvPerf > a.recvPerf ? b : a;
}

/** The page's hits first, then the network's, `cap` in all: the network keeps at least `reserve` places when it
 *  matches ("Katowice" on the GZM page fills every place with its poles, the station must still show). */
export function ownFirst<T>(own: readonly T[], other: readonly T[], cap: number, reserve = 2): T[] {
  const nOwn = Math.min(own.length, Math.max(cap - reserve, cap - other.length));
  return [...own.slice(0, nOwn), ...other.slice(0, cap - nOwn)];
}
