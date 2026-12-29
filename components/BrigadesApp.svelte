<script module lang="ts">
  import { CITY } from "@/lib/client/city";
  import type { FleetCity } from "@/lib/client/fleet";
  import { FLEET_CITY } from "./brygady/common";

  /*
   * /brygady: the MZK Bielsko-Biała fleet (or a zbiorkom fleet city with `?city=<slug>` or a saved
   * `kb:city`; the header's switch links `?city=bb` / `?city=<slug>`), live. View state lives in the URL
   * (`?tabor=<side>` opens a vehicle, `?widok=statystyki` the charts, the gallery's filters as
   * `status=`, `naped=`, ...: fleetFilters.ts) and is written with
   * the plain History API; `search` mirrors location.search after each write and on popstate.
   * Opening a vehicle pushes an entry (Android back closes the sheet); a deep-linked sheet
   * closes with replaceState instead, so "close" never navigates away from the page.
   */

  type Tab = "pojazdy" | "statystyki";

  const TABS: { key: Tab; label: string }[] = [
    { key: "pojazdy", label: "Pojazdy" },
    { key: "statystyki", label: "Statystyki" },
  ];

  /** Data older than this is called out in the header (the poller writes every ~5 s). */
  const STALE_AFTER_SEC = 90;
  /** Primary KPI tiles: 4-col grid on sm+, horizontal swipe strip on phones */
  const KPI_GRID = "gap-2.5 sm:grid sm:grid-cols-2 lg:grid-cols-4";
  /** on a phone: one swipeable row bleeding to the screen edges */
  const KPI_SWIPE = "-mx-4 flex snap-x scroll-px-4 overflow-x-auto px-4 [scrollbar-width:none] sm:mx-0 sm:overflow-visible sm:px-0";
  const KPI_TILE = "w-44 shrink-0 snap-start rounded-2xl border px-3.5 py-3 text-left sm:w-auto";

  const CITIES = (Object.keys(FLEET_CITY) as FleetCity[]).map((key) => ({ key, short: FLEET_CITY[key].tab, name: CITY[key].name }));

  /** "niedziela, 8 listopada" */
  const DAY_FMT = new Intl.DateTimeFormat("pl-PL", { weekday: "long", day: "numeric", month: "long", timeZone: "Europe/Warsaw" });

  function cleanSide(raw: string | null): string | null {
    const s = raw?.replace(/^#/, "").trim();
    // Rybnik's "3_JASTRZEBIE_103" is already 16 characters
    return s && s.length <= 32 ? s : null;
  }

  function urlWith(mutate: (p: URLSearchParams) => void): string {
    const u = new URL(window.location.href);
    mutate(u.searchParams);
    return `${u.pathname}${u.search}${u.hash}`;
  }

  function sheetEntry(): boolean {
    return Boolean((window.history.state as { kbTabor?: boolean } | null)?.kbTabor);
  }
</script>

<script lang="ts">
  import type { Snippet } from "svelte";

  import Icon from "@/components/Icon.svelte";
  import { ArrowUpIcon, CaretLeftIcon, CheckIcon, HeartIcon, WarningCircleIcon } from "@/components/icon-paths";
  import { localUpdatedAt, readBrygadyCity, type FleetStats } from "@/lib/client/fleet";
  import { useFleet } from "@/lib/client/fleet.svelte";
  import { prefersReducedMotion } from "@/lib/client/motion";
  import { classifyDelay, VERY_LATE_SEC, type FleetSummaryItem } from "@/lib/shared/fleet";

  import { clockFromEpoch, DELAY_TEXT, fleetOf, fmtDelayMin, fmtInt, fmtKm, isRailFleet, pluralPl } from "./brygady/common";
  import { DEFAULT_FILTERS, filtersFromParams, filtersToParams, type FleetFilters, type StatusFilter } from "./brygady/fleetFilters";
  import FleetList from "./brygady/FleetList.svelte";
  import FleetStatsView from "./brygady/FleetStatsView.svelte";
  import { isLate } from "./brygady/gallery";
  import { useEpochNow } from "./brygady/hooks.svelte";
  import VehicleSheet from "./brygady/VehicleSheet.svelte";

  let search = $state(location.search);
  const params = $derived(new URLSearchParams(search));
  const city = $derived(readBrygadyCity(search));
  const side = $derived(cleanSide(params.get("tabor")));
  const tab: Tab = $derived(params.get("widok") === "statystyki" ? "statystyki" : "pojazdy");
  const fleet = useFleet(() => side !== null, () => city);
  let filters = $state.raw<FleetFilters>(filtersFromParams(new URLSearchParams(location.search)));
  const clockNow = useEpochNow(1000);
  const dayBucket = $derived(Math.floor(clockNow.current / 300));
  const dayLabel = $derived(DAY_FMT.format(dayBucket * 300 * 1000));
  const brand = $derived(FLEET_CITY[city]);
  const rail = $derived(isRailFleet(city));
  let tabsEl: HTMLDivElement | undefined = $state();
  let cityNavEl: HTMLElement | undefined = $state();
  /** the active city's pill as a clip on a highlight as wide as the nav's content: left inset, right inset */
  let cityThumb = $state.raw<{ l: number; r: number; w: number } | null>(null);
  let cityThumbAnim = $state(false);
  /** the last city switch came from a pointer: a keyboard one (Enter on a link, click detail 0) moves the pill at once */
  let cityByPointer = false;
  const inert = $derived(side !== null);

  const syncSearch = () => (search = window.location.search);
  function onPopState() {
    syncSearch();
    const next = filtersFromParams(new URLSearchParams(window.location.search));
    if ((Object.keys(DEFAULT_FILTERS) as (keyof FleetFilters)[]).some((k) => next[k] !== filters[k])) {
      filters = next;
    }
  }

  function selectCity(next: FleetCity, e?: MouseEvent) {
    if (e && (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0)) return;
    e?.preventDefault();
    if (next === city) return;
    cityByPointer = (e?.detail ?? 0) > 0;
    const p = new URLSearchParams();
    p.set("city", next);
    if (tab === "statystyki") p.set("widok", "statystyki");
    // the page's own path: /brygady.html in the native app (a bare /brygady there is the map)
    window.history.pushState({}, "", `${window.location.pathname}?${p.toString()}`);
    filters = DEFAULT_FILTERS;
    order = [];
    syncSearch();
    if (window.scrollY > 120) window.scrollTo({ top: 0 });
  }

  function measureCityThumb(activeCity: FleetCity, animate: boolean) {
    const nav = cityNavEl;
    if (!nav) return;
    const el = nav.querySelector<HTMLElement>(`[data-city="${activeCity}"]`);
    if (!el) return;
    cityThumbAnim = animate;
    const w = nav.scrollWidth;
    cityThumb = { l: el.offsetLeft, r: w - el.offsetLeft - el.offsetWidth, w };
    if (animate) {
      el.scrollIntoView({ block: "nearest", inline: "nearest", behavior: prefersReducedMotion() ? "auto" : "smooth" });
    }
  }

  let lastThumbCity: FleetCity | null = null;
  $effect(() => {
    const active = city;
    if (!cityNavEl) return;
    const animate = lastThumbCity !== null && lastThumbCity !== active && cityByPointer;
    lastThumbCity = active;
    cityByPointer = false;
    measureCityThumb(active, animate);
  });

  $effect(() => {
    const nav = cityNavEl;
    if (!nav) return;
    const snap = () => measureCityThumb(city, false);
    const ro = new ResizeObserver(snap);
    ro.observe(nav);
    void document.fonts?.ready.then(snap);
    return () => ro.disconnect();
  });

  function setFilters(next: FleetFilters) {
    filters = next;
    // a filter is no history step; the entry's state stays (an open vehicle's kbTabor)
    window.history.replaceState(
      window.history.state,
      "",
      urlWith((p) => filtersToParams(next, p)),
    );
    syncSearch();
  }

  const patchFilters = (patch: Partial<FleetFilters>) => setFilters({ ...filters, ...patch });

  /** the list the card was opened from, for its prev/next buttons (a deep link or a chart opens without one) */
  let order = $state.raw<readonly string[]>([]);
  const at = $derived(side ? order.indexOf(side) : -1);

  function openVehicle(s: string, from: readonly string[] = []) {
    if (!sheetEntry()) order = from;
    const url = urlWith((p) => p.set("tabor", s));
    if (sheetEntry()) window.history.replaceState({ kbTabor: true }, "", url);
    else window.history.pushState({ kbTabor: true }, "", url);
    syncSearch();
  }

  function closeVehicle() {
    if (sheetEntry()) window.history.back();
    else window.history.replaceState({}, "", urlWith((p) => p.delete("tabor")));
    syncSearch();
  }

  function setTab(t: Tab) {
    window.history.replaceState(
      window.history.state,
      "",
      urlWith((p) => (t === "statystyki" ? p.set("widok", "statystyki") : p.delete("widok"))),
    );
    syncSearch();
  }

  function pickLine(line: string) {
    setFilters({ ...DEFAULT_FILTERS, line });
    setTab("pojazdy");
    requestAnimationFrame(() => tabsEl?.scrollIntoView({ block: "start" }));
  }

  /** a KPI tile as a filter switch: a second click takes the filter off */
  function showInGallery(patch: Partial<FleetFilters>) {
    patchFilters(patch);
    if (tab !== "pojazdy") setTab("pojazdy");
  }

  const statusPick = (s: StatusFilter) => ({ on: filters.status === s, patch: { status: filters.status === s ? "all" : s } as Partial<FleetFilters> });

  const updatedAt = $derived(fleet.data ? localUpdatedAt(fleet.data) : 0);
  const age = $derived(updatedAt > 0 ? clockNow.current - updatedAt : null);
  const stale = $derived(age !== null && age > STALE_AFTER_SEC);
  const freshness = $derived(age === null ? "czekam na dane" : stale ? `dane sprzed ${Math.max(2, Math.round(age / 60))} min` : "");

  const seed = $derived(side ? fleet.data?.vehicles.find((v) => v.sideNumber === side) : undefined);

  // app/head.ts gives the page's general title (link previews); each city's view names its fleet
  $effect(() => {
    document.title =
      city === "bb"
        ? "Brygady i tabor MZK Bielsko-Biała | Unimaps"
        : city === "gzm"
          ? "Brygady i tabor Metropolii GZM | Unimaps"
          : `Brygady i tabor: ${brand.name} | Unimaps`;
  });

  let showTop = $state(false);
  $effect(() => {
    if (side !== null) return;
    showTop = false;
    const onScroll = () => (showTop = window.scrollY > 900);
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  });

  function onTabsKeyDown(e: KeyboardEvent) {
    const i = TABS.findIndex((t) => t.key === tab);
    let next = i;
    if (e.key === "ArrowRight") next = (i + 1) % TABS.length;
    else if (e.key === "ArrowLeft") next = (i - 1 + TABS.length) % TABS.length;
    else if (e.key === "Home") next = 0;
    else if (e.key === "End") next = TABS.length - 1;
    else return;
    e.preventDefault();
    setTab(TABS[next].key);
    document.getElementById(`tab-${TABS[next].key}`)?.focus();
  }
</script>

<svelte:window onpopstate={onPopState} />

{#snippet liveClock()}
  <div class="hidden shrink-0 pl-1 pr-2 text-right sm:block">
    <p class="text-[15px] font-semibold leading-tight text-text tabular-nums">{clockFromEpoch(clockNow.current, true)}</p>
    <p class="flex items-center justify-end gap-1.5 text-[11.5px] {stale ? 'text-late' : 'text-text-faint'}">
      {#if freshness}
        {freshness}
      {:else}
        <span aria-hidden="true" class="h-1.5 w-1.5 rounded-full bg-good"></span>
        dane aktualne
      {/if}
    </p>
  </div>
{/snippet}

{#snippet tile(
  label: string,
  value: string,
  note: string | Snippet,
  tone = "text-text",
  pick?: { on: boolean; patch: Partial<FleetFilters> },
)}
  {#snippet body()}
    <span class="flex items-center justify-between gap-2 text-[12.5px] text-text-mute">
      <span>{label}</span>
      {#if pick?.on}
        <span class="inline-flex items-center gap-0.5 rounded-full bg-primary/15 px-1.5 py-0.5 text-[10.5px] font-semibold text-primary">
          <Icon icon={CheckIcon} size={10} />filtr
        </span>
      {/if}
    </span>
    <span class="mt-0.5 block text-[24px] font-semibold leading-tight tracking-[-0.02em] tabular-nums {tone}">{value}</span>
    <span class="mt-0.5 block text-[12px] leading-snug text-text-faint">
      {#if typeof note === "string"}{note}{:else}{@render note()}{/if}
    </span>
  {/snippet}
  {#if pick}
    <button
      type="button"
      aria-pressed={pick.on}
      onclick={() => showInGallery(pick.patch)}
      class="{KPI_TILE} transition-colors {pick.on ? 'border-primary/50 bg-primary-dim' : 'border-hairline bg-surface hover:border-tint/15 hover:bg-surface-2'}"
    >
      {@render body()}
    </button>
  {:else}
    <div class="{KPI_TILE} border-hairline bg-surface">{@render body()}</div>
  {/if}
{/snippet}

{#snippet kpiStrip(stats: FleetStats, vehicles: FleetSummaryItem[])}
  {@const running = Math.max(0, stats.activeCount - stats.waitingCount)}
  {@const measured = stats.measuredCount > 0}
  {@const late = vehicles.filter(isLate)}
  {@const veryLate = late.filter((v) => (v.delaySec ?? 0) > VERY_LATE_SEC).length}
  {@const elecOn = filters.fuel === "electric"}
  <!-- the phone's catalogue starts at the search box (its status chips carry the counts); there the summary
       lives on the Statystyki tab -->
  <section aria-label="Dziś: {brand.name}" class="flex flex-col gap-2.5 {tab === 'pojazdy' ? 'hidden sm:flex' : ''}">
    <div class="{KPI_GRID} {KPI_SWIPE}">
      {@render tile(
        "W trasie",
        fmtInt(running),
        `z ${fleetOf(city, stats.totalFleet)}${stats.waitingCount > 0 ? `, ${stats.waitingCount} ${pluralPl(stats.waitingCount, "czeka", "czekają", "czeka")}` : ""}`,
        undefined,
        statusPick("active"),
      )}
      {@render tile(
        "Spóźnione",
        fmtInt(late.length),
        `ponad +3 min${veryLate > 0 ? `, ${fmtInt(veryLate)} ponad +10 min` : ""}`,
        late.length > 0 ? "text-late" : undefined,
        statusPick("late"),
      )}
      {@render tile(
        "Punktualność",
        measured ? `${stats.onTimePercentage}%` : "–",
        measured
          ? `od −1 do +3 min, ${stats.measuredCount} ${rail ? pluralPl(stats.measuredCount, "pociąg", "pociągi", "pociągów") : pluralPl(stats.measuredCount, "pojazd", "pojazdy", "pojazdów")}`
          : "brak pomiarów",
        !measured ? undefined : stats.onTimePercentage >= 80 ? "text-good" : "text-late",
      )}
      {@render tile(
        "Mediana opóźnienia",
        stats.medianDelaySec !== null ? fmtDelayMin(stats.medianDelaySec) : "–",
        measured ? `średnio ${fmtDelayMin(stats.averageDelaySec)}` : "brak pomiarów",
        stats.medianDelaySec !== null ? DELAY_TEXT[classifyDelay(stats.medianDelaySec)] : undefined,
      )}
    </div>
    <div class="flex flex-wrap items-center gap-x-5 gap-y-2 rounded-xl border border-hairline bg-surface/65 px-3.5 py-2 text-[12.5px] text-text-mute">
      <div class="flex items-baseline gap-1.5 tabular-nums">
        <span>Kursy dziś</span>
        <strong class="font-semibold text-text">{fmtInt(stats.coursesCompletedToday)}</strong>
        {#if stats.coursesCancelledToday > 0}
          <span class="text-danger">
            ({fmtInt(stats.coursesCancelledToday)} {pluralPl(stats.coursesCancelledToday, "przerwany", "przerwane", "przerwanych")})
          </span>
        {/if}
      </div>
      <div class="flex items-baseline gap-1.5 tabular-nums">
        <span>Km dziś</span>
        <strong class="font-semibold text-text">{fmtKm(stats.kmToday)}</strong>
        <span class="text-text-faint">
          · {fmtInt(stats.activeLines.length)} {pluralPl(stats.activeLines.length, "linia", "linie", "linii")}
        </span>
      </div>
      {#if stats.electricCount > 0 || stats.hybridCount > 0 || stats.hydrogenCount > 0}
        <button
          type="button"
          aria-pressed={elecOn}
          onclick={() => showInGallery({ fuel: elecOn ? "all" : "electric" })}
          class="relative inline-flex min-h-8 items-center gap-1.5 rounded-full border px-2.5 text-[12.5px] tabular-nums transition-colors after:absolute after:-inset-1 after:content-[''] {elecOn
            ? 'border-primary/50 bg-primary-dim text-text'
            : 'border-hairline bg-surface hover:border-tint/15 hover:text-text'}"
        >
          <span>{rail ? "EZT" : "Elektryczne"}</span>
          <strong class="font-semibold text-text">{fmtInt(stats.electricCount)}</strong>
          {#if stats.hybridCount > 0 || stats.hydrogenCount > 0}
            <span class="text-text-faint">
              ({[
                stats.hybridCount > 0 ? `${fmtInt(stats.hybridCount)} hyb.` : "",
                stats.hydrogenCount > 0 ? `${fmtInt(stats.hydrogenCount)} wod.` : "",
              ]
                .filter(Boolean)
                .join(", ")})
            </span>
          {/if}
        </button>
      {/if}
    </div>
  </section>
{/snippet}

{#snippet tabs()}
  <!-- svelte-ignore a11y_interactive_supports_focus -->
  <!-- roving tabindex: the focused tab inside takes the keys, the list itself is not a tab stop -->
  <div role="tablist" aria-label="Widok" onkeydown={onTabsKeyDown} class="mt-4 flex gap-1 border-b border-hairline sm:mt-5">
    {#each TABS as t (t.key)}
      {@const on = t.key === tab}
      <button
        id="tab-{t.key}"
        type="button"
        role="tab"
        aria-selected={on}
        aria-controls={on ? `panel-${t.key}` : undefined}
        tabindex={on ? 0 : -1}
        onclick={() => setTab(t.key)}
        class="-mb-px min-h-11 border-b-2 px-4 text-[14px] font-semibold transition-colors {on
          ? 'border-primary text-text'
          : 'border-transparent text-text-mute hover:text-text'}"
      >
        {t.label}
      </button>
    {/each}
  </div>
{/snippet}

{#snippet loadingBody()}
  <div aria-label="Ładowanie floty" role="status">
    <div class="{KPI_GRID} {tab === 'pojazdy' ? 'hidden sm:grid' : 'grid grid-cols-2'}">
      {#each [0, 1, 2, 3] as i (i)}
        <div class="skeleton h-[5.5rem] rounded-2xl"></div>
      {/each}
    </div>
    <div class="skeleton mt-2.5 h-10 w-full rounded-xl {tab === 'pojazdy' ? 'hidden sm:block' : ''}"></div>
    <div class="skeleton mt-4 h-11 w-56 rounded-lg sm:mt-5"></div>
    {#if tab === "statystyki"}
      <div class="skeleton mt-4 h-[250px] w-full rounded-2xl"></div>
      <div class="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-2">
        <div class="skeleton h-52 rounded-2xl"></div>
        <div class="skeleton h-52 rounded-2xl"></div>
      </div>
    {:else}
      <div class="skeleton mt-4 h-11 w-full max-w-[560px] rounded-xl"></div>
      <div class="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
        {#each [0, 1, 2, 3, 4, 5, 6, 7, 8, 9] as i (i)}
          <div class="skeleton h-40 rounded-2xl"></div>
        {/each}
      </div>
    {/if}
  </div>
{/snippet}

<div inert={inert} class="min-h-dvh bg-bg text-text">
  <header class="sticky top-0 z-30 border-b border-hairline bg-bg pt-[env(safe-area-inset-top)]">
    <div class="mx-auto flex min-h-14 w-full max-w-[1440px] flex-wrap items-center gap-x-2 gap-y-1.5 px-2 py-1.5 sm:h-16 sm:flex-nowrap sm:px-4 sm:py-0 lg:px-6">
      <a
        href="/"
        aria-label="Wróć do mapy"
        class="grid h-11 w-11 shrink-0 place-items-center rounded-full text-text-mute transition-colors hover:bg-tint/8 hover:text-text"
      >
        <Icon icon={CaretLeftIcon} />
      </a>
      <div class="min-w-0 flex-1">
        <h1 class="truncate text-[17px] font-bold leading-tight text-text">Brygady i tabor</h1>
        <p class="flex min-w-0 items-center gap-1.5 text-[12.5px] text-text-mute">
          <!-- a phone has no room for the clock: its time rides here -->
          <span aria-hidden="true" class="h-1.5 w-1.5 shrink-0 rounded-full sm:hidden {stale ? 'bg-late' : 'bg-good'}"></span>
          <span class="truncate sm:hidden">{`${brand.name} · ${freshness || clockFromEpoch(clockNow.current)}`}</span>
          <span class="hidden truncate sm:inline">{`${brand.name} · ${dayLabel} · katalog taboru`}</span>
        </p>
      </div>
      <nav
        bind:this={cityNavEl}
        aria-label="Miasto"
        class="relative flex w-full shrink-0 gap-0.5 overflow-x-auto rounded-full border border-hairline bg-surface p-0.5 [scrollbar-width:none] sm:w-auto sm:p-1"
      >
        {#if cityThumb}
          <!-- clip-path, not width: the fleet refetches in the same frames, a width would lay the nav out on each -->
          <span
            aria-hidden="true"
            class="pointer-events-none absolute inset-y-0.5 left-0 bg-surface-3 sm:inset-y-1 {cityThumbAnim
              ? 'transition-[clip-path] duration-250 ease-spring motion-reduce:transition-none'
              : ''}"
            style:width="{cityThumb.w}px"
            style:clip-path="inset(0 {cityThumb.r}px 0 {cityThumb.l}px round 999px)"
          ></span>
        {/if}
        {#each CITIES as c (c.key)}
          <a
            href={tab === "statystyki" ? `/brygady?city=${c.key}&widok=statystyki` : `/brygady?city=${c.key}`}
            data-city={c.key}
            aria-current={c.key === city ? "page" : undefined}
            onclick={(e) => selectCity(c.key, e)}
            class="tap relative z-10 grid min-h-10 flex-1 place-items-center whitespace-nowrap rounded-full px-3 text-[13px] font-semibold sm:min-h-9 sm:flex-initial sm:font-medium {c.key ===
            city
              ? 'text-text'
              : 'text-text-mute hover:text-text'}"
          >
            <span aria-hidden="true" class="sm:hidden">{c.short}</span>
            <span class="sr-only sm:not-sr-only">{c.name}</span>
          </a>
        {/each}
      </nav>
      <a
        href="/archiwum?city={city}"
        class="hidden min-h-10 shrink-0 items-center rounded-full px-3 text-[13px] font-medium text-primary hover:bg-primary-dim lg:inline-flex"
      >
        Archiwum
      </a>
      {@render liveClock()}
      <a
        href="https://buy.stripe.com/5kQbJ12MxaCXgYX4J53cc02"
        target="_blank"
        rel="noopener noreferrer"
        aria-label="Wesprzyj nas"
        title="Wesprzyj nas"
        class="hidden h-11 w-11 shrink-0 place-items-center rounded-full text-primary transition-colors hover:bg-tint/8 sm:grid"
      >
        <Icon icon={HeartIcon} weight="fill" />
      </a>
    </div>
  </header>
  <main class="mx-auto w-full max-w-[1440px] px-4 pb-[max(2.5rem,env(safe-area-inset-bottom))] pt-4 lg:px-8">
    {#key city}
      <div class="animate-fade">
        {#if fleet.data}
          {@const data = fleet.data}
          {#if fleet.error}
            <div
              role="status"
              class="mb-4 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border border-late/30 bg-late/8 px-4 py-2.5 text-[13px] text-text"
            >
              <Icon icon={WarningCircleIcon} size={15} class="shrink-0 text-late" />
              <span class="flex-1">
                Nie udało się odświeżyć danych.{data.stats.updatedAt > 0 ? ` Ostatnia aktualizacja o ${clockFromEpoch(data.stats.updatedAt)}.` : ""}
              </span>
              <button
                type="button"
                onclick={() => void fleet.mutate()}
                class="relative min-h-8 rounded-lg px-2 font-semibold text-primary hover:bg-primary-dim after:absolute after:-inset-1 after:content-['']"
              >
                Odśwież
              </button>
            </div>
          {/if}
          {@render kpiStrip(data.stats, data.vehicles)}
          <div bind:this={tabsEl} class="scroll-mt-[calc(env(safe-area-inset-top)+4.5rem)]">
            {@render tabs()}
          </div>
          {#key tab}
            <div role="tabpanel" id="panel-{tab}" aria-labelledby="tab-{tab}" tabindex="-1" data-focus-fallback class="mt-4 animate-fade outline-none">
              {#if tab === "pojazdy"}
                <FleetList vehicles={data.vehicles} {filters} onFiltersChange={patchFilters} onOpen={openVehicle} {city} />
              {:else}
                <FleetStatsView {data} onPickLine={pickLine} onOpenVehicle={openVehicle} {city} />
              {/if}
            </div>
          {/key}
        {:else if fleet.error && !fleet.isLoading}
          <div class="rounded-2xl border border-hairline bg-surface px-4 py-14 text-center">
            <p class="text-[15px] font-medium text-text">Nie udało się pobrać danych floty</p>
            <p class="mt-1 text-[13px] text-text-mute">Sprawdź połączenie. Strona spróbuje ponownie sama.</p>
            <button
              type="button"
              onclick={() => void fleet.mutate()}
              class="mt-4 min-h-10 rounded-full bg-brand px-5 text-[13px] font-semibold text-on-brand transition-colors hover:bg-brand-hi"
            >
              Spróbuj ponownie
            </button>
          </div>
        {:else}
          {@render loadingBody()}
        {/if}
      </div>
    {/key}
    {#if city !== "bb"}
      <footer class="mt-10 border-t border-hairline pt-4 text-[12px] leading-relaxed text-text-faint">
        Dane na żywo: {CITY[city].attribution}. Kursy, opóźnienia i kilometry zbieramy od rana, gdy
        {rail ? "pociąg" : "pojazd"} jest w trasie. {rail ? "Numery pociągów" : "Brygady"} i następny kurs pochodzą
        {brand.distSource}, kilometry z długości kursów w rozkładzie.
      </footer>
    {:else}
      <footer class="mt-10 border-t border-hairline pt-4 text-[12px] leading-relaxed text-text-faint">
        Dane na żywo z systemu MZK Bielsko-Biała. Kursy, opóźnienia i kilometry zbieramy od rana, gdy pojazd jest w trasie.
        MZK nie publikuje numerów brygad ani rozkładów pracy pojazdów, więc następny kurs jest tylko szacunkiem.
      </footer>
    {/if}
    <!-- the header's heart has no room on a phone -->
    <a href="https://buy.stripe.com/5kQbJ12MxaCXgYX4J53cc02" target="_blank" rel="noopener noreferrer" class="mt-3 inline-flex min-h-11 items-center gap-1.5 text-[13px] font-medium text-primary sm:hidden">
      <Icon icon={HeartIcon} weight="fill" />Wesprzyj nas
    </a>
  </main>
</div>
{#if side}
  <VehicleSheet
    {side}
    {city}
    {seed}
    onClose={closeVehicle}
    prev={at > 0 ? order[at - 1] : undefined}
    next={at >= 0 ? order[at + 1] : undefined}
    onStep={openVehicle}
  />
{/if}
{#if side === null && showTop}
  <button
    type="button"
    onclick={() => window.scrollTo({ top: 0 })}
    aria-label="Przewiń na górę"
    class="fixed bottom-[max(1rem,env(safe-area-inset-bottom))] right-4 z-20 grid h-12 w-12 animate-pop place-items-center rounded-full border border-hairline bg-surface-2 text-text shadow-[var(--shadow-float)] transition-colors hover:bg-surface-3"
  >
    <Icon icon={ArrowUpIcon} size={18} />
  </button>
{/if}
