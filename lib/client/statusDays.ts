/** Pure helpers of the /status page (components/StatusApp.svelte): a day bar's state and text, how many days a
 *  viewport shows, and the Polish formatting of percentages, durations and Warsaw dates. */
import type { Cause, DayTuple, Level } from "@/lib/shared/status";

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

/** "1 godz. 4 min", "2 dni 3 godz.": whole minutes, rounded down so a duration is never overstated */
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

const CAUSE: Record<Cause, string> = {
  offline: "przewoźnik zgłasza awarię",
  no_vehicles: "brak pojazdów w godzinach kursowania",
  unreachable: "źródło danych nie odpowiada",
  bad_answer: "źródło danych zwraca błędne dane",
  internal: "nasz serwer nie pobiera danych",
};

/** the cause in plain Polish; a value this page does not know gets a neutral line, never the raw string */
export const causeText = (cause: unknown): string => own(CAUSE, cause) ?? "przyczyna nieznana";

/** whose side the fault is on: BB's sources are the operators' own APIs, the other cities' come through zbiorkom */
export function blameText(blame: unknown, city: string): string {
  if (blame === "ours") return "po naszej stronie";
  if (blame === "upstream") return city === "bb" ? "po stronie przewoźnika" : "po stronie źródła danych";
  return "";
}
