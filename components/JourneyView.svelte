<script module lang="ts">
  import { CHIP_OFF, CHIP_ON } from "@/components/ui";
  import type { ConnectionItinerary, ConnectionLeg, ConnectionLegStop, WalkSpot } from "@/lib/client/types";

  const TAB = "tap inline-flex h-10 shrink-0 items-center gap-2 text-[13px] font-medium";
  /* at 40 px the chip's 16 px corners leave flat sides: the tab's off state is a full pill */
  const TAB_OFF = CHIP_OFF.replace(/\brounded-\S+/, "rounded-[20px]");
  const tabTone = (on: boolean) => (on ? CHIP_ON : TAB_OFF);

  /** a timeline row, a card of the .grouped list; the columns (time, rail, text) line up with TripView's */
  const ROW = "flex w-full items-stretch gap-3 rounded-[inherit] text-left transition-colors enabled:hover:bg-tint/5 enabled:active:bg-tint/8";
  const TIME = "w-12 shrink-0 self-center pl-1 text-right tabular-nums";

  /** one half of the rail: a ride in its line colour, the dotted walk, the wait at one stop, or nothing */
  type Seg = { color: string } | "walk" | "wait" | null;
  /** a stop on the rail (big = where you board or alight) */
  type RailNode = { color: string; big: boolean };
  type RailArgs = { top: Seg; bottom: Seg; node?: RailNode };

  /** the walk's dots; the map draws the same ones with a dashArray */
  const WALK_DOTS =
    "background-image: radial-gradient(circle, var(--color-text-mute) 1.5px, transparent 2px); background-size: 6px 7px; background-repeat: repeat-y; background-position: center top";

  /** what joins leg `i` to the one before it, or to the walk at that end of the journey */
  const joinOf = ({ legs, accessWalkMins, egressWalkMins }: ConnectionItinerary, i: number): Seg => {
    if (i <= 0) return accessWalkMins ? "walk" : null;
    if (i >= legs.length) return egressWalkMins ? "walk" : null;
    return (legs[i].walkMins ?? 0) > 0 ? "walk" : "wait";
  };

  /** a walk's end as a stop of the timeline; without one (an older answer) the row just cannot be tapped */
  const spotStop = (s: WalkSpot | undefined, name: string): ConnectionLegStop => ({
    stopId: s?.stopId ?? "",
    stopName: name,
    arrivalTime: "",
    departureTime: "",
    lat: s?.lat,
    lon: s?.lon,
  });
</script>

