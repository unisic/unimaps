/** Pure helpers of the /status page (components/StatusApp.svelte): a day bar's state and text, how many days a
 *  viewport shows, and the Polish formatting of percentages, durations and Warsaw dates. */
import type { Blame, Cause, CityStatus, DayTuple, Incident, Level, Windows } from "@/lib/shared/status";

const own = <T>(map: Record<string, T>, key: unknown): T | undefined =>
  typeof key === "string" && Object.hasOwn(map, key) ? map[key] : undefined;

export const LEVEL_WORD: Record<Level, string> = {
  up: "Działa",
  degraded: "Utrudnienia",
  down: "Awaria",
  empty: "Bez kursów",
  nodata: "Brak danych",
};

/** a bar's paint: the three states that need attention at 3:1 on the page (test/status-days.test.ts), a night as a
 *  quiet tint, missing data as an outline only */
export const LEVEL_FILL: Record<Level, string> = {
  up: "bg-good",
  degraded: "bg-danger",
  down: "bg-(--chart-verylate)",
  empty: "bg-text-faint/25",
  nodata: "ring-1 ring-inset ring-text-faint/40",
};

/** a level this page knows, else nodata: an unknown value must not read as a state */
export const levelOf = (v: unknown): Level => (own(LEVEL_WORD, v) ? (v as Level) : "nodata");

/** 5 min down colour a day down; any shorter outage, or that much degraded time, colours it degraded */
const DAY_DOWN_SEC = 300;

export function dayLevel([up, degraded, down, empty, nodata]: DayTuple): Level {
  if (down >= DAY_DOWN_SEC) return "down";
  if (down > 0 || degraded >= DAY_DOWN_SEC) return "degraded";
  if (up + degraded > 0) return "up";
  // nothing in service: a night or a quiet day when that is most of what is known, else the day is missing
  return empty > nodata ? "empty" : "nodata";
}

/** bars per strip: one month on a phone, three on a desktop (the design's 640 / 1024 px steps) */
export const daysFor = (viewportWidth: number): 30 | 60 | 90 =>
  viewportWidth >= 1024 ? 90 : viewportWidth >= 640 ? 60 : 30;

/** The bar under `x` px of a strip `width` px wide with `n` bars, as days back from today (the last bar). */
export const backAt = (x: number, width: number, n: number): number =>
  n - 1 - Math.max(0, Math.min(n - 1, Math.floor((x / width) * n)));

/** A strip's slider keys, in days back from today (`last` = the oldest bar): arrows a day, page keys a week toward
 *  today (up) or the past (down), Home the oldest, End today; null for any other key. */
export function backAfterKey(key: string, back: number, last: number): number | null {
  const at = Math.min(back, last);
  let next: number;
  switch (key) {
    case "ArrowLeft":
    case "ArrowDown":
      next = at + 1;
      break;
    case "ArrowRight":
    case "ArrowUp":
      next = at - 1;
      break;
    case "PageDown":
      next = at + 7;
      break;
    case "PageUp":
      next = at - 7;
      break;
    case "Home":
      next = last;
      break;
    case "End":
      next = 0;
      break;
    default:
      return null;
  }
  return Math.max(0, Math.min(last, next));
}

/** (up + degraded) / (up + degraded + down) in %, floored to 2 places like the server's; null with nothing measured */
export function uptimeOf(days: readonly DayTuple[]): number | null {
  let ok = 0;
  let all = 0;
  for (const [up, degraded, down] of days) {
    ok += up + degraded;
    all += up + degraded + down;
  }
  return all > 0 ? Math.floor((ok * 10_000) / all) / 100 : null;
}

const pctFmt = new Intl.NumberFormat("pl-PL", { maximumFractionDigits: 2 });

/** "99,82 %"; null is no data, never 0 or 100 */
export const fmtPct = (v: number | null | undefined): string =>
  v == null || !Number.isFinite(v) ? "brak danych" : `${pctFmt.format(v)}\u00a0%`;

/** "1 godz. 4 min", "2 dni 3 godz.": whole minutes, rounded down */
export function fmtDuration(sec: number): string {
  if (!(sec > 0)) return "0 min";
  const min = Math.floor(sec / 60);
  if (min < 1) return "poniżej 1 min";
  if (min < 60) return `${min} min`;
  const d = Math.floor(min / 1440);
  const h = Math.floor(min / 60) % 24;
  if (d > 0) return `${d} ${d === 1 ? "dzień" : "dni"}${h ? ` ${h} godz.` : ""}`;
  return `${h} godz.${min % 60 ? ` ${min % 60} min` : ""}`;
}

/** The tooltip lines of a day bar after its date: its state with the availability, then what went wrong. */
export function dayText(t: DayTuple): string[] {
  const level = dayLevel(t);
  const pct = uptimeOf([t]);
  const lines = [pct == null ? LEVEL_WORD[level] : `${LEVEL_WORD[level]}, dostępność ${fmtPct(pct)}`];
  const lost = [t[2] > 0 && `awaria ${fmtDuration(t[2])}`, t[1] > 0 && `utrudnienia ${fmtDuration(t[1])}`].filter(
    (s): s is string => !!s,
  );
  if (lost.length) lines.push(lost.join(", ").replace(/^./, (c) => c.toUpperCase()));
  if (level !== "nodata" && t[4] >= 60) lines.push(`Brak danych ${fmtDuration(t[4])}`);
  return lines;
}

