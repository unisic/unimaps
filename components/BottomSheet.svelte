<script lang="ts">
  import { onMount, untrack, type Snippet } from "svelte";

  import {
    FULL,
    HALF,
    handoffBack,
    handoffFrom,
    PEEK,
    registerSheetCover,
    releaseVelocity,
    rubberband,
    settleMs,
    shouldDismissSheet,
    SNAP_COVER,
    topSheet,
    trackSheet,
    type Snap,
  } from "@/components/sheet";
  import { prefersReducedMotion } from "@/lib/client/motion";

  let {
    onClose,
    desktop,
    ariaLabel,
    initialSnap = "half",
    dismissOnDrag = true,
    header,
    children,
  }: {
    onClose: () => void;
    /** md+: render as a docked left panel instead of a draggable sheet */
    desktop: boolean;
    ariaLabel: string;
    /** mobile snap the sheet opens at (default "half" / 2/4 screen) */
    initialSnap?: Snap;
    /** allow closing by dragging or flinging down past peek (default true) */
    dismissOnDrag?: boolean;
    /** header content: on mobile this is the drag zone */
    header: Snippet;
    children: Snippet;
  } = $props();

  const vh = () => window.innerHeight;
  /** Extra bottom bleed so upward rubber-band never exposes a gap below the sheet. */
  const BLEED = 28;

  /** start.id of a drag begun in the content (touch ids and pointer ids are separate spaces) */
  const TOUCH_DRAG = -1;

  /** The nearest vertical scroller between a touch target and the sheet content, if any. */
  function scrollerOf(el: Element | null, root: Element): Element | null {
    for (; el && el !== root; el = el.parentElement) {
      const oy = getComputedStyle(el).overflowY;
      if ((oy === "auto" || oy === "scroll") && el.scrollHeight > el.clientHeight + 1) return el;
    }
    return null;
  }

  // svelte-ignore state_referenced_locally
  let snap = $state<Snap>(initialSnap);
  let isDragging = $state(false);
  /** the content's list has left its top: only then the fade under the header shows, at rest it would veil the
      first line (a stop's title) */
  let scrolled = $state(false);
  /** scroll does not bubble, so the content listens in the capture phase; a scroller with no vertical overflow (a
      chip row) says nothing about the list */
  function onContentScroll(e: Event) {
    const t = e.target as Element;
    if (t.scrollHeight > t.clientHeight) scrolled = t.scrollTop > 0;
  }
  /** where the sheet this one replaces rested (a stop then its trip, bus to bus), null when nothing was open before */
  const from = handoffFrom(performance.now());
  /** the swapped-in sheet's content slides in the way the user went (back: from the left); the surface stays */
  const swapIn = from == null ? "" : handoffBack(performance.now()) ? "animate-swap-back" : "animate-swap";
  /** the sheet's translate while it is not at its snap: entering (reduced motion: none) or swiped away */
  let parked = $state<number | "100%" | null>(prefersReducedMotion() ? null : (from ?? "100%"));
  let winH = $state(typeof window !== "undefined" ? window.innerHeight : 800);
  /** the drag zone (handle and header): the peek shows it, measured by a size binding */
  let dragZone = $state<HTMLElement>();
  let dragH = $state(0);
  let safeB = $state(0);
  /** the content's bottom padding during a downward settle: the old one, else a blank band shows under the list */
  let heldPad = $state<number | null>(null);

  let sheet = $state<HTMLElement>();
  let content = $state<HTMLDivElement>();

  let start: { id: number; y: number; t: number; startOffset: number; target: HTMLElement | null } | null = null;
  let moves: { y: number; t: number }[] = [];
  let dragOffset = 0;
  /** what runs when the current settle lands: on transitionend, or 50 ms after its duration if that never fires */
  let landing: { fn: () => void; timer: ReturnType<typeof setTimeout> } | null = null;
  /** a touch in the content: undecided, driving the sheet, or left to the browser (scroll, tap) */
  let touch: { id: number; x: number; y: number; mode: "pending" | "sheet" | "native" } | null = null;

  /** Effective sheet full height (minus bottom bleed) in pixels. */
  const sheetFullPx = () => Math.max(160, Math.min(FULL * winH, winH - 56));
  /** Peek: the drag zone and the bottom safe area under it, never above half (1/4 until measured). */
  const peekPx = () => Math.min(dragH > 0 ? dragH + safeB : PEEK * winH, HALF * winH);
  const offsetFor = (s: Snap): number => {
    const fullH = sheetFullPx();
    const visibleH = Math.min(fullH, s === "peek" ? peekPx() : SNAP_COVER[s] * winH);
    return Math.max(0, Math.round(fullH - visibleH));
  };
  const visibleAt = (s: Snap): number => sheetFullPx() - offsetFor(s);

  const settledOffset = $derived(offsetFor(snap));

  /** MapApp keeps a trip or journey mounted under another sheet inside an [inert] wrapper */
  const covered = () => sheet?.closest("[inert]") != null;

  function onKey(e: KeyboardEvent) {
    // a dialog over the sheet (vehicle card) claims its Escape with preventDefault
    if (e.key !== "Escape" || e.defaultPrevented || covered()) return;
    // claimed: the sheet uncovered by this close must not take the same Escape, whatever the listener order
    e.preventDefault();
    onClose();
  }

  /* Register the sheet cover for mapGlide lockOn/focusPoint: one closest() walk, no layout read. */
  $effect(() => {
    return registerSheetCover(() =>
      covered() ? 0 : desktop ? 1 : snap === "peek" ? visibleAt("peek") / winH : SNAP_COVER[snap],
    );
  });

  /* env() has no JS API: the drag zone carries the bottom safe area in scroll-padding, which does nothing there.
     Re-read on a resize (winH): a rotation moves the home indicator. */
  $effect(() => {
    if (dragZone && winH > 0) safeB = parseFloat(getComputedStyle(dragZone).scrollPaddingBottom) || 0;
  });

  /* Track viewport height changes (orientation, mobile URL bar collapse) */
  onMount(() => {
    const onResize = () => (winH = window.innerHeight);
    window.addEventListener("resize", onResize, { passive: true });
    return () => window.removeEventListener("resize", onResize);
  });

  /* focus restoration. preventScroll: the sheet mounts translated below the viewport, and a plain
     focus() scrolls the overflow-hidden app root by the sheet's height (the whole map jumps up, then
     slides back as the entrance transition shrinks the overflow) */
  onMount(() => {
    const restore = document.activeElement as HTMLElement | null;
    sheet?.focus({ preventScroll: true });
    const release = trackSheet(
      () => sheet,
      // translate(100%) is the section's own height, the bleed included
      () => (parked == null ? settledOffset : parked === "100%" ? sheetFullPx() + BLEED : parked),
    );
    return () => {
      release();
      clearLanding();
      // this sheet's DOM is removed before this teardown runs, so focus that was inside it is on the body now; focus
      // on any other element moved there on its own (the search field before a browser back) and stays there
      if (document.activeElement && document.activeElement !== document.body) return;
      // back to the opener; when it is gone or was the body, to the sheet left on top
      if (restore?.isConnected && restore !== document.body) restore.focus?.({ preventScroll: true });
      else topSheet()?.focus({ preventScroll: true });
    };
  });

  /* Entrance: up from below, or from where the sheet this one replaces rested. Two frames: the start is painted
     before the transition is set, a single frame may batch both. Switching to desktop resets the drag state. */
  $effect(() => {
    if (desktop) {
      start = null;
      touch = null;
      isDragging = false;
      return;
    }
    const el = sheet;
    if (!el || untrack(() => parked) == null) return;
    let raf = requestAnimationFrame(() => {
      raf = requestAnimationFrame(() => {
        // a drag grabbed it first
        if (parked == null) return;
        el.style.transition = "transform 350ms var(--ease-spring)";
        parked = null;
      });
    });
    return () => cancelAnimationFrame(raf);
  });

  function afterSettle(ms: number, fn: () => void) {
    clearLanding();
    landing = { fn, timer: setTimeout(land, ms + 50) };
  }

  function land() {
    const l = landing;
    clearLanding();
    l?.fn();
  }

  function clearLanding() {
    if (landing) clearTimeout(landing.timer);
    landing = null;
  }

  /** `v`: release velocity in px/s (positive = downward); the settle leaves the finger at its speed. */
  function settle(to: Snap, v = 0) {
    clearLanding();
    parked = null;
    const pad = heldPad ?? settledOffset;
    const fromY = dragOffset;
    snap = to;
    dragOffset = offsetFor(to);
    const ms = prefersReducedMotion() ? 0 : settleMs(dragOffset - fromY, v);
    heldPad = ms > 0 && dragOffset > pad ? pad : null;
    if (sheet) {
      sheet.style.transition = ms > 0 ? `transform ${ms}ms var(--ease-spring)` : "none";
      sheet.style.transform = `translate3d(0, ${dragOffset}px, 0)`;
    }
    if (heldPad != null) afterSettle(ms, () => (heldPad = null));
  }

  function currentTransformY(): number {
    if (!sheet) return offsetFor(snap);
    const tr = getComputedStyle(sheet).transform;
    if (!tr || tr === "none") return 0;
    try {
      return new DOMMatrixReadOnly(tr).m42;
    } catch {
      const m = /matrix\([^,]+,[^,]+,[^,]+,[^,]+,[^,]+,\s*([^)]+)\)/.exec(tr);
      return m ? Number(m[1]) || 0 : offsetFor(snap);
    }
  }

  function beginDrag(id: number, y: number, t: number, target: HTMLElement | null) {
    clearLanding();
    parked = null;
    const curOffset = start ? dragOffset : currentTransformY();
    dragOffset = curOffset;
    if (sheet) {
      sheet.style.transition = "none";
      sheet.style.transform = `translate3d(0, ${curOffset}px, 0)`;
    }
    start = { id, y, t, startOffset: curOffset, target };
    moves = [{ y, t }];
    isDragging = true;
  }

  function dragTo(y: number, now: number) {
    const st = start;
    if (!st) return;
    moves.push({ y, t: now });
    const cutoff = now - 80;
    while (moves.length > 0 && moves[0].t < cutoff) moves.shift();

    // Dragging down (dy > 0) increases Y offset; dragging up (dy < 0) decreases Y offset
    let next = st.startOffset + (y - st.y);
    const v = vh();
    const peekOff = offsetFor("peek");
    const maxOff = sheetFullPx() + BLEED;
    if (next < 0) {
      // Upward overshoot past full: gentle rubber-band capped inside the bottom bleed
      next = -Math.min(BLEED - 2, rubberband(-next, v, 0.3));
    } else if (next > peekOff) {
      // With dismissOnDrag, follow the finger 1:1 all the way off the bottom edge; otherwise rubber-band past peek
      next = dismissOnDrag ? Math.min(maxOff, next) : peekOff + rubberband(next - peekOff, v, 0.4);
    }
    dragOffset = next;
    if (sheet) sheet.style.transform = `translate3d(0, ${next}px, 0)`;
  }

  function endDrag(y: number, t: number, allowTap: boolean) {
    const st = start;
    if (!st) return;
    start = null;
    isDragging = false;

    const moved = Math.abs(y - st.y);
    const elapsed = t - st.t;

    // Quick tap toggle on the header handle
    if (allowTap && moved < 6 && elapsed < 250) {
      if (!st.target?.closest?.("button,a,input,[role='button']")) {
        settle(snap === "peek" ? "half" : snap === "half" ? "full" : "half");
      }
      return;
    }

    const releaseVel = releaseVelocity(moves, { y, t });

    const fullH = sheetFullPx();
    const curVisibleH = fullH - dragOffset;
    const projectedH = curVisibleH - (releaseVel / 1000) * 120;
    const [fullV, halfV, peekV] = [visibleAt("full"), visibleAt("half"), visibleAt("peek")];

    // Dragged past half of peek or flung downward past it: dismiss off the bottom edge
    if (dismissOnDrag && shouldDismissSheet(curVisibleH, projectedH, peekV, releaseVel)) {
      const remaining = fullH + BLEED - dragOffset;
      if (prefersReducedMotion() || remaining <= 2) return onClose();
      parked = "100%";
      // translate(100%) is the section's own height, the bleed included
      const ms = settleMs(remaining, releaseVel);
      if (sheet) {
        sheet.style.transition = `transform ${ms}ms var(--ease-spring)`;
        sheet.style.transform = "translate3d(0, 100%, 0)";
      }
      afterSettle(ms, onClose);
      return;
    }

    settle(projectedH >= (fullV + halfV) / 2 ? "full" : projectedH <= (halfV + peekV) / 2 ? "peek" : "half", releaseVel);
  }

  function cancelDrag() {
    if (!start) return;
    start = null;
    isDragging = false;
    settle(snap);
  }

  function onPointerDown(e: PointerEvent) {
    if (start != null || !e.isPrimary) return;
    if ((e.target as HTMLElement).closest?.("button,a,input,[role='button']")) return;
    beginDrag(e.pointerId, e.clientY, e.timeStamp, e.target as HTMLElement);
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  }

  /* Pulling the content down while its list is scrolled to the top (or pulling up from peek / a non-scrolling body)
     drags the sheet directly via GPU translate3d. Non-passive touchmove stops browser overscroll when driving the sheet.
     A touch's events stay targeted at the element it began on: once a poll removes that element they no longer bubble
     to the content and the sheet would never let go, so move/end also listen on it, per gesture. The content keeps its
     own non-passive touchmove: the browser decides at touchstart, from the listeners there, if moves are cancelable. */
  $effect(() => {
    const root = content;
    if (desktop || !root) return;
    let bound: HTMLElement | null = null;
    // a connected target's events bubble to the content and are handled there
    const skip = (e: TouchEvent) => e.currentTarget !== root && (e.currentTarget as Node).isConnected;
    const unbind = () => {
      bound?.removeEventListener("touchmove", onMove);
      bound?.removeEventListener("touchend", onEnd);
      bound?.removeEventListener("touchcancel", onEnd);
      bound = null;
    };
    const findTouch = (list: TouchList, id: number): Touch | null => {
      for (let i = 0; i < list.length; i++) if (list[i].identifier === id) return list[i];
      return null;
    };
    const onStart = (e: TouchEvent) => {
      if (touch?.mode === "sheet") {
        // a reused identifier (Chrome on Android numbers fingers from 0 again) arrives as a changed touch
        if (findTouch(e.touches, touch.id) && !findTouch(e.changedTouches, touch.id)) return;
        // that gesture's end never arrived: let the sheet settle and take this touch
        if (start?.id === TOUCH_DRAG) cancelDrag();
      }
      unbind();
      const t = e.touches[0];
      touch =
        e.touches.length === 1 && start == null && !(e.target as Element).closest?.("input,textarea,select")
          ? { id: t.identifier, x: t.clientX, y: t.clientY, mode: "pending" }
          : null;
      if (!touch || !e.target || e.target === root) return;
      bound = e.target as HTMLElement;
      bound.addEventListener("touchmove", onMove, { passive: false });
      bound.addEventListener("touchend", onEnd);
      bound.addEventListener("touchcancel", onEnd);
    };
    const onMove = (e: TouchEvent) => {
      if (skip(e)) return;
      const tr = touch;
      if (!tr || tr.mode === "native") return;
      const t = findTouch(e.touches, tr.id);
      if (!t) return;
      if (tr.mode === "pending") {
        const dx = t.clientX - tr.x;
        const dy = t.clientY - tr.y;
        if (Math.abs(dx) < 4 && Math.abs(dy) < 4) return;
        const vertical = Math.abs(dy) > Math.abs(dx);
        // a removed target's subtree has no scroller to find: a list scroll must not become a sheet drag
        if (!vertical || !e.cancelable || !(e.target as Node).isConnected) {
          tr.mode = "native";
          return;
        }
        const scroller = scrollerOf(e.target as Element, root);
        const pullDown = dy > 0 && (!scroller || scroller.scrollTop <= 0);
        const pullUp = dy < 0 && (snap === "peek" || !scroller);
        if (!pullDown && !pullUp) {
          tr.mode = "native";
          return;
        }
        tr.mode = "sheet";
        beginDrag(TOUCH_DRAG, t.clientY, e.timeStamp, null);
      }
      if (e.cancelable) e.preventDefault();
      dragTo(t.clientY, e.timeStamp);
    };
    const onEnd = (e: TouchEvent) => {
      if (skip(e)) return;
      const tr = touch;
      if (!tr) return;
      const t = findTouch(e.changedTouches, tr.id);
      if (!t && e.type !== "touchcancel") return;
      touch = null;
      unbind();
      if (tr.mode !== "sheet" || start?.id !== TOUCH_DRAG) return;
      // no click on the row the drag started from
      if (e.cancelable) e.preventDefault();
      if (e.type === "touchcancel" || !t) cancelDrag();
      else endDrag(t.clientY, e.timeStamp, false);
    };
    root.addEventListener("touchstart", onStart, { passive: true });
    root.addEventListener("touchmove", onMove, { passive: false });
    root.addEventListener("touchend", onEnd);
    root.addEventListener("touchcancel", onEnd);
    return () => {
      root.removeEventListener("touchstart", onStart);
      root.removeEventListener("touchmove", onMove);
      root.removeEventListener("touchend", onEnd);
      root.removeEventListener("touchcancel", onEnd);
      unbind();
    };
  });
