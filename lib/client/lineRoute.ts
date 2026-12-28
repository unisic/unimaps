/**
 * The line view's model, zbiorkom-style: a line's stop patterns (GET /api/line) folded into at most two directions,
 * each one stop list merged from all of its patterns (the busiest is the trunk, the others' own stops are branch
 * rows), every course's departure at each row, and the line's live vehicles placed between the rows.
 */
import { isForeignAgency, zbCityOf } from "../shared/cities";
import type { LineInfo, LineVariant, Vehicle } from "./types";

/** A live vehicle of `line` (BB: the operator decides, the same number may exist at KB and MZK; another
 *  operator's vehicle in a zbiorkom city carries `agency` and its own numbering). */
export function onLine(v: Vehicle, line: Pick<LineInfo, "name" | "operator">): boolean {
  return !isForeignAgency(zbCityOf(v.id) ?? "bb", v.agency) && v.line === line.name && (v.operator === "MZK") === (line.operator === "MZK");
}

export interface LineRow {
  id: string;
  name: string;
  lat?: number;
  lon?: number;
  /** on the busiest pattern; false = only some courses stop here */
  trunk: boolean;
  /** every course's departure here (minutes from the date's midnight, sorted); a pattern's last stop adds none */
  times: number[];
  /** the router trip id of each `times` entry ("" when the answer has none) */
  trips: string[];
  /** the letter of each `times` entry's pattern ("" = the trunk, or a pattern without a note) */
  marks: string[];
}

export interface LineDirection {
  /** indices into the variants, busiest first: [0] is the trunk */
  variants: number[];
  headsign: string;
  rows: LineRow[];
  /** per entry of `variants`, its stop index -> row index */
  rowOf: number[][];
  /** what each letter in `marks` means, in letter order */
  legend: { mark: string; note: string }[];
}

/** A direction as the map draws it: the trunk's shape through every row, the other patterns dashed where they leave it. */
export interface LinePattern {
  headsign: string;
  shape?: string | null;
  stops: LineRow[];
  branches: LineVariant[];
}

/** A pattern's runs of stops off the trunk, each with the trunk stop on either side it leaves and rejoins at (a run at
 *  the pattern's end has one); stops without coordinates skipped. */
export function offTrunkRuns(v: LineVariant, trunk: ReadonlySet<string>): [number, number][][] {
  const out: [number, number][][] = [];
  let run: [number, number][] = [];
  let prev: [number, number] | null = null;
  for (const s of v.stops) {
    if (s.lat == null || s.lon == null) continue;
    const p: [number, number] = [s.lat, s.lon];
    if (trunk.has(s.id)) {
      if (run.length) out.push([...run, p]);
      run = [];
      prev = p;
    } else {
      if (!run.length && prev) run.push(prev);
      run.push(p);
    }
  }
  if (run.length >= 2) out.push(run);
  return out;
}

/** Runs of consecutive stops that `keep` holds. */
function runs<T>(stops: readonly T[], keep: (s: T) => boolean): T[][] {
  const out: T[][] = [];
  let cur: T[] = [];
  for (const s of stops) {
    if (keep(s)) cur.push(s);
    else if (cur.length) {
      out.push(cur);
      cur = [];
    }
  }
  if (cur.length) out.push(cur);
  return out;
}

/* ponytail: a run is named by its middle stop (an out-and-back detour's turning point, 120's loop to "SZCZYRK BIŁA");
   a per-line name table when one reads wrong */
const mid = <T>(run: readonly T[]): T => run[(run.length - 1) >> 1];

/** How pattern `v` differs from the trunk `t`, its parts in the nominative after a colon ("od: X, przez: Y, bez: Z,
 *  do: W"): where it starts and ends when not at the trunk's termini, each detour off the trunk and each run of trunk
 *  stops it leaves out; "" when it has none of these. */
