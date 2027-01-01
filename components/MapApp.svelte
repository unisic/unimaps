<script lang="ts">
  import "leaflet/dist/leaflet.css";
  import { onMount, untrack } from "svelte";
  import { MediaQuery } from "svelte/reactivity";
  import { quintOut } from "svelte/easing";
  import { fade } from "svelte/transition";
  import L from "leaflet";
  import { fetchJSON, fetchRoute, getTrip, tripWarming, vehiclesClock, type GeoHit } from "@/lib/client/api";
  import { fetchNewerShape, loadShapeLatest } from "@/lib/client/shapes";
  import { projectStopsAlong, slicePolyline, smoothRoute } from "@/lib/shared/polyline";
  import { peekVehicleAnimator } from "@/lib/client/vehicleAnimator";
  import { holdWakeLock } from "@/lib/client/wakeLock";
  import { adjustStopRoutePoint, injectDetourPoints } from "@/lib/client/detours";
  import { adoptStopIds } from "@/lib/client/favorites";
  import { arrivedSecs, displayStopName, operatorColor, tripTimeMatchesStop } from "@/lib/client/format";
  import { makeJourneyPinIcon, makeUserLocationIcon } from "@/lib/client/leafletIcons";
  import { hasCanvasHitAt, setCanvasPickHandler, type MapPick } from "@/lib/client/canvasHit";
  import { getDevicePerf } from "@/lib/client/devicePerf";
  import { panMotion, prefersReducedMotion } from "@/lib/client/motion";
  import { focusPoint, glideTo, installSmoothZoom, isLockMove, lockOn } from "@/lib/client/mapGlide";
  import { getSmoothMotion } from "@/lib/client/smoothMotion";
  import { haversineMeters, nearestStops } from "@/lib/client/geo";
  import { distinctRoutes, legCity, legMode } from "@/lib/client/journey";
  import { newerClock, RAIL_NET, railNewsOn, railPollOn, stopsBBox, type BBox } from "@/lib/client/railOverlay";
  import { provideRegionStops } from "@/lib/client/regionStops";
  import { setRailAnnouncements, type TripAlerts } from "@/lib/client/announcements";
  import { indexVehicles, legBus } from "@/lib/client/vehicleIndex";
  import type { LinePattern } from "@/lib/client/lineRoute";
  import { gzmStopKey } from "@/lib/shared/gzm-stop-key";
  import { resumeNewsPush } from "@/lib/client/alerts";
  import { CITY, GZM_LOADING, cityOfId, cityToOffer, declineOffer, getPageCity, offerDeclined, switchCity, withCity, type City } from "@/lib/client/city";
  import { isForeignAgency } from "@/lib/shared/cities";
  import { isFleetCity } from "@/lib/client/fleet";
  import { prefetchFavoriteTimetables } from "@/lib/client/timetable";
  import { courseStep } from "@/lib/client/tripCourse";
  import { buildSearch, EMPTY_URL_STATE, historyStep, parseUrlState, type UrlState } from "@/lib/client/urlState";
  import { schedTripKey, vehicleTripKey } from "@/lib/shared/departures";
  import type { StatusBody } from "@/lib/shared/status";
  import { appOutdated, NATIVE, pageUrl } from "@/lib/client/native";
  import { outageText } from "@/lib/client/outage";
  import type {
    ConnectionItinerary,
    JourneyLegResolved,
    JourneyView as JourneyViewState,
    LatLng,
    LineInfo,
    ShapeStatus,
    Stop,
    Trip,
    TripExecutionResponse,
    TripTime,
    TripStopResolved,
    TripView,
    Vehicle,
  } from "@/lib/client/types";
  import { useGeolocation, useRailVehicles, useStops, useVehicles } from "@/components/hooks.svelte";
  import { SNAP_COVER, markBack, openSheetCover } from "@/components/sheet";
  import { BASE_LAYERS, RASTER_FALLBACK, type BaseLayerId, type BasemapStatus, type OperatorFilter, type TopBarSearchHandle } from "@/components/topbar";
  import AnnouncementsSheet from "@/components/AnnouncementsSheet.svelte";
  import ConnectionsModal from "@/components/ConnectionsModal.svelte";
  import type { ConnectionsModalProps } from "@/components/ConnectionsModal.svelte";
  import Toast from "@/components/Toast.svelte";
  import BottomNav, { type NavTab } from "@/components/BottomNav.svelte";
  import FavoritesView from "@/components/FavoritesView.svelte";
  import SettingsView from "@/components/SettingsView.svelte";
  import MapPicker from "@/components/MapPicker.svelte";
  import type { PlaceSlot } from "@/lib/client/places";
  import LineLayer from "@/components/LineLayer.svelte";
  import LineView, { forgetLineView } from "@/components/LineView.svelte";
  import NearbyView from "@/components/NearbyView.svelte";
  import LocateButton from "@/components/LocateButton.svelte";
  import NearbyButton from "@/components/NearbyButton.svelte";
  import PlacePills from "@/components/PlacePills.svelte";
  import RouteButton from "@/components/RouteButton.svelte";
  import TopBar from "@/components/TopBar.svelte";
  import StopView from "@/components/StopView.svelte";
  import TripPanel from "@/components/TripView.svelte";
  import JourneyView from "@/components/JourneyView.svelte";
  import VehicleLayer from "@/components/VehicleLayer.svelte";
  import StopsLayer from "@/components/StopsLayer.svelte";
  import TripLayer from "@/components/TripLayer.svelte";
  import JourneyLayer from "@/components/JourneyLayer.svelte";
  import JourneyAltLayer from "@/components/JourneyAltLayer.svelte";
  import VectorBaseLayer from "@/components/VectorBaseLayer.svelte";

  const NOT_STARTED = "Pojazd jeszcze nie wyruszył";
  const OFF_TRIP = "Pojazd poza kursem";
  const SCHEDULED = "Pozycja z rozkładu, metro nie podaje GPS";
  const TRIP_REFRESH_MS = 30_000;
  /** back in a hidden tab: a timeline older than this is fetched at once instead of on the next tick */
  const TRIP_CATCHUP_MS = 10_000;
  /** a road match takes ~1.1 s per 9 shape points on the public OSRM (line 27: 19 requests, ~21 s) */
  const MATCH_POLL_MS = 1000;
  const MATCH_POLLS = 100;
  const LAYER_KEY = "kb:baseLayer";
  /** the CSS glide of a vehicle marker to its next fix (globals.css .veh-marker) */
  const MARKER_GLIDE_MS = 900;
  /* road geometry is routed server-side with OSRM: its usage policy asks for credit */
  const OSRM_CREDIT =
    '<span class="credit-row">Trasy: <a href="https://project-osrm.org/" target="_blank" rel="noopener noreferrer">OSRM</a>, piesze: <a href="https://routing.openstreetmap.de/about.html" target="_blank" rel="noopener noreferrer">FOSSGIS</a> (<a href="https://www.openstreetmap.org/fixthemap" target="_blank" rel="noopener noreferrer">popraw mapę</a>)</span>';

  type LastRequest =
    | { kind: "live"; execId: string; tripId: string | number | null; stop: Stop | null }
    | { kind: "static"; tripId: string | number; stop: Stop | null; stopPlanTs?: number };

  const CREDITS_SEEN = "kb:creditsSeen";
  /** The OSMF attribution guidelines let the credit line collapse to an "i" in its corner after 5 s or
   *  the first touch of the map; a tap (or Enter) on the "i" opens it again until the next touch, a tap on the card
   *  beside its links or Escape. Once it
   *  has collapsed in this browser (`kb:creditsSeen`), a later load starts collapsed: the line is not shown
   *  on every visit, and the "i" and the settings keep the licences one tap away. */
  function collapseAttribution(map: L.Map): () => void {
    const el = map.getContainer().querySelector<HTMLElement>(".leaflet-control-attribution");
    if (!el) return () => {};
    const mapEl = map.getContainer();
    const set = (collapsed: boolean) => {
      if (el.classList.contains("is-collapsed") === collapsed) return;
      el.classList.toggle("is-collapsed", collapsed);
      if (collapsed) {
        try {
          localStorage.setItem(CREDITS_SEEN, "1");
        } catch {
          /* storage blocked: the line shows again on the next load */
        }
        el.tabIndex = 0;
        el.setAttribute("role", "button");
        el.setAttribute("aria-label", "Pokaż źródła mapy");
      } else {
        el.removeAttribute("tabindex");
        el.removeAttribute("role");
        el.removeAttribute("aria-label");
      }
    };
    const onMapInput = (e: Event) => {
      if (!el.contains(e.target as Node)) set(true);
    };
    const onClick = (e: MouseEvent) => {
      if (!el.classList.contains("is-collapsed")) {
        if (!(e.target as Element).closest("a")) set(true);
        return;
      }
      e.preventDefault();
      set(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !el.classList.contains("is-collapsed")) {
        e.preventDefault();
        set(true);
        el.focus();
        return;
      }
      if (!el.classList.contains("is-collapsed") || (e.key !== "Enter" && e.key !== " ")) return;
      e.preventDefault();
      set(false);
      el.querySelector("a")?.focus();
    };
    let seen = false;
    try {
      seen = localStorage.getItem(CREDITS_SEEN) === "1";
    } catch {
      /* storage blocked: shown expanded first, as on a first visit */
    }
    if (seen) set(true);
    const timer = seen ? undefined : setTimeout(() => set(true), 5000);
    mapEl.addEventListener("pointerdown", onMapInput, { passive: true });
    mapEl.addEventListener("wheel", onMapInput, { passive: true });
    el.addEventListener("click", onClick);
    el.addEventListener("keydown", onKey);
    return () => {
      clearTimeout(timer);
      mapEl.removeEventListener("pointerdown", onMapInput);
      mapEl.removeEventListener("wheel", onMapInput);
      el.removeEventListener("click", onClick);
      el.removeEventListener("keydown", onKey);
      set(false);
    };
  }

  /* a non-interactive marker created once, then moved and re-iconed in place (no pop replay); null removes it */
  function placeMarker(
    map: L.Map,
    cur: L.Marker | null,
    at: L.LatLngTuple | null,
    icon: L.DivIcon,
    zIndexOffset = 0,
  ): L.Marker | null {
    if (!at) {
      cur?.remove();
      return null;
    }
    if (!cur) return L.marker(at, { icon, interactive: false, keyboard: false, zIndexOffset }).addTo(map);
    cur.setLatLng(at);
    if (cur.options.icon !== icon) cur.setIcon(icon);
    return cur;
  }

  function loadingTrip(
    gen: number,
    isLive: boolean,
    stop: Stop | null,
    note: string | null,
    execId: string | null,
    tripId: string | number | null = null,
    line = "…",
  ): TripView {
    return {
      gen,
      isLive,
      status: "loading",
      note,
      line,
      direction: "",
      rawTimes: [],
      stops: [],
      vehicle: null,
      vti: null,
      stop,
      routed: null,
      execId,
      tripId,
    };
  }

  /* fixed for the page life: switching city is a full navigation */
  const city = getPageCity();
  const cityCfg = CITY[city];
  const vehQ = useVehicles();
  const stopsQ = useStops();
  const stops = $derived(stopsQ.data?.stops ?? []);
  /* favourite stops' timetables saved for offline use, once a day, when the first load has settled */
  const stopsReady = $derived(stops.length > 0);
  $effect(() => {
    if (!stopsReady) return;
    const run = () => void prefetchFavoriteTimetables();
    if (typeof requestIdleCallback === "function") {
      const id = requestIdleCallback(run, { timeout: 10_000 });
      return () => cancelIdleCallback(id);
    }
    const t = setTimeout(run, 3000);
    return () => clearTimeout(t);
  });
  onMount(() => {
    resumeNewsPush(city);
  });
  /* the rail overlay (lib/client/railOverlay.ts): its stations once per page (ETag-revalidated like the page's),
     its trains every 10 s while the view, padded by a quarter, touches the network in a shown tab */
  const railStopsQ = useStops(RAIL_NET);
  const railStops = $derived(railStopsQ.data?.stops ?? []);
  const railBox = $derived(stopsBBox(railStops));
  /* the page's stops and the rail stations, for what looks for the nearest stop (Nearby, the point menu's label) */
  const allStops = $derived(railStops.length ? stops.concat(railStops) : stops);
  let view = $state.raw<BBox | null>(null);
  let tabHidden = $state(document.hidden);
  onMount(() => {
    const onVis = () => (tabHidden = document.hidden);
    document.addEventListener("visibilitychange", onVis);
    return () => document.removeEventListener("visibilitychange", onVis);
  });
  const railOn = $derived(railPollOn(view, railBox, tabHidden));
  const railVehQ = useRailVehicles(() => railOn);
  const railVehicles = $derived(railVehQ.vehicles);
  /* the connection search of a region page reuses the loaded stations instead of fetching a copy */
  $effect(() => {
    if (railStops.length && !railStopsQ.data?.partial) provideRegionStops(RAIL_NET, railStops);
  });
  const railNews = $derived(railNewsOn(cityCfg.center, railBox));
  // decided once the stations' extent is known (or failed): "Utrudnienia" holds its first fetch until then
  $effect(() => {
    if (railBox || railStopsQ.error !== undefined) setRailAnnouncements(railNews);
  });
  /* the whole fleet, the page's poll then the trains: the animator's one feed and every lookup (trip tracking, the
     sheets, the search); the markers are two layers, each reconciling only its own poll. The merged array gets its
     own clock entry (vehiclesClock is keyed by array identity): the newer poll's, the one that just changed it */
  const ownVehicles = $derived(vehQ.data?.vehicles ?? []);
  const vehicles = $derived.by(() => {
    const own = ownVehicles;
    const rail = railVehicles;
    if (!rail.length) return own;
    const all = own.concat(rail);
    const clock = newerClock(vehiclesClock.get(own), vehiclesClock.get(rail));
    if (clock) vehiclesClock.set(all, clock);
    return all;
  });
  const desktopQuery = new MediaQuery("(min-width: 768px)", false);
  const desktop = $derived(desktopQuery.current);

  let mapEl: HTMLDivElement | undefined = $state();
  let map = $state.raw<L.Map | null>(null);
  let selectedStop = $state.raw<Stop | null>(null);
  let stopsVisible = $state(true);
  let trip = $state.raw<TripView | null>(null);
  let journey = $state.raw<JourneyViewState | null>(null);
  let journeySeq = 0;
  /* desktop search results: the hovered (else first) card's route drawn under the panel */
  let preview = $state.raw<JourneyViewState | null>(null);
  /* an open journey's buses: the only fleet drawn under it (null = none known); keeps previous Set identity when unchanged */
  let prevJourneyBuses: ReadonlySet<string> | null = null;
  const journeyBuses = $derived.by(() => {
    if (!journey) {
      prevJourneyBuses = null;
      return null;
    }
    const idx = indexVehicles(vehicles);
    const { legs, date } = journey.itinerary;
    const ids = new Set(legs.flatMap((l) => legBus(l, date, idx)?.id ?? []));
    if (!ids.size) {
      prevJourneyBuses = null;
      return null;
    }
    if (prevJourneyBuses && prevJourneyBuses.size === ids.size && [...ids].every((id) => prevJourneyBuses!.has(id))) {
      return prevJourneyBuses;
    }
    prevJourneyBuses = ids;
    return ids;
  });
  /* an open stop's buses (its board's departures still ahead, StopView): the only fleet drawn while it is open;
     empty until its board loads, null with no stop open; keeps the Set identity while unchanged */
  const EMPTY_IDS: ReadonlySet<string> = new Set();
  /* one state for both, so `stopOnly` always depends on it (a plain stop id read first left it subscribed to nothing) */
  let stopBuses = $state.raw<{ stop: string; ids: ReadonlySet<string> } | null>(null);
  function setStopBuses(stop: string, ids: ReadonlySet<string>): void {
    const cur = stopBuses;
    if (cur && cur.stop === stop && cur.ids.size === ids.size && [...ids].every((id) => cur.ids.has(id))) return;
    stopBuses = { stop, ids };
  }
  let previewTimer: ReturnType<typeof setTimeout> | undefined;
  /* the last search's results: every distinct route is drawn muted under the chosen one (desktop search panel, an
     opened journey), a click on one opens it */
  let results = $state.raw<ConnectionItinerary[]>([]);
  /* the list the first preview was drawn for: that preview draws in, the hovered ones after it swap at once */
  let previewedFor: ConnectionItinerary[] | null = null;
  let vehMeta = $state.raw<Vehicle | null>(null);
  /* no style picked yet: the basemap follows the app theme (set by the pre-paint script in the page head) */
  const themeLayer = (): BaseLayerId => (document.documentElement.dataset.theme === "light" ? "kb" : "dark");
  let layerPicked = false;
  let baseLayer = $state<BaseLayerId>(
    (() => {
      try {
        const v = window.localStorage.getItem(LAYER_KEY);
        if (v && Object.hasOwn(BASE_LAYERS, v)) {
          layerPicked = true;
          return v as BaseLayerId;
        }
      } catch {
        /* private mode: ignore */
      }
      return themeLayer();
    })(),
  );
  /* basemap readiness: veil while loading; one silent remount-retry on failure,
     then swap to the raster fallback so the map never stays a blank void */
  let basemap = $state.raw<{ status: BasemapStatus; attempt: number }>({ status: "loading", attempt: 0 });
  const searchRef: { current: TopBarSearchHandle | null } = { current: null };
  let connModalOpen = $state(false);
  let connInitialFrom = $state.raw<Stop | null>(null);
  let connInitialPoint = $state.raw<ConnectionsModalProps["initialPoint"]>(null);
  /* the tab bar's route end the planner grows out of; null = it opens the usual way */
  let connFrom = $state.raw<DOMRect | null>(null);
  /* Dom / Praca from the map's pills or Ulubione: the planner opens towards it (or to save it when unset) */
  let connInitialSlot = $state<PlaceSlot | null>(null);
  /* the phone's tabs: Ustawienia and Ulubione are pages over the map; md+ the settings are TopBar's menu */
  let settingsOpen = $state(false);
  /* a phone's search input has focus: the tab bar gives its place to the search pill */
  let searching = $state(false);
  let favsOpen = $state(false);
  /* vehicles, stops and stations stacked under one tap on the map: the rider picks one from a list */
  let mapPicks = $state.raw<MapPick[] | null>(null);
  let annOpen = $state(false);
  /* the trip "Utrudnienia" was opened from: its own alerts and its network */
  let annCtx = $state.raw<TripAlerts | null>(null);
  /* a sheet over the trip or the journey: they stay mounted under it (the trip's announcer), hidden and inert */
  const tripCovered = $derived(annOpen && annCtx != null);
  const journeyCovered = $derived(tripCovered || trip != null);
  /* "W pobliżu": the bottom of the sheet stack. A stop, trip or journey opened from it covers it
     and closing that one comes back to it; back closes it last */
  let nearbyOpen = $state(false);
  /* an address picked in search: nearby is built around it instead of the user's position */
  let nearbyPlace = $state.raw<GeoHit | null>(null);
  /* line view (route, stops, today's timetable), opened from search: the bottom of the stack like nearby */
  let openLine = $state.raw<LineInfo | null>(null);
  /* its network: the page's, or the rail overlay's for a rail line from the search */
  let openLineCity = $state<City>(getPageCity());
  /* the line view's pattern drawn on the map (LineView reports it, cleared with the sheet) */
  let lineVariant = $state.raw<LinePattern | null>(null);
  /* MZK vehicle card over the map (side number). It has its own history entry: back closes
     the card and leaves the trip under it open. `cardOpen` is what the popstate listener reads. */
  let cardSide = $state<string | null>(null);
  /* the card's network: the open trip's (a train's card on any page) */
  let cardCity = $state<City>(getPageCity());
  let cardOpen: string | null = null;
  /* deep link parsed exactly once, before any state settles */
  const initialUrl: UrlState = parseUrlState(window.location.search);
  let operatorFilter = $state<OperatorFilter>("all");
  /* generation counter: every async trip step re-checks it, so a newer open (or a close) cancels an older one */
  let tripSeq = 0;
  let lastReq: LastRequest | null = null;
  /* the note an empty live open set on its trip, cleared when the refresh adopts the course */
  let emptyOpenNote: { gen: number; note: string } | null = null;
  let toastSeq = 0;
  let toast = $state.raw<{ id: number; text: string } | null>(null);
  let toastPaused = $state(false);
  /* in-flight /api/trip_execution fetch, aborted when a newer trip open (or a
     close) supersedes it, so rapid re-taps don't stack pending requests; the
     gen check still guards state, this just stops the wasted network work */
  let tripExecAbort: AbortController | null = null;
  const userIcon = makeUserLocationIcon();

  /* geolocation: the blue "you are here" dot follows the user once granted */
  const geo = useGeolocation();
  let wantFly = false;
  /* "Śledź moją lokalizację": the map pans to every fix until a drag (or the button) ends it */
  let geoFollow = $state(false);
  const geoFollowing = $derived(geoFollow && geo.status === "active");

  function setBaseLayer(id: BaseLayerId) {
    layerPicked = true;
    baseLayer = id;
    // switching styles gets a fresh vector attempt even after a raster fallback
    basemap = { status: "loading", attempt: 0 };
    try {
      window.localStorage.setItem(LAYER_KEY, id);
    } catch {
      /* private mode: ignore */
    }
  }

  /* a theme switch (Motyw, or the system setting followed live) takes the basemap along until a style is picked */
  onMount(() => {
    const root = document.documentElement;
    const obs = new MutationObserver(() => {
      const id = themeLayer();
      if (layerPicked || id === untrack(() => baseLayer)) return;
      baseLayer = id;
      basemap = { status: "loading", attempt: 0 };
    });
    obs.observe(root, { attributes: true, attributeFilter: ["data-theme"] });
    return () => obs.disconnect();
  });

  /* reported from the layer's own effects: untracked, so the status write never re-runs them */
  function handleBasemapStatus(s: BasemapStatus) {
    const prev = untrack(() => basemap);
    basemap =
      s === "failed" && prev.attempt === 0
        ? { status: "loading", attempt: 1 } // one silent retry: the key change remounts the GL layer
        : { ...prev, status: s };
  }

  /* fast stop lookup: by internal id and by designator */
  const stopsMaps = $derived.by(() => {
    const byId = new Map<string, Stop>();
    const byDesig = new Map<string, Stop>();
    // the rail overlay's stations too: a train's trip, a rail line and a station deep link resolve on any page
    for (const s of [...stops, ...railStops]) {
      byId.set(String(s.id), s);
      byDesig.set(String(s.designator), s);
      for (const old of s.aliases ?? []) {
        byId.set(old, s);
        byDesig.set(old, s);
      }
      if (s.kbId) byId.set(String(s.kbId), s);
      if (s.mzkId) byId.set(String(s.mzkId), s);
      if (s.kbDesignator) byDesig.set(String(s.kbDesignator), s);
      if (s.mzkDesignator) byDesig.set(String(s.mzkDesignator), s);
      if (s.symbol) {
        byDesig.set(`mzk:${s.symbol}`, s);
        byDesig.set(String(s.symbol), s);
      }
      // a station hub's extra MZK symbols have no stop of their own: an MZK trip calling there resolves to the hub
      for (const sym of s.mzkSymbol ? [s.mzkSymbol, ...(s.mzkSymbols ?? [])] : []) {
        byDesig.set(`mzk:${sym}`, s);
        byDesig.set(String(sym), s);
      }
    }
    return { byId, byDesig };
  });

  /* a favourite saved under an id its pole no longer goes by moves to the pole's own */
  $effect(() => adoptStopIds([...stops, ...railStops]));

  /* /api/stops is revalidated while the app stays open (an MZK list that arrived late, a better merge): the
     open stop follows its fresh record (by id, the designator changes when a stop becomes BOTH), so its
     badges and departure sources update; identical to `selectedStop` while the list is unchanged */
  const liveStop = $derived(selectedStop ? (stopsMaps.byId.get(selectedStop.id) ?? selectedStop) : null);
  /* the phone's tab bar shows over the bare map only: every sheet and the planner start where it would be */
  const navShown = $derived(
    !desktop && !favsOpen && !settingsOpen && !connModalOpen && !trip && !journey && !liveStop && !nearbyOpen && !openLine && !annOpen,
  );
  /* a phone's Ustawienia page; md+ the same flag opens TopBar's menu, which keeps no history entry */
  const settingsPage = $derived(settingsOpen && !desktop);
  /* "W pobliżu": a chip under a phone's pill, a button in the desktop column */
  const showNearby = $derived(
    geo.status === "active" && !nearbyOpen && !openLine && !trip && !journey && !liveStop && !annOpen,
  );
  /* a phone's toast: at the top edge, under the search sheet's field (16 + 12 + 44 + 8) or the chip row (17 + 34 + 8) */
  const phoneTop = $derived(searching ? 80 : showNearby && !settingsOpen ? 59 : 12);
  /* an open stop (its sheet on screen, no journey over it) is the only stop the map draws */
  const stopFocus = $derived(!journey && !journeyCovered ? liveStop : null);
  const stopOnly = $derived.by(() => {
    const buses = stopBuses;
    if (!stopFocus) return null;
    return buses?.stop === stopFocus.id ? buses.ids : EMPTY_IDS;
  });
  const placePinIcon = makeJourneyPinIcon("end");
  /* walking distance shown in the stop sheet; rounded so a GPS fix moving a few meters keeps the
     stop sheet unchanged, dropped past 3 km where walking stops being the plan */
  const walkM = $derived.by(() => {
    if (!liveStop || !geo.pos) return null;
    const d = haversineMeters(geo.pos.lat, geo.pos.lon, liveStop.lat, liveStop.lon);
    return d <= 3000 ? Math.round(d / 10) * 10 : null;
  });

  const filteredStops = $derived.by(() => {
    if (operatorFilter === "kb") return stops.filter((s) => (s.operator === "KB" && !s.agency) || s.operator === "BOTH");
    if (operatorFilter === "ski") return stops.filter((s) => s.skibus);
    if (operatorFilter === "mzk") return stops.filter((s) => s.operator === "MZK" || s.operator === "BOTH");
    return stops;
  });
  /* every marker of the stops layer: the operator filter is BB's, never the rail overlay's */
  const mapStops = $derived(railStops.length ? filteredStops.concat(railStops) : filteredStops);

  function showToast(text: string) {
    toastPaused = false;
    toast = { id: ++toastSeq, text };
  }
  function closeToast() {
    toastPaused = false;
    toast = null;
  }
  $effect(() => {
    if (!toast || toastPaused) return;
    const id = toast.id;
    const t = setTimeout(() => {
      if (toast?.id === id) toast = null;
    }, 6000);
    return () => clearTimeout(t);
  });

  /* the native app below public/app.json's minBuild (app/native.ts): sticky until closed for this page load */
  let updateClosed = $state(false);

  /* the rider is in another city than the open one: offer the switch, once per page load and never a declined pair */
  let cityOffer = $state<City | null>(null);
  let offerMade = false;
  function offerCityAt(lat: number, lon: number) {
    const c = offerMade ? null : cityToOffer(lat, lon, city);
    if (!c) return;
    offerMade = true;
    if (!offerDeclined(city, c)) cityOffer = c;
  }
  $effect(() => {
    const p = geo.pos;
    if (p) untrack(() => offerCityAt(p.lat, p.lon));
  });
  onMount(() => {
    // location already allowed: one coarse fix just for this check, no watch (the blue dot stays the rider's tap)
    void navigator.permissions
      ?.query({ name: "geolocation" })
      .then((perm) => {
        if (perm.state !== "granted") return;
        navigator.geolocation.getCurrentPosition(
          (p) => offerCityAt(p.coords.latitude, p.coords.longitude),
          () => {},
          { maximumAge: 600_000, timeout: 10_000 },
        );
      })
      .catch(() => {});
  });

  /* a carrier whose live data is down on its side (/api/status, swept at most every 2 min for everyone): shown
     until closed for this page load, checked again every 5 min while the tab is visible */
  let outage = $state<string | null>(null);
  let outageClosed = false;
  onMount(() => {
    const check = () => {
      if (outageClosed || document.hidden) return;
      // a cold sweep takes up to ~45 s, longer than the live-fetch timeout
      // history=0 keeps this poll light: no history body; an older server ignores the param
      fetchJSON<StatusBody>("/api/status?history=0", { timeoutMs: 60_000 })
        .then((b) => {
          if (!outageClosed) outage = outageText(b, city, cityCfg.agency);
        })
        .catch(() => {});
    };
    check();
    const t = setInterval(check, 300_000);
    return () => clearInterval(t);
  });

  function closeTrip() {
    tripSeq++;
    tripExecAbort?.abort();
    tripExecAbort = null;
    trip = null;
    vehMeta = null;
  }

  /** The trip's times matched to physical stops (a time with no known stop is left out). */
  function resolveTripStops(times: TripTime[], stop: Stop | null): TripStopResolved[] {
    const { byId, byDesig } = untrack(() => stopsMaps);
    const resolved: TripStopResolved[] = [];
    for (const t of times) {
      let c: Stop | undefined;
      if (t.designator != null) c = byId.get(String(t.designator));
      if (!c && t.place_id) c = byDesig.get(t.place_id);
      if (!c) continue;
      resolved.push({ t, s: c, selected: !!stop && tripTimeMatchesStop(t, stop) });
    }
    return resolved;
  }

  /** Resolve stop coords, publish trip state, then attach its road geometry:
   *  the server-stored shape when there is one, browser OSRM only while the
   *  server is still routing it, straight lines when it has none.
   *  `gen` guards every async step so a newer trip cancels this one. */
  async function buildTrip(
    gen: number,
    tripData: Trip | null,
    vehicle: { lat: number; lon: number } | null,
    vti: number | null,
    stop: Stop | null,
    isLive: boolean,
    note: string | null,
    execId: string | null,
    tripId: string | number | null = null,
    precomputedRoute?: LatLng[] | null,
    serverRoute?: { id?: string; status?: ShapeStatus; matching?: boolean } | null,
    arrived: (number | null)[] | null = null,
    predicted = false,
  ) {
    if (gen !== tripSeq) return;
    const times = tripData?.times ?? [];
    const resolved = resolveTripStops(times, stop);
    const pts: LatLng[] = resolved.map(({ s }): LatLng => adjustStopRoutePoint(s.id, [s.lat, s.lon]));
    const needRoute = pts.length >= 2;
    const { points: routePts, detour } = injectDetourPoints(pts, tripData?.line?.name, tripData?.direction);
    const tripNote = note ?? (detour ? detour.title : null);
    const initialRouted = precomputedRoute && precomputedRoute.length >= 2 ? precomputedRoute : null;
    trip = {
      gen,
      isLive,
      status: needRoute ? (initialRouted ? "ready" : "routing") : "ready",
      note: tripNote,
      line: tripData?.line?.name || "?",
      direction: tripData?.direction || "",
      rawTimes: times,
      stops: resolved,
      vehicle,
      vti,
      stop,
      routed: initialRouted,
      execId,
      tripId,
      operator: tripData?.operator,
      agency: tripData?.agency,
      shapeId: initialRouted ? (serverRoute?.id ?? null) : null,
      routeHint: serverRoute ?? null,
      arrived,
      tripName: tripData?.trip_name,
      canceled: tripData?.canceled,
      alerts: tripData?.alerts,
      ...(predicted ? { predicted: true } : {}),
      // set by openTripStatic on this gen's loading trip, kept across the rebuild
      ...(trip?.gen === gen && trip.stopPlanTs != null ? { stopPlanTs: trip.stopPlanTs } : {}),
    };
    if (initialRouted || !needRoute) return;
    let road: LatLng[] | null = null;
    let shapeId: string | null = null;
    if (serverRoute?.id && serverRoute.status === "road") {
      const sh = await loadShapeLatest(serverRoute.id);
      if (gen !== tripSeq) return;
      if (sh) {
        road = sh.pts;
        shapeId = sh.id;
      }
    }
    // browser OSRM only while the server hasn't routed this pattern yet
    // (or an older server that sends no status); "none" = no road geometry; a train is never snapped to roads
    if (!road && serverRoute?.status !== "none" && !CITY[cityOfId(execId ?? tripId)].rail) road = await fetchRoute(routePts);
    if (gen !== tripSeq) return;
    // road geometry when available; straight lines through the stops if not
    const routed = road && road.length >= 2 ? road : pts;
    if (trip?.gen === gen) trip = { ...trip, routed, status: "ready", shapeId };
  }

  /* a trip opened before /api/stops resolved published an empty timeline:
     rebuild it against the freshly loaded stop index (same gen, no refetch) */
  /* once per trip and stop index: a train opened before the rail stations arrived heals again when they do */
  let healed: { gen: number; maps: object } | null = null;
  $effect(() => {
    const t = trip;
    const maps = stopsMaps;
    if (maps.byId.size === 0 || !t) return;
    if (t.gen !== tripSeq || (healed?.gen === t.gen && healed.maps === maps)) return;
    if (t.rawTimes.length === 0 || t.stops.length > 0) return;
    healed = { gen: t.gen, maps };
    untrack(() => {
      void buildTrip(
        t.gen,
        {
          times: t.rawTimes,
          line: { name: t.line },
          direction: t.direction,
          operator: t.operator,
          agency: t.agency,
          trip_name: t.tripName,
          canceled: t.canceled,
          alerts: t.alerts,
        },
        t.vehicle,
        t.vti,
        t.stop,
        t.isLive,
        t.note,
        t.execId,
        t.tripId,
        null,
        t.routeHint,
        t.arrived,
        !!t.predicted,
      );
    });
  });

  async function openTripStatic(
    tripId: string | number,
    stop: Stop | null,
    note: string | null = null,
    stopPlanTs?: number,
  ) {
    if (!tripId) return;
    tripExecAbort?.abort();
    tripExecAbort = null;
    lastReq = { kind: "static", tripId, stop, stopPlanTs };
    const gen = ++tripSeq;
    trip = { ...loadingTrip(gen, false, stop, note, null, tripId), ...(stopPlanTs != null ? { stopPlanTs } : {}) };
    let tr: Trip | null = null;
    try {
      tr = await getTrip(tripId);
    } catch {
      tr = null; // getTrip resolves null on failure; guard anyway so we never hang on the spinner
    }
    if (gen !== tripSeq) return;
    if (!tr || !tr.times?.length) {
      const errorMsg = !tr && tripWarming(tripId) ? GZM_LOADING : undefined;
      if (trip?.gen === gen) trip = { ...trip, status: "error", errorMsg };
      return;
    }
    await buildTrip(gen, tr, null, null, stop, false, note, null, tripId, tr.shape, {
      id: tr.shape_id,
      status: tr.shape_status,
      matching: tr.shape_matching,
    });
  }

  async function openTripLive(
    execId: string,
    tripId: string | number | null,
    stop: Stop | null,
    opts?: { deepLink?: boolean },
  ) {
    if (!execId) {
      if (tripId) void openTripStatic(tripId, stop);
      return;
    }
    lastReq = { kind: "live", execId, tripId, stop };
    const gen = ++tripSeq;
    /* the bus's own line while its course loads: the pill and the header keep the number the fleet marker showed
       (an opened-without-times trip adopts the answer's line, so this is no evidence against it in courseStep) */
    const known = vehicles.find((v) => v.id === execId)?.line;
    trip = loadingTrip(gen, true, stop, null, execId, tripId, known || undefined);
    tripExecAbort?.abort();
    const ac = new AbortController();
    tripExecAbort = ac;
    try {
      const resp = await fetchJSON<TripExecutionResponse>(
        `/api/trip_execution?exec_id=${encodeURIComponent(execId)}`,
        { cache: "no-store", signal: ac.signal },
      );
      if (gen !== tripSeq) return;
      if (!resp || !resp.trip) {
        // upstream 404: our API returns {}, the vehicle has not departed yet
        if (tripId) void openTripStatic(tripId, stop, NOT_STARTED);
        else if (opts?.deepLink) {
          // exec ids are ephemeral: a shared link may outlive the course,
          // don't strand the user on a misleading "not departed" panel
          tripSeq++;
          trip = null;
          showToast("Ten kurs już się zakończył lub jest niedostępny.");
        } else {
          // a vehicle on the map without a trip (GZM: done for the day, or zbiorkom lists no stops) never departs
          const v = vehicles.find((x) => x.id === execId);
          const off = v != null && !v.trip_id;
          if (trip?.gen === gen) {
            const note = off
              ? isForeignAgency(cityOfId(v.id), v.agency)
                ? `Przewoźnik ${v.agency}: rozkład niedostępny`
                : OFF_TRIP
              : NOT_STARTED;
            emptyOpenNote = { gen, note };
            trip = { ...trip, status: "ready", note, line: v?.line || trip.line };
          }
        }
        return;
      }
      // coerce like the server parses the same payload (parsePosition):
      // upstream may send numeric strings; normalize to real numbers
      const vLat = Number(resp.vehicle?.lat);
      const vLon = Number(resp.vehicle?.lon);
      const veh = resp.vehicle && Number.isFinite(vLat) && Number.isFinite(vLon) ? { lat: vLat, lon: vLon } : null;
      const liveInFleet = vehicles.some((v) => v.id === execId && Number.isFinite(v.lat) && Number.isFinite(v.lon));
      const hasLivePosition = veh !== null || liveInFleet;
      await buildTrip(
        gen,
        resp.trip,
        veh,
        resp.vehicle_trip_index ?? null,
        stop,
        hasLivePosition || resp.predicted === true,
        vehicles.find((v) => v.id === execId)?.scheduled ? SCHEDULED : null,
        execId,
        tripId,
        resp.shape,
        { id: resp.shape_id, status: resp.shape_status, matching: resp.shape_matching },
        arrivedSecs(resp),
        resp.predicted === true,
      );
    } catch {
      if (gen !== tripSeq) return;
      if (trip?.gen === gen) trip = { ...trip, status: "error" };
    }
  }

  /* the live timeline is fetched once on open: re-fetch it so the forecasts of the stops ahead follow the
     bus and the stops passed meanwhile gain their recorded arrival. One request per 30 s per open trip, none
     while the tab is hidden (catching up as soon as it is shown again), never two in flight. */
  const liveExecId = $derived(
    trip?.isLive && (trip.status === "ready" || trip.status === "routing") ? trip.execId : null,
  );
  const tripGen = $derived(trip?.gen);
  $effect(() => {
    const exec = liveExecId;
    const g = tripGen;
    if (!exec) return;
    let ac: AbortController | null = null;
    let lastOk = Date.now();
    let ended = false;
    let misses = 0;
    const refresh = async () => {
      if (document.hidden || ac || ended) return;
      ac = new AbortController();
      try {
        const resp = await fetchJSON<TripExecutionResponse>(
          `/api/trip_execution?exec_id=${encodeURIComponent(exec)}`,
          { cache: "no-store", signal: ac.signal },
        );
        if (g !== tripSeq || !resp?.trip || trip?.gen !== g) return;
        lastOk = Date.now();
        const times = resp.trip.times ?? [];
        // a zbiorkom exec id is the vehicle: past the terminus it answers the bus's next course, never this one's
        const course = courseStep(
          { line: trip.line, direction: trip.direction, first: trip.rawTimes[0] },
          resp.trip,
          misses,
          cityOfId(exec) !== "bb",
        );
        misses = course.misses;
        ended = course.end;
        if (!course.apply) return;
        const vLat = Number(resp.vehicle?.lat);
        const vLon = Number(resp.vehicle?.lon);
        const veh = resp.vehicle && Number.isFinite(vLat) && Number.isFinite(vLon) ? { lat: vLat, lon: vLon } : trip.vehicle;
        trip = {
          ...trip,
          ...(times.length ? { rawTimes: times, stops: resolveTripStops(times, trip.stop) } : {}),
          ...(course.adopt
            ? {
                line: resp.trip.line?.name || trip.line,
                direction: resp.trip.direction || trip.direction,
                // the empty-open note no longer holds over a running timeline
                note: emptyOpenNote?.gen === g && trip.note === emptyOpenNote.note ? null : trip.note,
              }
            : {}),
          vehicle: veh,
          vti: resp.vehicle_trip_index ?? trip.vti,
          arrived: arrivedSecs(resp) ?? trip.arrived,
          canceled: resp.trip.canceled,
          alerts: resp.trip.alerts,
          predicted: resp.predicted ?? trip.predicted,
        };
        // the server swapped in a better road shape since the open (a GZM shape snapped to the roads)
        if (resp.shape_id && resp.shape_status === "road" && trip?.gen === g && trip.shapeId !== resp.shape_id) {
          const sh = await loadShapeLatest(resp.shape_id);
          if (sh && g === tripSeq && trip?.gen === g) {
            trip = { ...trip, routed: sh.pts, shapeId: sh.id, routeHint: { ...trip.routeHint, id: sh.id, matching: !!sh.partial } };
          }
        }
      } catch {
        /* keep the last timeline; the next tick retries */
      } finally {
        ac = null;
      }
    };
    const id = setInterval(refresh, TRIP_REFRESH_MS);
    const onShow = () => {
      if (Date.now() - lastOk >= TRIP_CATCHUP_MS) void refresh();
    };
    document.addEventListener("visibilitychange", onShow);
    return () => {
      clearInterval(id);
      document.removeEventListener("visibilitychange", onShow);
      ac?.abort();
    };
  });

  /* the server is snapping the open trip's shape to the roads, the part on screen first: send it the view
     (padded by a quarter, so the raw rest stays off screen) and pick up each stage as soon as it lands instead
     of on the next 30 s refresh (static trips have none). One request per second (a bodiless 304 while nothing
     changed), at most 100 per stage, none while the tab is hidden, never two in flight; ends with the full
     match or the trip. */
  const matchingShape = $derived(
    trip?.routeHint?.matching && trip.shapeId && trip.shapeId === trip.routeHint.id ? trip.shapeId : null,
  );
  $effect(() => {
    const id = matchingShape;
    const g = tripGen;
    if (!id) return;
    let ac: AbortController | null = null;
    let polls = 0;
    const timer = setInterval(async () => {
      if (document.hidden || ac) return;
      if (++polls > MATCH_POLLS) {
        clearInterval(timer);
        return;
      }
      ac = new AbortController();
      try {
        const view = map?.getBounds().pad(0.25);
        const near = view && [view.getSouth(), view.getWest(), view.getNorth(), view.getEast()].map((x) => x.toFixed(4)).join(",");
        const sh = await fetchNewerShape(id, ac.signal, near);
        if (sh && g === tripSeq && trip?.gen === g && trip.shapeId === id) {
          trip = { ...trip, routed: sh.pts, shapeId: sh.id, routeHint: { ...trip.routeHint, id: sh.id, matching: !!sh.partial } };
        }
      } catch {
        /* the next tick retries */
      } finally {
        ac = null;
      }
    }, MATCH_POLL_MS);
    return () => {
      clearInterval(timer);
      ac?.abort();
    };
  });

  function retryTrip() {
    const req = lastReq;
    if (!req) return;
    if (req.kind === "live") void openTripLive(req.execId, req.tripId, req.stop);
    else void openTripStatic(req.tripId, req.stop, null, req.stopPlanTs);
  }

  function closeJourney() {
    journeySeq++;
    journey = null;
  }

  function handleSelectJourneyLeg(legIdx: number | null) {
    if (journey) journey = { ...journey, selectedLegIdx: legIdx };
  }

  function handleBackToConnections() {
    closeJourney();
    connModalOpen = true;
  }

  function handleFocusJourneyStop(lat: number, lon: number) {
    const m = map;
    if (m) glideTo(m, [lat, lon], Math.max(m.getZoom(), 16), focusPoint(m, desktop, openSheetCover()));
  }

  function centerOnStop(s: Stop) {
    const m = map;
    if (!m) return;
    // the stop sheet opens at half: always center the stop in the map left above it
    glideTo(m, [s.lat, s.lon], Math.max(m.getZoom(), 16), focusPoint(m, desktop, SNAP_COVER.half));
  }

  function backToStop() {
    const stop = selectedStop;
    markBack();
    closeTrip();
    if (stop) centerOnStop(stop);
  }

  function handleSelectStop(s: Stop) {
    /* picking a stop while a trip/journey is drawn closes it so the
       stop sheet actually shows */
    closeTrip();
    closeJourney();
    // desktop: the search panel leaves the map usable, and what is opened there takes its place
    closeConnModal();
    selectedStop = s;
    centerOnStop(s);
  }

  function toggleStops() {
    stopsVisible = !stopsVisible;
  }
  function pickStopFly(s: Stop) {
    handleSelectStop(s);
  }

  /* connections modal ("Wyszukaj połączenie") */
  function openConnModal() {
    connModalOpen = true;
  }
  function closeConnModal() {
    connModalOpen = false;
    connFrom = null;
    connInitialFrom = null;
    connInitialPoint = null;
    connInitialSlot = null;
  }
  function planToSlot(slot: PlaceSlot) {
    favsOpen = false;
    connInitialSlot = slot;
    connModalOpen = true;
  }

  function onNavTab(t: NavTab) {
    settingsOpen = t === "settings";
    favsOpen = t === "favs";
    if (t === "nearby") openNearby();
  }

  /* "Trasa stąd / dotąd" from a point on the map, named after the stop next to it */
  function planFromPoint(at: L.LatLng, end: "from" | "to") {
    const near = nearestStops(allStops, { lat: at.lat, lon: at.lng }, 1)[0];
    // a GTFS city's pole number ("Katowice Rynek 2T") says nothing to a rider: the stop's name, as the search lists it
    const name = near && (city === "bb" || near.s.rail ? near.s.name : gzmStopKey(near.s.name));
    const label = near && near.dist <= 300 ? `Punkt przy: ${displayStopName(name)}` : "Punkt na mapie";
    connInitialPoint = { end, at: { lat: at.lat, lon: at.lng, label } };
    connModalOpen = true;
  }

  function handlePlanRoute(s: Stop) {
    connInitialFrom = s;
    connModalOpen = true;
  }

  /* road geometry per itinerary, shared by the hover preview and the opened journey; the WeakMap
     lets it go with the result list */
  const routedLegs = new WeakMap<ConnectionItinerary, Promise<JourneyLegResolved[]>>();
  /* the settled ones, readable at once: a hovered card whose route is drawn already shows it without a straight-line frame */
  const routedNow = new WeakMap<ConnectionItinerary, JourneyLegResolved[]>();

  function resolveLegs(conn: ConnectionItinerary): JourneyLegResolved[] {
    const { byId, byDesig } = untrack(() => stopsMaps);
    return conn.legs.map((leg) => {
      const own = legCity(leg) === city;
      const color = operatorColor(leg.operator, leg.line, legCity(leg), leg.agency);
      // a leg of another network carries its own coordinates: its stop ids mean nothing in this page's list
      if (leg.stops && own) {
        leg.stops.forEach((st) => {
          if (!st.lat || !st.lon) {
            const s = byId.get(st.stopId) ?? byDesig.get(st.stopId);
            if (s) {
              st.lat = s.lat;
              st.lon = s.lon;
            }
          }
        });
      }
      return {
        leg,
        routed: null,
        lineColor: color,
      };
    });
  }

  function routeLegs(conn: ConnectionItinerary, legsResolved: JourneyLegResolved[]): Promise<JourneyLegResolved[]> {
    const hit = routedLegs.get(conn);
    if (hit) return hit;
    // Road geometry for all legs in parallel: the server-stored trip shape
    // sliced between the leg's first and last stop, browser OSRM otherwise
    const p = Promise.all(
      legsResolved.map(async (lr) => {
        const legStops = lr.leg.stops ?? [];
        const pts: LatLng[] = legStops.filter((s) => s.lat && s.lon).map((s) => [s.lat!, s.lon!] as LatLng);
        if (pts.length < 2) return lr;
        if (lr.leg.shape_id) {
          const sh = await loadShapeLatest(lr.leg.shape_id);
          const [s0, s1] = sh ? projectStopsAlong(sh.pl, [pts[0], pts[pts.length - 1]]) : [null, null];
          if (sh && s0 != null && s1 != null && s1 > s0) {
            return { ...lr, routed: smoothRoute(slicePolyline(sh.pl, s0, s1), pts) };
          }
        }
        // rails are not roads: a train leg without a stored shape stays straight between its stations
        const rail = legMode(lr.leg) === "train";
        const road = rail ? null : await fetchRoute(pts);
        return {
          ...lr,
          routed: road && road.length >= 2 ? smoothRoute(road, pts) : pts,
        };
      }),
    );
    routedLegs.set(conn, p);
    void p.then((r) => routedNow.set(conn, r));
    return p;
  }

  /* hovering down the list fires a preview per card: draw only where the pointer settles */
  function handlePreviewConnection(conn: ConnectionItinerary | null) {
    clearTimeout(previewTimer);
    if (!conn) {
      preview = null;
      return;
    }
    previewTimer = setTimeout(async () => {
      const done = routedNow.get(conn);
      const legs = done ?? resolveLegs(conn);
      const gen = ++journeySeq;
      const enter = previewedFor !== results;
      previewedFor = results;
      const base: JourneyViewState = {
        gen,
        itinerary: conn,
        fromStop: null,
        toStop: null,
        legs,
        selectedLegIdx: null,
        status: done ? "ready" : "routing",
        enter,
      };
      preview = base;
      if (done) return;
      const routed = await routeLegs(conn, legs);
      if (preview === base) preview = { ...base, legs: routed, status: "ready" };
    }, 120);
  }

  const MAX_ALT_ROUTES = 6;
  const altVisible = $derived(journey != null || (desktop && connModalOpen));
  const altList = $derived(altVisible ? distinctRoutes(results, MAX_ALT_ROUTES) : []);
  let alts = $state.raw<{ it: ConnectionItinerary; legs: JourneyLegResolved[] }[]>([]);
  $effect(() => {
    const next = altList.map((it) => ({ it, legs: routedNow.get(it) ?? resolveLegs(it) }));
    alts = next;
    let live = true;
    const pending = new Map<ConnectionItinerary, JourneyLegResolved[]>();
    let rafId = 0;
    const flush = () => {
      rafId = 0;
      if (!live || pending.size === 0) return;
      const updates = new Map(pending);
      pending.clear();
      alts = alts.map((a) => {
        const r = updates.get(a.it);
        return r ? { it: a.it, legs: r } : a;
      });
    };
    for (const { it, legs } of next) {
      if (legs.some((l) => l.routed)) continue;
      void routeLegs(it, legs).then((r) => {
        if (!live) return;
        pending.set(it, r);
        if (!rafId) rafId = requestAnimationFrame(flush);
      });
    }
    return () => {
      live = false;
      if (rafId) cancelAnimationFrame(rafId);
    };
  });

  function handlePickAlt(it: ConnectionItinerary) {
    if (journey?.itinerary === it) return;
    closeConnModal();
    void handleSelectConnection(it, null);
  }

  async function handleSelectConnection(conn: ConnectionItinerary, selectedLegIdx: number | null = null) {
    closeTrip();
    selectedStop = null;
    // the search's preview drew this route already: it stays, no second entrance
    const shown = preview?.itinerary === conn;
    handlePreviewConnection(null);

    const gen = ++journeySeq;
    const { byId, byDesig } = untrack(() => stopsMaps);
    const legsResolved = resolveLegs(conn);

    const firstLeg = conn.legs[0];
    const lastLeg = conn.legs[conn.legs.length - 1];
    const fromStop = firstLeg ? (byId.get(firstLeg.fromStopId) ?? byDesig.get(firstLeg.fromStopId) ?? null) : null;
    const toStop = lastLeg ? (byId.get(lastLeg.toStopId) ?? byDesig.get(lastLeg.toStopId) ?? null) : null;

    const done = routedNow.get(conn);
    journey = {
      gen,
      itinerary: conn,
      fromStop,
      toStop,
      legs: done ?? legsResolved,
      selectedLegIdx,
      status: done ? "ready" : "routing",
      enter: !shown,
    };
    if (done) return;

    const routed = await routeLegs(conn, legsResolved);
    if (journey?.gen === gen) journey = { ...journey, legs: routed, status: "ready" };
  }

  /* announcements sheet ("Utrudnienia") */
  function openAnnouncements(ctx: TripAlerts) {
    annCtx = ctx;
    annOpen = true;
  }
  function closeAnnouncements() {
    annOpen = false;
  }

  function closeNearby() {
    nearbyOpen = false;
    nearbyPlace = null;
  }
  function closeLine() {
    openLine = null;
    lineVariant = null;
    forgetLineView();
  }
  function setLineVariant(v: LinePattern | null) {
    lineVariant = v;
  }
  function setOperatorFilter(f: OperatorFilter) {
    operatorFilter = f;
  }


  /* ---- deep links: URL -> state (hydration) and state -> URL (sync) ----
     Plain History API: all URL work below runs in effects/listeners over plain
     variables, so the 4 s poll cycle never sees any of it. */

  /* stop/trip hydration waits for /api/stops (near-instant, our own API) so the
     opened trip carries stop context; consumed exactly once and never over a
     user interaction that beat it */
  let dlConsumed = false;
  $effect(() => {
    if (dlConsumed) return;
    const dl = initialUrl;
    if (!dl.stop && !dl.exec && !dl.trip) {
      dlConsumed = true;
      return;
    }
    if (tripSeq > 0 || selectedStop != null) {
      dlConsumed = true;
      return;
    }
    const ids = [dl.stop, dl.exec, dl.trip].filter((id) => id != null);
    // each link waits for its own network's stops: a rail-only link must not hang on a failing page-city request
    if (ids.some((id) => cityOfId(id) !== RAIL_NET) && stops.length === 0) return;
    // a station or train of the rail overlay waits for its stations, unless they failed
    const railLink = ids.some((id) => cityOfId(id) === RAIL_NET);
    if (railLink && railStops.length === 0 && railStopsQ.error === undefined) return;
    const s = dl.stop ? (stopsMaps.byDesig.get(dl.stop) ?? null) : null;
    // If stop wasn't found yet and the stop list is still partial (e.g. MZK loading), wait for the full list
    if (dl.stop && !s && stopsQ.data?.partial) return;
    // deferred a tick: state written here would land in the same flush as the URL sync below;
    // set dlConsumed inside the callback so a cancelled effect re-run never drops the deep link
    const t = setTimeout(() => {
      if (dlConsumed) return;
      dlConsumed = true;
      if (tripSeq > 0 || selectedStop != null) return;
      if (dl.stop && !s) showToast("Nie znaleziono przystanku z linku.");
      // a list that loaded without the stop: else every moveend rewrites the stale ids and a reload toasts again
      // (failed rail stations keep them, a reload can still recover); an opened trip writes its own
      if (dl.stop && !s && (cityOfId(dl.stop) === RAIL_NET ? railStops : stops).length > 0) {
        urlState = { ...EMPTY_URL_STATE, map: urlState.map };
        const search = withCity(buildSearch(urlState), city);
        if (search !== window.location.search) {
          window.history.replaceState({ kb: true }, "", search || window.location.pathname);
        }
      }
      // the sheets opened below take the entry the page was entered with (historyStep)
      urlSync.landing = s != null || dl.exec != null || dl.trip != null;
      if (s) {
        selectedStop = s;
        if (!dl.map) map?.setView([s.lat, s.lon], 16, { animate: false });
      }
      if (dl.exec) void openTripLive(dl.exec, dl.trip, s, { deepLink: true });
      else if (dl.trip) void openTripStatic(dl.trip, s);
    }, 0);
    return () => clearTimeout(t);
  });

  /* state -> URL. One writer; plain variables carry everything the popstate/moveend
     listeners need so they stay mount-once and render-free. */
  let urlState: UrlState = initialUrl;
  const urlSync = {
    pushed: 0,
    expectPop: 0,
    fromPop: false,
    prevDepth: 0,
    prevOverlays: 0,
    // historyStep's: the depth owning the entry the page was entered with, and the first sync after hydration
    base: 0,
    landing: false,
    // sheets with no URL param of their own: back closes them via onPop
    journey: false,
    ann: false,
    modal: false,
    favs: false,
    settings: false,
    nearby: false,
    line: false,
    pick: false,
    search: false,
  };
  const tripOpen = $derived(trip != null);
  // a live-opened trip keeps exec= even when buildTrip downgrades it to isLive=false
  // (no position yet): the course is still the one the URL must reopen
  const tripExecId = $derived(trip?.execId ?? null);
  const tripIsStatic = $derived(tripOpen && !tripExecId);
  const journeyOpen = $derived(journey != null);
  $effect(() => {
    const st = urlSync;
    // journey replaces stop/trip as the base sheet; the announcements sheet and
    // the connections modal stack on top, each with a same-URL history entry
    const overlays =
      (annOpen ? 1 : 0) +
      (connModalOpen ? 1 : 0) +
      (favsOpen ? 1 : 0) +
      (settingsPage ? 1 : 0) +
      (nearbyOpen ? 1 : 0) +
      (openLine ? 1 : 0) +
      (mapPicks ? 1 : 0) +
      (searching ? 1 : 0);
    const depth = (tripOpen ? 2 : selectedStop || journeyOpen ? 1 : 0) + overlays;
    const stopDesig = selectedStop?.designator ?? null;
    const execId = tripExecId;
    const isStatic = tripIsStatic;
    const prev = st.prevDepth;
    const prevOverlays = st.prevOverlays;
    st.prevDepth = depth;
    st.prevOverlays = overlays;
    st.journey = journeyOpen;
    st.ann = annOpen;
    st.nearby = nearbyOpen;
    st.line = openLine != null;
    st.modal = connModalOpen;
    st.favs = favsOpen;
    st.settings = settingsPage;
    st.pick = mapPicks != null;
    st.search = searching;
    const fromPop = st.fromPop;
    st.fromPop = false;
    // a deep link not hydrated yet (waits for /api/stops) stays in the URL:
    // urlState keeps initialUrl, so a reload or a copied link still has it;
    // a sheet the user opens first wins over it
    if (!dlConsumed) {
      if (depth === 0) return;
      dlConsumed = true;
    }
    const landing = st.landing;
    st.landing = false;
    const staticId = isStatic && lastReq?.kind === "static" ? String(lastReq.tripId) : null;
    const m = untrack(() => map);
    const c = m?.getCenter();
    urlState = {
      stop: stopDesig,
      exec: execId,
      trip: staticId,
      map: m && c ? { lat: c.lat, lon: c.lng, zoom: m.getZoom() } : urlState.map,
    };
    const search = withCity(buildSearch(urlState), city);
    const step = historyStep({
      prevDepth: prev,
      depth,
      pushed: st.pushed,
      base: st.base,
      overlays,
      prevOverlays,
      fromPop,
      landing,
      searchChanged: search !== window.location.search,
    });
    st.pushed = step.pushed;
    st.base = step.base;
    if (step.action === "push") {
      // sheet appeared/deepened: its own history entry, so back closes it
      // (a same-URL overlay pushes too; landing on a deep link does not)
      window.history.pushState({ kb: true }, "", search || window.location.pathname);
    } else if (step.action === "back") {
      // closed from the UI, or back left entries no sheet owns: unwind our entries; the popstate handler
      // consumes this and repairs the restored URL if it drifted
      st.expectPop++;
      window.history.go(-step.steps);
    } else if (step.action === "replace") {
      // same-level change (stop to stop, filter, trip kind), a landing, or a sheet taking over a closed one's entry
      window.history.replaceState({ kb: true }, "", search || window.location.pathname);
    }
  });

  function openVehicleCard(side: string) {
    if (cardOpen) return;
    cardOpen = side;
    window.history.pushState({ kb: true }, "", window.location.href);
    cardCity = trip ? cityOfId(trip.execId ?? trip.tripId) : city;
    cardSide = side;
  }

  function closeVehicleCard() {
    if (!cardOpen) return;
    cardOpen = null;
    cardSide = null;
    urlSync.expectPop++;
    window.history.back();
  }

  /* "Pokaż na mapie" in the card: its course is usually the open trip, else open that one */
  function showCardOnMap(execId: string) {
    closeVehicleCard();
    favsOpen = false;
    if (tripExecId === execId) return;
    vehMeta = null;
    void openTripLive(execId, null, null);
  }

  /* popstate: deliberately close-only. Android/browser back closes sheets;
     forward into a sheet the state doesn't have just repairs the URL (state is
     authoritative). Full back/forward re-opening is not worth the surface. */
  function onPop(): void {
    const st = urlSync;
    if (st.expectPop > 0 || cardOpen) {
      // our own unwind, or back while the vehicle card is open: that closes just the card
      if (st.expectPop > 0) st.expectPop--;
      else {
        cardOpen = null;
        cardSide = null;
      }
      const want = withCity(buildSearch(urlState), city);
      if (window.location.search !== want) {
        window.history.replaceState({ kb: true }, "", want || window.location.pathname);
      }
      return;
    }
    // topmost first: a phone's search, the map picker, the modal, the announcements sheet, then Ulubione or
    // Ustawienia, each one level
    if (st.search || st.pick || st.modal || st.ann || st.favs || st.settings) {
      st.fromPop = true;
      st.pushed = Math.max(0, st.pushed - 1);
      if (st.search) searchRef.current?.blur();
      else if (st.pick) mapPicks = null;
      else if (st.modal) closeConnModal();
      else if (st.ann) closeAnnouncements();
      else if (st.favs) favsOpen = false;
      else settingsOpen = false;
      return;
    }
    const dl = parseUrlState(window.location.search);
    const cur = urlState;
    const wantsTrip = !!(dl.exec || dl.trip);
    const haveTrip = !!(cur.exec || cur.trip);
    if (!wantsTrip && haveTrip) {
      st.fromPop = true;
      st.pushed = Math.max(0, st.pushed - 1);
      if (!dl.stop) {
        closeTrip(); // a journey under it has its own entry
        selectedStop = null;
      } else {
        backToStop();
      }
      return;
    }
    if (!dl.stop && !wantsTrip && cur.stop) {
      st.fromPop = true;
      st.pushed = Math.max(0, st.pushed - 1);
      selectedStop = null;
      closeJourney();
      return;
    }
    if (st.journey) {
      st.fromPop = true;
      st.pushed = Math.max(0, st.pushed - 1);
      closeJourney();
      return;
    }
    if (st.nearby || st.line) {
      st.fromPop = true;
      st.pushed = Math.max(0, st.pushed - 1);
      closeNearby();
      closeLine();
      return;
    }
    const want = withCity(buildSearch(cur), city);
    if (window.location.search !== want) {
      window.history.replaceState({ kb: true }, "", want || window.location.pathname);
    }
  }

  /* "Wyczyść widok": close every sheet */
  function handleClearView() {
    closeTrip();
    closeJourney();
    selectedStop = null;
    closeNearby();
    closeLine();
  }

  function handleCloseAll() {
    closeTrip();
    closeJourney();
    closeLine();
    selectedStop = null;
  }

  function handleCloseStop() {
    selectedStop = null;
  }

  /* `stop`: the one the course is opened from (a stop sheet's, or a row of W pobliżu) */
  function handleShowLive(execId: string, tripId: string | number | null, stop: Stop | null = selectedStop) {
    // a bus already on the map: fly out, across and in to it instead of fitting the whole route
    const v = vehicles.find((x) => x.id === execId && Number.isFinite(x.lat) && Number.isFinite(x.lon)) ?? null;
    vehMeta = v;
    if (v) zoomToVehicle(v, true);
    void openTripLive(execId, tripId, stop);
  }

  function handleShowStatic(tripId: string | number, planTs: number) {
    vehMeta = null;
    void openTripStatic(tripId, selectedStop, null, planTs);
  }

  /* a course from the line's hour grid: the line stays open under the trip, and the trip's back returns to it */
  function handleShowLineCourse(tripId: string, planTs: number | null, stop: Stop | null) {
    vehMeta = null;
    void openTripStatic(tripId, stop, null, planTs ?? undefined);
  }

  function backToLine() {
    markBack();
    closeTrip();
  }

  function handleVehicleClick(v: Vehicle) {
    /* a trip without a stop under it unwinds two history levels on close (trip depth), which
       would take the nearby sheet's entry with it */
    closeNearby();
    closeLine();
    closeConnModal();
    vehMeta = v;
    if (Number.isFinite(v.lat) && Number.isFinite(v.lon)) zoomToVehicle(v, false);
    void openTripLive(v.id, null, null);
  }

  /* zoom in on where the marker is drawn (dead-reckoned), not the raw fix behind it, landing it above
     the trip sheet (opens at half); TripLayer skips its route fit while vehMeta is the trip's vehicle */
  function zoomToVehicle(v: Vehicle, fly: boolean) {
    const m = map;
    if (!m) return;
    const d = peekVehicleAnimator(m)?.displayed(v.id);
    glideTo(m, d ? [d.lat, d.lon] : [v.lat, v.lon], Math.max(m.getZoom(), 16), focusPoint(m, desktop, SNAP_COVER.half), fly);
  }

  /* trip sheet's locate button: fly to where the bus is drawn (dead-reckoned) when it is on the fleet layer */
  function handleLocateVehicle(v: { id: string | null; lat: number; lon: number }) {
    const m = map;
    if (!m) return;
    const d = v.id ? peekVehicleAnimator(m)?.displayed(v.id) : null;
    const at = focusPoint(m, desktop, openSheetCover());
    glideTo(m, d ? [d.lat, d.lon] : [v.lat, v.lon], Math.max(m.getZoom(), 16), at);
  }

  /* glide to a stop tapped on the trip timeline (does not change selection) */
  function handleFocusStop(s: Stop) {
    const m = map;
    if (m) glideTo(m, [s.lat, s.lon], Math.max(m.getZoom(), 16), focusPoint(m, desktop, openSheetCover()));
  }

  onMount(() => {
    if (!mapEl) return;
    const m = L.map(mapEl, {
      center: initialUrl.map ? [initialUrl.map.lat, initialUrl.map.lon] : cityCfg.center,
      zoom: initialUrl.map?.zoom ?? cityCfg.zoom,
      maxZoom: 19,
      zoomControl: false,
      attributionControl: false,
    });
    // bottom-left, away from the zoom + locate column in the right corner
    L.control
      .attribution({
        position: "bottomleft",
        // the rail overlay is drawn on every page: its operator is credited on every page
        prefix: `${OSRM_CREDIT}<span class="credit-row">Dane: ${[cityCfg.attribution, CITY[RAIL_NET].attribution].filter(Boolean).join(", ")}</span>`,
      })
      .addTo(m);
    const expandAttribution = collapseAttribution(m);
    L.control.zoom({ position: "bottomright" }).addTo(m);
    installSmoothZoom(m);
    // guard against a 0x0 container at mount (dvh reflow on mobile): re-measure
    // once layout settles so the GL canvas isn't sized from an empty box
    const raf = requestAnimationFrame(() => m.invalidateSize(false));

    // Freeze CSS transitions on markers while the map is moving, zooming or flying
    // so vehicle markers don't slide or drift relative to stops or geography
    const container = m.getContainer();
    let moveEndTimer: ReturnType<typeof setTimeout> | null = null;
    const onMoveStart = () => {
      // the follow lock pans every frame: the tracked marker's CSS glide must keep running
      if (isLockMove(m)) return;
      if (moveEndTimer) clearTimeout(moveEndTimer);
      container.classList.add("map-moving");
    };
    const onMoveEnd = () => {
      if (moveEndTimer) clearTimeout(moveEndTimer);
      moveEndTimer = setTimeout(() => {
        container.classList.remove("map-moving");
      }, 75);
    };
    m.on("movestart", onMoveStart);
    m.on("zoomstart", onMoveStart);
    m.on("zoomanim", onMoveStart);
    m.on("move", onMoveStart);
    m.on("moveend", onMoveEnd);
    m.on("zoomend", onMoveEnd);

    // keep map= in the URL fresh: debounced replaceState over plain state, no
    // reactive writes (Safari throttles ~100 history calls/30 s, hence debounce + skip)
    let urlTimer: ReturnType<typeof setTimeout> | null = null;
    m.on("moveend", () => {
      if (urlTimer) clearTimeout(urlTimer);
      urlTimer = setTimeout(() => {
        const c = m.getCenter();
        urlState = { ...urlState, map: { lat: c.lat, lon: c.lng, zoom: m.getZoom() } };
        const search = withCity(buildSearch(urlState), city);
        if (search !== window.location.search) {
          window.history.replaceState({ kb: true }, "", search || window.location.pathname);
        }
      }, 500);
    });

    // the rail overlay's poll gate follows the view
    const setView = () => {
      const b = m.getBounds();
      view = { s: b.getSouth(), w: b.getWest(), n: b.getNorth(), e: b.getEast() };
    };
    setView();
    m.on("moveend resize", setView);

    window.addEventListener("popstate", onPop);
    map = m;
    return () => {
      window.removeEventListener("popstate", onPop);
      cancelAnimationFrame(raf);
      if (moveEndTimer) clearTimeout(moveEndTimer);
      if (urlTimer) clearTimeout(urlTimer);
      if (previewTimer) clearTimeout(previewTimer);
      placeMarkerRef?.remove();
      placeMarkerRef = null;
      userMarker?.remove();
      userMarker = null;
      accuracyCircle?.remove();
      accuracyCircle = null;
      expandAttribution();
      map = null;
      m.remove();
    };
  });

  $effect(() => {
    const m = map;
    if (!m) return;
    return setCanvasPickHandler(m, (picks) => (mapPicks = picks));
  });

  /* long-press (touch) or right-click on the map: a connection from or to that point */
  $effect(() => {
    const m = map;
    if (!m) return;
    const popup = L.popup({
      className: "kb-popup",
      closeButton: false,
      // the menu's own Escape below: Leaflet keeps `map._popup` after a close, and its handler would then eat every
      // later Escape on the focused map, one a sheet needs
      closeOnEscapeKey: false,
      offset: [0, -2],
      autoPanPaddingTopLeft: [16, 88],
      autoPanPaddingBottomRight: [16, 24],
    });
    const onMenu = (e: L.LeafletMouseEvent) => {
      // Vehicle and stop canvas markers never open the map point menu (including iOS tapHold)
      if (hasCanvasHitAt(m, e.containerPoint)) return;
      const el = document.createElement("div");
      el.className = "point-menu";
      for (const [text, end] of [["Trasa stąd", "from"], ["Trasa dotąd", "to"]] as const) {
        const b = document.createElement("button");
        b.type = "button";
        b.className = "tap-row";
        b.textContent = text;
        b.onclick = () => {
          m.closePopup(popup);
          planFromPoint(e.latlng, end);
        };
        el.append(b);
      }
      // claimed before a sheet's listener: one press closes the menu only
      el.onkeydown = (k) => {
        if (k.key !== "Escape") return;
        k.preventDefault();
        k.stopPropagation();
        m.closePopup(popup);
        m.getContainer().focus({ preventScroll: true });
      };
      popup.setLatLng(e.latlng).setContent(el).openOn(m);
      requestAnimationFrame(() => el.querySelector("button")?.focus({ preventScroll: true }));
    };
    m.on("contextmenu", onMenu);
    return () => {
      m.off("contextmenu", onMenu);
      popup.remove();
    };
  });

  /* the vector style failed twice (or the raster style is picked): plain raster tiles under everything */
  const tiles = $derived(BASE_LAYERS[baseLayer]);
  const raster = $derived(basemap.status === "failed" || tiles.kind !== "vector");
  $effect(() => {
    if (!map || !raster) return;
    const fb = RASTER_FALLBACK[baseLayer];
    const perf = getDevicePerf();
    const layer = L.tileLayer(fb.url, {
      className: fb.className,
      maxZoom: 19,
      attribution: fb.attribution,
      updateWhenIdle: perf.rasterUpdateWhenIdle,
      updateWhenZooming: false,
      keepBuffer: perf.rasterKeepBuffer,
      detectRetina: false,
    }).addTo(map);
    return () => {
      layer.remove();
    };
  });

  let placeMarkerRef: L.Marker | null = null;
  $effect(() => {
    if (map) {
      const at: L.LatLngTuple | null = nearbyOpen && nearbyPlace ? [nearbyPlace.lat, nearbyPlace.lon] : null;
      placeMarkerRef = placeMarker(map, placeMarkerRef, at, placePinIcon);
    }
  });
  let userMarker: L.Marker | null = null;
  let accuracyCircle: L.Circle | null = null;
  $effect(() => {
    if (!map) return;
    const p = geo.pos;
    const acc = p && p.accuracy > 0 && p.accuracy < 2000 ? p : null;
    if (!acc) {
      accuracyCircle?.remove();
      accuracyCircle = null;
    } else if (!accuracyCircle) {
      accuracyCircle = L.circle([acc.lat, acc.lon], {
        radius: acc.accuracy,
        color: "#2b83ff",
        weight: 1,
        opacity: 0.5,
        fillColor: "#2b83ff",
        fillOpacity: 0.1,
        interactive: false,
      }).addTo(map);
    } else {
      accuracyCircle.setLatLng([acc.lat, acc.lon]);
      accuracyCircle.setRadius(acc.accuracy);
    }
    userMarker = placeMarker(map, userMarker, p && [p.lat, p.lon], userIcon, 300);
    /* the rider's heading turns the cone inside the dot in place: never a new icon per fix */
    const head = userMarker?.getElement()?.querySelector<HTMLElement>(".user-loc-head");
    if (head) {
      head.hidden = p?.heading == null;
      if (p?.heading != null) head.style.transform = `rotate(${p.heading}deg)`;
    }
  });

  /* locate button: start (or reuse) the GPS watch and recenter on the fix */
  function flyToUser(p: { lat: number; lon: number }) {
    const m = map;
    if (m) glideTo(m, [p.lat, p.lon], Math.max(m.getZoom(), 15), focusPoint(m, desktop, openSheetCover()));
  }

  function handleLocate() {
    // following (or still acquiring): the tap turns the GPS off (stops the drain)
    if (geoFollowing || geo.status === "locating") {
      wantFly = false;
      geoFollow = false;
      geo.stop();
      return;
    }
    // off, denied (retry in case permission changed), or on after a drag ended following: follow
    wantFly = true;
    geoFollow = true;
    geo.locate();
  }

  /* Surface geolocation denial or unavailability to mobile users where title tooltips are hidden */
  let prevGeoStatus = $state(geo.status);
  $effect(() => {
    const s = geo.status;
    if (s !== prevGeoStatus) {
      prevGeoStatus = s;
      if (s === "denied") showToast("Brak zgody na lokalizację. Włącz ją w ustawieniach przeglądarki.");
      else if (s === "error") showToast("Nie udało się ustalić lokalizacji.");
    }
  });

  /* following pauses while a sheet that placed the map is open (stop, trip, connection, address, line) */
  const geoPanning = $derived(geoFollowing && !selectedStop && !trip && !journey && !nearbyPlace && !openLine);
  let geoZooming = false;
  $effect(() => {
    const m = map;
    if (!geoFollow || !m) return;
    const stop = () => (geoFollow = false);
    const zoomStart = () => (geoZooming = true);
    const zoomEnd = () => (geoZooming = false);
    m.on("dragstart", stop).on("zoomstart", zoomStart).on("zoomend", zoomEnd);
    return () => {
      geoZooming = false;
      m.off("dragstart", stop).off("zoomstart", zoomStart).off("zoomend", zoomEnd);
    };
  });

  /* a locate request recentres once (zoom 15+); while following every later fix pans at the current zoom,
     skipped during a pinch/wheel zoom (a glide would abort it). geoFollow is read so a tap that
     re-follows recentres at once instead of on the next fix. */
  $effect(() => {
    const p = geo.pos;
    const m = map;
    const panning = geoPanning;
    void geoFollow;
    if (!p || !m) return;
    if (wantFly) {
      wantFly = false;
      flyToUser(p);
      return;
    }
    if (!panning || geoZooming || document.hidden) return;
    const at = focusPoint(m, desktop, openSheetCover());
    if (m.latLngToContainerPoint([p.lat, p.lon]).distanceTo(at) >= 2) glideTo(m, [p.lat, p.lon], m.getZoom(), at);
  });

  /* "W pobliżu" replaces whatever sheet is open; without a fix yet it locates first and the
     sheet says so until the fix lands */
  function openNearby() {
    closeTrip();
    closeJourney();
    selectedStop = null;
    closeLine();
    closeConnModal();
    nearbyPlace = null;
    nearbyOpen = true;
    if (!geo.pos && geo.status !== "locating") geo.locate();
  }

  /* an address from search: nearby around that point, the map glides there */
  function openPlace(g: GeoHit) {
    closeTrip();
    closeJourney();
    selectedStop = null;
    closeLine();
    closeConnModal();
    nearbyPlace = g;
    nearbyOpen = true;
    flyToUser(g);
  }

  /* a line from search replaces whatever sheet is open, like nearby */
  function openLineView(l: LineInfo, lineCity: City = city) {
    closeTrip();
    closeJourney();
    selectedStop = null;
    closeNearby();
    closeConnModal();
    lineVariant = null;
    openLineCity = lineCity;
    openLine = l;
  }

  /* router stop id (KB id, mzk:<symbol>, gzm:<id>) to the map's stop */
  function resolveStop(id: string): Stop | null {
    return stopsMaps.byId.get(id) ?? stopsMaps.byDesig.get(id) ?? null;
  }

  /* palette "Moja lokalizacja": always fly-to-me, never the LocateButton's
     toggle-off, which would surprise from a search action */
  function paletteLocate() {
    if (geo.pos) {
      flyToUser(geo.pos);
      return;
    }
    wantFly = true;
    geo.locate();
  }

  /* trip opened from a stop: back returns to that stop's sheet */
  const tripFromStop = $derived(!!trip && trip.stop != null && selectedStop != null);
  const tripFromLine = $derived(!!trip && openLine != null && selectedStop == null);

  /* live fix for the open trip: the live poll keeps the drawn
     vehicle's position, heading, delay and current stop fresh (matched by
     exec id or trip id), so it moves on the map and advances the timeline without
     re-opening the route. If the course was opened statically before the bus departed,
     it automatically starts tracking live as soon as the vehicle appears online. */
  const liveTripVeh = $derived.by(() => {
    if (!trip) return null;
    const exec = trip.execId;
    if (exec) {
      const byExec = vehicles.find((v) => v.id === exec);
      if (byExec) return byExec;
    }
    if (trip.tripId) {
      // static trip ids and live trip_ids are different spaces (MZK "mzk:<course>:<variant>"
      // vs the bare course): match on the shared timetable key, raw trip_id as before
      const key = schedTripKey(trip.tripId);
      const tid = String(trip.tripId);
      const byTrip = vehicles.find((v) => vehicleTripKey(v) === key || (v.trip_id && String(v.trip_id) === tid));
      if (byTrip) return byTrip;
    }
    return null;
  });

  /* "Śledź pojazd": the trip generation being followed (a new trip or close ends it without a reset) */
  let followGen = $state<number | null>(null);
  const following = $derived(trip != null && trip.isLive && followGen === trip.gen);
  function toggleFollow() {
    followGen = followGen === tripSeq ? null : tripSeq;
  }
  const followId = $derived(following ? (liveTripVeh?.id ?? trip?.execId ?? null) : null);
  $effect(() => {
    const m = map;
    const id = followId;
    if (!id || !m) return;
    const stop = () => (followGen = null);
    m.on("dragstart", stop);
    // smooth motion off: the marker CSS-glides to each new fix (globals.css .veh-marker), the camera along
    let glide: { from: L.LatLng; to: L.LatLng; t0: number } | null = null;
    const along = (g: { from: L.LatLng; to: L.LatLng; t0: number }, now: number) => {
      const k = Math.min(1, (now - g.t0) / MARKER_GLIDE_MS);
      return L.latLng(g.from.lat + (g.to.lat - g.from.lat) * k, g.from.lng + (g.to.lng - g.from.lng) * k);
    };
    const target = () => {
      // where the marker is drawn (dead-reckoned), the raw fix when smooth motion is off
      const d = peekVehicleAnimator(m)?.displayed(id);
      if (!d) return null;
      const ll = L.latLng(d.lat, d.lon);
      if (getSmoothMotion()) {
        glide = null;
        return ll;
      }
      const now = performance.now();
      if (!glide || !glide.to.equals(ll)) glide = { from: glide ? along(glide, now) : ll, to: ll, t0: now };
      return along(glide, now);
    };
    const unlock = lockOn(m, target, () => focusPoint(m, desktop, openSheetCover()));
    const release = holdWakeLock();
    return () => {
      unlock();
      release();
      m.off("dragstart", stop);
    };
  });

