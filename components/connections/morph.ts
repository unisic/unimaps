import { easeOutSoft, easeSpring } from "@/lib/client/motion";

/* The planner opened from a phone's route end (BottomNav) grows out of it and shrinks back into it. Open: the end's
   fill eats the tab bar up to the bar's left cap, then rises into the page, fading through to the page's content as
   it goes; close: the page drops back into the bar, turning into the end's fill, and retreats into the end. Every part
   is a function of the one progress p (0 -> 1, linear in time), so the parts stay in step and a motion cut short
   runs back from where it is (Svelte reverses a transition from its current t) */

export const OPEN_MS = 560;
export const CLOSE_MS = 420;

/** the page (its clip), the end's fill over it, the route icon on it, the dim behind, or a content group (its
    order down the page: the stagger) */
export type MorphPart = "page" | "veil" | "icon" | "scrim" | number;

export interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

const seg = (p: number, a: number, b: number) => Math.min(1, Math.max(0, (p - a) / (b - a)));
const mix = (a: number, b: number, k: number) => a + (b - a) * k;

/** the CSS of `part` at progress `p` of the open or the close; `end` is the route end, `page` the page, on screen */
export function morphCss(part: MorphPart, closing: boolean, p: number, end: Box, page: Box): string {
  /* sweep: how much of the bar the end's fill has eaten (0 the end alone, 1 the whole bar); rise: bar to page */
  const sweep = closing ? 1 - easeOutSoft(seg(p, 0.5, 1)) : easeOutSoft(seg(p, 0, 0.42));
  const rise = closing ? 1 - easeSpring(seg(p, 0, 0.66)) : easeSpring(seg(p, 0.24, 1));
  if (part === "scrim") return `opacity: ${closing ? 1 - easeOutSoft(seg(p, 0, 0.75)) : easeOutSoft(seg(p, 0, 0.7))}`;

  const r = (end.bottom - end.top) / 2;
  const right = (page.right - end.right) * (1 - rise);
  const top = (end.top - page.top) * (1 - rise);
  const bottom = (page.bottom - end.bottom) * (1 - rise);
  // the end's solid part starts r past its left edge (the glass cap pushes in); the bar's left cap is as far in from
  // the page's left as the end is from its right
  const left = mix(mix(end.left + r - page.left, page.right - end.right, sweep), 0, rise);
  /* the content rides the page's top edge, the header first, and settles a little after it */
  if (typeof part === "number") {
    if (closing) return `opacity: ${1 - easeOutSoft(seg(p, 0, 0.3))}; transform: translateY(${top}px)`;
    const k = easeOutSoft(seg(p, 0.4 + 0.06 * part, 0.82 + 0.06 * part));
    return `opacity: ${k}; transform: translateY(${top + (1 - k) * 24}px)`;
  }
  const clip = `clip-path: inset(${top}px ${right}px ${bottom}px ${left}px round ${r * (1 - rise ** 4)}px)`;
  if (part === "page") return clip;
  /* the fill is the page's sibling, not its child: the page scrolls, and a child would scroll away with it. Its
     opacity follows the rise, not the time, so it shows only near the bar's size (a page-sized light violet flashed
     on a dark screen) */
  if (part === "veil") return `${clip}; opacity: ${1 - easeOutSoft(seg(rise, 0.02, 0.5))}`;

  // the icon rides the fill: centred across it, on the bar's line or the rising top edge; it dissolves as the page
  // rises and forms again as it lands
  const o = closing ? easeOutSoft(seg(p, 0.45, 0.8)) : 1 - easeOutSoft(seg(p, 0.24, 0.4));
  const x = (left + page.right - page.left - right) / 2 - 12;
  return `opacity: ${o}; transform: translate(${x}px, ${top + r - 12}px) scale(${1 + 0.15 * (1 - o)}); filter: blur(${4 * (1 - o)}px)`;
}
