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

/** Legacy MapLibre filter operators that cannot be mixed inside modern `["all", ...]` expressions. */
const LEGACY_FILTER_OPS = new Set(["==", "!=", ">", ">=", "<", "<=", "in", "!in", "has", "!has", "all", "any", "none"]);

function isLegacyFilter(filter: unknown): boolean {
  if (!Array.isArray(filter) || filter.length === 0) return false;
  const op = filter[0];
  if (typeof op !== "string") return false;
  if (op === "all" || op === "any" || op === "none") {
    return filter.slice(1).some((sub) => isLegacyFilter(sub));
  }
  // In legacy filters the 2nd operand is a bare property name string (e.g. `["==", "class", "bus"]`),
  // whereas expression filters wrap property access in `["get", "class"]` or `["geometry-type"]`.
  if (LEGACY_FILTER_OPS.has(op) && filter.length >= 2 && typeof filter[1] === "string") {
    if (op === "has" || op === "!has") return filter[1] !== "$type" && !Array.isArray(filter[1]);
    return true;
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

    // Strip basemap bus/tram/train stops from POI symbol layers
    if (orig.type === "symbol" && orig["source-layer"] === "poi") {
      if (!orig.filter) {
        ensureClone();
        layer.filter = NOT_TRANSIT_POI_FILTER;
      } else if (!isLegacyFilter(orig.filter)) {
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
