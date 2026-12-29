<script module lang="ts">
  import {
    BriefcaseIcon,
    ClockIcon,
    HouseIcon,
    LightningIcon,
    ArrowsLeftRightIcon,
    PersonSimpleWalkIcon,
    type IconDef,
  } from "@/components/icon-paths";
  import type { Place, PlaceSlot } from "@/lib/client/places";
  import type { TransitMode } from "@/lib/client/format";
  import type { ConnectionItinerary, Stop } from "@/lib/client/types";

  /** walk radius of a search from a point, metres; the choice is kept per browser */
  const WALK_OPTIONS: readonly number[] = [400, 800, 1200];
  const WALK_DEFAULT = 800;
  const WALK_KEY = "kb:walkMax";
  const fmtWalk = (m: number) => (m < 1000 ? `${m} m` : `${(m / 1000).toLocaleString("pl-PL")} km`);
  function storedWalk(): number {
    try {
      const v = Number(window.localStorage.getItem(WALK_KEY));
      return WALK_OPTIONS.includes(v) ? v : WALK_DEFAULT;
    } catch {
      return WALK_DEFAULT;
    }
  }
  /** result order; the chip steps through them */
  const SORTS = [
    { id: "departure", label: "Wg odjazdu", title: "Kolejność: najwcześniejszy odjazd", icon: ClockIcon },
    { id: "duration", label: "Najszybsza trasa", title: "Kolejność: najkrótszy czas podróży", icon: LightningIcon },
    { id: "transfers", label: "Najmniej przesiadek", title: "Kolejność: najmniej przesiadek", icon: ArrowsLeftRightIcon },
    { id: "walk", label: "Najmniej pieszo", title: "Kolejność: najmniej chodzenia, przejście między przystankami liczy się potrójnie", icon: PersonSimpleWalkIcon },
  ] as const;
  type SortBy = (typeof SORTS)[number]["id"];
  /** GTFS route types a rider can leave out (zbiorkom cities; BB runs buses only) */
  const MODES: readonly { type: string; mode: TransitMode; label: string }[] = [
    { type: "3", mode: "bus", label: "autobus" },
    { type: "0", mode: "tram", label: "tramwaj" },
    { type: "11", mode: "trolleybus", label: "trolejbus" },
    { type: "1", mode: "metro", label: "metro" },
    { type: "2", mode: "train", label: "pociąg" },
  ];
  /** "Pomiń" chips: avoided lines first, then the last answer's in line order (a new answer keeps the row still) */
  const AVOID_CHIPS = 10;
  const toggled = (list: readonly string[], v: string) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);
  /** The one high-emphasis action of a view: neutral, inverted. */
  const CTA =
    "tap inline-flex items-center justify-center gap-1.5 rounded-full bg-text px-4 font-medium text-bg hover:bg-tint";

  /** A search from or to a point: the rider's location (a snapshot of the first fix, "pending" until it
   *  lands, origin only) or a searched address, which carries its label. */
  type GeoPoint = { lat: number; lon: number; label?: string };
  type GeoOrigin = GeoPoint | "pending" | null;
  // RFC 5870 geo URI; 4 decimals (~11 m) keep the server's memo warm and the trace coarse
  const geoParam = (p: GeoPoint) => `geo:${p.lat.toFixed(4)},${p.lon.toFixed(4)}`;
  const pointName = (p: GeoOrigin) => (p && p !== "pending" ? (p.label ?? "Twoja lokalizacja") : undefined);
  /* a GPS point moves with the rider: only a stop or a named point is worth saving */
  const asPlace = (stop: Stop | null, geo: GeoOrigin, foreignName?: string): Place | null =>
    geo
      ? geo !== "pending" && geo.label
        ? { lat: geo.lat, lon: geo.lon, label: geo.label }
        : null
      : stop
        ? { designator: stop.designator, ...(foreignName ? { name: foreignName } : {}) }
        : null;

  const PLACE_SLOTS = [
    { slot: "home", label: "Dom", icon: HouseIcon },
    { slot: "work", label: "Praca", icon: BriefcaseIcon },
  ] as const;
  const SLOT_LABEL: Record<PlaceSlot, string> = { home: "Dom", work: "Praca" };

  /** Leave now, leave at a time, or arrive by a time: one choice, so the row never shows two picks at once. */
  type When = "now" | "depart" | "arrive";
  const WHEN_LATER: { id: When; label: string; title?: string }[] = [
    { id: "depart", label: "Odjazd o" },
    { id: "arrive", label: "Przyjazd do", title: "Połączenia z przyjazdem najpóźniej o wybranej godzinie" },
  ];
  const WHEN_TODAY: { id: When; label: string; title?: string }[] = [{ id: "now", label: "Teraz" }, ...WHEN_LATER];
  /** the most transfers a journey may take; the router caps at 4 */
  const TRANSFER_CAPS = [
    { id: "0", label: "Bez", title: "Tylko bezpośrednie połączenia" },
    { id: "1", label: "do 1" },
    { id: "2", label: "do 2" },
    { id: "any", label: "Dowolnie" },
  ] as const;

  /** The dialog mounts per opening: its last search stays here for the page's life, so a sheet closed by
   *  mistake reopens on it. Older than RESTORE_MS it opens fresh (the route is in "Ostatnie wyszukiwania");
   *  answers older than RESULTS_MS, or an empty one, are not shown while the reopened search runs again. */
  const RESTORE_MS = 30 * 60_000;
  const RESULTS_MS = 2 * 60_000;
  let last: {
    at: number;
    day: string;
    fromStop: Stop | null;
    fromGeo: GeoPoint | null;
    toStop: Stop | null;
    toGeo: GeoPoint | null;
    dateMode: "today" | "tomorrow" | "custom";
    selectedDate: string;
    timeMode: "now" | "custom";
    arriveBy: boolean;
    hour: string;
    minute: string;
    maxTransfers: number | null;
    minTransfer5: boolean;
    sortBy: SortBy;
    avoidTypes: readonly string[];
    avoidLines: readonly string[];
    connections: ConnectionItinerary[] | null;
    onFoot: ConnectionItinerary | null;
    onFootFastest: boolean;
    answerLines: readonly string[];
  } | null = null;
</script>

