/**
 * The city a page load shows: one of PAGE_CITIES ("bb", Bielsko-Biała, KB + MZK; "gzm", Metropolia GZM; the
 * zbiorkom region "rybnik"). Fixed for the whole page life: switching city is a full navigation, so module
 * state keyed at load is safe. BB is the default everywhere: its fetch URLs, storage keys and links carry no
 * city marker; every other city adds `city=<slug>` and suffixes its storage keys with `:<slug>`.
 */

import { haversineMeters } from "@/lib/client/geo";
import {
  isZbSlug,
  ZB_CITIES,
  ZB_SLUGS,
  zbCityOf,
  type ZbCity,
  type ZbSlug,
} from "@/lib/shared/cities";

export type City = "bb" | ZbSlug;

export interface CityConfig {
  name: string;
  /** the operator line under the city name in the city chooser */
  agency: string;
  center: [number, number];
  zoom: number;
  /** the operator's mark in the city chooser (a logo under /logos/ sits on a white tile); null = monogram */
  logo: string | null;
  /** a zbiorkom city's operator colour (vehicle pills, stops, line badges); null = BB, which colours by operator */
  color: string | null;
  /** lines drawn in their own colour (Warsaw's metro) */
  lineColors?: Readonly<Record<string, string>>;
  vehiclesRefreshMs: number;
  /** extra data credit, plain text (no markup): rendered in the menu and in the Leaflet attribution */
  attribution: string | null;
  /** a rail operator's network (Koleje Śląskie), not a city: never a page of its own, drawn over every city's map
   *  (lib/client/railOverlay.ts), stations instead of poles */
  rail?: boolean;
  /** the "Utrudnienia" sheet's source line: the server scrapes this city's news (cities.json `news`) */
  news?: string;
}

/* operator marks in public/logos (sources and licences: docs/LOGO_SOURCES.md); the rest get a monogram */
const LOGO_SVG = new Set(["elk", "krasnik", "opole", "poznan", "przemysl", "rybnik", "szczecin", "warsaw", "zielonaGora"]);
const LOGO_PNG = new Set([
  "bialystok", "boleslawiec", "chelm", "cieszyn", "czestochowa", "elblag", "gorzow", "kalisz", "kielce",
  "kolobrzeg", "konin", "koszalin", "krakow", "kutno", "legnica", "leszno", "lodz", "mielec", "olsztyn",
  "ostroleka", "ostrowiecSwietokrzyski", "oswiecim", "pila", "piotrkowTrybunalski", "plock", "radom",
  "rzeszow", "siedlce", "skarzyskoKamienna", "slupsk", "stalowaWola", "swinoujscie", "tarnow", "tomaszowMazowiecki",
  "torun", "tricity", "wroclaw", "zywiec",
]);

function zbConfig(slug: ZbSlug): CityConfig {
  const c: ZbCity = ZB_CITIES[slug];
  return {
    name: c.name,
    agency: c.agency,
    center: c.center,
    zoom: c.zoom,
    logo: LOGO_SVG.has(slug) ? `/logos/${slug}.svg` : LOGO_PNG.has(slug) ? `/logos/${slug}.png` : null,
    color: c.color ?? "#475569",
    lineColors: c.lineColors,
    // zbiorkom publishes positions on a 10 s grid and the server polls it only while a page asks
    vehiclesRefreshMs: 10_000,
    attribution: c.agency,
    rail: c.rail,
    news: c.news,
  };
}