</script>

<svelte:window onkeydown={onKey} />

{#if desktop}
  <!-- ARIA in HTML allows role="dialog" on <section>; openSheetCover() finds the sheet by section[role="dialog"] -->
  <!-- svelte-ignore a11y_no_noninteractive_element_to_interactive_role -->
  <section
    bind:this={sheet}
    tabindex="-1"
    role="dialog"
    aria-label={ariaLabel}
    class="surface absolute bottom-3 left-3 top-[72px] z-[1001] flex w-[400px] flex-col overflow-hidden rounded-3xl outline-none {from != null ? '' : 'animate-rise'} xl:top-3"
  >
    <div class="shrink-0 {swapIn}">{@render header()}</div>
    <div class="relative flex min-h-0 flex-1 flex-col {swapIn}" onscrollcapture={onContentScroll}>
      <div
        class="pointer-events-none absolute inset-x-0 top-0 z-10 h-3 bg-gradient-to-b from-surface to-transparent transition-opacity duration-150 ease-out-soft {scrolled ? '' : 'opacity-0'}"
        aria-hidden="true"
      ></div>
      {@render children()}
    </div>
  </section>
{:else}
  <!-- svelte-ignore a11y_no_noninteractive_element_to_interactive_role -->
  <section
    bind:this={sheet}
    tabindex="-1"
    role="dialog"
    aria-label={ariaLabel}
    data-snap={snap}
    class="surface absolute inset-x-0 z-[1001] flex flex-col overflow-hidden rounded-t-[28px] outline-none {isDragging
      ? 'select-none'
      : ''} {from != null ? '' : 'motion-reduce:animate-fade'}"
    style:bottom="-{BLEED}px"
    style:padding-bottom="{BLEED}px"
    style:height="calc(min(75dvh, 100dvh - env(safe-area-inset-top, 0px) - 3.5rem) + {BLEED}px)"
    style:transform={`translate3d(0, ${parked === "100%" ? parked : `${parked ?? settledOffset}px`}, 0)`}
    style:will-change={isDragging ? "transform" : undefined}
    style:box-shadow="var(--shadow-sheet)"
    ontransitionend={(e) => e.target === sheet && e.propertyName === "transform" && land()}
  >
    <div
      bind:this={dragZone}
      bind:offsetHeight={dragH}
      class="shrink-0 cursor-grab select-none active:cursor-grabbing"
      role="presentation"
      onpointerdown={onPointerDown}
      onpointermove={(e) => e.pointerId === start?.id && dragTo(e.clientY, e.timeStamp)}
      onpointerup={(e) => e.pointerId === start?.id && endDrag(e.clientY, e.timeStamp, true)}
      onpointercancel={(e) => e.pointerId === start?.id && cancelDrag()}
      style:touch-action="none"
      style:scroll-padding-bottom="env(safe-area-inset-bottom, 0px)"
    >
      <div class="flex w-full items-center justify-center pb-1.5 pt-2" aria-hidden="true">
        <div class="h-1 w-9 rounded-full bg-tint/20 transition-colors hover:bg-tint/35 active:bg-tint/45"></div>
      </div>
      <div class={swapIn}>{@render header()}</div>
    </div>
    <div
      bind:this={content}
      class="relative min-h-0 flex-1 overflow-hidden {swapIn}"
      onscrollcapture={onContentScroll}
      style:touch-action="pan-y"
      style:padding-bottom="{heldPad ?? settledOffset}px"
    >
      <div
        class="pointer-events-none absolute inset-x-0 top-0 z-10 h-3 bg-gradient-to-b from-surface to-transparent transition-opacity duration-150 ease-out-soft {scrolled ? '' : 'opacity-0'}"
        aria-hidden="true"
      ></div>
      {@render children()}
    </div>
  </section>
{/if}
