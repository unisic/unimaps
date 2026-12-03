/**
 * Pre-commit MapLibre vector style optimizer (pure, testable under node:test).
 *
 * Passed to MapLibre's `transformStyle` so every change lands BEFORE the style commits and
 * BEFORE any tile worker builds geometry buckets — eliminating the post-load setLayoutProperty /
 * setFilter / setPaintProperty storm that forced MapLibre to re-parse all initial tiles.
 *
 * Also strips heavy 3D building extrusions (strictly 2D Leaflet map at pitch 0), unused
 * natural_earth world raster tiles, US highway shields, and (on low-end devices) dense minor
 * decorative layers — inspired by zbiorkom.live's streamlined 2D style, without maintaining a
 * frozen fork of OpenFreeMap's JSON.
 */

export interface VectorStyleLayer {
  id: string;
  type: string;
  source?: string;
  "source-layer"?: string;
  minzoom?: number;
  maxzoom?: number;
  filter?: unknown;
  layout?: Record<string, unknown>;
  paint?: Record<string, unknown>;
  [k: string]: unknown;
}

export interface VectorStyleSpec {
  version?: number;
  sources?: Record<string, unknown>;
  layers?: VectorStyleLayer[];
  [k: string]: unknown;
}

export interface OptimizeStyleOptions {
  /** Paint overrides by layer id (e.g. DARK_PAINT), merged before commit. */
  paint?: Record<string, Record<string, string>>;
  /** Low-end device mode: prune minor POIs, footpath labels, park outlines, and raise building minzoom. */
  pruneDetailLayers?: boolean;
}

/** Layers never useful for a Polish 2D city transit map (removed on all devices). */
const ALWAYS_DROP_LAYERS = new Set([
  "natural_earth",
  "highway-shield-us-interstate",
  "road_shield_us",
]);

/** Extra clutter & redundant casing/hatching layers pruned on low-end devices to cut draw calls & vertex work. */
const LOW_END_DROP_LAYERS = new Set([
  "poi_r20",
  "poi_r7",
  "park_outline",
  "waterway_line_label",
  "highway-name-path",
  "bridge_path_pedestrian_casing",
  "bridge_service_track_casing",
  "bridge_street_casing",
  "bridge_link_casing",
  "bridge_motorway_link_casing",
  "bridge_major_rail_hatching",
  "bridge_transit_rail_hatching",
  "tunnel_path_pedestrian",
  "tunnel_service_track_casing",
  "tunnel_street_casing",
  "tunnel_link_casing",
  "tunnel_motorway_link_casing",
  "tunnel_secondary_tertiary_casing",
  "tunnel_trunk_primary_casing",
  "tunnel_motorway_casing",
  "tunnel_major_rail_hatching",
  "tunnel_transit_rail_hatching",
  "road_service_track_casing",
  "road_minor_casing",
]);

/** Legacy-only filter operators (not valid in MapLibre expression filters). */
const LEGACY_ONLY_OPS = new Set(["!has", "!in", "none"]);
/** Comparison operators whose legacy syntax uses a bare property-name string as 1st arg. */
const COMPARE_OPS = new Set(["==", "!=", ">", ">=", "<", "<="]);

/**
 * Matches MapLibre style-spec's filter classification (`isExpressionFilter` inverted):
 * returns true only when `filter` uses legacy filter syntax that cannot be combined inside
 * modern expression `["all", ...]`. Valid expression clauses like `["has", "name"]` return false.
 */
function isLegacyFilter(filter: unknown): boolean {
  if (!Array.isArray(filter) || filter.length === 0) return false;
  const op = filter[0];
  if (typeof op !== "string") return false;
  if (LEGACY_ONLY_OPS.has(op)) return true;
  if (op === "all" || op === "any") {
    return filter.slice(1).some((sub) => isLegacyFilter(sub));
  }
  if (op === "has") {
    // Modern expression `["has", key]` (or `["has", key, obj]`) is valid unless referencing legacy `$type`/`$id`
    return filter[1] === "$type" || filter[1] === "$id";
  }
  if (op === "in") {
    // Legacy `["in", key, v1, v2, ...]` vs modern `["in", needle, haystack]` (length 3, haystack is array/expr/string)
    return typeof filter[1] === "string" && (filter.length !== 3 || (!Array.isArray(filter[2]) && typeof filter[2] !== "string"));
  }
  if (COMPARE_OPS.has(op)) {
    // Legacy `["==", "class", "shop"]` has bare property string on LHS and non-expression scalar on RHS
    return typeof filter[1] === "string" && !Array.isArray(filter[2]);
  }
  return false;
}