export const CITY: Record<City, CityConfig> = {
  bb: {
    name: "Bielsko-Biała",
    agency: "Komunikacja Beskidzka i MZK Bielsko-Biała",
    center: [49.822, 19.046],
    zoom: 11,
    logo: "/brand.svg",
    color: null,
    vehiclesRefreshMs: 4000,
    // the MZK timetable: the city's open GTFS feed
    attribution: "MZD w Bielsku-Białej (CC BY 4.0)",
  },
  ...(Object.fromEntries(ZB_SLUGS.map((s) => [s, zbConfig(s)])) as Record<
    ZbSlug,
    CityConfig
  >),
  gzm: {
    name: "Metropolia GZM",
    agency: "Autobusy, tramwaje i trolejbusy ZTM",
    center: [50.2615, 19.0273],
    zoom: 11,
    logo: "/gzm-logo.svg",
    color: ZB_CITIES.gzm.color ?? null,
    // the server's SDIP overlay moves a vehicle every ~5 s (p50); it polls SDIP only while this is requested
    vehiclesRefreshMs: 5000,
    attribution: "ZTM / Metropolia GZM (CC BY)",
    news: ZB_CITIES.gzm.news,
  },
};

/** The cities a page can show, in picker order: the one switch, a slug added here brings a hidden city back (the
 *  server serves every registry city). Never a rail network: it is drawn over every page instead. */
export const PAGE_CITIES: readonly City[] = ["bb", "gzm", "rybnik"];
export const isPageCity = (v: unknown): v is City => (PAGE_CITIES as readonly unknown[]).includes(v);

/** The networks one connection search covers: a journey from any of their pages may ride all three. */
export const REGION: readonly City[] = ["bb", "gzm", "ks"];
export const inRegion = (c: City): boolean => REGION.includes(c);

/** Shown instead of a generic error while the server answers 503 "Data is loading" (a city's feed still loading). */
export const GZM_LOADING =
  "Dane miasta jeszcze się wczytują, spróbuj za chwilę.";

const KEY = "kb:city";
const APP_PARAMS = ["stop", "exec", "trip", "lines", "map"] as const;

export function isCity(v: unknown): v is City {
  return v === "bb" || isZbSlug(v);
}

/* the page's city for code outside React (the imperative Leaflet icon factory): set once before MapApp mounts */
let pageCity: City = "bb";
export function setPageCity(c: City): void {
  pageCity = c;
  // stop markers draw in var(--color-gzm), the colour of every zbiorkom city's dialect: this city's own
  const color = CITY[c].color;
  if (color) document.documentElement.style.setProperty("--color-gzm", color);
}
export const getPageCity = (): City => pageCity;

/* shortcut: a city's reach is guessed from its default zoom (a wider first view = a wider network: 13 = 7.5 km,
   11 = 30 km, at most 40); read the feeds' stop extents instead once the client has them */
const reachM = (c: City): number => Math.min(40_000, 15_000 * 2 ** (12 - CITY[c].zoom));
const reachRatio = (lat: number, lon: number, c: City): number =>
  haversineMeters(lat, lon, CITY[c].center[0], CITY[c].center[1]) / reachM(c);

/** The page city a position lies in: the nearest centre measured in the city's own reach, null when none reaches it. */
export function cityAt(lat: number, lon: number): City | null {
  let best: City | null = null;
  let bestRatio = 1;
  for (const c of PAGE_CITIES) {
    const r = reachRatio(lat, lon, c);
    if (r <= bestRatio) [best, bestRatio] = [c, r];
  }
  return best;
}

/** The city to offer a rider at this position instead of `current`; none while they are within `current`'s reach
 *  (in Żywiec with Bielsko-Biała open nothing is offered: Komunikacja Beskidzka runs there too). */
export function cityToOffer(lat: number, lon: number, current: City): City | null {
  if (reachRatio(lat, lon, current) <= 1) return null;
  return cityAt(lat, lon);
}

/* a declined offer is remembered as "<page city>><offered city>": the same pair is never offered again */
const OFFER_KEY = "kb:cityOfferOff";
export function offerDeclined(current: City, offered: City): boolean {
  try {
    return window.localStorage.getItem(OFFER_KEY) === `${current}>${offered}`;
  } catch {
    return false;
  }
}
export function declineOffer(current: City, offered: City): void {
  try {
    window.localStorage.setItem(OFFER_KEY, `${current}>${offered}`);
  } catch {
    /* storage blocked: the offer shows again on the next load */
  }
}

