<script lang="ts">
  import type { ArchiveCourse } from "@/lib/shared/archive";
  import { classifyDelay } from "@/lib/shared/fleet";

  import { AXIS_END } from "../brygady/charts";
  import { clockFromSecs, DELAY_FILL } from "../brygady/common";

  /** A vehicle's day as one strip: each course a block from its start to its end, coloured by its delay class. */
  let { courses }: { courses: ArchiveCourse[] } = $props();

  const from = $derived(Math.max(0, Math.floor(Math.min(...courses.map((c) => c.startSecs)) / 3600) * 3600));
  const to = $derived(
    Math.min(AXIS_END, Math.ceil(Math.max(...courses.map((c) => endOf(c))) / 3600) * 3600),
  );
  const range = $derived(Math.max(3600, to - from));
  const hours = $derived(Array.from({ length: Math.round(range / 3600) + 1 }, (_, i) => from + i * 3600));
  const step = $derived(range > 12 * 3600 ? 3 : range > 6 * 3600 ? 2 : 1);

  function endOf(c: ArchiveCourse): number {
    const e = c.leftAtSecs ?? c.endSecs;
    return Math.max(e < c.startSecs ? e + 86400 : e, c.startSecs + 60);
  }
  const pct = (s: number) => ((s - from) / range) * 100;
</script>

<div class="relative pb-5" role="img" aria-label="Kursy wozu w ciągu dnia od {clockFromSecs(from)} do {clockFromSecs(to)}">
  <div class="relative h-7 overflow-hidden rounded-lg bg-surface-3">
    {#each courses as c (c.seq)}
      <span
        class="absolute inset-y-0 border-x border-surface {c.status === 'cancelled' ? 'opacity-60' : ''}"
        style:left="{pct(c.startSecs)}%"
        style:width="{Math.max(0.4, pct(endOf(c)) - pct(c.startSecs))}%"
        style:background={c.status === "cancelled"
          ? `repeating-linear-gradient(45deg, var(--color-danger) 0 2px, transparent 2px 5px)`
          : DELAY_FILL[classifyDelay(c.delaySec)]}
        title="{c.line} {clockFromSecs(c.startSecs)}–{clockFromSecs(endOf(c))} {c.from} → {c.to}"
      ></span>
    {/each}
  </div>
  {#each hours as h, i (h)}
    {#if i % step === 0}
      <span class="absolute bottom-0 -translate-x-1/2 text-[11px] text-text-faint tabular-nums" style:left="{pct(h)}%">{clockFromSecs(h).slice(0, 2)}</span>
    {/if}
  {/each}
</div>
