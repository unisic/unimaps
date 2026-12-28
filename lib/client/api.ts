import type { City } from "./city";
import { LIVE_FETCH_TIMEOUT_MS } from "./live-poll";
import type { ConnectionsResponse, LatLng, SearchAnswer, Trip, VehiclesResponse } from "./types";

export class HttpError extends Error {
  constructor(public status: number, url: string) {
    super(`HTTP ${status} for ${url}`);
  }
}

/** 503 "Data is loading": the server is still loading the GZM feed (seconds after a start). Transient. */
export function isWarming(err: unknown): boolean {
  return err instanceof HttpError && err.status === 503;
}

/**
 * Every request gets a deadline (`timeoutMs`, default LIVE_FETCH_TIMEOUT_MS), a caller's own signal included: a hung
 * socket must not wedge an swr poll chain or keep a caller's controller set forever. No AbortSignal.any: Safari < 17.4.
 */
export async function fetchJSON<T>(
  url: string,
  { timeoutMs = LIVE_FETCH_TIMEOUT_MS, ...init }: RequestInit & { timeoutMs?: number } = {},
): Promise<T> {
  const ctrl = new AbortController();
  const caller = init.signal;
  const onAbort = (): void => ctrl.abort(caller?.reason);
  if (caller?.aborted) onAbort();
  else caller?.addEventListener("abort", onAbort, { once: true });
  const deadline = setTimeout(
    () => ctrl.abort(new DOMException("signal timed out", "TimeoutError")),
    timeoutMs,
  );
  try {
    const r = await fetch(url, { ...init, signal: ctrl.signal });
    if (!r.ok) throw new HttpError(r.status, url);
    return (await r.json()) as T;
  } finally {
    clearTimeout(deadline);
    caller?.removeEventListener("abort", onAbort);
  }
}

/**
 * Receive time (performance.now) and server clock (X-Server-Time, epoch ms) of
 * each /api/vehicles payload, keyed by its `vehicles` array — the motion
 * engine maps the server's fix times onto the local clock with it. A side
 * table rather than a body field, so unchanged payloads still dedupe in SWR.
 */
export const vehiclesClock = new WeakMap<object, { recvPerf: number; serverMs: number | null }>();

/** server clock minus this device's clock, ms, from the last vehicles answer (0 before one) */
let serverSkewMs = 0;

/** epoch seconds on the server's clock: ages of server timestamps (`fix_at`) stay right on a device whose clock is off */
export function serverNowSec(): number {
  return (Date.now() + serverSkewMs) / 1000;
}

/** performance.now() of the server's next vehicles body (its X-Next-Update on this clock), 0 = it sent none */
let vehiclesNextPerf = 0;

/** ms until the server's next vehicles body, at most 2 x `every`; `every` when it sent no X-Next-Update or it passed. */
export function vehiclesPollDelay(every: number): number {
  const ms = vehiclesNextPerf - performance.now();
  return vehiclesNextPerf && ms > 0 ? Math.min(Math.max(ms, 250), 2 * every) : every;
}

export async function vehiclesFetcher(url: string): Promise<VehiclesResponse> {
  const r = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(LIVE_FETCH_TIMEOUT_MS) });
  if (!r.ok) throw new HttpError(r.status, url);
  const recvPerf = performance.now();
  const st = Number(r.headers.get("x-server-time"));
  const nx = Number(r.headers.get("x-next-update"));
  vehiclesNextPerf = st > 0 && nx > st ? recvPerf + (nx - st) : 0;
  if (st > 0) serverSkewMs = st - Date.now();
  const body = (await r.json()) as VehiclesResponse;
  if (body && Array.isArray(body.vehicles)) {
    vehiclesClock.set(body.vehicles, { recvPerf, serverMs: Number.isFinite(st) && st > 0 ? st : null });
  }
  return body;
}

/* ---------- trip cache (dedupes concurrent + repeated fetches) ---------- */

/** Cap a Map to `max` entries, evicting oldest-inserted keys (cheap FIFO). */
function capMap<V>(m: Map<string, V>, max: number): void {
  if (m.size <= max) return;
  for (const k of m.keys()) {
    if (m.size <= max) break;
    m.delete(k);
  }
}