/** A storage key of the city: BB keeps the bare key, every other city suffixes its slug. */
export const cityKey = (base: string, city: City): string =>
  city === "bb" ? base : `${base}:${city}`;

/** The city of an id from any id space: a zbiorkom id carries its "<slug>:" prefix, all others are BB. */
export function cityOfId(id: string | number | null | undefined): City {
  return zbCityOf(id) ?? "bb";
}

/** A registry city that is no page and no rail network: the server still serves it, the frontend never shows it. */
const isHidden = (v: unknown): boolean => isCity(v) && !PAGE_CITIES.includes(v) && !CITY[v].rail;

/** Whether a URL names a hidden city, by ?city= or a stop/exec/trip id prefix: its link must not reach the map. */
export function namesHiddenCity(search: string): boolean {
  const p = new URLSearchParams(search);
  return isHidden(p.get("city")) || ["stop", "exec", "trip"].some((k) => isHidden(cityOfId(p.get(k))));
}

/** The search without a hidden city's link (its city and every app param), other params kept; unchanged otherwise. */
export function dropHiddenLink(search: string): string {
  if (!namesHiddenCity(search)) return search;
  const p = new URLSearchParams(search);
  for (const k of ["city", ...APP_PARAMS]) p.delete(k);
  const rest = p.toString();
  return rest ? `?${rest}` : "";
}

/**
 * Which city a page load shows. The URL decides first: ?city=<slug> or a prefixed stop/exec/trip id names
 * that city, any other app param (an old BB deep link) means BB. Without either, the stored choice; null
 * when there is none (show the picker). A rail network (?city=ks, a ks: id, a stored "ks") is no page: it
 * is drawn over every map, so it opens on the stored city, else GZM (the network centres on Katowice).
 * A URL naming a hidden city (namesHiddenCity) opens the stored page city, else the picker, never BB, whatever else
 * it names: MapShell drops its link (dropHiddenLink), so neither a page city nor a rail id of it is opened.
 */
export function resolveCity(search: string, stored: string | null): City | null {
  if (namesHiddenCity(search)) return isPageCity(stored) ? stored : null;
  const p = new URLSearchParams(search);
  const c = p.get("city");
  if (isPageCity(c)) return c;
  // no hidden city is named (checked above), so a registry city left here, by ?city= or an id, is a rail network
  let rail = isCity(c);
  for (const k of ["stop", "exec", "trip"]) {
    const id = cityOfId(p.get(k));
    if (id === "bb") continue;
    if (!CITY[id].rail) return id;
    rail = true;
  }
  if (rail) return isPageCity(stored) ? stored : "gzm";
  if (APP_PARAMS.some((k) => p.has(k))) return "bb";
  // a stored "ks" (saved while it was a page) is no page city: GZM, but only after a BB deep link had its say;
  // a stored hidden city shows the picker, whose choice overwrites it
  return isPageCity(stored) ? stored : isCity(stored) && CITY[stored].rail ? "gzm" : null;
}

/** A "?..." search string with the city marker; BB is returned unchanged. */
export function withCity(search: string, city: City): string {
  if (city === "bb") return search;
  const p = new URLSearchParams(search);
  p.set("city", city);
  return `?${p.toString()}`;
}

/** An API path for the city; BB is returned unchanged. */
export function cityUrl(path: string, city: City): string {
  if (city === "bb") return path;
  return `${path}${path.includes("?") ? "&" : "?"}city=${city}`;
}

export function loadCity(): City | null {
  try {
    const v = window.localStorage.getItem(KEY);
    return isCity(v) ? v : null;
  } catch {
    return null;
  }
}

export function saveCity(city: City): void {
  try {
    window.localStorage.setItem(KEY, city);
  } catch {
    /* storage blocked: the picker shows again next time */
  }
}

/* a full navigation: every store, poll and cache of the page is keyed to one city */
export function switchCity(next: City): void {
  saveCity(next);
  window.location.assign(next === "bb" ? "/" : `/?city=${next}`);
}
