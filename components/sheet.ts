/**
 * Mobile snap points (fraction of viewport visible from bottom):
 * - full: 3/4 (0.75): reveals the timeline while keeping the top 25% of the screen
 *   open to the live map and tracked bus.
 * - half: 2/4 (0.50): balanced half-and-half split between sheet details and map.
 * - peek: the sheet's own drag zone (handle and header) plus the bottom safe area, measured by
 *   BottomSheet and never above half; PEEK (1/4) only stands in until that measurement exists.
 *
 * Pulling the sheet down docks it at `peek` ("przyczepianie się na dole") so the
 * line/trip stays pinned while viewing the map; dragging further past `peek` (or
 * flinging down past it) dismisses the sheet off the bottom edge, alongside ✕ / Esc.
 */
export const FULL = 0.75;
export const HALF = 0.5;
export const PEEK = 0.25;

export type Snap = "peek" | "half" | "full";

/** Viewport fraction a mobile sheet covers at each snap. */
export const SNAP_COVER: Record<Snap, number> = { full: FULL, half: HALF, peek: PEEK };

const sheetCovers = new Map<symbol, () => number>();

/** Register an open sheet's cover getter so lockOn/focusPoint read it without a layout read
 *  (one `closest()` per mounted sheet, for a sheet kept covered by MapApp). */
export function registerSheetCover(getCover: () => number): () => void {
  const token = Symbol();
  sheetCovers.set(token, getCover);
  return () => {
    sheetCovers.delete(token);
  };
}

/** What the open sheet covers once it settles (its snap, never a mid-transition height):
 *  a viewport fraction on mobile, 1 for the docked desktop panel, 0 when none is open. */
export function openSheetCover(): number {
  if (sheetCovers.size > 0) {
    let max = 0;
    for (const fn of sheetCovers.values()) {
      const v = fn();
      if (v > max) max = v;
    }
    return max;
  }
  const el = document.querySelector<HTMLElement>('section[role="dialog"]');
  if (!el) return 0;
  const snap = el.dataset.snap as Snap | undefined;
  return snap ? SNAP_COVER[snap] : 1;
}

/** The mounted BottomSheets, oldest first (MapApp stacks a new sheet over the ones it keeps covered), and the last
 *  one to unmount: a sheet that replaces another starts where that one rested instead of sliding in from below. */
const handoff = {
  open: new Map<symbol, { el: () => HTMLElement | undefined; offset: () => number }>(),
  offset: 0,
  gone: -Infinity,
};

/** Register a mounted sheet; the returned release records where it rested for a sheet mounting right after it. */
export function trackSheet(el: () => HTMLElement | undefined, offset: () => number): () => void {
  const token = Symbol();
  const entry = { el, offset };
  handoff.open.set(token, entry);
  return () => {
    handoff.open.delete(token);
    handoff.offset = offset();
    handoff.gone = performance.now();
  };
}

/** The newest mounted sheet, the one on top once the sheet over it is gone. */
function newest() {
  let last: { el: () => HTMLElement | undefined; offset: () => number } | undefined;
  for (const entry of handoff.open.values()) last = entry;
  return last;
}

/** Where a sheet mounting now starts (px below its full height): the resting offset of the sheet it replaces, the
 *  newest still mounted or one gone under 100 ms ago (a close and an open in one flush), else null (nothing before it).
 *  Call before trackSheet. */
export function handoffFrom(now: number): number | null {
  const prev = newest();
  if (prev) return prev.offset();
  return now - handoff.gone < 100 ? handoff.offset : null;
}

/** A back step (a trip back to the stop it was opened from): the sheet mounting right after it slides its content in
 *  from the left, the way back, instead of from the right. */
let backAt = -Infinity;
export function markBack(): void {
  backAt = performance.now();
}
export function handoffBack(now: number): boolean {
  return now - backAt < 100;
}

/** The sheet left on top, to take focus when a closing sheet's own target is gone. */
export function topSheet(): HTMLElement | undefined {
  return newest()?.el();
}

// Apple WWDC 2018 Fluid Interfaces rubber-band formula
export function rubberband(overshoot: number, dimension: number, constant = 0.45): number {
  return (overshoot * dimension * constant) / (dimension + constant * Math.abs(overshoot));
}

/** Release velocity in px/s (positive = downward): from the oldest drag sample (oldest first) of the last 80 ms
 *  before the release to the release itself. A finger that slows or holds before lifting reads slower the longer it
 *  holds, 0 after 80 ms still. */
export function releaseVelocity(moves: readonly { y: number; t: number }[], release: { y: number; t: number }): number {
  const first = moves.find((m) => m.t >= release.t - 80);
  if (!first) return 0;
  const dt = (release.t - first.t) / 1000;
  return dt > 0.008 ? (release.y - first.y) / dt : 0;
}

/** Settle duration (ms) for a sheet released `distance` px from its target (positive = downward) at `velocity` px/s
 *  (same sign convention). 2250 = 1000 x 2.25, the initial slope (0.72 / 0.32) of --ease-spring: the sheet leaves
 *  the finger at the finger's speed, clamped to 200-450 ms. Slower than 50 px/s, or away from the target: 350 ms. */
export function settleMs(distance: number, velocity: number): number {
  if (Math.abs(velocity) < 50 || Math.sign(velocity) !== Math.sign(distance)) return 350;
  return Math.min(450, Math.max(200, (2250 * Math.abs(distance)) / Math.abs(velocity)));
}

/** Whether a downward drag release past `peek` should dismiss the sheet: either dragged past
 *  half of the peek height (and not thrown back up), or flung downward fast enough that the
 *  projected height clears the same threshold. */
export function shouldDismissSheet(curVisibleH: number, projectedH: number, peekV: number, releaseVel: number): boolean {
  const cutoff = peekV * 0.5;
  return (curVisibleH <= cutoff && releaseVel >= -150) || (projectedH <= cutoff && releaseVel > 450);
}