const tripCache = new Map<string, Promise<Trip | null>>();
const TRIP_CACHE_MAX = 1500;
/* ids whose last fetch got a 503 (GZM feed still loading), so the trip view can say so; only filled
   during those first seconds, cleared on the next answer */
const warmingTrips = new Set<string>();
const WARMING_MAX = 200;

/** True when the last getTrip of this id failed because the server is still loading its data. */
export function tripWarming(tripId: string | number): boolean {
  return warmingTrips.has(String(tripId));
}

/** Race a shared promise against a caller's own AbortSignal (resolves null if the caller aborts). */
function withCallerSignal<T>(p: Promise<T>, signal?: AbortSignal): Promise<T | null> {
  if (!signal) return p;
  if (signal.aborted) return Promise.resolve(null);
  return new Promise<T | null>((resolve) => {
    const onAbort = () => resolve(null);
    signal.addEventListener("abort", onAbort, { once: true });
    p.then(
      (v) => {
        signal.removeEventListener("abort", onAbort);
        resolve(v);
      },
      () => {
        signal.removeEventListener("abort", onAbort);
        resolve(null);
      },
    );
  });
}

export function getTrip(tripId: string | number, signal?: AbortSignal): Promise<Trip | null> {
  if (signal?.aborted) return Promise.resolve(null);
  const key = String(tripId);
  const hit = tripCache.get(key);
  if (hit) return withCallerSignal(hit, signal);
  // This promise is SHARED by every concurrent caller: never bind the underlying fetch to
  // Caller 1's AbortSignal (aborting Caller 1 would poison Caller 2 with null). Use a
  // per-request timeout instead, and race each caller's signal locally via withCallerSignal.
  const fetchWithRetry = async (retries = 2, delayMs = 150): Promise<Trip | null> => {
    try {
      const tr = await fetchJSON<Trip>(`/api/trip/${encodeURIComponent(key)}`);
      warmingTrips.delete(key);
      // a still-routing road shape will be ready soon — don't pin "pending" for the session
      if (!tr?.times?.length || tr.shape_status === "pending") tripCache.delete(key);
      return tr;
    } catch (err: unknown) {
      if (retries > 0 && err instanceof HttpError && err.status === 429) {
        await new Promise((resolve) => setTimeout(resolve, delayMs));
        return fetchWithRetry(retries - 1, delayMs * 2);
      }
      tripCache.delete(key);
      if (!isWarming(err)) warmingTrips.delete(key);
      else if (warmingTrips.size < WARMING_MAX) warmingTrips.add(key);
      return null;
    }
  };
  const p = fetchWithRetry();
  tripCache.set(key, p);
  capMap(tripCache, TRIP_CACHE_MAX);
  return withCallerSignal(p, signal);
}

interface TripsBatchResponse {
  count: number;
  trips: Record<string, Trip>;
}

/**
 * Resolves multiple trips in a single network round-trip via /api/trips,
 * falling back to individual getTrip on network/5xx errors (not on abort or 429:
 * ids left unresolved are simply absent from the map).
 */
export async function getTripsBatch(
  tripIds: Array<string | number>,
  signal?: AbortSignal,
): Promise<Map<string, Trip | null>> {
  const result = new Map<string, Trip | null>();
  const pendingHits: Array<[string, Promise<Trip | null>]> = [];
  const missingSet = new Set<string>();

  for (const tid of tripIds) {
    const key = String(tid);
    const hit = tripCache.get(key);
    if (hit) {
      if (!result.has(key)) pendingHits.push([key, hit]);
    } else {
      missingSet.add(key);
    }
  }
  const missing = [...missingSet];

  const batchPromise = (async () => {
    if (!missing.length) return;
    const BATCH_SIZE = 100;
    for (let i = 0; i < missing.length; i += BATCH_SIZE) {
      if (signal?.aborted) break;
      const chunk = missing.slice(i, i + BATCH_SIZE);
      try {
        const res = await fetchJSON<TripsBatchResponse>(
          `/api/trips?ids=${chunk.map(encodeURIComponent).join(",")}`,
          { signal },
        );
        for (const id of chunk) {
          const tr = res.trips?.[id] ?? null;
          if (tr && tr.shape_status !== "pending") tripCache.set(id, Promise.resolve(tr));
          result.set(id, tr);
        }
      } catch (err) {
        // abort: the caller is gone; 429 or a timeout: one getTrip per id would multiply requests to a strained server
        if (
          signal?.aborted ||
          (err instanceof HttpError && err.status === 429) ||
          (err instanceof DOMException && err.name === "TimeoutError")
        ) {
          break;
        }
        // bounded concurrency (max 6) so a 5xx batch fallback does not open 100 sockets at once
        const CONCURRENCY = 6;
        let idx = 0;
        const worker = async () => {
          while (idx < chunk.length && !signal?.aborted) {
            const id = chunk[idx++];
            const tr = await getTrip(id, signal);
            result.set(id, tr);
          }
        };
        await Promise.all(Array.from({ length: Math.min(CONCURRENCY, chunk.length) }, worker));
      }
    }
  })();

  await Promise.all([
    batchPromise,
    ...pendingHits.map(async ([key, hit]) => {
      result.set(key, await withCallerSignal(hit, signal));
    }),
  ]);

  capMap(tripCache, TRIP_CACHE_MAX);
  return result;
}

