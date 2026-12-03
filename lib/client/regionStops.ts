/**
 * Stops of the connection search: the page's own list plus, on a region page (lib/client/city.ts REGION), the
 * lists of the other networks, fetched when the dialog first opens and kept for the page's life (at most two
 * lists besides the page's; the GZM one is the big one, ~7350 stops). Suggestion ranking is pure.
 */
import { gzmStopKey } from "../shared/gzm-stop-key";
import { fetchJSON } from "./api";
import { cityUrl, REGION, type City } from "./city";
import { normalizeText } from "./format";
import type { Stop, StopsResponse } from "./types";

/** A stop as the search lists it: a GTFS network's poles ("Katowice Dworzec 01" .. "10") share one label. */
export interface StopEntry {
  s: Stop;
  city: City;
  label: string;
  /** normalized name and label, matched against the query */
  n: string;
  k: string;
}

export const stopLabelIn = (name: string, city: City): string => (city === "bb" ? name : gzmStopKey(name));

export const stopEntries = (stops: readonly Stop[], city: City): StopEntry[] =>
  stops.map((s) => {
    const label = stopLabelIn(s.name, city);
    return { s, city, label, n: normalizeText(s.name), k: normalizeText(label) };
  });

export interface StopSuggestion {
  s: Stop;
  city: City;
  label: string;
  fav: boolean;
  dist: number | null;
}

const MAX_SUGGESTIONS = 10;
/** slots the page's own stops keep when the other networks match too */
const OWN_SLOTS = 6;

/**
 * Stops matching the normalized query `q`, one per stop name and network (two networks' stops never merge):
 * the page's own first, then the others, each by match quality (exact, prefix, inside; a favourite half a step
 * up) and distance. The other networks get the slots the page's stops leave, at least MAX - OWN_SLOTS of them:
 * "dworzec" on the GZM page must still reach Bielsko-Biała's.
 */
export function suggestStops(
  entries: readonly StopEntry[],
  q: string,
  page: City,
  isFav: (s: Stop) => boolean,
  dist: (s: Stop) => number | null,
): StopSuggestion[] {
  const hits: { h: StopSuggestion; k: string; rank: number }[] = [];
  for (const { s, city, label, n, k } of entries) {
    let rank = -1;
    if (n === q || k === q) rank = 0;
    else if (n.startsWith(q)) rank = 1;
    else if (n.includes(q)) rank = 3;
    if (rank < 0) continue;
    const fav = isFav(s);
    hits.push({ h: { s, city, label, fav, dist: dist(s) }, k, rank: fav ? rank - 0.5 : rank });
  }
  hits.sort((a, b) => a.rank - b.rank || (a.h.dist ?? Infinity) - (b.h.dist ?? Infinity));

  const own: StopSuggestion[] = [];
  const other: StopSuggestion[] = [];
  const seen = new Set<string>();
  for (const { h, k } of hits) {
    const list = h.city === page ? own : other;
    if (list.length >= MAX_SUGGESTIONS) continue;
    const key = `${h.city}|${k}`;
    if (seen.has(key)) continue;
    seen.add(key);
    list.push(h);
  }
  const nOwn = Math.min(own.length, Math.max(OWN_SLOTS, MAX_SUGGESTIONS - other.length));
  return [...own.slice(0, nOwn), ...other.slice(0, MAX_SUGGESTIONS - nOwn)];
}

const lists = new Map<City, StopEntry[]>();
let loading: Promise<StopEntry[]> | null = null;

/** A network's complete list the page loaded anyway (the rail overlay's stations): the search reuses its Stop
 *  objects instead of fetching a copy. */
export function provideRegionStops(c: City, stops: readonly Stop[]): void {
  if (!stops.length) return;
  if (REGION.includes(c) && (lists.get(c)?.length !== stops.length || lists.get(c)?.[0]?.s !== stops[0])) {
    lists.set(c, stopEntries(stops, c));
  }
}

/** The other networks' stops loaded so far, in REGION order. */
export const regionStopsNow = (page: City): StopEntry[] =>
  REGION.flatMap((c) => (c === page ? [] : (lists.get(c) ?? [])));

/** Fetch the region lists still missing (one request each, shared by concurrent callers). A failed list is
 *  left out and asked for again by the next call; a partial one (an operator still loading) is used, not kept. */
export function loadRegionStops(page: City): Promise<StopEntry[]> {
  const missing = REGION.filter((c) => c !== page && !lists.has(c));
  if (!missing.length) return Promise.resolve(regionStopsNow(page));
  loading ??= Promise.all(
    missing.map(async (c): Promise<StopEntry[]> => {
      try {
        const body = await fetchJSON<StopsResponse>(cityUrl("/api/stops", c));
        const entries = stopEntries(body.stops, c);
        if (!body.partial) lists.set(c, entries);
        return body.partial ? entries : [];
      } catch {
        return [];
      }
    }),
  ).then((partial) => {
    loading = null;
    return [...regionStopsNow(page), ...partial.flat()];
  });
  return loading;
}
