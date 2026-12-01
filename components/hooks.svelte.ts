import { fetchJSON, HttpError, vehiclesClock, vehiclesFetcher, vehiclesPollDelay } from "@/lib/client/api";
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
  const q = swr<VehiclesResponse>(
    () => {
      const o = on();
      if (o && !wasOn) openedAt = performance.now();
      wasOn = o;
      return o ? cityUrl("/api/vehicles", RAIL_NET) : null;
    },
    railVehiclesFetcher,
    { refreshInterval: CITY[RAIL_NET].vehiclesRefreshMs, dedupingInterval: 1500 },
  );
  return {
    get vehicles() {
      const list = q.data?.vehicles;
      const at = list && vehiclesClock.get(list)?.recvPerf;
      return list && at != null && at >= openedAt ? list : NO_VEHICLES;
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

  const locate = () => {
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      status = "error";
      return;
    }
    // already watching: keep the fix, the caller re-centers on the current pos (resync status so a transient
    // error before the first fix doesn't leave the button stuck outside the active/locating states forever)
    if (watchId != null) {
      if (status === "error") status = "locating";
      return;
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
        // Permission denied is terminal: stop the watch. TIMEOUT and POSITION_UNAVAILABLE are transient:
        // watchPosition can still recover on a later fix, so keep it running (and keep an existing fix "active").
        if (err.code === err.PERMISSION_DENIED) {
          status = "denied";
          if (watchId != null) {
            navigator.geolocation.clearWatch(watchId);
            watchId = null;
          }
          return;
        }
        if (status !== "active") status = "error";
      },
      { enableHighAccuracy: true, maximumAge: 10000, timeout: 15000 },
    );
  };

  /** Stop the watch and clear the fix: lets the user turn GPS off (battery). */
  const stop = () => {
    if (watchId != null && typeof navigator !== "undefined" && navigator.geolocation) {
      navigator.geolocation.clearWatch(watchId);
    }
    watchId = null;
    status = "idle";
    pos = null;
  };

  $effect(() => () => {
    if (watchId != null) navigator.geolocation.clearWatch(watchId);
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

/** Seconds since midnight, refreshed every `intervalMs`: keeps countdowns fresh. */
export function useNow(intervalMs = 15000): { readonly current: number } {
  let now = $state(nowSecs());
  $effect(() => {
    const tick = () => (now = nowSecs());
    const id = setInterval(tick, intervalMs);
    // a tab coming back from the background would show a clock up to `intervalMs` old
    document.addEventListener("visibilitychange", tick);
    return () => {
      clearInterval(id);
      document.removeEventListener("visibilitychange", tick);
    };
  });
  return {
    get current() {
      return now;
    },
  };
}
