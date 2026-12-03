/** Pure logic of the fleet gallery (FleetList.svelte): states, facets, model groups, side-number search. */
import { classifyDelay, compareLineNames, foldText, type FleetSummaryItem } from "@/lib/shared/fleet";

import { NO_COMPANY, yearBin, type FleetFilters, type StatusFilter } from "./fleetFilters";

export type VehicleState = "active" | "waiting" | "depot";

export function vehicleState(v: FleetSummaryItem): VehicleState {
  if (v.status !== "active") return "depot";
  return v.notStarted ? "waiting" : "active";
}

export function isLate(v: FleetSummaryItem): boolean {
  if (vehicleState(v) !== "active" || v.delaySec === undefined) return false;
  const c = classifyDelay(v.delaySec);
  return c === "late" || c === "veryLate";
}

/** drove today: a depot vehicle that came back, not one that stayed in all day */
export const droveToday = (v: FleetSummaryItem) => v.coursesCountToday > 0 || v.kmToday > 0;

/** the number painted on the vehicle (a GZM side number carries its company: "2_4293") */
export const labelOf = (v: FleetSummaryItem) => v.label ?? v.sideNumber;

/** MZK names a vehicle missing from its fleet table "MZK Bielsko-Biała #262" (backend/src/mzk_fleet.rs):
 *  that is no model, and one "model" per vehicle would make each of them a rare one. */
export const knownModels = (vehicles: FleetSummaryItem[]): FleetSummaryItem[] =>
  vehicles.map((v) => (v.model.endsWith(`#${v.sideNumber}`) ? { ...v, model: "" } : v));

/** GZM's only tram company: its models get the tram glyph in the model list */
export const TRAM_COMPANY = "Tramwaje Śląskie";

const PL_NUM = new Intl.Collator("pl", { numeric: true });
const PL_TEXT = new Intl.Collator("pl");

export const bySide = (a: FleetSummaryItem, b: FleetSummaryItem) =>
  PL_NUM.compare(labelOf(a), labelOf(b)) || (a.sideNumber < b.sideNumber ? -1 : a.sideNumber > b.sideNumber ? 1 : 0);

export const byLine = (a: FleetSummaryItem, b: FleetSummaryItem) => compareLineNames(a.lineName ?? "~", b.lineName ?? "~") || bySide(a, b);

const STATE_RANK = { active: 0, waiting: 1, depot: 2 } as const;

/** Minutes of the service day of an "HH:MM" start: 00:05 is after 23:55; no time sorts last.
 *  shortcut: a fixed 03:00 day boundary, so a 02:30 night run sorts after a 04:30 first run when both wait; upgrade to
 *  folding around "now" if night fleets show that. */
export function startKey(v: FleetSummaryItem): number {
  const m = /^(\d{1,2}):(\d{2})$/.exec(v.startTime ?? "");
  if (!m) return Infinity;
  const mins = Number(m[1]) * 60 + Number(m[2]);
  return mins < 3 * 60 ? mins + 24 * 60 : mins;
}

/** Shelf order: running (the most delayed first), waiting (the next departure first), depot (the last one in first). */
export function byShelf(a: FleetSummaryItem, b: FleetSummaryItem): number {
  const s = vehicleState(a);
  const rank = STATE_RANK[s] - STATE_RANK[vehicleState(b)];
  if (rank) return rank;
  if (s === "active") return (b.delaySec ?? -Infinity) - (a.delaySec ?? -Infinity) || bySide(a, b);
  if (s === "waiting") return startKey(a) - startKey(b) || bySide(a, b);
  return b.lastSeenAt - a.lastSeenAt || bySide(a, b);
}

/** "Rzadkie dziś w trasie": a running vehicle of a model with at most this many units in the list */
export const RARE_MAX = 3;

/** Whole list, not a filtered one: a model is rare in the fleet, not in a view. The model-less vehicles are no model. */
export function rareModels(vehicles: FleetSummaryItem[]): Set<string> {
  const n = new Map<string, number>();
  for (const v of vehicles) if (v.model) n.set(v.model, (n.get(v.model) ?? 0) + 1);
  return new Set([...n].filter(([, units]) => units <= RARE_MAX).map(([model]) => model));
}

export type Facet = "company" | "fuel" | "length" | "year";

