/* The sheets' text and chips hold WCAG AA in both themes. The token pairs are read from app/globals.css, the chip
   classes from components/ui.ts and the dimmed states from the components themselves, so a palette change or a
   component going back to opacity fails here. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { CHIP_OFF, CHIP_ON } from "@/components/ui";

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const css = read("app/globals.css");

function decls(block: string): Map<string, string> {
  const m = new Map<string, string>();
  for (const [, k, v] of block.matchAll(/(--[\w-]+):\s*([^;]+);/g)) m.set(k, v.trim());
  return m;
}
const dark = decls(css.slice(css.indexOf("@theme {"), css.indexOf(':root[data-theme="light"]')));
const light = new Map([...dark, ...decls(css.slice(css.indexOf(':root[data-theme="light"] {')).split("}")[0])]);

type Rgb = [number, number, number];
function color(theme: Map<string, string>, name: string): { rgb: Rgb; a: number } {
  let v = theme.get(name);
  for (let ref; v && (ref = /^var\((--[\w-]+)\)$/.exec(v)); ) v = theme.get(ref[1]);
  assert.ok(v, `${name} not found`);
  const hex = /^#([0-9a-f]{6})$/i.exec(v);
  if (hex) return { rgb: [0, 2, 4].map((i) => parseInt(hex[1].slice(i, i + 2), 16)) as Rgb, a: 1 };
  const rgba = /^rgba\((\d+),\s*(\d+),\s*(\d+),\s*([\d.]+)\)$/.exec(v);
  assert.ok(rgba, `${name}: ${v}`);
  return { rgb: [+rgba[1], +rgba[2], +rgba[3]], a: +rgba[4] };
}
const over = (fg: Rgb, a: number, bg: Rgb): Rgb => fg.map((c, i) => c * a + bg[i] * (1 - a)) as Rgb;
const channel = (c8: number) => {
  const c = c8 / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
};
const lum = ([r, g, b]: Rgb) => 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
const ratio = (a: Rgb, b: Rgb) => {
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

/** The colour a Tailwind class like `bg-tint/6` or `text-primary` paints over `under`; null for any other class. */
function paint(theme: Map<string, string>, cls: string, prefix: "bg" | "text" | "ring", under: Rgb): Rgb | null {
  const m = new RegExp(`^${prefix}-([a-z-]+?)(?:/(\\d+))?$`).exec(cls);
  if (!m || !theme.has(`--color-${m[1]}`)) return null;
  const c = color(theme, `--color-${m[1]}`);
  return over(c.rgb, c.a * (m[2] ? +m[2] / 100 : 1), under);
}
function chipColors(theme: Map<string, string>, classes: string, surface: Rgb) {
  const list = classes.split(/\s+/).filter((c) => !c.includes(":"));
  const pick = (prefix: "bg" | "text" | "ring", under: Rgb) =>
    list.map((c) => paint(theme, c, prefix, under)).find((x) => x != null) ?? null;
  const fill = pick("bg", surface);
  assert.ok(fill, `no fill in "${classes}"`);
  const label = pick("text", fill);
  assert.ok(label, `no label colour in "${classes}"`);
  return { fill, label, ring: pick("ring", surface) };
}

for (const [name, theme] of [
  ["dark", dark],
  ["light", light],
] as const) {
  const c = (n: string) => color(theme, n).rgb;
  const surface = c("--color-surface");
  const tint = (a: number) => over(c("--color-tint"), a, surface);
  const dim = color(theme, "--color-primary-dim");
  const selectedRow = over(dim.rgb, dim.a, surface);

  test(`dimmed sheet text holds 4.5:1, ${name} theme`, () => {
    const pairs: [string, Rgb, Rgb][] = [
      ["mute on surface (past row title and time)", c("--color-text-mute"), surface],
      ["faint on surface (sub-lines, passed trip rows, other journey legs)", c("--color-text-faint"), surface],
      ["faint on a pressed row (tint/8)", c("--color-text-faint"), tint(0.08)],
      ["faint on the selected trip row (primary-dim)", c("--color-text-faint"), selectedRow],
    ];
    for (const [what, fg, bg] of pairs) assert.ok(ratio(fg, bg) >= 4.5, `${what}: ${ratio(fg, bg).toFixed(2)}`);
  });

  test(`a selected chip differs by more than hue and its label reads, ${name} theme`, () => {
    const on = chipColors(theme, CHIP_ON, surface);
    const off = chipColors(theme, CHIP_OFF, surface);
    assert.ok(ratio(on.label, on.fill) >= 4.5, `on label: ${ratio(on.label, on.fill).toFixed(2)}`);
    assert.ok(ratio(off.label, off.fill) >= 4.5, `off label: ${ratio(off.label, off.fill).toFixed(2)}`);
    // the shape is the cue beyond hue: a pill (r18) tightens to r12 when selected, and callers lead with a check
    const corner = (classes: string) => classes.split(/\s+/).find((k) => /^rounded-/.test(k));
    assert.ok(corner(CHIP_ON) && corner(CHIP_OFF), "both chip states set their corners");
    assert.notEqual(corner(CHIP_ON), corner(CHIP_OFF), "a selected chip changes shape");
  });

  test(`the passed "na żądanie" tag holds 4.5:1 on a selected row, ${name} theme`, () => {
    const src = read("components/ui/RequestStopTag.svelte");
    const dimClasses = /\{dim\s*\?\s*'([^']*)'/.exec(src)?.[1];
    assert.ok(dimClasses != null, "the dim branch of RequestStopTag");
    assert.ok(!/\bbg-/.test(dimClasses), `no fill under the dim tag: "${dimClasses}"`);
    for (const under of [surface, selectedRow]) {
      const fg = dimClasses.split(/\s+/).map((k) => paint(theme, k, "text", under)).find((x) => x != null);
      assert.ok(fg, `a text token in "${dimClasses}"`);
      assert.ok(ratio(fg, under) >= 4.5, `dim tag: ${ratio(fg, under).toFixed(2)}`);
    }
  });
}

test("the sheets dim information with text tokens, never with opacity", () => {
  // opacity-0 hides an input over a chip; disabled controls are exempt from contrast
  const dimming = /(?<![\w:-])opacity-(?!0\b)\d+/g;
  for (const file of [
    "components/StopView.svelte",
    "components/TripView.svelte",
    "components/JourneyView.svelte",
    "components/ui/RequestStopTag.svelte",
  ]) {
    assert.deepEqual(read(file).match(dimming), null, file);
  }
});
