/**
 * Service announcements ("Utrudnienia"): a module-level store modeled on
 * lib/client/favorites.ts, shared by an open trip's ⋮ menu (its count) and the
 * sheet without threading props through MapApp and without touching the 5 s
 * vehicle poll cycle. Polls only while something reads it (an open trip), at
 * most once per 15 min while the tab is visible.
 * One city per page load (lib/client/city.ts): the first subscriber fixes it. A page by the rail overlay's
 * network (lib/client/railOverlay.ts `railNewsOn`) lists that network's alerts after its own.
 */
import { external } from "@/lib/client/external";
import { agencyStyle } from "@/lib/shared/cities";

import { fetchJSON } from "./api";
import { CITY, cityUrl, type City } from "./city";
import { noticeLines } from "./noticeLines";
import { RAIL_NET } from "./railOverlay";
import type { Announcement, AnnouncementsResponse } from "./types";

let city: City = "bb";
/** the rail overlay's alerts join the page's (set by MapApp once the network's extent is known) */
let withRail = false;
const REFRESH_MS = 15 * 60_000;
const STALE_ON_OPEN_MS = 5 * 60_000;
const EMPTY: readonly SourcedAnnouncement[] = [];

/** An announcement and the network whose feed listed it (the page's city or the rail overlay's). */
export type SourcedAnnouncement = Announcement & { source: City };

/* the last good list per source: a failing feed keeps its last list and never hides the other's */
const lastGood = new Map<City, { items: SourcedAnnouncement[]; hash: string | null }>();

/* the first refresh waits until MapApp knows whether the rail overlay's alerts join (its stations' extent), at most
   this long: one fetch on load, not a second one a moment later */
const RAIL_GATE_WAIT_MS = 3000;
let railDecided = false;
let holdTimer: ReturnType<typeof setTimeout> | null = null;

export type AnnouncementsStatus = "idle" | "loading" | "ready" | "error";

export interface AnnouncementsSnapshot {
  status: AnnouncementsStatus;
  items: readonly SourcedAnnouncement[];
  /** upstream set hash; null until the first successful fetch */
  hash: string | null;
  /** the rail overlay's alerts are in `items` */
  rail: boolean;
  /** sources whose feed failed with no earlier list to show: their trips get the retry state, not "no disruptions" */
  failed: readonly City[];
}

const INITIAL: AnnouncementsSnapshot = { status: "idle", items: EMPTY, hash: null, rail: false, failed: [] };

let snapshot: AnnouncementsSnapshot = INITIAL;
const subs = new Set<() => void>();
let timer: ReturnType<typeof setInterval> | null = null;
let ctl: AbortController | null = null;
let lastFetchAt = 0;

/* snapshot keeps a stable reference between changes (an external store
   contract), replaced only here */
function emit(next: Partial<AnnouncementsSnapshot>): void {
  snapshot = { ...snapshot, ...next };
  subs.forEach((f) => f());
}

