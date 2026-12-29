<script lang="ts">
  /* "Ulubione" (phone): the saved places, the favourite stops with their next departures, the watched vehicles.
     A full page over the map, under the bottom nav. */
  import { onMount, untrack } from "svelte";
  import Icon from "@/components/Icon.svelte";
  import {
    BellIcon,
    BriefcaseIcon,
    BusIcon,
    HouseIcon,
    MagnifyingGlassIcon,
    MapPinIcon,
    RssSimpleIcon,
    StarIcon,
  } from "@/components/icon-paths";
  import { fleetWatches, setFleetWatch } from "@/lib/client/alerts";
  import { fetchJSON, isWarming } from "@/lib/client/api";
  import { CITY, cityOfId, getPageCity, GZM_LOADING } from "@/lib/client/city";
  import { eachLimited, nextDepartures } from "@/lib/client/favDepartures";
  import { favorites, toggleFavorite } from "@/lib/client/favorites";
  import { delayClass, displayStopName, operatorColor, withoutRequestTail } from "@/lib/client/format";
  import { placesOf, type Place, type PlaceSlot } from "@/lib/client/places";
  import { stopLabelIn } from "@/lib/client/regionStops";
  import type { DepartureRow, DeparturesResponse, Stop, Vehicle } from "@/lib/client/types";
  import { indexVehicles } from "@/lib/client/vehicleIndex";
  import { agencyStyle, sideAgency } from "@/lib/shared/cities";
  import { etaLabel } from "@/lib/shared/departures";
  import { gzmStopKey } from "@/lib/shared/gzm-stop-key";

  let {
    stops,
    vehicles,
    onClose,
    onSearch,
    onSelectStop,
    onPlan,
    onOpenVehicleCard,
  }: {
    /** every stop the page knows (its own and the rail stations): favourites and places resolve through it */
    stops: readonly Stop[];
    /** the live fleet: a row's ETA from its bus, as on the stop sheet */
    vehicles?: readonly Vehicle[];
    onClose: () => void;
    /** after onClose: the page's search takes focus */
    onSearch: () => void;
    onSelectStop: (s: Stop) => void;
    onPlan: (slot: PlaceSlot) => void;
    onOpenVehicleCard: (side: string) => void;
  } = $props();

  const MAX_BOARDS = 8;
  const IN_FLIGHT = 3;
  const REFRESH_MS = 30_000;
  const SEC = "px-[18px] pt-[18px] pb-2 text-[14.5px] font-[650]";
  const SLOTS = [
    { slot: "home", name: "Dom", icon: HouseIcon },
    { slot: "work", name: "Praca", icon: BriefcaseIcon },
  ] as const;

  const city = getPageCity();
  const places = placesOf(city);

  const wanted = $derived.by(() => {
    const p = places.current;
    const set = new Set(favorites.favs);
    for (const pl of [p.home, p.work]) if (pl && "designator" in pl) set.add(pl.designator);
    return set;
  });
  const byDesig = $derived.by(() => {
    const m = new Map<string, Stop>();
    for (const s of stops)
      for (const id of [s.designator, ...(s.aliases ?? [])]) if (wanted.has(id) && !m.has(id)) m.set(id, s);
    return m;
  });
  const favStops = $derived(
    favorites.favs
      .map((d) => byDesig.get(d))
      .filter((s): s is Stop => !!s)
      .slice(0, MAX_BOARDS),
  );
  const boardKey = $derived(favStops.map((s) => s.designator).join("\n"));
  const vix = $derived(indexVehicles(vehicles));

  function placeSub(p: Place): string {
    if (!("designator" in p)) return p.label;
    const s = byDesig.get(p.designator);
    return displayStopName(s ? stopLabelIn(s.name, city) : (p.name ?? ""));
  }

  /** the card's title and post: a zbiorkom pole's number is the tail of its name, a BB stop's is its symbol */
  function stopHead(s: Stop): { name: string; post: string } {
    const raw = s.onRequest ? withoutRequestTail(s.name) : s.name;
    if (s.operator !== "GZM" || s.rail) return { name: displayStopName(raw), post: s.symbol ?? "" };
    const key = gzmStopKey(raw);
    return { name: displayStopName(key), post: raw.slice(key.length).trim() };
  }

  /* one clock for the countdowns and the watch list, on the server's clock like the stop sheet */
  let skew = 0;
  let nowMs = $state(Date.now());
  const nowTs = $derived(nowMs / 1000 + skew);

  /* departures of the first MAX_BOARDS favourites; an error keeps the last rows */
  let boards = $state.raw<Record<string, { rows: DepartureRow[] | null; err: string | null }>>({});
  $effect(() => {
    const list = boardKey ? boardKey.split("\n") : [];
    untrack(() => {
      boards = Object.fromEntries(Object.entries(boards).filter(([d]) => list.includes(d)));
    });
    if (!list.length) return;
    const ctrl = new AbortController();
    let busy = false;
    let last = 0;
    const load = async (d: string): Promise<void> => {
      try {
        const res = await fetchJSON<DeparturesResponse>(`/api/stop/${encodeURIComponent(d)}/departures`, {
          cache: "no-store",
          signal: ctrl.signal,
        });
        if (ctrl.signal.aborted) return;
        if (typeof res.server_ts === "number") skew = res.server_ts - Date.now() / 1000;
        boards = { ...boards, [d]: { rows: res.rows ?? [], err: null } };
      } catch (err) {
        if (ctrl.signal.aborted) return;
        const rows = boards[d]?.rows ?? null;
        const text =
          cityOfId(d) !== "bb" && isWarming(err)
            ? GZM_LOADING
            : rows
              ? "Nie udało się odświeżyć odjazdów."
              : "Nie udało się pobrać odjazdów.";
        boards = { ...boards, [d]: { rows, err: text } };
      }
    };
    const refresh = async (): Promise<void> => {
      if (busy || document.hidden) return;
      busy = true;
      last = Date.now();
      await eachLimited(list, IN_FLIGHT, load, ctrl.signal);
      busy = false;
    };
    const due = () => {
      if (Date.now() - last >= REFRESH_MS) void refresh();
    };
    untrack(() => void refresh());
    const id = setInterval(due, 5000);
    document.addEventListener("visibilitychange", due);
    return () => {
      ctrl.abort();
      clearInterval(id);
      document.removeEventListener("visibilitychange", due);
    };
  });

  /* "Obserwowane pojazdy": localStorage is not reactive, so the list is re-read on the clock and after each change */
  let watchRev = $state(0);
  const watched = $derived.by(() => {
    void nowMs;
    void watchRev;
    return [...fleetWatches(city)];
  });
  let watchErr = $state<string | null>(null);

  async function unwatch(side: string) {
    watchErr = null;
    await setFleetWatch(side, false, city);
    watchRev++;
    if (fleetWatches(city).has(side)) watchErr = side;
  }

  const sideColor = (side: string): string =>
    agencyStyle(city, sideAgency(city, side))?.color ?? CITY[city].color ?? "var(--color-mzk)";

  let heading: HTMLHeadingElement | undefined = $state();

  onMount(() => {
    const restore = document.activeElement as HTMLElement | null;
    heading?.focus({ preventScroll: true });
    const tick = () => {
      if (!document.hidden) nowMs = Date.now();
    };
    const id = setInterval(tick, 5000);
    document.addEventListener("visibilitychange", tick);
    return () => {
      clearInterval(id);
      document.removeEventListener("visibilitychange", tick);
      if (document.activeElement && document.activeElement !== document.body) return;
      if (restore?.isConnected && restore !== document.body) restore.focus?.({ preventScroll: true });
    };
  });

  function onKey(e: KeyboardEvent) {
    if (e.key !== "Escape" || e.defaultPrevented) return;
    e.preventDefault();
    onClose();
  }
