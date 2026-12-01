/**
 * Vehicle data from mytabor.pl for the Rybnik i Jastrzębie-Zdrój fleet cards, and the organiser of
 * every line. rozklad.mytabor.pl's own frontend reads one public list of every vehicle it tracks
 * (`/api/vehicleslist`) and one of every line (`/api/routes`); `npm run build:mytabor` fetches them
 * into lib/mytabor.json through `mytaborIndex` and into lib/shared/mytabor-lines.json through
 * `lineOrganisers` below. backend/src/mytabor.rs looks the vehicles up, both sides read the lines
 * (backend/src/shared/cities.rs `line_agency`, lib/shared/cities.ts `lineAgency`).
 */

/** the card's source credit, as backend/src/mytabor.rs sets `tech.page` */
export const MYTABOR_PAGE = "https://rozklad.mytabor.pl/";
export const MYTABOR_LIST_URL = `${MYTABOR_PAGE}api/vehicleslist`;
export const MYTABOR_ROUTES_URL = `${MYTABOR_PAGE}api/routes`;

/** one item of /api/vehicleslist as far as the index reads it; any field may be null */
export interface MytaborItem {
  fleetNumber: string | null;
  feedId: string | null;
  operator: string | null;
  productionYear: number | null;
  model: string | null;
  airConditioning: boolean | null;
}

export interface MytaborVehicle {
  model?: string;
  year?: number;
  ac?: boolean;
  /** the company running the vehicle */
  carrier?: string;
  /** the organiser owning it (a cities.json `rybnik.agencies` key): the card's `company` */
  org?: string;
}

/** one item of /api/routes as far as the line map reads it */
export interface MytaborRoute {
  feedId: string | null;
  routeShortName: string | null;
  routeCompany: string | null;
}

/**
 * mytabor feed -> the zbiorkom side tail of the rybnik city (`<route type>_` dropped) and the
 * organiser owning the vehicles: KM Rybnik is the default agency, MZK Jastrzębie-Zdrój's agency
 * `JASTRZEBIE` runs both the MZK and the Żory BKM vehicles (their numbers do not collide; KMR's and
 * BKM's do, so BKM never maps to the default).
 */
const FEEDS = new Map<string, { prefix: string; rank: number; org: string }>([
  ["KMR", { prefix: "rybnik:", rank: 0, org: "default" }],
  ["MZK", { prefix: "rybnik:JASTRZEBIE_", rank: 0, org: "JASTRZEBIE" }],
  ["BKM", { prefix: "rybnik:JASTRZEBIE_", rank: 1, org: "BKM" }],
]);

/** mytabor's `routeCompany` -> the rybnik organiser (cities.json `rybnik.agencies` key) */
const ORGANISERS: Record<string, string> = {
  "Komunikacja Miejska Rybnik": "default",
  "MZK Jastrzębie-Zdrój": "JASTRZEBIE",
  "BKM Żory": "BKM",
  "Komunikacja gminna - Pawłowice": "PAWLOWICE",
  "Komunikacja gminna - Świerklany": "SWIERKLANY",
};

/**
 * zbiorkom agency of the rybnik feed -> the mytabor feeds its lines are in, the deciding one first:
 * short names repeat across mytabor's feeds ("10" is KMR's and Racibórz's), so only these are read,
 * and J-1 / S-1 are in MZK's feed as MZK lines and in Świerklany's as the gmina's own (the gmina wins).
 */
const LINE_FEEDS: Record<string, string[]> = {
  default: ["KMR"],
  JASTRZEBIE: ["SWIERKLANY", "BKM", "MZK"],
};

const text = (s: unknown): string | undefined => (typeof s === "string" && s.trim() ? s.trim() : undefined);

/** Fails on an answer that is not the list it used to be, so a changed API never writes an empty index. */
export function checkList(body: unknown): MytaborItem[] {
  if (!Array.isArray(body)) throw new Error("vehicleslist: not an array");
  const items = body as MytaborItem[];
  const strOrNull = (s: unknown) => s === null || typeof s === "string";
  if (!items.every((i) => i && typeof i === "object" && strOrNull(i.fleetNumber) && strOrNull(i.feedId))) {
    throw new Error("vehicleslist: an item without fleetNumber/feedId");
  }
  return items;
}

