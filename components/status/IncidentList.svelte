<script lang="ts">
  import { causeLine, fmtDay, fmtDuration, fmtTime, fmtWhen, incidentView, lastedSec } from "@/lib/client/statusDays";
  import type { Incident } from "@/lib/shared/status";

  let {
    incidents,
    checkedAt,
    where,
  }: {
    /** newest first, as the server sends them */
    incidents: Incident[];
    checkedAt: number;
    /** "Bielsko-Biała, MZK": the region and source an incident is on */
    where: (i: Incident) => string;
  } = $props();

  let older = $state(false);
  const view = $derived(incidentView(incidents, checkedAt, older));

  function when(i: Incident): string {
    if (i.end == null) return `trwa od ${fmtWhen(i.start, checkedAt)}`;
    if (!i.end_known) return `od ${fmtTime(i.start)}, koniec nieznany`;
    return `${fmtTime(i.start)}-${fmtWhen(i.end, i.start)}`;
  }
  /* an unknown end: the source went quiet mid-outage, so it lasted at least what was measured */
  const lasted = (i: Incident) =>
    `${i.end != null && !i.end_known ? "co najmniej " : ""}${fmtDuration(lastedSec(i, checkedAt))}`;
</script>

{#snippet item(i: Incident)}
  <li class="py-3">
    <p class="text-[14px] font-medium [overflow-wrap:anywhere]">{where(i)}</p>
    <p class="mt-0.5 text-[13px] tabular-nums text-text-mute">{when(i)}, {lasted(i)}</p>
    <p class="text-[13px] text-text-mute first-letter:uppercase">
      {causeLine(i.cause, i.blame, i.city)}
    </p>
  </li>
{/snippet}

<section class="mt-10" aria-labelledby="incidents-title">
  <h2 id="incidents-title" class="text-[17px] font-semibold tracking-tight">Zdarzenia</h2>
  {#if view.ongoing.length}
    <h3 class="mt-4 text-[13px] font-medium text-danger">Trwają</h3>
    <ul class="divide-y divide-hairline">
      {#each view.ongoing as i (i.id)}{@render item(i)}{/each}
    </ul>
  {/if}
  {#each view.groups as g (g.day)}
    <h3 class="mt-4 text-[13px] font-medium text-text-mute first-letter:uppercase">{fmtDay(g.day, "long")}</h3>
    <ul class="divide-y divide-hairline">
      {#each g.items as i (i.id)}{@render item(i)}{/each}
    </ul>
  {/each}
  {#if !view.ongoing.length && !view.groups.length}
    <p class="mt-3 text-[13px] text-text-mute">Brak zdarzeń w ostatnich 14 dniach.</p>
  {/if}
  {#if view.more}
    <button
      type="button"
      onclick={() => (older = !older)}
      aria-expanded={older}
      class="-ml-3 mt-2 inline-flex min-h-10 items-center rounded-full px-3 text-[13px] font-medium text-text-mute transition-colors hover:bg-tint/8 hover:text-text"
    >
      {older ? "Ukryj starsze" : "Pokaż starsze"}
    </button>
  {/if}
</section>
