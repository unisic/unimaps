/**
 * What the map search last opened (stops, lines, side numbers), per page city, newest first: a module-level
 * localStorage store like places.ts. Only ids are kept; TopBarSearch looks each one up in the live lists, so a row
 * never shows an old name. It never leaves the browser.
 */
import { external } from "@/lib/client/external";

import { cityKey, isCity, type City } from "@/lib/client/city";

/** `city`: the line's or vehicle's network, which for the rail overlay is not the page's */
export type RecentSearch =
  | { kind: "stop"; designator: string }
  | { kind: "line"; city: City; id: string }
  | { kind: "veh"; city: City; side: string };

const MAX_RECENT = 8;
const EMPTY: readonly RecentSearch[] = [];
const KEY = "kb:recentSearch";

function isRecent(v: unknown): v is RecentSearch {
  if (!v || typeof v !== "object") return false;
  const o = v as Record<string, unknown>;
  if (o.kind === "stop") return typeof o.designator === "string";
  if (typeof o.city !== "string" || !isCity(o.city)) return false;
  return o.kind === "line" ? typeof o.id === "string" : o.kind === "veh" && typeof o.side === "string";
}

function load(city: City): readonly RecentSearch[] {
  try {
    const parsed: unknown = JSON.parse(window.localStorage.getItem(cityKey(KEY, city)) ?? "null");
    return Array.isArray(parsed) ? parsed.filter(isRecent).slice(0, MAX_RECENT) : EMPTY;
  } catch {
    return EMPTY;
  }
}

/* each snapshot keeps its reference until a change */
const snapshots = new Map<City, readonly RecentSearch[]>();
const subs = new Set<() => void>();

function getSnapshot(city: City): readonly RecentSearch[] {
  let s = snapshots.get(city);
  if (!s) snapshots.set(city, (s = load(city)));
  return s;
}

function mutate(city: City, next: readonly RecentSearch[]): void {
  snapshots.set(city, next);
  try {
    if (next.length) window.localStorage.setItem(cityKey(KEY, city), JSON.stringify(next));
    else window.localStorage.removeItem(cityKey(KEY, city));
  } catch {
    /* private mode / quota: keep the in-memory state */
  }
  subs.forEach((fn) => fn());
}

function onStorage(e: StorageEvent): void {
  if (e.key === null || e.key.startsWith(KEY)) {
    snapshots.clear();
    subs.forEach((fn) => fn());
  }
}

function subscribe(fn: () => void): () => void {
  subs.add(fn);
  if (subs.size === 1) window.addEventListener("storage", onStorage);
  return () => {
    subs.delete(fn);
    if (subs.size === 0) window.removeEventListener("storage", onStorage);
  };
}

const keyOf = (r: RecentSearch): string =>
  r.kind === "stop" ? `s|${r.designator}` : r.kind === "line" ? `l|${r.city}|${r.id}` : `v|${r.city}|${r.side}`;

/** Remember an opened result: first in the list, once, the oldest past MAX_RECENT drops. */
export function pushRecentSearch(city: City, item: RecentSearch): void {
  const key = keyOf(item);
  mutate(city, [item, ...getSnapshot(city).filter((r) => keyOf(r) !== key)].slice(0, MAX_RECENT));
}

export function clearRecentSearches(city: City): void {
  mutate(city, EMPTY);
}

/** Reactive recent searches of `city` (`.current`). */
export function recentSearchesOf(city: City): { readonly current: readonly RecentSearch[] } {
  return external(subscribe, () => getSnapshot(city));
}
