<script lang="ts" module>
  export type NavTab = "map" | "nearby" | "favs" | "settings";
</script>

<script lang="ts">
  import Icon from "@/components/Icon.svelte";
  import { ClockIcon, MapTrifoldIcon, PathIcon, SlidersHorizontalIcon, StarIcon, type IconDef } from "@/components/icon-paths";
  import { prefersReducedMotion } from "@/lib/client/motion";

  /** The tab bar as a floating capsule of translucent material over the map, the selection a lens that slides
   *  between tabs and can be dragged. Ulubione and Ustawienia are pages over the map, W pobliżu opens a sheet.
   *  The connection search ends it: the capsule's end in the accent colour, an action, not a tab. */
  let {
    tab,
    onTab,
    onRoute,
  }: {
    tab: NavTab;
    onTab: (t: NavTab) => void;
    /** from: the end's box on screen, the planner grows out of it */
    onRoute: (from: DOMRect) => void;
  } = $props();

  const TABS: { id: NavTab; label: string; icon: IconDef }[] = [
    { id: "map", label: "Mapa", icon: MapTrifoldIcon },
    { id: "nearby", label: "W pobliżu", icon: ClockIcon },
    { id: "favs", label: "Ulubione", icon: StarIcon },
    { id: "settings", label: "Ustawienia", icon: SlidersHorizontalIcon },
  ];

  /* WAAPI takes no var() as an easing: this is --ease-out-soft, and MOVE_MS the lens transition in <style> */
  const EASE_OUT_SOFT = "cubic-bezier(0.22, 1, 0.36, 1)";
  const MOVE_MS = 380;
  /* a finger travels this far sideways before the press becomes a drag, so a tap stays a tap */
  const SLOP = 8;
  /* once a drag starts the lens reaches the finger within this time, then tracks it 1:1 */
  const CATCH_MS = 140;

  const at = (i: number) => `translateX(${i * 100}%)`;

  /* The bar's end in the accent colour (primary: lavender on dark, deep violet on light, the selected tab's
     colour), painted over the glass: 84 px wide, the glass's own round cap (centred on the
     end's left edge, 29 px) pushing into it. x from the end's left edge, y from the bar's top. The tabs stop 55 px
     from the bar's end, so the lens' cap sits 4 px inside the seam as inside the bar's own cap; the icon is centred
     right of the seam, where the planner's opening starts (ConnectionsDialog) */
  const END = "M0 0H55A29 29 0 0 1 55 58H0A29 29 0 0 0 0 0Z";

  let nav: HTMLElement;
  let track: HTMLDivElement;
  let lens: HTMLSpanElement;
  let blob: HTMLSpanElement;

  const index = $derived(Math.max(0, TABS.findIndex((t) => t.id === tab)));
  /* the column under a dragging finger lights up as the lens passes: where a release lands */
  let over = $state<number | null>(null);
  const shown = $derived(over ?? index);

  let from = -1;
  let dropped = -1;
  let stretch: Animation | undefined;

  $effect(() => {
    const to = index;
    if (from >= 0 && to !== from && to !== dropped) settle(from, to);
    from = to;
    dropped = -1;
  });

  /* the transform transition carries the lens; this stretches it on the way, starting from its current scale so
     a second tap mid-flight never jumps */
  function settle(a: number, b: number) {
    if (prefersReducedMotion()) {
      lens.animate({ opacity: [0, 1] }, { duration: 180, easing: EASE_OUT_SOFT });
      return;
    }
    const now = getComputedStyle(blob).scale;
    stretch?.cancel();
    const sx = Math.min(1.12, 1.03 + 0.03 * Math.abs(b - a));
    stretch = blob.animate(
      [
        { scale: now === "none" ? "1" : now, easing: EASE_OUT_SOFT },
        { scale: `${sx} ${1 - (sx - 1) / 2}`, offset: 0.2, easing: EASE_OUT_SOFT },
        { scale: "1" },
      ],
      MOVE_MS,
    );
  }

  type Drag = { id: number; x: number; y: number; on: boolean; left: number; w: number; t0: number };
  let drag: Drag | null = null;
  let swallow = false;

  function down(e: PointerEvent) {
    swallow = false;
    if (e.isPrimary && e.button === 0) drag = { id: e.pointerId, x: e.clientX, y: e.clientY, on: false, left: 0, w: 0, t0: 0 };
  }

  function move(e: PointerEvent) {
    const d = drag;
    if (!d || e.pointerId !== d.id) return;
    if (!d.on) {
      const dx = Math.abs(e.clientX - d.x);
      const dy = Math.abs(e.clientY - d.y);
      if (dy > SLOP && dy >= dx) drag = null;
      if (dx <= SLOP || !drag) return;
      const r = track.getBoundingClientRect();
      Object.assign(d, { on: true, left: r.left, w: r.width, t0: e.timeStamp });
      nav.setPointerCapture(e.pointerId);
      stretch?.cancel();
      lens.style.willChange = "transform";
    }
    const col = d.w / TABS.length;
    const x = e.clientX - d.left;
    lens.style.transitionDuration = `${Math.max(0, CATCH_MS - (e.timeStamp - d.t0))}ms`;
    lens.style.transform = `translateX(${Math.min(Math.max(x - col / 2, 0), d.w - col)}px)`;
    over = Math.min(Math.max(Math.floor(x / col), 0), TABS.length - 1);
  }

  /* pointerup drops the lens on the column under the finger; pointercancel sends it home */
  function release(e: PointerEvent) {
    const d = drag;
    if (!d || e.pointerId !== d.id) return;
    drag = null;
    if (!d.on) return;
    const pick = e.type === "pointerup" ? over : null;
    const t = pick === null ? null : TABS[pick];
    over = null;
    swallow = true;
    lens.style.willChange = "";
    lens.style.transitionDuration = "";
    lens.style.transform = at(pick !== null && t?.id !== "nearby" ? pick : index);
    if (!t || t.id === tab) return;
    if (t.id !== "nearby") dropped = pick ?? -1;
    onTab(t.id);
  }

  /* a drag ends in no tab's click; a keyboard click (detail 0) always passes */
  function click(e: MouseEvent) {
    if (swallow && e.detail > 0) e.stopPropagation();
    swallow = false;
  }
