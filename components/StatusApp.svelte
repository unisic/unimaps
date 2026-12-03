<script lang="ts">
  import { onMount } from "svelte";

  import { fmtInt, pluralPl } from "@/components/brygady/common";
  import { useEpochNow } from "@/components/brygady/hooks.svelte";
  import Icon from "@/components/Icon.svelte";
  import { ArrowsClockwiseIcon, CaretLeftIcon } from "@/components/icon-paths";
  import ErrorState from "@/components/ui/ErrorState.svelte";
  import type { SourceState, SourceStatus, StatusBody } from "@/lib/shared/status";
  import { fetchJSON } from "@/lib/client/api";

  // the server sweeps at most every 2 min, a faster poll would only re-read its memo
  const REFRESH_MS = 120_000;
  const TIMEOUT_MS = 60_000;

  let data = $state.raw<StatusBody | null>(null);
  let failed = $state(false);
  let loading = $state(false);
  let ctrl: AbortController | null = null;
  const nowEpoch = useEpochNow(30_000);

  async function load(): Promise<void> {
    if (loading) return;
    loading = true;
    const ac = new AbortController();
    ctrl = ac;
    const timeout = setTimeout(() => ac.abort(new DOMException("Timeout", "TimeoutError")), TIMEOUT_MS);
    try {
      data = await fetchJSON<StatusBody>("/api/status", { signal: ac.signal, cache: "no-store", timeoutMs: TIMEOUT_MS });
      failed = false;
    } catch (err) {
      // a failed refresh keeps the list on screen: the timestamp shows how old it is
      const isTimeout = ac.signal.reason instanceof DOMException && ac.signal.reason.name === "TimeoutError";
      if (isTimeout || !(err instanceof DOMException && err.name === "AbortError")) failed = true;
    } finally {
      clearTimeout(timeout);
      if (ctrl === ac) ctrl = null;
      loading = false;
    }
  }

  onMount(() => {
    void load();
    const timer = setInterval(() => {
      if (!document.hidden) void load();
    }, REFRESH_MS);
    const onVisible = () => {
      if (document.hidden) return;
      if ((!data && failed) || (data && Date.now() / 1000 - data.checked_at > REFRESH_MS / 1000)) void load();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
      ctrl?.abort();
    };
  });

  const DOT: Record<SourceState, string> = { ok: "bg-good", empty: "bg-text-faint", down: "bg-danger" };
  const LABEL: Record<SourceState, string> = { ok: "działa", empty: "brak pojazdów", down: "nie odpowiada" };

  /** the worst source decides the city's dot */
  const cityState = (sources: SourceStatus[]): SourceState =>
    sources.some((s) => s.state === "down") ? "down" : sources.some((s) => s.state === "ok") ? "ok" : "empty";

  function ago(sec: number): string {
    const s = Math.max(0, Math.round(sec));
    if (s < 90) return `${s} s temu`;
    if (s < 3600) return `${Math.round(s / 60)} min temu`;
    return `${Math.floor(s / 3600)} godz. temu`;
  }

  /* the server's reason codes a rider can read; others ("HTTP 503", "timeout") stay as they are */
  const REASON: Record<string, string> = {
    "upstream offline": "przewoźnik zgłasza awarię",
    "no vehicles in service hours": "brak pojazdów w godzinach kursowania",
    "poller stalled": "nasz serwer nie pobiera danych",
  };
  const BLAME = { upstream: "po stronie źródła danych", ours: "po naszej stronie" } as const;

  const elapsedSinceCheck = $derived(data ? Math.max(0, nowEpoch.current - data.checked_at) : 0);

  function detail(s: SourceStatus): string {
    if (s.state === "down") {
      const why = s.error ? (REASON[s.error] ?? s.error) : "";
      return [why, s.blame ? BLAME[s.blame] : ""].filter(Boolean).join(", ");
    }
    const parts = s.state === "ok" ? [`${fmtInt(s.vehicles)} ${pluralPl(s.vehicles, "pojazd", "pojazdy", "pojazdów")}`] : [];
    if (s.age != null) parts.push(ago(s.age + elapsedSinceCheck));
    return parts.join(", ");
  }

  const checked = $derived(
    data
      ? new Date(data.checked_at * 1000).toLocaleTimeString("pl-PL", {
          hour: "2-digit",
          minute: "2-digit",
          timeZone: "Europe/Warsaw",
        })
      : "",
  );
  const downCount = $derived(data ? data.cities.filter((c) => cityState(c.sources) === "down").length : 0);
