/**
 * Hit geometry of the fleet canvas (lib/client/vehicleCanvas.ts). Pure (no leaflet), so it runs under node:test.
 * Points are canvas-local CSS px. A finger gets more room than a mouse: a dot's radius grows to 16 px and a
 * pill's box to at least 40 x 36 px, which is also why close markers overlap under one tap.
 */
export interface HitBox {
  id: string;
  cx: number;
  cy: number;
  /** half the pill's width and height */
  hw: number;
  hh: number;
  dot: boolean;
}

export function hitContains(h: HitBox, px: number, py: number, touch: boolean): boolean {
  if (h.dot) {
    const r = touch ? 16 : 9;
    const dx = px - h.cx;
    const dy = py - h.cy;
    return dx * dx + dy * dy <= r * r;
  }
  const pad = touch ? 8 : 3;
  const hw = Math.max(h.hw + pad, touch ? 20 : 0);
  const hh = Math.max(h.hh + pad, touch ? 18 : 0);
  return Math.abs(px - h.cx) <= hw && Math.abs(py - h.cy) <= hh;
}

/** Every hit under a point, top-most first (`hits[0..count)` is in paint order), each id once, at most `max`. */
export function hitsAt<T extends HitBox>(
  hits: readonly T[],
  count: number,
  px: number,
  py: number,
  touch: boolean,
  max: number,
): T[] {
  const out: T[] = [];
  for (let i = count - 1; i >= 0 && out.length < max; i--) {
    const h = hits[i];
    if (hitContains(h, px, py, touch) && !out.some((o) => o.id === h.id)) out.push(h);
  }
  return out;
}
