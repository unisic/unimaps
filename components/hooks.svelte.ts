import { fetchJSON, HttpError, serverNowSec, vehiclesClock, vehiclesFetcher, vehiclesPollDelay } from "@/lib/client/api";
import { CITY, cityUrl, getPageCity, type City } from "@/lib/client/city";
import { LIVE_FETCH_TIMEOUT_MS } from "@/lib/client/live-poll";
import { RAIL_NET } from "@/lib/client/railOverlay";
import { nowSecs } from "@/lib/client/format";
import { loadOffline, saveOffline } from "@/lib/client/offline";
import { swr } from "@/lib/client/swr.svelte";
import type { LinesResponse, StopsResponse, Vehicle, VehiclesResponse } from "@/lib/client/types";

/* the last complete stop list is kept offline (at most one write per 10 min, focus revalidates up to
   once a minute) and answers when the network fails, so an offline start still has stops and favourites */
const STOPS_SAVE_MS = 10 * 60_000;
/* per list: the page's own and the rail network's (at most two keys) */
const stopsSavedAt = new Map<string, number>();
async function stopsFetcher(url: string): Promise<StopsResponse> {
  const slug = /[?&]city=([a-z]+)/i.exec(url)?.[1];
  const key = slug ? `stops-${slug.toLowerCase()}` : "stops";
  try {
    const body = await fetchJSON<StopsResponse>(url);
    if (!body.partial && Date.now() - (stopsSavedAt.get(key) ?? 0) > STOPS_SAVE_MS) {
      stopsSavedAt.set(key, Date.now());
      void saveOffline(key, body);
    }
    return body;
  } catch (e) {
    const saved = await loadOffline<StopsResponse>(key);
    if (saved) return saved;
    throw e;
  }
}

/** Poll pace before the first answer and while the server has had no good upstream poll yet (process start, a
 *  zbiorkom city's first visit); the 1.5 s dedupe makes anything shorter ~2 s anyway. */
const WARMING_MS = 2000;

/** Live vehicle positions, polled every 4 s (BB) or right after the server's next body (zbiorkom cities: its
 *  X-Next-Update, GZM every ~5 s, others ~10 s), never HTTP-cached. Bounded warm-up: an upstream that keeps failing
 *  drops back to the normal pace after 3 attempts. */
export function useVehicles() {
  const city = getPageCity();
  return swr<VehiclesResponse>(() => cityUrl("/api/vehicles", city), vehiclesFetcher, {
    refreshInterval: (d) => (!d || (!d.timestamp && d.scan_count < 3) ? WARMING_MS : vehiclesPollDelay(CITY[city].vehiclesRefreshMs)),
    dedupingInterval: 1500,
  });
}

/**
 * Merged stop list (~1300 entries). Revalidated cheaply (ETag → 304) on focus (at most once a minute) and every 15 min, and
 * every 20 s while the server says one operator's stops are still missing (`partial`): a page that lives for days (iOS PWA)
 * must not keep the list it got while the MZK stops were still loading, or from before an upstream data change.
 * An unchanged payload keeps its identity, so the 4 s heartbeat tree never re-renders for it.
 */
export function useStops(city: City = getPageCity()) {
  return swr<StopsResponse>(() => cityUrl("/api/stops", city), stopsFetcher, {
    focusThrottleInterval: 60_000,
    refreshInterval: (latest) => (latest?.partial ? 20_000 : 15 * 60_000),
  });
}

/** Static GTFS line catalog: fetched once per session, HTTP cached; `on` false = not yet (the rail network's, until
 *  the search is first used). */
export function useLines(city: City = getPageCity(), on: () => boolean = () => true) {
  return swr<LinesResponse>(() => (on() ? cityUrl("/api/lines", city) : null), (url) => fetchJSON<LinesResponse>(url), {
    revalidateOnFocus: false,
    revalidateIfStale: false,
    revalidateOnReconnect: false,
  });
}

/* vehiclesFetcher without its pacing: the page's poll lands right after the server's next body of the PAGE's city
   (X-Next-Update), the rail network's must not move it */
async function railVehiclesFetcher(url: string): Promise<VehiclesResponse> {
  const r = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(LIVE_FETCH_TIMEOUT_MS) });
  if (!r.ok) throw new HttpError(r.status, url);
  const recvPerf = performance.now();
  const st = Number(r.headers.get("x-server-time"));
  const body = (await r.json()) as VehiclesResponse;
  if (body && Array.isArray(body.vehicles)) vehiclesClock.set(body.vehicles, { recvPerf, serverMs: st > 0 ? st : null });
  return body;
}

const NO_VEHICLES: Vehicle[] = [];

/** The rail network's trains (lib/client/railOverlay.ts), every 10 s while `on()` (the view touches the network in
 *  a shown tab), not at all otherwise: the key goes null and the poll stops. A body received before the gate last
 *  opened is not shown (the cache would put every train back where it was minutes ago): none until the fresh one. */
