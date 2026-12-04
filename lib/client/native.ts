/**
 * The Capacitor app (`vite build --mode native`, app/native.ts): its pages are local files served from
 * https://localhost, where a path without an extension gets index.html, and its API is another origin.
 * The helpers take the flag as a parameter so test/native.test.ts runs both branches.
 */
import { external } from "@/lib/client/external";

export const NATIVE = !!process.env.UNIMAPS_NATIVE;
/** API origin of the native build (vite.config.ts), "" on the web, where /api/* is same-origin. */
export const API_ORIGIN = process.env.UNIMAPS_API ?? "";
/** SITE_URL in app/head.ts: what a shared link and an App Link point at. */
export const SITE_ORIGIN = "https://map.unisic.app";

const PAGE = /^\/(brygady|status|prywatnosc)(?=[?#]|$)/;

/** `/brygady?x` -> `/brygady.html?x` in the app; `/`, external and `.html` links unchanged. */
export function pageUrl(path: string, native = NATIVE): string {
  return native ? path.replace(PAGE, "/$1.html") : path;
}

/** A local page URL of the app as the public site's (`https://localhost/brygady.html?x` -> `https://map.unisic.app/brygady?x`). */
export function shareUrl(href: string, native = NATIVE): string {
  if (!native) return href;
  const u = new URL(href);
  if (u.hostname !== "localhost") return href;
  return SITE_ORIGIN + u.pathname.replace(/\/index\.html$/, "/").replace(/\.html$/, "") + u.search + u.hash;
}

/** `build`: App.getInfo().build (Android versionCode, iOS CFBundleVersion); `minBuild`: /app.json's, unchecked JSON. */
export function isOutdated(build: string, minBuild: unknown): boolean {
  const b = parseInt(build, 10);
  return typeof minBuild === "number" && Number.isFinite(b) && b < minBuild;
}

/* app/native.ts sets it, MapApp shows "Ta wersja aplikacji jest za stara" */
let outdated = false;
const subs = new Set<() => void>();

export function setOutdated(on: boolean): void {
  if (on === outdated) return;
  outdated = on;
  subs.forEach((fn) => fn());
}

export const appOutdated = external(
  (fn) => {
    subs.add(fn);
    return () => {
      subs.delete(fn);
    };
  },
  () => outdated,
);
