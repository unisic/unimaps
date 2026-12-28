import { pointAt, preparePolyline, projectOnPolyline, segMeters } from "../shared/polyline";
import { CITY, cityOfId, getPageCity, inRegion, type City } from "./city";
import { transitMode, type TransitMode } from "./format";
import type { ConnectionItinerary, ConnectionLeg, JourneyLegResolved, LatLng, WalkAnswer, WalkSpot } from "./types";

/** The network a leg rides: on a region page a journey crosses networks and the leg's trip id names its own;
 *  everywhere else it is the page's. */
export const legCity = (leg: Pick<ConnectionLeg, "tripId">, page: City = getPageCity()): City =>
  inRegion(page) ? cityOfId(String(leg.tripId)) : page;

/** Bus, tram, trolleybus or train, from the leg's GTFS route type; a rail network's leg is a train whatever it says. */
export const legMode = (leg: Pick<ConnectionLeg, "tripId" | "operator" | "vehicle_type">, page?: City): TransitMode =>
  CITY[legCity(leg, page)].rail ? "train" : transitMode(leg.operator, leg.vehicle_type);

/** A leg on the map: its road geometry once routed, its stops joined until then. */
export const legPoints = (l: JourneyLegResolved): LatLng[] =>
  l.routed && l.routed.length >= 2
    ? l.routed
    : (l.leg.stops?.flatMap((s): LatLng[] => (s.lat != null && s.lon != null ? [[s.lat, s.lon]] : [])) ?? []);

/** The way on foot as a journey without rides, so the result list, the map and the journey sheet take it like any other. */
export const walkItinerary = (w: WalkAnswer): ConnectionItinerary => ({
  type: "walk",
  departureTime: w.departureTime,
  arrivalTime: w.arrivalTime,
  departureSecs: w.departureSecs,
  arrivalSecs: w.arrivalSecs,
  totalDurationMins: w.mins,
  transfersCount: 0,
  walkMinutes: w.mins,
  walkMetres: w.metres,
  accessWalkMins: w.mins,
  accessFrom: w.from,
  egressTo: w.to,
  date: w.date,
  legs: [],
});

/** One walk of a journey on the map. */
export interface JourneyWalk {
  key: string;
  a: LatLng;
  b: LatLng;
  /** the legs it joins: before the first ride `[0]`, after the last one its index, between two both, none without rides */
  legs: number[];
}

const spotAt = (s?: WalkSpot): LatLng | null => (s ? [s.lat, s.lon] : null);
const stopAt = (leg: ConnectionLeg | undefined, end: 0 | -1): LatLng | null => {
  const s = leg?.stops?.at(end);
  return s?.lat != null && s.lon != null ? [s.lat, s.lon] : null;
};

/** Every walk with both ends known: to the first stop, between rides, from the last stop, or the whole way. */
export function journeyWalks(it: ConnectionItinerary): JourneyWalk[] {
  const { legs } = it;
  const last = legs.length - 1;
  const out: JourneyWalk[] = [];
  const add = (key: string, a: LatLng | null, b: LatLng | null, on: number[]) => {
    if (a && b) out.push({ key, a, b, legs: on });
  };
  if (last < 0) add("whole", spotAt(it.accessFrom), spotAt(it.egressTo), []);
  else {
    if (it.accessWalkMins) add("access", spotAt(it.accessFrom), stopAt(legs[0], 0), [0]);
    legs.forEach((leg, i) => {
      if (i > 0 && leg.walkMins) add(String(i - 1), stopAt(legs[i - 1], -1), stopAt(leg, 0), [i - 1, i]);
    });
    if (it.egressWalkMins) add("egress", stopAt(legs[last], -1), spotAt(it.egressTo), [last]);
  }
  return out;
}

/** One piece of a journey's strip: a ride on a leg, a walk, or a wait at a transfer stop. */
export type JourneySegment =
  | { kind: "ride"; mins: number; leg: ConnectionLeg }
  | { kind: "walk"; mins: number }
  | { kind: "wait"; mins: number };

/** The journey in order, each piece with its minutes (rides at least 1): access walk, rides, the walk and the
 *  wait of each transfer, egress walk. */