</script>

<svelte:window onkeydown={onKey} />

<section
  aria-labelledby="fav-title"
  class="fixed inset-0 z-[1003] overflow-y-auto overscroll-contain bg-bg pb-[calc(96px+env(safe-area-inset-bottom,0px))] text-text"
>
  <header class="flex items-center pb-2 pl-[18px] pr-2 pt-[calc(44px+env(safe-area-inset-top,0px))]">
    <h1
      id="fav-title"
      bind:this={heading}
      tabindex="-1"
      class="flex-1 text-[30px] font-bold leading-10 tracking-[-0.03em] outline-none"
    >
      Ulubione
    </h1>
    <button
      type="button"
      class="tap grid size-10 shrink-0 place-items-center rounded-full text-[20px]"
      aria-label="Szukaj"
      onclick={() => {
        onClose();
        onSearch();
      }}
    >
      <Icon icon={MagnifyingGlassIcon} />
    </button>
  </header>

  <h2 class={SEC}>Miejsca</h2>
  <div class="flex gap-2 px-3">
    {#each SLOTS as p (p.slot)}
      {@const place = places.current[p.slot]}
      <button
        type="button"
        class="tap flex h-[92px] w-[98px] shrink-0 flex-col justify-between rounded-[20px] p-3 text-left {place
          ? 'bg-surface-2'
          : 'ring-[1.5px] ring-hairline ring-inset'}"
        onclick={() => onPlan(p.slot)}
      >
        <span
          class="grid size-[34px] place-items-center rounded-xl text-[18px] {place
            ? 'bg-primary-dim text-primary'
            : 'bg-surface-2 text-text-mute'}"
        >
          <Icon icon={place ? p.icon : MapPinIcon} weight="fill" />
        </span>
        <span class="block min-w-0">
          <span class="block text-[14.5px] font-[620]">{p.name}</span>
          <span class="block truncate text-[12px] text-text-mute">{place ? placeSub(place) : "Dodaj"}</span>
        </span>
      </button>
    {/each}
  </div>

  <h2 class={SEC}>Przystanki</h2>
  {#if favStops.length}
    <ul class="grouped mx-3">
      {#each favStops as s (s.designator)}
        {@const head = stopHead(s)}
        {@const board = boards[s.designator]}
        <li class="relative">
          <button
            type="button"
            class="tap-row block w-full rounded-[inherit] px-[14px] pb-2.5 pt-3 text-left"
            onclick={() => onSelectStop(s)}
          >
            <span class="flex items-center gap-2">
              <span class="min-w-0 flex-1 truncate text-[15px] font-[620]">{head.name}</span>
              {#if head.post}<span class="shrink-0 text-[12.5px] text-text-mute">{head.post}</span>{/if}
              <span class="size-5 shrink-0"></span>
            </span>
            {#if board?.rows}
              {#each nextDepartures(board.rows, vix, nowTs) as d (d.key)}
                {@const line = d.row.line_name || d.row.symbol || "?"}
                {@const dest = d.row.direction || d.veh?.headsign}
                {@const est = d.timing.estimated && !d.timing.canceled}
                <span class="mt-2 flex items-center gap-2.5 text-[13.5px]">
                  <span
                    class="flex h-[26px] min-w-[34px] shrink-0 items-center justify-center whitespace-nowrap rounded-[7px] px-1.5 text-[12.5px] font-semibold tabular-nums tracking-tight text-white"
                    style:background={operatorColor(d.row.operator, line, cityOfId(s.designator), d.row.agency)}
                    >{line}</span
                  >
                  <span class="min-w-0 flex-1 truncate">{dest ? displayStopName(dest) : `Linia ${line}`}</span>
                  <span
                    class="flex shrink-0 items-center gap-[3px] font-[650] tabular-nums {d.timing.canceled
                      ? 'text-text-faint line-through'
                      : est
                        ? delayClass(d.timing.delaySec ?? 0)
                        : 'text-text'}"
                  >
                    {#if est}<Icon icon={RssSimpleIcon} size={12} class="shrink-0" /><span class="sr-only"
                        >na żywo,
                      </span>{/if}
                    {etaLabel(d.timing, nowTs, d.row.time ?? "")}
                  </span>
                </span>
              {:else}
                <span class="mt-2 block text-[13.5px] text-text-mute">Brak odjazdów</span>
              {/each}
            {:else if !board?.err}
              <span class="sr-only">Wczytywanie odjazdów</span>
              {#each [0, 1] as i (i)}
                <span class="mt-2 flex items-center gap-2.5" aria-hidden="true">
                  <span class="skeleton h-[26px] w-[34px] shrink-0 rounded-[7px]"></span>
                  <span class="skeleton h-3 flex-1"></span>
                  <span class="skeleton h-3 w-10 shrink-0"></span>
                </span>
              {/each}
            {/if}
            {#if board?.err}<span class="mt-1.5 block text-[12px] text-late">{board.err}</span>{/if}
          </button>
          <button
            type="button"
            class="tap absolute right-1 top-[3px] grid size-10 place-items-center rounded-full text-[20px] text-primary"
            aria-label="Usuń z ulubionych"
            onclick={() => toggleFavorite(s.designator)}
          >
            <Icon icon={StarIcon} weight="fill" />
          </button>
        </li>
      {/each}
    </ul>
  {:else}
    <p class="px-[18px] text-[13.5px] text-text-mute">Dotknij gwiazdki przy przystanku, aby go tu dodać.</p>
  {/if}

  {#if watched.length}
    <h2 class={SEC}>Obserwowane pojazdy</h2>
    <ul class="grouped mx-3">
      {#each watched as side (side)}
        <li class="flex items-center gap-3 pr-[14px]">
          <button
            type="button"
            class="tap-row flex min-w-0 flex-1 items-center gap-3 rounded-[inherit] py-3 pl-[14px] text-left"
            onclick={() => onOpenVehicleCard(side)}
          >
            <span
              class="grid size-10 shrink-0 place-items-center rounded-xl text-[20px] text-white"
              style:background={sideColor(side)}
            >
              <Icon icon={BusIcon} weight="fill" />
            </span>
            <span class="min-w-0 flex-1">
              <span class="block truncate text-[14.5px] font-semibold">#{side.slice(side.lastIndexOf("_") + 1)}</span>
              <span class="block text-[12.5px] {watchErr === side ? 'text-late' : 'text-text-mute'}" aria-live="polite"
                >{watchErr === side
                  ? "Nie udało się anulować powiadomienia. Sprawdź połączenie i spróbuj ponownie."
                  : "Powiadomię, gdy wyjedzie"}</span
              >
            </span>
          </button>
          <button
            type="button"
            class="tap grid size-10 shrink-0 place-items-center rounded-full text-[20px] text-primary"
            aria-label="Przestań obserwować"
            onclick={() => unwatch(side)}
          >
            <Icon icon={BellIcon} weight="fill" />
          </button>
        </li>
      {/each}
    </ul>
  {/if}
</section>
