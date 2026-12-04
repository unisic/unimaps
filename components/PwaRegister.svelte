<script lang="ts">
  import { controllerReplaced, entryScripts, ofBuild, updateWaiting } from "@/lib/client/swUpdate";
  // attaches the beforeinstallprompt listener with the root bundle, before the map chunk mounts
  import "@/lib/client/install";

  const DEPLOY_CHECK_MS = 60 * 60_000;
  /* how long after a launch or a return to the tab the page still counts as being opened */
  const OPENING_MS = 3_000;

  /**
   * Registers the service worker (production only: dev HMR and a SW cache fight each other) and keeps the page on
   * the newest build with no toast or button. sw.js never skipWaiting()s on its own; this page decides:
   * - a waiting worker of this page's own build (`ofBuild`): the page already runs that build's code, so it is
   *   activated at once, with no reload;
   * - a worker of another build (another tab's newer one claimed this page) or a new deploy seen by `deployChanged`:
   *   this page runs old code and reloads at a safe moment (`reloadWhenSafe`); the reload's network-first
   *   navigation brings the new build, which then activates its own worker as above.
   */
  let stale = false;
  let refreshing = false;
  /* a tap or key since the page was last shown: a reload now could eat a half-typed search or an open sheet */
  let touched = false;
  /* when the page was last shown: a visible page reloads only while it is still being opened */
  let shownAt = performance.now();

  $effect(() => {
    if (process.env.NODE_ENV !== "production") return;
    if (!("serviceWorker" in navigator)) return;

    let disposed = false;
    let seen = navigator.serviceWorker.controller;
    const onControllerChange = (): void => {
      // the first install's claim, or this page's own worker taking over, is no update
      const now = navigator.serviceWorker.controller;
      if (controllerReplaced(seen, now)) found(now);
      seen = now;
    };
    navigator.serviceWorker.addEventListener("controllerchange", onControllerChange);

    const onTouch = (): void => {
      touched = true;
    };
    addEventListener("pointerdown", onTouch, true);
    addEventListener("keydown", onTouch, true);

    let lastCheck = Date.now();
    const onVisibility = (): void => {
      if (document.hidden) {
        reloadWhenSafe();
        return;
      }
      touched = false;
      shownAt = performance.now();
      reloadWhenSafe();
      // a standalone PWA rarely navigates, so it would never load a new deploy's page: look for one when the tab
      // returns after a while (one small HTML request at most once an hour)
      if (stale || Date.now() - lastCheck < DEPLOY_CHECK_MS) return;
      lastCheck = Date.now();
      void deployChanged().then((yes) => {
        if (yes && !disposed) {
          stale = true;
          reloadWhenSafe();
        }
      });
    };
    document.addEventListener("visibilitychange", onVisibility);

    let reg: ServiceWorkerRegistration | null = null;
    const onUpdateFound = (): void => {
      const sw = reg?.installing;
      if (!sw) return;
      sw.addEventListener("statechange", () => {
        if (!disposed && sw.state === "installed" && reg && updateWaiting(reg)) found(reg.waiting);
      });
    };

    navigator.serviceWorker
      .register(`/sw.js?v=${__BUILD_ID__}`)
      .then((r) => {
        if (disposed) return;
        reg = r;
        // a worker installed on a previous visit may already be waiting
        if (updateWaiting(r)) found(r.waiting);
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
      removeEventListener("pointerdown", onTouch, true);
      removeEventListener("keydown", onTouch, true);
    };
  });

  function found(w: ServiceWorker | null): void {
    if (!w) return;
    if (ofBuild(w.scriptURL, __BUILD_ID__)) {
      // this page's own build waits behind an older worker: take over now (a no-op once it is active)
      w.postMessage({ type: "SKIP_WAITING" });
      return;
    }
    stale = true;
    reloadWhenSafe();
  }

  /** Whether the server's copy of this page loads other entry scripts than the running one: a new deploy. */
  async function deployChanged(): Promise<boolean> {
    try {
      // not a navigation, so sw.js passes it to the network
      const r = await fetch(location.pathname, { cache: "no-store", signal: AbortSignal.timeout(10_000) });
      if (!r.ok) return false;
      const fresh = entryScripts(await r.text());
      return fresh.length > 0 && fresh.join() !== entryScripts(document.documentElement.outerHTML).join();
    } catch {
      return false; // offline: try again on a later return
    }
  }

  /** Reload a stale page only on the way in or out, never while it is used: while it is hidden, or within
   *  `OPENING_MS` of being shown (a launch, a return to the tab) and untouched; the URL keeps the open stop, trip and
   *  view. Otherwise at the next hide, so the next visit opens the new build. */
  function reloadWhenSafe(): void {
    if (!stale || refreshing) return;
    if (!document.hidden && (touched || performance.now() - shownAt > OPENING_MS)) return;
    refreshing = true;
    window.location.reload();
  }
</script>
