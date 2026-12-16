/**
 * The run archive's wire types (`/api/archive/*`, page `/archiwum`) and the replay's delay colours. The server keeps
 * its own copy in `backend/src/shared/archive.rs` (unimaps-backend): a change to one is the same change to the other.
 */
import type { FleetTimelinePoint } from "./fleet";

export type CourseStatus = "completed" | "in_progress" | "cancelled";

/** Replay colours: up to 5 min late (or early) green, up to 20 min yellow, beyond that orange. */
export const REPLAY_OK_MAX_SEC = 5 * 60;
export const REPLAY_WARN_MAX_SEC = 20 * 60;

export type ReplayDelayClass = "ok" | "warn" | "late" | "unknown";

export function replayDelayClass(sec: number | null | undefined): ReplayDelayClass {
  if (sec === null || sec === undefined || !Number.isFinite(sec)) return "unknown";
  if (sec <= REPLAY_OK_MAX_SEC) return "ok";
  if (sec <= REPLAY_WARN_MAX_SEC) return "warn";
  return "late";
}

export type PunctualBasis = "segments" | "courses";

export interface SegmentCount {
  onTime: number;
  total: number;
}

export interface PunctualSegments extends SegmentCount {
  /** percent, null when nothing was counted */
  pct: number | null;
  /** stop to stop (the recorder ran that day) or one course = one segment (older days) */
  basis: PunctualBasis;
}

export interface ArchiveSummary {
  vehicles: number;
  liveCourses: number;
  completedCourses: number;
  cancelledCourses: number;
  lines: number;
  vehicleKm: number;
  delayMeanSec: number | null;
  delayMedianSec: number | null;
  punctualSegments: PunctualSegments;
  peakInService: number;
}

export interface ArchiveHour {
  hour: number;
  coursesStarted: number;
  inServiceMax: number;
  delayMeanSec: number | null;
  delayMedianSec: number | null;
}

export interface DelayHistogram {
  early: number;
  onTime: number;
  late: number;
  veryLate: number;
}

export interface ArchiveLineStat {
  line: string;
  courses: number;
  completed: number;
  vehicles: number;
  km: number;
  delayMeanSec: number | null;
  delayMedianSec: number | null;
  onTimePct: number | null;
  segments?: SegmentCount;
}

export interface ArchiveOperatorStat {
  operator: string;
  vehicles: number;
  courses: number;
  km: number;
}

export interface ArchiveBlock {
  line: string;
  brigade?: string;
  courses: number;
}

export interface ArchiveVehicleRow {
  sideNumber: string;
  label?: string;
  operator: string;
  model?: string;
  blocks: ArchiveBlock[];
  /** agency seconds since midnight (may pass 86 400 after midnight) */
  firstSecs: number;
  lastSecs: number;
  courses: number;
  completed: number;
  cancelled: number;
  km: number;
  delayMeanSec: number | null;
}

export interface ArchiveCourse {
  seq: number;
  line: string;
  brigade?: string;
  tripName?: string;
  direction: string;
  from: string;
  to: string;
  startSecs: number;
  endSecs: number;
  /** when the course left the live feed: its real end */
  leftAtSecs?: number;
  delaySec: number;
  km: number;
  status: CourseStatus;
  cancelledReason?: string;
}

export interface ArchiveDayEntry {
  date: string;
  hasTracks: boolean;
}

export interface ArchiveDaysResponse {
  city: string;
  days: ArchiveDayEntry[];
}

interface DayHead {
  city: string;
  date: string;
  /** the day has ended; today's figures still grow */
  complete: boolean;
}

export interface ArchiveDayResponse extends DayHead {
  /** lines and courses only, no fleet numbers (Komunikacja Beskidzka): no vehicles, `runs` keyed by line */
  limited?: boolean;
  generatedAt: number;
  summary: ArchiveSummary;
  timeline: FleetTimelinePoint[];
  hours: ArchiveHour[];
  histogram: DelayHistogram;
  lines: ArchiveLineStat[];
  operators: ArchiveOperatorStat[];
}

export interface ArchiveVehiclesResponse extends DayHead {
  operators: ArchiveOperatorStat[];
  vehicles: ArchiveVehicleRow[];
}

export interface ArchiveRunsResponse extends DayHead {
  vehicles: ArchiveVehicleRow[];
  /** by side number; a limited city (kb) by line, `vehicles` empty */
  runs: Record<string, ArchiveCourse[]>;
}

/** Course meta of a track from fix `i` on. */
export interface TrackSeg {
  i: number;
  line: string;
  brigade?: string;
  dir?: string;
}

/** One vehicle of an hour file: `t` agency seconds, `la`/`lo` degrees x 1e5, each the first value then deltas. */
export interface TrackVehicle {
  side: string;
  label?: string;
  t: number[];
  la: number[];
  lo: number[];
  d: (number | null)[];
  segs: TrackSeg[];
}

export interface TrackHour {
  v: number;
  date: string;
  hour: number;
  vehicles: TrackVehicle[];
}
