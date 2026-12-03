<script lang="ts">
  import { onMount } from "svelte";

  import Icon from "@/components/Icon.svelte";
  import { ArrowsClockwiseIcon, CaretDownIcon, CaretLeftIcon, CaretUpIcon } from "@/components/icon-paths";
  import IncidentList from "@/components/status/IncidentList.svelte";
  import UptimeStrip from "@/components/status/UptimeStrip.svelte";
  import ErrorState from "@/components/ui/ErrorState.svelte";
  import { fetchJSON } from "@/lib/client/api";
  import {
    LEVEL_FILL,
    LEVEL_WORD,
    addDays,
    causeText,
    daysFor,
    fmtDay,
    fmtDuration,
    fmtPct,
    fmtTime,
    fmtWhen,
    isDay,
    levelOf,
    uptimeOf,
    warsawDay,
  } from "@/lib/client/statusDays";
  import type { CityStatus, Incident, Level, StatusBody } from "@/lib/shared/status";

  // the server samples once a minute and answers an unchanged body with a 304 (its ETag)
  const REFRESH_MS = 60_000;
  const TIMEOUT_MS = 60_000;

  let data = $state.raw<StatusBody | null>(null);
  let failed = $state(false);
  let loading = false;
  /** a refresh the user asked for: only that one disables the button, a background one changes nothing on screen */
  let pressed = $state(false);
  let ctrl: AbortController | null = null;
  /** Date.now() of the last request */
  let tried = 0;
  let viewport = $state(window.innerWidth);
  const n = $derived(daysFor(viewport));
  let expanded = $state<Record<string, boolean>>({});

  async function load(): Promise<void> {
    if (loading) return;
    loading = true;
    tried = Date.now();
    const ac = new AbortController();
    ctrl = ac;
    try {
      const body = await fetchJSON<StatusBody>("/api/status", { signal: ac.signal, timeoutMs: TIMEOUT_MS });
      if (!Array.isArray(body?.cities)) throw new TypeError("not a status body");
      data = body;
      failed = false;
    } catch (err) {
      // only leaving the page aborts; a deadline (TimeoutError), an HTTP error or a lost network fails the refresh,
      // and the last body stays on screen
      if (!(err instanceof DOMException && err.name === "AbortError")) failed = true;
    } finally {
      if (ctrl === ac) ctrl = null;
      loading = false;
    }
  }

  onMount(() => {
    void load();
    // half a period: a tab back from hiding catches up at once, and the next tick does not ask again right after
    const due = () => !document.hidden && Date.now() - tried >= REFRESH_MS / 2;
    const timer = setInterval(() => {
      if (due()) void load();
    }, REFRESH_MS);
    const onVisible = () => {
      if (due()) void load();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
      ctrl?.abort();
    };
  });

  const LEVELS = Object.keys(LEVEL_WORD) as Level[];
  const WINDOWS = [
    ["h24", "24 godz."],
    ["d7", "7 dni"],
    ["d30", "30 dni"],
    ["d90", "90 dni"],
  ] as const;

  const from = $derived(data && isDay(data.days_from) ? data.days_from : null);
  const incidents = $derived(data?.incidents ?? []);
  // the aggregator reads as what it gives: a city's vehicle positions
  const sourceLabel = (name: string) => (name === "zbiorkom" ? "Pozycje pojazdów" : name);
  const sourceNames = $derived(
    new Map<string, string>(
      data?.cities.flatMap((c) => c.sources.map((s) => [s.id ?? "", sourceLabel(s.name)] as const)),
    ),
  );
  const cityNames = $derived(new Map<string, string>(data?.cities.map((c) => [c.city, c.name] as const)));
  const where = (i: Incident) =>
    [cityNames.get(i.city) ?? i.city, sourceNames.get(i.source)].filter(Boolean).join(", ");

  /** The uptime of the window the strip shows: the server's for 30 and 90 days; it has no 60-day window, so that one
   *  is summed from the bars shown, by the same rule. */
  function shownPct(c: CityStatus): number | null {
    if (n === 30) return c.uptime?.d30 ?? null;
    if (n === 90) return c.uptime?.d90 ?? null;
    return uptimeOf((c.days ?? []).slice(-n));
  }

  /** a day bar's incidents: those of the region (or the one source) that were open at some time that Warsaw day */
  function dayIncidents(day: string, city: string, source?: string): string[] {
    if (!data) return [];
    const at = data.checked_at;
    const hit = incidents.filter(
      (i) =>
        i.city === city &&
        (source == null || i.source === source) &&
        warsawDay(i.start) <= day &&
        day <= warsawDay(i.end ?? at),
    );
    const lines = hit.slice(0, 3).map((i) => {
      const why = causeText(i.cause);
      return source == null ? `${sourceNames.get(i.source) ?? "Źródło"}: ${why}` : why[0].toUpperCase() + why.slice(1);
    });
    if (hit.length > 3) lines.push(`i jeszcze ${hit.length - 3}`);
    return lines;
  }

  const bad = (c: CityStatus) => ["down", "degraded"].includes(levelOf(c.level));
  /** the regions with trouble, outages first */
  const affected = $derived(
    ["down", "degraded"].flatMap((l) => data?.cities.filter((c) => levelOf(c.level) === l) ?? []),
  );
  const worst = $derived.by((): Level => {
    const levels = data?.cities.map((c) => levelOf(c.level)) ?? [];
    if (affected.length) return levelOf(affected[0].level);
    return levels.length && levels.every((l) => l === "nodata") ? "nodata" : "up";
  });

  function affectedText(c: CityStatus, at: number): string {
    // the aggregator stays unnamed: a city's main source reads as the city's own data
    const names = c.sources.filter((s) => levelOf(s.level) === "down" && s.name !== "zbiorkom").map((s) => s.name);
    const inc = c.incident;
    const lasted = inc && (incidents.find((i) => i.id === inc.id)?.down_sec ?? at - inc.since);
    const since = inc ? ` od ${fmtWhen(inc.since, at)}, ${fmtDuration(lasted || 0)}` : "";
    return `${c.name}${names.length ? ` (${names.join(", ")})` : ""}${since}`;
  }
