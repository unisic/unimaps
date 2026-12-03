/**
 * URL <-> view-state codec for deep links. Query params only — no new routes,
 * the App Router is untouched:
 *   ?stop=<Stop.designator>   stop sheet (designator may contain ':')
 *   &exec=<trip_execution_id> live trip (ephemeral id from /api/vehicles)
 *   &trip=<tripId>            static timetable course
 *   &map=49.82196,19.04575,13 lat,lon,zoom view
 * `exec` and `trip` are separate params on purpose: they live in different id
 * spaces (see CLAUDE.md) and heuristics telling them apart would be fragile.
 * The city marker (&city=gzm) is not part of this codec: callers add it with withCity().
 */
export interface UrlState {
  stop: string | null;
  exec: string | null;
  trip: string | null;
  map: { lat: number; lon: number; zoom: number } | null;
}

export const EMPTY_URL_STATE: UrlState = { stop: null, exec: null, trip: null, map: null };

const ID_MAX = 64;

function cleanId(v: string | null): string | null {
  if (!v) return null;
  const t = v.trim();
  return t.length > 0 && t.length <= ID_MAX ? t : null;
}

/** Parse (and validate) a location.search string; invalid parts become null. */
export function parseUrlState(search: string): UrlState {
  let p: URLSearchParams;
  try {
    p = new URLSearchParams(search);
  } catch {
    return EMPTY_URL_STATE;
  }
  let map: UrlState["map"] = null;
  const m = p.get("map");
  if (m) {
    const rawParts = m.split(",");
    if (rawParts.length === 3 && rawParts.every((x) => x.trim().length > 0)) {
      const [lat, lon, zoom] = rawParts.map(Number);
      if (
        Number.isFinite(lat) &&
        Number.isFinite(lon) &&
        Math.abs(lat) <= 90 &&
        Math.abs(lon) <= 180 &&
        Number.isFinite(zoom) &&
        zoom >= 3 &&
        zoom <= 19
      ) {
        map = { lat, lon, zoom };
      }
    }
  }
  return {
    stop: cleanId(p.get("stop")),
    exec: cleanId(p.get("exec")),
    trip: cleanId(p.get("trip")),
    map,
  };
}

/** Serialize back to a "?..." search string ("" when nothing is set). */
export function buildSearch(s: UrlState): string {
  const p = new URLSearchParams();
  if (s.stop) p.set("stop", s.stop);
  if (s.exec) p.set("exec", s.exec);
  else if (s.trip) p.set("trip", s.trip);
  if (s.map) p.set("map", `${s.map.lat.toFixed(5)},${s.map.lon.toFixed(5)},${Math.round(s.map.zoom * 100) / 100}`);
  const out = p.toString();
  return out ? `?${out}` : "";
}

/** What the state -> URL sync does with the History API on one state change. */
export interface HistoryStep {
  action: "push" | "back" | "replace" | "none";
  /** entries to go back (action "back") */
  steps: number;
  /** our entries above the one the page was entered with */
  pushed: number;
  /** the depth of the sheets that own the entry the page was entered with (a deep link's), at most the depth */
  base: number;
}

/** The history write for one sheet depth change (a trip counts 2, a stop or a journey 1, each overlay 1).
 *  `landing`: the first sync after a deep link was hydrated, whose sheets take the entry the page was entered with.
 *  `searchChanged`: the rebuilt search differs from location.search. */
export function historyStep(s: {
  prevDepth: number;
  depth: number;
  pushed: number;
  base: number;
  overlays: number;
  prevOverlays: number;
  fromPop: boolean;
  landing: boolean;
  searchChanged: boolean;
}): HistoryStep {
  const base = s.landing ? s.depth : Math.min(s.base, s.depth);
  const replace: HistoryStep = { action: s.searchChanged ? "replace" : "none", steps: 0, pushed: s.pushed, base };
  if (s.landing) return replace;
  if (s.fromPop) {
    // back closed down to the landing sheets while entries of ours remain (a sheet replaced by a deeper one, e.g.
    // nearby by a bus's trip, pushed twice): unwind them, else the next back is swallowed and the counter drifts
    if (s.depth <= base && s.pushed > 0) return { action: "back", steps: s.pushed, pushed: 0, base };
    return replace;
  }
  if (s.depth > s.prevDepth) {
    // a same-URL overlay pushes too, so back closes it
    if (!s.searchChanged && s.overlays <= s.prevOverlays) return replace;
    return { action: "push", steps: 0, pushed: s.pushed + 1, base };
  }
  if (s.depth < s.prevDepth && s.pushed > 0) {
    const steps = Math.min(s.pushed, s.prevDepth - s.depth);
    // the last entry would go while a sheet above the landing one stays (a trip opened from the map is two levels
    // on one entry, replaced by a stop): that sheet takes the lowest entry over, so back still closes it
    if (steps === s.pushed && s.depth > base) {
      // onPop's unwind repair rewrites the URL of the entry a back lands on
      return steps > 1 ? { action: "back", steps: steps - 1, pushed: 1, base } : replace;
    }
    return { action: "back", steps, pushed: s.pushed - steps, base };
  }
  return replace;
}