/** "YYYY-MM-DD" `k` calendar days after `ymd`: arithmetic on the date alone, so a DST day is one day like any other */
export function addDays(ymd: string, k: number): string {
  const [y, m, d] = ymd.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + k)).toISOString().slice(0, 10);
}

export const isDay = (v: unknown): v is string => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v);

/** "wt., 1 grudnia" (short), "wtorek, 1 grudnia" (long), "1 grudnia" (none) */
export function fmtDay(ymd: string, weekday?: "short" | "long"): string {
  const [y, m, d] = ymd.split("-").map(Number);
  return new Intl.DateTimeFormat("pl-PL", { weekday, day: "numeric", month: "long", timeZone: "UTC" }).format(
    Date.UTC(y, m - 1, d),
  );
}

const warsawDate = new Intl.DateTimeFormat("pl-PL", {
  timeZone: "Europe/Warsaw",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});
const warsawTime = new Intl.DateTimeFormat("pl-PL", { timeZone: "Europe/Warsaw", hour: "2-digit", minute: "2-digit" });

/** the Warsaw calendar date of an epoch second, "YYYY-MM-DD" */
export function warsawDay(epochSec: number): string {
  const p = Object.fromEntries(warsawDate.formatToParts(epochSec * 1000).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}`;
}

/** "06:12", Warsaw time */
export const fmtTime = (epochSec: number): string => warsawTime.format(epochSec * 1000);

/** "18:02" on the Warsaw day of `ref`, else "3 grudnia, 18:02" */
export function fmtWhen(epochSec: number, ref: number): string {
  const day = warsawDay(epochSec);
  return day === warsawDay(ref) ? fmtTime(epochSec) : `${fmtDay(day)}, ${fmtTime(epochSec)}`;
}

/** an upstream fault's side: BB's sources are the operators' own APIs, the other cities' come through zbiorkom */
const upstreamOf = (city: string) => (city === "bb" ? "przewoźnika" : "źródła danych");

/** the cause in plain Polish, naming the side where the cause implies it; an unknown value gets a neutral line, never
 *  the raw string */
export function causeText(cause: unknown, city: string): string {
  const up = city === "bb" ? "serwer przewoźnika" : "źródło danych";
  const text = own<string>(
    {
      offline: "przewoźnik zgłasza awarię",
      no_vehicles: "brak pojazdów w godzinach kursowania",
      unreachable: `${up} nie odpowiada`,
      bad_answer: `${up} zwraca błędne dane`,
      internal: "nasz serwer nie pobiera danych",
    } satisfies Record<Cause, string>,
    cause,
  );
  return text ?? "przyczyna nieznana";
}

/** the side each cause's text already names */
const NAMED: Record<string, Blame> = {
  offline: "upstream",
  unreachable: "upstream",
  bad_answer: "upstream",
  internal: "ours",
};

/** "<cause>, po stronie <side>", the side left out when the cause already names it */
export function causeLine(cause: unknown, blame: unknown, city: string): string {
  const side = blame === "ours" ? "po naszej stronie" : blame === "upstream" ? `po stronie ${upstreamOf(city)}` : "";
  const named = own(NAMED, cause) === blame;
  return [causeText(cause, city), named ? "" : side].filter(Boolean).join(", ");
}

/** an incident's length: measured down time once it ended, the time since it began while it lasts (the server
 *  credits the first bad sample with the period before it, which would run ahead of `checked_at`) */
export const lastedSec = (i: Incident, checkedAt: number): number =>
  i.end == null ? Math.max(0, checkedAt - i.start) : i.down_sec;

/** the uptime of the `n` days a strip shows: the server's for 30 and 90 days; it has no window of another length
 *  (60 days, or a shorter `days`), so that one is summed from the bars shown, by the same rule */
export function windowPct(h: { uptime?: Windows<number | null>; days?: DayTuple[] }, n: number): number | null {
  if (n === 30) return h.uptime?.d30 ?? null;
  if (n === 90) return h.uptime?.d90 ?? null;
  return uptimeOf((h.days ?? []).slice(-n));
}

/** the Warsaw date of bar `i` of `count` bars, the last being `today`: counted from the end so a `days` array of
 *  another length still ends today */
export const barDay = (today: string, count: number, i: number): string => addDays(today, i - count + 1);

/** The window a strip of the last `n` days shows: `count` bars (fewer when `days` is shorter), named "30 dni", or
 *  "od 4 grudnia" when the history begins inside it; `at` is the bar of that first measured day, `day` its date. */
export function windowOf(days: readonly DayTuple[], n: number, today: string) {
  const shown = days.slice(-n);
  const count = shown.length || n;
  const first = shown.findIndex(([up, degraded, down, empty]) => up + degraded + down + empty > 0);
  const at = Math.max(first, 0);
  const day = barDay(today, count, at);
  return { count, at, day, name: at > 0 ? `od ${fmtDay(day)}` : `${count} dni` };
}

/** the incidents open at some time on a Warsaw day */
export const incidentsOn = (incidents: readonly Incident[], day: string, checkedAt: number): Incident[] =>
  incidents.filter((i) => warsawDay(i.start) <= day && day <= warsawDay(i.end ?? checkedAt));

/** a day bar's incident lines: up to three causes, each after its source's name when `name` is given */
export function dayIncidentLines(hit: readonly Incident[], name?: (i: Incident) => string): string[] {
  const lines = hit.slice(0, 3).map((i) => {
    const why = causeText(i.cause, i.city);
    return name ? `${name(i)}: ${why}` : why[0].toUpperCase() + why.slice(1);
  });
  if (hit.length > 3) lines.push(`i jeszcze ${hit.length - 3}`);
  return lines;
}

/** The incident list: the ongoing ones, then the ended ones by the Warsaw day they began, newest first, over the last
 *  14 Warsaw days (90 with `older`); `more` when the 90 days hold more than the 14. */
export function incidentView(incidents: readonly Incident[], checkedAt: number, older: boolean) {
  const today = warsawDay(checkedAt);
  const ongoing = incidents.filter((i) => i.end == null);
  const ended = incidents
    .filter((i) => i.end != null && warsawDay(i.start) >= addDays(today, -89))
    .sort((a, b) => b.start - a.start);
  const recent = ended.filter((i) => warsawDay(i.start) >= addDays(today, -13));
  const groups: { day: string; items: Incident[] }[] = [];
  for (const i of older ? ended : recent) {
    const day = warsawDay(i.start);
    const last = groups.at(-1);
    if (last?.day === day) last.items.push(i);
    else groups.push({ day, items: [i] });
  }
  return { ongoing, groups, more: ended.length > recent.length };
}

/** The level a region reads as, in its row and in the banner: the server's, which counts primary sources only, raised
 *  to degraded when any source is down, so a down SDIP never sits under a green "all working". */
export function cityLevel(c: CityStatus): Level {
  const level = levelOf(c.level);
  if (level === "down" || level === "degraded") return level;
  return c.sources.some((s) => levelOf(s.level) === "down") ? "degraded" : level;
}

/** the regions with trouble, outages first, and the banner's level */
export function bannerOf(cities: readonly CityStatus[]): {
  level: Level;
  affected: CityStatus[];
} {
  const affected = (["down", "degraded"] as const).flatMap((l) => cities.filter((c) => cityLevel(c) === l));
  if (affected.length) return { level: cityLevel(affected[0]), affected };
  return {
    level: cities.every((c) => cityLevel(c) === "nodata") ? "nodata" : "up",
    affected,
  };
}

/** the banner's line for a region in trouble: "Metropolia GZM (SDIP) od 16:15, 3 min" */
export function affectedText(c: CityStatus, checkedAt: number): string {
  const down = c.sources.filter((s) => levelOf(s.level) === "down");
  // the aggregator and its stand-in stay unnamed: a city's main source reads as the city's own data
  const names = down.filter((s) => s.name !== "zbiorkom" && s.name !== "GTFS-RT").map((s) => s.name);
  // a city's incident is a primary source's; with only a secondary source down, the earliest of the down ones
  const inc =
    c.incident ??
    down
      .map((s) => s.incident)
      .filter((i) => i != null)
      .sort((a, b) => a.since - b.since)[0];
  const since = inc ? ` od ${fmtWhen(inc.since, checkedAt)}, ${fmtDuration(Math.max(0, checkedAt - inc.since))}` : "";
  return `${c.name}${names.length ? ` (${names.join(", ")})` : ""}${since}`;
}

/** The screen reader's announcement: the level and the regions only, so it changes when the state does, not every
 *  minute with a growing duration. */
export function bannerLive(cities: readonly CityStatus[]): string {
  const { affected } = bannerOf(cities);
  if (!affected.length) return bannerOk(cities);
  return (["down", "degraded"] as const)
    .map((l) => [l, affected.filter((c) => cityLevel(c) === l).map((c) => c.name)] as const)
    .filter(([, names]) => names.length)
    // a region's name can hold a comma ("Rybnik, Jastrzębie-Zdrój i Żory"): a semicolon keeps them apart when heard
    .map(([l, names]) => `${LEVEL_WORD[l]}: ${names.join("; ")}`)
    .join(". ");
}

/** the banner with nothing down: no region known yet, some known and none down, or all known and fine */
export function bannerOk(cities: readonly CityStatus[]): string {
  const levels = cities.map(cityLevel);
  if (!levels.length || levels.every((l) => l === "nodata")) return "Brak danych o stanie źródeł";
  return levels.includes("nodata") ? "Brak awarii" : "Wszystkie źródła działają";
}

/** a refresh is due when the tab is visible and half a period has passed since the last request: a tab back from
 *  hiding catches up at once, and the next tick does not ask again right after */
export const refreshDue = (hidden: boolean, now: number, tried: number, periodMs: number): boolean =>
  !hidden && now - tried >= periodMs / 2;