export function patternNote(v: LineVariant, t: LineVariant, nameOf: (raw: string) => string = (s) => s): string {
  const first = v.stops[0];
  const last = v.stops.at(-1);
  if (!first || !last) return "";
  const inT = new Set(t.stops.map((s) => s.id));
  const inV = new Set(v.stops.map((s) => s.id));
  const a = t.stops.findIndex((s) => inV.has(s.id));
  const b = t.stops.findLastIndex((s) => inV.has(s.id));
  const via = runs(v.stops, (s) => !inT.has(s.id)).filter((r) => r[0] !== first && r.at(-1) !== last);
  const skip = a < 0 ? [] : runs(t.stops.slice(a, b + 1), (s) => !inV.has(s.id));
  const names = (rs: { name: string }[][]) => rs.map((r) => nameOf(mid(r).name)).join(", ");
  return [
    first.id !== t.stops[0]?.id ? `od: ${nameOf(first.name)}` : "",
    via.length ? `przez: ${names(via)}` : "",
    skip.length ? `bez: ${names(skip)}` : "",
    last.id !== t.stops.at(-1)?.id ? `do: ${nameOf(last.name)}` : "",
  ]
    .filter(Boolean)
    .join(", ");
}

/** Net count of consecutive shared stops `v` passes in `m`'s order (+) or against it (-). */
function travel(v: LineVariant, m: LineVariant): number {
  const pos = new Map<string, number>();
  m.stops.forEach((s, i) => {
    if (!pos.has(s.id)) pos.set(s.id, i);
  });
  let prev = -1;
  let net = 0;
  for (const s of v.stops) {
    const p = pos.get(s.id);
    if (p == null) continue;
    if (prev >= 0 && p !== prev) net += p > prev ? 1 : -1;
    prev = p;
  }
  return net;
}

/** Variant indices per direction (busiest first): the busiest pattern's way, then the busiest one that does not
 *  run along it; a loop line has one. The feeds carry no direction id, so the stop order decides. */
export function splitDirections(vs: readonly LineVariant[]): number[][] {
  if (vs.length === 0) return [];
  const a = [0];
  let b: number[] | null = null;
  for (let i = 1; i < vs.length; i++) {
    const ta = travel(vs[i], vs[0]);
    if (!b) {
      if (ta > 0) a.push(i);
      else b = [i];
      continue;
    }
    (ta >= travel(vs[i], vs[b[0]]) ? a : b).push(i);
  }
  return b ? [a, b] : [a];
}

/** One direction's merged stop list: the trunk's stops, each other pattern's own stops inserted after the last
 *  stop it shares with the list so far (before the first one for a pattern that starts elsewhere). Each other
 *  pattern with a note (`patternNote`, names through `nameOf`) gets a letter, A on, one per distinct note, at most 26. */
export function buildDirection(
  vs: readonly LineVariant[],
  idxs: readonly number[],
  nameOf?: (raw: string) => string,
): LineDirection {
  const trunk = vs[idxs[0]];
  const legend: { mark: string; note: string }[] = [];
  const marks = idxs.map((vi, n) => {
    const note = n ? patternNote(vs[vi], trunk, nameOf) : "";
    if (!note) return "";
    let l = legend.find((x) => x.note === note);
    if (!l && legend.length < 26) legend.push((l = { mark: String.fromCharCode(65 + legend.length), note }));
    return l?.mark ?? "";
  });
  const order: LineRow[] = trunk.stops.map((s) => ({ ...s, trunk: true, times: [], trips: [], marks: [] }));
  const mine: LineRow[][] = [order.slice()];
  for (const vi of idxs.slice(1)) {
    const rows: LineRow[] = [];
    let at = -1;
    for (const s of vs[vi].stops) {
      let j = order.findIndex((r, k) => k > at && r.id === s.id);
      if (j < 0) {
        j = at + 1;
        order.splice(j, 0, { ...s, trunk: false, times: [], trips: [], marks: [] });
      }
      rows.push(order[j]);
      at = j;
    }
    mine.push(rows);
  }
  const index = new Map(order.map((r, i) => [r, i]));
  idxs.forEach((vi, n) => {
    const v = vs[vi];
    const last = v.stops.length - 1;
    v.times.forEach((t, k) => {
      const lim = Math.min(last, t.length);
      for (let p = 0; p < lim; p++) {
        mine[n][p].times.push(t[p]);
        mine[n][p].trips.push(tripOf(v.trips?.[k] ?? ""));
        mine[n][p].marks.push(marks[n]);
      }
    });
  });
  for (const r of order) {
    const ix = r.times.map((_, i) => i).sort((x, y) => r.times[x] - r.times[y]);
    r.times = ix.map((i) => r.times[i]);
    r.trips = ix.map((i) => r.trips[i]);
    r.marks = ix.map((i) => r.marks[i]);
  }
  return {
    variants: [...idxs],
    headsign: trunk.headsign || trunk.stops[trunk.stops.length - 1]?.name || "",
    rows: order,
    rowOf: mine.map((rows) => rows.map((r) => index.get(r) ?? 0)),
    legend,
  };
}