/* ---------- OSRM road-following segments ---------- */

const OSRM = "https://router.project-osrm.org/route/v1/driving";
const routeCache = new Map<string, Promise<LatLng[] | null>>();
const ROUTE_CACHE_MAX = 200;
/** the public demo host can accept a socket and never answer; the cached promise must settle */
const OSRM_TIMEOUT_MS = 8_000;

interface OsrmResponse {
  routes?: Array<{ geometry?: { coordinates?: Array<[number, number]> } }>;
}

async function fetchChunkRoute(points: LatLng[]): Promise<LatLng[]> {
  if (points.length < 2) return points;
  const key = points.map((p) => `${p[0].toFixed(5)},${p[1].toFixed(5)}`).join(";");
  const hit = routeCache.get(key);
  if (hit) {
    // Wait for the in-flight request; if it fails, return straight fallback instead of spawning duplicate OSRM calls
    const res = await hit;
    return res && res.length >= 2 ? res : points;
  }
  const p = (async (): Promise<LatLng[] | null> => {
    const coords = points.map((pt) => `${pt[1]},${pt[0]}`).join(";");

    // Standard road routing with continue_straight=true to prevent unnatural U-turns
    // at intermediate bus stops, without artificial bearing constraints that force
    // routes onto parallel residential alleys and detour loops at turns (e.g. line 115).
    try {
      const d = await fetchJSON<OsrmResponse>(
        `${OSRM}/${coords}?overview=full&geometries=geojson&continue_straight=true`,
        { signal: AbortSignal.timeout(OSRM_TIMEOUT_MS) },
      );
      const line = d.routes?.[0]?.geometry?.coordinates;
      if (line && line.length) return line.map((c): LatLng => [c[1], c[0]]);
    } catch {
      // continue_straight fallback
    }

    // Fallback: standard OSRM call
    try {
      const d = await fetchJSON<OsrmResponse>(`${OSRM}/${coords}?overview=full&geometries=geojson`, {
        signal: AbortSignal.timeout(OSRM_TIMEOUT_MS),
      });
      const line = d.routes?.[0]?.geometry?.coordinates;
      if (line && line.length) return line.map((c): LatLng => [c[1], c[0]]);
    } catch {
      // fall back to straight line for this chunk
    }
    routeCache.delete(key);
    return null;
  })();
  routeCache.set(key, p);
  capMap(routeCache, ROUTE_CACHE_MAX);
  const res = await p;
  return res && res.length >= 2 ? res : points;
}

/* FOSSGIS's OSRM foot profile (osm.org's walking directions): footways, crossings, underpasses. Their usage policy
   allows at most one request a second, so requests leave one per second; a settled path is kept for the page's life. */
const OSRM_FOOT = "https://routing.openstreetmap.de/routed-foot/route/v1/driving";
const walkCache = new Map<string, Promise<LatLng[] | null>>();
const walkDone = new Map<string, LatLng[]>();
let footNextAt = 0;

const walkKey = (a: LatLng, b: LatLng) => `${a[0].toFixed(5)},${a[1].toFixed(5)};${b[0].toFixed(5)},${b[1].toFixed(5)}`;

