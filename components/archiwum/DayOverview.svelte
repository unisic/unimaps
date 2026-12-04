<script module lang="ts">
  type View = "chart" | "table";
  const VIEWS: { id: View; label: string }[] = [
    { id: "chart", label: "Wykres" },
    { id: "table", label: "Tabela" },
  ];
  type LineSort = "line" | "courses" | "km" | "delay" | "punct";
  const KPI_TILE = "rounded-2xl border border-hairline bg-surface px-3.5 py-3";
</script>

<script lang="ts">
  import type { Snippet } from "svelte";

  import LineBadge from "@/components/ui/LineBadge.svelte";
  import Segmented from "@/components/ui/Segmented.svelte";
  import type { ArchiveCity } from "@/lib/client/archive";
  import type { ArchiveDayResponse } from "@/lib/shared/archive";
  import { classifyDelay, compareLineNames, type DelayClass } from "@/lib/shared/fleet";

  import BarList from "../brygady/BarList.svelte";
  import Block from "../brygady/Block.svelte";
  import { DELAY_FILL, DELAY_LABEL, DELAY_ORDER, DELAY_RANGE, DELAY_TEXT, fmtDelayMin, fmtInt, fmtKm, pluralPl, SERIES_FILL } from "../brygady/common";
  import { archiveBrand, coursesWord, NUM, TABLE, TD, TH, vehiclesWord } from "./common";
  import SeriesChart from "./SeriesChart.svelte";

  let {
    day,
    city,
    onPickOperator,
    onPickLine,
  }: { day: ArchiveDayResponse; city: ArchiveCity; onPickOperator: (op: string) => void; onPickLine: (line: string) => void } = $props();

  const s = $derived(day.summary);
  /** KB: lines and courses only, no vehicles */
  const limited = $derived(day.limited === true);
  const brand = $derived(archiveBrand(city));
  let views = $state<Record<string, View>>({ service: "chart", courses: "chart", delay: "chart", hist: "chart" });
  let lineSort = $state<LineSort>("line");
  let lineDesc = $state(false);

  const inService = $derived.by(() => {
    const slots: (number | null)[] = Array(288).fill(null);
    if (day.timeline.length) {
      for (const p of day.timeline) {
        const i = Math.floor(p.t / 300);
        if (i >= 0 && i < 288) slots[i] = p.waiting + p.early + p.onTime + p.late + p.veryLate;
      }
      return slots;
    }
    // an hour with nothing on the road is a 0, not a gap
    return day.hours.flatMap((h) => Array(12).fill(h.inServiceMax));
  });
  const toMin = (v: number | null) => (v === null ? null : Math.round((v / 60) * 10) / 10);

  const histRows = $derived(
    DELAY_ORDER.map((k: DelayClass) => ({
      key: k,
      label: { text: DELAY_LABEL[k], class: DELAY_TEXT[k], sub: DELAY_RANGE[k] },
      value: day.histogram[k],
      color: DELAY_FILL[k],
      valueText: fmtInt(day.histogram[k]),
    })),
  );
  const histTotal = $derived(DELAY_ORDER.reduce((a, k) => a + day.histogram[k], 0));

  const lines = $derived.by(() => {
    const rows = [...day.lines];
    const key: Record<LineSort, (r: (typeof rows)[number]) => number> = {
      line: () => 0,
      courses: (r) => r.courses,
      km: (r) => r.km,
      delay: (r) => r.delayMeanSec ?? -1e9,
      // the value the cell shows: segments when the line has them, else courses
      punct: (r) => (r.segments && r.segments.total > 0 ? (r.segments.onTime / r.segments.total) * 100 : (r.onTimePct ?? -1)),
    };
    rows.sort((a, b) => (lineSort === "line" ? compareLineNames(a.line, b.line) : key[lineSort](b) - key[lineSort](a)) || compareLineNames(a.line, b.line));
    return lineDesc ? rows.reverse() : rows;
  });

  function sortBy(k: LineSort) {
    if (lineSort === k) lineDesc = !lineDesc;
    else {
      lineSort = k;
      lineDesc = false;
    }
  }

  const punct = $derived(s.punctualSegments);
</script>

