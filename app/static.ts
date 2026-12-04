/** Lightweight SW registration for static pages (/404, /prywatnosc) without loading the Svelte runtime; the native
 *  app has no service worker, only app/native.ts (its links). */
if (process.env.UNIMAPS_NATIVE) {
  void import("./native").catch(() => {});
} else if (process.env.NODE_ENV === "production" && typeof navigator !== "undefined" && "serviceWorker" in navigator) {
  navigator.serviceWorker.register(`/sw.js?v=${__BUILD_ID__}`, { updateViaCache: "none" }).catch(() => {});
}
