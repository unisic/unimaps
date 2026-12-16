<script lang="ts">
  import ErrorState from "@/components/ui/ErrorState.svelte";
  import SkeletonRows from "@/components/ui/SkeletonRows.svelte";
  import { useArchiveRuns } from "@/lib/client/archive.svelte";
  import type { ArchiveCity } from "@/lib/client/archive";
  import type { ArchiveVehicleRow } from "@/lib/shared/archive";

  import DelayLegend from "../brygady/DelayLegend.svelte";
  import { fmtDelayMin, fmtInt, fmtKm, LINK } from "../brygady/common";
  import { coursesWord, span, vehicleName, vehiclesWord } from "./common";
  import CourseTable from "./CourseTable.svelte";
  import DayStrip from "./DayStrip.svelte";
  import OperatorRuns from "./OperatorRuns.svelte";

  /**
   * Tab "Przejazdy": one vehicle's courses in order (`side`), every vehicle of one operator ("Co gdzie jechało",
   * `op`), or, with neither, the operators to pick from.
   */
  let {
    city,
    date,
    side,
    op,
    vehicles,
    onOpen,
    onPickOperator,
  }: {
    city: ArchiveCity;
    date: string;
    side: string | null;
    op: string | null;
    vehicles: ArchiveVehicleRow[] | undefined;
    onOpen: (side: string | null) => void;
    onPickOperator: (op: string | null) => void;
  } = $props();

  const runs = useArchiveRuns(
    () => city,
    () => date,
    () => (side ? { side } : null),
  );
  const row = $derived(runs.data?.vehicles[0] ?? vehicles?.find((v) => v.sideNumber === side));
  const courses = $derived(side ? runs.data?.runs[side] : undefined);

  /** the neighbours in the vehicle list, for stepping through an operator's fleet */
  const order = $derived(
    (vehicles ?? [])
      .filter((v) => !row || v.operator === row.operator)
      .sort((a, b) => vehicleName(a).localeCompare(vehicleName(b), "pl", { numeric: true })),
  );
  const at = $derived(side ? order.findIndex((v) => v.sideNumber === side) : -1);

  const operators = $derived.by(() => {
    const m = new Map<string, { vehicles: number; courses: number; km: number }>();
    for (const v of vehicles ?? []) {
      const o = m.get(v.operator) ?? { vehicles: 0, courses: 0, km: 0 };
      o.vehicles++;
      o.courses += v.courses;
      o.km += v.km;
      m.set(v.operator, o);
    }
    return [...m].sort((a, b) => b[1].vehicles - a[1].vehicles);
  });
</script>

{#if op}
  <OperatorRuns {city} {date} {op} onBack={() => onPickOperator(null)} {onOpen} />
{:else if side}
  <div class="flex flex-col gap-4">
    <div class="flex flex-wrap items-center gap-2">
      <button type="button" class={LINK} onclick={() => onOpen(null)}>← Wszystkie wozy</button>
      <span class="flex-1"></span>
      {#if at > 0}<button type="button" class={LINK} onclick={() => onOpen(order[at - 1].sideNumber)}>‹ #{vehicleName(order[at - 1])}</button>{/if}
      {#if at >= 0 && at < order.length - 1}<button type="button" class={LINK} onclick={() => onOpen(order[at + 1].sideNumber)}>#{vehicleName(order[at + 1])} ›</button>{/if}
    </div>
    {#if row}
      <section class="rounded-2xl border border-hairline bg-surface p-4">
        <div class="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <h2 class="text-[22px] font-bold text-text">#{vehicleName(row)}</h2>
          {#if row.model}<span class="text-[14px] text-text-mute">{row.model}</span>{/if}
        </div>
        <p class="mt-1 text-[13px] text-text-mute">
          <button type="button" class="font-medium text-primary hover:underline" onclick={() => onPickOperator(row.operator)}>{row.operator}</button>
          · {span(row.firstSecs, row.lastSecs)} · {fmtInt(row.courses)} {coursesWord(row.courses)} · {fmtKm(row.km)}
          {#if row.delayMeanSec !== null}· średnio {fmtDelayMin(row.delayMeanSec)}{/if}
        </p>
        <p class="mt-1 text-[13px] text-text-mute">
          Obiegi:
          {row.blocks.map((b) => (b.brigade ? `${b.brigade.includes("/") ? b.brigade : `${b.line}/${b.brigade}`}` : `linia ${b.line}`) + ` (${b.courses})`).join(", ")}
        </p>
        {#if courses && courses.length > 0}
          <div class="mt-4"><DayStrip {courses} /></div>
          <div class="mt-1"><DelayLegend /></div>
        {/if}
      </section>
    {/if}
    <section class="overflow-hidden rounded-2xl border border-hairline bg-surface">
      {#if courses}
        <CourseTable {courses} {city} />
      {:else if runs.error && !runs.isLoading}
        <ErrorState message="Nie udało się pobrać przejazdów tego wozu." onRetry={() => void runs.mutate()} />
      {:else}
        <div class="p-4"><SkeletonRows count={6} /></div>
      {/if}
    </section>
  </div>
{:else}
  <div class="flex flex-col gap-3">
    <p class="text-[13.5px] text-text-mute">
      Wybierz wóz w zakładce „Wykaz wozów”, aby zobaczyć jego kursy po kolei, albo przewoźnika, aby zobaczyć co gdzie jechało.
    </p>
    <ul class="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
      {#each operators as [name, o] (name)}
        <li>
          <button
            type="button"
            onclick={() => onPickOperator(name)}
            class="tap flex w-full flex-col rounded-2xl border border-hairline bg-surface px-4 py-3 text-left transition-colors hover:border-tint/15 hover:bg-surface-2"
          >
            <span class="text-[14.5px] font-semibold text-text">{name}</span>
            <span class="text-[12.5px] text-text-mute">{fmtInt(o.vehicles)} {vehiclesWord(o.vehicles)} · {fmtInt(o.courses)} {coursesWord(o.courses)} · {fmtKm(o.km)}</span>
          </button>
        </li>
      {/each}
    </ul>
  </div>
{/if}
