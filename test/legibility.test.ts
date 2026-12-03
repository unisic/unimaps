/* The sheets' text and chip tokens hold WCAG AA in both themes: passed / past rows, sub-lines and the dimmed
   "na żądanie" tag use the quieter text tokens instead of opacity, a selected chip is brand-filled. Reads the
   tokens from app/globals.css, so a palette change that breaks one of these pairs fails here. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const css = readFileSync(new URL("../app/globals.css", import.meta.url), "utf8");

function decls(block: string): Map<string, string> {
  const m = new Map<string, string>();
  for (const [, k, v] of block.matchAll(/(--[\w-]+):\s*([^;]+);/g)) m.set(k, v.trim());
  return m;
}
const dark = decls(css.slice(css.indexOf("@theme {"), css.indexOf(":root[data-theme=\"light\"]")));
const light = new Map([...dark, ...decls(css.slice(css.indexOf(":root[data-theme=\"light\"] {")).split("}")[0])]);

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

for (const [name, theme] of [["dark", dark], ["light", light]] as const) {
  test(`sheet text and chip contrast, ${name} theme`, () => {
    const c = (n: string) => color(theme, n).rgb;
    const surface = c("--color-surface");
    const tint = (a: number) => over(c("--color-tint"), a, surface);
    const dim = color(theme, "--color-primary-dim");
    const selectedRow = over(dim.rgb, dim.a, surface);
    const text: [string, Rgb, Rgb, number][] = [
      ["mute on surface (past row title and time)", c("--color-text-mute"), surface, 4.5],
      ["faint on surface (sub-lines, passed trip rows)", c("--color-text-faint"), surface, 4.5],
      ["faint on a pressed row (tint/8)", c("--color-text-faint"), tint(0.08), 4.5],
      ["faint on the selected trip row (primary-dim)", c("--color-text-faint"), selectedRow, 4.5],
      ["faint on tint/6 (dimmed request tag)", c("--color-text-faint"), tint(0.06), 4.5],
      ["on-brand on brand (selected chip label)", c("--color-on-brand"), c("--color-brand"), 4.5],
      ["brand fill against surface (selected chip, non-text)", c("--color-brand"), surface, 3],
    ];
    for (const [what, fg, bg, min] of text) assert.ok(ratio(fg, bg) >= min, `${what}: ${ratio(fg, bg).toFixed(2)} < ${min}`);
  });
}