<script lang="ts">
  import type { Snippet } from "svelte";

  import BottomSheet from "@/components/BottomSheet.svelte";
  import JourneySummary from "@/components/connections/JourneySummary.svelte";
  import Icon from "@/components/Icon.svelte";
  import {
    ArrowRightIcon,
    ArrowsLeftRightIcon,
    CaretDownIcon,
    CaretLeftIcon,
    DropIcon,
    LeafIcon,
    LightningIcon,
    PersonSimpleWalkIcon,
    SnowflakeIcon,
    WheelchairIcon,
    XIcon,
    type IconDef,
  } from "@/components/icon-paths";
  import IconButton from "@/components/ui/IconButton.svelte";
  import LineBadge from "@/components/ui/LineBadge.svelte";
  import ModeIcon from "@/components/ui/ModeIcon.svelte";
  import { CITY, getPageCity, inRegion } from "@/lib/client/city";
  import { legCity, legMode } from "@/lib/client/journey";
  import { useNow } from "@/components/hooks.svelte";
  import { addMinutesToHHMM, delayClass, displayStopName, MODE_LABEL, przystanekPlural, todayISO } from "@/lib/client/format";
  import { agencyStyle } from "@/lib/shared/cities";
  import { delayMinutes } from "@/lib/shared/departures";
  import type { JourneyView as JourneyViewState, Vehicle, VehicleFeatures } from "@/lib/client/types";
  import { formatDistance } from "@/lib/client/geo";
  import { indexVehicles, legBus, legVehicle } from "@/lib/client/vehicleIndex";

  let {
    journey,
    desktop,
    onClose,
    onBackToSearch,
    onSelectLeg,
    onFocusStop,
    vehicles,
  }: {
    journey: JourneyViewState;
    desktop: boolean;
    onClose: () => void;
    onBackToSearch: () => void;
    onSelectLeg: (legIdx: number | null) => void;
    onFocusStop: (lat: number, lon: number) => void;
    /** the live fleet: each leg's bus, its delay and features */
    vehicles: readonly Vehicle[];
  } = $props();

  /** the bus's features shown as tags under its leg */
  const FEATURES: [keyof VehicleFeatures, string, IconDef][] = [
    ["airCondition", "Klimatyzacja", SnowflakeIcon],
    ["lowFloor", "Niskopodłogowy", WheelchairIcon],
    ["electric", "Elektryczny", LightningIcon],
    ["hydrogen", "Wodorowy", DropIcon],
    ["hybrid", "Hybrydowy", LeafIcon],
  ];

  let expandedLegs = $state<Record<number, boolean>>({});
  const vix = $derived(indexVehicles(vehicles));
  /** a merged city's organiser of the leg (rybnik: KM Rybnik, MZK Jastrzębie-Zdrój, BKM Żory, a gmina) */
  const legAgency = (leg: ConnectionLeg): string | undefined => agencyStyle(legCity(leg), leg.agency)?.name;

  const itinerary = $derived(journey.itinerary);
  const legs = $derived(itinerary.legs);
  const city = getPageCity();
  const region = inRegion(city);
  const fromTitle = $derived((itinerary.accessWalkMins ? itinerary.accessFrom?.name : legs[0]?.fromStopName) || "Początek");
  const toTitle = $derived((itinerary.egressTo ? itinerary.egressTo.name : legs[legs.length - 1]?.toStopName) || "Cel");
  const selectedLegIdx = $derived(journey.selectedLegIdx);
  /* each leg's bus delay now, else the one the search boarded it with (s, null = no live data) */
  /* legs seen on their own trip: the bus has started (or done) them, so the brigade's previous-trip fallback is over */
  const served = new Set<number>();
  const ridden = $derived(
    legs.map((l, i) => {
      const v = legVehicle(l, itinerary.date, vix);
      if (v) served.add(i);
      return v;
    }),
  );
  const delays = $derived(legs.map((l, i) => ridden[i]?.delay ?? l.delaySec ?? null));
  /* the bus on the leg's trip, else the one still finishing the brigade's previous trip */
  const buses = $derived(legs.map((l, i) => ridden[i] ?? (served.has(i) ? null : legBus(l, itinerary.date, vix))));
  const clock = useNow();

  let head: HTMLElement | undefined = $state();
  /* Escape steps back to the results, as the back arrow does. <svelte:window> attaches before the BottomSheet child's
     own listener, so this runs first and claims the key; the planner, a document listener, sees it before both */
  function onKey(e: KeyboardEvent) {
    if (e.key !== "Escape" || e.defaultPrevented || head?.closest("[inert]")) return;
    e.preventDefault();
    onBackToSearch();
  }
  /* the other legs' text all in the faint token, which holds 4.5:1 where opacity did not; line colours stay */
  const dimmed = (...legIdx: number[]) =>
    selectedLegIdx !== null && !legIdx.includes(selectedLegIdx)
      ? "[--color-text:var(--color-text-faint)] [--color-text-mute:var(--color-text-faint)]"
      : "";

</script>