/** Fetch now, aborting any in-flight request (the lib/client/api pattern). */
export async function refreshAnnouncements(): Promise<void> {
  ctl?.abort();
  const ac = new AbortController();
  ctl = ac;
  lastFetchAt = Date.now();
  if (snapshot.status !== "ready") emit({ status: "loading" });
  // the page's own (BB and the `news` cities: the server 404s the rest), then the rail network's
  const sources: City[] = [...(hasOwnNews(city) ? [city] : []), ...(withRail ? [RAIL_NET] : [])];
  const rail = withRail;
  const got = await Promise.all(sources.map((c) => fetchFeed(c, ac.signal)));
  if (ac.signal.aborted) return;
  got.forEach((r, i) => {
    if (!r) return;
    const source = sources[i];
    // {} from the route = upstream had nothing (pyTruthy-false): an empty
    // list, not an error. Upstream text carries stray U+FEFF chars: strip.
    const items = (Array.isArray(r.announcements) ? r.announcements : [])
      .filter((a): a is Announcement => !!a && typeof a.content_markdown === "string")
      .map(({ url, ...a }) => {
        const link = webUrl(url);
        const content_markdown = a.content_markdown.replace(/\uFEFF/g, "").trim();
        const lines = a.lines?.length ? a.lines : noticeLines(content_markdown);
        return { ...a, source, content_markdown, lines, ...(link ? { url: link } : {}) };
      })
      .filter((a) => a.content_markdown.length > 0);
    lastGood.set(source, { items, hash: typeof r.hash === "string" ? r.hash : null });
  });
  // stale-while-error: a failed refresh keeps a loaded list
  if (sources.length > 0 && got.every((r) => r == null) && snapshot.status === "ready") return;
  const known = sources.flatMap((c) => lastGood.get(c) ?? []);
  if (sources.length > 0 && known.length === 0) {
    emit({ status: "error" });
    return;
  }
  const hashes = known.map((k) => k.hash);
  // one hash per source joined; a page with one source keeps that hash as is
  const hash = hashes.length === 0 || hashes.includes(null) ? null : hashes.join("|");
  const failed = sources.filter((c) => !lastGood.has(c));
  emit({ status: "ready", items: known.flatMap((k) => k.items), hash, rail, failed });
}

/* fetchJSON gives each feed its own deadline (a hung one must not hold the other's list back); the refresh's signal
   still cancels it */
function fetchFeed(c: City, refresh: AbortSignal): Promise<AnnouncementsResponse | null> {
  return fetchJSON<AnnouncementsResponse>(cityUrl("/api/announcements", c), { cache: "no-store", signal: refresh }).catch(
    () => null,
  );
}

/** An absolute http(s) URL as the sheet may link it, else undefined: an upstream item's link is never a script. */
export function webUrl(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  try {
    const u = new URL(raw);
    return u.protocol === "http:" || u.protocol === "https:" ? u.href : undefined;
  } catch {
    return undefined;
  }
}

/** The server serves announcements for BB and the cities with `news` (cities.json); the rest have none of their own. */
export const hasOwnNews = (c: City): boolean => c === "bb" || !!CITY[c].news;

/** The operator whose notices concern a trip, as the feed names it (`Announcement.operator`): on a page that lists
 *  several operators' (BB: KB and MZK, rybnik: KM Rybnik and MZK Jastrzębie-Zdrój) the trip's own, elsewhere null = no
 *  telling apart. `agency` = the trip's organiser (`agencyStyle`): the Skibus, BKM Żory or a gmina, which publish none. */
export function noticeOperator(network: City, isMzk: boolean, agency?: { name: string } | null): string | null {
  if (network === "bb") return agency?.name ?? (isMzk ? "MZK" : "KB");
  // only a merged city has an operator for an absent agency
  return agencyStyle(network) ? (agency?.name ?? null) : null;
}

/** Some feed of `network` carries this operator's notices (the `news` string of cities.json names them). */
export const hasOperatorNews = (network: City, operator: string | null): boolean =>
  operator === null || (network === "bb" ? operator === "KB" || operator === "MZK" : !!CITY[network].news?.includes(operator));

/** "Utrudnienia" opened from a trip: the trip's own alerts, its network, its operator (`noticeOperator`) and its line. */
export interface TripAlerts {
  alerts: string[];
  network: City;
  operator?: string | null;
  line: string;
  rail: boolean;
}

const ofOperator = (a: SourcedAnnouncement, t: TripAlerts): boolean =>
  a.source === t.network && (t.operator == null || a.operator === t.operator);
/** a replacement bus ("ZKA S72") runs for its line */
const namesLine = (a: SourcedAnnouncement, line: string): boolean =>
  !!a.lines && (a.lines.includes(line) || a.lines.includes(line.replace(/^ZKA\s+/i, "")));

/** The trip's operator's announcements that concern it: a notice about named lines shows only on those. */
export const tripAnnouncements = (items: readonly SourcedAnnouncement[], t: TripAlerts): SourcedAnnouncement[] =>
  items.filter((a) => ofOperator(a, t) && (!a.lines?.length || namesLine(a, t.line)));