</script>

<nav
  bind:this={nav}
  aria-label="Nawigacja"
  data-drag={over === null ? undefined : ""}
  onpointerdown={down}
  onpointermove={move}
  onpointerup={release}
  onpointercancel={release}
  onclickcapture={click}
  class="glass bar @container fixed inset-x-3 bottom-[calc(12px+env(safe-area-inset-bottom,0px))] z-[1004] h-[58px] touch-pan-y rounded-full p-1 shadow-[var(--shadow-float)] ring-1 ring-hairline ring-inset md:hidden"
>
  <div bind:this={track} class="relative mr-[55px] flex h-full">
    <span bind:this={lens} aria-hidden="true" class="lens absolute inset-y-0 left-0 w-1/4" style:transform={at(index)}>
      <span bind:this={blob} class="block size-full rounded-full"></span>
    </span>
    {#each TABS as t, i (t.id)}
      {@const on = shown === i}
      <button
        type="button"
        onclick={() => onTab(t.id)}
        aria-current={tab === t.id ? "page" : undefined}
        class="tap relative flex min-w-0 flex-1 rounded-full"
      >
        <span
          class="flex size-full flex-col items-center justify-center gap-[3px] transition-[color] duration-200 ease-out-soft {on
            ? 'text-primary'
            : 'text-text'}"
        >
          <Icon icon={t.icon} size={22} weight="bold" class="shrink-0" />
          <span class="text-[11px] leading-none font-semibold tracking-[0.01em] whitespace-nowrap @max-[256px]:sr-only">{t.label}</span>
        </span>
      </button>
    {/each}
  </div>
</nav>

<!-- after the bar in the DOM at the same z-index, so it paints over the bar's end. The button takes no pointer: only
     its painted shape does, so the glass the seam leaves stays the bar's. Pressed, it changes colour, not scale: a
     scale would open the seam -->
<button
  type="button"
  onclick={(e) => onRoute(e.currentTarget.getBoundingClientRect())}
  aria-label="Wyszukaj połączenie"
  title="Wyszukaj połączenie"
  class="bar group pointer-events-none fixed right-3 bottom-[calc(12px+env(safe-area-inset-bottom,0px))] z-[1004] grid h-[58px] w-[84px] place-items-center pl-[29px] text-[24px] text-surface outline-none md:hidden"
>
  <svg aria-hidden="true" width="84" height="58" viewBox="0 0 84 58" class="absolute inset-0 overflow-visible">
    <path
      d={END}
      class="pointer-events-auto fill-primary transition-[fill] duration-200 ease-out-soft group-hover:fill-(--press) group-active:fill-(--press) group-active:duration-0"
    />
    <path d={END} class="hidden fill-none stroke-text stroke-[4px] group-focus-visible:block" />
  </svg>
  <Icon
    icon={PathIcon}
    weight="bold"
    class="relative transition-[scale] duration-160 ease-spring group-active:duration-100 motion-safe:group-active:scale-[0.88]"
  />
</button>

<style>
  .bar {
    /* pressed: the icon's colour laid over the fill, darker on dark, lighter on light */
    --press: color-mix(in srgb, var(--color-primary) 86%, var(--color-surface));
    animation: rise 240ms var(--ease-spring);
  }
  .bar[data-drag] button {
    scale: 1;
  }
  .lens {
    transition: transform 380ms var(--ease-spring);
  }
  .lens span {
    background-color: color-mix(in srgb, var(--color-primary) 14%, var(--color-surface-2));
  }
  @keyframes rise {
    from {
      opacity: 0;
      translate: 0 8px;
    }
  }
  @keyframes fade {
    from {
      opacity: 0;
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .bar {
      animation-name: fade;
    }
    .lens {
      transition: none;
    }
  }
</style>