<script lang="ts">
  import { onMount, untrack } from "svelte";

  import type { ConnectionsModalProps } from "@/components/ConnectionsModal.svelte";
  import { CLOSE_MS, morphCss, OPEN_MS, type MorphPart } from "@/components/connections/morph";
  import TimeInput24H from "@/components/connections/TimeInput24H.svelte";
  import { useLines, useNow } from "@/components/hooks.svelte";
  import Icon from "@/components/Icon.svelte";
  import {
    ArrowLeftIcon,
    ArrowRightIcon,
    ArrowsClockwiseIcon,
    ArrowsDownUpIcon,
    BusIcon,
    CalendarBlankIcon,
    CaretDownIcon,
    CaretUpIcon,
    CheckIcon,
    CrosshairIcon,
    GpsFixIcon,
    MapPinIcon,
    PathIcon,
    ShieldCheckIcon,
    TrainIcon,
    SlidersHorizontalIcon,
    XIcon,
  } from "@/components/icon-paths";
  import JourneySummary from "@/components/connections/JourneySummary.svelte";
  import { registerSheetCover } from "@/components/sheet";
  import { CHIP, chip, CHIP_OFF, CHIP_ON } from "@/components/ui";
  import ErrorState from "@/components/ui/ErrorState.svelte";
  import IconButton from "@/components/ui/IconButton.svelte";
  import ModeIcon from "@/components/ui/ModeIcon.svelte";
  import Segmented from "@/components/ui/Segmented.svelte";
  import StarIcon from "@/components/ui/StarIcon.svelte";
  import { geocode, getConnections, HttpError, isWarming, type GeoHit } from "@/lib/client/api";
  import { CITY, cityOfId, getPageCity, GZM_LOADING, inRegion, type City } from "@/lib/client/city";
  import { favorites } from "@/lib/client/favorites";
  import {
    addMinutesToHHMM,
    displayStopName,
    formatDayLabel,
    hhmmFromSecs,
    normalizeText,
    nowHHMM,
    offsetDateISO,
    todayISO,
  } from "@/lib/client/format";
  import { formatDistance, haversineMeters, nearestStops } from "@/lib/client/geo";
  import { walkItinerary } from "@/lib/client/journey";
  import { hasRoute, placesOf, pushRecent, setPlace, toggleRoute, type SavedRoute } from "@/lib/client/places";
  import { loadRegionStops, regionStopsNow, stopEntries, stopLabelIn, suggestStops, type StopEntry, type StopSuggestion } from "@/lib/client/regionStops";
  import { indexVehicles, legVehicle, transferAtRisk } from "@/lib/client/vehicleIndex";

  let {
    onClose,
    stops,
    geoPos,
    geoStatus,
    onLocate,
    initialFrom,
    initialTo,
    initialPoint,
    initialSlot,
    onSelectStop,
    onSelectConnection,
    onPreviewConnection,
    onResults,
    desktop = false,
    vehicles,
    from,
    shrink = false,
  }: Omit<ConnectionsModalProps, "open"> = $props();

  /* opened from a phone's route end: the page grows out of it, and a close with the tab bar back under it shrinks it
     into the end again (morph.ts). Each part is a bidirectional transition, so a motion cut short runs back from where
     it is; its first run on an element is the open, a later one the close */
  // svelte-ignore state_referenced_locally
  const grow = from ?? null;
  const opened = new WeakSet<Element>();
  function morph(node: Element, part: MorphPart) {
    const closing = opened.has(node);
    opened.add(node);
    const page = node.closest("[role=dialog]")?.getBoundingClientRect();
    if (!grow || !page || (closing && !shrink)) return { duration: 0 };
    return {
      duration: closing ? CLOSE_MS : OPEN_MS,
      css: (t: number) => morphCss(part, closing, closing ? 1 - t : t, grow, page),
    };
  }

  const clock = useNow();
  const vix = $derived(indexVehicles(vehicles));
  // svelte-ignore state_referenced_locally
  let fromStop = $state.raw<Stop | null>(initialFrom ?? null);
  let fromGeo = $state.raw<GeoOrigin>(null);
  // the first fix after "Moja lokalizacja" becomes the origin; later fixes don't re-search
  $effect.pre(() => {
    if (fromGeo === "pending" && geoPos) fromGeo = { lat: geoPos.lat, lon: geoPos.lon };
  });
  // svelte-ignore state_referenced_locally
  let toStop = $state.raw<Stop | null>(initialTo ?? null);
  let toGeo = $state.raw<GeoPoint | null>(null);
  const hasTo = $derived(!!(toStop || toGeo));
  let fromQuery = $state("");
  let toQuery = $state("");
  // svelte-ignore state_referenced_locally
  let activeInput = $state<"from" | "to" | null>(!initialFrom ? "from" : !initialTo ? "to" : null);

  // Day selection state (re-derived as clock ticks across midnight)
  const initialToday = todayISO();
  const todayStr = $derived.by(() => {
    void clock.current;
    return todayISO();
  });
  const tomorrowStr = $derived(offsetDateISO(todayStr, 1));
  let dateMode = $state<"today" | "tomorrow" | "custom">("today");
  let selectedDate = $state(initialToday);
  let dateInput: HTMLInputElement | undefined = $state();
  let dialogEl: HTMLDivElement | undefined = $state();

  // Keep selectedDate synced if "today" or "tomorrow" rolls over at midnight
  $effect(() => {
    if (dateMode === "today" && selectedDate !== todayStr) selectedDate = todayStr;
    else if (dateMode === "tomorrow" && selectedDate !== tomorrowStr) selectedDate = tomorrowStr;
  });

  // 24-hour time selection state
  let timeMode = $state<"now" | "custom">("now");
  /* the time is the latest arrival */
  let arriveBy = $state(false);
  const [hour0, minute0] = nowHHMM().split(":");
  let hour = $state(hour0);
  let minute = $state(minute0);

  // Filters state
  /** at most this many transfers; null = any, 0 = direct only */
  let maxTransfers = $state<number | null>(null);
  const directOnly = $derived(maxTransfers === 0);
  let minTransfer5 = $state(false);
  let sortBy = $state<SortBy>("departure");
  let avoidTypes = $state.raw<readonly string[]>([]);
  let avoidLines = $state.raw<readonly string[]>([]);
  /* lines of the last answer: the "Pomiń" chips stay put while the next search runs */
  let answerLines = $state.raw<readonly string[]>([]);
  let walkM = $state(storedWalk());
  /* the time or the options panel under their chips; folded, the results start right under the inputs */
  let panel = $state<"time" | "options" | null>(null);
  const togglePanel = (p: "time" | "options") => (panel = panel === p ? null : p);
  let timeChip: HTMLButtonElement | undefined = $state();
  let optionsChip: HTMLButtonElement | undefined = $state();
  let panelEl: HTMLDivElement | undefined = $state();
  /* the focused control unmounts with the panel: focus goes back to the chip that opened it, not to the page */
  function closePanel() {
    const at = document.activeElement;
    const opener = panel === "time" ? timeChip : optionsChip;
    panel = null;
    if (at === document.body || panelEl?.contains(at)) opener?.focus({ preventScroll: true });
  }

  let connections = $state.raw<ConnectionItinerary[] | null>(null);
  /* the same answer's way on foot, null when it is too far; read only beside `connections` */
  let onFoot = $state.raw<ConnectionItinerary | null>(null);
  let onFootFastest = $state(false);
  /* the result cards: walking first when nothing gets there sooner, else after the rides */
  const cards = $derived(
    !connections ? [] : !onFoot ? connections : onFootFastest ? [onFoot, ...connections] : [...connections, onFoot],
  );
  /* desktop: the hovered card's route (else the first one's) is drawn on the map beside the panel */
  let hovered = $state.raw<ConnectionItinerary | null>(null);
  const previewConn = $derived(desktop && cards.length ? (hovered && cards.includes(hovered) ? hovered : cards[0]) : null);
  $effect(() => onPreviewConnection?.(previewConn));
  $effect(() => onResults?.(connections ?? []));
  $effect(() => registerSheetCover(() => (desktop ? 1 : 0)));
  /* "warming": the server is still loading the GZM data (503) */
  let connErr = $state<false | "error" | "warming" | "busy">(false);
  const city = getPageCity();
  /* one search over Bielsko-Biała, GZM and Koleje Śląskie: endpoints and legs of the other two networks too */
  const region = inRegion(city);
  const lineData = useLines();
  const modes = $derived.by(() => {
    // the region's networks run everything but a metro, whatever the page's own lines are
    if (region) return MODES.filter((m) => m.mode !== "metro");
    const types = new Set((lineData.data?.lines ?? []).map((l) => l.type ?? "3"));
    return MODES.filter((m) => types.has(m.type));
  });
  let searchTick = $state(0);
  /* wall clock (it runs on while a phone sleeps) of the last answer or failure; 0 = none yet */
  let answeredAt = 0;

  // svelte-ignore state_referenced_locally
  if (!initialFrom && !initialTo && last && last.day === initialToday && performance.now() - last.at < RESTORE_MS) {
    ({ fromStop, toStop, toGeo, dateMode, selectedDate, timeMode, arriveBy, hour, minute } = last);
    ({ maxTransfers, minTransfer5, sortBy, avoidTypes, avoidLines } = last);
    // a GPS origin follows the rider
    fromGeo = last.fromGeo && !last.fromGeo.label && geoPos ? { lat: geoPos.lat, lon: geoPos.lon } : last.fromGeo;
    if ((last.connections?.length || last.onFoot) && performance.now() - last.at < RESULTS_MS) {
      ({ connections, onFoot, onFootFastest, answerLines } = last);
    }
    activeInput = !last.fromStop && !last.fromGeo ? "from" : !last.toStop && !last.toGeo ? "to" : null;
  }
  // a point picked on the map fills one end; the other keeps the reopened search, so "stąd" then "dotąd" plans
  function applyPoint(p: NonNullable<typeof initialPoint>) {
    if (p.end === "from") [fromStop, fromGeo] = [null, p.at];
    else [toStop, toGeo] = [null, p.at];
    connections = null;
    activeInput = !fromStop && !fromGeo ? "from" : !toStop && !toGeo ? "to" : null;
  }
  // svelte-ignore state_referenced_locally
  if (initialPoint) applyPoint(initialPoint);

  let fromInput: HTMLInputElement | undefined = $state();
  let toInput: HTMLInputElement | undefined = $state();

  // the docked desktop panel stays open over a usable map: a later pick fills its end in place
  // svelte-ignore state_referenced_locally
  let seenPoint = initialPoint;
  $effect(() => {
    const p = initialPoint;
    if (!p || p === seenPoint) return;
    seenPoint = p;
    untrack(() => {
      applyPoint(p);
      (activeInput === "from" ? fromInput : activeInput === "to" ? toInput : dialogEl)?.focus({ preventScroll: true });
    });
  });

  const placesStore = placesOf(city);
  const places = $derived(placesStore.current);
  // "Dom"/"Praca" waiting for the stop or address the next pick names
  let assign = $state<PlaceSlot | null>(null);
  $effect.pre(() => {
    if (assign && !activeInput) assign = null;
  });

  /* GTFS cities name every pole ("Katowice Dworzec 01" .. "10", "Centrum 02"): the search lists the stop once
     and the router (poles grouped by the same key in its index) departs from any of them; each result names
     the pole it leaves from. Names without a pole suffix (Łódź "… 0298") stay as they are. */
  const stopCity = (s: Stop): City => (region ? cityOfId(s.id) : city);
  const stopLabel = (s: Stop) => stopLabelIn(s.name, stopCity(s));
  const foreignName = (s: Stop | null) => (s && stopCity(s) !== city ? stopLabel(s) : undefined);

  /* the other networks' stops (region pages): what the session has loaded, the rest lands after this opening's fetch */
  // svelte-ignore state_referenced_locally
  let foreign = $state.raw<StopEntry[]>(region ? regionStopsNow(city) : []);
  // Pre-normalized stop lookup index
  const ownIndex = $derived(stopEntries(stops, city));
  const stopIndex = $derived(foreign.length ? [...ownIndex, ...foreign] : ownIndex);
  const allStops = $derived(foreign.length ? stopIndex.map((e) => e.s) : stops);
  const byDesig = $derived.by(() => {
    const m = new Map<string, Stop>();
    for (const { s } of stopIndex) for (const id of [s.designator, ...(s.aliases ?? [])]) m.set(id, s);
    return m;
  });

  // Focus management and hierarchical Escape. On document, so it runs before the stop sheet's window
  // listener, which then sees defaultPrevented and stays open.
  onMount(() => {
    const restore = document.activeElement as HTMLElement | null;
    if (activeInput === "from") fromInput?.focus({ preventScroll: true });
    else if (activeInput === "to") toInput?.focus({ preventScroll: true });
    else dialogEl?.focus({ preventScroll: true });

    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      e.preventDefault();
      if (panel !== null) {
        closePanel();
      } else if (assign !== null) {
        assign = null;
      } else if (activeInput !== null && fromParam && toParam) {
        activeInput = null;
        dialogEl?.focus({ preventScroll: true });
      } else {
        onClose();
      }
    };
    // back in a page left on "Teraz" (a phone put away): the answer is from then, the buses in it are gone
    const onVisible = () => {
      const stale = answeredAt > 0 && Date.now() - answeredAt > RESULTS_MS;
      if (document.visibilityState === "visible" && stale && effectiveTimeParam === undefined) handleRefresh();
    };
    document.addEventListener("visibilitychange", onVisible);
    document.addEventListener("keydown", onKey);
    let open = true;
    if (region)
      void loadRegionStops(city).then((list) => {
        if (open && list.length !== foreign.length) foreign = list;
      });
    return () => {
      open = false;
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("visibilitychange", onVisible);
      onPreviewConnection?.(null);
      if (restore && restore.isConnected) restore.focus?.({ preventScroll: true });
      last = {
        at: performance.now(),
        day: todayStr,
        fromStop,
        fromGeo: fromGeo === "pending" ? null : fromGeo,
        toStop,
        toGeo,
        dateMode,
        selectedDate,
        timeMode,
        arriveBy,
        hour,
        minute,
        maxTransfers,
        minTransfer5,
        sortBy,
        avoidTypes,
        avoidLines,
        connections,
        onFoot,
        onFootFastest,
        answerLines,
      };
    };
  });

  // Derived effective time parameter (HH:MM in 24h format); null while the
  // typed time is incomplete or out of range, so no search fires per keystroke
  // (the blur handler pads and clamps it into a valid one).
  const effectiveTimeParam = $derived.by(() => {
    if (timeMode === "now" && dateMode === "today") {
      return undefined; // live search from current second
    }
    if (!/^\d\d$/.test(hour) || !/^\d\d$/.test(minute) || +hour > 23 || +minute > 59) return null;
    return `${hour}:${minute}`;
  });

  const effectiveDayLabel = $derived(
    dateMode === "today" ? "Dziś" : dateMode === "tomorrow" ? "Jutro" : formatDayLabel(selectedDate, todayStr),
  );

  const fromParam = $derived(
    fromGeo && fromGeo !== "pending" ? geoParam(fromGeo) : fromStop ? fromStop.id || fromStop.name : null,
  );
  const toParam = $derived(toGeo ? geoParam(toGeo) : toStop ? toStop.id || toStop.name : null);

  const walkParam = $derived(fromParam?.startsWith("geo:") || toGeo ? walkM : undefined);
  const activeFilters = $derived(
    +(maxTransfers != null) +
      +(minTransfer5 && !directOnly) +
      +(sortBy !== "departure") +
      avoidTypes.length +
      avoidLines.length +
      +(walkParam !== undefined && walkM !== WALK_DEFAULT),
  );

  // Async connection fetcher; coalesces rapid taps while the options/time panel is open to prevent 429 bursts
  $effect(() => {
    const from = fromParam;
    const to = toParam;
    const time = effectiveTimeParam;
    if (!from || !to || time === null) return;
    // a refresh re-runs the same search
    searchTick;
    const opts = {
      time: time ?? undefined,
      date: selectedDate,
      dayLabel: effectiveDayLabel,
      maxTransfers: maxTransfers ?? undefined,
      minTransfer: minTransfer5 ? 5 : undefined,
      sortBy,
      avoid: avoidLines,
      avoidTypes,
      walk: walkParam,
      arriveBy: arriveBy && !!time,
      city,
    };
    const delayMs = untrack(() => panel !== null) ? 240 : 0;
    const ac = new AbortController();
    let cancelled = false;

    // a searched point has no name on the wire: the walks start or end at the rider's own words for it
    const names = untrack(() => ({ from: pointName(fromGeo), to: pointName(toGeo) }));

    const run = async () => {
      try {
        const { connections: list, walk } = await getConnections(from, to, { ...opts, signal: ac.signal });
        if (!cancelled) {
          answeredAt = Date.now();
          onFoot = walk ? walkItinerary(walk) : null;
          onFootFastest = walk?.fastest ?? false;
          for (const c of onFoot ? [onFoot, ...list] : list) {
            if (c.accessFrom) c.accessFrom.name ??= names.from;
            if (c.egressTo) c.egressTo.name ??= names.to;
          }
          connections = list;
          answerLines = [...new Set(list.flatMap((c) => c.legs.map((l) => l.line)))].sort((a, b) =>
            a.localeCompare(b, "pl", { numeric: true }),
          );
          connErr = false;
          // read after the await: no dependency of this effect
          if (curRoute) pushRecent(city, curRoute);
        }
      } catch (err) {
        if (!cancelled && !ac.signal.aborted) {
          answeredAt = Date.now();
          // 429, still after its retries: the server's search budget (or this client's share) is spent
          connErr = (region || city !== "bb") && isWarming(err) ? "warming" : err instanceof HttpError && err.status === 429 ? "busy" : "error";
        }
      }
    };

    const timer = delayMs > 0 ? setTimeout(() => void run(), delayMs) : null;
    if (!timer) void run();

    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
      ac.abort();
    };
  });

  function handleRefresh() {
    connections = null;
    connErr = false;
    searchTick += 1;
  }

  function handleSwap() {
    const fs = fromStop;
    const fg = fromGeo;
    const ts = toStop;
    const tg = toGeo;
    if (fg === "pending") return;
    fromStop = ts;
    fromGeo = tg;
    toStop = fs;
    toGeo = fg;
    fromQuery = "";
    toQuery = "";
    activeInput = null;
    connections = null;
    connErr = false;
  }

  function handlePickStop(s: Stop, target: "from" | "to") {
    if (assign) {
      setPlace(city, assign, { designator: s.designator, ...(foreignName(s) ? { name: foreignName(s) } : {}) });
      assign = null;
    }
    if (target === "from") {
      fromStop = s;
      fromGeo = null;
      fromQuery = "";
      connections = null;
      connErr = false;
      if (!hasTo) {
        activeInput = "to";
        setTimeout(() => toInput?.focus(), 50);
      } else {
        activeInput = null;
      }
    } else {
      toStop = s;
      toGeo = null;
      toQuery = "";
      connections = null;
      connErr = false;
      activeInput = null;
    }
  }

  function pickOrigin(origin: GeoOrigin) {
    if (assign && origin && origin !== "pending") {
      setPlace(city, assign, { lat: origin.lat, lon: origin.lon, label: origin.label ?? "Zapisana lokalizacja" });
      assign = null;
    }
    fromGeo = origin;
    fromStop = null;
    fromQuery = "";
    connections = null;
    connErr = false;
    if (!hasTo) {
      activeInput = "to";
      setTimeout(() => toInput?.focus(), 50);
    } else {
      activeInput = null;
    }
  }

  function pickDest(dest: Required<GeoPoint>) {
    if (assign) {
      setPlace(city, assign, dest);
      assign = null;
    }
    toGeo = dest;
    toStop = null;
    toQuery = "";
    connections = null;
    connErr = false;
    activeInput = null;
  }

  const placeStop = (p: Place): Stop | null => ("designator" in p ? (byDesig.get(p.designator) ?? null) : null);
  function placeName(p: Place): string {
    if (!("designator" in p)) return p.label;
    const s = byDesig.get(p.designator);
    return displayStopName(s ? stopLabel(s) : (p.name ?? ""));
  }
  function applyPlace(p: Place, target: "from" | "to", name: string) {
    if (!("designator" in p)) {
      const pt = { lat: p.lat, lon: p.lon, label: name };
      return target === "from" ? pickOrigin(pt) : pickDest(pt);
    }
    const s = placeStop(p);
    if (s) handlePickStop(s, target);
  }
  // a saved place tapped on the map: the route there from the rider; an unset one is picked first, as the
  // destination, so the route follows the pick. A stop of another network not loaded yet leaves "Dokąd" open.
  // svelte-ignore state_referenced_locally
  if (initialSlot) {
    const p = places[initialSlot];
    if (geoPos) [fromStop, fromGeo] = [null, { lat: geoPos.lat, lon: geoPos.lon }];
    else if (p && onLocate) {
      [fromStop, fromGeo] = [null, "pending"];
      queueMicrotask(onLocate);
    }
    [toStop, toGeo] = [null, null];
    connections = null;
    if (p) applyPlace(p, "to", SLOT_LABEL[initialSlot]);
    activeInput = !p || (!toStop && !toGeo) ? "to" : !fromStop && !fromGeo ? "from" : null;
    if (!p) assign = initialSlot;
  }
  function applyRoute(from: Place, to: Place, fromName: string, toName: string) {
    const f = placeStop(from);
    const t = placeStop(to);
    if (("designator" in from && !f) || ("designator" in to && !t)) return;
    fromStop = f;
    fromGeo = "designator" in from ? null : { lat: from.lat, lon: from.lon, label: fromName };
    toStop = t;
    toGeo = "designator" in to ? null : { lat: to.lat, lon: to.lon, label: toName };
    fromQuery = "";
    toQuery = "";
    activeInput = null;
    connections = null;
    connErr = false;
  }
  const curFrom = $derived(asPlace(fromStop, fromGeo, foreignName(fromStop)));
  const curTo = $derived(asPlace(toStop, toGeo, foreignName(toStop)));
  const curRoute: SavedRoute | null = $derived(curFrom && curTo ? { from: curFrom, to: curTo } : null);
  const quickRoutes = $derived.by(() => {
    const list: { key: string; from: Place; to: Place; fromName: string; toName: string }[] = [];
    if (places.home && places.work) {
      list.push({ key: "hw", from: places.home, to: places.work, fromName: "Dom", toName: "Praca" });
      list.push({ key: "wh", from: places.work, to: places.home, fromName: "Praca", toName: "Dom" });
    }
    for (const r of places.routes) {
      const fromName = placeName(r.from);
      const toName = placeName(r.to);
      list.push({ key: JSON.stringify(r), from: r.from, to: r.to, fromName, toName });
    }
    return list;
  });
  /* searched routes that are not already a saved one */
  const recentRoutes = $derived.by(() => {
    const saved = new Set(quickRoutes.map((q) => JSON.stringify({ from: q.from, to: q.to })));
    return places.recent
      .map((r) => {
        const fromName = placeName(r.from);
        const toName = placeName(r.to);
        return { key: JSON.stringify(r), from: r.from, to: r.to, fromName, toName };
      })
      .filter((q) => !saved.has(q.key));
  });

  function handlePickGeo() {
    if (!geoPos) onLocate?.();
    pickOrigin(geoPos ? { lat: geoPos.lat, lon: geoPos.lon } : "pending");
  }

  // address search, one request per typing pause; a failure just lists no addresses
  const addrQuery = $derived(
    (activeInput === "from" ? fromQuery : activeInput === "to" ? toQuery : "").replace(/\s+/g, " ").trim(),
  );
  let addr = $state.raw<{ q: string; hits: GeoHit[] } | null>(null);
  $effect(() => {
    const q = addrQuery;
    if (q.length < 3) return;
    const ac = new AbortController();
    const t = setTimeout(() => {
      geocode(q, city, ac.signal).then(
        (hits) => (addr = { q, hits }),
        () => {
          if (!ac.signal.aborted) addr = { q, hits: [] };
        },
      );
    }, 350);
    return () => {
      clearTimeout(t);
      ac.abort();
    };
  });
  const addrHits = $derived(addr && addr.q === addrQuery ? addr.hits : []);

  function handlePickToday() {
    dateMode = "today";
    selectedDate = todayStr;
    connections = null;
  }

  function handlePickTomorrow() {
    dateMode = "tomorrow";
    selectedDate = tomorrowStr;
    arriveBy = false;
    timeMode = "custom";
    hour = "05";
    minute = "00";
    connections = null;
  }

  /** Re-search from `secs` after midnight of `date` (a list may span midnight, so paging moves the date too). */
  function searchFrom(date: string, secs: number) {
    const [h, m] = hhmmFromSecs(secs).split(":");
    selectedDate = date;
    dateMode = date === todayStr ? "today" : date === tomorrowStr ? "tomorrow" : "custom";
    hour = h;
    minute = m;
    timeMode = "custom";
    connections = null;
  }

  // departureSecs counts from the searched day's midnight, `date` is the day the journey leaves on
  const leaves = (c: ConnectionItinerary) => ({ date: c.date ?? selectedDate, secs: c.departureSecs % 86400 });

  function handleEarlierConnections() {
    if (!connections || connections.length === 0) return;
    // arrive-by: arriving by a minute before the earliest arrival shown, the same day
    if (arriveBy) return searchFrom(selectedDate, Math.max(0, Math.min(...connections.map((c) => c.arrivalSecs)) - 60));
    const first = leaves(connections.reduce((a, b) => (b.departureSecs < a.departureSecs ? b : a)));
    const secs = first.secs - 3600;
    const prevDay = offsetDateISO(first.date, -1);
    if (secs >= 0) searchFrom(first.date, secs);
    else if (prevDay >= todayStr) searchFrom(prevDay, secs + 86400);
    else searchFrom(first.date, 0);
  }

  // later ones are departures after the last one shown, also after an arrive-by search
  function handleLaterConnections() {
    if (!connections || connections.length === 0) return;
    arriveBy = false;
    const last = leaves(connections.reduce((a, b) => (b.departureSecs > a.departureSecs ? b : a)));
    const secs = last.secs + 60;
    if (secs < 86400) searchFrom(last.date, secs);
    else searchFrom(offsetDateISO(last.date, 1), secs - 86400);
  }

  function handleSetNow() {
    timeMode = "now";
    const [h, m] = nowHHMM().split(":");
    hour = h;
    minute = m;
    dateMode = "today";
    selectedDate = todayStr;
    connections = null;
  }

  function handleAddMinutes(delta: number) {
    const baseTime = timeMode === "now" ? nowHHMM() : `${hour.padStart(2, "0")}:${minute.padStart(2, "0")}`;
    const [bh, bm] = baseTime.split(":").map((x) => parseInt(x, 10) || 0);
    let total = bh * 60 + bm + delta;
    let nextDate = selectedDate;
    if (total >= 1440) {
      nextDate = offsetDateISO(selectedDate, 1);
      total -= 1440;
    } else if (total < 0) {
      const prev = offsetDateISO(selectedDate, -1);
      if (prev >= todayStr) {
        nextDate = prev;
        total += 1440;
      } else {
        total = 0;
      }
    }
    selectedDate = nextDate;
    dateMode = nextDate === todayStr ? "today" : nextDate === tomorrowStr ? "tomorrow" : "custom";
    hour = String(Math.floor(total / 60)).padStart(2, "0");
    minute = String(total % 60).padStart(2, "0");
    timeMode = "custom";
    connections = null;
  }

  const when: When = $derived(arriveBy ? "arrive" : timeMode === "now" && dateMode === "today" ? "now" : "depart");
  /** the time chip: "Teraz", "Odjazd 19:54", "Jutro, przyjazd 07:30" */
  const whenLabel = $derived.by(() => {
    if (when === "now") return "Teraz";
    const at = `${when === "arrive" ? "przyjazd" : "odjazd"} ${hour.padStart(2, "0")}:${minute.padStart(2, "0")}`;
    return dateMode === "today" ? at[0].toUpperCase() + at.slice(1) : `${formatDayLabel(selectedDate, todayStr)}, ${at}`;
  });
  function pickWhen(next: When) {
    // an unchanged search would never refetch, the list must not drop to a skeleton
    if (next === when) return;
    arriveBy = next === "arrive";
    if (next === "now") return handleSetNow();
    // leaving starts from the current minute; arriving "now" means nothing, so an hour ahead
    if (timeMode === "now") {
      const [h, m] = addMinutesToHHMM(nowHHMM(), next === "arrive" ? 60 : 0).split(":");
      hour = h;
      minute = m;
      timeMode = "custom";
    }
    connections = null;
  }

  function handleTimeBlur() {
    let h = parseInt(hour, 10);
    let m = parseInt(minute, 10);
    if (isNaN(h) || h < 0) h = 0;
    if (h > 23) h = 23;
    if (isNaN(m) || m < 0) m = 0;
    if (m > 59) m = 59;
    hour = String(h).padStart(2, "0");
    minute = String(m).padStart(2, "0");
    timeMode = "custom";
  }

  const dayChip = $derived(dateMode === "custom" ? formatDayLabel(selectedDate, todayStr) : "Inna data");
  function openDatePicker() {
    try {
      dateInput?.showPicker();
    } catch {
      /* no user activation or no showPicker: a tap on the input still opens it natively */
    }
  }

  function onDateChange(e: Event & { currentTarget: HTMLInputElement }) {
    const val = e.currentTarget.value;
    // a cleared picker keeps the day shown
    if (!val) {
      e.currentTarget.value = selectedDate;
      return;
    }
    selectedDate = val;
    if (val === todayStr) {
      dateMode = "today";
    } else if (val === tomorrowStr) {
      dateMode = "tomorrow";
    } else {
      dateMode = "custom";
    }
    if (val !== todayStr && timeMode === "now") {
      timeMode = "custom";
      hour = "05";
      minute = "00";
    }
    connections = null;
  }

  /* what walking beats: the timetable, or only what the rider's own filters left of it */
  const walkNote = $derived(
    directOnly || maxTransfers != null || avoidTypes.length || avoidLines.length
      ? "Przy wybranych opcjach nic nie dowiezie Cię szybciej"
      : arriveBy
        ? "Szybciej się nie da"
        : "Szybciej się nie da, żaden kurs nie dowiezie Cię wcześniej",
  );
  const loading = $derived(connections === null && !connErr && !!fromParam && !!toParam);
  const geoFailed = $derived(geoStatus === "denied" || geoStatus === "error");

  // Suggestions for currently active input (deduplicated by stop display name)
  const suggestions = $derived.by(() => {
    if (!activeInput) return [];
    const q = normalizeText((activeInput === "from" ? fromQuery : toQuery).trim());
    const pos = geoPos;
    const stopDist = (s: Stop) => (pos ? haversineMeters(pos.lat, pos.lon, s.lat, s.lon) : null);
    const favSet = favorites.favSet;

    if (!q) {
      const list: StopSuggestion[] = [];
      const seenNames = new Set<string>();
      const add = (s: Stop, fav: boolean, dist: number | null) => {
        const c = stopCity(s);
        const label = stopLabel(s);
        const key = `${c}|${normalizeText(label)}`;
        if (seenNames.has(key)) return;
        seenNames.add(key);
        list.push({ s, city: c, label, fav, dist });
      };
      for (const desig of favorites.favs) {
        const s = byDesig.get(desig);
        if (s) add(s, true, stopDist(s));
      }
      // Nearest stops if geolocation is available
      if (pos) for (const { s, dist } of nearestStops(allStops, pos, 12)) add(s, favSet.has(s.designator), dist);
      return list.slice(0, 8);
    }

    return suggestStops(stopIndex, q, city, (s) => favSet.has(s.designator), stopDist);
  });

  /* Sort order chip: each tap steps to the next order */
  const sortIdx = $derived(SORTS.findIndex((o) => o.id === sortBy));
  const sort = $derived(SORTS[sortIdx]);
  const nextSort = $derived(SORTS[(sortIdx + 1) % SORTS.length]);
