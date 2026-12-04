<script lang="ts">
  import ErrorState from "@/components/ui/ErrorState.svelte";
  import LineBadge from "@/components/ui/LineBadge.svelte";
  import SkeletonRows from "@/components/ui/SkeletonRows.svelte";
  import { type ArchiveCity, archiveFetcher, archiveUrl } from "@/lib/client/archive";
  import { useArchiveRuns } from "@/lib/client/archive.svelte";
  import type { ArchiveCourse, ArchiveLineStat, ArchiveRunsResponse } from "@/lib/shared/archive";
  import { classifyDelay, compareLineNames } from "@/lib/shared/fleet";

  import { clockFromSecs, DELAY_TEXT, fmtDelayMin, fmtInt, fmtKm, LINK, PILL } from "../brygady/common";
  import { archiveBrand, courseDuration, coursesWord, downloadCsv, fmtDuration } from "./common";
  import CourseTable from "./CourseTable.svelte";

  /**
   * Tab "Kursy" of a limited city (KB: no fleet numbers): the day's lines to pick from, or one line's courses in
   * order (`line`, `?linia=`), each with its start, end, time on the road, first and last stop and delay.
   */
  let {
    city,
    date,
    line,
    lines,
    onPickLine,
  }: {
    city: ArchiveCity;
    date: string;
    line: string | null;
    lines: ArchiveLineStat[] | undefined;
    onPickLine: (line: string | null) => void;
  } = $props();

  const brand = $derived(archiveBrand(city));
  const runs = useArchiveRuns(
    () => city,
    () => date,
    () => (line ? { line } : null),
  );
  const courses = $derived(line ? runs.data?.runs[line] : undefined);
  const sorted = $derived([...(lines ?? [])].sort((a, b) => compareLineNames(a.line, b.line)));
  const at = $derived(line ? sorted.findIndex((l) => l.line === line) : -1);
  const stat = $derived(at >= 0 ? sorted[at] : undefined);
  let exporting = $state(false);

  function rowsOf(list: ArchiveCourse[]): (string | number)[][] {
    return list.map((c) => {
      const end = c.leftAtSecs ?? c.endSecs;
      return [
        c.line,
        c.seq,
        clockFromSecs(c.startSecs),
        clockFromSecs(end),
        fmtDuration(courseDuration(c)),
        c.from,
        c.to,
        c.km.toLocaleString("pl-PL"),
        Math.round(c.delaySec / 60),
        c.status === "cancelled" ? "przerwany" : c.status === "in_progress" ? "w trasie" : "ukończony",
      ];
    });
  }
  const HEADER = ["Linia", "Lp.", "Początek", "Koniec", "Czas", "Przystanek początkowy", "Kierunek", "Km", "Opóźnienie (min)", "Status"];

  /** every course of the day, one request on demand */
  async function exportAll() {
    exporting = true;
    // the file is named for the day and city asked for, even if the page moved on during the request
    const [c, d0] = [city, date];
    try {
      const d = await archiveFetcher<ArchiveRunsResponse>(archiveUrl("runs", c, d0));
      const all = Object.keys(d.runs)
        .sort(compareLineNames)
        .flatMap((l) => rowsOf(d.runs[l]));
      downloadCsv(`kursy-${c}-${d0}.csv`, HEADER, all);
    } catch {
      // the button stays; a retry is one click
    } finally {
      exporting = false;
    }
  }
</script>

