<script lang="ts">
  import Toast from "@/components/Toast.svelte";
  import { controllerReplaced, updateWaiting } from "@/lib/client/swUpdate";
  // attaches the beforeinstallprompt listener with the root bundle, before the map chunk mounts
  import "@/lib/client/install";

  const UPDATE_CHECK_MS = 60 * 60_000;

  /**
   * Registers the service worker (production only: dev HMR and a SW cache fight
   * each other) and drives the update flow: a freshly installed SW *waits*
   * (sw.js never auto-skipWaiting), we show a toast, and only after the user
   * accepts do we message SKIP_WAITING and reload on controllerchange.
   */
  let waiting = $state.raw<ServiceWorker | null>(null);
  /* reload only after an explicit accept: clients.claim() fires controllerchange
     on the very first install too, an unconditional reload would refresh every
     first-time visitor */
  let accepted = false;
  let refreshing = false;

  $effect(() => {
    if (process.env.NODE_ENV !== "production") return;
    if (!("serviceWorker" in navigator)) return;

    let seen = navigator.serviceWorker.controller;
    const onControllerChange = (): void => {
      if (accepted) {
        reload();
        return;
      }
      // another tab accepted the update and its worker claimed this one: this page's JS lost its asset cache, so the
      // toast stays (or comes back) and its tap reloads; the first install's claim is no update
      const now = navigator.serviceWorker.controller;
      if (controllerReplaced(seen, now)) waiting = now;
      seen = now;
    };
    navigator.serviceWorker.addEventListener("controllerchange", onControllerChange);

    let reg: ServiceWorkerRegistration | null = null;
    let disposed = false;
    let lastCheck = Date.now();
    const onVisibility = (): void => {
      // a standalone PWA rarely navigates, so the browser's built-in update
      // check may never run: poke it when the tab returns after a while
      if (document.hidden || !reg) return;
      if (Date.now() - lastCheck < UPDATE_CHECK_MS) return;
      lastCheck = Date.now();
      reg.update().catch(() => {
        /* offline, try again next time */
      });
    };
    document.addEventListener("visibilitychange", onVisibility);

    const onUpdateFound = (): void => {
      const sw = reg?.installing;
      if (!sw) return;
      sw.addEventListener("statechange", () => {
        if (!disposed && sw.state === "installed" && reg && updateWaiting(reg)) waiting = reg.waiting;
      });
    };

    navigator.serviceWorker
      .register(`/sw.js?v=${__BUILD_ID__}`)
      .then((r) => {
        if (disposed) return;
        reg = r;
        // an update downloaded on a previous visit is already waiting
        if (updateWaiting(r)) waiting = r.waiting;
        r.addEventListener("updatefound", onUpdateFound);
      })
      .catch(() => {
        /* unsupported / blocked: the app works fine without it */
      });

    return () => {
      disposed = true;
      reg?.removeEventListener("updatefound", onUpdateFound);
      navigator.serviceWorker.removeEventListener("controllerchange", onControllerChange);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  });

  function reload(): void {
    if (refreshing) return;
    refreshing = true;
    window.location.reload();
  }

  function accept() {
    if (!waiting) return;
    // already active (another tab accepted it): skipWaiting is a no-op and no controllerchange follows
    if (navigator.serviceWorker.controller === waiting || waiting.state === "activated") {
      reload();
      return;
    }
    accepted = true;
    // an uncontrolled page (hard reload) may never be claimed, so no controllerchange: reload on activation instead
    const w = waiting;
    if (!navigator.serviceWorker.controller) {
      w.addEventListener("statechange", () => {
        if (w.state === "activated") reload();
      });
    }
    w.postMessage({ type: "SKIP_WAITING" });
    waiting = null;
  }
</script>

{#if waiting}
  <Toast text="Dostępna nowa wersja aplikacji" actionLabel="Odśwież" onAction={accept} onClose={() => (waiting = null)} />
{/if}