</script>

<!-- a full-screen page on a phone, over the tab bar; md+ a panel docked over a usable map at the sheets' level, under
     the top bar's search results and menu -->
<div
  role="dialog"
  aria-modal={!desktop}
  aria-label="Wyszukiwarka połączeń"
  class="fixed inset-0 z-[2000] flex items-end md:z-[1001] justify-center {grow ? 'pointer-events-none' : ''} md:pointer-events-none"
>
  {#if grow}
    <!-- dims the map under the growing page and keeps taps off it; inert, so passed through, while it shrinks -->
    <div aria-hidden="true" class="pointer-events-auto absolute inset-0 bg-black/50" transition:morph|global={"scrim"}></div>
  {/if}
  <div
    bind:this={dialogEl}
    tabindex="-1"
    transition:morph|global={"page"}
    class="kb-scroll relative flex h-full w-full flex-col overflow-y-auto bg-bg outline-none {grow
      ? ''
      : 'animate-rise'} pointer-events-auto md:absolute md:bottom-3 md:left-3 md:top-[72px] md:h-auto md:w-[400px] md:overflow-hidden md:rounded-3xl md:border md:border-hairline md:bg-surface md:shadow-[var(--shadow-float)] xl:top-3"
  >
    <!-- Header, desktop only: a phone has the app bar with its back button -->
    <header class="flex items-center justify-between gap-3 border-b border-hairline bg-surface py-2.5 pl-4 pr-2.5 max-md:hidden">
      <div class="min-w-0">
        <h2 class="text-[16px] font-semibold leading-tight tracking-tight text-text">Wyszukaj połączenie</h2>
        <p class="text-[12px] text-text-faint">
          {region
            ? "Rozkład jazdy: Bielsko-Biała, GZM i Koleje Śląskie"
            : `Rozkład jazdy: ${CITY[city].name}`}
        </p>
      </div>
      <IconButton label="Zamknij" onClick={onClose}>
        <Icon icon={XIcon} />
      </IconButton>
    </header>

    <!-- App bar and FROM / TO; on a phone the whole page scrolls (the controls alone outgrow it) and only these stay -->
    <div transition:morph|global={0} class="pb-3 max-md:sticky max-md:top-0 max-md:z-10 max-md:bg-bg max-md:pt-[env(safe-area-inset-top,0px)] md:pt-3">
      <div class="flex h-[52px] items-center gap-1.5 px-2 md:hidden">
        <button
          type="button"
          onclick={onClose}
          aria-label="Zamknij"
          title="Zamknij"
          class="tap grid h-10 w-10 shrink-0 place-items-center rounded-full text-[20px] text-text hover:bg-tint/8"
        >
          <Icon icon={ArrowLeftIcon} />
        </button>
        <h2 class="text-[21px] font-[650] tracking-[-0.02em] text-text">Trasa</h2>
      </div>

      <div class="relative max-md:mt-2">
        <div class="grouped mx-3">
          <!-- FROM input -->
          <div
            class="relative flex h-14 items-center gap-3.5 pl-4 pr-16 focus-within:ring-1 focus-within:ring-inset focus-within:ring-primary"
          >
            <span class="mx-1 h-3 w-3 shrink-0 rounded-full border-[3px] border-primary" aria-hidden="true"></span>
            <label class="min-w-0 flex-1 cursor-text">
              <span class="block text-[11.5px] text-text-mute">Skąd</span>
              <span class="mt-0.5 flex items-center gap-1.5">
                {#if fromGeo && (fromGeo === "pending" || !fromGeo.label) && activeInput !== "from"}
                  <Icon icon={GpsFixIcon} class="shrink-0 text-[16px] text-primary" />
                {/if}
                <!-- 15.5 px: the map page's viewport (maximum-scale=1) keeps iOS from zooming on focus -->
                <input
                  bind:this={fromInput}
                  type="text"
                  placeholder="Przystanek lub adres…"
                  value={activeInput === "from"
                    ? fromQuery
                    : fromGeo
                      ? (fromGeo !== "pending" && fromGeo.label) || "Moja lokalizacja"
                      : fromStop
                        ? displayStopName(stopLabel(fromStop))
                        : fromQuery}
                  onfocus={() => {
                    activeInput = "from";
                    if (fromStop) fromQuery = stopLabel(fromStop);
                  }}
                  onkeydown={(e) => {
                    if (e.key === "Enter" && suggestions.length > 0) {
                      e.preventDefault();
                      handlePickStop(suggestions[0].s, "from");
                    }
                  }}
                  oninput={(e) => {
                    fromQuery = e.currentTarget.value;
                    activeInput = "from";
                    if (fromStop || fromGeo) {
                      fromStop = null;
                      fromGeo = null;
                      connections = null;
                    }
                  }}
                  class="no-focus-ring w-full min-w-0 bg-transparent text-[15.5px] font-[560] text-text outline-none ring-0 placeholder:font-normal placeholder:text-text-faint focus:outline-none focus:ring-0 focus-visible:outline-none"
                />
              </span>
            </label>
            {#if activeInput === "from" && (fromStop || fromGeo || fromQuery)}
              <button
                type="button"
                aria-label="Wyczyść przystanek początkowy"
                onclick={() => {
                  fromStop = null;
                  fromGeo = null;
                  fromQuery = "";
                  connections = null;
                  activeInput = "from";
                  fromInput?.focus();
                }}
                class="tap -ml-2 grid h-10 w-10 shrink-0 place-items-center rounded-full text-[14px] text-text-faint hover:bg-tint/8 hover:text-text"
              >
                <Icon icon={XIcon} />
              </button>
            {/if}
          </div>

          <!-- TO input -->
          <div
            class="relative flex h-14 items-center gap-3.5 pl-4 pr-16 focus-within:ring-1 focus-within:ring-inset focus-within:ring-primary"
          >
            <Icon icon={MapPinIcon} weight="fill" class="shrink-0 text-[20px] text-text" />
            <label class="min-w-0 flex-1 cursor-text">
              <span class="block text-[11.5px] text-text-mute">Dokąd</span>
              <span class="mt-0.5 flex items-center gap-1.5">
                {#if toGeo && !toGeo.label && activeInput !== "to"}
                  <Icon icon={GpsFixIcon} class="shrink-0 text-[16px] text-primary" />
                {/if}
                <input
                  bind:this={toInput}
                  type="text"
                  placeholder="Przystanek lub adres…"
                  value={activeInput === "to"
                    ? toQuery
                    : toGeo
                      ? toGeo.label || "Moja lokalizacja"
                      : toStop
                        ? displayStopName(stopLabel(toStop))
                        : toQuery}
                  onfocus={() => {
                    activeInput = "to";
                    if (toStop) toQuery = stopLabel(toStop);
                  }}
                  onkeydown={(e) => {
                    if (e.key === "Enter" && suggestions.length > 0) {
                      e.preventDefault();
                      handlePickStop(suggestions[0].s, "to");
                    }
                  }}
                  oninput={(e) => {
                    toQuery = e.currentTarget.value;
                    activeInput = "to";
                    if (toStop || toGeo) {
                      toStop = null;
                      toGeo = null;
                      connections = null;
                    }
                  }}
                  class="no-focus-ring w-full min-w-0 bg-transparent text-[15.5px] font-[560] text-text outline-none ring-0 placeholder:font-normal placeholder:text-text-faint focus:outline-none focus:ring-0 focus-visible:outline-none"
                />
              </span>
            </label>
            {#if activeInput === "to" && (toStop || toGeo || toQuery)}
              <button
                type="button"
                aria-label="Wyczyść przystanek docelowy"
                onclick={() => {
                  toStop = null;
                  toGeo = null;
                  toQuery = "";
                  connections = null;
                  activeInput = "to";
                  toInput?.focus();
                }}
                class="tap -ml-2 grid h-10 w-10 shrink-0 place-items-center rounded-full text-[14px] text-text-faint hover:bg-tint/8 hover:text-text"
              >
                <Icon icon={XIcon} />
              </button>
            {/if}
          </div>
        </div>

        <!-- over the seam of the two fields; the ring in the page's colour cuts it out of them -->
        <button
          type="button"
          aria-label="Zamień kierunki"
          title="Zamień kierunki"
          onclick={handleSwap}
          disabled={fromGeo === "pending"}
          class="tap absolute right-[26px] top-1/2 z-[1] -mt-5 grid h-10 w-10 place-items-center rounded-[14px] bg-surface-3 text-[20px] text-text shadow-[0_0_0_3px_var(--color-bg)] disabled:opacity-40 md:shadow-[0_0_0_3px_var(--color-surface)]"
        >
          <Icon icon={ArrowsDownUpIcon} />
        </button>
      </div>
    </div>

    <!-- Time and options as two chips, each opening its panel, as jakdojade does. On a phone hidden while a
         stop is being picked, so the suggestions sit under the inputs instead of under the keyboard -->
    <div transition:morph|global={1} class="flex flex-col gap-3 px-3 pb-3.5 md:border-b md:border-hairline {activeInput ? 'max-md:hidden' : ''}">
      <div class="flex items-center gap-2">
        <button
          bind:this={timeChip}
          type="button"
          onclick={() => togglePanel("time")}
          aria-expanded={panel === "time"}
          aria-controls="conn-time"
          class="{CHIP} {CHIP_ON} px-2.5"
        >
          <Icon icon={ClockIcon} class="text-[16px]" />
          <span class="tabular-nums">{whenLabel}</span>
          <Icon
            icon={CaretDownIcon}
            class="text-[16px] transition-transform duration-200 {panel === 'time' ? 'rotate-180' : ''}"
          />
        </button>
        <button
          bind:this={optionsChip}
          type="button"
          onclick={() => togglePanel("options")}
          aria-expanded={panel === "options"}
          aria-controls="conn-options"
          class="{CHIP} {CHIP_OFF} px-3.5"
        >
          <Icon icon={SlidersHorizontalIcon} class="text-[16px]" />
          <span>Opcje{activeFilters ? ` (${activeFilters})` : ""}</span>
        </button>
      </div>

      {#if panel === "time"}
        <div bind:this={panelEl} id="conn-time" class="animate-fade space-y-3 rounded-xl bg-tint/4 p-3">
          <!-- Day selection row -->
          <div class="flex items-start gap-1.5">
            <span class="w-[66px] shrink-0 text-[12px] leading-8 text-text-faint">Dzień:</span>
            <div class="flex min-w-0 flex-1 flex-wrap gap-1.5">
              <button type="button" onclick={handlePickToday} class={chip(dateMode === "today")}>Dziś</button>
              <button type="button" onclick={handlePickTomorrow} class={chip(dateMode === "tomorrow")}>Jutro</button>

              <!-- Custom date chip over the native picker. A tap lands on the transparent input, which covers the
                   chip's 40 px hit area above its ::after (iOS Safari opens it natively); Tab reaches only the button
                   under it, which opens the same picker, instead of the input's day, month, year and calendar stops -->
              <span class="{chip(dateMode === 'custom')} cursor-pointer select-none overflow-x-clip">
                <Icon icon={CalendarBlankIcon} class="text-[14px]" weight={dateMode === "custom" ? "fill" : "bold"} />
                <span aria-hidden="true">{dayChip}</span>
                <button
                  type="button"
                  onclick={openDatePicker}
                  class="absolute inset-0 rounded-[inherit]"
                  aria-label="{dayChip}: wybierz inną datę połączenia"
                ></button>
                <input
                  bind:this={dateInput}
                  type="date"
                  tabindex="-1"
                  aria-hidden="true"
                  min={todayStr}
                  value={selectedDate}
                  onclick={openDatePicker}
                  onchange={onDateChange}
                  class="absolute inset-x-0 -top-1 z-[1] h-[calc(100%+0.5rem)] w-full min-w-0 cursor-pointer opacity-0"
                />
              </span>
            </div>
          </div>

          <!-- When: now, leave at or arrive by; the time and its nudges only for a set time -->
          <div class="space-y-2">
            <div class="flex items-center gap-1.5">
              <span class="w-[66px] shrink-0 text-[12px] text-text-faint">Czas:</span>
              <div class="min-w-0 flex-1 md:max-w-sm">
                <Segmented
                  label="Czas podróży"
                  value={when}
                  options={dateMode === "today" ? WHEN_TODAY : WHEN_LATER}
                  onChange={pickWhen}
                />
              </div>
            </div>
            {#if when !== "now"}
              <div class="flex flex-wrap items-center gap-1.5 pl-[72px]">
                <TimeInput24H
                  {hour}
                  {minute}
                  onChange={(h, m) => {
                    hour = h;
                    minute = m;
                    timeMode = "custom";
                    connections = null;
                  }}
                  onBlur={handleTimeBlur}
                />
                <button
                  type="button"
                  onclick={() => handleAddMinutes(-15)}
                  class="{CHIP} {CHIP_OFF} px-2.5 tabular-nums"
                  aria-label="15 minut wcześniej"
                >
                  −15 min
                </button>
                <button
                  type="button"
                  onclick={() => handleAddMinutes(15)}
                  class="{CHIP} {CHIP_OFF} px-2.5 tabular-nums"
                  aria-label="15 minut później"
                >
                  +15 min
                </button>
              </div>
            {/if}
          </div>
          {@render done()}
        </div>
      {:else if panel === "options"}
        <div bind:this={panelEl} id="conn-options" class="animate-fade space-y-3 rounded-xl bg-tint/4 p-3">
          <div class="flex items-center gap-1.5">
            <span class="w-[66px] shrink-0 text-[12px] text-text-faint">Przesiadki:</span>
            <div class="min-w-0 flex-1 md:max-w-sm">
              <Segmented
                label="Najwięcej przesiadek"
                value={maxTransfers == null ? "any" : String(maxTransfers)}
                options={TRANSFER_CAPS}
                onChange={(id) => {
                  maxTransfers = id === "any" ? null : Number(id);
                  connections = null;
                }}
              />
            </div>
          </div>

          <!-- Filter chips row -->
          <div class="flex items-start gap-1.5">
            <span class="w-[66px] shrink-0 text-[12px] leading-8 text-text-faint">Filtry:</span>
            <div class="flex min-w-0 flex-1 flex-wrap gap-1.5">
              <!-- Min 5 min transfer buffer (when transfers are allowed) -->
              {#if !directOnly}
                <button
                  type="button"
                  onclick={() => {
                    minTransfer5 = !minTransfer5;
                    connections = null;
                  }}
                  class={chip(minTransfer5)}
                  aria-pressed={minTransfer5}
                  title="Filtruj połączenia z bezpiecznym czasem na przesiadkę (min. 5 minut)"
                >
                  <Icon icon={ShieldCheckIcon} class="text-[14px]" weight={minTransfer5 ? "fill" : "bold"} />
                  <span>Bezpieczna przesiadka (5 min)</span>
                  {#if minTransfer5}<Icon icon={CheckIcon} class="animate-pop text-[13px]" />{/if}
                </button>
              {/if}

              <!-- Sort order chip: each tap steps to the next order -->
              <button
                type="button"
                onclick={() => {
                  sortBy = nextSort.id;
                  connections = null;
                }}
                class={chip(sortBy !== "departure")}
                title={`${sort.title}. Dotknij: ${nextSort.label.toLowerCase()}`}
              >
                <Icon icon={sort.icon} class="text-[14px]" weight={sortBy !== "departure" ? "fill" : "bold"} />
                <span>{sort.label}</span>
              </button>
            </div>
          </div>

          {#if modes.length > 1}
            <div class="flex items-start gap-1.5" role="group" aria-label="Pomiń środki transportu">
              <span class="w-[66px] shrink-0 text-[12px] leading-8 text-text-faint">Bez:</span>
              <div class="flex min-w-0 flex-1 flex-wrap gap-1.5">
                {#each modes as m (m.type)}
                  {@const on = avoidTypes.includes(m.type)}
                  <button
                    type="button"
                    onclick={() => {
                      avoidTypes = toggled(avoidTypes, m.type);
                      connections = null;
                    }}
                    class={chip(on)}
                    aria-pressed={on}
                    title={on ? `Uwzględnij: ${m.label}` : `Pomiń: ${m.label}`}
                  >
                    <span class="text-[14px]">
                      <ModeIcon mode={m.mode} weight={on ? "fill" : "bold"} />
                    </span>
                    <span class={on ? "line-through" : undefined}>{m.label}</span>
                  </button>
                {/each}
              </div>
            </div>
          {/if}

          {#if avoidLines.length > 0 || answerLines.length > 1}
            <div class="flex items-start gap-1.5" role="group" aria-label="Pomiń linie">
              <span class="w-[66px] shrink-0 text-[12px] leading-8 text-text-faint">Pomiń:</span>
              <div class="flex min-w-0 flex-1 flex-wrap gap-1.5">
                {#each [...avoidLines, ...answerLines.filter((l) => !avoidLines.includes(l))].slice(0, AVOID_CHIPS) as line (line)}
                  {@const on = avoidLines.includes(line)}
                  <button
                    type="button"
                    onclick={() => {
                      avoidLines = toggled(avoidLines, line);
                      connections = null;
                    }}
                    class="{chip(on)} tabular-nums"
                    aria-pressed={on}
                    title={on ? `Uwzględnij linię ${line}` : `Pomiń linię ${line}`}
                  >
                    <span class={on ? "line-through" : undefined}>{line}</span>
                  </button>
                {/each}
              </div>
            </div>
          {/if}

          {#if fromGeo || toGeo}
            <div class="flex items-start gap-1.5" role="group" aria-label="Jak daleko do przystanku">
              <span class="w-[66px] shrink-0 text-[12px] leading-8 text-text-faint">Dojście:</span>
              <div class="flex min-w-0 flex-1 flex-wrap gap-1.5">
                {#each WALK_OPTIONS as m (m)}
                  <button
                    type="button"
                    onclick={() => {
                      walkM = m;
                      connections = null;
                      try {
                        window.localStorage.setItem(WALK_KEY, String(m));
                      } catch {
                        /* private mode: the choice lasts for this modal only */
                      }
                    }}
                    class={chip(walkM === m)}
                    aria-pressed={walkM === m}
                    title={`Przystanki do ${fmtWalk(m)} w linii prostej`}
                  >
                    <Icon icon={PersonSimpleWalkIcon} class="text-[14px]" weight={walkM === m ? "fill" : "bold"} />
                    <span>do {fmtWalk(m)}</span>
                  </button>
                {/each}
              </div>
            </div>
          {/if}
          {@render done()}
        </div>
      {/if}
    </div>

    {#snippet done()}
      <div class="flex justify-end">
        <button type="button" onclick={closePanel} class="{CTA} h-10 text-[13px]">Gotowe</button>
      </div>
    {/snippet}

    {#snippet routeList(title: string, list: typeof quickRoutes, icon: IconDef)}
      {#if list.length > 0}
        <div class="mb-2">
          <p class="mb-1.5 px-1 text-[12px] font-medium text-text-faint">{title}</p>
          <ul>
            {#each list as r (r.key)}
              <li>
                <button
                  type="button"
                  onclick={() => applyRoute(r.from, r.to, r.fromName, r.toName)}
                  class="tap-row flex min-h-11 w-full items-center gap-3 rounded-xl px-3 py-2 text-left hover:bg-tint/6 active:bg-tint/10"
                >
                  <Icon {icon} class="w-4 shrink-0 text-[15px] text-primary" />
                  <span class="flex min-w-0 items-center gap-1.5 text-[14px] text-text">
                    <span class="truncate">{r.fromName}</span>
                    <Icon icon={ArrowRightIcon} size="0.88em" class="shrink-0" />
                    <span class="sr-only">do</span>
                    <span class="truncate">{r.toName}</span>
                  </span>
                </button>
              </li>
            {/each}
          </ul>
        </div>
      {/if}
    {/snippet}

    <!-- Modal body -->
    <div transition:morph|global={2} class="kb-scroll px-3 pb-[calc(env(safe-area-inset-bottom,0px)+1.25rem)] md:min-h-0 md:flex-1 md:overflow-y-auto md:pb-4 md:pt-3">
      <!-- Autocomplete suggestion list when user is picking stops -->
      {#if activeInput}
        {@const target = activeInput}
        {@const typed = (target === "from" ? fromQuery : toQuery).trim()}
        <div>
          <p class="mb-1.5 px-1 text-[12px] font-medium text-text-faint">
            {assign
              ? `Ustaw: ${SLOT_LABEL[assign]}. Wybierz ${target === "from" ? "przystanek, adres lub lokalizację" : "przystanek lub adres"}`
              : target === "from"
                ? "Wybierz przystanek początkowy"
                : "Wybierz przystanek docelowy"}
          </p>
          {#if !typed}
            {#each PLACE_SLOTS as { slot, label, icon } (slot)}
              {@const p = places[slot]}
              {@const setting = assign === slot}
              <div class="flex items-center gap-1">
                <button
                  type="button"
                  onclick={() => (p && !setting ? applyPlace(p, target, label) : (assign = setting ? null : slot))}
                  class="tap-row flex min-h-11 min-w-0 flex-1 items-center gap-3 rounded-xl px-3 py-2 text-left hover:bg-tint/6 active:bg-tint/10"
                >
                  <Icon {icon} class="w-4 shrink-0 text-[15px] text-primary" weight={p ? "fill" : "bold"} />
                  <span class="min-w-0">
                    <span class="block truncate text-[14px] text-text">{label}</span>
                    <span class="block truncate text-[12px] text-text-faint">
                      {setting ? "Wybierz poniżej" : p ? placeName(p) : "Dotknij, aby ustawić"}
                    </span>
                  </span>
                </button>
                {#if p}
                  <button
                    type="button"
                    onclick={() => (assign = setting ? null : slot)}
                    aria-pressed={setting}
                    class={chip(setting)}
                  >
                    {setting ? "Anuluj" : "Zmień"}
                  </button>
                {/if}
              </div>
            {/each}
          {/if}
          {#if target === "from" && onLocate && !fromQuery.trim() && (!assign || geoPos)}
            <button
              type="button"
              onclick={handlePickGeo}
              class="tap-row flex min-h-11 w-full items-center gap-3 rounded-xl px-3 py-2 text-left hover:bg-tint/6 active:bg-tint/10"
            >
              <Icon icon={CrosshairIcon} class="w-4 shrink-0 text-[15px] text-primary" weight="bold" />
              <span class="min-w-0">
                <span class="block truncate text-[14px] text-text">Moja lokalizacja</span>
                <span class="block text-[12px] text-text-faint">
                  {geoStatus === "denied"
                    ? "Brak zgody na lokalizację w przeglądarce"
                    : `Ze wszystkich przystanków do ${fmtWalk(walkM)} od Ciebie`}
                </span>
              </span>
            </button>
          {/if}
          {#if target === "from" && !typed && !assign}
            {@render routeList("Zapisane trasy", quickRoutes, PathIcon)}
            {@render routeList("Ostatnie wyszukiwania", recentRoutes, ClockIcon)}
          {/if}
          {#if suggestions.length === 0}
            {#if typed && addrHits.length === 0}
              <p class="py-8 text-center text-[13px] text-text-faint">Nie znaleziono pasujących przystanków.</p>
            {/if}
          {:else}
            <ul>
              {#each suggestions as item (item.s.id)}
                <li>
                  <button
                    type="button"
                    onclick={() => handlePickStop(item.s, target)}
                    class="tap-row flex min-h-11 w-full items-center justify-between rounded-xl px-3 py-2 text-left hover:bg-tint/6 active:bg-tint/10"
                  >
                    <span class="flex min-w-0 items-center gap-3">
                      <span class="grid w-4 shrink-0 place-items-center text-[14px] text-primary" aria-hidden="true">
                        {#if item.fav}
                          <StarIcon filled />
                        {:else if item.s.rail}
                          <Icon icon={TrainIcon} class="text-text-faint" weight="fill" />
                        {:else}
                          <span class="h-1.5 w-1.5 rounded-full bg-tint/25"></span>
                        {/if}
                      </span>
                      <span class="min-w-0">
                        <span class="block truncate text-[14px] text-text">{displayStopName(item.label)}</span>
                        {#if item.city !== city}
                          <span class="block truncate text-[12px] text-text-faint">{CITY[item.city].name}</span>
                        {/if}
                      </span>
                    </span>
                    {#if item.dist != null}
                      <span class="ml-2 shrink-0 text-[12px] tabular-nums text-text-faint">
                        {formatDistance(item.dist)}
                      </span>
                    {/if}
                  </button>
                </li>
              {/each}
            </ul>
          {/if}
          {#if addrHits.length > 0}
            <p class="mb-1.5 mt-3 px-1 text-[12px] font-medium text-text-faint">Adresy i miejsca (OpenStreetMap)</p>
            <ul>
              <!-- keyed like the server dedupes them: two hits can share a point, and a duplicate key throws here -->
              {#each addrHits as h (`${h.name}|${h.detail}`)}
                <li>
                  <button
                    type="button"
                    onclick={() => {
                      const pt = { lat: h.lat, lon: h.lon, label: h.detail ? `${h.name}, ${h.detail}` : h.name };
                      if (target === "from") pickOrigin(pt);
                      else pickDest(pt);
                    }}
                    class="tap-row flex min-h-11 w-full items-center gap-3 rounded-xl px-3 py-2 text-left hover:bg-tint/6 active:bg-tint/10"
                  >
                    <Icon icon={MapPinIcon} class="w-4 shrink-0 text-[15px] text-text-faint" />
                    <span class="min-w-0">
                      <span class="block truncate text-[14px] text-text">{h.name}</span>
                      {#if h.detail}<span class="block truncate text-[12px] text-text-faint">{h.detail}</span>{/if}
                    </span>
                  </button>
                </li>
              {/each}
            </ul>
          {/if}
        </div>
      {:else if fromGeo === "pending" && hasTo}
        <div class="px-4 py-10 text-center animate-fade">
          <span class="mx-auto grid h-12 w-12 place-items-center rounded-full bg-tint/5 text-[22px] text-text-faint">
            <Icon icon={CrosshairIcon} />
          </span>
          <p class="mt-3 text-[14px] font-medium text-text">
            {geoFailed ? "Brak lokalizacji" : "Ustalanie Twojej lokalizacji…"}
          </p>
          {#if geoFailed}
            <p class="mx-auto mt-1 max-w-sm text-[13px] text-text-mute">
              Zezwól na lokalizację w przeglądarce albo wybierz przystanek początkowy.
            </p>
          {/if}
        </div>
      {:else if loading}
        <!-- Loading skeletons, shaped like the result cards -->
        <div aria-hidden="true" class="space-y-2">
          {#each [1, 2, 3] as i (i)}
            <div class="space-y-3 rounded-[20px] bg-surface-2 px-4 pb-[13px] pt-3.5">
              <div class="flex items-center justify-between">
                <div class="skeleton h-5 w-32"></div>
                <div class="skeleton h-5 w-20 rounded-full"></div>
              </div>
              <div class="flex gap-2">
                <div class="skeleton h-7 w-9 rounded-lg"></div>
                <div class="skeleton h-7 w-28"></div>
              </div>
            </div>
          {/each}
        </div>
      {:else if connErr}
        <ErrorState
          onRetry={handleRefresh}
          message={connErr === "warming" ? GZM_LOADING : connErr === "busy" ? "Wyszukiwarka jest teraz zajęta, spróbuj za kilka sekund." : undefined}
        />
      {:else if connections}
        {#if cards.length === 0}
          <div class="px-4 py-10 text-center animate-fade">
            <span class="mx-auto grid h-12 w-12 place-items-center rounded-full bg-tint/5 text-[22px] text-text-faint">
              <Icon icon={BusIcon} />
            </span>
            <div class="mt-3">
              <p class="text-[14px] font-medium text-text">
                {directOnly ? "Brak bezpośrednich połączeń" : "Brak dostępnych połączeń"}
              </p>
              <p class="mx-auto mt-1 max-w-sm text-[13px] text-text-mute">
                {directOnly
                  ? "W rozkładzie nie ma bezpośredniego połączenia na wybraną godzinę. Spróbuj wyłączyć filtr, aby zobaczyć połączenia z przesiadką."
                  : fromGeo
                    ? `Z przystanków do ${fmtWalk(walkM)} od ${fromGeo !== "pending" && fromGeo.label ? "tego miejsca" : "Ciebie"} nie ma połączenia na wybraną godzinę.`
                    : toGeo
                      ? `Do przystanków do ${fmtWalk(walkM)} od celu nie ma połączenia na wybraną godzinę.`
                      : arriveBy
                        ? `Brak połączeń z przyjazdem do ${hour}:${minute} tego dnia.`
                        : dateMode === "today"
                          ? timeMode === "now"
                            ? "Brak dalszych kursów na dziś. Sprawdź połączenia na jutro."
                            : `Brak dalszych kursów na dziś od godziny ${hour}:${minute}. Sprawdź połączenia na jutro.`
                          : "Brak kursów w rozkładzie jazdy na wybrany dzień i godzinę."}
              </p>
            </div>
            <div class="flex flex-wrap justify-center gap-2 pt-5">
              {#if directOnly}
                <button
                  type="button"
                  onclick={() => {
                    maxTransfers = null;
                    connections = null;
                  }}
                  class="{CTA} h-10 text-[13px]"
                >
                  Pokaż z przesiadkami
                </button>
              {/if}
              {#if dateMode === "today"}
                <button
                  type="button"
                  onclick={handlePickTomorrow}
                  class="tap inline-flex h-10 items-center rounded-full bg-tint/8 px-4 text-[13px] font-medium text-text hover:bg-tint/12"
                >
                  Szukaj na jutro
                </button>
              {/if}
            </div>
          </div>
        {:else}
          <div class="space-y-2.5">
            <div class="flex items-center justify-between px-1">
              <p class="text-[12px] font-medium text-text-faint">
                {connections.length ? `Znalezione połączenia (${connections.length})` : "Najszybciej pieszo"}
              </p>
              <div class="flex items-center gap-2">
                {#if curRoute}
                  {@const saved = hasRoute(places, curRoute)}
                  {@const route = curRoute}
                  <button
                    type="button"
                    onclick={() => toggleRoute(city, route)}
                    aria-pressed={saved}
                    class="{chip(saved)} text-[12px]"
                  >
                    <span class="text-[13px]">
                      <StarIcon filled={saved} />
                    </span>
                    <span>{saved ? "Zapisana trasa" : "Zapisz trasę"}</span>
                  </button>
                {/if}
                <button
                  type="button"
                  onclick={handleRefresh}
                  aria-label="Odśwież połączenia"
                  title="Odśwież"
                  class="{CHIP} {CHIP_OFF} px-2.5"
                >
                  <Icon icon={ArrowsClockwiseIcon} class="text-[14px]" />
                </button>
              </div>
            </div>

            <!-- Earlier connections button; a walk alone has no earlier or later -->
            {#if connections.length}
              <div class="flex justify-center">
                <button type="button" onclick={handleEarlierConnections} class="{CHIP} {CHIP_OFF} px-4">
                  <Icon icon={CaretUpIcon} class="text-[13px]" />
                  <span>Wcześniejsze połączenia</span>
                </button>
              </div>
            {/if}

            <!-- one entrance per result list: every search, refresh and earlier / later page mounts a new list -->
            <div class="stagger space-y-2">
              {#each cards as conn, idx (`${conn.departureTime}-${conn.arrivalTime}-${idx}`)}
                {@const startPole = conn.legs[0]?.fromStopName ?? ""}
                <!-- the last ride ends short of the searched stop: where to get off -->
                {@const endPole = conn.egressTo?.stopId ? (conn.legs.at(-1)?.toStopName ?? "") : ""}
                <!-- the exact pole when the search named a whole stop (GZM) or a location -->
                {@const showPole =
                  !!startPole && (!!fromGeo || (!!fromStop && normalizeText(startPole) !== normalizeText(stopLabel(fromStop))))}
                <!-- the bus on the map, else the delay the search boarded it with -->
                {@const delays = conn.legs.map((l) => legVehicle(l, conn.date, vix)?.delay ?? l.delaySec ?? null)}
                <!-- the whole card opens the journey: its map, timeline and leg tabs are the details -->
                <button
                  type="button"
                  onclick={() => {
                    if (onSelectConnection) onSelectConnection(conn, null);
                    else if (fromStop) onSelectStop(fromStop);
                    onClose();
                  }}
                  onmouseenter={() => (hovered = conn)}
                  onfocus={() => (hovered = conn)}
                  class="tap-row block w-full rounded-[20px] bg-surface-2 px-4 pb-[13px] pt-3.5 text-left hover:bg-[color-mix(in_srgb,var(--color-tint)_5%,var(--color-surface-2))] active:bg-[color-mix(in_srgb,var(--color-tint)_8%,var(--color-surface-2))]
                    {previewConn === conn ? 'ring-1 ring-primary/50' : ''}"
                >
                  <JourneySummary
                    it={conn}
                    {delays}
                    now={clock.current}
                    live={(conn.date ?? selectedDate) === todayStr}
                    dayLabel={conn.dayLabel || effectiveDayLabel}
                  />
                  {#if showPole}
                    <span class="mt-2 block truncate text-[12px] text-text-faint">
                      Odjazd z: <span class="font-medium text-text-mute">{displayStopName(startPole)}</span>
                    </span>
                  {/if}
                  {#if endPole}
                    <span class="{showPole ? 'mt-0.5' : 'mt-2'} block truncate text-[12px] text-text-faint">
                      Wysiadasz: <span class="font-medium text-text-mute">{displayStopName(endPole)}</span>
                    </span>
                  {/if}
                  {#if conn === onFoot && onFootFastest}
                    <span class="mt-2 block text-[12px] font-medium text-good">{walkNote}</span>
                  {/if}
                  {#if transferAtRisk(conn.legs, delays)}
                    <span class="mt-1 block text-[12px] font-medium text-late">Opóźnienie: możesz nie zdążyć na przesiadkę</span>
                  {/if}
                </button>
              {/each}
            </div>

            <!-- Later connections button -->
            {#if connections.length}
              <div class="flex justify-center py-1">
                <button type="button" onclick={handleLaterConnections} class="{CHIP} {CHIP_OFF} px-4">
                  <Icon icon={CaretDownIcon} class="text-[13px]" />
                  <span>Późniejsze połączenia</span>
                </button>
              </div>
            {/if}
          </div>
        {/if}
      {:else}
        <!-- Initial state before picking stops -->
        <div class="animate-fade">
          {@render routeList("Zapisane trasy", quickRoutes, PathIcon)}
          {@render routeList("Ostatnie wyszukiwania", recentRoutes, ClockIcon)}
          <div class="px-4 py-10 text-center">
            <span class="mx-auto grid h-12 w-12 place-items-center rounded-full bg-tint/5 text-[22px] text-text-faint">
              <Icon icon={PathIcon} />
            </span>
            <p class="mt-3 text-[14px] font-medium text-text">Wybierz przystanek początkowy i docelowy</p>
            <p class="mx-auto mt-1 max-w-sm text-[13px] text-text-mute">
              {region
                ? "Wyszukiwarka znajdzie najszybsze połączenia autobusem, tramwajem i pociągiem: Bielsko-Biała, Metropolia GZM i Koleje Śląskie."
                : `Wyszukiwarka znajdzie najszybsze połączenia komunikacją miejską: ${CITY[city].name}.`}
            </p>
          </div>
        </div>
      {/if}
    </div>
  </div>
  {#if grow}
    <!-- the route end's colour and icon over the page, fading through to it; at rest they are not seen -->
    <div aria-hidden="true" class="pointer-events-none absolute inset-0 bg-primary opacity-0" transition:morph|global={"veil"}></div>
    <span
      aria-hidden="true"
      class="pointer-events-none absolute left-0 top-0 grid size-6 place-items-center text-[24px] text-surface opacity-0"
      transition:morph|global={"icon"}
    >
      <Icon icon={PathIcon} weight="bold" />
    </span>
  {/if}
</div>
