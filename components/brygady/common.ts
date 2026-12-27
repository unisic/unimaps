import { CITY } from "@/lib/client/city";
import type { FleetCity } from "@/lib/client/fleet";
import { agencyOfCompany, agencyStyle, sideAgency } from "@/lib/shared/cities";
import type { DelayClass, FleetFuelType, FleetLengthCategory, VehicleFeatures } from "@/lib/shared/fleet";

/** Brand and wording of each city's fleet: MZK runs buses only, GZM buses, trams and trolleybuses.
 *  `operator` is the wire dialect ("GZM" = every zbiorkom city), `tab` the phone label of the header's city switch. */
export const FLEET_CITY = {
  bb: {
    operator: "MZK",
    name: "MZK Bielsko-Biała",
    short: "MZK",
    tab: "BB",
    veh: "autobus",
    vehGen: "autobusu",
    vehs: "autobusy",
    Vehs: "Autobusy",
    vehsGen: "autobusów",
    distSource: "z systemu MZK",
  },
  gzm: {
    operator: "GZM",
    name: "Metropolia GZM",
    short: "GZM",
    tab: "GZM",
    veh: "pojazd",
    vehGen: "pojazdu",
    vehs: "pojazdy",
    Vehs: "Pojazdy",
    vehsGen: "pojazdów",
    distSource: "z rozkładu GZM",
  },
  rybnik: {
    operator: "GZM",
    name: CITY.rybnik.name,
    short: "KM Rybnik i MZK Jastrzębie",
    tab: "Rybnik",
    veh: "autobus",
    vehGen: "autobusu",
    vehs: "autobusy",
    Vehs: "Autobusy",
    vehsGen: "autobusów",
    distSource: "z rozkładu",
  },
  ks: {
    operator: "GZM",
    name: CITY.ks.name,
    short: "KŚ",
    tab: "KŚ",
    veh: "pociąg",
    vehGen: "pociągu",
    vehs: "pociągi",
    Vehs: "Pociągi",
    vehsGen: "pociągów",
    distSource: "z rozkładu KŚ",
  },
} as const satisfies Record<FleetCity, { operator: "MZK" | "GZM" } & Record<string, string>>;

/** a rail operator's fleet (Koleje Śląskie): stations, trains, train numbers instead of stops, buses, brigades */
export const isRailFleet = (city: FleetCity): boolean => Boolean(CITY[city].rail);

/** "/?city=ks&map=50.25000,19.00000,16": the main map at a vehicle's last position. A rail network keeps its
 *  `city` (resolveCity opens it on the stored city, else GZM); without it the link would open BB. */
export const mapHref = (city: FleetCity, lat: number, lon: number): string =>
  `/?${city !== "bb" ? `city=${city}&` : ""}map=${lat.toFixed(5)},${lon.toFixed(5)},16`;

/** A vehicle's accent stripe: its merged city's agency (by company, else by side number), else the city's brand. */
export function accentOf(city: FleetCity, company?: string | null, side?: string): string {
  const brand = isRailFleet(city) ? CITY[city].color : null;
  if (brand) return brand;
  const agency = agencyOfCompany(city, company) ?? (side ? sideAgency(city, side) : undefined);
  const color = agencyStyle(city, agency)?.color;
  if (color) return color;
  return city === "bb" ? "var(--color-mzk)" : city === "gzm" ? "var(--color-gzm)" : "var(--color-primary)";
}

/* ── punctuality palette (charts) ────────────────────────────────────────────
 * Diverging around a neutral midpoint, following the map's semantics (cyan = early,
 * orange = late; blue-orange stays apart under every CVD type). Early on surface: 5.50:1 dark,
 * 3.26:1 light. The gray midpoint is deliberately low
 * chroma/contrast, so every chart that uses it also labels it (legend + values/table).
 */
export const DELAY_FILL: Record<DelayClass, string> = {
  early: "var(--chart-early)",
  onTime: "var(--chart-ontime)",
  late: "var(--chart-late)",
  veryLate: "var(--chart-verylate)",
};

export const DELAY_ORDER: readonly DelayClass[] = ["early", "onTime", "late", "veryLate"];

export const DELAY_LABEL: Record<DelayClass, string> = {
  early: "Przed czasem",
  onTime: "Punktualnie",
  late: "Opóźnione",
  veryLate: "Mocno opóźnione",
};

