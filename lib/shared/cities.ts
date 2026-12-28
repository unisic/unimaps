/**
 * Cities served from zbiorkom.live's open api6 (merged GTFS + live positions), keyed by their zbiorkom
 * slug. The slug is the `?city=` value, the id prefix (`krakow:<stop_id>`, `krakow:<type>_<vehicle>`)
 * and the storage-key suffix. Shared by the server and the client: no Node imports.
 * "gzm" is the first and fullest of them (SDIP overlay, fleet history, news); the rest get the
 * feed and the positions only, loaded on first request (backend/src/gzm_feed.rs).
 */
import data from "./cities.json" with { type: "json" };
import lineOrgs from "./mytabor-lines.json" with { type: "json" };

/** One operator of a merged city: its label, its accent (the `color` rule) and its pill mark (a black silhouette
 *  under public/ that the pill draws white, like mzk-logo.svg). */
export interface ZbAgency {
  name: string;
  color: string;
  logo: string;
  /** a zbiorkom agency with its own feed and vehicles; the others only organise some of their lines */
  feed?: boolean;
}

export interface ZbCity {
  name: string;
  /** operator / organiser: the data credit and the stop and trip labels */
  agency: string;
  center: [number, number];
  zoom: number;
  /** vehicle pills, stops and line badges: the main colour of the operator's logo (public/logos), darkened to
   *  4.5:1 under white text; absent (no logo, or a grey one) = slate */
  color?: string;
  /** lines in their own colour instead of `color` (the feed's route_color, same 4.5:1 rule) */
  lineColors?: Readonly<Record<string, string>>;
  /** the zbiorkom source when it is not `<slug>/default`: the api6 city id and the agency inside it */
  zb?: { city: string; agency: string };
  /** a rail operator's network, not a city: never chosen by location, a station's platforms are one stop */
  rail?: boolean;
  /** several operators in one feed, the city's own ("default") first: the zbiorkom agencies (`feed`) and the
   *  organisers of some of their lines (lib/shared/mytabor-lines.json) */
  agencies?: Readonly<Record<string, ZbAgency>>;
  /** the server runs a fleet tracker (/api/fleet*, the /brygady page) for this city */
  fleet?: true;
  /** the server scrapes this city's news pages (/api/announcements, "Utrudnienia"): the sheet's source line */
  news?: string;
}

/** The data lives in cities.json: the Rust backend (backend/src/shared/cities.rs) reads the same file. A JSON
 *  import widens `center` to number[]; test/zb-cities.test.ts pins the shape. */
export const ZB_CITIES: Readonly<Record<ZbSlug, ZbCity>> = data as unknown as Record<ZbSlug, ZbCity>;

export type ZbSlug = keyof typeof data;

export const ZB_SLUGS = Object.keys(ZB_CITIES) as ZbSlug[];

/** the slugs with `"fleet": true` (the JSON import widens it to boolean) */
export type FleetSlug = { [K in ZbSlug]: (typeof data)[K] extends { fleet: boolean } ? K : never }[ZbSlug];

export const FLEET_SLUGS = ZB_SLUGS.filter((s) => ZB_CITIES[s].fleet) as FleetSlug[];

export function isZbSlug(v: unknown): v is ZbSlug {
  return typeof v === "string" && Object.hasOwn(ZB_CITIES, v);
}

/** The zbiorkom city of a prefixed id ("krakow:1234", "gzm:283_4285"); null for a BB id (kb:, mzk:, plain). */
export function zbCityOf(id: unknown): ZbSlug | null {
  if (typeof id !== "string") return null;
  const i = id.indexOf(":");
  const p = i < 0 ? "" : id.slice(0, i);
  return isZbSlug(p) ? p : null;
}

/** An operator beside KB and MZK on Bielsko-Biała's map, by the wire's `agency`: the Szczyrk Skibus rides in KB's
 *  dialect (`operator: "KB"`, ids `ski:…`), as it runs on KB's platform and calls at KB's poles. */
export const BB_AGENCIES: Readonly<Record<"SKIBUS", ZbAgency>> = {
  SKIBUS: { name: "Skibus Szczyrk", color: "#0e7490", logo: "/skibus-logo.svg" },
};

const firstAgencyKey = new Map<string, string>();
const firstAgencyStyle = new Map<string, ZbAgency>();
for (const slug of ZB_SLUGS) {
  const all = ZB_CITIES[slug].agencies;
  if (!all) continue;
  const k = Object.keys(all)[0];
  if (k) {
    firstAgencyKey.set(slug, k);
    firstAgencyStyle.set(slug, all[k]);
  }
}

/** The operator of a merged city's vehicle, stop, line, trip or leg by the wire's `agency` (absent = the city's own,
 *  the first key); null for a city without `agencies` or an agency it does not list. "bb": `BB_AGENCIES`, absent =
 *  null (KB or MZK, which `operator` names). */
export function agencyStyle(city: string, agency?: string | null): ZbAgency | null {
  if (city === "bb") return agency != null && Object.hasOwn(BB_AGENCIES, agency) ? BB_AGENCIES[agency as "SKIBUS"] : null;
  const all = isZbSlug(city) ? ZB_CITIES[city].agencies : undefined;
  if (!all) return null;
  if (agency == null) return firstAgencyStyle.get(city) ?? null;
  return Object.hasOwn(all, agency) ? all[agency] : null;
}

/** Another operator's vehicle mixed into a city's feed (Warsaw: "OTWOCK"), whose line numbers are its own; a merged
 *  city's listed agencies are the city's lines. */
export const isForeignAgency = (city: string, agency?: string | null): boolean =>
  agency != null && agencyStyle(city, agency) == null;

/** A merged city's agency id of a fleet vehicle's company (the fleet API names it, `city_company` on the server). */
export function agencyOfCompany(city: string, company?: string | null): string | undefined {
  const all = isZbSlug(city) ? ZB_CITIES[city].agencies : undefined;
  return all && company ? Object.keys(all).find((k) => all[k].name === company) : undefined;
}

/** The organiser of line `line` of a merged city's zbiorkom agency `agency` (absent = the city's own): its
 *  lib/shared/mytabor-lines.json entry, else the agency. A live vehicle's `agency` is its zbiorkom agency, so its
 *  pill takes this; the server tags lines, trips, stops and rows with the organiser already. */
export function lineAgency(city: string, agency?: string | null, line?: string | null): string | undefined {
  const all = isZbSlug(city) ? ZB_CITIES[city].agencies : undefined;
  if (!all || !line) return agency ?? undefined;
  const key = `${city}:${agency ?? firstAgencyKey.get(city)}:${line}`;
  return (Object.hasOwn(lineOrgs, key) ? (lineOrgs as Record<string, string>)[key] : undefined) ?? agency ?? undefined;
}

/** The zbiorkom agency of a merged city's fleet side (`zb_key`: "3_JASTRZEBIE_12"); undefined for the city's own. */
export function sideAgency(city: string, side: string): string | undefined {
  const all = isZbSlug(city) ? ZB_CITIES[city].agencies : undefined;
  const rest = side.slice(side.indexOf("_") + 1);
  return all && Object.keys(all).slice(1).find((k) => all[k].feed && rest.startsWith(`${k}_`));
}
