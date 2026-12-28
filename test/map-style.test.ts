/**
 * The authored basemap style (lib/client/mapStyle.ts): one layer list for both variants, only the OpenMapTiles
 * schema and the three font stacks OpenFreeMap serves, no stop of its own, Polish names, and the contrast of its
 * labels and of every operator colour drawn over it, with the CSS map tokens of app/globals.css.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import { describe, it } from "node:test";

import type { LayerSpecification } from "maplibre-gl";

import { routeLine, routeStop } from "../components/leafletLayers";
import { BRAND_GZM, BRAND_KB, BRAND_MZK } from "../lib/client/format";
import { buildMapStyle, PALETTE } from "../lib/client/mapStyle";
import { BB_AGENCIES, ZB_CITIES } from "../lib/shared/cities";

const css = fs.readFileSync("app/globals.css", "utf-8");

/* ---- WCAG 2 relative luminance and contrast, sRGB #rrggbb ---- */
const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const lum = (hex: string) => {
  const [r, g, b] = rgb(hex).map((v) => {
    const c = v / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a: string, b: string) => {
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};
/** `color-mix(in srgb, a p%, b)`, also what an a at p % opacity composites to over b */
const mix = (a: string, p: number, b: string) => {
  const [x, y] = [rgb(a), rgb(b)];
  return "#" + x.map((v, i) => Math.round(v * p + y[i] * (1 - p)).toString(16).padStart(2, "0")).join("");
};

describe("WCAG helper", () => {
  it("matches known ratios", () => {
    assert.equal(contrast("#000000", "#ffffff"), 21);
    assert.equal(contrast("#dc2626", "#ffffff").toFixed(2), "4.83");
    assert.equal(mix("#205fa6", 0.75, "#ffffff"), "#5887bc");
  });
});

const VARIANTS = ["kb", "dark"] as const;
const all = (lite = false) => VARIANTS.map((v) => buildMapStyle(v, { lite }));
const byId = (layers: LayerSpecification[], id: string) => {
  const l = layers.find((x) => x.id === id);
  assert.ok(l, id);
  return l;
};
const withoutPaint = (layers: LayerSpecification[]) => layers.map(({ paint: _paint, ...rest }) => rest);

describe("one layer list, two palettes", () => {
  it("kb and dark differ in paint only, in the full and the lite style", () => {
    for (const lite of [false, true]) {
      const [kb, dark] = all(lite);
      assert.deepEqual(withoutPaint(dark.layers), withoutPaint(kb.layers));
      assert.deepEqual(dark.sources, kb.sources);
      assert.equal(dark.glyphs, kb.glyphs);
      assert.equal(new Set(kb.layers.map((l) => l.id)).size, kb.layers.length, "layer ids are unique");
    }
  });

  it("the palettes have the same keys and shapes", () => {
    const shape = (p: object) => Object.entries(p).map(([k, v]) => `${k}:${Array.isArray(v) ? v.length : typeof v}`).sort();
    assert.deepEqual(shape(PALETTE.dark), shape(PALETTE.kb));
  });

  it("the lite style is the full one minus a listed set, buildings and minor street names later", () => {
    for (const v of VARIANTS) {
      const full = buildMapStyle(v).layers;
      const lite = buildMapStyle(v, { lite: true }).layers;
      const dropped = ["poi_label", "road_path", "road_area", "rail_service", "tunnel_rail", "aeroway_runway"];
      assert.deepEqual(
        full.filter((l) => !lite.some((x) => x.id === l.id)).map((l) => l.id).sort(),
        dropped.sort(),
      );
      const later: Record<string, number> = { building: 14, road_label_minor: 15 };
      for (const l of lite) {
        assert.deepEqual(l, l.id in later ? { ...byId(full, l.id), minzoom: later[l.id] } : byId(full, l.id));
      }
    }
  });

  it("stays under a layer ceiling", () => {
    assert.ok(buildMapStyle("kb").layers.length <= 50);
  });
});

describe("only what OpenFreeMap serves", () => {
  const OMT = new Set(["water", "waterway", "landcover", "landuse", "park", "boundary", "aeroway", "transportation", "building", "water_name", "transportation_name", "place", "poi"]);
  const STACKS = [["Noto Sans Regular"], ["Noto Sans Bold"], ["Noto Sans Italic"]];

  it("one OpenMapTiles source, every source-layer from its schema", () => {
    for (const s of [...all(), ...all(true)]) {
      assert.deepEqual(s.sources, { openmaptiles: { type: "vector", url: "https://tiles.openfreemap.org/planet" } });
      assert.equal(s.glyphs, "https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf");
      for (const l of s.layers) {
        if (l.type === "background") continue;
        assert.equal(l.source, "openmaptiles", l.id);
        assert.ok(OMT.has(l["source-layer"] ?? ""), `${l.id}: ${l["source-layer"]}`);
      }
    }
  });

  it("every text-font is one served stack; no sprite, icon or pattern anywhere", () => {
    for (const s of all()) {
      assert.equal("sprite" in s, false);
      for (const l of s.layers) {
        if (l.type === "symbol") assert.ok(STACKS.some((f) => JSON.stringify(f) === JSON.stringify(l.layout?.["text-font"])), l.id);
        const keys = Object.keys({ ...("layout" in l ? l.layout : {}), ...l.paint });
        assert.deepEqual(keys.filter((k) => k.startsWith("icon-") || k.endsWith("-pattern")), [], l.id);
      }
    }
  });
});

/* evaluates the filter forms the style uses on one feature; any other operator throws, so the matcher cannot pass by
   skipping a branch */
type Feature = { type: "Point" | "LineString" | "Polygon"; props: Record<string, string | number> };
function matches(expr: unknown, f: Feature): unknown {
  if (!Array.isArray(expr)) return expr;
  const [op, ...args] = expr as [string, ...unknown[]];
  switch (op) {
    case "all":
      return args.every((a) => matches(a, f) === true);
    case "any":
      return args.some((a) => matches(a, f) === true);
    case "!":
      return !matches(args[0], f);
    case "==":
      return matches(args[0], f) === matches(args[1], f);
    case "!=":
      return matches(args[0], f) !== matches(args[1], f);
    case "has":
      return Object.hasOwn(f.props, args[0] as string);
    case "get":
      return f.props[args[0] as string] ?? null;
    case "geometry-type":
      return f.type;
    case "match": {
      const input = matches(args[0], f);
      for (let i = 1; i + 1 < args.length; i += 2) {
        const labels = Array.isArray(args[i]) ? (args[i] as unknown[]) : [args[i]];
        if (labels.includes(input)) return matches(args[i + 1], f);
      }
      return matches(args[args.length - 1], f);
    }
    default:
      throw new Error(`matcher: unsupported operator ${op}`);
  }
}

describe("the basemap draws no stop of its own", () => {
  const poi = byId(buildMapStyle("kb").layers, "poi_label");
  assert.ok("filter" in poi);
  const point = (props: Record<string, string>): Feature => ({ type: "Point", props: { name: "Nazwa", ...props } });

  it("no bus stop, tram stop, bus station, railway station or halt passes the POI filter", () => {
    for (const [cls, sub] of [["bus", "bus_stop"], ["bus", "bus_station"], ["railway", "tram_stop"], ["railway", "station"], ["railway", "halt"], ["rail", "station"]]) {
      assert.equal(matches(poi.filter, point({ class: cls, subclass: sub })), false, `${cls}/${sub}`);
    }
  });

  it("a hospital and a mall do, an unnamed one or a line does not", () => {
    assert.equal(matches(poi.filter, point({ class: "hospital", subclass: "hospital" })), true);
    assert.equal(matches(poi.filter, point({ class: "shop", subclass: "mall" })), true);
    assert.equal(matches(poi.filter, { type: "Point", props: { class: "hospital" } }), false);
    assert.equal(matches(poi.filter, { type: "LineString", props: { class: "hospital", name: "X" } }), false);
  });
});

describe("labels", () => {
  const NAME = ["coalesce", ["get", "name:pl"], ["get", "name:latin"], ["get", "name"]];

  it("every text-field is the Polish-first name, the road number excepted", () => {
    const symbols = buildMapStyle("kb").layers.filter((l) => l.type === "symbol");
    assert.equal(symbols.length, 10);
    for (const l of symbols) assert.deepEqual(l.layout?.["text-field"], l.id === "road_ref" ? ["get", "ref"] : NAME, l.id);
  });

  it("every label colour reaches 4.5:1 on its variant's ground and on its halo", () => {
    for (const v of VARIANTS) {
      for (const l of buildMapStyle(v).layers) {
        if (l.type !== "symbol") continue;
        const color = l.paint?.["text-color"] as string;
        const halo = l.paint?.["text-halo-color"] as string;
        assert.ok(contrast(color, PALETTE[v].ground) >= 4.5, `${v} ${l.id} on ground: ${contrast(color, PALETTE[v].ground).toFixed(2)}`);
        assert.ok(contrast(color, halo) >= 4.5, `${v} ${l.id} on halo: ${contrast(color, halo).toFixed(2)}`);
      }
    }
  });
});

/* ---- the CSS side: app/globals.css ---- */
const rule = (selector: string) => {
  const at = css.indexOf(`${selector} {`);
  assert.ok(at >= 0, selector);
  return css.slice(at, css.indexOf("}", at));
};
const prop = (block: string, name: string) => block.match(new RegExp(`${name}:\\s*([^;]+);`))?.[1].trim();
/** a custom property's hex, following var() into @theme */
const hexOf = (value: string | undefined): string => {
  assert.ok(value);
  const v = value.match(/^var\((--[\w-]+)\)$/)?.[1];
  return v ? hexOf(prop(css, v)) : value;
};
const mapTokens = (id: "kb" | "dark") => {
  const block = rule(`[data-basemap="${id}"]`);
  const ground = hexOf(prop(block, "--map-ground"));
  const bg = prop(block, "--map-bg") === "var(--map-ground)" ? ground : hexOf(prop(block, "--map-bg"));
  return { ground, bg, text: hexOf(prop(block, "--map-text")), mute: hexOf(prop(block, "--map-mute")) };
};

describe("map tokens in app/globals.css", () => {
  it("--map-ground is the style's ground; --map-bg is white on the light basemap, the ground on the dark one", () => {
    assert.equal(mapTokens("kb").ground, PALETTE.kb.ground);
    assert.equal(mapTokens("dark").ground, PALETTE.dark.ground);
    assert.equal(mapTokens("kb").bg, "#ffffff");
    assert.equal(mapTokens("dark").bg, PALETTE.dark.ground);
  });

  it("the attribution keeps its text at 4.5:1 over anything under it, whatever the theme", () => {
    const block = rule(".leaflet-control-attribution");
    const pct = Number(block.match(/color-mix\(in srgb, var\(--map-bg\) (\d+)%, transparent\)/)?.[1]);
    assert.equal(prop(block, "color"), "var(--map-mute) !important");
    assert.equal(prop(rule(".leaflet-control-attribution a"), "color"), "var(--map-text) !important");
    for (const [id, worst] of [["kb", "#000000"], ["dark", "#ffffff"]] as const) {
      const t = mapTokens(id);
      const under = mix(t.bg, pct / 100, worst);
      assert.ok(contrast(t.mute, under) >= 4.5, `${id}: ${contrast(t.mute, under).toFixed(2)}`);
      assert.ok(contrast(t.text, under) >= 4.5, `${id} link: ${contrast(t.text, under).toFixed(2)}`);
    }
  });
});

describe("operator and line colours over the basemap", () => {
  const colours = new Set<string>([BRAND_KB, BRAND_MZK, BRAND_GZM, BB_AGENCIES.SKIBUS.color]);
  for (const c of Object.values(ZB_CITIES)) {
    if (c.color) colours.add(c.color);
    for (const a of Object.values(c.agencies ?? {})) if (a.color) colours.add(a.color);
    for (const l of Object.values(c.lineColors ?? {})) colours.add(l);
  }
  const lift = css.match(
    /@supports \(color: color-mix\(in srgb, red, blue\)\) \{\s*\.leaflet-container\[data-basemap="dark"\] \.leaflet-overlay-pane :is\(\.route-line, \.route-stop\) \{\s*stroke: color-mix\(in srgb, var\(--route-c, var\(--map-text\)\) (\d+)%, white\);/,
  );

  it("reach 3:1 as a line on the light ground", () => {
    for (const c of colours) assert.ok(contrast(c, PALETTE.kb.ground) >= 3, `${c}: ${contrast(c, PALETTE.kb.ground).toFixed(2)}`);
  });

  it("reach 3:1 on the dark ground, every one lifted toward white by the one guarded rule", () => {
    assert.ok(lift, "the dark basemap's lift rule");
    const pct = Number(lift[1]) / 100;
    for (const c of colours) {
      const drawn = mix(c, pct, "#ffffff");
      assert.ok(contrast(drawn, PALETTE.dark.ground) >= 3, `${c} drawn ${drawn}: ${contrast(drawn, PALETTE.dark.ground).toFixed(2)}`);
    }
  });

  it("route lines and stop rings carry the classes the rule matches", () => {
    assert.equal(routeLine("#205fa6").className, "route-line");
    assert.equal(routeStop("#205fa6").className, "route-stop");
  });
});
