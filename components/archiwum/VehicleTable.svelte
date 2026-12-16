<script module lang="ts">
  type Sort = "side" | "operator" | "first" | "courses" | "km" | "delay";
  const PAGE = 150;
</script>

<script lang="ts">
  import LineBadge from "@/components/ui/LineBadge.svelte";
  import type { ArchiveCity } from "@/lib/client/archive";
  import type { ArchiveVehicleRow } from "@/lib/shared/archive";
  import { classifyDelay, foldText } from "@/lib/shared/fleet";

  import { DELAY_TEXT, fmtDelayMin, fmtInt, fmtKm, MORE_BUTTON } from "../brygady/common";
  import { archiveBrand, coursesWord, NUM, span, TABLE, TD, TH, vehicleName, vehiclesWord } from "./common";

  let {
    vehicles,
    city,
    operator = $bindable(""),
    onOpen,
    onPickOperator,
  }: {
    vehicles: ArchiveVehicleRow[];
    city: ArchiveCity;
    operator?: string;
    onOpen: (side: string) => void;
    onPickOperator: (op: string) => void;
  } = $props();

  const brand = $derived(archiveBrand(city));
  let query = $state("");
  let line = $state("");
  let sort = $state<Sort>("side");
  let desc = $state(false);
  let shown = $state(PAGE);

  const operators = $derived([...new Set(vehicles.map((v) => v.operator))].sort((a, b) => a.localeCompare(b, "pl")));
  const linesAll = $derived(
    [...new Set(vehicles.flatMap((v) => v.blocks.map((b) => b.line)))].sort((a, b) => a.localeCompare(b, "pl", { numeric: true })),
  );

  const rows = $derived.by(() => {
    const q = foldText(query.trim());
    const list = vehicles.filter(
      (v) =>
        (!operator || v.operator === operator) &&
        (!line || v.blocks.some((b) => b.line === line)) &&
        (!q || foldText(`${vehicleName(v)} ${v.sideNumber} ${v.model ?? ""} ${v.operator}`).includes(q)),
    );
    const cmpSide = (a: ArchiveVehicleRow, b: ArchiveVehicleRow) =>
      vehicleName(a).localeCompare(vehicleName(b), "pl", { numeric: true });
    const by: Record<Sort, (a: ArchiveVehicleRow, b: ArchiveVehicleRow) => number> = {
      side: cmpSide,
      operator: (a, b) => a.operator.localeCompare(b.operator, "pl") || cmpSide(a, b),
      first: (a, b) => a.firstSecs - b.firstSecs,
      courses: (a, b) => b.courses - a.courses,
      km: (a, b) => b.km - a.km,
      delay: (a, b) => (b.delayMeanSec ?? -1e9) - (a.delayMeanSec ?? -1e9),
    };
    list.sort((a, b) => by[sort](a, b) || cmpSide(a, b));
    return desc ? list.reverse() : list;
  });

  $effect(() => {
    void rows;
    shown = PAGE;
  });

  function sortBy(k: Sort) {
    if (sort === k) desc = !desc;
    else {
      sort = k;
      desc = false;
    }
  }

  /** the columns whose base order is ascending */
  const ASCENDING: ReadonlySet<Sort> = new Set(["side", "operator", "first"]);
  const FIELD = "min-h-10 rounded-xl border border-hairline bg-surface px-3 text-[13.5px] text-text outline-none focus:border-primary/60";
</script>

