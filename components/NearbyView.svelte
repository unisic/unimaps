<script lang="ts">
  import { untrack } from "svelte";

  import BottomSheet from "@/components/BottomSheet.svelte";
  import type { GeoStatus } from "@/components/hooks.svelte";
  import Icon from "@/components/Icon.svelte";
  import { CaretRightIcon, XIcon } from "@/components/icon-paths";
  import EmptyState from "@/components/ui/EmptyState.svelte";
  import ErrorState from "@/components/ui/ErrorState.svelte";
  import IconButton from "@/components/ui/IconButton.svelte";
  import LineBadge from "@/components/ui/LineBadge.svelte";
  import LiveMark from "@/components/ui/LiveMark.svelte";
  import SkeletonRows from "@/components/ui/SkeletonRows.svelte";
  import { fetchJSON, isWarming } from "@/lib/client/api";
  import { cityOfId, GZM_LOADING } from "@/lib/client/city";
  import { delayClass, displayStopName } from "@/lib/client/format";
  import { formatDistance, formatWalk, nearestStops } from "@/lib/client/geo";
  import { createLivePoll } from "@/lib/client/live-poll";
  import type { DepartureRow, DeparturesResponse, Stop, Vehicle } from "@/lib/client/types";
  import { indexVehicles, rowVehicle } from "@/lib/client/vehicleIndex";
  import { etaLabel, resolveTiming, sortBoard, uniqueKeys } from "@/lib/shared/departures";

  /** The few stops closest to the user with their next departures, one tap from the full stop sheet.
   *  Mounted only while open, like StopView. */
  let {
    desktop,
    stops,
    pos,
    geoStatus,
    place,
    vehicles,
    onSelectStop,
    onShowLive,
    onClose,
  }: {
    desktop: boolean;
    stops: Stop[];
    /** null until the first fix (opened from the palette before locating) */
    pos: { lat: number; lon: number } | null;
    geoStatus: GeoStatus;
    /** an address from search instead of the user's position: `pos` is its point */
    place?: { name: string; detail: string } | null;
    vehicles?: Vehicle[];
    onSelectStop: (s: Stop) => void;
    /** a departure row: its course, as StopView's board rows (no exec id = the timetabled trip) */
    onShowLive: (execId: string, tripId: string | number | null, stop: Stop) => void;
    onClose: () => void;
  } = $props();

  const NEAR_STOPS = 3;
  const ROWS_PER_STOP = 3;
  const MAX_NEAR_M = 25_000;

  /** designator -> its live rows, or null when that one board failed */
  type Boards = Map<string, DepartureRow[] | null>;

  const near = $derived(pos ? nearestStops(stops, pos, NEAR_STOPS, MAX_NEAR_M) : []);
  /* the poll restarts only when the SET of nearby stops changes, not on every GPS fix */
  const key = $derived(
    near
      .map((n) => n.s.designator)
      .sort()
      .join("\n"),
  );
  let boards = $state.raw<Boards | null>(null);
  /* "warming": the server is still loading the GZM data (503); the poll keeps retrying */
  let err = $state<false | "error" | "warming">(false);
  let attempt = $state(0);
  let nowTs = $state(Date.now() / 1000);

  $effect(() => {
    const k = key;
    void attempt;
    boards = null;
    err = false;
    if (!k) return;
    return untrack(() => {
      const designators = k.split("\n");
      let skew = 0;
      let have = false;
      const poll = createLivePoll<Boards>({
        load: async (signal) => {
          const res = await Promise.allSettled(
            designators.map((d) =>
              fetchJSON<DeparturesResponse>(`/api/stop/${encodeURIComponent(d)}/departures`, { cache: "no-store", signal }),
            ),
          );
          const out: Boards = new Map();
          res.forEach((r, i) => {
            out.set(designators[i], r.status === "fulfilled" ? (r.value.rows ?? []) : null);
            if (r.status === "fulfilled" && typeof r.value.server_ts === "number") {
              skew = r.value.server_ts - Date.now() / 1000;
            }
          });
          // every leg failed: a poll failure (backoff), not three "brak danych"
          if (res.every((r) => r.status === "rejected")) throw (res[0] as PromiseRejectedResult).reason;
          return out;
        },
        onOk: (b) => {
          have = true;
          boards = b;
          err = false;
          nowTs = Date.now() / 1000 + skew;
        },
        onFail: (e) => {
          if (!have) err = cityOfId(designators[0]) !== "bb" && isWarming(e) ? "warming" : "error";
        },
        isVisible: () => !document.hidden,
      });
      poll.start();
      const kick = () => poll.kick();
      document.addEventListener("visibilitychange", kick);
      window.addEventListener("pageshow", kick);
      window.addEventListener("focus", kick);
      window.addEventListener("online", kick);
      const id = setInterval(() => {
        nowTs = Date.now() / 1000 + skew;
        poll.tick();
      }, 5000);
      return () => {
        poll.stop();
        clearInterval(id);
        document.removeEventListener("visibilitychange", kick);
        window.removeEventListener("pageshow", kick);
        window.removeEventListener("focus", kick);
        window.removeEventListener("online", kick);
      };
    });
  });

  const vix = $derived(indexVehicles(vehicles));

  function itemsOf(s: Stop) {
    const rows = boards?.get(s.designator);
    const items =
      rows == null
        ? []
        : sortBoard(
            rows.map((row) => ({ row, timing: resolveTiming(row, rowVehicle(row, vix)) })),
            nowTs,
          ).slice(0, ROWS_PER_STOP);
    return { rows, items, keys: uniqueKeys(items.map((it) => it.row)) };
  }