</script>

<!-- never a scroller: a sheet hangs below the bottom edge, and overflow: hidden still lets focus or script scroll
     the whole app up by it; clip (Safari 16+) wins over the class where supported, the handler covers the rest -->
<div
  class="fixed inset-0 h-full w-full overflow-hidden bg-bg"
  style="overflow: clip"
  onscroll={(e) => {
    const el = e.currentTarget;
    el.scrollTop = 0;
    el.scrollLeft = 0;
  }}
>
  <!-- data-basemap: what is drawn on the map takes its contrast colours from the basemap, not the theme (--map-*, globals.css) -->
  <div bind:this={mapEl} data-basemap={baseLayer} class="absolute inset-0 z-0 h-full w-full"></div>
  {#if map}
    {#if !raster && tiles.kind === "vector"}
      {#key `${baseLayer}-${basemap.attempt}`}
        <VectorBaseLayer {map} variant={baseLayer} onStatus={handleBasemapStatus} />
      {/key}
    {/if}
    <!-- an open trip, line or journey (a desktop preview too) shows only its own stops -->
    <StopsLayer
      {map}
      stops={mapStops}
      visible={stopsVisible && trip == null && openLine == null && journey == null && preview == null}
      only={stopFocus}
      onSelect={handleSelectStop}
    />
    <TripLayer {map} {trip} {desktop} {vehMeta} liveVehicle={liveTripVeh} onSelectStop={handleSelectStop} />
    <JourneyAltLayer
      {map}
      routes={alts}
      active={journey?.itinerary ?? preview?.itinerary ?? null}
      fit={desktop && journey == null}
      onPick={handlePickAlt}
    />
    <JourneyLayer {map} {journey} {desktop} />
    <JourneyLayer {map} journey={preview} {desktop} fit={false} />
    <LineLayer
      {map}
      line={openLine}
      variant={openLine ? lineVariant : null}
      {desktop}
      rail={!!CITY[openLineCity].rail}
      city={openLineCity}
      {resolveStop}
      onSelectStop={pickStopFly}
    />
    <!-- while a route is drawn, hide the live fleet; a journey keeps only its own buses -->
    <VehicleLayer
      {map}
      vehicles={ownVehicles}
      ingest={vehicles}
      onVehicleClick={handleVehicleClick}
      hidden={trip != null || preview != null || (journey != null && journeyBuses == null)}
      line={openLine}
      lineCity={openLineCity}
      only={journeyBuses ?? stopOnly}
      {operatorFilter}
    />
    <!-- the rail overlay's trains: their own markers, fed to the animator with the page's fleet above -->
    <VehicleLayer
      {map}
      vehicles={railVehicles}
      ingest={null}
      onVehicleClick={handleVehicleClick}
      hidden={trip != null || preview != null || (journey != null && journeyBuses == null)}
      line={openLine}
      lineCity={openLineCity}
      only={journeyBuses ?? stopOnly}
      {operatorFilter}
    />
  {/if}

  <!-- a veil in the basemap's ground until its first paint, so slow tiles never read as an empty map; a sibling of the
       map container, so it carries data-basemap itself for --map-ground (globals.css) -->
  {#if !raster && tiles.kind === "vector" && basemap.status === "loading"}
    <div
      class="pointer-events-none absolute inset-0 z-[500] bg-(--map-ground) animate-fade"
      data-basemap={baseLayer}
      aria-hidden="true"
      out:fade={{ duration: 200, easing: quintOut }}
    >
      <div class="skeleton absolute inset-0 rounded-none opacity-20"></div>
    </div>
  {/if}

  <TopBar
    bind:menu={settingsOpen}
    {desktop}
    bind:searching
    pill={navShown || favsOpen}
    count={vehQ.data?.count ?? null}
    offline={!!vehQ.error}
    {stopsVisible}
    onToggleStops={toggleStops}
    {baseLayer}
    onBaseLayer={setBaseLayer}
    {stops}
    {railStops}
    {railVehicles}
    geoPos={geo.pos}
    onLocate={paletteLocate}
    onPickStop={pickStopFly}
    onPickVehicle={handleVehicleClick}
    onOpenLine={openLineView}
    onClearView={handleClearView}
    onOpenNearby={openNearby}
    {showNearby}
    onPickPlace={openPlace}
    onOpenConnections={openConnModal}
    {searchRef}
    {operatorFilter}
    onOperatorFilter={setOperatorFilter}
    onShowToast={showToast}
  />

  <!-- the bottom right column: a phone's LocateButton 14 px over the search pill (80 + 52), or 16 px over --safe-b
       where the tab bar and the pill are hidden, the saved places above it (Trasa ends the tab bar); md+ the
       LocateButton / RouteButton / NearbyButton column -->
  <div
    class="pointer-events-none fixed right-3 z-[1000] flex flex-col-reverse items-end gap-2 {navShown
      ? 'max-md:bottom-[calc(146px+var(--safe-b))]'
      : 'max-md:bottom-[calc(16px+var(--safe-b))]'} md:bottom-[calc(102px+env(safe-area-inset-bottom,0px))]"
  >
    <LocateButton status={geo.status} following={geoFollowing} onLocate={handleLocate} />
    <RouteButton onClick={openConnModal} />
    {#if showNearby}<NearbyButton onClick={openNearby} />{/if}
    {#if navShown}<PlacePills onPlan={planToSlot} />{/if}
  </div>
  <!-- the bar stays, inert, under a planner that grew out of its route end: the page shrinks back into it -->
  {#if (navShown || ((favsOpen || settingsOpen) && !desktop) || (connModalOpen && connFrom)) && !searching}
    <div class="contents" inert={connModalOpen}>
      <BottomNav
        tab={settingsOpen ? "settings" : favsOpen ? "favs" : "map"}
        onTab={onNavTab}
        onRoute={(from) => {
          favsOpen = settingsOpen = false;
          connFrom = prefersReducedMotion() ? null : from;
          openConnModal();
        }}
      />
    </div>
  {/if}

  {#if favsOpen && !desktop}
    <FavoritesView
      stops={allStops}
      {vehicles}
      onClose={() => (favsOpen = false)}
      onSearch={() => { favsOpen = false; searchRef.current?.focus(); }}
      onSelectStop={(s) => {
        favsOpen = false;
        pickStopFly(s);
      }}
      onPlan={planToSlot}
      onOpenVehicleCard={openVehicleCard}
    />
  {/if}
  {#if settingsPage}
    <SettingsView
      {stopsVisible}
      onToggleStops={toggleStops}
      {baseLayer}
      onBaseLayer={setBaseLayer}
      {operatorFilter}
      onOperatorFilter={setOperatorFilter}
      onClose={() => (settingsOpen = false)}
    />
  {/if}
  {#if mapPicks}
    <MapPicker
      picks={mapPicks}
      onPick={(p) => {
        mapPicks = null;
        if (p.kind === "stop") handleSelectStop(p.s);
        else handleVehicleClick(p.v);
      }}
      onClose={() => (mapPicks = null)}
    />
  {/if}

  {#if toast}
    <Toast {phoneTop} text={toast.text} onClose={closeToast} onPause={(p) => (toastPaused = p)} />
  {:else if NATIVE && appOutdated.current && !updateClosed}
    <Toast
      {phoneTop}
      text="Ta wersja aplikacji jest za stara"
      actionLabel="Zaktualizuj"
      onAction={() => location.assign("https://play.google.com/store/apps/details?id=app.unisic.map")}
      onClose={() => (updateClosed = true)}
    />
  {:else if cityOffer}
    {@const offered = cityOffer}
    <Toast
      {phoneTop}
      text={`Jesteś w okolicy: ${CITY[offered].name}.`}
      actionLabel="Przełącz"
      onAction={() => switchCity(offered)}
      onClose={() => {
        declineOffer(city, offered);
        cityOffer = null;
      }}
    />
  {:else if outage}
    <Toast
      {phoneTop}
      text={outage}
      actionLabel="Status"
      onAction={() => location.assign(pageUrl("/status"))}
      onClose={() => {
        outageClosed = true;
        outage = null;
      }}
    />
  {/if}

  <!-- the fleet card (charts and all) loads only when a vehicle card is first opened -->
  {#if cardSide}
    {#await import("@/components/brygady/VehicleSheet.svelte") then { default: VehicleSheet }}
      {#key cardSide}
        <VehicleSheet side={cardSide} city={isFleetCity(cardCity) ? cardCity : undefined} onClose={closeVehicleCard} onShowOnMap={showCardOnMap} />
      {/key}
    {:catch}
      <Toast
        text="Nie udało się wczytać karty pojazdu."
        actionLabel="Zamknij"
        onAction={closeVehicleCard}
        onClose={closeVehicleCard}
      />
    {/await}
  {/if}

  <!-- one sheet shown at a time: announcements over trip over journey over stop over nearby or
       line; closing the top one returns to whichever sheet was underneath. A covered trip or journey stays mounted
       (the trip's announcer lives on), hidden and inert; a covered stop, nearby or line unmounts -->
  {#if journey}
    <div class="contents" inert={journeyCovered} style:visibility={journeyCovered ? "hidden" : null}>
      {#key journey.gen}
        <JourneyView
          {journey}
          {desktop}
          onClose={closeJourney}
          onBackToSearch={handleBackToConnections}
          onSelectLeg={handleSelectJourneyLeg}
          onFocusStop={handleFocusJourneyStop}
          {vehicles}
        />
      {/key}
    </div>
  {/if}
  {#if trip}
    <div class="contents" inert={tripCovered} style:visibility={tripCovered ? "hidden" : null}>
      {#key trip.gen}
        <TripPanel
          {trip}
          {desktop}
          {vehMeta}
          liveVeh={liveTripVeh}
          onBack={tripFromStop ? backToStop : tripFromLine ? backToLine : null}
          backLabel={tripFromLine ? "Wróć do linii" : null}
          onClose={handleCloseAll}
          onFocusStop={handleFocusStop}
          onLocate={handleLocateVehicle}
          {following}
          onToggleFollow={toggleFollow}
          onRetry={retryTrip}
          onOpenVehicleCard={openVehicleCard}
          onShowToast={showToast}
          onOpenAlerts={openAnnouncements}
          initialSnap="half"
        />
      {/key}
    </div>
  {/if}
  {#if !journey && !journeyCovered}
    {#if liveStop}
      {#key `${liveStop.id}:${liveStop.designator}`}
        <StopView
          stop={liveStop}
          {desktop}
          {vehicles}
          onClose={handleCloseStop}
          onShowLive={handleShowLive}
          onShowStatic={handleShowStatic}
          onPlanRoute={handlePlanRoute}
          {walkM}
          onBoardVehicles={setStopBuses}
        />
      {/key}
    {:else if nearbyOpen}
      <NearbyView
        {desktop}
        stops={allStops}
        pos={nearbyPlace ?? geo.pos}
        geoStatus={geo.status}
        place={nearbyPlace}
        {vehicles}
        onSelectStop={pickStopFly}
        onShowLive={handleShowLive}
        onClose={closeNearby}
      />
    {:else if openLine}
      {#key `${openLineCity}-${openLine.operator}-${openLine.name}`}
        <LineView
          {desktop}
          line={openLine}
          city={openLineCity}
          {vehicles}
          {resolveStop}
          onSelectStop={pickStopFly}
          onPickVehicle={handleVehicleClick}
          onShowStatic={handleShowLineCourse}
          onVariant={setLineVariant}
          onClose={closeLine}
        />
      {/key}
    {/if}
  {/if}
  <!-- after the covered sheets: on close their inert goes first, so the focus restore can land in them -->
  {#if annOpen && annCtx}
    <AnnouncementsSheet {desktop} onClose={closeAnnouncements} trip={annCtx} />
  {/if}
  <!-- last: on md+ the docked planner shares the sheets' z-index and must lie over them -->
  <ConnectionsModal
    open={connModalOpen}
    onClose={closeConnModal}
    {stops}
    geoPos={geo.pos}
    geoStatus={geo.status}
    onLocate={geo.locate}
    initialFrom={connInitialFrom}
    initialPoint={connInitialPoint}
    initialSlot={connInitialSlot}
    onSelectStop={pickStopFly}
    onSelectConnection={handleSelectConnection}
    onPreviewConnection={handlePreviewConnection}
    onResults={(list) => (results = list)}
    {desktop}
    {vehicles}
    from={connFrom}
    shrink={navShown}
  />
</div>
