<script module lang="ts">
  import type { LineResponse } from "@/lib/client/types";

  /* the view a course was opened from: the covered line unmounts, and the trip's back mounts it again as it was */
  let back: { key: string; data: LineResponse; dirIdx: number; open: number | null; scroll: number } | null = null;

  /** Drops the view kept for the trip's back (the line closed under it). */
  export function forgetLineView(): void {
    back = null;
  }
</script>

<script lang="ts">
  import { onMount, untrack } from "svelte";

  import BottomSheet from "@/components/BottomSheet.svelte";
  import Icon from "@/components/Icon.svelte";
  import { ArrowRightIcon, ArrowsDownUpIcon, CaretRightIcon, XIcon } from "@/components/icon-paths";
  import EmptyState from "@/components/ui/EmptyState.svelte";
  import ErrorState from "@/components/ui/ErrorState.svelte";
  import IconButton from "@/components/ui/IconButton.svelte";
  import LineBadge from "@/components/ui/LineBadge.svelte";
  import ModeIcon from "@/components/ui/ModeIcon.svelte";
  import SkeletonRows from "@/components/ui/SkeletonRows.svelte";
  import { fetchJSON, isWarming } from "@/lib/client/api";
  import { CITY, cityOfId, cityUrl, GZM_LOADING, type City } from "@/lib/client/city";
  import { agencyStyle } from "@/lib/shared/cities";
  import { warsawDayTs } from "@/lib/shared/departures";
  import {
    delayTxt,
    displayStopName,
    nowSecs,
    operatorColor,
    todayISO,
    transitMode,
    wozPlural,
    pociagPlural,
    serviceMinute,
  } from "@/lib/client/format";
  import { buildDirection, onLine, placeVehicles, splitDirections, type LinePattern, type LineRow } from "@/lib/client/lineRoute";
  import { prefersReducedMotion } from "@/lib/client/motion";
  import type { LineInfo, Stop, Vehicle } from "@/lib/client/types";

  /** A line as zbiorkom.live shows it: one direction at a time (all of its patterns merged into one stop list), the
   *  line's live vehicles on that list, each stop's departures of every course one tap away. Mounted only while open. */
  let {
    desktop,
    line,
    city,
    vehicles,
    resolveStop,
    onSelectStop,
    onPickVehicle,
    onShowStatic,
    onVariant,
    onClose,
  }: {
    desktop: boolean;
    line: LineInfo;
    /** the line's network: the page's, or the rail overlay's (a rail line opened on any page) */
    city: City;
    /** the whole live fleet (the poll's array); the line's own are picked here */
    vehicles: readonly Vehicle[];
    /** a router stop id to the map's stop, null when the list has none */
    resolveStop: (id: string) => Stop | null;
    onSelectStop: (s: Stop) => void;
    onPickVehicle: (v: Vehicle) => void;
    /** a departure tapped in a stop's hour grid: its course, planned departure there (epoch s) and the stop */
    onShowStatic: (tripId: string, planTs: number | null, stop: Stop | null) => void;
    /** the direction on screen as one pattern (trunk shape, merged stops) for the map layer; null on close */
    onVariant: (v: LinePattern | null) => void;
    onClose: () => void;
  } = $props();

  const pad = (n: number) => String(n).padStart(2, "0");
  const hhmm = (m: number) => `${pad(Math.floor(m / 60) % 24)}:${pad(m % 60)}`;
  /* a stop row's height (px): the rail circle and the vehicles between stops are placed on it */
  const ROW = 48;

  /** indices into `mins` by hour */
  function byHour(mins: number[]): Map<number, number[]> {
    const hours = new Map<number, number[]>();
    mins.forEach((m, i) => {
      const h = Math.floor(m / 60);
      const list = hours.get(h);
      if (list) list.push(i);
      else hours.set(h, [i]);
    });
    return hours;
  }

  /* fixed at open: a sheet left open past midnight keeps the day it was showing */
  const date = todayISO();
  const key = untrack(() => `${city}|${line.operator}|${line.name}|${date}`);
  const memo = back?.key === key ? back : null;
  back = null;
  let data = $state.raw<LineResponse | null>(memo?.data ?? null);
  let err = $state<false | "error" | "warming">(false);
  let attempt = $state(0);
  let dirIdx = $state(memo?.dirIdx ?? 0);
  /* expanded row of the direction */
  let open = $state<number | null>(memo?.open ?? null);
  let scroller = $state<HTMLDivElement>();
  onMount(() => {
    if (memo && scroller) scroller.scrollTop = memo.scroll;
  });
  /* a row just expanded brings its next departure into sight; the row a view is put back with keeps its scroll */
  let shownOpen = memo?.open ?? null;
  $effect(() => {
    if (open === shownOpen) return;
    shownOpen = open;
    if (open == null) return;
    scroller
      ?.querySelector('[aria-current="time"]')
      ?.scrollIntoView({ block: "nearest", behavior: prefersReducedMotion() ? "instant" : "smooth" });
  });
  /* a view put back already has its answer */
  let kept = memo != null;
  /* Warsaw minute of the day and date, for dimming departures already gone */
  let today = $state(todayISO());
  let clock = $state(Math.floor(nowSecs() / 60));
  onMount(() => {
    const id = setInterval(() => {
      today = todayISO();
      clock = Math.floor(nowSecs() / 60);
    }, 30_000);
    return () => clearInterval(id);
  });

  const name = $derived(line.name);
  const op = $derived(line.operator === "MZK" ? "MZK" : "KB");
  $effect(() => {
    void attempt;
    if (kept) {
      kept = false;
      return;
    }
    const ctrl = new AbortController();
    const p = new URLSearchParams({ name, op, date });
    fetchJSON<LineResponse>(cityUrl(`/api/line?${p.toString()}`, city), { signal: ctrl.signal })
      .then((r) => {
        data = r;
        err = false;
      })
      .catch((e: unknown) => {
        if (!ctrl.signal.aborted) err = isWarming(e) ? "warming" : "error";
      });
    return () => ctrl.abort();
  });

  const dirs = $derived.by(() => {
    const d = data;
    return d ? splitDirections(d.variants).map((ix) => buildDirection(d.variants, ix, displayStopName)) : [];
  });
  const dir = $derived(dirs[dirIdx] ?? null);
  $effect(() => {
    const set = onVariant;
    const d = dir;
    const vs = data?.variants;
    const trunk = d && vs ? vs[d.variants[0]] : null;
    const shown: LinePattern | null =
      d && trunk && vs ? { headsign: d.headsign, shape: trunk.shape, stops: d.rows, branches: d.variants.slice(1).map((i) => vs[i]) } : null;
    untrack(() => set(shown));
  });
  onMount(() => () => onVariant(null));

  const mine = $derived(vehicles.filter((v) => onLine(v, line) && cityOfId(v.id) === city));
  /* a rail network's line (lib/client/railOverlay.ts): trains, not buses, and no "#" before their numbers */
  const rail = $derived(!!CITY[city].rail);
  const beads = $derived(data && dir ? placeVehicles(data.variants, dir, mine) : []);
  /* each bead in the row it is heading for, offset sideways from the ones already there */
  const beadsByRow = $derived.by(() => {
    const rows = new Map<number, { v: Vehicle; y: number; x: number }[]>();
    for (const b of beads) {
      const r = Math.ceil(b.at);
      const list = rows.get(r) ?? [];
      list.push({ v: b.v, y: ROW / 2 + (b.at - r) * ROW, x: list.length });
      rows.set(r, list);
    }
    return rows;
  });
  const color = $derived(operatorColor(line.operator, line.name, city, line.agency));
  /* a merged city's organiser of the line (rybnik: KM Rybnik, MZK Jastrzębie-Zdrój, BKM Żory, a gmina) */
  const agency = $derived(line.operator === "GZM" ? agencyStyle(city, line.agency) : null);
  /* past midnight yesterday's service still runs (its 24:xx courses): count on in its minutes */
  const nowMin = $derived(data ? serviceMinute(data.date, today, clock) : null);

  function swap() {
    dirIdx = (dirIdx + 1) % dirs.length;
    open = null;
  }

  function showCourse(r: LineRow, i: number) {
    const d = data;
    if (!d || !r.trips[i]) return;
    back = { key, data: d, dirIdx, open, scroll: scroller?.scrollTop ?? 0 };
    onShowStatic(r.trips[i], warsawDayTs(d.date, r.times[i] * 60), resolveStop(r.id));
  }
