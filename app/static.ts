/** Lightweight SW registration for static pages (/404, /prywatnosc) without loading the Svelte runtime. */
if (process.env.NODE_ENV === "production" && typeof navigator !== "undefined" && "serviceWorker" in navigator) {
  navigator.serviceWorker.register(`/sw.js?v=${__BUILD_ID__}`, { updateViaCache: "none" }).catch(() => {});
}