</script>

<BottomSheet {desktop} {onClose} ariaLabel="Odjazdy w pobliżu">
  {#snippet header()}
    <header class="px-4 pb-3 pt-2 md:pt-4">
      <div class="flex items-center gap-2">
        <div class="min-w-0 flex-1">
          <h2 class="truncate text-[22px] font-semibold leading-tight tracking-tight text-text">
            {place ? place.name : "W pobliżu"}
          </h2>
          <p class="mt-0.5 truncate text-[12px] text-text-faint">
            {place?.detail ? `${place.detail} · najbliższe przystanki` : "Najbliższe przystanki i odjazdy"}
          </p>
        </div>
        <span class="flex *:bg-surface-2 *:text-[20px] *:text-text">
          <IconButton label="Zamknij panel W pobliżu" onClick={onClose} grouped>
            <Icon icon={XIcon} />
          </IconButton>
        </span>
      </div>
    </header>
  {/snippet}

  <div
    class="kb-scroll h-full overflow-y-auto pb-4"
    style:padding-bottom="calc(env(safe-area-inset-bottom, 0px) + 1.25rem)"
  >
    {#if !pos}
      <EmptyState
        text={geoStatus === "locating"
          ? "Ustalam lokalizację…"
          : geoStatus === "idle"
            ? "Lokalizacja wyłączona."
            : "Brak dostępu do lokalizacji. Włącz ją w ustawieniach przeglądarki."}
      />
    {:else if stops.length === 0}
      <SkeletonRows count={3} />
    {:else if near.length === 0}
      <EmptyState text="Brak przystanków w promieniu 25 km od tego miejsca." />
    {:else if err && !boards}
      <ErrorState
        message={err === "warming" ? GZM_LOADING : undefined}
        onRetry={() => {
          err = false;
          attempt += 1;
        }}
      />
    {:else}
      {#each near as { s, dist } (s.id)}
        {@const { rows, items, keys } = itemsOf(s)}
        <ul class="grouped mx-3 mb-4">
          <li>
            <button
              type="button"
              onclick={() => onSelectStop(s)}
              class="tap-row flex min-h-12 w-full items-center gap-2 rounded-[inherit] px-3 py-2.5 text-left hover:bg-tint/5 active:bg-tint/8"
            >
              <!-- one line: a long name takes the walk time's room first, never the distance's -->
              <p class="min-w-0 flex-auto truncate text-[15px] font-semibold tracking-tight text-text">
                {displayStopName(s.name)}{#if s.symbol}<span class="ml-1.5 font-normal text-text-faint">{s.symbol}</span>{/if}
              </p>
              <span class="shrink-0 text-[12.5px] tabular-nums text-text-faint">{formatDistance(dist)}</span>
              <span class="min-w-0 shrink-[1000] truncate text-[12.5px] tabular-nums text-text-faint">{formatWalk(dist)}</span>
              <Icon icon={CaretRightIcon} class="shrink-0 text-text-faint" />
            </button>
          </li>
          {#if rows === undefined}
            <li><SkeletonRows count={3} /></li>
          {:else if rows === null}
            <li><p class="px-3 py-3 text-[12.5px] text-text-faint">Brak danych z tego przystanku</p></li>
          {:else if items.length === 0}
            <li><p class="px-3 py-3 text-[12.5px] text-text-faint">Brak odjazdów w najbliższym czasie</p></li>
          {:else}
            {#each items as { row, timing }, i (keys[i])}
              {@const line = row.line_name || row.symbol || "?"}
              {@const veh = rowVehicle(row, vix)}
              {@const dest = row.direction || veh?.headsign}
              {@const est = timing.estimated && !timing.canceled}
              {@const exec = row.trip_execution_id || veh?.id || ""}
              <li>
                <button
                  type="button"
                  onclick={() => (exec || row.trip_id ? onShowLive(exec, row.trip_id ?? null, s) : onSelectStop(s))}
                  class="tap-row flex w-full items-center gap-3 rounded-[inherit] px-3 py-2.5 text-left hover:bg-tint/5 active:bg-tint/8"
                >
                  <LineBadge {line} operator={row.operator} city={cityOfId(s.id)} agency={row.agency} big />
                  <p class="min-w-0 flex-1 truncate text-[15px] font-medium text-text">
                    {dest ? displayStopName(dest) : `Linia ${line}`}
                  </p>
                  <p
                    class="flex shrink-0 items-center gap-1 text-[16px] font-semibold tabular-nums tracking-tight {timing.canceled
                      ? 'text-text-faint line-through'
                      : est
                        ? delayClass(timing.delaySec)
                        : 'text-text'}"
                  >
                    {#if est}<LiveMark />{/if}{etaLabel(timing, nowTs, row.time ?? "")}
                  </p>
                </button>
              </li>
            {/each}
          {/if}
        </ul>
      {/each}
    {/if}
  </div>
</BottomSheet>
