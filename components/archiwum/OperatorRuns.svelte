<script lang="ts">
  import ErrorState from "@/components/ui/ErrorState.svelte";
  import SkeletonRows from "@/components/ui/SkeletonRows.svelte";
  import { useArchiveRuns } from "@/lib/client/archive.svelte";
  import type { ArchiveCity } from "@/lib/client/archive";
  import { foldText } from "@/lib/shared/fleet";

  import { clockFromSecs, fmtInt, fmtKm, LINK, MORE_BUTTON, PILL } from "../brygady/common";
  import { courseDuration, coursesWord, downloadCsv, fmtDuration, span, vehicleName, vehiclesWord } from "./common";
  import CourseTable from "./CourseTable.svelte";

  /**
   * "Co gdzie jechało": every vehicle of one operator on the day, each with its single courses in order (start,
   * end, time on the road, first and last stop, line and brigade).
   */
  let {
    city,
    date,
    op,
    onBack,
    onOpen,
  }: { city: ArchiveCity; date: string; op: string; onBack: () => void; onOpen: (side: string) => void } = $props();

  const runs = useArchiveRuns(
    () => city,
    () => date,
    () => ({ op }),
  );
  const PAGE = 25;
  let query = $state("");
  let shown = $state(PAGE);
  let open = $state<Set<string>>(new Set());
  let allOpen = $state(true);

  const vehicles = $derived.by(() => {
    const list = [...(runs.data?.vehicles ?? [])].sort((a, b) => vehicleName(a).localeCompare(vehicleName(b), "pl", { numeric: true }));
    const q = foldText(query.trim());
    return q ? list.filter((v) => foldText(`${vehicleName(v)} ${v.model ?? ""} ${v.blocks.map((b) => b.line).join(" ")}`).includes(q)) : list;
  });
  const total = $derived(vehicles.reduce((a, v) => a + v.courses, 0));

  function toggle(side: string) {
    const next = new Set(open);
    if (next.has(side)) next.delete(side);
    else next.add(side);
    open = next;
  }
  const isOpen = (side: string) => (allOpen ? !open.has(side) : open.has(side));

  function exportCsv() {
    const d = runs.data;
    if (!d) return;
    const rows: (string | number)[][] = [];
    for (const v of vehicles) {
      for (const c of d.runs[v.sideNumber] ?? []) {
        const end = c.leftAtSecs ?? c.endSecs;
        rows.push([
          vehicleName(v),
          v.model ?? "",
          c.seq,
          c.line,
          c.tripName ?? c.brigade ?? "",
          clockFromSecs(c.startSecs),
          clockFromSecs(end),
          fmtDuration(courseDuration(c)),
          c.from,
          c.to,
          c.km.toLocaleString("pl-PL"),
          Math.round(c.delaySec / 60),
          c.status === "cancelled" ? "przerwany" : c.status === "in_progress" ? "w trasie" : "ukończony",
        ]);
      }
    }
    downloadCsv(
      `co-gdzie-jechalo-${city}-${date}-${op.replace(/[^\p{L}\p{N}]+/gu, "-")}.csv`,
      ["Wóz", "Model", "Lp.", "Linia", "Brygada", "Początek", "Koniec", "Czas", "Przystanek początkowy", "Przystanek końcowy", "Km", "Opóźnienie (min)", "Status"],
      rows,
    );
  }
</script>

<div class="flex flex-col gap-4">
  <div class="flex flex-wrap items-center gap-2">
    <button type="button" class={LINK} onclick={onBack}>← Przewoźnicy</button>
    <h2 class="flex-1 text-[18px] font-bold text-text">Co gdzie jechało: {op}</h2>
    <button type="button" class={PILL} onclick={exportCsv} disabled={!runs.data}>Pobierz CSV</button>
  </div>
  <div class="flex flex-wrap items-center gap-2">
    <input
      type="search"
      bind:value={query}
      placeholder="Szukaj wozu, linii…"
      aria-label="Szukaj wozu lub linii"
      class="min-h-10 min-w-0 flex-1 rounded-xl border border-hairline bg-surface px-3 text-[13.5px] text-text outline-none focus:border-primary/60 sm:max-w-xs"
    />
    <button type="button" class={LINK} onclick={() => ((allOpen = !allOpen), (open = new Set()))}>
      {allOpen ? "Zwiń wszystkie" : "Rozwiń wszystkie"}
    </button>
    <span class="text-[12.5px] text-text-mute">{fmtInt(vehicles.length)} {vehiclesWord(vehicles.length)}, {fmtInt(total)} {coursesWord(total)}</span>
  </div>

  {#if runs.data}
    {#each vehicles.slice(0, shown) as v (v.sideNumber)}
      {@const courses = runs.data.runs[v.sideNumber] ?? []}
      <section class="overflow-hidden rounded-2xl border border-hairline bg-surface">
        <header class="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-3">
          <button
            type="button"
            aria-expanded={isOpen(v.sideNumber)}
            onclick={() => toggle(v.sideNumber)}
            class="flex min-h-9 items-baseline gap-2 text-left"
          >
            <span aria-hidden="true" class="text-text-faint">{isOpen(v.sideNumber) ? "▾" : "▸"}</span>
            <span class="text-[16px] font-bold text-text">#{vehicleName(v)}</span>
            {#if v.model}<span class="text-[12.5px] text-text-faint">{v.model}</span>{/if}
          </button>
          <span class="flex-1 text-[12.5px] text-text-mute">
            {span(v.firstSecs, v.lastSecs)} · {fmtInt(v.courses)} {coursesWord(v.courses)} · {fmtKm(v.km)} ·
            {v.blocks.map((b) => b.brigade ?? b.line).join(", ")}
          </span>
          <button type="button" class={LINK} onclick={() => onOpen(v.sideNumber)}>Przejazdy wozu</button>
        </header>
        {#if isOpen(v.sideNumber)}
          <div class="border-t border-hairline"><CourseTable {courses} {city} /></div>
        {/if}
      </section>
    {:else}
      <p class="py-10 text-center text-[13px] text-text-mute">Brak wozów tego przewoźnika w tym dniu.</p>
    {/each}
    {#if vehicles.length > shown}
      <button type="button" class={MORE_BUTTON} onclick={() => (shown += PAGE)}>Pokaż kolejne wozy ({fmtInt(vehicles.length - shown)})</button>
    {/if}
  {:else if runs.error && !runs.isLoading}
    <ErrorState message="Nie udało się pobrać przejazdów przewoźnika." onRetry={() => void runs.mutate()} />
  {:else}
    <SkeletonRows count={8} />
  {/if}
</div>
