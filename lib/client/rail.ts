/**
 * Pure rail helpers (Koleje Śląskie): the train's label from the feed's `trip_short_name`, the drawing constants of a
 * rail route, the replacement-bus test and the "przez" line of a departure.
 */
import { displayStopName } from "./format";

/** The operator's category before a train number on boards and in headers. */
export const TRAIN_CATEGORY = "KŚ";

/** `trip_short_name` = the number ("40124", a number that changes en route "34050/1") and an optional name. */
const TRAIN_NAME = /^(\d+(?:\/\d+)?)(?:\s+(.+))?$/;

/** "40124 Rawa" -> 40124 + Rawa, "12801 ESKO S7" -> 12801 + "ESKO S7", "40607" -> no name. A string that does not start
 *  with a number is all number (shown as it is). */
export function splitTrainName(tripName: string): { no: string; name: string | null } {
  const t = tripName.trim().replace(/\s+/g, " ");
  const m = TRAIN_NAME.exec(t);
  return m ? { no: m[1], name: m[2] ?? null } : { no: t, name: null };
}

/** "KŚ 40124 Rawa"; "" for a blank name. */
export function trainLabel(tripName: string): string {
  const { no, name } = splitTrainName(tripName);
  if (!no) return "";
  return `${TRAIN_CATEGORY} ${no}${name ? ` ${name}` : ""}`;
}

/**
 * smoothRoute's `devM` for a rail shape. Measured on output/gzm/ks/gtfs.zip shapes.txt (634 shapes, 179 735 points,
 * 2026-11-30): points 170 m apart (median; p90 585 m), bends >= 8 deg at 37 % of the vertices. With the bus value
 * (4 m) 19 % of those bends are capped into tight corners (curve radius p5 146 m); from 15 m none is, every bend is a
 * curve from leg midpoint to leg midpoint (radius median 491 m), the vertex moved p50 2.8 m, p99 7.4 m, at most 11.9 m.
 */
export const RAIL_SMOOTH_M = 15;

/**
 * snapStopsOnto's `maxOffM` for stations on a rail shape. Station (location_type 1) to its trips' shapes, same feed:
 * p99 2 m, max 26 m (12 914 shape/station pairs); the smoothing moves the line at most 11.9 m more.
 */
export const RAIL_SNAP_M = 40;

/** A replacement bus ("ZKA S1", or a call from the forecourt, platform "BUS"). */
export function isReplacementBus(line: string | null | undefined, platform?: string | null): boolean {
  return /^ZKA\b/i.test(line ?? "") || String(platform ?? "").toUpperCase() === "BUS";
}

/** "przez: A, B, C" from the server's `via`; null when there is none. */
export function viaText(via: readonly string[] | null | undefined): string | null {
  const names = (via ?? []).filter(Boolean).map(displayStopName);
  return names.length ? `przez: ${names.join(", ")}` : null;
}