export function useRailVehicles(on: () => boolean): { readonly vehicles: Vehicle[] } {
  let openedAt = -Infinity;
  let wasOn = false;
  let confirmedAt = $state(-Infinity);
  const fetchFresh = async (url: string): Promise<VehiclesResponse> => {
    const body = await railVehiclesFetcher(url);
    confirmedAt = performance.now();
    return body;
  };
  const q = swr<VehiclesResponse>(
    () => {
      const o = on();
      if (o && !wasOn) openedAt = performance.now();
      wasOn = o;
      return o ? cityUrl("/api/vehicles", RAIL_NET) : null;
    },
    fetchFresh,
    { refreshInterval: CITY[RAIL_NET].vehiclesRefreshMs, dedupingInterval: 1500 },
  );
  return {
    get vehicles() {
      const list = q.data?.vehicles;
      if (!list) return NO_VEHICLES;
      const at = vehiclesClock.get(list)?.recvPerf;
      // Accept either a body whose own timestamp is fresh (including within the 1.5 s dedupe window)
      // or an unchanged payload re-confirmed by a fetch completed after the gate reopened.
      return (at != null && at >= openedAt - 2000) || confirmedAt >= openedAt ? list : NO_VEHICLES;
    },
  };
}

export interface GeoPos {
  lat: number;
  lon: number;
  accuracy: number;
  /** degrees clockwise from north, only while moving (the API gives NaN/null standing still) */
  heading?: number;
}

export type GeoStatus = "idle" | "locating" | "active" | "denied" | "error";

/**
 * Browser geolocation as a live watch. Never auto-starts (privacy): the caller triggers `locate()` from a
 * user gesture. Once granted, the position updates continuously (blue dot follows you) until `stop()` or
 * the owning component is destroyed.
 */
export function useGeolocation() {
  let pos = $state.raw<GeoPos | null>(null);
  let status = $state<GeoStatus>("idle");
  let watchId: number | null = null;

  const clearWatch = () => {
    if (watchId != null && typeof navigator !== "undefined" && navigator.geolocation) {
      navigator.geolocation.clearWatch(watchId);
    }
    watchId = null;
  };

  const locate = () => {
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      status = "error";
      return;
    }
    // already watching cleanly: keep the fix, the caller re-centers on the current pos;
    // after a transient error, restart the watch so a wedged geolocation stream actually retries.
    if (watchId != null) {
      if (status !== "error") return;
      clearWatch();
    }
    status = "locating";
    watchId = navigator.geolocation.watchPosition(
      (p) => {
        const h = p.coords.heading;
        pos = {
          lat: p.coords.latitude,
          lon: p.coords.longitude,
          accuracy: p.coords.accuracy,
          heading: h != null && Number.isFinite(h) ? h : undefined,
        };
        status = "active";
      },
      (err) => {
        // Permission denied is terminal: stop the watch and drop any stale fix. TIMEOUT and
        // POSITION_UNAVAILABLE are transient: watchPosition can still recover on a later fix.
        if (err.code === err.PERMISSION_DENIED) {
          status = "denied";
          pos = null;
          clearWatch();
          return;
        }
        if (status !== "active") status = "error";
      },
      { enableHighAccuracy: true, maximumAge: 10000, timeout: 15000 },
    );
  };

  /** Stop the watch and clear the fix: lets the user turn GPS off (battery). */
  const stop = () => {
    clearWatch();
    status = "idle";
    pos = null;
  };

  $effect(() => () => {
    clearWatch();
  });

  return {
    get pos() {
      return pos;
    },
    get status() {
      return status;
    },
    locate,
    stop,
  };
}

interface NowBucket {
  listeners: Set<() => void>;
  id: ReturnType<typeof setInterval> | null;
  onVis: () => void;
}
const nowBuckets = new Map<number, NowBucket>();

function subscribeNow(intervalMs: number, fn: () => void): () => void {
  let b = nowBuckets.get(intervalMs);
  if (!b) {
    const bucket: NowBucket = {
      listeners: new Set(),
      id: null,
      onVis: () => {
        if (typeof document !== "undefined" && document.hidden) {
          if (bucket.id != null) {
            clearInterval(bucket.id);
            bucket.id = null;
          }
          return;
        }
        for (const cb of bucket.listeners) cb();
        if (bucket.id == null) {
          bucket.id = setInterval(() => {
            for (const cb of bucket.listeners) cb();
          }, intervalMs);
        }
      },
    };
    if (typeof document === "undefined" || !document.hidden) {
      bucket.id = setInterval(() => {
        for (const cb of bucket.listeners) cb();
      }, intervalMs);
    }
    if (typeof document !== "undefined") document.addEventListener("visibilitychange", bucket.onVis);
    nowBuckets.set(intervalMs, bucket);
    b = bucket;
  }
  b.listeners.add(fn);
  return () => {
    b.listeners.delete(fn);
    if (b.listeners.size === 0) {
      if (b.id != null) clearInterval(b.id);
      if (typeof document !== "undefined") document.removeEventListener("visibilitychange", b.onVis);
      nowBuckets.delete(intervalMs);
    }
  };
}

/** Seconds since midnight on the server's clock (as StopView's boards count; the device's until the first vehicles
 *  answer), refreshed every `intervalMs`: keeps countdowns fresh. */
export function useNow(intervalMs = 15000): { readonly current: number } {
  const serverSecs = () => nowSecs(new Date(serverNowSec() * 1000));
  let now = $state(serverSecs());
  $effect(() => {
    const tick = () => (now = serverSecs());
    tick();
    return subscribeNow(intervalMs, tick);
  });
  return {
    get current() {
      return now;
    },
  };
}
