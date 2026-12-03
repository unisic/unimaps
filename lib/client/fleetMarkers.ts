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

export function fleetMarkers<T extends { lat: number; lon: number }>(
  shown: T[],
  zoom: number,
  box: LatLonBox,
  alwaysPills = false,
): { dots: boolean; list: T[] } {
  if (!alwaysPills && zoom < PILL_MIN_ZOOM) return { dots: true, list: shown };
  return { dots: false, list: shown.filter((v) => v.lat >= box.s && v.lat <= box.n && v.lon >= box.w && v.lon <= box.e) };
}
