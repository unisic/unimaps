/** The welcome screen's transit scene, pure: octilinear routes out of the logo with rounded bends, their stops,
 *  and the SMIL timing that drives a vehicle along one, stopping at each stop. Coordinates are px around the hub. */

export type Pt = readonly [number, number];

export interface Track {
  /** the SVG path, every bend an arc of the given radius */
  d: string;
  /** px along the path */
  len: number;
  /** each stop: px along the path, and its point */
  stops: { at: number; x: number; y: number }[];
}

const r1 = (n: number) => Math.round(n * 10) / 10;

/** A polyline with every bend rounded to `radius`, stops spread along its straight runs (one per ~150 px, none
 *  within `hubClear` px of the first point, where the logo covers them). */
export function track(pts: readonly Pt[], radius: number, hubClear: number): Track {
  const dirs = pts.slice(1).map((p, i) => {
    const dx = p[0] - pts[i][0];
    const dy = p[1] - pts[i][1];
    const l = Math.hypot(dx, dy);
    return { ux: dx / l, uy: dy / l, l };
  });
  // the tangent distance at each inner vertex: where its arc leaves the straight run
  const cut = pts.map((_, i) => {
    if (i === 0 || i === pts.length - 1) return 0;
    const u = dirs[i - 1];
    const v = dirs[i];
    const theta = Math.acos(Math.max(-1, Math.min(1, u.ux * v.ux + u.uy * v.uy)));
    return radius * Math.tan(theta / 2);
  });
  let d = `M${r1(pts[0][0])} ${r1(pts[0][1])}`;
  let len = 0;
  const stops: Track["stops"] = [];
  for (let i = 0; i < dirs.length; i++) {
    const { ux, uy, l } = dirs[i];
    const a = pts[i];
    const runFrom = cut[i];
    const run = l - cut[i] - cut[i + 1];
    const n = Math.max(1, Math.round(run / 150));
    for (let k = 0; k < n; k++) {
      const s = runFrom + (run * (k + 0.5)) / n;
      const x = a[0] + ux * s;
      const y = a[1] + uy * s;
      if (Math.hypot(x - pts[0][0], y - pts[0][1]) >= hubClear) stops.push({ at: len + s - runFrom, x: r1(x), y: r1(y) });
    }
    len += run;
    const b = pts[i + 1];
    if (i === dirs.length - 1) {
      d += `L${r1(b[0])} ${r1(b[1])}`;
      break;
    }
    const t = cut[i + 1];
    const v = dirs[i + 1];
    d += `L${r1(b[0] - ux * t)} ${r1(b[1] - uy * t)}`;
    const sweep = ux * v.uy - uy * v.ux > 0 ? 1 : 0;
    d += `A${radius} ${radius} 0 0 ${sweep} ${r1(b[0] + v.ux * t)} ${r1(b[1] + v.uy * t)}`;
    len += radius * Math.acos(Math.max(-1, Math.min(1, ux * v.ux + uy * v.uy)));
  }
  return { d, len, stops };
}

export interface Ride {
  /** seconds for one run, end to end */
  dur: number;
  keyPoints: string;
  keyTimes: string;
  keySplines: string;
}

const f4 = (n: number) => String(Math.round(n * 1e4) / 1e4);

/** One run along a track for `<animateMotion calcMode="spline">`: from the hub to the far end (or back with
 *  `inbound`), `speed` px/s between stops, `dwell` s at each, easing in and out of every stop. Both ends are
 *  hidden (the hub under the logo, the far end past the scene's fade), so the loop's jump back never shows. */
export function ride(t: Track, speed: number, dwell: number, inbound: boolean): Ride {
  const at = [0, ...t.stops.map((s) => s.at / t.len), 1];
  if (inbound) at.reverse();
  const pts: number[] = [at[0]];
  const times: number[] = [0];
  const splines: string[] = [];
  let clock = 0;
  for (let i = 1; i < at.length; i++) {
    clock += Math.max(0.5, (Math.abs(at[i] - at[i - 1]) * t.len) / speed);
    pts.push(at[i]);
    times.push(clock);
    // the far end is past the scene's fade: an outbound bus drives on through it, an inbound one comes in at speed
    const last = i === at.length - 1;
    splines.push(!inbound && last ? "0.45 0 1 1" : inbound && i === 1 ? "0 0 0.55 1" : "0.45 0 0.55 1");
    if (!last) {
      clock += dwell;
      pts.push(at[i]);
      times.push(clock);
      splines.push("0 0 1 1");
    }
  }
  return {
    dur: clock,
    keyPoints: pts.map(f4).join(";"),
    keyTimes: times.map((x, i) => (i === times.length - 1 ? "1" : f4(x / clock))).join(";"),
    keySplines: splines.join(";"),
  };
}

/** The time fraction at which `cubic-bezier(x1, y1, x2, y2)` reaches progress `f` (0..1): when a stroke drawn with
 *  that easing passes the point `f` along it. Assumes a progress curve that only rises (y1, y2 within 0..1). */
export function bezierTimeAt(x1: number, y1: number, x2: number, y2: number, f: number): number {
  const at = (a: number, b: number, u: number) => 3 * a * u * (1 - u) ** 2 + 3 * b * u * u * (1 - u) + u ** 3;
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 24; i++) {
    const mid = (lo + hi) / 2;
    if (at(y1, y2, mid) < f) lo = mid;
    else hi = mid;
  }
  return at(x1, x2, (lo + hi) / 2);
}
