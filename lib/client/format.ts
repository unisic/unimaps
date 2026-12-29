import { delayMinutes } from "../shared/departures";
import { agencyStyle, lineAgency, zbCityOf } from "../shared/cities";
import { CITY, getPageCity, type City } from "./city";
import type { ActiveStopResult } from "./geo";
import type { Stop, TripExecutionResponse, TripTime, TripView, Vehicle } from "./types";

/**
 * TWO STOP ID SPACES (upstream quirk — crossed on purpose): a trip time's
 * `designator` is the stop's numeric `Stop.id`, and its `place_id` is the
 * stop's URL `Stop.designator`. Never compare them any other way.
 */
export function tripTimeMatchesStop(
  t: Pick<TripTime, "designator" | "place_id">,
  stop: Pick<Stop, "id" | "designator"> & {
    kbId?: string;
    mzkId?: string;
    kbDesignator?: string;
    mzkDesignator?: string;
    symbol?: string;
    mzkSymbol?: string;
    mzkSymbols?: string[];
  },
): boolean {
  if (t.designator != null) {
    const d = String(t.designator);
    if (
      d === String(stop.id) ||
      (stop.kbId && d === String(stop.kbId)) ||
      (stop.mzkId && d === String(stop.mzkId))
    ) {
      return true;
    }
  }
  if (t.place_id) {
    if (
      t.place_id === stop.designator ||
      (stop.kbDesignator && t.place_id === stop.kbDesignator) ||
      (stop.mzkDesignator && t.place_id === stop.mzkDesignator) ||
      (stop.mzkSymbol && t.place_id === `mzk:${stop.mzkSymbol}`) ||
      (stop.mzkSymbol && t.place_id === stop.mzkSymbol) ||
      (stop.symbol && t.place_id === `mzk:${stop.symbol}`) ||
      (stop.symbol && t.place_id === stop.symbol) ||
      (stop.mzkSymbols?.some((sym) => t.place_id === `mzk:${sym}` || t.place_id === sym) ?? false)
    ) {
      return true;
    }
  }
  return false;
}

/** Komunikacja Beskidzka constant brand red. */
export const BRAND = "#dc2626";
export const BRAND_KB = "#dc2626";
export const COLOR_AT_STOP = "#34a370";
export const COLOR_LATE = "#e58f2a";
export const COLOR_EARLY = "#a86fdd";

/** MZK Bielsko-Biała characteristic brand blue (high-contrast against KB red). */
export const BRAND_MZK = "#2563eb";
export const ACCENT_MZK = "#3b82f6";

/** Metropolia GZM brand amber (apart from KB red and MZK blue). */
export const BRAND_GZM = "#a16207";

/** Every stop of every operator on the map: the brand violet (`--color-brand`), white glyph at 5.7:1. */
export const STOP_COLOR = "#6153d0";
/** A stop a tram calls at: teal, apart from the violet stops and the amber GZM vehicles, white glyph at 5.5:1. */
export const TRAM_STOP_COLOR = "#0f766e";

/** Check if a line or operator belongs to MZK Bielsko-Biała. */
export function isMzk(operator?: string | null, line?: string | null): boolean {
  if (operator === "MZK") return true;
  if (operator === "KB" || operator === "GZM") return false;
  if (!line || line === "…") return false;
  const s = String(line).trim();
  // KB lines: 101-157 (three digits)
  if (/^1\d\d$/.test(s)) return false;
  // MZK lines: 1-57 (also with a letter, e.g. 13W), N1, N2, P1, P2
  return s.length <= 2 || /^\d{1,2}[A-Z]$/i.test(s) || s.startsWith("N") || s.startsWith("P");
}

/** Constant brand color: red for KB, characteristic blue for MZK, amber for GZM, the page's own for any other zbiorkom
 *  city; in a merged city (`agencies`) and for a KB row of another operator (the Skibus) the colour of the operator
 *  `agency` names. */
