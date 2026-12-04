<script lang="ts">
  import LineBadge from "@/components/ui/LineBadge.svelte";
  import type { ArchiveCity } from "@/lib/client/archive";
  import type { ArchiveCourse } from "@/lib/shared/archive";

  import DelayBadge from "../brygady/DelayBadge.svelte";
  import { clockFromSecs, fmtKm } from "../brygady/common";
  import { archiveBrand, courseDuration, fmtDuration, NUM, TABLE, TD, TH } from "./common";

  /** Courses of a day in order (one vehicle's, or a KB line's): what ran, when, from where to where. */
  let { courses, city }: { courses: ArchiveCourse[]; city: ArchiveCity } = $props();
  const brand = $derived(archiveBrand(city));
  /** KB publishes no brigades */
  const brigades = $derived(courses.some((c) => c.brigade || c.tripName));
</script>

<div class="overflow-x-auto">
  <table class={TABLE}>
    <thead>
      <tr>
        <th class="{TH} {NUM}">Lp.</th>
        <th class={TH}>Linia</th>
        {#if brigades}<th class={TH}>Brygada</th>{/if}
        <th class={TH}>Początek</th>
        <th class={TH}>Koniec</th>
        <th class="{TH} {NUM}">Czas</th>
        <th class={TH}>Trasa</th>
        <th class="{TH} {NUM}">Km</th>
        <th class="{TH} {NUM}">Opóźn.</th>
      </tr>
    </thead>
    <tbody>
      {#each courses as c (c.seq)}
        {@const end = c.leftAtSecs ?? c.endSecs}
        <tr class={c.status === "cancelled" ? "bg-danger/5" : ""}>
          <td class="{TD} {NUM} text-text-faint">{c.seq}</td>
          <td class={TD}><span class="flex"><LineBadge line={c.line} operator={brand.operator} city={brand.lineCity} /></span></td>
          {#if brigades}<td class="{TD} whitespace-nowrap text-text-mute">{c.tripName ?? c.brigade ?? "–"}</td>{/if}
          <td class="{TD} whitespace-nowrap">{clockFromSecs(c.startSecs)}</td>
          <td class="{TD} whitespace-nowrap">
            {clockFromSecs(end)}
            {#if c.leftAtSecs !== undefined && Math.abs(c.leftAtSecs - c.endSecs) >= 120}
              <span class="block text-[11.5px] text-text-faint">plan {clockFromSecs(c.endSecs)}</span>
            {/if}
          </td>
          <td class="{TD} {NUM} whitespace-nowrap">{fmtDuration(courseDuration(c))}</td>
          <td class="{TD} min-w-[14rem]">
            <span class="block text-text">{c.from} → {c.to}</span>
            {#if c.status === "cancelled"}
              <span class="block text-[12px] text-danger">{c.cancelledReason ?? "kurs przerwany"}</span>
            {:else if c.status === "in_progress"}
              <span class="block text-[12px] text-primary">w trasie</span>
            {/if}
          </td>
          <td class="{TD} {NUM}">{fmtKm(c.km)}</td>
          <td class="{TD} {NUM}"><DelayBadge sec={c.delaySec} /></td>
        </tr>
      {/each}
    </tbody>
  </table>
</div>
