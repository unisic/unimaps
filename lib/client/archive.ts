/**
 * The run archive page (`/archiwum`): its fetchers and the track decoding. The wire types are lib/shared/archive.ts.
 * Every request carries its own deadline (a hung socket must not wedge the page).
 */
import { fetchJSON } from "./api";
import { cityUrl } from "./city";
import { type FleetCity, isFleetCity, readBrygadyCity } from "./fleet";
import type { TrackHour, TrackSeg } from "../shared/archive";

const REQUEST_TIMEOUT_MS = 20_000;
/** a GZM hour of fixes is ~1 MB gzipped */
const TRACK_TIMEOUT_MS = 30_000;

/**
 * An archive city: a fleet city, or "kb" (Komunikacja Beskidzka), which the archive keeps in a limited mode: KB
 * publishes no fleet numbers, so its days hold lines and courses, never vehicles.
 */
export type ArchiveCity = FleetCity | "kb";
export const isArchiveCity = (v: unknown): v is ArchiveCity => v === "kb" || isFleetCity(v);
/** the cities without fleet numbers */
export const isLimitedCity = (c: ArchiveCity): c is "kb" => c === "kb";

/** `?city=kb`, else the city /brygady would show. */
export function readArchiveCity(search: string): ArchiveCity {
  return new URLSearchParams(search).get("city") === "kb" ? "kb" : readBrygadyCity(search);
}

/** `/api/archive/<what>?city=..&date=..` plus `extra`. */
export function archiveUrl(what: string, city: ArchiveCity, date?: string, extra: Record<string, string | undefined> = {}): string {
  const p = new URLSearchParams();
  if (city === "kb") p.set("city", "kb");
  if (date) p.set("date", date);
  for (const [k, v] of Object.entries(extra)) if (v !== undefined) p.set(k, v);
  const q = p.toString();
  const path = `/api/archive/${what}${q ? `?${q}` : ""}`;
  return city === "kb" ? path : cityUrl(path, city);
}

/** `no-cache`: a past day comes from the browser cache (the server marks it public), today's revalidates by ETag. */
export const archiveFetcher = <T>(url: string): Promise<T> =>
  fetchJSON<T>(url, { cache: "no-cache", timeoutMs: REQUEST_TIMEOUT_MS });

/** One decoded vehicle of an hour: absolute values, per fix. */
export interface ReplayTrack {
  side: string;
  label?: string;
  t: Int32Array;
  lat: Float64Array;
  lon: Float64Array;
  d: (number | null)[];
  segs: TrackSeg[];
}

function undelta(v: number[]): number[] {
  let acc = 0;
  return v.map((x) => (acc += x));
}

export function decodeHour(h: TrackHour): ReplayTrack[] {
  return h.vehicles.map((v) => ({
    side: v.side,
    label: v.label,
    t: Int32Array.from(undelta(v.t)),
    lat: Float64Array.from(undelta(v.la), (x) => x / 1e5),
    lon: Float64Array.from(undelta(v.lo), (x) => x / 1e5),
    d: v.d,
    segs: v.segs,
  }));
}

export async function fetchTrackHour(city: ArchiveCity, date: string, hour: number, signal?: AbortSignal): Promise<ReplayTrack[] | null> {
  try {
    const h = await fetchJSON<TrackHour>(archiveUrl("track", city, date, { hour: String(hour) }), {
      cache: "no-cache",
      timeoutMs: TRACK_TIMEOUT_MS,
      signal,
    });
    return decodeHour(h);
  } catch (err) {
    if ((err as { status?: number }).status === 404) return null;
    throw err;
  }
}

/** Where a vehicle is at agency second `at`: between its two fixes around it, within `maxGap` seconds of one. */
export interface ReplayPoint {
  side: string;
  label?: string;
  lat: number;
  lon: number;
  delay: number | null;
  line: string;
  brigade?: string;
  dir?: string;
}

/** Index of the last fix at or before `at` (-1 = none). */
export function fixBefore(t: Int32Array, at: number): number {
  let lo = 0;
  let hi = t.length - 1;
  let ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (t[mid] <= at) {
      ans = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return ans;
}

function segAt(segs: TrackSeg[], i: number): TrackSeg | undefined {
  let s: TrackSeg | undefined;
  for (const g of segs) {
    if (g.i > i) break;
    s = g;
  }
  return s;
}

/**
 * A vehicle's position at `at`: interpolated between the fixes around it while both belong to one course and lie
 * at most `maxGap` apart; held at a fix for `hold` seconds after the last one. null = not running then.
 */
export function positionAt(tr: ReplayTrack, at: number, maxGap = 300, hold = 90): ReplayPoint | null {
  const i = fixBefore(tr.t, at);
  if (i < 0) return null;
  const seg = segAt(tr.segs, i);
  if (!seg) return null;
  const base = { side: tr.side, label: tr.label, line: seg.line, brigade: seg.brigade, dir: seg.dir };
  const j = i + 1;
  const sameCourse = j < tr.t.length && segAt(tr.segs, j) === seg;
  if (sameCourse && tr.t[j] - tr.t[i] <= maxGap) {
    const f = tr.t[j] === tr.t[i] ? 0 : (at - tr.t[i]) / (tr.t[j] - tr.t[i]);
    const di = tr.d[i];
    const dj = tr.d[j];
    return {
      ...base,
      lat: tr.lat[i] + (tr.lat[j] - tr.lat[i]) * f,
      lon: tr.lon[i] + (tr.lon[j] - tr.lon[i]) * f,
      delay: di !== null && dj !== null ? Math.round(di + (dj - di) * f) : (di ?? dj),
    };
  }
  if (at - tr.t[i] > hold) return null;
  return { ...base, lat: tr.lat[i], lon: tr.lon[i], delay: tr.d[i] };
}

/** Today in Warsaw as YYYY-MM-DD. */
export function warsawToday(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Warsaw", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
}

/** Seconds since Warsaw midnight now. */
export function warsawNowSecs(): number {
  const p = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Warsaw", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" })
    .formatToParts(new Date())
    .reduce<Record<string, number>>((a, x) => (x.type === "literal" ? a : { ...a, [x.type]: Number(x.value) }), {});
  return (p.hour ?? 0) * 3600 + (p.minute ?? 0) * 60 + (p.second ?? 0);
}

export function isDate(v: string | null): v is string {
  return v !== null && /^\d{4}-\d{2}-\d{2}$/.test(v);
}

/** "YYYY-MM-DD" shifted by `days`. */
export function shiftDate(date: string, days: number): string {
  const d = new Date(`${date}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}
