<script lang="ts">
  import { STOP_COLOR, TRAM_STOP_COLOR } from "@/lib/client/format";
  import { BUS_GLYPH, STOP_GLYPH_VIEWBOX, TRAM_GLYPH } from "@/lib/client/stopGlyphs";
  import type { Stop } from "@/lib/client/types";

  /** The map's stop marker in miniature: disc for a stop, rounded square for a station, the rail station's sign.
   *  `class` sizes the box it is centred in. */
  let { stop, class: box = "h-7 w-9" }: { stop: Stop; class?: string } = $props();
  const station = $derived(!!stop.isStation || !!stop.rail);
</script>

<span class="grid shrink-0 place-items-center {box}" aria-hidden="true">
  {#if stop.rail}
    <img src="/rail-station.svg" alt="" class="h-[22px] w-[22px]" />
  {:else}
    <span
      style:background={stop.tram ? TRAM_STOP_COLOR : STOP_COLOR}
      class="grid place-items-center text-white {station
        ? 'h-[22px] w-[22px] rounded-[7px]'
        : 'h-[20px] w-[20px] rounded-full'}"
    >
      <svg viewBox={STOP_GLYPH_VIEWBOX} fill="currentColor" class={station ? "size-[18px]" : "size-[16px]"}
        ><path d={stop.tram ? TRAM_GLYPH : BUS_GLYPH} /></svg
      >
    </span>
  {/if}
</span>