{#snippet sortTh(k: Sort, text: string, num = false)}
  <!-- names and times sort ascending first, the counts descending -->
  {@const asc = ASCENDING.has(k) !== desc}
  <th class="{TH} {num ? NUM : ''}" aria-sort={sort === k ? (asc ? "ascending" : "descending") : "none"}>
    <button type="button" class="inline-flex items-center gap-1 hover:text-text" onclick={() => sortBy(k)}>
      {text}{#if sort === k}<span aria-hidden="true">{asc ? "↑" : "↓"}</span>{/if}
    </button>
  </th>
{/snippet}

<div class="flex flex-col gap-3">
  <div class="flex flex-wrap gap-2">
    <input type="search" bind:value={query} placeholder="Szukaj wozu, modelu…" aria-label="Szukaj wozu" class="{FIELD} min-w-0 flex-1 sm:max-w-xs" />
    <select bind:value={operator} aria-label="Przewoźnik" class="{FIELD} max-w-full">
      <option value="">Wszyscy przewoźnicy</option>
      {#each operators as o (o)}<option value={o}>{o}</option>{/each}
    </select>
    <select bind:value={line} aria-label="Linia" class={FIELD}>
      <option value="">Wszystkie linie</option>
      {#each linesAll as l (l)}<option value={l}>Linia {l}</option>{/each}
    </select>
  </div>
  <p class="text-[12.5px] text-text-mute">
    {fmtInt(rows.length)} {vehiclesWord(rows.length)}{rows.length !== vehicles.length ? ` z ${fmtInt(vehicles.length)}` : ""}
    {#if operator}
      · <button type="button" class="font-medium text-primary hover:underline" onclick={() => onPickOperator(operator)}>co gdzie jechało u {operator}</button>
    {/if}
  </p>
  <div class="overflow-x-auto rounded-2xl border border-hairline bg-surface">
    <table class={TABLE}>
      <thead>
        <tr>
          {@render sortTh("side", "Wóz")}
          {@render sortTh("operator", "Przewoźnik")}
          <th class={TH}>Linia / brygada</th>
          {@render sortTh("first", "Od–do")}
          {@render sortTh("courses", "Kursy", true)}
          {@render sortTh("km", "Km", true)}
          {@render sortTh("delay", "Śr. opóźn.", true)}
        </tr>
      </thead>
      <tbody>
        {#each rows.slice(0, shown) as v (v.sideNumber)}
          <tr class="cursor-pointer hover:bg-surface-2" onclick={() => onOpen(v.sideNumber)}>
            <td class={TD}>
              <button type="button" class="text-left" onclick={(e) => (e.stopPropagation(), onOpen(v.sideNumber))}>
                <span class="block text-[14px] font-semibold text-text">#{vehicleName(v)}</span>
                {#if v.model}<span class="block max-w-[14rem] truncate text-[12px] text-text-faint">{v.model}</span>{/if}
              </button>
            </td>
            <td class="{TD} max-w-[12rem] truncate text-text-mute">{v.operator}</td>
            <td class={TD}>
              <span class="flex flex-wrap items-center gap-1">
                {#each v.blocks.slice(0, 4) as b (`${b.line}/${b.brigade ?? ""}`)}
                  <span class="inline-flex items-center gap-1" title="{b.courses} {coursesWord(b.courses)}">
                    <LineBadge line={b.line} operator={brand.operator} city={brand.lineCity} />
                    {#if b.brigade}<span class="text-[12px] text-text-mute">{b.brigade.replace(`${b.line}/`, "/")}</span>{/if}
                  </span>
                {/each}
                {#if v.blocks.length > 4}<span class="text-[12px] text-text-faint">+{v.blocks.length - 4}</span>{/if}
              </span>
            </td>
            <td class="{TD} whitespace-nowrap">{span(v.firstSecs, v.lastSecs)}</td>
            <td class="{TD} {NUM}">
              {fmtInt(v.courses)}{#if v.cancelled > 0}<span class="text-danger" title="przerwane"> ({v.cancelled})</span>{/if}
            </td>
            <td class="{TD} {NUM}">{fmtKm(v.km)}</td>
            <td class="{TD} {NUM} {v.delayMeanSec === null ? '' : DELAY_TEXT[classifyDelay(v.delayMeanSec)]}">
              {v.delayMeanSec === null ? "–" : fmtDelayMin(v.delayMeanSec)}
            </td>
          </tr>
        {:else}
          <tr><td colspan="7" class="px-3 py-10 text-center text-text-mute">Żaden wóz nie pasuje do filtrów.</td></tr>
        {/each}
      </tbody>
    </table>
  </div>
  {#if rows.length > shown}
    <button type="button" class={MORE_BUTTON} onclick={() => (shown += PAGE * 2)}>Pokaż więcej ({fmtInt(rows.length - shown)})</button>
  {/if}
</div>