{#if line}
  <div class="flex flex-col gap-4">
    <div class="flex flex-wrap items-center gap-2">
      <button type="button" class={LINK} onclick={() => onPickLine(null)}>← Wszystkie linie</button>
      <span class="flex-1"></span>
      {#if at > 0}<button type="button" class={LINK} onclick={() => onPickLine(sorted[at - 1].line)}>‹ linia {sorted[at - 1].line}</button>{/if}
      {#if at >= 0 && at < sorted.length - 1}<button type="button" class={LINK} onclick={() => onPickLine(sorted[at + 1].line)}>linia {sorted[at + 1].line} ›</button>{/if}
    </div>
    <section class="rounded-2xl border border-hairline bg-surface p-4">
      <div class="flex flex-wrap items-center gap-3">
        <LineBadge line={line} operator={brand.operator} city={brand.lineCity} big />
        <h2 class="flex-1 text-[18px] font-bold text-text">Kursy linii {line}</h2>
        <button type="button" class={PILL} disabled={!courses} onclick={() => courses && downloadCsv(`kursy-${city}-${date}-linia-${line}.csv`, HEADER, rowsOf(courses))}>
          Pobierz CSV
        </button>
      </div>
      {#if stat}
        <p class="mt-2 text-[13px] text-text-mute">
          {brand.name} · {fmtInt(stat.courses)} {coursesWord(stat.courses)} · {fmtKm(stat.km)}
          {#if stat.delayMeanSec !== null}
            · średnio <span class={DELAY_TEXT[classifyDelay(stat.delayMeanSec)]}>{fmtDelayMin(stat.delayMeanSec)}</span>
          {/if}
          {#if stat.delayMedianSec !== null}· mediana {fmtDelayMin(stat.delayMedianSec)}{/if}
        </p>
      {/if}
    </section>
    <section class="overflow-hidden rounded-2xl border border-hairline bg-surface">
      {#if courses}
        {#if courses.length}
          <CourseTable {courses} {city} />
        {:else}
          <p class="py-10 text-center text-[13px] text-text-mute">Ta linia nie ma w tym dniu zarejestrowanych kursów.</p>
        {/if}
      {:else if runs.error && !runs.isLoading}
        <ErrorState message="Nie udało się pobrać kursów tej linii." onRetry={() => void runs.mutate()} />
      {:else}
        <div class="p-4"><SkeletonRows count={6} /></div>
      {/if}
    </section>
    <p class="text-[12px] text-text-faint">
      Początek i koniec to pierwsza i ostatnia pozycja kursu na trasie; „plan” to te chwile pomniejszone o zmierzone wtedy opóźnienie.
    </p>
  </div>
{:else}
  <div class="flex flex-col gap-3">
    <div class="flex flex-wrap items-center gap-2">
      <p class="flex-1 text-[13.5px] text-text-mute">
        Komunikacja Beskidzka nie podaje numerów wozów, więc zamiast wykazu wozów archiwum pokazuje kursy każdej linii po kolei. Wybierz linię.
      </p>
      <button type="button" class={PILL} disabled={exporting || !sorted.length} onclick={exportAll}>
        {exporting ? "Przygotowuję…" : "Pobierz CSV wszystkich kursów"}
      </button>
    </div>
    {#if lines}
      <ul class="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
        {#each sorted as l (l.line)}
          <li>
            <button
              type="button"
              onclick={() => onPickLine(l.line)}
              class="tap flex w-full items-center gap-3 rounded-2xl border border-hairline bg-surface px-4 py-3 text-left transition-colors hover:border-tint/15 hover:bg-surface-2"
            >
              <LineBadge line={l.line} operator={brand.operator} city={brand.lineCity} />
              <span class="flex min-w-0 flex-col">
                <span class="text-[14px] font-semibold text-text">{fmtInt(l.courses)} {coursesWord(l.courses)}</span>
                <span class="text-[12.5px] text-text-mute">
                  {fmtKm(l.km)}{#if l.delayMeanSec !== null}{" · średnio "}<span class={DELAY_TEXT[classifyDelay(l.delayMeanSec)]}
                      >{fmtDelayMin(l.delayMeanSec)}</span
                    >{/if}
                </span>
              </span>
            </button>
          </li>
        {:else}
          <li class="col-span-full py-10 text-center text-[13px] text-text-mute">Brak kursów w tym dniu.</li>
        {/each}
      </ul>
    {:else}
      <SkeletonRows count={6} />
    {/if}
  </div>
{/if}