/** The footpath from a to b if it has already arrived (walkRoute), else undefined. */
export function walkRouteNow(a: LatLng, b: LatLng): LatLng[] | undefined {
  return walkDone.get(walkKey(a, b));
}

/** Footpath geometry from a to b, ends included; null when the router fails (the caller keeps its straight line). */
export function walkRoute(a: LatLng, b: LatLng): Promise<LatLng[] | null> {
  const key = walkKey(a, b);
  const hit = walkCache.get(key);
  if (hit) return hit;
  const p = (async (): Promise<LatLng[] | null> => {
    const now = performance.now();
    const wait = Math.max(0, footNextAt - now);
    footNextAt = Math.max(footNextAt, now) + 1_000;
    if (wait) await new Promise((r) => setTimeout(r, wait));
    try {
      const d = await fetchJSON<OsrmResponse>(`${OSRM_FOOT}/${a[1]},${a[0]};${b[1]},${b[0]}?overview=full&geometries=geojson`, {
        signal: AbortSignal.timeout(OSRM_TIMEOUT_MS),
      });
      const line = d.routes?.[0]?.geometry?.coordinates;
      if (line && line.length >= 2) {
        // the router starts and ends on the nearest path: the poles themselves close the line
        const path: LatLng[] = [a, ...line.map((c): LatLng => [c[1], c[0]]), b];
        walkDone.set(key, path);
        capMap(walkDone, ROUTE_CACHE_MAX);
        return path;
      }
    } catch {
      // straight line
    }
    walkCache.delete(key);
    return null;
  })();
  walkCache.set(key, p);
  capMap(walkCache, ROUTE_CACHE_MAX);
  return p;
}

/**
 * Road geometry through `points` ([lat, lon]). Splits longer routes into
 * overlapping chunks (max 12 waypoints) so OSRM URL limits and waypoint limits
 * are never exceeded. If any chunk fails, only that segment falls back to
 * straight lines instead of breaking the entire route.
 */
export async function fetchRoute(points: LatLng[]): Promise<LatLng[] | null> {
  if (points.length < 2) return null;
  const CHUNK_SIZE = 12;
  if (points.length <= CHUNK_SIZE) {
    const res = await fetchChunkRoute(points);
    return res.length >= 2 ? res : null;
  }

  const chunks: LatLng[][] = [];
  for (let i = 0; i < points.length; i += CHUNK_SIZE - 1) {
    const slice = points.slice(i, i + CHUNK_SIZE);
    if (slice.length >= 2) chunks.push(slice);
    if (i + CHUNK_SIZE >= points.length) break;
  }

  const results = await Promise.all(chunks.map((ch) => fetchChunkRoute(ch)));
  const merged: LatLng[] = [];
  for (const part of results) {
    if (merged.length === 0) {
      merged.push(...part);
    } else {
      const start =
        part.length > 0 &&
        Math.abs(part[0][0] - merged[merged.length - 1][0]) < 1e-5 &&
        Math.abs(part[0][1] - merged[merged.length - 1][1]) < 1e-5
          ? 1
          : 0;
      merged.push(...part.slice(start));
    }
  }

  return merged.length >= 2 ? merged : points;
}

export interface GetConnectionsOptions {
  time?: string;
  date?: string;
  dayLabel?: string;
  /** at most this many transfers (0 to 4) */
  maxTransfers?: number;
  minTransfer?: number;
  sortBy?: "departure" | "duration" | "arrival" | "transfers" | "walk";
  /** line names never ridden */
  avoid?: readonly string[];
  /** GTFS route types never ridden (zbiorkom cities) */
  avoidTypes?: readonly string[];
  limit?: number;
  /** walk radius of a search from or to a point (`geo:`), metres */
  walk?: number;
  /** `time` is the latest arrival */
  arriveBy?: boolean;
  signal?: AbortSignal;
  /** only "gzm" adds a param: BB keeps its original URL */
  city?: City;
}

let trafficOff = false;

/** How long a refused search waits before it asks again, ms. 429: the server's search budget is spent, which passes
 *  in a second or two. 503: a network it needs is still loading, seconds after a server start. */
const SEARCH_RETRY_MS: Readonly<Record<number, readonly number[]>> = {
  429: [800, 1600, 3000],
  503: [2000, 3000, 4000, 5000, 6000, 8000, 8000],
};

