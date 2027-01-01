/**
 * "Tryb oszczędny": a per-browser switch for weak devices, kb:lite = "1" (absent = off). It drops blur and movement
 * at once and gives the map the weak-device budgets (devicePerf.ts) from the next page load. The inline script in
 * app/head.ts writes the same two <html> attributes before first paint: `data-lite` (this switch) and
 * `data-reduced-motion` (this switch or the system setting, followed live), which app/globals.css reads.
 */
import { external } from "@/lib/client/external";

const KEY = "kb:lite";

let snapshot: boolean | null = null;
const subs = new Set<() => void>();

function read(): boolean {
  try {
    return window.localStorage.getItem(KEY) === "1";
  } catch {
    return false;
  }
}

export function getLite(): boolean {
  if (typeof window === "undefined") return false;
  return (snapshot ??= read());
}

function set(on: boolean): void {
  snapshot = on;
  const root = document.documentElement;
  root.toggleAttribute("data-lite", on);
  root.toggleAttribute("data-reduced-motion", on || window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  subs.forEach((fn) => fn());
}

export function setLite(on: boolean): void {
  try {
    if (on) window.localStorage.setItem(KEY, "1");
    else window.localStorage.removeItem(KEY);
  } catch {
    /* private mode: this page keeps it */
  }
  set(on);
}

function onStorage(e: StorageEvent): void {
  if (e.key === KEY || e.key === null) set(read());
}

function subscribe(fn: () => void): () => void {
  if (subs.size === 0) window.addEventListener("storage", onStorage);
  subs.add(fn);
  return () => {
    subs.delete(fn);
    if (subs.size === 0) window.removeEventListener("storage", onStorage);
  };
}

/** Reactive switch state (`.current`); write with setLite. */
export const lite = external(subscribe, getLite);
