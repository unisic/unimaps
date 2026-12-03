/**
 * Which live vehicles VehicleLayer draws, and how. Every DOM pill is its own composited layer: with
 * GZM's ~720 pills mounted, six drags of the map spent 5.7 s in long tasks at 4x CPU throttle (real
 * GPU, 2026-10-29) and 0 ms with the pills hidden. Every fleet (each city's and the rail overlay's
 * trains) is therefore drawn as canvas dots while zoomed out, and as pills only around the viewport
 * while zoomed in.
 * Pure (no leaflet), so it runs under node:test.
 */
import type { LatLonBox } from "../shared/polyline";

/** below this zoom a fleet is dots: pills of a zoomed-out view overlap into a smear */
export const PILL_MIN_ZOOM = 13;
/** from this zoom up, pills are always shown regardless of count (vehicles are physically spread out) */
export const PILL_FORCE_ZOOM = 14.5;

/** Shared dot-vs-pill boundary decision used by both fleetMarkers() and VehicleCanvasRenderer. */
export function shouldUseDots(zoom: number, visibleCount: number, maxPills = Infinity, alwaysPills = false): boolean {
  if (alwaysPills) return false;
  if (zoom < PILL_MIN_ZOOM) return true;
  return zoom < PILL_FORCE_ZOOM && visibleCount > maxPills;
}

export function fleetMarkers<T extends { lat: number; lon: number }>(
  shown: T[],
  zoom: number,
  box: LatLonBox,
  /** when zoomed between PILL_MIN_ZOOM and PILL_FORCE_ZOOM, fall back to dots if more than this many vehicles sit in view */
  maxPills = Infinity,
  alwaysPills = false,
): { dots: boolean; list: T[] } {
  if (!alwaysPills && zoom < PILL_MIN_ZOOM) return { dots: true, list: shown };
  const inBox = shown.filter((v) => v.lat >= box.s && v.lat <= box.n && v.lon >= box.w && v.lon <= box.e);
  if (shouldUseDots(zoom, inBox.length, maxPills, alwaysPills)) return { dots: true, list: inBox };
  return { dots: false, list: inBox };
}