</script>

<svelte:window bind:innerWidth={viewport} />

<main class="min-h-dvh bg-bg px-4 pb-[max(4rem,env(safe-area-inset-bottom))] pt-[calc(env(safe-area-inset-top,0px)+1rem)] text-text">
  <div class="mx-auto max-w-[680px]">
    <header class="flex items-center justify-between gap-2">
      <a
        href="/"
        class="-ml-2 inline-flex min-h-11 items-center gap-1 rounded-full px-2.5 text-[13.5px] font-medium text-text-mute transition-colors hover:bg-tint/8 hover:text-text"
      >
        <Icon icon={CaretLeftIcon} size={16} />
        Wróć do mapy
      </a>
      <button
        type="button"
        onclick={() => {
          pressed = true;
          void load().finally(() => (pressed = false));
        }}
        disabled={pressed}
        class="inline-flex min-h-10 items-center gap-1.5 rounded-full border border-hairline bg-surface px-3.5 text-[13px] font-medium text-text-mute transition-colors hover:bg-surface-2 hover:text-text disabled:opacity-50"
      >
        <Icon icon={ArrowsClockwiseIcon} size={14} />
        Odśwież
      </button>
    </header>
    <h1 class="mt-3 text-[24px] font-semibold tracking-tight">Status danych na żywo</h1>
    <p class="mt-2 text-[14.5px] leading-relaxed text-text-mute">
      Czy pozycje pojazdów docierają teraz od przewoźników. Brak pojazdów w nocy jest normalny.
    </p>

    {#if data}
      {@const at = data.checked_at}
      <div class="mt-6">
        <div class="flex items-start gap-2.5">
          <span class="mt-[7px] size-2.5 shrink-0 rounded-full {LEVEL_FILL[worst]}" aria-hidden="true"></span>
          <div class="min-w-0 text-[14.5px] leading-6" role="status" aria-live="polite">
            {#each affected as c (c.city)}
              <p class="[overflow-wrap:anywhere]">
                <span class="font-medium text-danger">{LEVEL_WORD[levelOf(c.level)]}:</span>
                {affectedText(c, at)}
              </p>
            {:else}
              {#if worst === "nodata"}
                <p class="font-medium text-text-mute">Brak danych o stanie źródeł</p>
              {:else}
                <p class="font-medium text-good">
                  {data.cities.some((c) => levelOf(c.level) === "nodata") ? "Brak awarii" : "Wszystkie źródła działają"}
                </p>
              {/if}
            {/each}
          </div>
        </div>
        <p class="mt-1 pl-5 text-[13px] leading-5 tabular-nums text-text-mute">
          Sprawdzono o {fmtTime(at)}<span aria-live="polite"
            >{#if failed}, <span class="text-danger">odświeżenie nie powiodło się</span>{/if}</span
          >
        </p>
      </div>

      <ul class="mt-6 divide-y divide-hairline border-y border-hairline">
        {#each data.cities as c (c.city)}
          {@const level = levelOf(c.level)}
          {@const open = !!expanded[c.city]}
          <li class="py-4">
            <div class="flex items-start justify-between gap-3">
              <div class="min-w-0">
                <a
                  href={c.city === "bb" ? "/" : `/?city=${c.city}`}
                  class="text-[15px] font-medium leading-6 [overflow-wrap:anywhere] hover:underline">{c.name}</a
                >
                <p class="text-[13px] leading-5 {bad(c) ? 'text-danger' : 'text-text-mute'}">
                  {LEVEL_WORD[level].toLowerCase()}
                </p>
              </div>
              <p class="shrink-0 text-[13px] leading-6 tabular-nums text-text-mute">
                {n} dni: <span class="font-medium text-text">{fmtPct(shownPct(c))}</span>
              </p>
            </div>
            {#if from && c.days?.length}
              <div class="mt-3">
                <UptimeStrip
                  days={c.days}
                  {n}
                  {from}
                  label="{c.name}, ostatnie {n} dni"
                  extra={(day) => dayIncidents(day, c.city)}
                />
              </div>
              <div class="mt-1 flex justify-between text-[12px] leading-4.5 text-text-faint" aria-hidden="true">
                <span>{fmtDay(addDays(from, c.days.length - Math.min(n, c.days.length)))}</span>
                <span>dziś</span>
              </div>
            {/if}
            <button
              type="button"
              aria-expanded={open}
              aria-controls="details-{c.city}"
              onclick={() => (expanded[c.city] = !open)}
              class="-ml-3 mt-1 inline-flex min-h-10 items-center gap-1 rounded-full px-3 text-[13px] font-medium text-text-mute transition-colors hover:bg-tint/8 hover:text-text"
            >
              Szczegóły
              <Icon icon={open ? CaretUpIcon : CaretDownIcon} size={12} />
            </button>
            {#if open}
              <div id="details-{c.city}" class="mt-2">
                <dl class="grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-4">
                  {#each WINDOWS as [key, name] (key)}
                    {@const pct = c.uptime?.[key] ?? null}
                    {@const down = c.downtime?.[key] ?? 0}
                    <div>
                      <dt class="text-[12px] text-text-faint">{name}</dt>
                      <dd class="text-[15px] font-medium tabular-nums">{fmtPct(pct)}</dd>
                      {#if pct != null}
                        <dd class="text-[12px] text-text-mute">{down > 0 ? `awaria ${fmtDuration(down)}` : "bez awarii"}</dd>
                      {/if}
                    </div>
                  {/each}
                </dl>
                <ul class="mt-3 divide-y divide-hairline">
                  {#each c.sources as s (s.name)}
                    {@const sl = levelOf(s.level)}
                    <li class="py-3">
                      <div class="flex items-start justify-between gap-3">
                        <div class="min-w-0">
                          <p class="text-[14px] font-medium leading-5 [overflow-wrap:anywhere]">{sourceLabel(s.name)}</p>
                          <p class="text-[13px] leading-5 {sl === 'down' ? 'text-danger' : 'text-text-mute'}">
                            {sl === "down" ? causeText(s.cause) : LEVEL_WORD[sl].toLowerCase()}
                          </p>
                        </div>
                        <p class="shrink-0 text-[13px] leading-5 tabular-nums text-text-mute">
                          30 dni: <span class="text-text">{fmtPct(s.uptime?.d30)}</span>
                        </p>
                      </div>
                      {#if from && s.days?.length}
                        <div class="mt-2">
                          <UptimeStrip
                            thin
                            days={s.days}
                            {n}
                            {from}
                            label="{c.name}, {sourceLabel(s.name)}, ostatnie {n} dni"
                            extra={(day) => dayIncidents(day, c.city, s.id)}
                          />
                        </div>
                      {/if}
                    </li>
                  {/each}
                </ul>
              </div>
            {/if}
          </li>
        {/each}
      </ul>

      <div class="mt-4">
        <ul class="flex flex-wrap gap-x-4 gap-y-2 text-[12px] text-text-mute" aria-label="Legenda">
          {#each LEVELS as l (l)}
            <li class="flex items-center gap-1.5">
              <span class="h-3 w-1.5 rounded-[1px] {LEVEL_FILL[l]}" aria-hidden="true"></span>
              {LEVEL_WORD[l]}
            </li>
          {/each}
        </ul>
        <p class="mt-2 text-[12px] leading-relaxed text-text-faint">
          Dostępność liczy tylko czas kursowania, z którego mamy pomiary: noce bez kursów i przerwy w pomiarach się nie
          liczą.
        </p>
      </div>

      <IncidentList {incidents} checkedAt={at} {where} />
    {:else if failed}
      <div class="mt-6"><ErrorState onRetry={load} message="Nie udało się sprawdzić statusu." /></div>
    {:else}
      <div class="mt-6" role="status" aria-label="Ładowanie statusu">
        <div class="flex h-6 items-center gap-2.5">
          <span class="skeleton size-2.5 shrink-0 rounded-full"></span>
          <div class="skeleton h-4 w-52 rounded"></div>
        </div>
        <div class="mt-1 flex h-5 items-center pl-5"><div class="skeleton h-3 w-32 rounded"></div></div>
        <div class="mt-6 divide-y divide-hairline border-y border-hairline">
          {#each [0, 1, 2, 3] as i (i)}
            <div class="py-4">
              <div class="flex h-11 items-start justify-between gap-3">
                <div class="space-y-2 pt-1">
                  <div class="skeleton h-4 w-40 rounded"></div>
                  <div class="skeleton h-3 w-16 rounded"></div>
                </div>
                <div class="skeleton mt-1 h-4 w-24 rounded"></div>
              </div>
              <div class="mt-3 h-8 pb-1 sm:h-9"><div class="skeleton h-full rounded-[3px]"></div></div>
              <div class="mt-1 h-4.5"></div>
              <div class="mt-1 h-10"></div>
            </div>
          {/each}
        </div>
      </div>
    {/if}
  </div>
</main>
