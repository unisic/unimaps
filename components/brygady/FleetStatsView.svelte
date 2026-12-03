<script module lang="ts">
  import type { FleetSummaryItem } from "@/lib/client/fleet";
  import type { DelayClass } from "@/lib/shared/fleet";

  import { pluralPl } from "./common";

  const isRunning = (v: FleetSummaryItem) => v.status === "active" && !v.notStarted && v.delaySec !== undefined;

  /* ── delay histogram bins (minutes; the class colour follows the shared thresholds) ── */

  interface Bin {
    key: string;
    label: string;
    test: (sec: number) => boolean;
    cls: DelayClass;
  }

  const BINS: Bin[] = [
    { key: "e3", label: "3 min i więcej przed", test: (s) => s <= -180, cls: "early" },
    { key: "e1", label: "1 do 3 min przed", test: (s) => s > -180 && s < -60, cls: "early" },
    { key: "z", label: "do 1 min w obie strony", test: (s) => s >= -60 && s <= 60, cls: "onTime" },
    { key: "l1", label: "+1 do +3 min", test: (s) => s > 60 && s <= 180, cls: "onTime" },
    { key: "l3", label: "+3 do +5 min", test: (s) => s > 180 && s <= 300, cls: "late" },
    { key: "l5", label: "+5 do +10 min", test: (s) => s > 300 && s <= 600, cls: "late" },
    { key: "l10", label: "+10 do +15 min", test: (s) => s > 600 && s <= 900, cls: "veryLate" },
    { key: "l15", label: "ponad +15 min", test: (s) => s > 900, cls: "veryLate" },
  ];

  interface LineRow {
    line: string;
    vehicles: number;
    measured: number;
    medianSec: number | null;
    onTimePct: number | null;
  }

  type LineSort = "line" | "delay";

  const LINE_SORTS: Array<{ id: LineSort; label: string }> = [
    { id: "line", label: "Numer" },
    { id: "delay", label: "Opóźnienie" },
  ];

  /* rows shown before "Pokaż wszystkie": the old lists scrolled inside their card instead */
  const LINES_HEAD = 8;
  const MODELS_HEAD = 12;
  const CANCELLED_HEAD = 10;

  const SECTION = "flex flex-col gap-3";
  const PANEL = "rounded-2xl border border-hairline bg-surface p-3.5";
  const NOTE = "text-[12.5px] text-text-mute";
  const ROW =
    "flex min-h-14 w-full items-center gap-2.5 border-b border-hairline px-3 py-1.5 text-left transition-colors last:border-b-0 hover:bg-surface-2 focus-visible:-outline-offset-2";
  const SIDE = "min-w-[52px] shrink-0 text-[15px] font-semibold tabular-nums text-text";
</script>

