<script lang="ts">
  import { onMount, type Snippet } from "svelte";

  import { FULL, HALF, PEEK, registerSheetCover, SNAP_COVER, type Snap } from "@/components/sheet";

  let {
    onClose,
    desktop,
    ariaLabel,
    initialSnap = "half",
    dismissOnDrag = false,
    header,
    children,
  }: {
    onClose: () => void;
    /** md+: render as a docked left panel instead of a draggable sheet */
    desktop: boolean;
    ariaLabel: string;
    /** mobile snap the sheet opens at (default "half" / 2/4 screen) */
    initialSnap?: Snap;
    /** allow closing via extreme downward swipe from peek (default false) */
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

  // Apple WWDC 2018 Fluid Interfaces rubber-band formula
  function rubberband(overshoot: number, dimension: number, constant = 0.45): number {
    return (overshoot * dimension * constant) / (dimension + constant * Math.abs(overshoot));
  }

  // svelte-ignore state_referenced_locally
  let snap = $state<Snap>(initialSnap);
  let isDragging = $state(false);
  let mounted = $state(false);
  let winH = $state(typeof window !== "undefined" ? window.innerHeight : 800);

  let sheet = $state<HTMLElement>();
  let content = $state<HTMLDivElement>();

  let start: { id: number; y: number; t: number; startOffset: number; target: HTMLElement | null } | null = null;
  let moves: { y: number; t: number }[] = [];
  let dragOffset = 0;
  let dismissTimer: ReturnType<typeof setTimeout> | null = null;
  /** a touch in the content: undecided, driving the sheet, or left to the browser (scroll, tap) */
  let touch: { id: number; x: number; y: number; mode: "pending" | "sheet" | "native" } | null = null;

  /** Effective sheet full height (minus bottom bleed) in pixels. */
  const sheetFullPx = () => Math.max(160, Math.min(FULL * winH, winH - 56));
  const offsetFor = (s: Snap): number => {
    const fullH = sheetFullPx();
    const visibleH = Math.min(fullH, SNAP_COVER[s] * winH);
    return Math.max(0, Math.round(fullH - visibleH));
  };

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
    return registerSheetCover(() => (covered() ? 0 : desktop ? 1 : SNAP_COVER[snap]));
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
    return () => {
      if (dismissTimer) clearTimeout(dismissTimer);
      if (restore && restore.isConnected) restore.focus?.({ preventScroll: true });
    };
  });

  // Entrance transition on mount + reset drag state if switching to desktop
  $effect(() => {
    if (desktop) {
      start = null;
      touch = null;
      isDragging = false;
      return;
    }
    const raf = requestAnimationFrame(() => (mounted = true));
    return () => cancelAnimationFrame(raf);
  });

  function clearDismiss() {
    if (dismissTimer) {
      clearTimeout(dismissTimer);
      dismissTimer = null;
    }
  }

  function settle(to: Snap) {
    clearDismiss();
    mounted = true;
    snap = to;
    dragOffset = offsetFor(to);
    if (sheet) {
      sheet.style.transition = "transform 0.35s var(--ease-spring)";
      sheet.style.transform = `translate3d(0, ${dragOffset}px, 0)`;
    }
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
    clearDismiss();
    mounted = true;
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
    if (next < 0) {
      // Upward overshoot past full: gentle rubber-band capped inside the bottom bleed
      next = -Math.min(BLEED - 2, rubberband(-next, v, 0.3));
    } else if (next > peekOff) {
      // Downward overshoot past peek: smooth rubber-band (no min-height wall)
      next = peekOff + rubberband(next - peekOff, v, dismissOnDrag ? 0.65 : 0.4);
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

    // Release velocity (px/s, positive = downward)
    let releaseVel = 0;
    if (moves.length >= 2) {
      const first = moves[0];
      const last = moves[moves.length - 1];
      const dt = (last.t - first.t) / 1000;
      if (dt > 0.008) releaseVel = (last.y - first.y) / dt;
    }

    const fullH = sheetFullPx();
    const curVisibleH = fullH - dragOffset;
    const projectedH = curVisibleH - (releaseVel / 1000) * 120;
    const v = vh();

    // Optional explicit swipe-to-dismiss (only if enabled & swiping fast past peek)
    if (dismissOnDrag && projectedH < PEEK * v - 80 && releaseVel > 900) {
      mounted = false;
      if (sheet) {
        sheet.style.transition = "transform 0.28s var(--ease-spring)";
        sheet.style.transform = "translate3d(0, 100%, 0)";
      }
      clearDismiss();
      dismissTimer = setTimeout(onClose, 280);
      return;
    }

    settle(projectedH >= ((FULL + HALF) / 2) * v ? "full" : projectedH <= ((HALF + PEEK) / 2) * v ? "peek" : "half");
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
    class="surface absolute bottom-3 left-3 top-[72px] z-[1001] flex w-[400px] flex-col overflow-hidden rounded-3xl outline-none animate-rise xl:top-3"
  >
    <div class="shrink-0">{@render header()}</div>
    <div class="relative flex min-h-0 flex-1 flex-col">
      <div
        class="pointer-events-none absolute inset-x-0 top-0 z-10 h-3 bg-gradient-to-b from-surface to-transparent"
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
    class="surface absolute inset-x-0 z-[1001] flex flex-col overflow-hidden rounded-t-[24px] outline-none {isDragging
      ? 'select-none'
      : ''}"
    style:bottom="-{BLEED}px"
    style:padding-bottom="{BLEED}px"
    style:height="calc(min(75dvh, 100dvh - env(safe-area-inset-top, 0px) - 3.5rem) + {BLEED}px)"
    style:transform={mounted ? `translate3d(0, ${settledOffset}px, 0)` : "translate3d(0, 100%, 0)"}
    style:transition={isDragging ? "none" : "transform 0.35s var(--ease-spring)"}
    style:will-change={isDragging ? "transform" : undefined}
    style:box-shadow="var(--shadow-sheet)"
  >
    <div
      class="shrink-0 cursor-grab select-none active:cursor-grabbing"
      role="presentation"
      onpointerdown={onPointerDown}
      onpointermove={(e) => e.pointerId === start?.id && dragTo(e.clientY, e.timeStamp)}
      onpointerup={(e) => e.pointerId === start?.id && endDrag(e.clientY, e.timeStamp, true)}
      onpointercancel={(e) => e.pointerId === start?.id && cancelDrag()}
      style:touch-action="none"
    >
      <div class="flex w-full items-center justify-center pb-1.5 pt-2" aria-hidden="true">
        <div class="h-1 w-9 rounded-full bg-tint/20 transition-colors hover:bg-tint/35 active:bg-tint/45"></div>
      </div>
      {@render header()}
    </div>
    <div
      bind:this={content}
      class="relative min-h-0 flex-1 overflow-hidden"
      style:touch-action="pan-y"
      style:padding-bottom="{settledOffset}px"
    >
      <div
        class="pointer-events-none absolute inset-x-0 top-0 z-10 h-3 bg-gradient-to-b from-surface to-transparent"
        aria-hidden="true"
      ></div>
      {@render children()}
    </div>
  </section>
{/if}
