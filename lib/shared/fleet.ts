/**
 * Fleet ("brygady") wire types + the pure rules both sides must agree on: the punctuality
 * classes, text folding for search, line ordering.
 *
 * Isomorphic and pure (no DOM / Node imports, relative imports only — node:test loads it
 * directly). backend/src/fleet_tracker/ builds these shapes; components/brygady/* render them.
 *
 * What the data can and cannot say. OnTime (MZK) publishes running vehicles with their
 * course, stop list (per-segment `distance`, so real course length is known) and delay. It
 * does NOT publish duty rosters, so a vehicle's real brigade number ("50/3") is unknowable:
 * we show the lines a vehicle served today instead of inventing one. Everything in
 * `todayCourses` was observed live; nothing is back-filled.
 *
 * Metropolia GZM (backend/src/gzm_fleet.rs) publishes the GTFS brigade of every trip, so its courses
 * carry `brigade` and the next course comes from the brigade's schedule. Its vehicles are keyed
 * by "<company code>_<fleet number>" (fleet numbers repeat across companies); GZM publishes no
 * equipment data, so producer, year, length and fuel come from phototrans (lib/phototrans.ts) or stay
 * empty: `label` is the printed fleet number.
 */
import type { VehicleFeatures } from "../mzk-fleet";

export type { VehicleFeatures };

export type FleetFuelType = "diesel" | "electric" | "hydrogen" | "hybrid" | "cng";
export type FleetLengthCategory = "MINI" | "MIDI" | "MAXI" | "MEGA";

/** Technical data from phototrans that the fleet sources lack. */
export interface VehicleTech {
  body?: string;
  engine?: string;
  gearbox?: string;
  /** door layout, e.g. "2-2-2" */
  doors?: string;
  /** production year */
  built?: number;
  /** year the operator took the vehicle over */
  since?: number;
  /** the company running the vehicle for the organiser (mytabor.pl only) */
  carrier?: string;
  /** rail (ks, the server's lib/rail-models.json, unimaps-backend): EZT = electric unit, SZT = diesel unit */
  traction?: "EZT" | "SZT";
  cars?: number;
  lengthM?: number;
  seats?: number;
  vmaxKmh?: number;
  /** production years of the series, e.g. "1962-1993" */
  builtYears?: string;
  /** the vehicle's phototrans page, mytabor.pl's site, or the rail series' article (source credit) */
  page: string;
}

export interface VehicleCourseStop {
  symbol: string;
  name: string;
  scheduledTime: string; // HH:MM
  plannedTime: string; // HH:MM
  status: "passed" | "current" | "upcoming";
  /** metres from the previous stop (OnTime per-segment distance; 0 on the first stop) */
  distanceMeters?: number;
}

export interface VehicleCourseRecord {
  id: string;
  courseLoid?: number;
  lineName: string;
  direction: string;
  firstStopName: string;
  lastStopName: string;
  firstStopSymbol?: string;
  lastStopSymbol?: string;
  startTime: string; // HH:MM, scheduled
  endTime: string; // HH:MM, scheduled
  startSecs: number; // agency seconds since midnight, scheduled
  endSecs: number;
  /** GZM: the trip's GTFS brigade, shown as "<line>/<brigade>" (MZK publishes none) */
  brigade?: string;
  /** rail (ks): the raw trip_short_name, train number and name ("40124 Rawa") */
  tripName?: string;
  /** last observed delay of the course (≈ arrival delay for a finished one) */
  delaySec: number;
  stopsCount: number;
  status: "completed" | "in_progress" | "cancelled";
  cancelledReason?: string;
  cancelledAtStopName?: string;
  /** epoch secs when the course left the live feed */
  completedAt?: number;
  /** planned course length: sum of the per-segment stop distances */
  lengthMeters?: number;
  /** metres driven on this course: the whole course once completed, up to the last stop reached when interrupted */
  drivenMeters?: number;
  stops?: VehicleCourseStop[];
}

export interface FleetCurrentCourse extends VehicleCourseRecord {
  /** waiting at the first stop; delaySec is 0 and must not be shown or counted */
  notStarted?: boolean;
  /** standing at `currentStopName` (OnTime onStopPoint) */
  atStop?: boolean;
  /** index of the last stop served (the first stop while not started) */
  currentStopIndex: number;
  currentStopName: string;
  nextStopName: string | null;
  lat: number;
  lon: number;
  bearing: number | null;
  /** epoch s of the GPS fix; lastSeenAt is only the poll time */
  fixAt?: number;
  /** by distance driven when OnTime sent stop distances, else by stop index */
  progressPct: number;
}

