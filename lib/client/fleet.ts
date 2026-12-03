/**
 * Client data hooks for the /brygady page (MZK fleet, or a zbiorkom fleet such as GZM with
 * `?city=gzm`). The wire types live in lib/shared/fleet.ts, shared with the server that builds them.
 * Every hook takes the city: "bb" keeps the plain URLs, a zbiorkom city adds `city=<slug>`.
 */
import { fetchJSON, HttpError } from "./api";
import { loadCity } from "./city";
import { FLEET_SLUGS, type FleetSlug } from "../shared/cities";
import type { FleetHistoryDay, FleetStats, FleetSummaryItem, FleetTimelinePoint, FleetVehicleDetail } from "../shared/fleet";

export type * from "../shared/fleet";

/** the fleet tracker exists for BB (MZK) and the zbiorkom cities marked `"fleet": true` in cities.json */
export type FleetCity = "bb" | FleetSlug;

export function isFleetCity(v: unknown): v is FleetCity {
  return v === "bb" || (FLEET_SLUGS as readonly unknown[]).includes(v);
}

/**
 * The city /brygady shows: `?city=<fleet city>` first (the header's switch links `?city=bb` too, so an
 * explicit BB wins over a stored city), then a city-less vehicle link's side number, then the map's
 * stored choice (`kb:city`) when it has a fleet, else BB.
 * Read once per page load (switching city is a navigation); client only.
 */
export function readBrygadyCity(search: string): FleetCity {
  const params = new URLSearchParams(search);
  const city = params.get("city");
  if (isFleetCity(city)) return city;
  const side = params.get("tabor");
  if (side) return cityOfSide(side);
  const stored = loadCity();
  return isFleetCity(stored) ? stored : "bb";
}

/**
 * The city of a side number in a link without `city=` (older links): GZM keys are "<company code>_<fleet number>",
 * MZK ones digits only. Ambiguous since Rybnik's "3_12" has the same shape, so new links always carry the city.
 */
export function cityOfSide(side: string): FleetCity {
  return side.includes("_") ? "gzm" : "bb";
}

export interface FleetApiResponse {
  stats: FleetStats;
  count: number;
  vehicles: FleetSummaryItem[];
  /** server epoch s when the body was built (GZM: from the X-Server-Time header, see fleetFetcher) */
  serverNow?: number;
  /** client-only: local epoch s when the body arrived (stamped by fleetFetcher) */
  receivedAt?: number;
}

/** client-only receive time (epoch s) keyed by FleetApiResponse so unchanged 304 payloads dedupe in SWR */
const fleetReceivedAt = new WeakMap<FleetApiResponse, number>();

/** `stats.updatedAt` on this device's clock, so a skewed device clock cannot fake a stale feed. */
export function localUpdatedAt(d: FleetApiResponse): number {
  const { updatedAt } = d.stats;
  const recv = d.receivedAt ?? fleetReceivedAt.get(d);
  return updatedAt > 0 && d.serverNow && recv ? updatedAt + (recv - d.serverNow) : updatedAt;
}

export interface VehicleDetailApiResponse {
  vehicle: FleetVehicleDetail;
}

export interface VehicleHistoryApiResponse {
  /** newest first, today excluded */
  days: FleetHistoryDay[];
  /** false while the server still reads its day files */
  complete: boolean;
}

export interface FleetTimelineResponse {
  slotSecs: number;
  points: FleetTimelinePoint[];
}

/** A request that hangs must not freeze the refresh cycle (the poll waits for it before the next one). */
const REQUEST_TIMEOUT_MS = 12_000;

/**
 * `no-cache`, not `no-store`: the browser keeps the last copy and revalidates it, so an unchanged
 * vehicle card or timeline comes back as a 304 without a body (routes that send an ETag).
 */
export const fetcher = <T>(url: string): Promise<T> =>
  fetchJSON<T>(url, { cache: "no-cache", signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
/**
 * The GZM list body is cached on the server and carries no serverNow: the clock comes in the
 * X-Server-Time header (epoch ms), which a 304 refreshes in the browser's stored response.
 */
export const fleetFetcher = async (url: string): Promise<FleetApiResponse> => {
  const r = await fetch(url, { cache: "no-cache", signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
  if (!r.ok) throw new HttpError(r.status, url);
  const d = (await r.json()) as FleetApiResponse;
  const serverMs = Number(r.headers.get("x-server-time"));
  const body: FleetApiResponse =
    d.serverNow === undefined && serverMs > 0 ? { ...d, serverNow: serverMs / 1000 } : d;
  fleetReceivedAt.set(body, Date.now() / 1000);
  return body;
};

/** The server does not know this side number (a mistyped or outdated link). */
export function isNotFound(err: unknown): boolean {
  return err instanceof HttpError && err.status === 404;
}
