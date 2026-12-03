/**
 * Zero-allocation Spherical Mercator (EPSG:3857) projection matching Leaflet's `L.CRS.EPSG3857`.
 * Lets canvas marker layers project hundreds of vehicles/stops per frame without allocating
 * temporary `[lat, lon]`, `L.LatLng`, or `L.Point` objects.
 */

const DEG2RAD = Math.PI / 180;
const INV_4PI = 1 / (4 * Math.PI);
const MAX_LAT = 85.0511287798;

export interface PixelPoint {
  x: number;
  y: number;
}

/** World pixel width at Leaflet zoom `z` (`256 * 2^z`). */
export function mercatorScale(zoom: number): number {
  return 256 * 2 ** zoom;
}

/**
 * Project `(lat, lon)` to pixels relative to `(originX, originY)` (e.g. `pixelOrigin + canvasTopLeft`).
 * Writes into `out` to avoid per-item allocations in tight canvas draw loops.
 */
export function projectMercator(
  lat: number,
  lon: number,
  scale: number,
  originX: number,
  originY: number,
  out: PixelPoint,
): void {
  const clamped = lat > MAX_LAT ? MAX_LAT : lat < -MAX_LAT ? -MAX_LAT : lat;
  const sin = Math.sin(clamped * DEG2RAD);
  out.x = scale * (lon / 360 + 0.5) - originX;
  out.y = scale * (0.5 - Math.log((1 + sin) / (1 - sin)) * INV_4PI) - originY;
}
