<script lang="ts">
  import { blameText, causeText, fmtDay, fmtDuration, fmtTime, fmtWhen, warsawDay } from "@/lib/client/statusDays";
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

  const DAY = 86_400;
  let older = $state(false);

  const ongoing = $derived(incidents.filter((i) => i.end == null));
  const ended = $derived(
    incidents.filter((i) => i.end != null && i.start >= checkedAt - 90 * DAY).sort((a, b) => b.start - a.start),
  );
  const recent = $derived(ended.filter((i) => i.start >= checkedAt - 14 * DAY));
  /** ended incidents by the Warsaw day they began, newest first */
  const groups = $derived.by(() => {
    const out: { day: string; items: Incident[] }[] = [];
    for (const i of older ? ended : recent) {
      const day = warsawDay(i.start);
      const last = out.at(-1);
      if (last?.day === day) last.items.push(i);
      else out.push({ day, items: [i] });
    }
    return out;
  });

  function when(i: Incident): string {
    if (i.end == null) return `trwa od ${fmtWhen(i.start, checkedAt)}`;
    if (!i.end_known) return `od ${fmtTime(i.start)}, koniec nieznany`;
    return `${fmtTime(i.start)}-${fmtWhen(i.end, i.start)}`;
  }
  /* an unknown end: the source went quiet mid-outage, so it lasted at least what was measured */
  const lasted = (i: Incident) => `${i.end != null && !i.end_known ? "co najmniej " : ""}${fmtDuration(i.down_sec)}`;
</script>

{#snippet item(i: Incident)}
  <li class="py-3">
    <p class="text-[14px] font-medium [overflow-wrap:anywhere]">{where(i)}</p>
    <p class="mt-0.5 text-[13px] tabular-nums text-text-mute">{when(i)}, {lasted(i)}</p>
    <p class="text-[13px] text-text-mute first-letter:uppercase">
      {[causeText(i.cause), blameText(i.blame, i.city)].filter(Boolean).join(", ")}
    </p>
  </li>
{/snippet}

<section class="mt-10" aria-labelledby="incidents-title">
  <h2 id="incidents-title" class="text-[17px] font-semibold tracking-tight">Zdarzenia</h2>
  {#if ongoing.length}
    <h3 class="mt-4 text-[13px] font-medium text-danger">Trwają</h3>
    <ul class="divide-y divide-hairline">
      {#each ongoing as i (i.id)}{@render item(i)}{/each}
    </ul>
  {/if}
  {#each groups as g (g.day)}
    <h3 class="mt-4 text-[13px] font-medium text-text-mute first-letter:uppercase">{fmtDay(g.day, "long")}</h3>
    <ul class="divide-y divide-hairline">
      {#each g.items as i (i.id)}{@render item(i)}{/each}
    </ul>
  {/each}
  {#if !ongoing.length && !groups.length}
    <p class="mt-3 text-[13px] text-text-mute">Brak zdarzeń w ostatnich 14 dniach.</p>
  {/if}
  {#if ended.length > recent.length}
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
