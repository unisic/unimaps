/**
 * Vehicles in Christmas livery: their map pill and /brygady card wear a string of lights (red, green, gold bulbs
 * on a dark wire) that chase in three steps. Keys are fleet keys, `<city>:<side>` as /api/fleet names them
 * (BB: MZK's side number; a zbiorkom city: the vehicle id after `<city>:`).
 */
import type { Vehicle } from "./types";

const XMAS_FLEET: ReadonlySet<string> = new Set([
  "bb:221", // MZK Bielsko-Biała
  "gzm:104_3644", // PKM Świerklaniec
  "rybnik:3_44", // KM Rybnik
]);

export const XMAS_BULBS = ["#e5383b", "#2fbf5b", "#f5c542"] as const;
export const XMAS_WIRE = "#1f3d2b";
/** one chase step (ms): each bulb takes its neighbour's colour */
export const XMAS_STEP_MS = 550;

/** The season: 1 December to Epiphany (6 January), local time. */
export function xmasSeason(now: Date): boolean {
  const m = now.getMonth();
  return m === 11 || (m === 0 && now.getDate() <= 6);
}

// shortcut: decided once per page load, a tab left open past 6 January keeps the lights until reloaded
const ON = typeof window !== "undefined" && xmasSeason(new Date());

export const isXmasFleet = (city: string, side: string | null | undefined, on = ON): boolean =>
  on && side != null && XMAS_FLEET.has(`${city}:${side}`);

/** A live vehicle by its network (`cityOfId(v.id)`): BB's MZK by side number, a zbiorkom city by its id. */
export function isXmasVehicle(v: Pick<Vehicle, "id" | "operator" | "side_number">, city: string, on = ON): boolean {
  if (city === "bb") return v.operator === "MZK" && isXmasFleet(city, v.side_number, on);
  return v.id.startsWith(`${city}:`) && isXmasFleet(city, v.id.slice(city.length + 1), on);
}

/**
 * Bulb centres around a stadium (a box with fully rounded ends, `h <= w`), about `step` apart, evenly spaced and a
 * multiple of 3 so the colours cycle without a seam. Starts at the top edge's left end, clockwise.
 */
export function stadiumPoints(x: number, y: number, w: number, h: number, step: number): { x: number; y: number }[] {
  const r = h / 2;
  const flat = Math.max(0, w - h);
  const arc = Math.PI * r;
  const perim = 2 * flat + 2 * arc;
  const n = Math.max(3, Math.round(perim / step / 3) * 3);
  const out: { x: number; y: number }[] = [];
  for (let i = 0; i < n; i++) {
    let d = (i * perim) / n;
    if (d < flat) {
      out.push({ x: x + r + d, y });
      continue;
    }
    d -= flat;
    if (d < arc) {
      const a = -Math.PI / 2 + d / r;
      out.push({ x: x + r + flat + r * Math.cos(a), y: y + r + r * Math.sin(a) });
      continue;
    }
    d -= arc;
    if (d < flat) {
      out.push({ x: x + r + flat - d, y: y + h });
      continue;
    }
    const a = Math.PI / 2 + (d - flat) / r;
    out.push({ x: x + r + r * Math.cos(a), y: y + r + r * Math.sin(a) });
  }
  return out;
}

/**
 * The light string as SVG markup over a positioned box (`.xmas-lights` in app/globals.css): a wire along a rounded
 * rect of corner radius `r`, `out` px outside the box (negative: inside), and three dotted strokes, one per colour,
 * bulbs `bulb` px wide and `gap` px apart. Numbers only, so the markup is safe for `{@html}` and divIcons.
 */
export function xmasLightsSvg(r: number, gap: number, bulb: number, out: number): string {
  const rect = (cls: string, style = "") =>
    `<rect class="${cls}" x="0" y="0" width="100%" height="100%" rx="${r}" ry="${r}"${style ? ` style="${style}"` : ""}/>`;
  return (
    `<svg class="xmas-lights" style="--g:${gap}px;--b:${bulb}px;--o:${out}px" aria-hidden="true">` +
    rect("xmas-wire") +
    XMAS_BULBS.map((c, i) => rect("xmas-bulb", `stroke:${c};--i:${i}`)).join("") +
    `</svg>`
  );
}