export const DELAY_RANGE: Record<DelayClass, string> = {
  early: "ponad 1 min wcześniej",
  onTime: "od −1 do +3 min",
  late: "od +3 do +10 min",
  veryLate: "ponad +10 min",
};

/** Status text tokens (readable on every surface) for the same classes. */
export const DELAY_TEXT: Record<DelayClass, string> = {
  early: "text-early",
  onTime: "text-good",
  late: "text-late",
  veryLate: "text-danger",
};

/** One-series bars (magnitude) and their track. */
/** the full-width toggle under a list cut to its head ("Pokaż wcześniejsze kursy (12)") */
export const MORE_BUTTON =
  "mt-3 min-h-12 w-full rounded-[14px] border border-hairline bg-surface-2 text-center text-[13.5px] font-semibold text-primary transition-colors hover:bg-tint/5";

/* surfaces and text buttons the gallery and the statistics tab share */
export const LIST = "flex flex-col overflow-hidden rounded-2xl border border-hairline bg-surface";
export const PILL = "min-h-10 rounded-full bg-surface-3 px-4 text-[13px] font-semibold text-text hover:bg-tint/12";
/** 36 px tall, the hit area 40 px (the ::after) so a row of links keeps its rhythm */
export const LINK = "relative min-h-9 rounded-lg px-2 text-[13px] font-medium text-primary hover:bg-primary-dim after:absolute after:-inset-0.5 after:content-['']";

export const SERIES_FILL = "#7a6be8";
export const TRACK_FILL = "var(--color-surface-3)";
export const SURFACE = "var(--color-surface)";

/* ── formatting ──────────────────────────────────────────────────────────── */

const nf1 = new Intl.NumberFormat("pl-PL", { maximumFractionDigits: 1, minimumFractionDigits: 1 });
const nf0 = new Intl.NumberFormat("pl-PL", { maximumFractionDigits: 0 });

export function fmtInt(n: number): string {
  return nf0.format(n);
}

export function fmtKm(km: number): string {
  return `${km >= 100 ? nf0.format(km) : nf1.format(km)} km`;
}

/** "+1,5 min" / "−0,5 min" / "0 min": one decimal for aggregates (median, mean). */
export function fmtDelayMin(sec: number): string {
  const m = Math.round((sec / 60) * 10) / 10;
  if (m === 0) return "0 min";
  return `${m > 0 ? "+" : "−"}${nf1.format(Math.abs(m))} min`;
}

/** One course's / vehicle's delay: whole minutes, "o czasie" inside ±30 s. */
export function fmtDelay(sec: number): string {
  const m = Math.sign(sec) * Math.round(Math.abs(sec) / 60);
  if (m === 0) return "o czasie";
  return `${m > 0 ? "+" : "−"}${Math.abs(m)} min`;
}

const warsawHHMM = new Intl.DateTimeFormat("pl-PL", { timeZone: "Europe/Warsaw", hour: "2-digit", minute: "2-digit" });
const warsawHHMMSS = new Intl.DateTimeFormat("pl-PL", {
  timeZone: "Europe/Warsaw",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
});

/** Epoch seconds as agency wall-clock "HH:MM". */
export function clockFromEpoch(sec: number, withSeconds = false): string {
  return (withSeconds ? warsawHHMMSS : warsawHHMM).format(new Date(sec * 1000));
}

/** Agency seconds since midnight as "HH:MM" (wraps past midnight). */
export function clockFromSecs(secs: number): string {
  const s = ((Math.round(secs) % 86400) + 86400) % 86400;
  return `${String(Math.floor(s / 3600)).padStart(2, "0")}:${String(Math.floor((s % 3600) / 60)).padStart(2, "0")}`;
}

/** "przed chwilą" / "5 min temu" / "o 14:05" (older than an hour). */
export function fmtAgo(epochSec: number, nowEpoch: number): string {
  const d = Math.max(0, nowEpoch - epochSec);
  if (d < 90) return "przed chwilą";
  if (d < 3600) return `${Math.round(d / 60)} min temu`;
  return `o ${clockFromEpoch(epochSec)}`;
}

export function pluralPl(n: number, one: string, few: string, many: string): string {
  if (n === 1) return one;
  const d = n % 10;
  const h = n % 100;
  return d >= 2 && d <= 4 && (h < 12 || h > 14) ? few : many;
}

/* a zbiorkom city has no static fleet list: its totalFleet counts the vehicles seen since the day's rollover */