/** The same operator's notices about other lines only: one tap away in the sheet, as the lines are read from text. */
export const otherLineAnnouncements = (items: readonly SourcedAnnouncement[], t: TripAlerts): SourcedAnnouncement[] =>
  items.filter((a) => ofOperator(a, t) && !!a.lines?.length && !namesLine(a, t.line));

/** The trip menu's count: its own alerts and the notices naming its line. A notice for the whole network shows in
 *  the sheet but adds nothing (it would put a number on every course). */
export const tripAlertCount = (items: readonly SourcedAnnouncement[], t: TripAlerts): number =>
  t.alerts.length + items.filter((a) => ofOperator(a, t) && namesLine(a, t.line)).length;

/** Let the rail overlay's alerts join (or leave) the list. The first call releases the held first refresh; a later
 *  change refetches at once while the store runs. */
export function setRailAnnouncements(on: boolean): void {
  const first = !railDecided;
  railDecided = true;
  if (holdTimer) clearTimeout(holdTimer);
  holdTimer = null;
  if (!first && on === withRail) return;
  withRail = on;
  if (subs.size > 0 && (!first || snapshot.status === "idle" || on !== snapshot.rail)) void refreshAnnouncements();
}

export const getAnnouncementsSnapshot = (): AnnouncementsSnapshot => snapshot;
const refresh = (): void => void refreshAnnouncements();

/** Refresh only when the data is older than the sheet-open staleness window. */
export function refreshAnnouncementsIfStale(): void {
  if (Date.now() - lastFetchAt >= STALE_ON_OPEN_MS) void refreshAnnouncements();
}

function tick(): void {
  if (document.hidden || !railDecided) return;
  if (Date.now() - lastFetchAt < REFRESH_MS) return;
  void refreshAnnouncements();
}

function subscribe(fn: () => void, c: City): () => void {
  subs.add(fn);
  if (subs.size === 1) {
    city = c;
    // catch-up when the tab returns after being hidden through a refresh window
    document.addEventListener("visibilitychange", tick);
    timer = setInterval(tick, 60_000);
    if (snapshot.status === "idle") {
      if (railDecided) void refreshAnnouncements();
      else if (!holdTimer) {
        holdTimer = setTimeout(() => {
          holdTimer = null;
          railDecided = true;
          void refreshAnnouncements();
        }, RAIL_GATE_WAIT_MS);
      }
    } else if (railDecided && (withRail !== snapshot.rail || Date.now() - lastFetchAt >= REFRESH_MS)) {
      // catch up immediately if rail overlay was toggled while unsubscribed or refresh window elapsed
      void refreshAnnouncements();
    }
  }
  return () => {
    subs.delete(fn);
    if (subs.size === 0) {
      document.removeEventListener("visibilitychange", tick);
      if (timer) clearInterval(timer);
      timer = null;
      if (holdTimer) clearTimeout(holdTimer);
      holdTimer = null;
      if (ctl) {
        ctl.abort();
        ctl = null;
        if (snapshot.status === "loading") {
          snapshot = { ...snapshot, status: "idle" };
          lastFetchAt = 0;
        }
      }
    }
  };
}

/** Reactive announcements of `c` (the page's city): polling runs while something reads it. */
export function announcementsOf(c: City): {
  readonly status: AnnouncementsStatus;
  readonly items: readonly SourcedAnnouncement[];
  /** the rail overlay's alerts are listed */
  readonly rail: boolean;
  readonly failed: readonly City[];
  refresh: () => void;
} {
  const store = external((fn) => subscribe(fn, c), getAnnouncementsSnapshot);
  return {
    get status() {
      return store.current.status;
    },
    get items() {
      return store.current.items;
    },
    get rail() {
      return store.current.rail;
    },
    get failed() {
      return store.current.failed;
    },
    refresh,
  };
}