export function operatorColor(
  operator?: string | null,
  line?: string | null,
  city: City = getPageCity(),
  agency?: string | null,
): string {
  if (operator === "GZM") {
    const c = CITY[city];
    return (line && c.lineColors?.[line]) || agencyStyle(city, agency)?.color || c.color || BRAND_GZM;
  }
  // the agency alone decides: a KB trip answer (/api/trip) names no operator
  const own = operator === "MZK" ? null : agencyStyle("bb", agency);
  if (own) return own.color;
  return isMzk(operator, line) ? BRAND_MZK : BRAND_KB;
}

/** Deterministic per-line color: h = (h*31 + charCode) % 360, s 58%, l 46%. */
export function hslColor(s: string | null | undefined): string {
  if (!s) return BRAND;
  const str = String(s);
  let h = 0;
  for (let i = 0; i < str.length; i++) h = (h * 31 + str.charCodeAt(i)) % 360;
  return `hsl(${h},58%,46%)`;
}

export type TransitMode = "bus" | "tram" | "trolleybus" | "metro" | "train";

export const MODE_LABEL: Record<TransitMode, string> = {
  bus: "autobus",
  tram: "tramwaj",
  trolleybus: "trolejbus",
  metro: "metro",
  train: "pociąg",
};

/** GZM sends the GTFS route_type (0 tram, 1 metro, 2 train, 11 trolleybus, 3 bus); KB sends 0 for its buses, so only GZM is read. */
export function transitMode(operator: string | null | undefined, vehicleType: number | null | undefined): TransitMode {
  if (operator !== "GZM") return "bus";
  return vehicleType === 0 ? "tram" : vehicleType === 1 ? "metro" : vehicleType === 2 ? "train" : vehicleType === 11 ? "trolleybus" : "bus";
}

/** Vehicle marker color: constant operator color (KB red, MZK characteristic blue); a vehicle of another network
 *  than the page's (a train of the rail overlay) by its id's network. */
export function vehColor(v: Pick<Vehicle, "at_stop" | "delay" | "line" | "agency"> & { operator?: string; id?: string }): string {
  const city = zbCityOf(v.id) ?? getPageCity();
  return operatorColor(v.operator, v.line, city, lineAgency(city, v.agency, v.line));
}

export function secsFromHHMM(hhmm: string | null | undefined): number | null {
  if (!hhmm) return null;
  const raw = hhmm.split(":");
  if (raw.length < 2 || raw.length > 3 || raw.some((s) => s.trim().length === 0)) return null;
  const p = raw.map(Number);
  if (p.some((n) => !Number.isFinite(n))) return null;
  return p[0] * 3600 + p[1] * 60 + (p[2] || 0);
}