/** "152 pojazdy MZK", "838 pojazdów GZM widzianych dziś" */
export function fleetCount(city: FleetCity, n: number): string {
  const seen = city !== "bb" ? ` ${pluralPl(n, "widziany", "widziane", "widzianych")} dziś` : "";
  const [one, few, many] = isRailFleet(city) ? ["pociąg", "pociągi", "pociągów"] : ["pojazd", "pojazdy", "pojazdów"];
  return `${fmtInt(n)} ${pluralPl(n, one, few, many)} ${FLEET_CITY[city].short}${seen}`;
}

/** the genitive after "z": "151 pojazdów", "838 pojazdów widzianych dziś" */
export function fleetOf(city: FleetCity, n: number): string {
  const one = n === 1;
  const seen = city !== "bb" ? (one ? " widzianego dziś" : " widzianych dziś") : "";
  const noun = isRailFleet(city) ? (one ? "pociągu" : "pociągów") : one ? "pojazdu" : "pojazdów";
  return `${fmtInt(n)} ${noun}${seen}`;
}

export const FUEL_LABEL: Record<FleetFuelType, string> = {
  diesel: "Diesel",
  electric: "Elektryczny",
  hydrogen: "Wodorowy",
  hybrid: "Hybrydowy",
  cng: "CNG (gaz)",
};

export const FUEL_LABEL_PLURAL: Record<FleetFuelType, string> = {
  diesel: "Diesel",
  electric: "Elektryczne",
  hydrogen: "Wodorowe",
  hybrid: "Hybrydowe",
  cng: "CNG (gaz)",
};

/** the whole class (filters, charts); one vehicle or model: `lengthLabel` */
export const LENGTH_LABEL: Record<FleetLengthCategory, string> = {
  MINI: "Mini (do 9 m)",
  MIDI: "Midi (ok. 10 m)",
  MAXI: "Maxi (12–15 m)",
  MEGA: "Przegubowy (18 m)",
};

export const LENGTH_LABEL_PLURAL: Record<FleetLengthCategory, string> = {
  MINI: "Mini (do 9 m)",
  MIDI: "Midi (ok. 10 m)",
  MAXI: "Maxi (12–15 m)",
  MEGA: "Przegubowe (18 m)",
};

/** the length of one model: MAXI holds both the 12 m buses and the 15 m ones ("Solaris Urbino 15") */
export function lengthLabel(length: FleetLengthCategory, model: string): string {
  return length === "MAXI" ? `Maxi (${/\b15\b/.test(model) ? 15 : 12} m)` : LENGTH_LABEL[length];
}

/** "EN57AKŚ-224" as series "EN57AKŚ" and unit "224" (split at the last "-"); no "-": the whole label as the unit */
export function splitRailLabel(label: string): { series: string | null; unit: string } {
  const i = label.lastIndexOf("-");
  return i > 0 && i < label.length - 1 ? { series: label.slice(0, i), unit: label.slice(i + 1) } : { series: null, unit: label };
}

/** rail tech (the server's lib/rail-models.json, unimaps-backend): the traction code spelled out, the length and speed in Polish number format */
export const TRACTION_LABEL = { EZT: "elektryczny zespół trakcyjny", SZT: "spalinowy zespół trakcyjny" } as const;

const nf2 = new Intl.NumberFormat("pl-PL", { maximumFractionDigits: 2 });

/** "64,97 m" */
export const fmtMetres = (m: number): string => `${nf2.format(m)} m`;

/** "3 człony" */
export const fmtCars = (n: number): string => `${n} ${pluralPl(n, "człon", "człony", "członów")}`;

export function featureList(f: VehicleFeatures): string[] {
  const out: string[] = [];
  if (f.lowFloor) out.push("Niskopodłogowy");
  if (f.airCondition) out.push("Klimatyzowany");
  if (f.ticketMachine) out.push("Biletomat");
  if (f.ecoVehicle) out.push("Ekologiczny");
  return out;
}

const dayFmt = new Intl.DateTimeFormat("pl-PL", { timeZone: "UTC", weekday: "short", day: "2-digit", month: "2-digit" });

/** "pon., 03.11" for a Warsaw date "2026-11-03". */
export function fmtDay(date: string): string {
  const d = new Date(`${date}T12:00:00Z`);
  return Number.isNaN(d.getTime()) ? date : dayFmt.format(d);
}
