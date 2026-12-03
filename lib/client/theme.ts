/**
 * "Motyw" preference: system (nothing stored), light or dark under kb:theme. The inline script in
 * app/head.ts applies it before first paint and follows system changes; this store only backs
 * the settings switch and re-applies on a change (same resolution as that script).
 */
import { external } from "@/lib/client/external";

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

export function setThemePref(pref: ThemePref): void {
  try {
    if (pref === "system") window.localStorage.removeItem(KEY);
    else window.localStorage.setItem(KEY, pref);
  } catch {
    /* private mode: this page keeps it */
  }
  snapshot = pref;
  // the user's own switch crossfades (timed in app/globals.css); without the API, and on a system change, it is instant
  if (document.startViewTransition) document.startViewTransition(() => applyTheme(pref));
  else applyTheme(pref);
  subs.forEach((fn) => fn());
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
