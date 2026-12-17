/**
 * Hit geometry of the map canvases: the fleet's (lib/client/vehicleCanvas.ts) and the stops'
 * (lib/client/stopsCanvas.ts). Pure (no leaflet), so it runs under node:test. Points are canvas-local CSS px.
 * A finger gets more room than a mouse: a dot's radius grows to 16 px, a pill's box to at least 40 x 36 px and a
 * stop's circle by 10 px, which is also why close markers overlap under one tap.
 */

/** most markers one tap of one layer hands the picker: bounds its list and the per-tap allocation */
export const MAX_PICK = 12;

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

export interface StopHitBox {
  cx: number;
  cy: number;
  /** the marker's radius */
  hitR: number;
}

/** The stop under a point (the nearest centre, so a neighbour's larger touch circle never steals the tap), then
 *  every other one under it whose marker overlaps that stop's: poles drawn apart keep their one-tap open. Nearest
 *  first, at most `max`; on a tie the later painted (top) one first. */
export function stopsAt<T extends StopHitBox>(
  drawn: readonly T[],
  count: number,
  px: number,
  py: number,
  touch: boolean,
  max: number,
): T[] {
  const extra = touch ? 10 : 3;
  const under: { d: T; dd: number }[] = [];
  for (let i = count - 1; i >= 0; i--) {
    const d = drawn[i];
    const r = d.hitR + extra;
    const dd = (px - d.cx) ** 2 + (py - d.cy) ** 2;
    if (dd <= r * r) under.push({ d, dd });
  }
  if (under.length === 0) return [];
  under.sort((a, b) => a.dd - b.dd);
  const near = under[0].d;
  const out = [near];
  for (let i = 1; i < under.length && out.length < max; i++) {
    const d = under[i].d;
    if ((d.cx - near.cx) ** 2 + (d.cy - near.cy) ** 2 < (d.hitR + near.hitR) ** 2) out.push(d);
  }
  return out;
}