export function journeySegments(it: ConnectionItinerary): JourneySegment[] {
  const out: JourneySegment[] = [];
  if (it.accessWalkMins) out.push({ kind: "walk", mins: it.accessWalkMins });
  it.legs.forEach((leg, i) => {
    if (i > 0) {
      const walk = leg.walkMins ?? 0;
      const wait = Math.round((leg.departureSecs - it.legs[i - 1].arrivalSecs) / 60) - walk;
      if (walk > 0) out.push({ kind: "walk", mins: walk });
      if (wait > 0) out.push({ kind: "wait", mins: wait });
    }
    out.push({ kind: "ride", mins: Math.max(1, Math.round((leg.arrivalSecs - leg.departureSecs) / 60)), leg });
  });
  if (it.egressWalkMins) out.push({ kind: "walk", mins: it.egressWalkMins });
  return out;
}

/** Same lines between the same poles: one route on the map, whatever the departure time. */
export const routeKey = (it: ConnectionItinerary): string =>
  it.legs.map((l) => `${l.line}|${l.fromStopId}|${l.toStopId}`).join(">");

/** The first itinerary of each distinct route, in list order, at most `max`. */
export function distinctRoutes(list: readonly ConnectionItinerary[], max: number): ConnectionItinerary[] {
  const seen = new Set<string>();
  const out: ConnectionItinerary[] = [];
  for (const it of list) {
    if (out.length >= max) break;
    const k = routeKey(it);
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(it);
  }
  return out;
}

/* along a leg, in order of preference: its middle carries the line number, its ends the pins */
const CALLOUT_AT = [0.25, 0.75, 0.375, 0.625];

/** Where each route's travel-time callout sits, given its legs' polylines: one point per route, null for a route
 *  with no drawable leg. Routes are placed in order, each on the spot of its longer legs that keeps clear of the
 *  callouts placed before it and, among those, lies farthest from the other routes: where the routes part, and
 *  spread along the road they share. Alone, a route takes the first quarter of its longest leg. */
export function calloutAnchors(routes: readonly (readonly LatLng[][])[]): (LatLng | null)[] {
  // Keep each leg separate so disconnected transfer legs never form a phantom straight line between stops.
  const sparse = routes.map((legs) =>
    legs.flatMap((pts) => {
      if (pts.length < 2) return [];
      const step = Math.ceil(pts.length / 48) || 1;
      const pl = preparePolyline(pts.filter((_, i) => i % step === 0 || i === pts.length - 1));
      return pl ? [pl] : [];
    }),
  );
  let south = Infinity;
  let west = Infinity;
  let north = -Infinity;
  let east = -Infinity;
  for (const legs of routes)
    for (const pts of legs)
      for (const [lat, lon] of pts) {
        south = Math.min(south, lat);
        west = Math.min(west, lon);
        north = Math.max(north, lat);
        east = Math.max(east, lon);
      }
  // how far a callout reaches: a fifth of what the routes span, a little over its width on a phone's map framed
  // around them
  const reach = (south <= north ? segMeters(south, west, north, east) / 5 : 0) || 1;
  const near = (m: number) => Math.min(m, reach) / reach;
  const placed: LatLng[] = [];
  return routes.map((legs, r) => {
    // longest leg first: on a tie (a route alone) the first candidate stays
    const lines = legs.flatMap((pts) => preparePolyline(pts) ?? []).sort((a, b) => b.length - a.length);
    let best: LatLng | null = null;
    let bestScore = -1;
    // a leg much shorter than the longest is a hop between pins: no room for a callout
    for (const pl of lines.filter((l) => l.length >= lines[0].length / 4)) {
      for (const f of CALLOUT_AT) {
        const p = pointAt(pl, pl.length * f);
        const apart = Math.min(Infinity, ...placed.map((q) => segMeters(p.lat, p.lon, q[0], q[1])));
        let own = 0;
        sparse.forEach((otherLegs, i) => {
          if (i === r || !otherLegs.length) return;
          let minD = reach;
          for (const o of otherLegs) {
            const d = projectOnPolyline(o, p.lat, p.lon)?.d;
            if (d != null && d < minD) minD = d;
          }
          own += near(minD);
        });
        // clear of the other callouts first, then away from the other routes (each counts: a twin route must
        // not hide that a third one parts here)
        const score = 2 * near(apart) + own / Math.max(1, routes.length - 1);
        if (score > bestScore) {
          best = [p.lat, p.lon];
          bestScore = score;
        }
      }
    }
    if (best) placed.push(best);
    return best;
  });
}
