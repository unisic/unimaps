/**
 * "Motyw" preference: system (nothing stored), light or dark under kb:theme. The inline script in
 * app/head.ts applies it before first paint and follows system changes; this store only backs
 * the settings switch and re-applies on a change (same resolution as that script).
 */
import { external } from "@/lib/client/external";
import { prefersReducedMotion } from "@/lib/client/motion";

export type ThemePref = "system" | "light" | "dark";

const KEY = "kb:theme";
/** --color-bg of each theme, for the browser chrome */
const CHROME = { light: "#f3f2f7", dark: "#0f0e15" } as const;

let snapshot: ThemePref | null = null;
const subs = new Set<() => void>();

function read(): ThemePref {
  try {
    const v = window.localStorage.getItem(KEY);
    return v === "light" || v === "dark" ? v : "system";
  } catch {
    return "system";
  }
}

function getThemePref(): ThemePref {
  return (snapshot ??= read());
}

function applyTheme(pref: ThemePref): void {
  const theme =
    pref === "system" ? (window.matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark") : pref;
  document.documentElement.dataset.theme = theme;
  document.getElementById("kb-theme-color")?.setAttribute("content", CHROME[theme]);
}

/** `from`: a point on screen the new theme spreads from as a growing circle (the first visit's picker); without it,
 *  and under reduced motion, the switch crossfades. */
export function setThemePref(pref: ThemePref, from?: { x: number; y: number }): void {
  try {
    if (pref === "system") window.localStorage.removeItem(KEY);
    else window.localStorage.setItem(KEY, pref);
  } catch {
    /* private mode: this page keeps it */
  }
  snapshot = pref;
  // the user's own switch crossfades (timed in app/globals.css); without the API, and on a system change, it is instant
  if (!document.startViewTransition) applyTheme(pref);
  else if (!from || prefersReducedMotion()) document.startViewTransition(() => applyTheme(pref));
  else reveal(pref, from);
  subs.forEach((fn) => fn());
}

/* the newest reveal: a quick second switch skips the first transition, whose end must not clear the flag */
let revealSeq = 0;

function reveal(pref: ThemePref, { x, y }: { x: number; y: number }): void {
  const root = document.documentElement;
  const seq = ++revealSeq;
  const r = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y));
  root.dataset.reveal = "";
  const vt = document.startViewTransition(() => applyTheme(pref));
  vt.ready
    .then(() =>
      root.animate(
        { clipPath: [`circle(0px at ${x}px ${y}px)`, `circle(${r}px at ${x}px ${y}px)`] },
        { duration: 560, easing: "cubic-bezier(0.32, 0.72, 0, 1)", pseudoElement: "::view-transition-new(root)" },
      ),
    )
    .catch(() => {});
  const clear = () => {
    if (seq === revealSeq) delete root.dataset.reveal;
  };
  vt.finished.then(clear, clear);
}

function onStorage(e: StorageEvent): void {
  if (e.key !== KEY && e.key !== null) return;
  snapshot = read();
  applyTheme(snapshot);
  subs.forEach((fn) => fn());
}

function subscribe(fn: () => void): () => void {
  if (subs.size === 0 && typeof window !== "undefined") window.addEventListener("storage", onStorage);
  subs.add(fn);
  return () => {
    subs.delete(fn);
    if (subs.size === 0 && typeof window !== "undefined") window.removeEventListener("storage", onStorage);
  };
}

export const themePref = external(subscribe, getThemePref);
