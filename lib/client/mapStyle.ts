/**
 * The basemap's own MapLibre style: one layer list over OpenFreeMap's OpenMapTiles vector tiles, painted by one of
 * two palettes ("kb" light, "dark"), built in code so both variants share every id, filter and zoom by construction.
 * The map is ground under the transit data: calm fills, roads as a hierarchy, rail and tram visible, Polish names
 * on a halo, no stop, station or halt of its own (StopsLayer draws ours), no sprite, no per-frame CSS filter.
 * Every zoom here is a GL zoom: maplibre-gl-leaflet runs the GL map at the Leaflet zoom minus 1 (512 px tiles).
 * The grounds are mirrored as --map-ground in app/globals.css (test/map-style.test.ts keeps them equal).
 */
import type { ExpressionSpecification, FilterSpecification, LayerSpecification, StyleSpecification } from "maplibre-gl";

import type { BaseLayerId } from "@/components/topbar";

/** A low-zoom and a full-zoom tone, interpolated over the layer's own zoom pair. */
type Ramp = readonly [lo: string, hi: string];

export interface Palette {
  ground: string;
  urban: string;
  industrial: string;
  park: string;
  wood: string;
  grass: string;
  cemetery: string;
  water: string;
  waterway: string;
  building: string;
  buildingOutline: string;
  runway: string;
  motorway: Ramp;
  primary: Ramp;
  sectert: Ramp;
  minor: Ramp;
  service: Ramp;
  casingMotorway: string;
  casingPrimary: string;
  casingSectert: string;
  casingMinor: string;
  casingService: string;
  bridgeCasing: string;
  tunnelFill: string;
  tunnelCasing: string;
  path: string;
  pedestrian: string;
  pedestrianOutline: string;
  rail: Ramp;
  railTies: string;
  railService: string;
  transit: Ramp;
  tram: Ramp;
  tunnelRail: string;
  boundaryCountry: string;
  boundaryState: string;
  /** cities and towns */
  t1: string;
  /** villages, major road names */
  t2: string;
  /** districts, minor road names, road numbers, places of interest */
  t3: string;
  waterLabel: string;
  halo: string;
}

export const PALETTE: Record<BaseLayerId, Palette> = {
  kb: {
    ground: "#efeef3",
    urban: "#e5e3ec",
    industrial: "#e8e5eb",
    park: "#d9ead3",
    wood: "#d2e4cc",
    grass: "#dce9d6",
    cemetery: "#dde5d9",
    water: "#bcd3ea",
    waterway: "#a3c1df",
    building: "#e3e1e9",
    buildingOutline: "#d5d2dd",
    runway: "#dcdae2",
    motorway: ["#aeaabc", "#ffffff"],
    primary: ["#c2bfcd", "#ffffff"],
    sectert: ["#cfccd8", "#ffffff"],
    minor: ["#d9d7e0", "#ffffff"],
    service: ["#dfdde5", "#fbfbfc"],
    casingMotorway: "#a9a5b7",
    casingPrimary: "#bdb9c9",
    casingSectert: "#cbc8d5",
    casingMinor: "#d4d1dd",
    casingService: "#d9d7e1",
    bridgeCasing: "#9f9bb0",
    tunnelFill: "#f4f3f7",
    tunnelCasing: "#c4c0cf",
    path: "#aeaabd",
    pedestrian: "#f7f6fa",
    pedestrianOutline: "#dcdae3",
    rail: ["#b8b4c4", "#9a96a8"],
    railTies: "#ffffff",
    railService: "#c4c1ce",
    transit: ["#a8a4b6", "#837e95"],
    tram: ["#b1adbf", "#8f8aa0"],
    tunnelRail: "#b7b3c3",
    boundaryCountry: "#aaa2c2",
    boundaryState: "#c9c3d6",
    t1: "#1c1a23",
    t2: "#3d3a47",
    t3: "#5c5869",
    waterLabel: "#2e5780",
    halo: "#ffffff",
  },
  dark: {
    ground: "#131218",
    urban: "#1a1920",
    industrial: "#1b1a1f",
    park: "#16201b",
    wood: "#14201a",
    grass: "#17211b",
    cemetery: "#18201c",
    water: "#142030",
    waterway: "#1b2b3e",
    building: "#1d1c24",
    buildingOutline: "#26252f",
    runway: "#23222b",
    motorway: ["#42404f", "#514e60"],
    primary: ["#373542", "#423f4e"],
    sectert: ["#2d2b37", "#363440"],
    minor: ["#24232b", "#2b2a33"],
    service: ["#1f1e26", "#26252e"],
    casingMotorway: "#0b0a0f",
    casingPrimary: "#0b0a0f",
    casingSectert: "#0b0a0f",
    casingMinor: "#0b0a0f",
    casingService: "#0b0a0f",
    bridgeCasing: "#050408",
    tunnelFill: "#1c1b23",
    tunnelCasing: "#2c2a35",
    path: "#4b4858",
    pedestrian: "#1b1a21",
    pedestrianOutline: "#26252e",
    rail: ["#3b3947", "#5d5a6c"],
    railTies: "#131218",
    railService: "#34323e",
    transit: ["#4b4859", "#716c84"],
    tram: ["#454253", "#67637a"],
    tunnelRail: "#3a3845",
    boundaryCountry: "#5f5775",
    boundaryState: "#3a3549",
    t1: "#f1eff6",
    t2: "#cdcad6",
    t3: "#a29eae",
    waterLabel: "#86abd0",
    halo: "#131218",
  },
};