/** A facet's value of a vehicle, as its option key (NO_COMPANY = no company, "none" = not in the data). */
export const FACET_KEY: Record<Facet, (v: FleetSummaryItem) => string> = {
  company: (v) => v.company || NO_COMPANY,
  fuel: (v) => v.fuelType ?? "none",
  length: (v) => v.lengthCategory ?? "none",
  year: (v) => String(yearBin(v.built)),
};

/** A running vehicle matches its current line; one off duty matches the lines it served today. */
function matchesLine(v: FleetSummaryItem, line: string): boolean {
  if (!line) return true;
  return v.status === "active" ? v.lineName === line : v.lines.includes(line);
}

/** Every filter but the status. `skip` leaves one facet out: the pool that facet's own options are counted in. */
export function passFacets(v: FleetSummaryItem, f: FleetFilters, skip?: Facet): boolean {
  return (
    (skip === "company" || !f.company || FACET_KEY.company(v) === f.company) &&
    (skip === "fuel" || f.fuel === "all" || FACET_KEY.fuel(v) === f.fuel) &&
    (skip === "length" || f.length === "all" || FACET_KEY.length(v) === f.length) &&
    (skip === "year" || f.year < 0 || yearBin(v.built) === f.year) &&
    matchesLine(v, f.line) &&
    (f.model === null || v.model === f.model)
  );
}

export function passStatus(v: FleetSummaryItem, status: StatusFilter, rare: Set<string>): boolean {
  if (status === "all") return true;
  if (status === "late") return isLate(v);
  if (status === "rare") return vehicleState(v) === "active" && rare.has(v.model);
  return vehicleState(v) === status;
}

export interface ModelGroup {
  /** "" = the vehicles without a model */
  model: string;
  vehicles: FleetSummaryItem[];
  active: number;
  waiting: number;
  depot: number;
  late: number;
  /** "2016-2025" from the vehicles' own years, else the fleet table's range */
  years: string;
  /** "mixed" = the model runs on more than one */
  fuel: FleetSummaryItem["fuelType"] | "mixed";
  length: FleetSummaryItem["lengthCategory"] | "mixed";
}

/** One group per model, the most numerous first, the model-less vehicles last. */
export function groupModels(list: FleetSummaryItem[]): ModelGroup[] {
  const by = new Map<string, FleetSummaryItem[]>();
  for (const v of list) {
    const g = by.get(v.model);
    if (g) g.push(v);
    else by.set(v.model, [v]);
  }
  const out: ModelGroup[] = [];
  for (const [model, vs] of by) {
    let lo = Infinity;
    let hi = -Infinity;
    let late = 0;
    const n = { active: 0, waiting: 0, depot: 0 };
    let fuel: FleetSummaryItem["fuelType"] | "mixed" = vs[0].fuelType;
    let length: FleetSummaryItem["lengthCategory"] | "mixed" = vs[0].lengthCategory;
    for (const v of vs) {
      if (v.built) {
        if (v.built < lo) lo = v.built;
        if (v.built > hi) hi = v.built;
      }
      n[vehicleState(v)]++;
      if (isLate(v)) late++;
      if (fuel !== "mixed" && v.fuelType !== fuel) fuel = "mixed";
      if (length !== "mixed" && v.lengthCategory !== length) length = "mixed";
    }
    out.push({
      model,
      vehicles: vs,
      ...n,
      late,
      years: lo > hi ? (vs[0].year ?? "") : lo === hi ? String(lo) : `${lo}-${hi}`,
      fuel,
      length,
    });
  }
  return out.sort(
    (a, b) => Number(!a.model) - Number(!b.model) || b.vehicles.length - a.vehicles.length || PL_TEXT.compare(a.model, b.model),
  );
}

/** Side-number search: the exact number, then one ending with the query, starting with it, containing it;
 *  shorter numbers first. `total` counts every match, `hits` holds the first `max`. */
export function rankHits(list: FleetSummaryItem[], query: string, max: number): { hits: FleetSummaryItem[]; total: number } {
  const q = foldText(query.trim().replace(/^#/, ""));
  if (!q) return { hits: [], total: 0 };
  const rank = (v: FleetSummaryItem) => {
    const l = foldText(labelOf(v));
    return l === q ? 0 : l.endsWith(q) ? 1 : l.startsWith(q) ? 2 : 3;
  };
  const all = list
    .filter((v) => foldText(labelOf(v)).includes(q))
    .sort((a, b) => rank(a) - rank(b) || labelOf(a).length - labelOf(b).length || bySide(a, b));
  return { hits: all.slice(0, max), total: all.length };
}