export interface PredictedNextCourse {
  lineName: string;
  direction: string;
  departureTime: string; // HH:MM
  departureSecs: number;
  fromStopName: string;
  fromStopSymbol?: string;
  /** minutes between the expected arrival and the estimated departure */
  pauseMinutes: number;
  /** how sure the source is: "high" = the GZM brigade schedule, or history that agreed nearly every time */
  confidence: "high" | "medium" | "low";
  /** schedule = GZM brigade (GTFS); history = what this course was followed by on past days of the same
   *  kind; timetable = the next MZK course from the same terminus; estimate = same line back after a layover */
  source: "schedule" | "history" | "timetable" | "estimate";
  /** history only: the successor on `days` of the `of` past days that ran this course */
  seen?: { days: number; of: number };
  reason: string;
  /** the courses after this one, same sources, at most 4; absent for an estimate */
  later?: PredictedLaterCourse[];
}

export interface PredictedLaterCourse {
  lineName: string;
  direction: string;
  departureTime: string;
  fromStopName: string;
  confidence: PredictedNextCourse["confidence"];
}

/** One past course of a vehicle (/api/fleet/<side>/history): the slim record the history keeps. */
export interface FleetHistoryCourse {
  lineName: string;
  direction: string;
  firstStopName: string;
  lastStopName: string;
  startSecs: number;
  endSecs: number;
  brigade?: string;
  /** rail (ks): the train's trip_short_name */
  tripName?: string;
  delaySec: number;
  status: "completed" | "cancelled";
  drivenMeters: number;
  cancelledAtStopName?: string;
}

export interface FleetHistoryDay {
  /** YYYY-MM-DD, Warsaw */
  date: string;
  /** by scheduled start */
  courses: FleetHistoryCourse[];
}

export interface FleetVehicleStats {
  /** courses begun today (finished, interrupted and the running one) */
  totalCoursesToday: number;
  completedCoursesToday: number;
  cancelledCoursesToday: number;
  /** km driven today, from OnTime stop distances */
  kmToday: number;
  /** courses with a measured delay (completed + the running one once begun) */
  measuredCourses: number;
  /** signed mean delay of the measured courses (early cancels late) */
  averageDelaySecs: number;
  /** on-time share of the measured courses; null when none was measured */
  punctualityPct: number | null;
}

export interface FleetVehicleDetail {
  sideNumber: string;
  operator: "MZK" | "KB" | "GZM";
  /** GZM: the printed fleet number (sideNumber is "<company code>_<fleet number>") */
  label?: string;
  /** GZM: the operating company */
  company?: string;
  model: string;
  producer: string;
  year?: string;
  /** null = unknown (GZM publishes no equipment data) */
  lengthCategory: FleetLengthCategory | null;
  fuelType: FleetFuelType | null;
  features: VehicleFeatures;
  /** "active" = in OnTime's running list right now */
  status: "active" | "depot";
  /** lines served today, in order of first service */
  lines: string[];
  /** the line with the most courses today (ties: the latest), null before the first course */
  mainLine: string | null;
  currentCourse: FleetCurrentCourse | null;
  predictedNextCourse: PredictedNextCourse | null;
  /** finished/interrupted courses, newest first */
  todayCourses: VehicleCourseRecord[];
  /** epoch secs of the last live sighting; 0 = not seen today */
  lastSeenAt: number;
  lastKnownLocation: { lat: number; lon: number; name: string } | null;
  stats: FleetVehicleStats;
  /** from the phototrans index; absent when phototrans has no such vehicle */
  tech?: VehicleTech;
}

/**
 * One row of /api/fleet, polled every 10 s for the whole fleet: only what the list and the stats
 * show. Equipment, the position and the course id live in the vehicle detail.
 */
export interface FleetSummaryItem {
  sideNumber: string;
  label?: string;
  company?: string;
  model: string;
  producer: string;
  year?: string;
  lengthCategory: FleetLengthCategory | null;
  fuelType: FleetFuelType | null;
  status: "active" | "depot";
  lines: string[];
  lineName?: string;
  direction?: string;
  brigade?: string;
  /** rail (ks): the current course's raw trip_short_name ("40124 Rawa") */
  tripName?: string;
  /** scheduled departure from the first stop of the current course, HH:MM */
  startTime?: string;
  firstStopName?: string;
  currentStopName?: string;
  nextStopName?: string;
  atStop?: boolean;
  /** undefined while the course has not begun (OnTime's delay is a placeholder then) */
  delaySec?: number;
  /** the bus waits at the first stop of a course that has not begun */
  notStarted?: boolean;
  progressPct?: number;
  coursesCountToday: number;
  cancelledCoursesToday: number;
  kmToday: number;
  lastSeenAt: number;
  /** line of the latest course, for a vehicle that is not running now */
  lastLineName?: string;
  /** production year, from the phototrans index */
  built?: number;
}