/**
 * Index key -> vehicle, keys sorted; a vehicle with neither model, year nor carrier is left out, but still
 * holds its number against a lower-ranked feed: zbiorkom's JASTRZEBIE vehicles are MZK's feed, so a shared
 * number is MZK's bus and BKM's data on it would be another vehicle's.
 */
export function mytaborIndex(items: MytaborItem[]): Record<string, MytaborVehicle> {
  const best = new Map<string, { rank: number; v: MytaborVehicle }>();
  for (const i of items) {
    const feed = FEEDS.get(i.feedId ?? "");
    const num = text(i.fleetNumber);
    if (!feed || !num) continue;
    const v: MytaborVehicle = {};
    const model = text(i.model);
    if (model) v.model = model;
    if (Number.isInteger(i.productionYear)) v.year = i.productionYear as number;
    if (typeof i.airConditioning === "boolean") v.ac = i.airConditioning;
    const carrier = text(i.operator);
    if (carrier) v.carrier = carrier;
    v.org = feed.org;
    const key = feed.prefix + num;
    const had = best.get(key);
    if (!had || feed.rank < had.rank) best.set(key, { rank: feed.rank, v });
  }
  const keys = [...best].flatMap(([k, { v }]) => (v.model || v.year || v.carrier ? [k] : [])).sort();
  return Object.fromEntries(keys.map((k) => [k, best.get(k)!.v]));
}

/** lib/mytabor.json: one vehicle per line, keys sorted, so a rerun diffs vehicle by vehicle. */
export function mytaborJson(index: Record<string, MytaborVehicle>): string {
  const row = (v: MytaborVehicle) => JSON.stringify({ ac: v.ac, carrier: v.carrier, model: v.model, org: v.org, year: v.year });
  const keys = Object.keys(index);
  return `{"vehicles":{\n${keys.map((k) => `${JSON.stringify(k)}:${row(index[k])}`).join(",\n")}\n}}\n`;
}

/** Fails on an answer that is not the route list it used to be. */
export function checkRoutes(body: unknown): MytaborRoute[] {
  if (!Array.isArray(body)) throw new Error("routes: not an array");
  const items = body as MytaborRoute[];
  if (!items.every((i) => i && typeof i === "object" && typeof i.feedId === "string" && typeof i.routeShortName === "string")) {
    throw new Error("routes: an item without feedId/routeShortName");
  }
  return items;
}

/**
 * `rybnik:<zbiorkom agency>:<line>` -> its organiser, only where that is not the agency itself (an absent
 * line is the agency's own), keys sorted. A company of a read feed that `ORGANISERS` does not know, or two
 * companies for one line of one feed, throw: a new organiser needs its cities.json entry (name, colour, logo).
 */
export function lineOrganisers(routes: MytaborRoute[]): Record<string, string> {
  const out = new Map<string, string>();
  for (const [agency, feeds] of Object.entries(LINE_FEEDS)) {
    const lines = new Map<string, string>();
    for (const feed of feeds) {
      const own = new Map<string, string>();
      for (const r of routes) {
        const line = text(r.routeShortName);
        if (r.feedId !== feed || !line) continue;
        const company = text(r.routeCompany) ?? "";
        const org = Object.hasOwn(ORGANISERS, company) ? ORGANISERS[company] : undefined;
        if (!org) throw new Error(`routes: ${feed} ${line}: unknown company "${company}"`);
        if ((own.get(line) ?? org) !== org) throw new Error(`routes: ${feed} ${line}: two companies`);
        own.set(line, org);
      }
      for (const [line, org] of own) if (!lines.has(line)) lines.set(line, org);
    }
    for (const [line, org] of lines) if (org !== agency) out.set(`rybnik:${agency}:${line}`, org);
  }
  const keys = [...out.keys()].sort();
  return Object.fromEntries(keys.map((k) => [k, out.get(k)!]));
}

/** lib/shared/mytabor-lines.json: one line per entry, keys sorted. */
export function lineOrganisersJson(map: Record<string, string>): string {
  return `{\n${Object.entries(map).map(([k, v]) => `${JSON.stringify(k)}:${JSON.stringify(v)}`).join(",\n")}\n}\n`;
}
