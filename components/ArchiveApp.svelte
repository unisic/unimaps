<script module lang="ts">
  import type { ArchiveCity } from "@/lib/client/archive";
  import { ARCHIVE_CITIES, archiveBrand } from "./archiwum/common";

  /*
   * /archiwum: every past day of a fleet city (MZK Bielsko-Biała, Metropolia GZM, Rybnik, Koleje Śląskie) and, in a
   * limited mode (lines and courses only: no fleet numbers), of Komunikacja Beskidzka (`?city=kb`), from the server's
   * run archive. View state lives in the URL (`?city=`, `data=YYYY-MM-DD`, `widok=przeglad|wozy|przejazdy|mapa`,
   * `tabor=<side>` one vehicle's courses, `przewoznik=<name>` "co gdzie jechało", `linia=<line>` a KB line's courses,
   * `t=HH:MM` the replay time), written with the plain History API like /brygady.
   */
  const CITIES = ARCHIVE_CITIES.map((key) => ({ key, ...archiveBrand(key) }));

  function parseTime(v: string | null): number | null {
    const m = v ? /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(v) : null;
    if (!m) return null;
    const s = Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3] ?? 0);
    return s < 86400 ? s : null;
  }
  const fmtTime = (s: number) =>
    `${String(Math.floor(s / 3600)).padStart(2, "0")}:${String(Math.floor((s % 3600) / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
</script>

<script lang="ts">
  import Icon from "@/components/Icon.svelte";
  import { CaretLeftIcon, CaretRightIcon, HeartIcon } from "@/components/icon-paths";
  import { isDate, isLimitedCity, readArchiveCity, warsawToday } from "@/lib/client/archive";
  import { useArchiveDay, useArchiveDays, useArchiveVehicles } from "@/lib/client/archive.svelte";

  import { fmtLongDay, isTab, LIMITED_TABS, TABS, type ArchiveTab } from "./archiwum/common";
  import DayOverview from "./archiwum/DayOverview.svelte";
  import LineRuns from "./archiwum/LineRuns.svelte";
  import RunsView from "./archiwum/RunsView.svelte";
  import VehicleTable from "./archiwum/VehicleTable.svelte";

  let search = $state(location.search);
  const params = $derived(new URLSearchParams(search));
  const city = $derived(readArchiveCity(search));
  const brand = $derived(archiveBrand(city));
  /** KB: no fleet numbers, so no vehicle list; lines and courses only */
  const limited = $derived(isLimitedCity(city));
  const tabs = $derived(limited ? LIMITED_TABS : TABS);
  const today = warsawToday();
  const date = $derived(isDate(params.get("data")) ? params.get("data")! : today);
  const tab: ArchiveTab = $derived.by(() => {
    const w = params.get("widok");
    if (isTab(w) && tabs.some((t) => t.key === w)) return w;
    return params.get("tabor") || params.get("przewoznik") || params.get("linia") ? "przejazdy" : "przeglad";
  });
  const side = $derived(params.get("tabor")?.trim().slice(0, 40) || null);
  const op = $derived(params.get("przewoznik")?.trim().slice(0, 80) || null);
  const line = $derived(params.get("linia")?.trim().slice(0, 20) || null);
  /** the replay time in the URL now: a map opened again starts where the last one stopped */
  const replayTime = $derived(parseTime(params.get("t")));

  const days = useArchiveDays(() => city);
  const day = useArchiveDay(
    () => city,
    () => date,
  );
  const vehicles = useArchiveVehicles(
    () => city,
    () => date,
    () => tab !== "przeglad" && !limited,
  );
  let opPick = $state("");

  const dayList = $derived(days.data?.days ?? []);
  const entry = $derived(dayList.find((d) => d.date === date));
  const oldest = $derived(dayList.at(-1)?.date ?? date);
  const prevDay = $derived(dayList.find((d) => d.date < date)?.date ?? null);
  const nextDay = $derived([...dayList].reverse().find((d) => d.date > date)?.date ?? null);

  const syncSearch = () => (search = window.location.search);

  function go(mutate: (p: URLSearchParams) => void, push = true) {
    const u = new URL(window.location.href);
    mutate(u.searchParams);
    const url = `${u.pathname}${u.search}${u.hash}`;
    if (push) window.history.pushState({}, "", url);
    else window.history.replaceState(window.history.state, "", url);
    syncSearch();
  }

  function setCity(next: ArchiveCity, e: MouseEvent) {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
    e.preventDefault();
    if (next === city) return;
    go((p) => {
      p.set("city", next);
      p.delete("tabor");
      p.delete("przewoznik");
      p.delete("linia");
      p.delete("t");
    });
  }

  const setDate = (d: string) =>
    go((p) => {
      if (d === today) p.delete("data");
      else p.set("data", d);
      p.delete("t");
    });

  const setTab = (t: ArchiveTab) =>
    go(
      (p) => {
        // with a detail in the URL an absent `widok` reads as the courses view, so the overview is named
        if (t === "przeglad" && !p.has("tabor") && !p.has("przewoznik") && !p.has("linia")) p.delete("widok");
        else p.set("widok", t);
      },
      false,
    );

  function openVehicle(s: string | null) {
    go((p) => {
      p.set("widok", "przejazdy");
      p.delete("przewoznik");
      if (s) p.set("tabor", s);
      else p.delete("tabor");
    });
    window.scrollTo({ top: 0 });
  }

  function pickOperator(o: string | null) {
    go((p) => {
      p.set("widok", "przejazdy");
      p.delete("tabor");
      if (o) p.set("przewoznik", o);
      else p.delete("przewoznik");
    });
    window.scrollTo({ top: 0 });
  }

  function pickLine(l: string | null) {
    go((p) => {
      p.set("widok", "przejazdy");
      if (l) p.set("linia", l);
      else p.delete("linia");
    });
    window.scrollTo({ top: 0 });
  }

  const setReplayTime = (s: number) => go((p) => p.set("t", fmtTime(s)), false);

  function onTabsKeyDown(e: KeyboardEvent) {
    const i = tabs.findIndex((t) => t.key === tab);
    let next = i;
    if (e.key === "ArrowRight") next = (i + 1) % tabs.length;
    else if (e.key === "ArrowLeft") next = (i - 1 + tabs.length) % tabs.length;
    else if (e.key === "Home") next = 0;
    else if (e.key === "End") next = tabs.length - 1;
    else return;
    e.preventDefault();
    setTab(tabs[next].key);
    document.getElementById(`tab-${tabs[next].key}`)?.focus();
  }

  $effect(() => {
    document.title = `Archiwum przejazdów: ${brand.name}, ${date} | Unimaps`;
  });

  const notFound = $derived((day.error as { status?: number } | undefined)?.status === 404);
  const DAY_BTN =
    "grid h-10 w-10 shrink-0 place-items-center rounded-full border border-hairline bg-surface text-text-mute transition-colors hover:bg-surface-2 hover:text-text disabled:opacity-35 disabled:hover:bg-surface";
</script>

<svelte:window onpopstate={syncSearch} />

<div class="min-h-dvh bg-bg text-text">
  <header class="sticky top-0 z-[1000] border-b border-hairline bg-bg pt-[env(safe-area-inset-top)]">
    <div class="mx-auto flex min-h-14 w-full max-w-[1440px] flex-wrap items-center gap-x-2 gap-y-1.5 px-2 py-1.5 sm:px-4 lg:px-6 xl:h-16 xl:flex-nowrap xl:py-0">
      <a href="/" aria-label="Wróć do mapy" class="grid h-11 w-11 shrink-0 place-items-center rounded-full text-text-mute transition-colors hover:bg-tint/8 hover:text-text">
        <Icon icon={CaretLeftIcon} />
      </a>
      <div class="min-w-0 flex-1">
        <h1 class="truncate text-[17px] font-bold leading-tight text-text">Archiwum przejazdów</h1>
        <p class="truncate text-[12.5px] text-text-mute">{brand.name} · {fmtLongDay(date)}{date === today ? " (dziś)" : ""}</p>
      </div>
      <nav aria-label="Miasto" class="order-last flex w-full shrink-0 gap-0.5 overflow-x-auto rounded-full border border-hairline bg-surface p-0.5 [scrollbar-width:none] sm:p-1 xl:order-none xl:w-auto">
        {#each CITIES as c (c.key)}
          <a
            href="/archiwum?city={c.key}"
            aria-current={c.key === city ? "page" : undefined}
            onclick={(e) => setCity(c.key, e)}
            class="tap grid min-h-10 flex-1 place-items-center whitespace-nowrap rounded-full px-3 text-[13px] font-semibold transition-colors sm:min-h-9 sm:flex-initial sm:font-medium {c.key === city
              ? 'bg-surface-3 text-text'
              : 'text-text-mute hover:text-text'}"
          >
            <span aria-hidden="true" class="sm:hidden">{c.short}</span>
            <span class="sr-only sm:not-sr-only">{c.pill}</span>
          </a>
        {/each}
      </nav>
      <a
        href={city === "kb" ? "/" : `/brygady${city === "bb" ? "" : `?city=${city}`}`}
        class="hidden min-h-10 shrink-0 items-center rounded-full px-3 text-[13px] font-medium text-primary hover:bg-primary-dim lg:inline-flex"
      >
        Na żywo
      </a>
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
    <div class="flex flex-wrap items-center gap-2">
      <button type="button" class={DAY_BTN} aria-label="Poprzedni dzień" disabled={!prevDay} onclick={() => prevDay && setDate(prevDay)}>
        <Icon icon={CaretLeftIcon} size={16} />
      </button>
      <label class="flex min-h-10 items-center gap-2 rounded-full border border-hairline bg-surface px-3 text-[13.5px]">
        <span class="text-text-mute">Dzień</span>
        <input
          type="date"
          value={date}
          min={oldest}
          max={today}
          onchange={(e) => {
            const v = (e.currentTarget as HTMLInputElement).value;
            if (isDate(v) && v <= today) setDate(v);
          }}
          class="bg-transparent font-semibold text-text outline-none [color-scheme:dark]"
        />
      </label>
      <button type="button" class={DAY_BTN} aria-label="Następny dzień" disabled={!nextDay} onclick={() => nextDay && setDate(nextDay)}>
        <Icon icon={CaretRightIcon} size={16} />
      </button>
      {#if date !== today}
        <button type="button" class="min-h-10 rounded-full px-3 text-[13px] font-medium text-primary hover:bg-primary-dim" onclick={() => setDate(today)}>Dziś</button>
      {/if}
      {#if day.data && !day.data.complete}
        <span class="flex items-center gap-1.5 text-[12.5px] text-text-mute">
          <span aria-hidden="true" class="h-1.5 w-1.5 rounded-full bg-good"></span>dzień trwa, dane rosną
        </span>
      {/if}
      {#if dayList.length > 0}
        <span class="ml-auto text-[12px] text-text-faint">archiwum od {fmtLongDay(oldest)}</span>
      {/if}
    </div>

    <!-- svelte-ignore a11y_interactive_supports_focus -->
    <div role="tablist" aria-label="Widok" onkeydown={onTabsKeyDown} class="mt-4 flex gap-1 overflow-x-auto border-b border-hairline [scrollbar-width:none]">
      {#each tabs as t (t.key)}
        {@const on = t.key === tab}
        <button
          id="tab-{t.key}"
          type="button"
          role="tab"
          aria-selected={on}
          aria-controls={on ? `panel-${t.key}` : undefined}
          tabindex={on ? 0 : -1}
          onclick={() => setTab(t.key)}
          class="-mb-px min-h-11 shrink-0 border-b-2 px-4 text-[14px] font-semibold transition-colors {on ? 'border-primary text-text' : 'border-transparent text-text-mute hover:text-text'}"
        >
          {t.label}
        </button>
      {/each}
    </div>

    {#key `${city}|${date}|${tab}`}
      <div role="tabpanel" id="panel-{tab}" aria-labelledby="tab-{tab}" tabindex="-1" class="mt-4 animate-fade outline-none">
        {#if notFound}
          <div class="rounded-2xl border border-hairline bg-surface px-4 py-14 text-center">
            <p class="text-[15px] font-medium text-text">Brak archiwum dla tego dnia</p>
            <p class="mt-1 text-[13px] text-text-mute">Archiwum zbiera kursy od dnia uruchomienia. Wybierz inny dzień.</p>
          </div>
        {:else if tab === "przeglad"}
          {#if day.data}
            <DayOverview day={day.data} {city} onPickOperator={pickOperator} onPickLine={pickLine} />
          {:else if day.error && !day.isLoading}
            {@render failed(() => void day.mutate())}
          {:else}
            {@render loading()}
          {/if}
        {:else if tab === "wozy"}
          {#if vehicles.data}
            <VehicleTable vehicles={vehicles.data.vehicles} {city} bind:operator={opPick} onOpen={openVehicle} onPickOperator={pickOperator} />
          {:else if vehicles.error && !vehicles.isLoading}
            {@render failed(() => void vehicles.mutate())}
          {:else}
            {@render loading()}
          {/if}
        {:else if tab === "przejazdy" && limited}
          <LineRuns {city} {date} {line} lines={day.data?.lines} onPickLine={pickLine} />
        {:else if tab === "przejazdy"}
          <RunsView {city} {date} {side} {op} vehicles={vehicles.data?.vehicles} onOpen={openVehicle} onPickOperator={pickOperator} />
        {:else}
          {#await import("./archiwum/ReplayMap.svelte")}
            {@render loading()}
          {:then { default: ReplayMap }}
            <ReplayMap
              {city}
              {date}
              day={day.data}
              vehicles={vehicles.data?.vehicles}
              {limited}
              hasTracks={entry?.hasTracks ?? date === today}
              initialTime={replayTime}
              onTimeChange={setReplayTime}
              onOpenVehicle={openVehicle}
            />
          {/await}
        {/if}
      </div>
    {/key}

    <footer class="mt-10 border-t border-hairline pt-4 text-[12px] leading-relaxed text-text-faint">
      Archiwum buduje się z danych na żywo, które Unimaps zbiera przez cały dzień: {brand.attribution}.
      {#if limited}
        Komunikacja Beskidzka nie podaje numerów taborowych, więc archiwum KB pokazuje linie i kursy, bez wykazu wozów. Początek i koniec
        kursu to pierwsza i ostatnia pozycja na trasie, a plan to te chwile pomniejszone o zmierzone wtedy opóźnienie.
      {/if}
      Podsumowania dni{limited ? "" : ", wykazy wozów"} i przejazdy trzymamy na stałe, pozycje GPS do odtworzenia na mapie przez 90 dni.
      Opóźnienie kursu to ostatnie zmierzone przed jego końcem; odcinek punktualny to przejazd między przystankami z opóźnieniem od −1 do +3 min.
    </footer>
  </main>
</div>

{#snippet loading()}
  <div aria-label="Ładowanie archiwum" role="status" class="flex flex-col gap-4">
    <div class="grid grid-cols-2 gap-2.5 lg:grid-cols-4">
      {#each [0, 1, 2, 3, 4, 5, 6, 7] as i (i)}<div class="skeleton h-[5.5rem] rounded-2xl"></div>{/each}
    </div>
    <div class="skeleton h-[250px] w-full rounded-2xl"></div>
  </div>
{/snippet}

{#snippet failed(retry: () => void)}
  <div class="rounded-2xl border border-hairline bg-surface px-4 py-14 text-center">
    <p class="text-[15px] font-medium text-text">Nie udało się pobrać archiwum</p>
    <p class="mt-1 text-[13px] text-text-mute">Sprawdź połączenie i spróbuj ponownie.</p>
    <button type="button" onclick={retry} class="mt-4 min-h-10 rounded-full bg-brand px-5 text-[13px] font-semibold text-on-brand transition-colors hover:bg-brand-hi">
      Spróbuj ponownie
    </button>
  </div>
{/snippet}