<script lang="ts">
  import type { Snippet } from "svelte";

  import Icon from "@/components/Icon.svelte";
  import { CaretRightIcon } from "@/components/icon-paths";
  import LineBadge from "@/components/ui/LineBadge.svelte";
  import Segmented from "@/components/ui/Segmented.svelte";
  import type { FleetApiResponse, FleetCity } from "@/lib/client/fleet";
  import { useFleetTimeline } from "@/lib/client/fleet.svelte";
  import { lineAgency, sideAgency } from "@/lib/shared/cities";
  import { classifyDelay, compareLineNames, foldText, median, type FleetFuelType, type FleetLengthCategory } from "@/lib/shared/fleet";

  import BarList from "./BarList.svelte";
  import type { BarRow } from "./charts";
  import {
    DELAY_FILL,
    DELAY_TEXT,
    FLEET_CITY,
    isRailFleet,
    fleetCount,
    FUEL_LABEL_PLURAL,
    fmtDelayMin,
    fmtInt,
    fmtKm,
    LENGTH_LABEL_PLURAL,
    LINK,
    LIST,
    PILL,
    SERIES_FILL,
    TRACK_FILL,
  } from "./common";
  import DelayLegend from "./DelayLegend.svelte";
  import { knownModels, labelOf } from "./gallery";
  import PunctualityTimeline from "./PunctualityTimeline.svelte";
  import TwoPartLegend from "./TwoPartLegend.svelte";

  let {
    data,
    onPickLine,
    onOpenVehicle,
    city = "bb",
  }: {
    data: FleetApiResponse;
    onPickLine: (line: string) => void;
    onOpenVehicle: (side: string) => void;
    city?: FleetCity;
  } = $props();

  // svelte-ignore state_referenced_locally
  const timeline = useFleetTimeline(() => true, city);
  const brand = $derived(FLEET_CITY[city]);
  const rail = $derived(isRailFleet(city));
  const vehicleWord = (n: number): string =>
    rail ? pluralPl(n, "pociąg", "pociągi", "pociągów") : pluralPl(n, "pojazd", "pojazdy", "pojazdów");
  let lineSort = $state<LineSort>("line");
  let allLines = $state(false);
  let allModels = $state(false);
  let allCancelled = $state(false);
  const vehicles = $derived(knownModels(data.vehicles));
  /* a merged city's line belongs to one organiser (rybnik: line names never repeat across its two feeds) */
  const lineOrg = $derived(new Map(vehicles.map((v) => [v.lineName, lineAgency(city, sideAgency(city, v.sideNumber), v.lineName)])));
  const quiet = $derived(vehicles.length > 0 && !vehicles.some((v) => v.status === "active"));

  // bars grow on mount only: a poll or a sort moves rows in the DOM, which would replay a CSS animation
  let fresh = $state(true);
  $effect(() => {
    const t = setTimeout(() => (fresh = false), 700);
    return () => clearTimeout(t);
  });

  const histogram = $derived.by(() => {
    const delays = vehicles.filter(isRunning).map((v) => v.delaySec as number);
    return { n: delays.length, counts: BINS.map((b) => delays.filter(b.test).length) };
  });

  const lines = $derived.by(() => {
    const by = new Map<string, FleetSummaryItem[]>();
    for (const v of vehicles) {
      if (v.status !== "active" || !v.lineName) continue;
      const arr = by.get(v.lineName) ?? [];
      arr.push(v);
      by.set(v.lineName, arr);
    }
    const rows: LineRow[] = [...by.entries()].map(([line, vs]) => {
      const delays = vs.filter(isRunning).map((v) => v.delaySec as number);
      const onTime = delays.filter((d) => classifyDelay(d) === "onTime").length;
      return {
        line,
        vehicles: vs.length,
        measured: delays.length,
        medianSec: median(delays),
        onTimePct: delays.length ? Math.round((onTime / delays.length) * 100) : null,
      };
    });
    return rows;
  });

  const sortedLines = $derived.by(() => {
    const rows = [...lines];
    if (lineSort === "line") rows.sort((a, b) => compareLineNames(a.line, b.line));
    else rows.sort((a, b) => (b.medianSec ?? -Infinity) - (a.medianSec ?? -Infinity) || compareLineNames(a.line, b.line));
    return rows;
  });

  const composition = $derived.by(() => {
    const fuel = new Map<FleetFuelType, { total: number; active: number }>();
    const length = new Map<FleetLengthCategory, { total: number; active: number }>();
    const companies = new Map<string, { total: number; active: number }>();
    const models = new Map<string, { total: number; active: number; loYear: number; hiYear: number }>();
    for (const v of vehicles) {
      const on = v.status === "active" ? 1 : 0;
      // GZM publishes no propulsion or length: null counts in neither chart
      if (v.fuelType) {
        const f = fuel.get(v.fuelType) ?? { total: 0, active: 0 };
        f.total++;
        f.active += on;
        fuel.set(v.fuelType, f);
      }
      if (v.lengthCategory) {
        const l = length.get(v.lengthCategory) ?? { total: 0, active: 0 };
        l.total++;
        l.active += on;
        length.set(v.lengthCategory, l);
      }
      if (v.company) {
        const c = companies.get(v.company) ?? { total: 0, active: 0 };
        c.total++;
        c.active += on;
        companies.set(v.company, c);
      }
      // OnTime's model name usually starts with the producer already ("Solaris Urbino 12 IV")
      const name =
        (v.producer && v.model && !foldText(v.model).startsWith(foldText(v.producer)) ? `${v.producer} ${v.model}` : v.model).trim() ||
        "Nieznany model";
      const m = models.get(name) ?? { total: 0, active: 0, loYear: Infinity, hiYear: -Infinity };
      m.total++;
      m.active += on;
      if (v.built) {
        if (v.built < m.loYear) m.loYear = v.built;
        if (v.built > m.hiYear) m.hiYear = v.built;
      } else if (v.year) {
        for (const match of v.year.match(/\d{4}/g) ?? []) {
          const y = Number(match);
          if (y < m.loYear) m.loYear = y;
          if (y > m.hiYear) m.hiYear = y;
        }
      }
      models.set(name, m);
    }
    const twoPart = (label: string, key: string, x: { total: number; active: number }): BarRow => ({
      key,
      label,
      value: x.total,
      part: x.active,
      valueText: `${x.active} z ${x.total}`,
      ariaLabel: `${label}: ${x.active} z ${x.total} w trasie`,
    });
    const fuelOrder: FleetFuelType[] = ["diesel", "cng", "hybrid", "electric", "hydrogen"];
    const lengthOrder: FleetLengthCategory[] = ["MINI", "MIDI", "MAXI", "MEGA"];
    return {
      fuel: fuelOrder.filter((k) => fuel.has(k)).map((k) => twoPart(FUEL_LABEL_PLURAL[k], k, fuel.get(k)!)),
      length: lengthOrder.filter((k) => length.has(k)).map((k) => twoPart(LENGTH_LABEL_PLURAL[k], k, length.get(k)!)),
      companies: [...companies.entries()]
        .sort((a, b) => b[1].total - a[1].total || a[0].localeCompare(b[0], "pl"))
        .map(([name, x]) => twoPart(name, name, x)),
      models: [...models.entries()]
        .sort((a, b) => b[1].total - a[1].total || a[0].localeCompare(b[0], "pl"))
        .map(([name, m]): BarRow => {
          const yearText = m.loYear > m.hiYear ? "" : m.loYear === m.hiYear ? String(m.loYear) : `${m.loYear}–${m.hiYear}`;
          return {
            key: name,
            label: { text: name, class: "text-text", sub: yearText || undefined },
            value: m.total,
            part: m.active,
            valueText: `${m.active} z ${m.total}`,
            title: `${name}${yearText ? ` (${yearText})` : ""}: ${m.active} z ${m.total} w trasie`,
            ariaLabel: `${name}${yearText ? `, rocznik ${yearText}` : ""}: ${m.active} z ${m.total} w trasie`,
          };
        }),
    };
  });

  const day = $derived.by(() => {
    const topKm = vehicles
      .filter((v) => v.kmToday > 0)
      .sort((a, b) => b.kmToday - a.kmToday || a.sideNumber.localeCompare(b.sideNumber, "pl", { numeric: true }))
      .slice(0, 8);
    const cancelled = vehicles
      .filter((v) => v.cancelledCoursesToday > 0)
      .sort((a, b) => b.cancelledCoursesToday - a.cancelledCoursesToday || a.sideNumber.localeCompare(b.sideNumber, "pl", { numeric: true }));
    return { topKm, cancelled, cancelledCourses: cancelled.reduce((n, v) => n + v.cancelledCoursesToday, 0) };
  });

  const maxBin = $derived(Math.max(1, ...histogram.counts));