/** Resolves after `ms`, or rejects with the signal's reason as soon as it aborts. */
function pause(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason);
    const stop = () => {
      clearTimeout(timer);
      reject(signal?.reason);
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", stop);
      resolve();
    }, ms);
    signal?.addEventListener("abort", stop, { once: true });
  });
}

/** True once the server answered 404 (traffic endpoint not configured). */
export function isTrafficOff(): boolean {
  return trafficOff;
}

/** Live road speed (m/s) at a point from /api/traffic; null when unknown, failed or aborted. A 404 (no TomTom key
 *  on the server) turns it off for the page's life. */
export async function getTrafficSpeed(lat: number, lon: number, signal?: AbortSignal): Promise<number | null> {
  if (trafficOff) return null;
  const p = new URLSearchParams({ lat: lat.toFixed(5), lon: lon.toFixed(5) });
  try {
    return (await fetchJSON<{ speed: number | null }>(`/api/traffic?${p.toString()}`, { signal })).speed;
  } catch (err) {
    if (err instanceof HttpError && err.status === 404) trafficOff = true;
    return null;
  }
}

/** A street, address or place from /api/geocode. */
export interface GeoHit {
  name: string;
  /** street and town of a place, town of a street */
  detail: string;
  lat: number;
  lon: number;
}

/** Address search for a connection origin. Throws on HTTP errors (404 = search off) and aborts. */
export async function geocode(q: string, city: City, signal?: AbortSignal): Promise<GeoHit[]> {
  const p = new URLSearchParams({ q });
  if (city !== "bb") p.set("city", city);
  return (await fetchJSON<{ results: GeoHit[] }>(`/api/geocode?${p.toString()}`, { signal })).results;
}

export async function getConnections(
  from: string,
  to: string,
  optionsOrTime?: GetConnectionsOptions | string,
  maybeSignal?: AbortSignal,
): Promise<SearchAnswer> {
  // foot=1: this page shows the way on foot, so rides slower than walking stay out
  const p = new URLSearchParams({ from, to, foot: "1" });
  let signal = maybeSignal;

  if (typeof optionsOrTime === "string") {
    if (optionsOrTime) p.set("time", optionsOrTime);
  } else if (optionsOrTime) {
    if (optionsOrTime.time) p.set("time", optionsOrTime.time);
    if (optionsOrTime.date) p.set("date", optionsOrTime.date);
    if (optionsOrTime.dayLabel) p.set("dayLabel", optionsOrTime.dayLabel);
    if (optionsOrTime.maxTransfers != null) p.set("maxTransfers", String(optionsOrTime.maxTransfers));
    if (optionsOrTime.minTransfer != null) p.set("minTransfer", String(optionsOrTime.minTransfer));
    if (optionsOrTime.sortBy) p.set("sortBy", optionsOrTime.sortBy);
    if (optionsOrTime.avoid?.length) p.set("avoid", optionsOrTime.avoid.join(","));
    if (optionsOrTime.avoidTypes?.length) p.set("avoidTypes", optionsOrTime.avoidTypes.join(","));
    if (optionsOrTime.limit != null) p.set("limit", String(optionsOrTime.limit));
    if (optionsOrTime.walk != null) p.set("walk", String(optionsOrTime.walk));
    if (optionsOrTime.arriveBy) p.set("arriveBy", "true");
    if (optionsOrTime.signal) signal = optionsOrTime.signal;
    if (optionsOrTime.city && optionsOrTime.city !== "bb") p.set("city", optionsOrTime.city);
  }

  // Throws on HTTP/network errors and aborts: a failed search is not "no connections". A refusal that passes by
  // itself is asked again first, so the rider sees a longer search and not an error.
  for (let tries = 0; ; tries++) {
    try {
      const res = await fetchJSON<ConnectionsResponse>(`/api/connections?${p.toString()}`, {
        signal,
        cache: "no-store",
      });
      return { connections: res?.connections ?? [], walk: res?.walk ?? null };
    } catch (err) {
      const wait = err instanceof HttpError ? SEARCH_RETRY_MS[err.status]?.[tries] : undefined;
      if (wait === undefined) throw err;
      await pause(wait, signal);
    }
  }
}