export interface FleetStats {
  totalFleet: number;
  activeCount: number;
  depotCount: number;
  /** running vehicles whose course has not begun */
  waitingCount: number;
  /** running vehicles with a measured delay */
  measuredCount: number;
  electricCount: number;
  hydrogenCount: number;
  hybridCount: number;
  megaCount: number;
  /** signed mean over measured vehicles; 0 when none */
  averageDelaySec: number;
  /** null when no vehicle has a measured delay */
  medianDelaySec: number | null;
  /** 100 when nothing is measured — read it together with measuredCount */
  onTimePercentage: number;
  activeLines: string[];
  /** vehicles seen in service today (running now or earlier) */
  seenTodayCount: number;
  kmToday: number;
  coursesCompletedToday: number;
  coursesCancelledToday: number;
  /** epoch secs of the last poller update; 0 = none since start */
  updatedAt: number;
}

/** Snapshot of the running fleet for one 5-minute slot of the day (the last sample in the slot). */
export interface FleetTimelinePoint {
  /** slot start, agency seconds since midnight */
  t: number;
  waiting: number;
  early: number;
  onTime: number;
  late: number;
  veryLate: number;
}

/* ── punctuality ─────────────────────────────────────────────────────────────── */

/** On time = at most 1 min early and at most 3 min late (the usual Polish operator rule). */
export const ON_TIME_MIN_SEC = -60;
export const ON_TIME_MAX_SEC = 180;
export const VERY_LATE_SEC = 600;

export type DelayClass = "early" | "onTime" | "late" | "veryLate";

export function classifyDelay(delaySec: number): DelayClass {
  if (delaySec < ON_TIME_MIN_SEC) return "early";
  if (delaySec <= ON_TIME_MAX_SEC) return "onTime";
  if (delaySec <= VERY_LATE_SEC) return "late";
  return "veryLate";
}

export function median(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  const s = [...values].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

/* ── text & ordering ─────────────────────────────────────────────────────────── */

/** Lowercase, diacritics folded (ł included, which NFD leaves alone): "Żywiec" ~ "zywiec". */
export function foldText(s: string): string {
  return s
    .toLowerCase()
    .replace(/ł/g, "l")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "");
}

/** Numeric lines first in numeric order ("2" < "10"), then the rest alphabetically. */
export function compareLineNames(a: string, b: string): number {
  const na = Number.parseInt(a, 10);
  const nb = Number.parseInt(b, 10);
  const fa = Number.isFinite(na);
  const fb = Number.isFinite(nb);
  if (fa && fb && na !== nb) return na - nb;
  if (fa !== fb) return fa ? -1 : 1;
  return a.localeCompare(b, "pl");
}

/**
 * Free-text vehicle search: a side number ("#23…" by prefix, 3+ digits by prefix, or a shorter
 * one typed whole: "95" finds #95; GZM: the printed label, or the whole "<company>_<fleet>" key), a line number (exact, current or served today:
 * "1" must not list side numbers 100-199), a GZM brigade as printed ("69/1", "69/" for all of
 * line 69), or a folded substring of model, producer, company, direction, stop. A bare number is
 * never a text substring: "1" means line 1, not every "Urbino 12".
 */
export function matchesFleetQuery(
  v: Pick<
    FleetSummaryItem,
    "sideNumber" | "model" | "producer" | "lines" | "lineName" | "direction" | "currentStopName"
  > &
    Partial<Pick<FleetSummaryItem, "label" | "company" | "brigade">>,
  query: string,
): boolean {
  const q = foldText(query.trim());
  if (!q) return true;
  const hash = q.startsWith("#");
  const bare = hash ? q.slice(1).trim() : q;
  // a lone "#" is the start of a side number being typed: keep the list until a digit narrows it
  if (hash && !bare) return true;
  const side = v.label ?? v.sideNumber;
  if (/^\d+$/.test(bare) && (hash || bare.length >= 3 || side === bare) && side.startsWith(bare)) return true;
  // MZK side numbers are digits only: a "_" query can only be a GZM key
  if (bare.includes("_") && v.sideNumber.startsWith(bare)) return true;
  if (hash) return false;
  if (v.lineName && foldText(v.lineName) === q) return true;
  if (v.lines.some((l) => foldText(l) === q)) return true;
  if (v.brigade && v.lineName && q.includes("/") && foldText(`${v.lineName}/${v.brigade}`).startsWith(q)) return true;
  if (/^\d+$/.test(q)) return false;
  for (const field of [v.model, v.producer, v.company, v.direction, v.currentStopName]) {
    if (field && foldText(field).includes(q)) return true;
  }
  return false;
}