</script>

{#snippet heading(id: string, title: string, n: number | null, aside: string | Snippet = "")}
  <div class="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 lg:min-h-10">
    <h2 {id} class="text-[15px] font-semibold text-text">
      {title}
      {#if n !== null}<span class="font-normal tabular-nums text-text-faint">{fmtInt(n)}</span>{/if}
    </h2>
    {#if typeof aside !== "string"}
      {@render aside()}
    {:else if aside}
      <span class="shrink-0 text-[12px] text-text-faint">{aside}</span>
    {/if}
  </div>
{/snippet}

{#snippet empty(title: string, text = "", action?: Snippet)}
  <div class="rounded-2xl border border-dashed border-tint/15 px-4 py-10 text-center">
    <p class="text-[15px] font-medium text-text">{title}</p>
    {#if text}<p class="mx-auto mt-1 max-w-md text-[13px] text-text-mute">{text}</p>{/if}
    {@render action?.()}
  </div>
{/snippet}

{#snippet retryTimeline()}
  <button type="button" onclick={() => void timeline.mutate()} class="mt-4 {PILL}">Spróbuj ponownie</button>
{/snippet}

{#snippet lineSortControl()}
  <div class="w-48">
    <Segmented label="Sortowanie linii" value={lineSort} options={LINE_SORTS} onChange={(k) => (lineSort = k)} />
  </div>
{/snippet}

{#snippet fold(open: boolean, total: number, toggle: () => void)}
  <button type="button" aria-expanded={open} onclick={toggle} class="self-start {LINK}">
    {open ? "Pokaż mniej" : `Pokaż wszystkie (${fmtInt(total)})`}
  </button>
{/snippet}

{#snippet track(pct: number | null, cls: string)}
  <span class="block h-1.5 overflow-hidden rounded-full {cls}" style:background={TRACK_FILL}>
    {#if pct !== null}
      <span class="stat-bar block h-full rounded-full" style:width="{pct}%" style:background={SERIES_FILL}></span>
    {/if}
  </span>
{/snippet}

{#snippet facet(title: string, rows: BarRow[])}
  {#if rows.length > 0}
    <div class="flex flex-col gap-2 {PANEL}">
      <h3 class="text-[13px] font-semibold text-text">{title}</h3>
      <BarList {rows} labelClassName="w-28 sm:w-40" />
    </div>
  {/if}
{/snippet}

{#if quiet}
  <p class="mb-4 rounded-xl border border-hairline bg-surface px-3.5 py-2.5 text-[13px] text-text-mute">
    Żaden {brand.veh}
    {brand.short} nie jest teraz w trasie, nocą to normalne. Przebieg dnia i skład floty są poniżej.
  </p>
{/if}

<div class="stats stagger grid grid-cols-1 gap-x-6 gap-y-7 lg:grid-cols-2" data-fresh={fresh || undefined}>
  <section aria-labelledby="sec-timeline" class="{SECTION} lg:col-span-2">
    {@render heading("sec-timeline", "Punktualność w ciągu dnia", null, "próbka co 5 min")}
    <p class={NOTE}>{brand.Vehs} {brand.short} w trasie. Przerwa w wykresie to brak danych (noc albo restart serwera).</p>
    {#if timeline.data}
      {#if timeline.data.points.length > 0}
        <div class={PANEL}>
          <PunctualityTimeline points={timeline.data.points} slotSecs={timeline.data.slotSecs} fleetName={brand.short} />
        </div>
      {:else}
        {@render empty("Brak próbek z dzisiaj", `Wykres zapełnia się, gdy ${brand.vehs} ${brand.short} są w trasie.`)}
      {/if}
    {:else if timeline.error}
      {@render empty("Nie udało się pobrać przebiegu dnia", "", retryTimeline)}
    {:else}
      <div class="skeleton h-[230px] w-full" role="status" aria-label="Ładowanie wykresu"></div>
    {/if}
  </section>

  <section aria-labelledby="sec-hist" class={SECTION}>
    {@render heading(
      "sec-hist",
      "Opóźnienia teraz",
      null,
      histogram.n > 0 ? `${fmtInt(histogram.n)} ${vehicleWord(histogram.n)} z pomiarem` : "",
    )}
    {#if histogram.n > 0}
      <div class="flex flex-col gap-3 {PANEL}">
        <DelayLegend />
        <BarList
          max={maxBin}
          rows={BINS.map((b, i) => ({
            key: b.key,
            label: b.label,
            value: histogram.counts[i],
            color: DELAY_FILL[b.cls],
            valueText: histogram.counts[i],
            ariaLabel: `${b.label}: ${histogram.counts[i]}`,
          }))}
          labelClassName="w-32 sm:w-44"
        />
      </div>
    {:else}
      {@render empty(`Brak ${brand.vehsGen} w trasie z pomiarem opóźnienia`, `Wróć, gdy ${brand.vehs} wyjadą na trasy.`)}
    {/if}
  </section>

  <section aria-labelledby="sec-lines" class={SECTION}>
    {@render heading("sec-lines", "Linie w ruchu", lines.length, lines.length > 1 ? lineSortControl : "")}
    {#if sortedLines.length > 0}
      <p class={NOTE}>
        Pasek to udział punktualnych {rail ? "pociągów" : "pojazdów"}, obok mediana opóźnienia. Wybierz linię, aby zobaczyć jej {rail ? "pociągi" : "pojazdy"}.
      </p>
      <div class={LIST}>
        {#each allLines ? sortedLines : sortedLines.slice(0, LINES_HEAD) as r (r.line)}
          <button
            type="button"
            onclick={() => onPickLine(r.line)}
            aria-label="Linia {r.line}: {r.vehicles} {vehicleWord(r.vehicles)} w trasie{r.medianSec !== null
              ? `, mediana opóźnienia ${fmtDelayMin(r.medianSec)}`
              : ''}{r.onTimePct !== null ? `, punktualnie ${r.onTimePct}%` : ''}. Pokaż {rail ? 'pociągi' : 'pojazdy'}."
            class={ROW}
          >
            <span class="flex w-12 shrink-0"><LineBadge line={r.line} operator={brand.operator} {city} agency={lineOrg.get(r.line)} /></span>
            <span class="min-w-0 flex-1">
              <span class="block truncate text-[13px] text-text"><span class="tabular-nums">{r.vehicles}</span> {vehicleWord(r.vehicles)}</span>
              <span class="flex items-center gap-2">
                {@render track(r.onTimePct, "flex-1")}
                <span class="w-9 shrink-0 text-right text-[12px] tabular-nums text-text-mute">{r.onTimePct !== null ? `${r.onTimePct}%` : "–"}</span>
              </span>
            </span>
            <span class="flex w-[4.5rem] shrink-0 justify-end">
              {#if r.medianSec !== null}
                <span class="rounded-md bg-tint/6 px-1.5 py-0.5 text-[12px] font-semibold tabular-nums {DELAY_TEXT[classifyDelay(r.medianSec)]}">
                  {fmtDelayMin(r.medianSec)}
                </span>
              {:else}
                <span class="text-[12px] text-text-faint">–</span>
              {/if}
            </span>
            <Icon icon={CaretRightIcon} size={18} class="shrink-0 text-text-faint" />
          </button>
        {/each}
      </div>
      {#if sortedLines.length > LINES_HEAD}
        {@render fold(allLines, sortedLines.length, () => (allLines = !allLines))}
      {/if}
    {:else}
      {@render empty(`Żadna linia ${brand.short} nie ma teraz ${brand.vehGen} w trasie.`)}
    {/if}
  </section>

  <section aria-labelledby="sec-fleet" class={SECTION}>
    {@render heading("sec-fleet", "Skład floty", null, fleetCount(city, data.stats.totalFleet))}
    {#if vehicles.length > 0}
      <TwoPartLegend partLabel="W trasie" restLabel="Nie kursuje teraz" />
      {@render facet("Napęd", composition.fuel)}
      {@render facet("Długość", composition.length)}
      {@render facet("Przewoźnik", composition.companies)}
    {:else}
      {@render empty(`Brak ${brand.vehsGen} na liście.`)}
    {/if}
  </section>

  <section aria-labelledby="sec-models" class={SECTION}>
    {@render heading("sec-models", "Modele", composition.models.length, "od najliczniejszych")}
    {#if composition.models.length > 0}
      <TwoPartLegend partLabel="W trasie" restLabel="Nie kursuje teraz" />
      <div class={PANEL}>
        <BarList rows={allModels ? composition.models : composition.models.slice(0, MODELS_HEAD)} labelClassName="w-32 sm:w-52" />
      </div>
      {#if composition.models.length > MODELS_HEAD}
        {@render fold(allModels, composition.models.length, () => (allModels = !allModels))}
      {/if}
    {:else}
      {@render empty(`Brak ${brand.vehsGen} na liście.`)}
    {/if}
  </section>

  <section aria-labelledby="sec-km" class={SECTION}>
    {@render heading("sec-km", "Najwięcej kilometrów dziś", null)}
    <p class={NOTE}>Długość przejechanych kursów, odległości między {rail ? "stacjami" : "przystankami"} {brand.distSource}.</p>
    {#if day.topKm.length > 0}
      <div class={LIST}>
        {#each day.topKm as v (v.sideNumber)}
          <button
            type="button"
            onclick={() => onOpenVehicle(v.sideNumber)}
            aria-label="{rail ? 'Pociąg' : 'Pojazd'} {labelOf(v)}, {v.company ?? v.model}: {fmtKm(v.kmToday)}. Otwórz kartę."
            class={ROW}
          >
            <span class={SIDE}>{rail ? "" : "#"}{labelOf(v)}</span>
            <span class="min-w-0 flex-1">
              <span class="block truncate text-[13px] text-text">{v.company ?? v.model}</span>
              {@render track((v.kmToday / day.topKm[0].kmToday) * 100, "mt-1")}
            </span>
            <span class="w-16 shrink-0 text-right text-[13px] font-semibold tabular-nums text-text">{fmtKm(v.kmToday)}</span>
            <Icon icon={CaretRightIcon} size={18} class="shrink-0 text-text-faint" />
          </button>
        {/each}
      </div>
    {:else}
      {@render empty("Dziś nie zakończono jeszcze żadnego odcinka kursu.")}
    {/if}
  </section>

  <section aria-labelledby="sec-cancelled" class={SECTION}>
    {@render heading("sec-cancelled", "Przerwane kursy", day.cancelledCourses)}
    <p class={NOTE}>{rail ? "Pociąg zniknął przed stacją końcową" : "Pojazd zniknął przed przystankiem końcowym"} przy opóźnieniu ponad 10 min (awaria, utrata GPS albo zjazd).</p>
    {#if day.cancelled.length > 0}
      <div class={LIST}>
        {#each allCancelled ? day.cancelled : day.cancelled.slice(0, CANCELLED_HEAD) as v (v.sideNumber)}
          <button type="button" onclick={() => onOpenVehicle(v.sideNumber)} class={ROW}>
            <span class={SIDE}>{rail ? "" : "#"}{labelOf(v)}</span>
            <span class="min-w-0 flex-1 truncate text-[13px] text-text-mute">{v.company ?? v.model}</span>
            <span class="shrink-0 text-[13px] font-semibold tabular-nums text-danger">
              {v.cancelledCoursesToday}
              {pluralPl(v.cancelledCoursesToday, "kurs", "kursy", "kursów")}
            </span>
            <Icon icon={CaretRightIcon} size={18} class="shrink-0 text-text-faint" />
          </button>
        {/each}
      </div>
      {#if day.cancelled.length > CANCELLED_HEAD}
        {@render fold(allCancelled, day.cancelled.length, () => (allCancelled = !allCancelled))}
      {/if}
    {:else}
      {@render empty("Dziś nie odnotowano przerwanego kursu.")}
    {/if}
  </section>
</div>

<style>
  /* .stagger (globals.css) times six children, this grid has seven */
  .stats > section:nth-child(7) {
    animation-delay: 0.2s;
  }
  .stats[data-fresh] :global(.stat-bar) {
    transform-origin: left;
    animation: bar-grow 0.3s var(--ease-out-soft) 0.15s backwards;
  }
  @keyframes bar-grow {
    from {
      opacity: 0;
      transform: scaleX(0.4);
    }
  }
</style>