/** A router trip id as `/api/trip/<id>` and a KB bus name it: a KB trip without the built feed's `_<service>` tail
 *  (`50763958_KB_WEEKDAY` -> `50763958`, as `legVehicle` reads a connection leg); the Skibus's keeps its `ski:`. */
export function tripOf(id: string): string {
  return /^(ski:)?\d+_/.test(id) ? id.slice(0, id.indexOf("_")) : id;
}

/** A router trip id as a vehicle names it: a KB trip without its service tail, an MZK course without its `:<variant>` tail. */
function courseKey(id: string): string {
  if (!id.startsWith("mzk:")) return tripOf(id);
  const cut = id.indexOf(":", 4);
  return cut < 0 ? id : id.slice(0, cut);
}

/** The router trip a live vehicle serves (KB: its static timetable trip, MZK: its course, zbiorkom: its trip). */
function vehicleKey(v: Vehicle): string {
  if (v.operator === "MZK") return `mzk:${v.trip_id}`;
  return v.sched_trip_id || v.trip_id;
}

/** 0..1 along a -> b of p (equirectangular, fine over a few hundred metres) */
function along(a: { lat: number; lon: number }, b: { lat: number; lon: number }, p: { lat: number; lon: number }): number {
  const k = Math.cos((a.lat * Math.PI) / 180);
  const bx = (b.lon - a.lon) * k;
  const by = b.lat - a.lat;
  const len = bx * bx + by * by;
  if (len === 0) return 0;
  const f = (((p.lon - a.lon) * k) * bx + (p.lat - a.lat) * by) / len;
  return Math.min(1, Math.max(0, f));
}

export interface Bead {
  v: Vehicle;
  /** fractional row index: 3 = at row 3, 2.5 = halfway from row 2 to row 3 */
  at: number;
}

/** The direction's live vehicles on its rows, by the trip each one serves (one serving another pattern or
 *  direction, or none, is left out). The next stop is the pattern's stop of that name nearest the vehicle's
 *  sequence hint; between it and the one before, the vehicle sits where its fix projects. */
export function placeVehicles(vs: readonly LineVariant[], dir: LineDirection, vehicles: readonly Vehicle[]): Bead[] {
  const byTrip = new Map<string, number>();
  dir.variants.forEach((vi, n) => {
    for (const id of vs[vi].trips ?? []) byTrip.set(courseKey(id), n);
  });
  const out: Bead[] = [];
  for (const v of vehicles) {
    const n = byTrip.get(vehicleKey(v));
    if (n == null) continue;
    const stops = vs[dir.variants[n]].stops;
    const rowOf = dir.rowOf[n];
    if (!stops.length || !rowOf.length) continue;
    if (v.not_started) {
      out.push({ v, at: rowOf[0] });
      continue;
    }
    const hint = v.next_stop_seq ?? (v.geo_seq != null ? v.geo_seq + 1 : v.current_stop_sequence != null ? v.current_stop_sequence + 1 : 0);
    let k = -1;
    stops.forEach((s, i) => {
      if (s.name === v.next_stop_name && (k < 0 || Math.abs(i - hint) < Math.abs(k - hint))) k = i;
    });
    if (k < 0) k = Math.min(Math.max(hint, 0), stops.length - 1);
    const a = stops[k - 1];
    const b = stops[k];
    let at = rowOf[k];
    if (
      a &&
      a.lat != null &&
      a.lon != null &&
      b.lat != null &&
      b.lon != null &&
      Number.isFinite(v.lat) &&
      Number.isFinite(v.lon)
    ) {
      const f = along({ lat: a.lat, lon: a.lon }, { lat: b.lat, lon: b.lon }, v);
      at = rowOf[k - 1] + (rowOf[k] - rowOf[k - 1]) * f;
    }
    out.push({ v, at });
  }
  return out.sort((x, y) => x.at - y.at);
}