const SOURCE = "openmaptiles";
const FONT = { regular: ["Noto Sans Regular"], bold: ["Noto Sans Bold"], italic: ["Noto Sans Italic"] };

/* road widths in px at the GL zooms in Z, exponential 1.5; CW is the casing on each side */
type RoadGroup = "motorway" | "primary" | "sectert" | "minor" | "service";
const Z = [5, 8, 11, 13, 15, 17, 18];
const W: Record<RoadGroup | "path", number[]> = {
  motorway: [0.7, 1.2, 2.4, 4, 8, 18, 26],
  primary: [0.3, 0.8, 2, 3.4, 7, 15, 22],
  sectert: [0, 0.4, 1.3, 2.6, 5.5, 12, 18],
  minor: [0, 0, 0.5, 1.4, 4, 9.5, 14],
  service: [0, 0, 0, 0.6, 2, 5, 8],
  path: [0, 0, 0, 0.6, 1, 1.8, 2.4],
};
const CW: Record<RoadGroup, number[]> = {
  motorway: [0, 0.6, 1, 1.1, 1.2, 1.5, 1.5],
  primary: [0, 0, 0.8, 1, 1.1, 1.3, 1.3],
  sectert: [0, 0, 0.6, 0.8, 1, 1.2, 1.2],
  minor: [0, 0, 0, 0.6, 0.8, 1, 1],
  service: [0, 0, 0, 0, 0.6, 0.8, 0.8],
};
/** the zoom pair over which a road class's fill steps from its low-zoom tone to its full one */
const ROAD_RAMP_Z: Record<RoadGroup, readonly [number, number]> = {
  motorway: [9, 10],
  primary: [10.5, 11.5],
  sectert: [11.5, 12.5],
  minor: [13, 14],
  service: [13, 14],
};

const r2 = (v: number) => Math.round(v * 100) / 100;
const casingW = (g: RoadGroup) => W[g].map((w, i) => r2(w + 2 * CW[g][i]));

