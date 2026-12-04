import type { ArchiveCity } from "@/lib/client/archive";
import { CITY } from "@/lib/client/city";
import type { FleetCity } from "@/lib/client/fleet";
import type { ReplayDelayClass } from "@/lib/shared/archive";

import { clockFromSecs, FLEET_CITY, pluralPl } from "../brygady/common";

export type ArchiveTab = "przeglad" | "wozy" | "przejazdy" | "mapa";

export const TABS: { key: ArchiveTab; label: string }[] = [
  { key: "przeglad", label: "Przegląd dnia" },
  { key: "wozy", label: "Wykaz wozów" },
  { key: "przejazdy", label: "Przejazdy" },
  { key: "mapa", label: "Mapa" },
];

/** A limited city (kb) has no vehicle list; its "Przejazdy" are the courses by line. */
export const LIMITED_TABS: { key: ArchiveTab; label: string }[] = [
  { key: "przeglad", label: "Przegląd dnia" },
  { key: "przejazdy", label: "Kursy" },
  { key: "mapa", label: "Mapa" },
];

export const isTab = (v: string | null): v is ArchiveTab => TABS.some((t) => t.key === v);

/** What the archive shows of a city: its name, the line colours' operator and network, the data credit. */
export interface ArchiveBrand {
  name: string;
  /** the city pill's label */
  pill: string;
  /** the city pill's label on a phone */
  short: string;
  operator: "KB" | "MZK" | "GZM";
  /** the network LineBadge and the map read */
  lineCity: FleetCity;
  attribution: string;
}

export function archiveBrand(city: ArchiveCity): ArchiveBrand {
  if (city === "kb") {
    return {
      name: "Komunikacja Beskidzka",
      pill: "KB Bielsko",
      short: "KB",
      operator: "KB",
      lineCity: "bb",
      attribution: "Komunikacja Beskidzka (KiedyPrzyjedzie)",
    };
  }
  const f = FLEET_CITY[city];
  return {
    name: f.name,
    pill: city === "bb" ? "MZK Bielsko" : CITY[city].name,
    short: city === "bb" ? "MZK" : f.tab,
    operator: f.operator,
    lineCity: city,
    attribution: city === "bb" ? "MZK Bielsko-Biała" : (CITY[city].attribution ?? f.name),
  };
}

/** The city pills, Bielsko-Biała's two operators first. */
export const ARCHIVE_CITIES: ArchiveCity[] = ["bb", "kb", ...(Object.keys(FLEET_CITY) as FleetCity[]).filter((c) => c !== "bb")];

/* the replay's dots on the dark basemap: green up to +5 min, yellow up to +20, orange beyond, grey unknown */
export const REPLAY_COLOR: Record<ReplayDelayClass, string> = {
  ok: "#4ade80",
  warn: "#facc15",
  late: "#fb923c",
  unknown: "#9691a6",
};

export const REPLAY_LABEL: Record<ReplayDelayClass, string> = {
  ok: "do +5 min",
  warn: "+5 do +20 min",
  late: "ponad +20 min",
  unknown: "brak danych",
};

/* tables */
export const TABLE = "w-full border-collapse text-[13px] tabular-nums";
export const TH =
  "sticky top-0 z-[1] border-b border-hairline bg-surface px-3 py-2 text-left text-[12px] font-semibold text-text-mute whitespace-nowrap";
export const TD = "border-b border-hairline px-3 py-2 align-middle text-text";
export const NUM = "text-right";

/** "1 h 05 min" / "42 min" */
export function fmtDuration(sec: number): string {
  const m = Math.max(0, Math.round(sec / 60));
  if (m < 60) return `${m} min`;
  return `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, "0")} min`;
}

/** a course's length in seconds, its end (left or planned) a day later when it ran past midnight */
export function courseDuration(c: { startSecs: number; endSecs: number; leftAtSecs?: number }): number {
  const end = c.leftAtSecs ?? c.endSecs;
  return end < c.startSecs ? end + 86400 - c.startSecs : end - c.startSecs;
}

/** "05:12–23:40" (a time past midnight keeps its clock) */
export const span = (a: number, b: number): string => `${clockFromSecs(a)}–${clockFromSecs(b)}`;

/** "czwartek, 3 grudnia 2026" for "2026-12-03" */
const LONG_DAY = new Intl.DateTimeFormat("pl-PL", { timeZone: "UTC", weekday: "long", day: "numeric", month: "long", year: "numeric" });
export function fmtLongDay(date: string): string {
  const d = new Date(`${date}T12:00:00Z`);
  return Number.isNaN(d.getTime()) ? date : LONG_DAY.format(d);
}

export const coursesWord = (n: number) => pluralPl(n, "kurs", "kursy", "kursów");
export const vehiclesWord = (n: number) => pluralPl(n, "wóz", "wozy", "wozów");

/** a vehicle's name: the printed label when the side key is not it */
export const vehicleName = (v: { sideNumber: string; label?: string }): string => v.label ?? v.sideNumber;

/** CSV of rows (Excel-friendly: semicolons, BOM) handed to the browser as a download. */
export function downloadCsv(name: string, header: string[], rows: (string | number)[][]): void {
  const cell = (v: string | number) => {
    const s = String(v);
    return /[";\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const text = "﻿" + [header, ...rows].map((r) => r.map(cell).join(";")).join("\r\n");
  const url = URL.createObjectURL(new Blob([text], { type: "text/csv;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