{#snippet tile(label: string, value: string, note: string, tone = "text-text")}
  <div class={KPI_TILE}>
    <p class="text-[12.5px] text-text-mute">{label}</p>
    <p class="mt-0.5 text-[24px] font-semibold leading-tight tracking-[-0.02em] tabular-nums {tone}">{value}</p>
    <p class="mt-0.5 text-[12px] leading-snug text-text-faint">{note}</p>
  </div>
{/snippet}

{#snippet toggle(key: string)}
  <div class="w-44 shrink-0">
    <Segmented label="Widok" value={views[key]} options={VIEWS} onChange={(v) => (views = { ...views, [key]: v })} />
  </div>
{/snippet}

{#snippet sortTh(k: LineSort, text: string, num = true)}
  <!-- line names sort ascending first, the numbers descending -->
  {@const asc = (k === "line") !== lineDesc}
  <th class="{TH} {num ? NUM : ''}" aria-sort={lineSort === k ? (asc ? "ascending" : "descending") : "none"}>
    <button type="button" class="inline-flex items-center gap-1 hover:text-text" onclick={() => sortBy(k)}>
      {text}{#if lineSort === k}<span aria-hidden="true">{asc ? "↑" : "↓"}</span>{/if}
    </button>
  </th>
{/snippet}

{#snippet chartBlock(title: string, key: string, chart: Snippet, table: Snippet, note?: string)}
  {#snippet aside()}{@render toggle(key)}{/snippet}
  <Block {title} {aside}>
    {#if note}<p class="-mt-1 mb-2 text-[12.5px] text-text-mute">{note}</p>{/if}
    {#if views[key] === "chart"}{@render chart()}{:else}<div class="max-h-[360px] overflow-auto rounded-xl border border-hairline">{@render table()}</div>{/if}
  </Block>
{/snippet}

<div class="flex flex-col gap-4">
  <section aria-label="Podsumowanie dnia" class="grid grid-cols-2 gap-2.5 lg:grid-cols-4">
    {#if limited}
      {@render tile("Kursy w ruchu naraz", fmtInt(s.peakInService), "najwięcej jednocześnie; KB nie podaje numerów wozów")}
      {@render tile("Kursy zarejestrowane na żywo", fmtInt(s.liveCourses), `${fmtInt(s.liveCourses / Math.max(1, s.lines))} na linię średnio`)}
    {:else}
      {@render tile("Pojazdy w ruchu", fmtInt(s.vehicles), `najwięcej naraz: ${fmtInt(s.peakInService)}`)}
      {@render tile("Kursy zarejestrowane na żywo", fmtInt(s.liveCourses), `${fmtInt(s.liveCourses / Math.max(1, s.vehicles))} na wóz średnio`)}
    {/if}
    {@render tile("Obsługiwane linie", fmtInt(s.lines), `${brand.name}`)}
    {@render tile(
      "Kursy wykonane na liniach",
      fmtInt(s.completedCourses),
      s.cancelledCourses > 0 ? `${fmtInt(s.cancelledCourses)} przerwanych` : "żaden nie przerwany",
      undefined,
    )}
    {#if limited}
      {@render tile("Przejechane kilometry", fmtKm(s.vehicleKm), `${fmtKm(s.vehicleKm / Math.max(1, s.liveCourses))} na kurs`)}
    {:else}
      {@render tile("Wozokilometry", fmtKm(s.vehicleKm), `${fmtKm(s.vehicleKm / Math.max(1, s.vehicles))} na wóz`)}
    {/if}
    {@render tile(
      "Średnie opóźnienie",
      s.delayMeanSec === null ? "–" : fmtDelayMin(s.delayMeanSec),
      "na końcu kursu",
      s.delayMeanSec === null ? undefined : DELAY_TEXT[classifyDelay(s.delayMeanSec)],
    )}
    {@render tile(
      "Mediana opóźnienia",
      s.delayMedianSec === null ? "–" : fmtDelayMin(s.delayMedianSec),
      "połowa kursów mniej",
      s.delayMedianSec === null ? undefined : DELAY_TEXT[classifyDelay(s.delayMedianSec)],
    )}
    {@render tile(
      "Odcinki punktualne",
      punct.pct === null ? "–" : `${punct.pct.toLocaleString("pl-PL")}%`,
      punct.basis === "segments"
        ? `${fmtInt(punct.onTime)} z ${fmtInt(punct.total)} odcinków między przystankami`
        : `${fmtInt(punct.onTime)} z ${fmtInt(punct.total)} kursów (dzień sprzed pomiaru odcinków)`,
      punct.pct === null ? undefined : punct.pct >= 80 ? "text-good" : "text-late",
    )}
  </section>

  <div class="grid grid-cols-1 gap-4 xl:grid-cols-2">
    {#snippet serviceChart()}
      <SeriesChart
        label={limited ? "Kursy w ruchu w ciągu dnia" : "Pojazdy w ruchu w ciągu dnia"}
        buckets={288}
        series={[{ key: "n", label: "W ruchu", color: SERIES_FILL, kind: "area", values: inService }]}
      />
    {/snippet}
    {#snippet serviceTable()}
      <table class={TABLE}>
        <thead><tr><th class={TH}>Godzina</th><th class="{TH} {NUM}">Najwięcej w ruchu</th><th class="{TH} {NUM}">Kursy rozpoczęte</th></tr></thead>
        <tbody>
          {#each day.hours as h (h.hour)}
            <tr><td class={TD}>{String(h.hour).padStart(2, "0")}:00</td><td class="{TD} {NUM}">{fmtInt(h.inServiceMax)}</td><td class="{TD} {NUM}">{fmtInt(h.coursesStarted)}</td></tr>
          {/each}
        </tbody>
      </table>
    {/snippet}
    {@render chartBlock(
      limited ? "Kursy w ruchu" : "Pojazdy w ruchu",
      "service",
      serviceChart,
      serviceTable,
      limited ? "najwięcej naraz w każdej godzinie" : day.timeline.length ? "co 5 minut" : "najwięcej naraz w każdej godzinie",
    )}

    {#snippet coursesChart()}
      <SeriesChart
        label="Kursy rozpoczęte w każdej godzinie"
        buckets={24}
        series={[{ key: "c", label: "Kursy", color: SERIES_FILL, kind: "bar", values: day.hours.map((h) => h.coursesStarted) }]}
      />
    {/snippet}
    {@render chartBlock("Kursy w godzinie", "courses", coursesChart, serviceTable, "według planowego odjazdu")}

    {#snippet delayChart()}
      <SeriesChart
        label="Opóźnienie średnie i mediana w każdej godzinie, w minutach"
        buckets={24}
        fmt={(v) => (Math.abs(v) < 10 ? v.toLocaleString("pl-PL", { maximumFractionDigits: 1 }) : String(Math.round(v)))}
        series={[
          { key: "mean", label: "Średnia (min)", color: "var(--chart-late)", kind: "line", values: day.hours.map((h) => toMin(h.delayMeanSec)) },
          { key: "med", label: "Mediana (min)", color: "var(--chart-early)", kind: "line", values: day.hours.map((h) => toMin(h.delayMedianSec)) },
        ]}
      />
      <ul class="mt-2 flex gap-4 text-[12px] text-text-mute">
        <li class="flex items-center gap-1.5"><span class="h-0.5 w-4 rounded" style:background="var(--chart-late)"></span>średnia</li>
        <li class="flex items-center gap-1.5"><span class="h-0.5 w-4 rounded" style:background="var(--chart-early)"></span>mediana</li>
      </ul>
    {/snippet}
    {#snippet delayTable()}
      <table class={TABLE}>
        <thead><tr><th class={TH}>Godzina</th><th class="{TH} {NUM}">Średnia</th><th class="{TH} {NUM}">Mediana</th></tr></thead>
        <tbody>
          {#each day.hours as h (h.hour)}
            <tr>
              <td class={TD}>{String(h.hour).padStart(2, "0")}:00</td>
              <td class="{TD} {NUM}">{h.delayMeanSec === null ? "–" : fmtDelayMin(h.delayMeanSec)}</td>
              <td class="{TD} {NUM}">{h.delayMedianSec === null ? "–" : fmtDelayMin(h.delayMedianSec)}</td>
            </tr>
          {/each}
        </tbody>
      </table>
    {/snippet}
    {@render chartBlock("Opóźnienia w ciągu dnia", "delay", delayChart, delayTable, "ukończone kursy, według godziny odjazdu")}

    {#snippet histChart()}
      <BarList rows={histRows} labelClassName="w-32 sm:w-44" />
    {/snippet}
    {#snippet histTable()}
      <table class={TABLE}>
        <thead><tr><th class={TH}>Klasa</th><th class={TH}>Zakres</th><th class="{TH} {NUM}">Kursy</th><th class="{TH} {NUM}">Udział</th></tr></thead>
        <tbody>
          {#each DELAY_ORDER as k (k)}
            <tr>
              <td class="{TD} {DELAY_TEXT[k]}">{DELAY_LABEL[k]}</td>
              <td class="{TD} text-text-mute">{DELAY_RANGE[k]}</td>
              <td class="{TD} {NUM}">{fmtInt(day.histogram[k])}</td>
              <td class="{TD} {NUM}">{histTotal ? `${Math.round((day.histogram[k] / histTotal) * 100)}%` : "–"}</td>
            </tr>
          {/each}
        </tbody>
      </table>
    {/snippet}
    {@render chartBlock("Rozkład opóźnień", "hist", histChart, histTable, `${fmtInt(histTotal)} ${pluralPl(histTotal, "ukończony kurs", "ukończone kursy", "ukończonych kursów")}`)}
  </div>

  <Block title="Linie ({fmtInt(day.lines.length)})">
    <div class="max-h-[560px] overflow-auto rounded-xl border border-hairline">
      <table class={TABLE}>
        <thead>
          <tr>
            {@render sortTh("line", "Linia", false)}
            {@render sortTh("courses", "Kursy")}
            {#if !limited}<th class="{TH} {NUM}">Wozy</th>{/if}
            {@render sortTh("km", "Km")}
            {@render sortTh("delay", "Śr. opóźn.")}
            <th class="{TH} {NUM}">Mediana</th>
            {@render sortTh("punct", "Punktualne")}
            {#if limited}<th class={TH}></th>{/if}
          </tr>
        </thead>
        <tbody>
          {#each lines as l (l.line)}
            <tr class="hover:bg-surface-2">
              <td class={TD}><span class="flex"><LineBadge line={l.line} operator={brand.operator} city={brand.lineCity} /></span></td>
              <td class="{TD} {NUM}">
                {fmtInt(l.completed)}{#if l.courses > l.completed}<span class="text-text-faint"> / {fmtInt(l.courses)}</span>{/if}
              </td>
              {#if !limited}<td class="{TD} {NUM}">{fmtInt(l.vehicles)}</td>{/if}
              <td class="{TD} {NUM}">{fmtKm(l.km)}</td>
              <td class="{TD} {NUM} {l.delayMeanSec === null ? '' : DELAY_TEXT[classifyDelay(l.delayMeanSec)]}">{l.delayMeanSec === null ? "–" : fmtDelayMin(l.delayMeanSec)}</td>
              <td class="{TD} {NUM}">{l.delayMedianSec === null ? "–" : fmtDelayMin(l.delayMedianSec)}</td>
              <td class="{TD} {NUM}">
                {#if l.segments && l.segments.total > 0}
                  {Math.round((l.segments.onTime / l.segments.total) * 100)}%
                {:else}
                  {l.onTimePct === null ? "–" : `${Math.round(l.onTimePct)}%`}
                {/if}
              </td>
              {#if limited}
                <td class="{TD} text-right">
                  <button type="button" class="relative min-h-8 rounded-lg px-2 text-[13px] font-medium text-primary hover:bg-primary-dim" onclick={() => onPickLine(l.line)}>
                    Kursy
                  </button>
                </td>
              {/if}
            </tr>
          {/each}
        </tbody>
      </table>
    </div>
    <p class="mt-2 text-[12px] text-text-faint">Kursy: ukończone / wszystkie zarejestrowane. Punktualne: odcinki od −1 do +3 min.</p>
  </Block>

  {#if day.operators.length > 0 && !limited}
    <Block title="Przewoźnicy">
      <div class="overflow-auto rounded-xl border border-hairline">
        <table class={TABLE}>
          <thead><tr><th class={TH}>Przewoźnik</th><th class="{TH} {NUM}">Wozy</th><th class="{TH} {NUM}">Kursy</th><th class="{TH} {NUM}">Km</th><th class={TH}></th></tr></thead>
          <tbody>
            {#each day.operators as o (o.operator)}
              <tr class="hover:bg-surface-2">
                <td class={TD}>{o.operator}</td>
                <td class="{TD} {NUM}">{fmtInt(o.vehicles)}</td>
                <td class="{TD} {NUM}">{fmtInt(o.courses)}</td>
                <td class="{TD} {NUM}">{fmtKm(o.km)}</td>
                <td class="{TD} text-right">
                  <button type="button" class="relative min-h-8 rounded-lg px-2 text-[13px] font-medium text-primary hover:bg-primary-dim" onclick={() => onPickOperator(o.operator)}>
                    Co gdzie jechało
                  </button>
                </td>
              </tr>
            {/each}
          </tbody>
        </table>
      </div>
      <p class="mt-2 text-[12px] text-text-faint">{fmtInt(s.vehicles)} {vehiclesWord(s.vehicles)} u {fmtInt(day.operators.length)} przewoźników</p>
    </Block>
  {/if}
</div>