const LINE: ExpressionSpecification = ["match", ["geometry-type"], ["LineString", "MultiLineString"], true, false];
const POLY: ExpressionSpecification = ["match", ["geometry-type"], ["Polygon", "MultiPolygon"], true, false];
const POINT: ExpressionSpecification = ["match", ["geometry-type"], ["Point", "MultiPoint"], true, false];
const NOT_TUNNEL: ExpressionSpecification = ["!=", ["get", "brunnel"], "tunnel"];
const TUNNEL: ExpressionSpecification = ["==", ["get", "brunnel"], "tunnel"];
const BRIDGE: ExpressionSpecification = ["==", ["get", "brunnel"], "bridge"];
const cls = (...values: string[]): ExpressionSpecification => ["match", ["get", "class"], values, true, false];
/** minor streets, busways and pedestrian streets: one width and colour */
const MINOR: ExpressionSpecification = ["any", cls("minor", "busway"), ["all", ["==", ["get", "class"], "path"], ["==", ["get", "subclass"], "pedestrian"]]];
const NAME: ExpressionSpecification = ["coalesce", ["get", "name:pl"], ["get", "name:latin"], ["get", "name"]];
const RANK: ExpressionSpecification = ["coalesce", ["get", "rank"], 99];
/* a whitelist, so no bus stop, tram stop, bus station, railway station or halt can get in (ours are drawn above) */
const POI: FilterSpecification = [
  "all",
  POINT,
  ["has", "name"],
  [
    "any",
    cls("hospital", "college", "town_hall", "stadium", "museum", "theatre", "cinema", "castle", "attraction", "library", "place_of_worship"),
    ["all", ["==", ["get", "class"], "shop"], ["==", ["get", "subclass"], "mall"]],
  ],
];

const linear = (...stops: (number | string)[]): ExpressionSpecification => ["interpolate", ["linear"], ["zoom"], ...stops];
const exp = (base: number, ...stops: (number | ExpressionSpecification)[]): ExpressionSpecification => [
  "interpolate",
  ["exponential", base],
  ["zoom"],
  ...stops,
];
const fadeIn = (from: number, to: number) => linear(from, 0, to, 1);
const ramp = (g: RoadGroup, [lo, hi]: Ramp) => linear(ROAD_RAMP_Z[g][0], lo, ROAD_RAMP_Z[g][1], hi);
/** a width per Z stop, exponential 1.5 */
const widths = (at: (i: number) => number | ExpressionSpecification) => exp(1.5, ...Z.flatMap((z, i) => [z, at(i)]));
/** a slip road (ramp=1) is drawn at 0.6 of its class's width */
const withRamp = (v: number): number | ExpressionSpecification => (v ? ["case", ["==", ["get", "ramp"], 1], r2(v * 0.6), v] : 0);
/** a value per road group by class, for the layers that draw several groups at once (tunnels, bridges) */
const byClass = (value: (g: RoadGroup | "path") => number | string, fallback: number | string): ExpressionSpecification => [
  "match",
  ["get", "class"],
  ["motorway", "trunk"], value("motorway"),
  ["primary"], value("primary"),
  ["secondary", "tertiary"], value("sectert"),
  ["minor", "busway"], value("minor"),
  ["service"], value("service"),
  ["path", "track"], value("path"),
  fallback,
];

const ROUND = { "line-join": "round", "line-cap": "round" } as const;
const BUTT = { "line-join": "round", "line-cap": "butt" } as const;
const LINE_LABEL = {
  "symbol-placement": "line",
  "text-rotation-alignment": "map",
  "text-pitch-alignment": "viewport",
  "text-max-angle": 30,
} as const;
const label = (p: Palette, color: string, haloWidth: number) => ({
  "text-color": color,
  "text-halo-color": p.halo,
  "text-halo-width": haloWidth,
  "text-halo-blur": 0.25,
});

const ROAD_CLASSES = ["motorway", "trunk", "primary", "secondary", "tertiary", "minor", "busway", "service"];

