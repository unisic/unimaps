/** The /api/status wire body (the server's status monitor builds it, components/StatusApp.svelte reads it). The history
 *  fields are optional: `?history=0` (MapApp's outage check) and the fixtures of test/outage.test.ts carry none. */
import type { ZbSlug } from "./cities";

/** ok = positions coming in, empty = upstream answers with no vehicle (normal at night) or no data yet, down = no valid
 *  answer */
export type SourceState = "ok" | "empty" | "down";

/** one sample's state; a source is never degraded, a city is when some of its known primary sources are down */
export type Level = "up" | "degraded" | "down" | "empty" | "nodata";
export type Cause = "offline" | "no_vehicles" | "unreachable" | "bad_answer" | "internal";
export type Blame = "upstream" | "ours";
/** seconds of one Warsaw day in each level: up, degraded, down, empty, nodata */
export type DayTuple = [number, number, number, number, number];

export interface Windows<T> {
  h24: T;
  d7: T;
  d30: T;
  d90: T;
}

export interface OpenIncident {
  id: string;
  since: number;
  cause: Cause;
  blame: Blame;
}

interface History {
  level?: Level;
  /** (up + degraded) / (up + degraded + down) in %, floored to 2 places; null when nothing was measured */
  uptime?: Windows<number | null>;
  /** seconds down */
  downtime?: Windows<number>;
  incident?: OpenIncident | null;
  /** 90 days, oldest first; the last one is today, up to `checked_at` */
  days?: DayTuple[];
}

export interface SourceStatus extends History {
  name: string;
  state: SourceState;
  vehicles: number;
  /** seconds since the newest position (zbiorkom) or the last good poll (BB); null = not known */
  age: number | null;
  /** why it is down: "HTTP <code>", "timeout", "network error", "invalid response", "upstream offline" or
   *  "no vehicles in service hours" (an empty answer between 8 and 20 counts as down); "internal" when ours */
  error?: string;
  /** whose fault a down source is: the operator's / data source's side, or ours */
  blame?: Blame;
  /** "<city>/<source>", the key of `Incident.source` */
  id?: string;
  /** the map depends on it (SDIP only refines positions zbiorkom already gives; GZM's GTFS-RT is listed only while it
   *  stands in for zbiorkom) */
  primary?: boolean;
  /** only while down */
  cause?: Cause;
}

export interface CityStatus extends History {
  city: "bb" | ZbSlug;
  name: string;
  sources: SourceStatus[];
}

export interface Incident {
  /** "<source id>/<start>" */
  id: string;
  city: string;
  source: string;
  start: number;
  /** null while it lasts */
  end: number | null;
  /** false: the source went quiet (no samples) before it recovered, `end` is its last real sample */
  end_known: boolean;
  down_sec: number;
  cause: Cause;
  blame: Blame;
}

export interface StatusBody {
  /** epoch seconds of the sample */
  checked_at: number;
  cities: CityStatus[];
  sample_sec?: number;
  /** Warsaw date ("YYYY-MM-DD") of `days[0]`; the page counts back from `checked_at` instead, so a `days` of another
   *  length still ends today (test/status-vector.test.ts checks the two agree) */
  days_from?: string;
  /** newest first, at most 50 */
  incidents?: Incident[];
}
