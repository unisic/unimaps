/**
 * Lightweight 2D spatial hash grid for fast viewport culling of large point sets (e.g. 7,500+ GZM stops).
 * Pure (no Leaflet / DOM), unit-tested under node:test.
 */
import type { LatLonBox } from "../shared/polyline";

/** Cell size in degrees (~1.1 km latitude × ~0.7 km longitude in Poland). */
const DEFAULT_CELL_DEG = 0.01;
/** Pack two signed cell integers into one JS safe integer key (avoids per-cell string allocations). */
const KEY_BIAS = 1 << 20;
const KEY_MULT = 1 << 21;

const cellKey = (cx: number, cy: number): number => (cx + KEY_BIAS) * KEY_MULT + (cy + KEY_BIAS);

export interface SpatialGrid<T extends { lat: number; lon: number }> {
  readonly size: number;
  /** Return every item inside `box` (inclusive). */
  query(box: LatLonBox): T[];
}

export function buildSpatialGrid<T extends { lat: number; lon: number }>(
  items: readonly T[],
  cellDeg = DEFAULT_CELL_DEG,
): SpatialGrid<T> {
  const cells = new Map<number, T[]>();
  const inv = 1 / cellDeg;
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    const k = cellKey(Math.floor(item.lon * inv), Math.floor(item.lat * inv));
    let bucket = cells.get(k);
    if (!bucket) {
      bucket = [];
      cells.set(k, bucket);
    }
    bucket.push(item);
  }

  return {
    size: items.length,
    query(box: LatLonBox): T[] {
      if (items.length === 0) return [];
      const x0 = Math.floor(box.w * inv);
      const x1 = Math.floor(box.e * inv);
      const y0 = Math.floor(box.s * inv);
      const y1 = Math.floor(box.n * inv);
      // Huge zoomed-out query box: scanning the flat list beats iterating thousands of empty cells
      const cellCount = (x1 - x0 + 1) * (y1 - y0 + 1);
      const out: T[] = [];
      if (cellCount > cells.size * 2) {
        for (let i = 0; i < items.length; i++) {
          const it = items[i];
          if (it.lat >= box.s && it.lat <= box.n && it.lon >= box.w && it.lon <= box.e) out.push(it);
        }
        return out;
      }
      for (let cx = x0; cx <= x1; cx++) {
        for (let cy = y0; cy <= y1; cy++) {
          const bucket = cells.get(cellKey(cx, cy));
          if (!bucket) continue;
          for (let i = 0; i < bucket.length; i++) {
            const it = bucket[i];
            if (it.lat >= box.s && it.lat <= box.n && it.lon >= box.w && it.lon <= box.e) out.push(it);
          }
        }
      }
      return out;
    },
  };
}