export function hhmmFromSecs(s: number | null | undefined): string {
  if (s == null) return "";
  const t = ((Math.floor(s) % 86400) + 86400) % 86400;
  const h = Math.floor(t / 3600);
  const m = Math.floor(t / 60) % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

const AGENCY_TZ = "Europe/Warsaw";
let timeFmt: Intl.DateTimeFormat | null = null;
let dateFmt: Intl.DateTimeFormat | null = null;

/** Seconds since midnight in Europe/Warsaw (now, or at `at`) — all schedule strings are agency
 *  wall-clock, so the device-local clock must not leak into the math. */
export function nowSecs(at: Date = new Date()): number {
  try {
    timeFmt ??= new Intl.DateTimeFormat("en-GB", {
      timeZone: AGENCY_TZ,
      hour12: false,
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
    const parts = timeFmt.formatToParts(at);
    let h = 0;
    let m = 0;
    let s = 0;
    for (const p of parts) {
      if (p.type === "hour") h = Number(p.value) % 24;
      else if (p.type === "minute") m = Number(p.value);
      else if (p.type === "second") s = Number(p.value);
    }
    return h * 3600 + m * 60 + s;
  } catch {
    return at.getHours() * 3600 + at.getMinutes() * 60 + at.getSeconds();
  }
}

/** "o czasie" / "+X min" / "-X min" */
export function delayTxt(td: number | null | undefined): string {
  if (td == null) return "";
  // round the magnitude symmetrically so ±30 s render as mirror images
  // (plain Math.round rounds -0.5 to 0, making a 30 s-early bus read "o czasie")
  const m = delayMinutes(td);
  if (m === 0) return "o czasie";
  return (m > 0 ? "+" : "") + m + " min";
}

/** Row status for a recorded deviation in seconds, on the same 60 s threshold as delayClass. */
export function delayStatus(td: number): string {
  if (Math.abs(td) <= 60) return "Na czas";
  const m = delayMinutes(td);
  return m > 0 ? `Opóźniony ${m} min` : `Przed czasem ${-m} min`;
}

/** Tailwind text-color class for a delay in seconds. */
export function delayClass(td: number | null | undefined): string {
  if (td == null) return "text-text-mute";
  if (td > 60) return "text-late";
  if (td < -60) return "text-early";
  return "text-good";
}

/**
 * Recorded arrival per trip.times position as Warsaw seconds since midnight (null = unknown or not passed):
 * KB and GZM from the server's arrival log (`arrived`, epoch secs; neither upstream keeps passed stops' times), MZK
 * from the operator's per-stop times of the stops before the vehicle's index.
 */
export function arrivedSecs(resp: Pick<TripExecutionResponse, "trip" | "arrived" | "vehicle_trip_index">): (number | null)[] | null {
  if (resp.arrived) return resp.arrived.map((e) => (e == null ? null : nowSecs(new Date(e * 1000))));
  const times = resp.trip?.times;
  const vti = resp.vehicle_trip_index;
  const op = resp.trip?.operator;
  if (op !== "MZK" || !times || vti == null) return null;
  return times.map((t, i) => {
    const plan = secsFromHHMM(t.departure_time);
    const diff = t.estimate?.time_diff;
    return i < vti && plan != null && diff != null ? plan + diff : null;
  });
}

/** Countdown label for a departure at `secs` (seconds since midnight). */
export function countdown(secs: number | null, now: number): string {
  if (secs == null) return "";
  const delta = untilSecs(secs, now);
  const mins = Math.round(delta / 60);
  if (mins <= 0) return "teraz";
  if (mins < 60) return `${mins} min`;
  return hhmmFromSecs(secs);
}

/** Whole minutes until a journey leaves (secs since midnight, live delay added), 0 = due now; null more than an
 *  hour ahead or once it left over a minute ago, when a countdown would only mislead. */
export function minsToLeave(secs: number, now: number): number | null {
  const delta = untilSecs(secs, now);
  if (delta < -60 || delta >= 3600) return null;
  return Math.max(0, Math.round(delta / 60));
}

/**
 * Upstream stop names arrive ALL-CAPS ("BIELSKO-BIAŁA D.A.") — render them in
 * title case ("Bielsko-Biała D.A."). Display-only: search/matching runs on the
 * raw names. Kept uppercase: dotted abbreviations (D.A. — single letters),
 * vowelless acronyms (ZML, PKP) and roman numerals (II, IV).
 */
/** A name without its " NŻ" (na żądanie) tail, for a row that shows RequestStopTag instead. */
export const withoutRequestTail = (name: string): string => name.replace(/\s+NŻ$/iu, "");

export function displayStopName(raw: string): string {
  if (!raw) return raw;
  return raw.toLocaleLowerCase("pl-PL").replace(/\p{L}+/gu, (w, at: number, s: string) => {
    if (w.length === 1) return w.toLocaleUpperCase("pl-PL"); // "d.a." → "D.A."
    // ZML, PKP; a dotted one is an abbreviation ("DZ." → "Dz.", "ŚW." → "Św.")
    if (!/[aeiouyąęó]/.test(w) && s[at + w.length] !== ".") return w.toLocaleUpperCase("pl-PL");
    if (w.length <= 4 && /^[ixv]+$/.test(w)) return w.toLocaleUpperCase("pl-PL"); // II, IV
    return w.charAt(0).toLocaleUpperCase("pl-PL") + w.slice(1);
  });
}

/** Polish plural of "wóz": 1 wóz, 2–4 wozy, 5+ wozów (22 wozy, 12 wozów…). */
export function wozPlural(n: number): string {
  return plural(n, "wóz", "wozy", "wozów");
}

/** Polish plural of "pociąg": 1 pociąg, 2–4 pociągi, 5+ pociągów. */
export function pociagPlural(n: number): string {
  return plural(n, "pociąg", "pociągi", "pociągów");
}

function plural(n: number, one: string, few: string, many: string): string {
  if (n === 1) return one;
  const d = n % 10;
  const h = n % 100;
  return d >= 2 && d <= 4 && (h < 12 || h > 14) ? few : many;
}

/** Diacritics-insensitive lowercase (handles Polish ł which NFD misses). */
export function normalizeText(s: string): string {
  return s
    .toLowerCase()
    .replace(/ł/g, "l")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "");
}

/** Where normalized `q` occurs in normalized `n`: 0 at its start, 1 at a later word's start, 2 inside a word, -1 not at all. */
export function textMatch(n: string, q: string): number {
  if (n.startsWith(q)) return 0;
  let i = n.indexOf(q);
  if (i < 0) return -1;
  for (; i > 0; i = n.indexOf(q, i + 1)) if (!/[\p{L}\p{N}]/u.test(n[i - 1])) return 1;
  return 2;
}

let scanFmt: Intl.DateTimeFormat | null = null;

export function formatScan(lastScan: number | null | undefined, scanCount: number | null | undefined): string {
  if (!lastScan) return "–";
  scanFmt ??= new Intl.DateTimeFormat("pl-PL", {
    timeZone: AGENCY_TZ,
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
  const t = scanFmt.format(new Date(lastScan * 1000));
  return scanCount ? `${t} (#${scanCount})` : t;
}

/** Today's date (YYYY-MM-DD) in Europe/Warsaw — not the device timezone. */
export function todayISO(): string {
  try {
    dateFmt ??= new Intl.DateTimeFormat("en-CA", {
      timeZone: AGENCY_TZ,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    });
    return dateFmt.format(new Date());
  } catch {
    const d = new Date();
    const p = (n: number) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
  }
}

/**
 * Formats a loop / spur stop name in Polish accusative after "przez",
 * e.g. "Szczyrk Biła" -> "Szczyrk Biłą", "Pętla" -> "Pętlę", "Górka" -> "Górkę".
 */
export function formatPrzezLoop(name: string): string {
  if (!name) return "";
  if (/\bBiła\b/i.test(name)) {
    return name.replace(/\bBiła\b/gi, "Biłą");
  }
  if (/\bPętla\b/i.test(name)) {
    return name.replace(/\bPętla\b/gi, "Pętlę");
  }
  if (/\bGórka\b/i.test(name)) {
    return name.replace(/\bGórka\b/gi, "Górkę");
  }
  return name;
}

/**
 * Detects out-and-back spurs / loops (wjazdy kieszeniowe / pętle), such as
 * line 120's branch to SZCZYRK BIŁA.
 * Identifies the apex / turnaround destination stop of the spur.
 */
export function detectLoopStops(times: Array<{ stop_name: string }>): string[] {
  const n = times.length;
  if (n < 4) return [];
  const first = times[0]?.stop_name;
  const last = times[n - 1]?.stop_name;
  if (first && last && first === last) return [];

  // Count visits to each stop name between terminus stops
  const counts = new Map<string, number>();
  for (let i = 1; i < n - 1; i++) {
    const nm = times[i].stop_name;
    if (nm) counts.set(nm, (counts.get(nm) ?? 0) + 1);
  }

  // Find all indices of doubled stops in mid-route
  const doubledIndices: number[] = [];
  for (let i = 1; i < n - 1; i++) {
    const nm = times[i].stop_name;
    if (nm && (counts.get(nm) ?? 0) >= 2) {
      doubledIndices.push(i);
    }
  }

  if (doubledIndices.length === 0) return [];
  const minIdx = doubledIndices[0];
  const maxIdx = doubledIndices[doubledIndices.length - 1];

  // A genuine spur doubles a localized stretch (span <= 14 stops)
  if (maxIdx - minIdx > 14) return [];

  const spurSlice = times.slice(minIdx, maxIdx + 1);
  const spurNames = spurSlice.map((s) => s.stop_name);

  // The apex stops are those visited only ONCE at the turnaround point of the spur
  const spurCounts = new Map<string, number>();
  for (const nm of spurNames) {
    spurCounts.set(nm, (spurCounts.get(nm) ?? 0) + 1);
  }

  const apexStops = spurNames.filter((nm) => spurCounts.get(nm) === 1);
  if (apexStops.length > 0) {
    // Prefer prominent loop designations like "BIŁA" or "PĘTLA"
    const priority = apexStops.find((nm) => /\b(BIŁA|PĘTLA|GÓRKA)\b/i.test(nm));
    if (priority) return [priority];
    return [apexStops[0]];
  }

  // If even the turnaround stop was doubled, pick the center stop of the spur
  const centerIdx = Math.floor(spurSlice.length / 2);
  return [spurSlice[centerIdx].stop_name];
}

/**
 * Trip-header banner for a bus that has not begun its course (it waits at the
 * first stop). Replaces the delay/ETA line: OnTime has no measurement yet, so
 * neither "+N min" nor a per-stop estimate may be shown.
 */
export function notStartedEta(trip: Pick<TripView, "stop" | "rawTimes">, now: number): string {
  const first = trip.rawTimes[0];
  if (!first) return "Pojazd jeszcze nie wyruszył";
  let eta = `Pojazd jeszcze nie wyruszył · odjazd z ${displayStopName(first.stop_name)} wg rozkładu ${first.departure_time}`;
  // the stop the trip was opened from: the earliest possible arrival (the schedule pushed back
  // by however long the bus already overstayed its first departure) — a lower bound, not a forecast
  const stop = trip.stop;
  const st = stop ? trip.rawTimes.find((t, i) => i > 0 && tripTimeMatchesStop(t, stop)) : undefined;
  const sched0 = secsFromHHMM(first.departure_time);
  const schedI = st ? secsFromHHMM(st.departure_time) : null;
  if (stop && st && sched0 != null && schedI != null) {
    let overstay = now - sched0;
    if (overstay > 43200) overstay -= 86400; // first departure is "tomorrow" (post-midnight) while now is before midnight
    else if (overstay < -43200) overstay += 86400;
    eta += ` · na ${displayStopName(stop.name)}: najwcześniej ${hhmmFromSecs(schedI + Math.max(0, overstay))}`;
  }
  return eta;
}

/** "HH:MM" printed for a stop planned at `planned` with deviation `diff` (s): the plan plus the deviation in whole
 *  minutes as its caption rounds them (`delayStatus`, `delayTxt`), the plan itself inside the 60 s "Na czas" band */
export function stopClock(planned: number, diff: number | null): string {
  return hhmmFromSecs(diff != null && Math.abs(diff) > 60 ? planned + delayMinutes(diff) * 60 : planned);
}

/** Where a trip's stop forecast comes from: "vehicle" = the live vehicle's delay alone (KB with `delay_src`: upstream's
 *  per-stop estimates sit on its stale stop index, and a null delay is withheld on purpose), "live" = the vehicle's,
 *  else the stop's (a zbiorkom bus: its estimate is the bus's delay when the timeline was fetched), "stop" = the
 *  stop's own estimate, else the vehicle's (KB, MZK and rail predict each stop). */
export type DelayRule = "vehicle" | "live" | "stop";

export function delayRule(veh: Pick<Vehicle, "delay_src"> | null | undefined, zbiorkomBus: boolean): DelayRule {
  return veh?.delay_src ? "vehicle" : zbiorkomBus ? "live" : "stop";
}

/** The forecast deviation (s) of one stop under `rule`; null = none known. */
export function stopDelay(rule: DelayRule, est: number | null | undefined, live: number | null | undefined): number | null {
  if (rule === "vehicle") return live ?? null;
  return (rule === "live" ? (live ?? est) : (est ?? live)) ?? null;
}

/** The trip header's delay (s): none for a course not yet started or cancelled; a vehicle with `delay_src` alone
 *  (null = withheld), else the vehicle's, else the estimate `est` at its stop. */
export function tripHeaderDelay(
  veh: Pick<Vehicle, "delay" | "delay_src"> | null | undefined,
  est: number | null | undefined,
  notStarted: boolean,
  canceled: boolean | undefined,
): number | null {
  if (notStarted || canceled) return null;
  return veh?.delay_src ? veh.delay : (veh?.delay ?? est ?? null);
}

/** What the trip header says about its source: a cancelled course nothing, a timetable-placed metro (`scheduled`) is
 *  no live fix, `live` = a vehicle with coordinates. */
export function tripMark(
  canceled: boolean | undefined,
  veh: Pick<Vehicle, "not_started" | "scheduled"> | null | undefined,
  live: boolean,
  predicted: boolean,
): "canceled" | "waiting" | "timetable" | "live" | "predicted" | "plan" {
  if (canceled) return "canceled";
  if (live) return veh?.not_started ? "waiting" : veh?.scheduled ? "timetable" : "live";
  return predicted ? "predicted" : "plan";
}

/** The index of `stop` in a trip: on a live trip the first visit the vehicle has not passed (an out-and-back spur
 *  calls twice), else the first; -1 when the trip does not call there. */
export function stopVisitIndex(times: TripTime[], stop: Stop, vti: number | null | undefined, live: boolean): number {
  const i = live && vti != null ? times.findIndex((t, k) => k >= vti && tripTimeMatchesStop(t, stop)) : -1;
  return i >= 0 ? i : times.findIndex((t) => tripTimeMatchesStop(t, stop));
}

/** The minute of the service day `date` it is now (`clockMin` on `today`), past 1440 while yesterday's service still
 *  runs after midnight; null for any other day. */
export function serviceMinute(date: string, today: string, clockMin: number): number | null {
  return date === today ? clockMin : date === offsetDateISO(today, -1) ? clockMin + 1440 : null;
}

/** The visit of `stop` planned to depart at the clock time of `planSecs` (seconds of day): the anchor of a course
 *  opened from that row; -1 when no visit or more than one has that minute. */
export function stopVisitAt(times: TripTime[], stop: Stop, planSecs: number): number {
  const minute = (s: number) => Math.floor(s / 60) % 1440;
  let found = -1;
  for (let i = 0; i < times.length; i++) {
    const s = secsFromHHMM(times[i].departure_time);
    if (s == null || minute(s) !== minute(planSecs) || !tripTimeMatchesStop(times[i], stop)) continue;
    if (found >= 0) return -1;
    found = i;
  }
  return found;
}

/** Seconds from `fromTs` to `toTs` (epoch s) on the Warsaw wall clock, the scale of a course's printed times: the
 *  elapsed time plus the DST offset change between them (a 01:30 to 03:30 night of 2026-03-29 is 2 h, not 1 h). */
export function wallElapsed(fromTs: number, toTs: number): number {
  const off = (ts: number) => Math.round((((nowSecs(new Date(ts * 1000)) - ts) % 86400) + 86400) % 86400 / 3600) * 3600;
  return toTs - fromTs + off(toTs) - off(fromTs);
}

/** seconds-of-day difference folded into ±12 h (a post-midnight time against a pre-midnight one) */
export const wrapDay = (d: number): number => (d > 43200 ? d - 86400 : d < -43200 ? d + 86400 : d);

/** Seconds from `now` until `secs` across midnight (00:xx seen at 23:50, 24:xx seen at 00:05): folded into ±12 h,
 *  but a time over an hour past is the next one (22:00 seen at 08:00 is 14 h ahead, not 10 h ago). */
export function untilSecs(secs: number, now: number): number {
  const d = wrapDay(secs - now);
  return d < -3600 ? d + 86400 : d;
}

/** how far from a course a day-shifted "now" may land and still be read as that day */
const DAY_FOLD_MARGIN = 6 * 3600;

/**
 * The stop a trip with no live fix is at or heading to, by the clock: the timetable, or for a predicted
 * train each stop's forecast (planned + its estimate) where it has one. A course across midnight: its
 * times run on past 86400 (00:05 after 23:52) and "now" is placed on the course's side of midnight
 * (±12 h around its first stop). Any other course is read on the day of "now", moved a day only when that puts
 * "now" within `DAY_FOLD_MARGIN` of the course: without the service date it cannot tell days further apart.
 * `anchor`: the tapped visit's index in `times` and the wall-clock seconds since its planned departure
 * (`wallElapsed` from the row's planned epoch to now), so "now" is read on the course's own clock with no day guess.
 */
export function clockActiveStop(
  times: Pick<TripTime, "departure_time" | "estimate">[],
  now: number,
  predicted: boolean,
  anchor?: { index: number; elapsed: number },
): ActiveStopResult {
  if (!times.length) return { index: 0, isAtStop: false, progress: 0 };
  let carry = 0;
  let last: number | null = null;
  const at: Array<number | null> = [];
  let anchorAt: number | null = null;
  for (const t of times) {
    const s = secsFromHHMM(t.departure_time);
    if (s != null) {
      if (last != null && s + carry < last - 43200) carry += 86400;
      last = s + carry;
      if (anchor?.index === at.length) anchorAt = last + anchor.elapsed;
    }
    at.push(s == null || last == null ? null : last + (predicted ? (t.estimate?.time_diff ?? 0) : 0));
  }
  const first = at.find((s) => s != null) ?? null;
  const near = (t: number) => first != null && last != null && t >= first - DAY_FOLD_MARGIN && t <= last + DAY_FOLD_MARGIN;
  // anchored: "now" on the course's own clock. Else a course across midnight: "now" on its side (±12 h around its
  // first stop); else "now" as it is, unless only a day's shift brings it near the course (a 00:10 course opened
  // at 23:55, a 23:00 one seen at 00:10)
  const nowU =
    anchorAt != null
      ? anchorAt
      : carry > 0 && first != null
        ? first + wrapDay(now - first)
        : near(now)
          ? now
          : near(now + 86400)
            ? now + 86400
            : near(now - 86400)
              ? now - 86400
              : now;
  for (let i = 0; i < times.length; i++) {
    const s = at[i];
    if (s != null && s > nowU) {
      if (i === 0) return { index: 0, isAtStop: true, progress: 0 };
      const prev = at[i - 1];
      const progress = prev != null && s > prev ? Math.min(1, Math.max(0, (nowU - prev) / (s - prev))) : 0;
      return { index: i, isAtStop: false, progress };
    }
  }
  // every time in the past: the course is over
  return { index: times.length - 1, isAtStop: true, progress: 1 };
}

/** ETA line for the trip header. */
export function computeEta(
  trip: TripView,
  now: number,
  liveVti?: number | null,
  isAtStop?: boolean,
  liveDelay?: number | null,
  rule: DelayRule = "stop",
): string {
  const { stop, rawTimes, isLive } = trip;
  const vti = liveVti ?? trip.vti;
  let eta = "";
  if (stop) {
    const st = rawTimes[stopVisitIndex(rawTimes, stop, vti, isLive)];
    if (st) {
      const planned = secsFromHHMM(st.departure_time);
      // the same precedence and printed clock as the stop's row in TripView
      const est = isLive ? stopDelay(rule, st.estimate?.time_diff, liveDelay) : (st.estimate?.time_diff ?? null);
      if (planned != null) {
        const arr = planned + (est ?? 0);
        const mins = Math.round(wrapDay(arr - now) / 60);
        eta = isLive
          ? `na ${displayStopName(stop.name)}: ${stopClock(planned, est)}${est != null ? ` (${delayTxt(est)})` : ""}`
          : `planowany przyjazd ${st.departure_time}`;
        if (isLive && mins >= 0) eta += ` · za ${mins} min`;
      }
    }
  }
  if (!eta && isLive && vti != null && rawTimes[vti]) {
    const target = rawTimes[vti];
    const name = displayStopName(target.stop_name);
    eta = isAtStop === false ? `następny: ${name}` : `pojazd na: ${name}`;
  }
  return eta;
}

/**
 * Checks if a stop is a bus station (dworzec autobusowy), where bays/stands
 * ("stanowiska") are used. Normal bus stops do not use platforms or stands.
 */
export function isBusStation(
  name: string,
  stop?: { isStation?: boolean; showPlatforms?: boolean } | null,
): boolean {
  if (stop?.showPlatforms) return true;
  return /(?:^|[\s(])(?:D\.A\.?|DWORZEC\s+AUTOBUSOWY)(?:$|[\s)])/i.test(name);
}

/**
 * Returns "stanowisko X" for bus stations, "peron X" for a railway station, or an empty string for regular
 * bus stops where platform/stand numbers are not applicable.
 */
export function formatPlatform(
  platform: string | number | null | undefined,
  isStation: boolean,
  rail = false,
): string {
  if (!platform) return "";
  // the feed's "BUS" marks a replacement bus leaving from the station forecourt: not a platform
  if (rail) return String(platform).toUpperCase() === "BUS" ? "" : `peron ${platform}`;
  if (!isStation) return "";
  return `stanowisko ${platform}`;
}

/** Polish pluralization for bus stops: 1 przystanek, 2..4 przystanki, 5+ przystanków. */
export function przystanekPlural(n: number): string {
  const abs = Math.abs(n);
  if (abs === 1) return "przystanek";
  const tens = abs % 100;
  const ones = abs % 10;
  if (tens >= 11 && tens <= 14) return "przystanków";
  if (ones >= 2 && ones <= 4) return "przystanki";
  return "przystanków";
}

/** "HH:MM" in Europe/Warsaw agency timezone — guaranteed 24-hour format (00:00 to 23:59). */
export function nowHHMM(): string {
  const s = nowSecs();
  const h = Math.floor(s / 3600) % 24;
  const m = Math.floor((s % 3600) / 60);
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

/** Adds minutes to a 24-hour "HH:MM" string, wrapping around 24 hours. */
export function addMinutesToHHMM(hhmm: string, deltaMins: number): string {
  const parts = hhmm.split(":").map(Number);
  const curH = parts[0] || 0;
  const curM = parts[1] || 0;
  const totalMins = ((curH * 60 + curM + deltaMins) % 1440 + 1440) % 1440;
  const h = Math.floor(totalMins / 60);
  const m = totalMins % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

/** Offset an ISO date "YYYY-MM-DD" by `days` days. */
export function offsetDateISO(dateISO: string, days: number): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateISO);
  if (!m) return dateISO;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + days));
  const y = d.getUTCFullYear();
  const mo = String(d.getUTCMonth() + 1).padStart(2, "0");
  const da = String(d.getUTCDate()).padStart(2, "0");
  return `${y}-${mo}-${da}`;
}

let dayLabelFmt: Intl.DateTimeFormat | null = null;
let dayFullFmt: Intl.DateTimeFormat | null = null;

/**
 * Returns human-friendly Polish day label for an ISO date:
 * "Dziś", "Jutro", "Pojutrze", or "Wt., 15 wrz".
 */
export function formatDayLabel(dateISO: string, referenceTodayISO?: string): string {
  const today = referenceTodayISO ?? todayISO();
  if (dateISO === today) return "Dziś";
  if (dateISO === offsetDateISO(today, 1)) return "Jutro";
  if (dateISO === offsetDateISO(today, 2)) return "Pojutrze";

  try {
    const [y, mo, da] = dateISO.split("-").map(Number);
    const d = new Date(Date.UTC(y, mo - 1, da, 12, 0, 0));
    dayLabelFmt ??= new Intl.DateTimeFormat("pl-PL", {
      weekday: "short",
      day: "numeric",
      month: "short",
      timeZone: "Europe/Warsaw",
    });
    const str = dayLabelFmt.format(d);
    return str.charAt(0).toUpperCase() + str.slice(1);
  } catch {
    return dateISO;
  }
}

/** Full Polish date description, e.g. "wtorek, 15 września". */
export function formatDayFull(dateISO: string): string {
  try {
    const [y, mo, da] = dateISO.split("-").map(Number);
    const d = new Date(Date.UTC(y, mo - 1, da, 12, 0, 0));
    dayFullFmt ??= new Intl.DateTimeFormat("pl-PL", {
      weekday: "long",
      day: "numeric",
      month: "long",
      timeZone: "Europe/Warsaw",
    });
    return dayFullFmt.format(d);
  } catch {
    return dateISO;
  }
}

const COMPASS = ["płn.", "płn.-wsch.", "wsch.", "płd.-wsch.", "płd.", "płd.-zach.", "zach.", "płn.-zach."] as const;

/** The compass way buses leave a stop, as the server names a BB pole (`COMPASS`, stop_board.rs); null without exactly
 *  one bearing. */
export function compassPl(dirs: readonly number[] | undefined): string | null {
  return dirs?.length === 1 ? COMPASS[Math.round((((dirs[0] % 360) + 360) % 360) / 45) % 8] : null;
}