</script>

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
        onclick={() => void load()}
        disabled={loading}
        class="inline-flex min-h-10 items-center gap-1.5 rounded-full border border-hairline bg-surface px-3.5 text-[13px] font-medium text-text-mute transition-colors hover:bg-surface-2 hover:text-text disabled:opacity-50"
      >
        <Icon icon={ArrowsClockwiseIcon} size={14} class={loading ? "animate-spin" : ""} />
        Odśwież
      </button>
    </header>
    <h1 class="mt-3 text-[24px] font-semibold tracking-tight">Status danych na żywo</h1>
    <p class="mt-2 text-[14.5px] leading-relaxed text-text-mute">
      Czy pozycje pojazdów docierają teraz od przewoźników. Brak pojazdów w nocy jest normalny.
    </p>

    {#if data}
      <div class="mt-6 flex flex-wrap items-center justify-between gap-2 text-[13px] text-text-mute" aria-live="polite">
        <p class="flex items-center gap-2">
          <span class="h-2 w-2 shrink-0 rounded-full {downCount > 0 ? 'bg-danger' : 'bg-good'}" aria-hidden="true"></span>
          {#if downCount > 0}
            <span class="font-medium text-danger">
              {downCount} {pluralPl(downCount, "miasto nie odpowiada", "miasta nie odpowiadają", "miast nie odpowiada")}
            </span>
          {:else}
            <span class="font-medium text-good">Wszystkie miasta działają</span>
          {/if}
        </p>
        <p class="tabular-nums">
          Sprawdzono o {checked}{#if failed}, <span class="text-danger">odświeżenie nie powiodło się</span>{/if}
        </p>
      </div>
      <ul class="mt-3 divide-y divide-hairline border-y border-hairline">
        {#each data.cities as c (c.city)}
          {@const state = cityState(c.sources)}
          <li class="flex items-start gap-3 py-3">
            <span class="mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full {DOT[state]}" aria-hidden="true"></span>
            <div class="min-w-0 flex-1">
              <a href={c.city === "bb" ? "/" : `/?city=${c.city}`} class="text-[15px] font-medium hover:underline">{c.name}</a>
              <span class="sr-only">: {LABEL[state]}</span>
              {#each c.sources as s (s.name)}
                {@const d = detail(s)}
                <p class="text-[13px] text-text-mute first-letter:uppercase">
                  <!-- the aggregator stays unnamed: a city's main source reads as the city's own data -->
                  {#if s.name !== "zbiorkom"}{`${s.name}: `}{/if}<span class={s.state === "down" ? "text-danger" : ""}>{LABEL[s.state]}</span>{#if d}, {d}{/if}
                </p>
              {/each}
            </div>
          </li>
        {/each}
      </ul>
    {:else if failed}
      <div class="mt-6"><ErrorState onRetry={load} message="Nie udało się sprawdzić statusu." /></div>
    {:else}
      <div class="mt-6 divide-y divide-hairline border-y border-hairline" role="status" aria-label="Ładowanie statusu">
        {#each [0, 1, 2, 3, 4, 5] as i (i)}
          <div class="flex items-start gap-3 py-3.5">
            <span class="skeleton mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full"></span>
            <div class="min-w-0 flex-1 space-y-2">
              <div class="skeleton h-4 w-36 rounded"></div>
              <div class="skeleton h-3 w-52 rounded"></div>
            </div>
          </div>
        {/each}
      </div>
    {/if}
  </div>
</main>