</script>

<!-- Departures at one stop as an hour grid, each one opening its course; the ones already gone today are dimmed,
     the next one is marked as on the stop's timetable, a course of another pattern carries its letter, explained
     under the grid. -->
{#snippet hourGrid(r: LineRow, nowMin: number | null)}
  {@const nextIdx = nowMin == null ? -1 : r.times.findIndex((m) => m >= nowMin)}
  {@const notes = new Map(dir?.legend.map((l) => [l.mark, l.note]))}
  {@const used = dir?.legend.filter((l) => r.marks.includes(l.mark)) ?? []}
  <dl class="grid grid-cols-[2.25rem_1fr] gap-1 rounded-2xl bg-surface-2 px-2 py-1.5 tabular-nums">
    {#each [...byHour(r.times)] as [h, list] (h)}
      <div class="contents">
        <dt
          class="pl-1 text-[14px] font-semibold leading-[30px] {nowMin != null && list.every((i) => r.times[i] < nowMin)
            ? 'text-text-faint'
            : 'text-text'}"
        >
          {pad(h % 24)}
        </dt>
        <dd class="flex flex-wrap gap-1">
          {#each list as i (i)}
            {@const m = r.times[i]}
            {@const mk = r.marks[i]}
            <button
              type="button"
              disabled={!r.trips[i]}
              aria-label={`Kurs o ${hhmm(m)}${mk ? `, ${notes.get(mk)}` : ""}`}
              aria-current={i === nextIdx ? "time" : undefined}
              onclick={() => showCourse(r, i)}
              class="tap relative grid h-[30px] w-11 place-items-center rounded-[10px] text-[15px] {i === nextIdx
                ? 'bg-primary-dim font-bold text-primary'
                : `font-medium hover:bg-tint/5 ${nowMin != null && m < nowMin ? 'text-text-faint' : 'text-text'}`}"
            >
              {pad(m % 60)}{#if mk}<sup class="absolute right-1 top-0.5 text-[9.5px] font-medium leading-none text-text-mute"
                  >{mk}</sup
                >{/if}
            </button>
          {/each}
        </dd>
      </div>
    {/each}
  </dl>
  {#if used.length}
    <ul class="mt-2 flex flex-col gap-0.5 px-1 text-[12px] text-text-mute">
      {#each used as l (l.mark)}
        <li><span class="mr-1.5 font-bold text-text">{l.mark}</span>{l.note}</li>
      {/each}
    </ul>
  {/if}
{/snippet}

<BottomSheet {desktop} {onClose} ariaLabel={`Linia ${line.name}`} initialSnap="half">
  {#snippet header()}
    <header class="px-4 pb-3 pt-2 md:pt-4">
      <div class="flex items-center gap-3">
        <LineBadge line={line.name} operator={line.operator} {city} agency={line.agency} big />
        <div class="min-w-0 flex-1">
          <h2 class="flex min-w-0 items-center gap-1 text-[20px] font-semibold leading-tight tracking-tight text-text">
            {#if dir}<Icon icon={ArrowRightIcon} size="0.88em" class="shrink-0" /><span class="sr-only">kierunek</span>{/if}
            <span class="truncate">{dir ? displayStopName(dir.headsign) : `Linia ${line.name}`}</span>
          </h2>
          <p class="mt-0.5 truncate text-[12px] text-text-faint">
            {agency ? `${agency.name} · ` : ""}{dir && dir.rows.length > 0 ? `z ${displayStopName(dir.rows[0].name)}, ` : ""}{mine.length > 0
              ? `${mine.length} ${rail ? pociagPlural(mine.length) : wozPlural(mine.length)} na trasie`
              : rail
                ? "brak pociągów na trasie"
                : "brak wozów na trasie"}
          </p>
        </div>
        <div class="flex shrink-0 items-center gap-1">
          {#if dirs.length > 1}
            <!-- 40 px tile, its ::after keeps the hit area 44 px -->
            <button
              type="button"
              onclick={swap}
              aria-label="Zmień kierunek"
              title="Zmień kierunek"
              class="tap relative grid size-10 shrink-0 place-items-center rounded-[14px] bg-tint/8 text-[18px] text-text after:absolute after:-inset-0.5 hover:bg-tint/12"
            >
              <Icon icon={ArrowsDownUpIcon} />
            </button>
          {/if}
          <span class="flex *:bg-surface-2 *:text-[20px] *:not-aria-pressed:text-text">
            <IconButton label="Zamknij" onClick={onClose} grouped>
              <Icon icon={XIcon} />
            </IconButton>
          </span>
        </div>
      </div>
    </header>
  {/snippet}

  <div
    bind:this={scroller}
    class="kb-scroll h-full overflow-y-auto pb-4"
    style:padding-bottom="calc(env(safe-area-inset-bottom, 0px) + 1.25rem)"
  >
    {#if err && !data}
      <ErrorState
        message={err === "warming" ? GZM_LOADING : undefined}
        onRetry={() => {
          err = false;
          attempt += 1;
        }}
      />
    {:else if !data}
      <SkeletonRows />
    {:else if !dir || dir.rows.length === 0}
      <EmptyState text="Linia nie kursuje dziś według rozkładu." />
    {:else}
      {@const rows = dir.rows}
      <ol class="px-2" style:--line-c={color}>
        {#each rows as r, i (`${dirIdx}-${r.id}-${i}`)}
          {@const expanded = open === i}
          {@const next = nowMin == null ? r.times[0] : r.times.find((m) => m >= nowMin)}
          {@const stop = expanded ? resolveStop(r.id) : null}
          <li class="relative">
            <!-- the rail: the line through every row, a ring per stop (a hollow one where only some courses stop) -->
            {#if rows.length > 1}
              <span
                class="absolute left-[25px] w-1 bg-(--line-c)"
                style:top={i === 0 ? `${ROW / 2}px` : "0"}
                style:height={i === rows.length - 1 ? `${ROW / 2}px` : undefined}
                style:bottom={i === rows.length - 1 ? undefined : "0"}
                aria-hidden="true"
              ></span>
            {/if}
            <span
              class="absolute left-[19px] size-4 rounded-full border-[3px] {r.trunk
                ? 'border-(--line-c) bg-surface'
                : 'border-(--line-c) bg-(--line-c)/30'}"
              style:top={`${ROW / 2 - 8}px`}
              aria-hidden="true"
            ></span>
            <button
              type="button"
              onclick={() => (open = expanded ? null : i)}
              aria-expanded={expanded}
              class="tap-row flex w-full items-center gap-3 rounded-xl pl-12 pr-3 text-left hover:bg-tint/5 active:bg-tint/8"
              style:height={`${ROW}px`}
            >
              <span class="min-w-0 flex-1">
                <span
                  class="block truncate text-[14px] {expanded ? 'font-semibold' : ''} {r.trunk
                    ? 'text-text'
                    : 'text-text-mute'}"
                >
                  {displayStopName(r.name)}
                </span>
                {#if !r.trunk}
                  <span class="block text-[11.5px] text-text-faint">tylko część kursów</span>
                {/if}
              </span>
              {#if next != null}
                <span class="shrink-0 text-[12.5px] tabular-nums text-text-mute">{hhmm(next)}</span>
              {/if}
            </button>
            {#each beadsByRow.get(i) ?? [] as b (b.v.id)}
              <button
                type="button"
                onclick={() => onPickVehicle(b.v)}
                aria-label={`${rail ? "Pociąg" : "Wóz"}${b.v.side_number ? ` ${rail ? "" : "#"}${b.v.side_number}` : ""} → ${displayStopName(b.v.headsign)}${
                  b.v.delay != null && !b.v.not_started ? `, ${delayTxt(b.v.delay)}` : ""
                }`}
                title={b.v.side_number ? `${rail ? "" : "#"}${b.v.side_number}` : undefined}
                class="absolute z-10 grid size-6 place-items-center rounded-full bg-(--line-c) text-[14px] text-white ring-2 ring-surface transition-[transform,filter] duration-300 after:absolute motion-reduce:transition-none after:-inset-2 after:content-[''] hover:brightness-110 active:brightness-95"
                style:left={`${15 + b.x * 18}px`}
                style:top="0"
                style:transform={`translateY(${b.y - 12}px)`}
              >
                <ModeIcon mode={rail ? "train" : transitMode(b.v.operator, b.v.vehicle_type)} />
              </button>
            {/each}
            {#if expanded}
              <div class="pb-3 pl-12 pr-4 pt-1">
                {#if r.times.length > 0}
                  {@render hourGrid(r, nowMin)}
                {:else}
                  <p class="text-[12.5px] text-text-faint">
                    {i === rows.length - 1 ? (rail ? "Stacja końcowa." : "Przystanek końcowy.") : "Tu kursy tylko kończą bieg."}
                  </p>
                {/if}
                {#if stop}
                  <button
                    type="button"
                    onclick={() => onSelectStop(stop)}
                    class="tap inline-flex min-h-10 items-center gap-1 text-[12.5px] font-medium text-primary"
                  >
                    Odjazdy wszystkich linii
                    <Icon icon={CaretRightIcon} />
                  </button>
                {/if}
              </div>
            {/if}
          </li>
        {/each}
      </ol>
    {/if}
  </div>
</BottomSheet>
