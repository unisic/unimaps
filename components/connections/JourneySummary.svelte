<script lang="ts">
  import { quintOut } from "svelte/easing";
  import { fly } from "svelte/transition";

  import Icon from "@/components/Icon.svelte";
  import { ClockIcon, PersonSimpleWalkIcon } from "@/components/icon-paths";
  import ModeIcon from "@/components/ui/ModeIcon.svelte";
  import { addMinutesToHHMM, delayClass, delayTxt, minsToLeave, operatorColor } from "@/lib/client/format";
  import { formatDistance } from "@/lib/client/geo";
  import { journeySegments, legCity, legMode } from "@/lib/client/journey";
  import { prefersReducedMotion } from "@/lib/client/motion";
  import type { ConnectionItinerary } from "@/lib/client/types";
  import { delayMinutes } from "@/lib/shared/departures";

  /** One journey at a glance; spans only, so it fits inside a button: the clock times and the wait to leave, the
   *  journey as a strip (rides in their line colours, walks, waits; widths by minutes), the totals. The result card and
   *  JourneyView's header share it; JourneyView drops the strip where its leg tabs carry the same lines and minutes. */
  let {
    it,
    delays,
    now,
    live,
    dayLabel,
    strip = true,
  }: {
    it: ConnectionItinerary;
    /** each leg's live delay (s, null = none) */
    delays: readonly (number | null)[];
    /** seconds since midnight */
    now: number;
    /** the journey runs today, so a countdown means something */
    live: boolean;
    dayLabel?: string;
    strip?: boolean;
  } = $props();

  /* the whole way on foot: nothing to catch, so no countdown and no transfers */
  const onFoot = $derived(it.type === "walk");
  const lead = $derived(delays[0] ?? null);
  /* the first ride off its plan by more than a minute, as JourneyView's boarding row: the plan struck, the live time */
  const liveDep = $derived(lead != null && Math.abs(lead) > 60 ? addMinutesToHHMM(it.departureTime, delayMinutes(lead)) : null);
  const mins = $derived(live && !onFoot ? minsToLeave(it.departureSecs + (delays[0] ?? 0), now) : null);
  const segments = $derived(journeySegments(it));
  const walk = $derived(it.walkMinutes ?? segments.reduce((a, s) => a + (s.kind === "walk" ? s.mins : 0), 0));
  // past three rides the mode glyphs would push the last line numbers out of a phone-wide strip
  const glyphs = $derived(segments.filter((s) => s.kind === "ride").length <= 3);
  const xfers = $derived(it.transfersCount === 1 ? "1 przesiadka" : it.transfersCount < 5 ? `${it.transfersCount} przesiadki` : `${it.transfersCount} przesiadek`);
  // the new minute drops in from above, like a departure board; local to the {#key}, so a card's own entrance skips it
  const tick = () => ({ y: "-60%", duration: prefersReducedMotion() ? 0 : 240, easing: quintOut });
</script>

<span class="block">
  <!-- door to door, as the results are sorted and the duration counted: with a walk to the first stop the first time
       is when to leave the house, the countdown's "Wyjdź" -->
  <span class="flex items-center justify-between gap-3">
    <span class="min-w-0 text-[19px] font-[650] tracking-[-0.02em] tabular-nums text-text">
      <span class="sr-only">{it.accessWalkMins ? "wyjście" : "odjazd"}</span>{#if liveDep}<s
          class="mr-1 text-[14px] font-medium tracking-normal text-text-faint">{it.departureTime}</s
        ><span class={delayClass(lead)}>{liveDep}</span
        >{:else}{it.departureTime}{/if}<span aria-hidden="true" class="mx-1 font-medium text-text-mute">→</span><span
        class="sr-only">przyjazd</span
      >{it.arrivalTime}
      {#if it.arrivesNextDay}<span class="text-[12px] font-medium tracking-normal text-late" title="Przyjazd następnego dnia">+1 d.</span>{/if}
    </span>
    {#if mins != null}
      <span
        class="inline-flex h-[22px] shrink-0 items-center gap-1 rounded-[11px] px-2 text-[12px] font-semibold tabular-nums {it.accessWalkMins
          ? 'bg-good/14 text-good'
          : 'bg-surface-3 text-text-mute'}"
      >
        {#if it.accessWalkMins || mins}<span>{it.accessWalkMins ? (mins ? "Wyjdź za" : "Wyjdź") : "za"}</span>{/if}
        <span class="inline-block overflow-hidden">
          {#key mins}
            <span in:fly={tick()} class="inline-block">{mins === 0 ? "teraz" : mins}</span>
          {/key}
        </span>
        {#if mins > 0}<span>min</span>{/if}
      </span>
    {:else if dayLabel && dayLabel !== "Dziś"}
      <span class="inline-flex h-[22px] shrink-0 items-center rounded-[11px] bg-surface-3 px-2 text-[12px] font-semibold text-text-mute">{dayLabel}</span>
    {/if}
  </span>

  <!-- the strip draws in left to right, the way the journey goes (.journey-strip) -->
  {#if strip}
    <span class="journey-strip mt-3 mb-2.5 flex h-[26px] gap-[3px] overflow-hidden">
      {#each segments as s, i (i)}
        {#if s.kind === "ride"}
          <!-- no min width: a ride never shrinks below its glyph and number -->
          <span
            class="flex items-center justify-center gap-[3px] whitespace-nowrap rounded-[7px] px-1.5 text-[12.5px] font-[650] tabular-nums text-white"
            style:flex="{s.mins} 1 0%"
            style:background={operatorColor(s.leg.operator, s.leg.line, legCity(s.leg), s.leg.agency)}
            title="Linia {s.leg.line}, {s.mins} min"
            >{#if glyphs}<span class="text-[14px]"><ModeIcon mode={legMode(s.leg)} /></span>{/if}{s.leg.line}</span
          >
        {:else if s.kind === "walk"}
          <span
            class="flex min-w-[22px] items-center justify-center rounded-[7px] bg-surface-3 text-[14px] text-text-mute"
            style:flex="{s.mins} 1 0%"
            title="Pieszo {s.mins} min"><Icon icon={PersonSimpleWalkIcon} /></span
          >
        {:else}
          <span
            class="min-w-3 rounded-[7px] bg-[image:repeating-linear-gradient(90deg,var(--color-surface-3)_0_3px,transparent_3px_6px)]"
            style:flex="{s.mins} 1 0%"
            title="Czekasz {s.mins} min"
          ></span>
        {/if}
      {/each}
    </span>
  {/if}

  <span class="{strip ? '' : 'mt-2'} flex items-center gap-3 text-[12.5px] tabular-nums text-text-mute">
    <span class="flex items-center gap-1"><Icon icon={ClockIcon} class="text-[14px]" />{it.totalDurationMins} min</span>
    <span>{onFoot ? `pieszo ${formatDistance(it.walkMetres ?? 0)}` : it.transfersCount ? xfers : "bez przesiadek"}</span>
    {#if walk > 0 && !onFoot}
      <span class="flex items-center gap-1"
        ><Icon icon={PersonSimpleWalkIcon} class="text-[14px]" />{walk} min<span class="sr-only"> pieszo</span></span
      >
    {/if}
    {#if delays[0] != null}
      <span class="ml-auto font-medium {delayClass(delays[0])}">{delayTxt(delays[0])}</span>
    {/if}
  </span>
</span>