/** OpenFreeMap labels read `coalesce(name_en, name)`: "Warsaw", "Krakow" next to Polish street names. */
export function polishLabelExpr(expr: unknown): unknown {
  if (!Array.isArray(expr)) return expr;
  if (expr[0] === "get" && expr[1] === "name_en") return ["get", "name:pl"];
  let changed = false;
  const out = expr.map((item) => {
    const next = polishLabelExpr(item);
    if (next !== item) changed = true;
    return next;
  });
  return changed ? out : expr;
}

/** Exclude OpenFreeMap's own transit stop/station POIs so they never duplicate or collide with our markers. */
const NOT_TRANSIT_POI_FILTER = [
  "!",
  [
    "any",
    ["match", ["get", "subclass"], ["bus_stop", "bus_station", "tram_stop"], true, false],
    ["all", ["==", ["get", "class"], "railway"], ["match", ["get", "subclass"], ["station", "halt"], true, false]],
  ],
];
const NOT_TRANSIT_POI_KEY = JSON.stringify(NOT_TRANSIT_POI_FILTER);

/** True when `filter` already enforces `NOT_TRANSIT_POI_FILTER` as itself or a required `all` conjunct. */
function hasTransitExclusion(filter: unknown): boolean {
  if (!Array.isArray(filter)) return false;
  if (JSON.stringify(filter) === NOT_TRANSIT_POI_KEY) return true;
  if (filter[0] === "all") {
    for (let i = 1; i < filter.length; i++) {
      if (hasTransitExclusion(filter[i])) return true;
    }
  }
  return false;
}

export function optimizeVectorStyle<T extends VectorStyleSpec>(style: T, opts: OptimizeStyleOptions = {}): T {
  const { paint, pruneDetailLayers = false } = opts;
  const srcLayers = Array.isArray(style.layers) ? style.layers : [];
  const hasExtrudedBuildings = srcLayers.some((l) => l.type === "fill-extrusion" && l["source-layer"] === "building");

  const nextLayers: VectorStyleLayer[] = [];
  const usedSources = new Set<string>();

  for (const orig of srcLayers) {
    if (ALWAYS_DROP_LAYERS.has(orig.id)) continue;
    // Strictly 2D Leaflet map (pitch 0): 3D building extrusions multiply vertex counts & GPU depth passes for zero gain
    if (orig.type === "fill-extrusion") continue;
    if (pruneDetailLayers && LOW_END_DROP_LAYERS.has(orig.id)) continue;

    let layer: VectorStyleLayer = orig;
    const ensureClone = () => {
      if (layer === orig) layer = { ...orig };
    };

    // Keep flat 2D buildings visible above z14 once `building-3d` is stripped
    if (hasExtrudedBuildings && orig["source-layer"] === "building" && orig.type === "fill") {
      if (orig.maxzoom !== undefined) {
        ensureClone();
        delete layer.maxzoom;
      }
      if (pruneDetailLayers && (layer.minzoom === undefined || layer.minzoom < 14.5)) {
        ensureClone();
        layer.minzoom = 14.5;
      }
    } else if (pruneDetailLayers && orig["source-layer"] === "building" && orig.type === "fill") {
      if (layer.minzoom === undefined || layer.minzoom < 14.5) {
        ensureClone();
        layer.minzoom = 14.5;
      }
    }

    // Merge paint overrides (e.g. DARK_PAINT) before style commit
    const paintPatch = paint?.[orig.id];
    if (paintPatch) {
      ensureClone();
      layer.paint = { ...(orig.paint ?? {}), ...paintPatch };
    }

    // Rewrite English fallback labels to Polish
    if (orig.type === "symbol" && orig.layout && "text-field" in orig.layout) {
      const nextText = polishLabelExpr(orig.layout["text-field"]);
      if (nextText !== orig.layout["text-field"]) {
        ensureClone();
        layer.layout = { ...orig.layout, "text-field": nextText };
      }
    }

    // Strip basemap bus/tram/train stops from POI symbol layers (idempotent across style restores)
    if (orig.type === "symbol" && orig["source-layer"] === "poi") {
      if (!orig.filter) {
        ensureClone();
        layer.filter = NOT_TRANSIT_POI_FILTER;
      } else if (!hasTransitExclusion(orig.filter) && !isLegacyFilter(orig.filter)) {
        ensureClone();
        layer.filter = ["all", orig.filter, NOT_TRANSIT_POI_FILTER];
      }
    }

    if (typeof layer.source === "string") usedSources.add(layer.source);
    nextLayers.push(layer);
  }

  // Drop sources that no longer have any active layer (e.g. `ne2_shaded` raster source)
  let nextSources = style.sources;
  if (style.sources) {
    const filtered: Record<string, unknown> = {};
    let dropped = false;
    for (const [key, value] of Object.entries(style.sources)) {
      if (usedSources.has(key)) filtered[key] = value;
      else dropped = true;
    }
    if (dropped) nextSources = filtered;
  }

  return {
    ...style,
    ...(nextSources ? { sources: nextSources } : {}),
    layers: nextLayers,
  };
}