function layers(p: Palette): LayerSpecification[] {
  const src = { source: SOURCE } as const;
  const roadsBy = (filter: ExpressionSpecification): FilterSpecification => ["all", LINE, NOT_TUNNEL, filter];
  const transitColor = (at: 0 | 1): ExpressionSpecification => ["match", ["get", "subclass"], "tram", p.tram[at], p.transit[at]];
  const transitWidth = (tram: number, other: number): ExpressionSpecification => ["match", ["get", "subclass"], "tram", tram, other];
  const transitWidths = [
    11, transitWidth(0.5, 0.9),
    14, transitWidth(0.9, 1.4),
    16, transitWidth(1.4, 2),
    18, transitWidth(2, 2.8),
  ];

  return [
    { id: "background", type: "background", paint: { "background-color": p.ground } },
    {
      id: "landcover", type: "fill", ...src, "source-layer": "landcover", minzoom: 5,
      filter: cls("wood", "grass", "wetland"),
      paint: {
        "fill-color": ["match", ["get", "class"], "wood", p.wood, p.grass],
        "fill-opacity": linear(5, 0.55, 10, 0.85, 13, 1),
        "fill-antialias": false,
      },
    },
    {
      id: "landuse_urban", type: "fill", ...src, "source-layer": "landuse", minzoom: 5, maxzoom: 13.5,
      filter: cls("residential", "suburb", "neighbourhood"),
      paint: { "fill-color": p.urban, "fill-opacity": linear(11, 1, 13.5, 0), "fill-antialias": false },
    },
    {
      id: "landuse_industrial", type: "fill", ...src, "source-layer": "landuse", minzoom: 10,
      filter: cls("industrial", "commercial", "retail", "garages", "railway", "dam", "quarry"),
      paint: { "fill-color": p.industrial, "fill-antialias": false },
    },
    {
      id: "landuse_leisure", type: "fill", ...src, "source-layer": "landuse", minzoom: 11,
      filter: cls("cemetery", "pitch", "playground", "stadium", "track", "park"),
      paint: { "fill-color": ["match", ["get", "class"], "cemetery", p.cemetery, p.park], "fill-antialias": false },
    },
    {
      id: "park", type: "fill", ...src, "source-layer": "park", minzoom: 9,
      filter: cls("public_park", "park", "garden"),
      paint: { "fill-color": p.park, "fill-opacity": linear(9, 0.6, 12, 1), "fill-antialias": false },
    },
    { id: "water", type: "fill", ...src, "source-layer": "water", filter: NOT_TUNNEL, paint: { "fill-color": p.water } },
    {
      id: "waterway", type: "line", ...src, "source-layer": "waterway", minzoom: 8,
      filter: ["all", LINE, NOT_TUNNEL, cls("river", "canal", "stream")],
      layout: ROUND,
      paint: {
        "line-color": p.waterway,
        "line-width": exp(
          1.4,
          ...[[8, 0.6, 0.2], [12, 1.4, 0.5], [15, 3, 1], [18, 6, 2]].flatMap(([z, big, small]): (number | ExpressionSpecification)[] => [
            z,
            ["match", ["get", "class"], ["river", "canal"], big, small],
          ]),
        ),
      },
    },
    {
      id: "aeroway_runway", type: "line", ...src, "source-layer": "aeroway", minzoom: 10,
      filter: ["all", LINE, cls("runway", "taxiway")],
      layout: BUTT,
      paint: {
        "line-color": p.runway,
        "line-width": exp(
          1.5,
          ...[[10, 1, 0.4], [13, 4, 1.2], [15, 14, 4], [18, 45, 12]].flatMap(([z, runway, taxiway]): (number | ExpressionSpecification)[] => [
            z,
            ["match", ["get", "class"], "runway", runway, taxiway],
          ]),
        ),
      },
    },
    {
      id: "building", type: "fill", ...src, "source-layer": "building", minzoom: 13,
      paint: {
        "fill-color": p.building,
        "fill-outline-color": p.buildingOutline,
        "fill-opacity": linear(13, 0.4, 14.5, 1),
        "fill-antialias": true,
      },
    },
    {
      id: "tunnel_road_casing", type: "line", ...src, "source-layer": "transportation", minzoom: 11,
      filter: ["all", LINE, TUNNEL, cls(...ROAD_CLASSES)],
      layout: BUTT,
      paint: {
        "line-color": p.tunnelCasing,
        "line-width": widths((i) => byClass((g) => (g === "path" ? 0 : casingW(g)[i]), 0)),
        "line-dasharray": [0.5, 0.3],
      },
    },
    {
      id: "tunnel_road", type: "line", ...src, "source-layer": "transportation", minzoom: 11,
      filter: ["all", LINE, TUNNEL, cls(...ROAD_CLASSES)],
      layout: ROUND,
      paint: { "line-color": p.tunnelFill, "line-width": widths((i) => byClass((g) => W[g][i], 0)) },
    },
    {
      id: "tunnel_rail", type: "line", ...src, "source-layer": "transportation", minzoom: 12,
      filter: ["all", LINE, TUNNEL, cls("rail", "transit")],
      layout: BUTT,
      paint: { "line-color": p.tunnelRail, "line-width": exp(1.4, 12, 0.8, 15, 1.2, 18, 2), "line-dasharray": [2, 2] },
    },
    {
      id: "road_area", type: "fill", ...src, "source-layer": "transportation", minzoom: 13,
      filter: POLY,
      paint: { "fill-color": p.pedestrian, "fill-outline-color": p.pedestrianOutline, "fill-antialias": true },
    },
    {
      id: "road_path", type: "line", ...src, "source-layer": "transportation", minzoom: 14,
      filter: roadsBy(["all", cls("path", "track"), ["!=", ["get", "subclass"], "pedestrian"]]),
      layout: BUTT,
      paint: { "line-color": p.path, "line-width": widths((i) => W.path[i]), "line-dasharray": [2.5, 1.5] },
    },
    {
      id: "road_service_casing", type: "line", ...src, "source-layer": "transportation", minzoom: 14.5,
      filter: roadsBy(cls("service")),
      layout: ROUND,
      paint: { "line-color": p.casingService, "line-width": widths((i) => casingW("service")[i]), "line-opacity": fadeIn(14.5, 15.5) },
    },
    {
      id: "road_minor_casing", type: "line", ...src, "source-layer": "transportation", minzoom: 13,
      filter: roadsBy(MINOR),
      layout: ROUND,
      paint: { "line-color": p.casingMinor, "line-width": widths((i) => casingW("minor")[i]), "line-opacity": fadeIn(13, 14) },
    },
    {
      id: "road_sectert_casing", type: "line", ...src, "source-layer": "transportation", minzoom: 11.5,
      filter: roadsBy(cls("secondary", "tertiary")),
      layout: ROUND,
      paint: { "line-color": p.casingSectert, "line-width": widths((i) => withRamp(casingW("sectert")[i])), "line-opacity": fadeIn(11.5, 12.5) },
    },
    {
      id: "road_primary_casing", type: "line", ...src, "source-layer": "transportation", minzoom: 10.5,
      filter: roadsBy(cls("primary")),
      layout: ROUND,
      paint: { "line-color": p.casingPrimary, "line-width": widths((i) => withRamp(casingW("primary")[i])), "line-opacity": fadeIn(10.5, 11.5) },
    },
    {
      id: "road_motorway_casing", type: "line", ...src, "source-layer": "transportation", minzoom: 9,
      filter: roadsBy(cls("motorway", "trunk")),
      layout: ROUND,
      paint: { "line-color": p.casingMotorway, "line-width": widths((i) => withRamp(casingW("motorway")[i])), "line-opacity": fadeIn(9, 10) },
    },
    {
      id: "road_service", type: "line", ...src, "source-layer": "transportation", minzoom: 13,
      filter: roadsBy(cls("service")),
      layout: ROUND,
      paint: { "line-color": ramp("service", p.service), "line-width": widths((i) => W.service[i]) },
    },
    {
      id: "road_minor", type: "line", ...src, "source-layer": "transportation", minzoom: 11,
      filter: roadsBy(MINOR),
      layout: ROUND,
      paint: { "line-color": ramp("minor", p.minor), "line-width": widths((i) => W.minor[i]) },
    },
    {
      id: "road_sectert", type: "line", ...src, "source-layer": "transportation", minzoom: 9,
      filter: roadsBy(cls("secondary", "tertiary")),
      layout: ROUND,
      paint: { "line-color": ramp("sectert", p.sectert), "line-width": widths((i) => withRamp(W.sectert[i])) },
    },
    {
      id: "road_primary", type: "line", ...src, "source-layer": "transportation", minzoom: 6.5,
      filter: roadsBy(cls("primary")),
      layout: ROUND,
      paint: { "line-color": ramp("primary", p.primary), "line-width": widths((i) => withRamp(W.primary[i])) },
    },
    {
      id: "road_motorway", type: "line", ...src, "source-layer": "transportation", minzoom: 5,
      filter: roadsBy(cls("motorway", "trunk")),
      layout: ROUND,
      paint: { "line-color": ramp("motorway", p.motorway), "line-width": widths((i) => withRamp(W.motorway[i])) },
    },
    {
      id: "rail_service", type: "line", ...src, "source-layer": "transportation", minzoom: 14,
      filter: roadsBy(["all", cls("rail"), ["has", "service"]]),
      layout: BUTT,
      paint: { "line-color": p.railService, "line-width": exp(1.4, 14, 0.6, 16, 1, 18, 1.6) },
    },
    {
      id: "rail_main", type: "line", ...src, "source-layer": "transportation", minzoom: 8,
      filter: roadsBy(["all", cls("rail"), ["!", ["has", "service"]]]),
      layout: BUTT,
      paint: { "line-color": linear(8, p.rail[0], 12, p.rail[1]), "line-width": exp(1.4, 8, 0.6, 11, 1, 13, 1.6, 15, 2.6, 17, 3.6, 18, 4.2) },
    },
    {
      id: "rail_main_ties", type: "line", ...src, "source-layer": "transportation", minzoom: 13.5,
      filter: roadsBy(["all", cls("rail"), ["!", ["has", "service"]]]),
      layout: BUTT,
      paint: { "line-color": p.railTies, "line-width": exp(1.4, 13.5, 0.6, 15, 1.2, 17, 2, 18, 2.4), "line-dasharray": [3, 3] },
    },
    {
      id: "rail_transit", type: "line", ...src, "source-layer": "transportation", minzoom: 11,
      filter: roadsBy(cls("transit")),
      layout: BUTT,
      paint: { "line-color": ["interpolate", ["linear"], ["zoom"], 11, transitColor(0), 15, transitColor(1)], "line-width": exp(1.4, ...transitWidths) },
    },
    {
      id: "bridge_casing", type: "line", ...src, "source-layer": "transportation", minzoom: 14,
      filter: ["all", LINE, BRIDGE, cls(...ROAD_CLASSES, "path", "track")],
      layout: BUTT,
      paint: {
        "line-color": p.bridgeCasing,
        "line-width": widths((i) => byClass((g) => r2(g === "path" ? W.path[i] + 2 : casingW(g)[i] + 1), 0)),
      },
    },
    {
      id: "bridge_road", type: "line", ...src, "source-layer": "transportation", minzoom: 14,
      filter: ["all", LINE, BRIDGE, cls(...ROAD_CLASSES, "path", "track")],
      layout: ROUND,
      paint: {
        // bridges start at 14, where every fill ramp has reached its full tone
        "line-color": byClass((g) => p[g === "path" ? "minor" : g][1], p.minor[1]),
        "line-width": widths((i) => byClass((g) => W[g][i], 0)),
      },
    },
    {
      id: "bridge_transit", type: "line", ...src, "source-layer": "transportation", minzoom: 14,
      filter: ["all", LINE, BRIDGE, cls("transit")],
      layout: BUTT,
      paint: { "line-color": transitColor(1), "line-width": exp(1.4, ...transitWidths) },
    },
    {
      id: "boundary_state", type: "line", ...src, "source-layer": "boundary", minzoom: 5, maxzoom: 13,
      filter: ["all", ["==", ["get", "admin_level"], 4], ["!=", ["get", "maritime"], 1]],
      layout: BUTT,
      paint: { "line-color": p.boundaryState, "line-width": linear(5, 0.6, 10, 1, 13, 1.4), "line-dasharray": [3, 2] },
    },
    {
      id: "boundary_country", type: "line", ...src, "source-layer": "boundary",
      filter: ["all", ["==", ["get", "admin_level"], 2], ["!=", ["get", "maritime"], 1], ["!=", ["get", "disputed"], 1]],
      layout: ROUND,
      paint: { "line-color": p.boundaryCountry, "line-width": linear(5, 1, 10, 1.6, 15, 2.4) },
    },
    {
      id: "waterway_label", type: "symbol", ...src, "source-layer": "waterway", minzoom: 12,
      filter: ["all", LINE, cls("river", "canal"), ["has", "name"]],
      layout: {
        ...LINE_LABEL,
        "text-field": NAME,
        "text-font": FONT.italic,
        "text-size": linear(12, 10.5, 16, 12.5),
        "text-letter-spacing": 0.08,
        "symbol-spacing": 400,
      },
      paint: label(p, p.waterLabel, 1.3),
    },
    {
      id: "water_label", type: "symbol", ...src, "source-layer": "water_name", minzoom: 9,
      filter: ["all", POINT, ["has", "name"]],
      layout: {
        "text-field": NAME,
        "text-font": FONT.italic,
        "text-size": linear(9, 10.5, 13, 12, 16, 13.5),
        "text-letter-spacing": 0.05,
        "text-max-width": 6,
        "text-padding": 4,
      },
      paint: label(p, p.waterLabel, 1.3),
    },
    {
      id: "poi_label", type: "symbol", ...src, "source-layer": "poi", minzoom: 16,
      filter: POI,
      layout: {
        "text-field": NAME,
        "text-font": FONT.regular,
        "text-size": linear(16, 10.5, 18, 11.5),
        "text-letter-spacing": 0.01,
        "text-max-width": 8,
        "text-padding": 6,
        "symbol-sort-key": RANK,
      },
      paint: label(p, p.t3, 1.3),
    },
    {
      id: "road_ref", type: "symbol", ...src, "source-layer": "transportation_name", minzoom: 7, maxzoom: 13.5,
      filter: ["all", LINE, cls("motorway", "trunk", "primary"), ["has", "ref"], ["<=", ["get", "ref_length"], 6]],
      layout: {
        ...LINE_LABEL,
        // a road number stays upright: it is a tag on the road, not a name along it
        "text-rotation-alignment": "viewport",
        "text-field": ["get", "ref"],
        "text-font": FONT.bold,
        "text-size": linear(7, 9.5, 12, 10.5),
        "text-letter-spacing": 0.05,
        "symbol-spacing": 450,
        "text-padding": 4,
      },
      paint: label(p, p.t3, 1.4),
    },
    {
      id: "road_label_minor", type: "symbol", ...src, "source-layer": "transportation_name", minzoom: 14,
      filter: ["all", LINE, ["any", MINOR, cls("service")], ["has", "name"]],
      layout: {
        ...LINE_LABEL,
        "text-field": NAME,
        "text-font": FONT.regular,
        "text-size": linear(14, 10, 16, 11.5, 18, 12.5),
        "text-letter-spacing": 0.02,
        "symbol-spacing": 250,
        "text-padding": 2,
      },
      paint: label(p, p.t3, 1.3),
    },
    {
      id: "road_label_major", type: "symbol", ...src, "source-layer": "transportation_name", minzoom: 11.5,
      filter: ["all", LINE, cls("motorway", "trunk", "primary", "secondary", "tertiary"), ["has", "name"]],
      layout: {
        ...LINE_LABEL,
        "text-field": NAME,
        "text-font": FONT.regular,
        "text-size": linear(11.5, 10.5, 14, 11.5, 16, 13, 18, 14),
        "text-letter-spacing": 0.02,
        "symbol-spacing": 300,
        "text-padding": 2,
      },
      paint: label(p, p.t2, 1.4),
    },
    {
      id: "place_neighbourhood", type: "symbol", ...src, "source-layer": "place", minzoom: 11.5, maxzoom: 16.5,
      filter: cls("suburb", "quarter", "neighbourhood", "hamlet"),
      layout: {
        "text-field": NAME,
        "text-font": FONT.bold,
        "text-transform": "uppercase",
        "text-size": linear(11.5, 9.5, 14, 10.5, 16, 11.5),
        "text-letter-spacing": 0.08,
        "text-max-width": 7,
        "text-padding": 4,
      },
      paint: label(p, p.t3, 1.5),
    },
    {
      id: "place_village", type: "symbol", ...src, "source-layer": "place", minzoom: 10, maxzoom: 16,
      filter: cls("village"),
      layout: {
        "text-field": NAME,
        "text-font": FONT.regular,
        "text-size": linear(10, 10.5, 13, 12, 16, 13.5),
        "text-letter-spacing": 0.01,
        "text-padding": 4,
        "symbol-sort-key": RANK,
      },
      paint: label(p, p.t2, 1.5),
    },
    {
      id: "place_town", type: "symbol", ...src, "source-layer": "place", minzoom: 7, maxzoom: 15,
      filter: cls("town"),
      layout: {
        "text-field": NAME,
        "text-font": FONT.bold,
        "text-size": linear(7, 10.5, 10, 12.5, 13, 15, 15, 16.5),
        "text-letter-spacing": 0.01,
        "text-padding": 5,
        "symbol-sort-key": RANK,
      },
      paint: label(p, p.t1, 1.6),
    },
    {
      id: "place_city", type: "symbol", ...src, "source-layer": "place", minzoom: 5, maxzoom: 15,
      filter: cls("city"),
      layout: {
        "text-field": NAME,
        "text-font": FONT.bold,
        "text-size": linear(5, 11, 8, 13, 11, 16, 14, 19),
        "text-letter-spacing": 0.01,
        "text-max-width": 8,
        "text-padding": 6,
        "symbol-sort-key": RANK,
      },
      paint: label(p, p.t1, 1.8),
    },
  ];
}

/** dropped on weak devices (getDevicePerf().pruneDetailLayers): detail a phone at arm's length does not miss */
const LITE_DROP = new Set(["poi_label", "road_path", "road_area", "rail_service", "tunnel_rail", "aeroway_runway"]);
const LITE_MINZOOM: Record<string, number> = { building: 14, road_label_minor: 15 };

/** The complete style for a basemap, its layer list rebuilt per call. */
export function buildMapStyle(variant: BaseLayerId, { lite = false }: { lite?: boolean } = {}): StyleSpecification {
  const all = layers(PALETTE[variant]);
  return {
    version: 8,
    sources: { [SOURCE]: { type: "vector", url: "https://tiles.openfreemap.org/planet" } },
    glyphs: "https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf",
    layers: lite
      ? all.filter((l) => !LITE_DROP.has(l.id)).map((l) => (l.id in LITE_MINZOOM ? { ...l, minzoom: LITE_MINZOOM[l.id] } : l))
      : all,
  };
}