<!-- 1 px past the card's edge, so two halves bridge the grouped list's 2 px gap -->
{#snippet half(seg: Seg, bottom: boolean)}
  {#if seg}
    {@const at = `absolute left-1/2 h-[calc(50%+1px)] -translate-x-1/2 ${bottom ? "-bottom-px" : "-top-px"}`}
    {#if seg === "walk"}
      <span class="w-1.5 {at}" style={WALK_DOTS}></span>
    {:else if seg === "wait"}
      <span class="w-0.5 bg-tint/12 {at}"></span>
    {:else}
      <span class="w-1.5 {at}" style:background={seg.color}></span>
    {/if}
  {/if}
{/snippet}

<!-- the rail column; `node` is a stop on it -->
{#snippet rail(top: Seg, bottom: Seg, node: RailNode | undefined, inner: Snippet | undefined)}
  <span class="relative w-6 shrink-0 self-stretch" aria-hidden="true">
    {@render half(top, false)}
    {@render half(bottom, true)}
    {#if node}
      <span
        class="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 rounded-full {node.big
          ? 'h-2.5 w-2.5'
          : 'h-1.5 w-1.5'}"
        style:background="var(--color-surface)"
        style:box-shadow={`0 0 0 ${node.big ? 3 : 2}px ${node.color}`}
      ></span>
    {/if}
    {@render inner?.()}
  </span>
{/snippet}

{#snippet stopRow(
  st: ConnectionLegStop | undefined,
  name: string,
  time: string,
  r: RailArgs,
  major: boolean,
  delay: number | null = null,
)}
  <button
    type="button"
    disabled={st?.lat == null || st.lon == null}
    onclick={() => st?.lat != null && st.lon != null && onFocusStop(st.lat, st.lon)}
    class={ROW}
  >
    <!-- the plan struck through above the live time when the bus runs off it, as in TripView -->
    <span class="{TIME} {major ? 'text-[13px] font-semibold text-text' : 'text-[12px] text-text-faint'}">
      {#if delay != null && Math.abs(delay) > 60}
        <s class="block text-[11px] font-normal leading-tight text-text-faint">{time}</s>
        <span class="block {delayClass(delay)}">{addMinutesToHHMM(time, delayMinutes(delay))}</span>
      {:else}
        {time}
      {/if}
    </span>
    {@render rail(r.top, r.bottom, r.node, undefined)}
    <span
      class="min-w-0 flex-1 self-center truncate pr-2 {major
        ? 'py-3 text-[13.5px] font-medium text-text'
        : 'py-2 text-[12.5px] text-text-mute'}"
    >
      {displayStopName(name)}
    </span>
  </button>
{/snippet}

<!-- a walk on dots; `title` over what it is for -->
{#snippet walkRow(title: string, note: string, icon: IconDef, tone: string, seg: Seg, fade: string)}
  {#snippet bubble()}
    <span class="absolute left-1/2 top-1/2 grid h-6 w-6 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full bg-surface-2 text-[13px] {tone}">
      <Icon {icon} />
    </span>
  {/snippet}
  <li class={fade}>
    <div class="flex items-stretch gap-3">
      <span class="w-12 shrink-0"></span>
      {@render rail(seg, seg, undefined, bubble)}
      <span class="min-w-0 flex-1 self-center py-3.5 text-[12px] text-text-mute">
        <span class="block text-[13px] font-medium text-text">{title}</span>
        <span class="block tabular-nums">{note}</span>
      </span>
    </div>
  </li>
{/snippet}

<!-- where the journey starts or ends on foot -->
{#snippet endRow(name: string, spot: WalkSpot | undefined, time: string, r: RailArgs, delay: number | null, fade: string)}
  <li class={fade}>{@render stopRow(spotStop(spot, name), name, time, r, true, delay)}</li>
{/snippet}

<svelte:window onkeydown={onKey} />

<BottomSheet {desktop} {onClose} ariaLabel={`Trasa połączenia ${fromTitle} do ${toTitle}`} initialSnap="half">
  {#snippet header()}
    <header bind:this={head} class="px-4 pb-3 pt-2 md:pt-4">
      <div class="flex items-center gap-2">
        <IconButton onClick={onBackToSearch} label="Wróć do wyników wyszukiwania">
          <Icon icon={CaretLeftIcon} />
        </IconButton>
        <h2 class="flex min-w-0 flex-1 items-center gap-1.5 pl-0.5 text-[16px] font-semibold leading-tight tracking-tight text-text">
          <span class="truncate">{displayStopName(fromTitle)}</span>
          <Icon icon={ArrowRightIcon} size="0.88em" class="shrink-0" />
          <span class="sr-only">do</span>
          <span class="truncate">{displayStopName(toTitle)}</span>
        </h2>
        <IconButton onClick={onClose} label="Zamknij widok trasy">
          <Icon icon={XIcon} />
        </IconButton>
      </div>
      <div class="mt-2">
        <JourneySummary
          it={itinerary}
          {delays}
          now={clock.current}
          live={itinerary.date === todayISO()}
          dayLabel={itinerary.dayLabel}
          strip={legs.length <= 1}
        />
      </div>

      {#if legs.length > 1}
        <div
          class="-mx-4 mt-3 flex items-center gap-1.5 overflow-x-auto px-4 [scrollbar-width:none]"
          style:touch-action="pan-x"
        >
          <button
            type="button"
            onclick={() => onSelectLeg(null)}
            aria-pressed={selectedLegIdx === null}
            class="{TAB} px-3.5 {tabTone(selectedLegIdx === null)}"
          >
            Cała trasa
          </button>
          {#each legs as leg, lIdx (lIdx)}
            <button
              type="button"
              onclick={() => onSelectLeg(lIdx)}
              aria-pressed={selectedLegIdx === lIdx}
              aria-label={`Odcinek ${lIdx + 1}: linia ${leg.line}, ${leg.durationMins} min`}
              class="{TAB} pl-1 pr-3 {tabTone(selectedLegIdx === lIdx)}"
            >
              <LineBadge line={leg.line} operator={leg.operator} city={legCity(leg)} agency={leg.agency} />
              <span class="tabular-nums">{leg.durationMins} min</span>
            </button>
          {/each}
        </div>
      {/if}
    </header>
  {/snippet}

  <div class="kb-scroll h-full overflow-y-auto">
    <ol class="grouped px-4 pt-1" style:padding-bottom="calc(env(safe-area-inset-bottom, 0px) + 1.25rem)">
      {#if itinerary.accessWalkMins}
        {@const node = { color: legs.length ? journey.legs[0].lineColor : "var(--color-primary)", big: true }}
        {@const fade = legs.length ? dimmed(0) : ""}
        {@const mins = `${itinerary.accessWalkMins} min pieszo`}
        {@render endRow(fromTitle, itinerary.accessFrom, itinerary.departureTime, { top: null, bottom: "walk", node }, delays[0] ?? null, fade)}
        {@render walkRow(mins, legs.length ? "Dojście na przystanek" : formatDistance(itinerary.walkMetres ?? 0), PersonSimpleWalkIcon, "text-text", "walk", fade)}
        {#if !legs.length}
          {@render endRow(toTitle, itinerary.egressTo, itinerary.arrivalTime, { top: "walk", bottom: null, node }, null, "")}
        {/if}
      {/if}
      {#each legs as leg, lIdx (lIdx)}
        {@const ride = { color: journey.legs[lIdx].lineColor }}
        {@const node = { color: ride.color, big: true }}
        {@const join = joinOf(itinerary, lIdx)}
        {@const stops = leg.stops ?? []}
        {@const mids = stops.slice(1, -1)}
        {@const open = !!expandedLegs[lIdx]}
        {@const fade = dimmed(lIdx)}
        {@const walk = leg.walkMins ?? 0}
        {@const prev = legs[lIdx - 1]}
        {@const gap = prev ? Math.max(1, Math.round((leg.departureSecs - prev.arrivalSecs) / 60)) : 0}

        <!-- transfer: the walk on dots, a wait at one stop on a thin line -->
        {#if prev}
          {@render walkRow(
            walk ? `${walk} min pieszo` : `Przesiadka ${gap} min`,
            walk ? `Przesiadka ${gap} min` : "Ten sam przystanek",
            walk ? PersonSimpleWalkIcon : ArrowsLeftRightIcon,
            walk ? "text-text" : "text-late",
            join,
            dimmed(lIdx - 1, lIdx),
          )}
        {/if}

        <li class={fade}>
          {@render stopRow(stops[0], leg.fromStopName, leg.departureTime, { top: join, bottom: ride, node }, true, delays[lIdx])}
        </li>

        <li class={fade}>
          <button
            type="button"
            disabled={!mids.length}
            onclick={() => (expandedLegs[lIdx] = !expandedLegs[lIdx])}
            aria-expanded={mids.length ? open : undefined}
            class={ROW}
          >
            <span class="w-12 shrink-0"></span>
            {@render rail(ride, ride, undefined, undefined)}
            <span class="min-w-0 flex-1 self-center py-2.5 pr-2">
              <span class="flex min-w-0 items-center gap-2">
                <LineBadge line={leg.line} operator={leg.operator} city={legCity(leg)} agency={leg.agency} />
                <span class="truncate text-[13px] font-medium text-text">{displayStopName(leg.headsign)}</span>
              </span>
              <span class="mt-1 flex min-w-0 items-center gap-1 text-[12px] text-text-mute">
                {#if region}
                  {@const mode = legMode(leg)}
                  <span class="shrink-0 text-[13px]" aria-hidden="true"><ModeIcon {mode} /></span>
                  <span class="sr-only">{MODE_LABEL[mode]}</span>
                  {#if legCity(leg) !== city}
                    <span class="truncate">{CITY[legCity(leg)].name} ·</span>
                  {/if}
                {/if}
                {#if legAgency(leg)}<span class="truncate">{legAgency(leg)} ·</span>{/if}
                <span class="shrink-0 tabular-nums">{leg.durationMins} min</span>
                {#if mids.length > 0}
                  <span class="shrink-0">
                    · {mids.length} {przystanekPlural(mids.length)} po drodze
                  </span>
                  <Icon
                    icon={CaretDownIcon}
                    class={`shrink-0 text-[12px] text-text-faint transition-transform duration-200 ${open ? "rotate-180" : ""}`}
                  />
                {/if}
              </span>
            </span>
          </button>
        </li>

        {#if buses[lIdx]}
          {@const bus = buses[lIdx]!}
          {@const ident = [bus.side_number && `#${bus.side_number}`, bus.model].filter(Boolean).join(" · ")}
          {@const feats = FEATURES.filter(([k]) => bus.features?.[k])}
          {@const status =
            bus === ridden[lIdx]
              ? `W trasie${bus.next_stop_name ? `, następny: ${displayStopName(bus.next_stop_name)}` : ""}`
              : "Kończy poprzedni kurs"}
          <li class={fade}>
            <button
              type="button"
              onclick={() => onFocusStop(bus.lat, bus.lon)}
              aria-label={["Pokaż pojazd na mapie", ident, ...feats.map(([, label]) => label), status].filter(Boolean).join(". ")}
              class={ROW}
            >
              <span class="w-12 shrink-0"></span>
              {@render rail(ride, ride, undefined, undefined)}
              <span class="min-w-0 flex-1 self-center py-2 pr-2 text-[12px] text-text-mute">
                {#if ident}<span class="block truncate text-[12.5px] font-medium text-text">{ident}</span>{/if}
                <span class="block truncate">{status}</span>
                {#if feats.length}
                  <span class="mt-1 flex flex-wrap gap-1">
                    {#each feats as [k, label, icon] (k)}
                      <span
                        class="inline-flex items-center gap-1 rounded-full bg-tint/6 px-1.5 py-px text-[10.5px] font-medium text-text-mute"
                        ><Icon {icon} />{label}</span
                      >
                    {/each}
                  </span>
                {/if}
              </span>
            </button>
          </li>
        {/if}

        {#if open}
          {#each mids as st, sIdx (`${sIdx}-${st.stopId}`)}
            <li class="{fade} animate-fade">
              {@render stopRow(
                st,
                st.stopName,
                st.arrivalTime || st.departureTime,
                { top: ride, bottom: ride, node: { color: ride.color, big: false } },
                false,
              )}
            </li>
          {/each}
        {/if}

        <li class={fade}>
          {@render stopRow(
            stops[stops.length - 1],
            leg.toStopName,
            leg.arrivalTime,
            { top: ride, bottom: joinOf(itinerary, lIdx + 1), node },
            true,
            delays[lIdx],
          )}
        </li>
      {/each}
      {#if legs.length && itinerary.egressWalkMins}
        {@const last = legs.length - 1}
        {@const node = { color: journey.legs[last].lineColor, big: true }}
        {@render walkRow(`${itinerary.egressWalkMins} min pieszo`, "Dojście do celu", PersonSimpleWalkIcon, "text-text", "walk", dimmed(last))}
        {@render endRow(toTitle, itinerary.egressTo, itinerary.arrivalTime, { top: "walk", bottom: null, node }, delays[last] ?? null, dimmed(last))}
      {/if}
    </ol>
  </div>
</BottomSheet>
