/** Rune helpers of the /brygady page. Call them while a component initialises. */

/** Epoch seconds, refreshed every `intervalMs` (the page is client-rendered only; pauses while hidden). */
export function useEpochNow(intervalMs = 30_000): { readonly current: number } {
  let now = $state(Math.floor(Date.now() / 1000));
  $effect(() => {
    const tick = () => {
      if (!document.hidden) now = Math.floor(Date.now() / 1000);
    };
    const id = setInterval(tick, intervalMs);
    const onVisible = () => {
      if (!document.hidden) now = Math.floor(Date.now() / 1000);
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearInterval(id);
      document.removeEventListener("visibilitychange", onVisible);
    };
  });
  return {
    get current() {
      return now;
    },
  };
}

/** Width of an element, tracked with ResizeObserver (rAF-coalesced). Attach `observe` to the element: `{@attach w.observe}`. */
export function useElementWidth(): { readonly width: number; observe: (el: HTMLElement) => () => void } {
  let width = $state(0);
  return {
    get width() {
      return width;
    },
    observe(el) {
      let raf = 0;
      let pending = 0;
      const ro = new ResizeObserver((entries) => {
        pending = Math.round(entries[0]?.contentRect.width ?? 0);
        if (pending === width) return;
        if (!raf) {
          raf = requestAnimationFrame(() => {
            raf = 0;
            width = pending;
          });
        }
      });
      ro.observe(el);
      return () => {
        if (raf) cancelAnimationFrame(raf);
        ro.disconnect();
      };
    },
  };
}
