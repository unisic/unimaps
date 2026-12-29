<script lang="ts">
  import { onMount, type Snippet } from "svelte";

  import Icon from "@/components/Icon.svelte";
  import { CaretLeftIcon, CaretRightIcon } from "@/components/icon-paths";
  import { prefersReducedMotion } from "@/lib/client/motion";

  /** One row of chips that scrolls sideways. A finger swipes it; a mouse gets an arrow over each edge that hides chips,
   *  and its wheel turns sideways. `reset`: a new value starts the row at its first chip again. */
  let { reset, children }: { reset?: unknown; children: Snippet } = $props();

  let box: HTMLDivElement | undefined = $state();
  let row: HTMLDivElement | undefined = $state();
  let before = $state(false);
  let after = $state(false);

  function measure() {
    if (!box) return;
    before = box.scrollLeft > 1;
    after = box.scrollLeft + box.clientWidth < box.scrollWidth - 1;
  }

  onMount(() => {
    const el = box;
    if (!el || !row) return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    ro.observe(row);
    /* not passive: a turned wheel must not scroll the list below too; at either end it does again */
    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey || e.shiftKey || Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return;
      if (e.deltaY > 0 ? !after : !before) return;
      e.preventDefault();
      el.scrollLeft += e.deltaMode === WheelEvent.DOM_DELTA_LINE ? e.deltaY * 32 : e.deltaY;
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => {
      ro.disconnect();
      el.removeEventListener("wheel", onWheel);
    };
  });

  $effect(() => {
    void reset;
    if (box) box.scrollLeft = 0;
  });

  const page = (dir: 1 | -1) =>
    box?.scrollBy({ left: dir * box.clientWidth * 0.7, behavior: prefersReducedMotion() ? "auto" : "smooth" });
</script>

<!-- out of the tab order: the keyboard walks the chips themselves, and focus scrolls them into view -->
{#snippet arrow(dir: 1 | -1)}
  <div
    class="pointer-events-none absolute inset-y-0 z-[2] hidden w-16 items-center from-surface from-55% to-transparent pointer-fine:flex {dir <
    0
      ? 'left-0 justify-start bg-linear-to-r pl-2'
      : 'right-0 justify-end bg-linear-to-l pr-2'}"
  >
    <button
      type="button"
      tabindex="-1"
      aria-hidden="true"
      title={dir < 0 ? "Poprzednie" : "Następne"}
      onclick={() => page(dir)}
      class="tap pointer-events-auto grid size-8 place-items-center rounded-full bg-surface-2 text-[14px] text-text hover:bg-surface-3"
    >
      <Icon icon={dir < 0 ? CaretLeftIcon : CaretRightIcon} weight="bold" />
    </button>
  </div>
{/snippet}

<!-- py-1 keeps the chips' 40 px hit areas and focus rings inside the scroller, which clips; -my-1 takes it back -->
<div class="relative -my-1">
  <div bind:this={box} onscroll={measure} class="overflow-x-auto [scrollbar-width:none]" style:touch-action="pan-x">
    <div bind:this={row} class="flex w-max gap-1.5 px-4 py-1">{@render children()}</div>
  </div>
  {#if before}{@render arrow(-1)}{/if}
  {#if after}{@render arrow(1)}{/if}
</div>
