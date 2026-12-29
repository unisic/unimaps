<script lang="ts">
  import { untrack } from "svelte";

  import BottomSheet from "@/components/BottomSheet.svelte";
  import { useNow } from "@/components/hooks.svelte";
  import Icon from "@/components/Icon.svelte";
  import {
    ArrowLeftIcon,
    ArrowRightIcon,
    ArrowsClockwiseIcon,
    ArrowsHorizontalIcon,
    CardsIcon,
    CrosshairIcon,
    DotsThreeVerticalIcon,
    DropIcon,
    GpsFixIcon,
    GpsSlashIcon,
    LeafIcon,
    LightningIcon,
    ShareNetworkIcon,
    SnowflakeIcon,
    TicketIcon,
    WarningCircleIcon,
    WheelchairIcon,
    XIcon,
    type IconDef,
  } from "@/components/icon-paths";
  import ErrorState from "@/components/ui/ErrorState.svelte";
  import LineBadge from "@/components/ui/LineBadge.svelte";
  import ModeIcon from "@/components/ui/ModeIcon.svelte";
  import RequestStopTag from "@/components/ui/RequestStopTag.svelte";
  import { share } from "@/components/ui/ShareLink.svelte";
  import {
    clockActiveStop,
    countdown,
    delayClass,
    delayRule,
    detectLoopStops,
    displayStopName,
    formatPlatform,
    formatPrzezLoop,
    isBusStation,
    isMzk,
    notStartedEta,
    nowSecs,
    operatorColor,
    secsFromHHMM,
    stopClock,
    stopDelay,
    stopVisitAt,
    stopVisitIndex,
    tripHeaderDelay,
    tripMark,
    untilSecs,
    wallElapsed,
    wrapDay,
    transitMode,
    tripTimeMatchesStop,
    withoutRequestTail,
  } from "@/lib/client/format";
  import { serverNowSec } from "@/lib/client/api";
  import { announceStop, announcer, endAnnouncement } from "@/lib/client/announcer";
  import { announcementsOf, hasOperatorNews, hasOwnNews, noticeOperator, tripAlertCount, type TripAlerts } from "@/lib/client/announcements";
  import { CITY, cityOfId, getPageCity } from "@/lib/client/city";
  import { RAIL_NET } from "@/lib/client/railOverlay";
  import { isFleetCity } from "@/lib/client/fleet";
  import { findActiveStop, haversineMeters, type ActiveStopResult } from "@/lib/client/geo";
  import type {
    LatLng,
    Stop,
    TripTime,
    TripView as TripViewState,
    Vehicle,
    VehicleFeatures,
  } from "@/lib/client/types";
  import { stopToAnnounce, type Announced } from "@/lib/shared/announce";
  import { agencyStyle, lineAgency } from "@/lib/shared/cities";
  import { delayMinutes } from "@/lib/shared/departures";
  import { progressFromVehicle, stopAlongFor } from "@/lib/shared/trip-progress";

  let {
    trip,
    desktop,
    vehMeta,
    liveVeh,
    onBack,
    backLabel = null,
    onClose,
    onFocusStop,
    onLocate,
    following,
    onToggleFollow,
    onRetry,
    onOpenVehicleCard,
    onShowToast,
    onOpenAlerts,
    initialSnap = "half",
  }: {
    trip: TripViewState;
    desktop: boolean;
    /** vehicle the trip was opened from (extra header context), if any */
    vehMeta: Vehicle | null;
    /** fresh live poll for this trip's vehicle (matched by exec id): advances the
     *  highlighted stop, the "pojazd na" line and the header delay in real time */
    liveVeh: Vehicle | null;
    /** present when the trip was opened from a stop panel or a line: returns to it */
    onBack: (() => void) | null;
    /** the back button's name when it does not return to a stop */
    backLabel?: string | null;
    onClose: () => void;
    onFocusStop: (s: Stop) => void;
    /** fly the map to the vehicle (`id` = its fleet track, whose drawn position wins over the raw fix) */
    onLocate: (v: { id: string | null; lat: number; lon: number }) => void;
    /** the map keeps the bus in view (MapApp ends it on a drag or when the trip changes) */
    following: boolean;
    onToggleFollow: () => void;
    onRetry: () => void;
    /** open the MZK vehicle card over the map (closing it returns to this trip) */
    onOpenVehicleCard: (side: string) => void;
    onShowToast: (text: string) => void;
    /** open "Utrudnienia" for this trip: its own alerts and its network's announcements */
    onOpenAlerts: (ctx: TripAlerts) => void;
    initialSnap?: "peek" | "half" | "full";
  } = $props();

  /* the features rendered as chips in the menu (ecoVehicle has none, so it must not open an empty row) */
  const SHOWN_FEATURES = [
    "electric",
    "hydrogen",
    "hybrid",
    "airCondition",
    "lowFloor",
    "longVehicle",
    "ticketMachine",
  ] as const satisfies readonly (keyof VehicleFeatures)[];

  /** Fraction [0..1] of a half-row rail the vehicle has covered; `x` = stop units travelled into that half */
  const railScale = (x: number) => Math.max(0, Math.min(1, x * 2));
  const SAFE_PAD = "calc(env(safe-area-inset-bottom, 0px) + 1.25rem)";
  /* a fix this old is named under the status line (the age /brygady calls stale) */
  const STALE_FIX_S = 90;

  const clock = useNow();
  const now = $derived(clock.current);
  /* the epoch on `now`'s tick: an anchored course reads only this one value */
  const nowTs = $derived.by(() => {
    void now;
    return serverNowSec();
  });
  /* the ⋮ menu's anchor (viewport px) while it is open, flipped upward if near the bottom */
  let menuAt = $state.raw<{ top?: number; bottom?: number; right: number; maxH: number } | null>(null);
  let menuBtn: HTMLButtonElement | undefined = $state();
  let menuEl: HTMLDivElement | undefined = $state();
  let scrollEl: HTMLDivElement | undefined = $state();

  /** Mounts the fixed details menu on document.body so BottomSheet's translate3d does not trap its containing block. */
  function portal(node: HTMLElement) {
    document.body.appendChild(node);
    return {
      destroy() {
        node.remove();
      },
    };
  }

  /* last-known live fix: when the vehicle drops off the 5 s feed mid-view
     (finished/stale/pruned) keep the freshest progress instead of regressing
     to the opening snapshot; reset whenever a different trip is shown */
  type Held = { gen: number; veh: Vehicle | null; vti: number | null };
  let held = $state.raw<Held | null>(null);
  $effect(() => {
    const lv = liveVeh;
    const g = trip.gen;
    if (!lv) return;
    untrack(() => {
      const prev = held && held.gen === g ? held : null;
      if (prev?.veh === lv) return;
      held = { gen: g, veh: lv, vti: lv.geo_seq ?? lv.current_stop_sequence ?? prev?.vti ?? null };
    });
  });
  const lastLive = $derived<Held>(
    liveVeh
      ? { gen: trip.gen, veh: liveVeh, vti: liveVeh.geo_seq ?? liveVeh.current_stop_sequence ?? (held?.gen === trip.gen ? held.vti : null) }
      : held && held.gen === trip.gen
        ? held
        : { gen: trip.gen, veh: null, vti: null },
  );

  const currentVeh = $derived(liveVeh ?? lastLive.veh ?? vehMeta);
  /* the zbiorkom city of the trip (its ids carry the slug); "bb" for KB/MZK */
  const zbCity = $derived(cityOfId(trip.execId) !== "bb" ? cityOfId(trip.execId) : cityOfId(trip.tripId));
  const tripOp = $derived(currentVeh?.operator ?? trip.operator ?? (zbCity !== "bb" ? "GZM" : undefined));
  const isMzkTrip = $derived(isMzk(tripOp, trip.line));
  const isGzmTrip = $derived(tripOp === "GZM");
  /* fleet card key: MZK side number; a fleet zbiorkom city's key from the vehicle id (GZM `<op>_<fleet>`: side_number is the bare fleet label) */
  const vehId = $derived(currentVeh?.id ?? trip.execId);
  const cardSide = $derived(
    isGzmTrip
      ? isFleetCity(zbCity) && vehId?.startsWith(`${zbCity}:`)
        ? vehId.slice(zbCity.length + 1)
        : null
      : isMzkTrip
        ? (currentVeh?.side_number ?? null)
        : null,
  );
  const tripAgency = $derived(trip.agency ?? lineAgency(zbCity, currentVeh?.agency, trip.line));
  /* a merged city's organiser of the trip (rybnik: KM Rybnik, MZK Jastrzębie-Zdrój, BKM Żory, a gmina), the Skibus */
  const agency = $derived(agencyStyle(zbCity, tripAgency));
  /* a train of the rail network: on any page its colours, label and wording are that network's */
  const rail = $derived(isGzmTrip && CITY[zbCity].rail === true);
  const lineColor = $derived(operatorColor(tripOp, trip.line === "…" ? null : trip.line, isGzmTrip ? zbCity : undefined, tripAgency));
  const mode = $derived(rail ? "train" : transitMode(tripOp, currentVeh?.vehicle_type));
  /* the travelled rail and a passed stop's ring: the line colour at 45 % over the card */
  const railDim = $derived(`color-mix(in srgb, ${lineColor} 45%, transparent)`);
  /* reading the store keeps its poll running while a trip is open (lib/client/announcements.ts) */
  const ann = announcementsOf(getPageCity());
  const ownAlerts = $derived(trip.alerts ?? []);
  const newsOperator = $derived(noticeOperator(zbCity, isMzkTrip, agency));
  const alertsCtx = $derived<TripAlerts>({ alerts: ownAlerts, network: zbCity, operator: newsOperator, line: trip.line, rail });
  const alertCount = $derived(tripAlertCount(ann.items, alertsCtx));
  const hasFeed = $derived(
    (zbCity === getPageCity() && hasOwnNews(zbCity) && hasOperatorNews(zbCity, newsOperator)) || (zbCity === RAIL_NET && ann.rail),
  );
  const opName = $derived(
    agency?.name ?? (isGzmTrip ? CITY[zbCity].name : isMzkTrip ? "MZK Bielsko-Biała" : "Komunikacja Beskidzka"),
  );
  /* the shared notes and ETA say "Pojazd"; a train's say "Pociąg" */
  const vehWord = (s: string): string => (rail ? s.replace(/^Pojazd\b/, "Pociąg").replace(/\bpojazd na:/, "pociąg na:") : s);
  const loading = $derived(trip.status === "loading");
  const failed = $derived(trip.status === "error");

  const hasLiveCoords = $derived(
    (currentVeh != null && Number.isFinite(currentVeh.lat) && Number.isFinite(currentVeh.lon)) ||
      (trip.vehicle != null && Number.isFinite(trip.vehicle.lat) && Number.isFinite(trip.vehicle.lon)),
  );
  const isLiveWithLoc = $derived(trip.isLive && hasLiveCoords);
  /* a train no vehicle reports: the operator's per stop predictions drive the times, nothing is on the map */
  const predicted = $derived(trip.predicted === true && !hasLiveCoords);
  /* MZK bus waiting at the first stop of a course that has not begun: OnTime's delay
     and per-stop times are a placeholder (now - scheduled start): show the schedule,
     "czeka na odjazd" and never a delay (backend/src/mzk_state.rs) */
  const notStarted = $derived(isLiveWithLoc && currentVeh?.not_started === true);
  /* a metro train placed by the timetable (`scheduled`): its position is no fix, so no "Na żywo" */
  const liveMark = $derived(tripMark(trip.canceled, currentVeh, isLiveWithLoc, predicted));

  /* time since the app got the shown position (named in the header once `stale`), ticking every 5 s while the tab is visible. A new
     `fix_at` (MZK: every ping, even a bus standing still; KB: only a changed position, upstream has no ping time)
     restarts it at 0; the first fix of an opened trip (the sheet is keyed by trip.gen) counts from `fix_at` itself,
     when it was taken. A timetable-placed metro train (`scheduled`) has no fix */
  let fixSeen = $state.raw<{ fix: number; at: number } | null>(null);
  $effect(() => {
    const f = currentVeh?.fix_at;
    if (typeof f !== "number" || !Number.isFinite(f)) return;
    untrack(() => {
      if (fixSeen?.fix !== f) fixSeen = { fix: f, at: fixSeen ? serverNowSec() : f };
    });
  });
  const ageClock = useNow(5000);
  const fixAge = $derived.by(() => {
    void ageClock.current;
    if (!isLiveWithLoc || currentVeh?.scheduled || !fixSeen) return null;
    return Math.max(0, Math.round(serverNowSec() - fixSeen.at));
  });
  const stale = $derived(fixAge != null && fixAge >= STALE_FIX_S);
  /* the vehicle as the ⋮ menu's card row names it: model, then the side number (a train's is printed bare) */
  const vehLabel = $derived(
    [currentVeh?.model, currentVeh?.side_number && `${rail ? "" : "#"}${currentVeh.side_number}`]
      .filter(Boolean)
      .join(" · "),
  );

  /* prefer the live poll's current stop over the snapshot; geo_seq (GPS, sent only while upstream's index is
     stale) beats current_stop_sequence: a stale hint puts a bus on the OUTBOUND leg of a loop */
  const liveVti = $derived(liveVeh?.geo_seq ?? liveVeh?.current_stop_sequence ?? lastLive.vti);

  /* own deriveds so the work below reruns only when these fields change, not on every new trip object */
  const rawTimes = $derived(trip.rawTimes);
  /** the visit of the stop row the course was opened from, -1 = none (the clock then guesses the day) */
  const anchorVisit = $derived(
    trip.stop && trip.stopPlanTs != null
      ? stopVisitAt(rawTimes, trip.stop, nowSecs(new Date(trip.stopPlanTs * 1000)))
      : -1,
  );
  const tripStops = $derived(trip.stops);
  const shapeId = $derived(trip.shapeId);
  const routed = $derived(trip.routed);

  /** schedule index → resolved physical stop (for fly-to on tap and coordinate lookup) */
  const stopByIndex = $derived.by(() => {
    const m = new Map<number, Stop>();
    for (const r of tripStops) m.set(r.t.index, r.s);
    return m;
  });

  /** along-route metres of every stop on the drawn road shape: the same projection the server stores,
   *  so the vehicle's `dist_m` can be read against it. Only when the drawn shape IS the server shape
   *  the vehicle reports (trip.shapeId === liveVeh.shape, checked below); KB only (MZK's index and
   *  odometer come straight from the operator). */
  const stopAlong = $derived.by(() => {
    if (isMzkTrip || !shapeId || !routed) return null;
    const refs = rawTimes.map((t): LatLng | null => {
      const s = stopByIndex.get(t.index);
      return s ? [s.lat, s.lon] : null;
    });
    return stopAlongFor(routed, refs);
  });

  /* Dynamically determine the active stop index (current stop the bus is at/approaching) */
  const activeStop = $derived.by((): ActiveStopResult => {
    const times = rawTimes;
    if (!times.length) return { index: 0, isAtStop: false };

    if (isLiveWithLoc && tripStops.length > 0) {
      const v = liveVeh ?? trip.vehicle;
      if (v && Number.isFinite(v.lat) && Number.isFinite(v.lon)) {
        // the server tracks the vehicle with continuity (twin stops of an out-and-back, a frozen upstream
        // index): its along-route distance says WHERE on the route the bus is, whatever upstream's index says
        const sp = progressFromVehicle(stopAlong, shapeId, liveVeh, liveVti ?? trip.vti);
        if (sp) return { index: sp.index, isAtStop: sp.at, progress: sp.progress };
        return findActiveStop(
          times.map((t) => {
            const s = stopByIndex.get(t.index);
            return s ? { lat: s.lat, lon: s.lon } : null;
          }),
          {
            lat: v.lat,
            lon: v.lon,
            at_stop: liveVeh?.at_stop,
            current_stop_sequence: liveVti ?? trip.vti,
          },
          liveVti ?? trip.vti,
        );
      }
    }

    // a cancelled course without a vehicle goes nowhere
    if (trip.canceled) return { index: 0, isAtStop: false, progress: 0 };
    // no live GPS fix: by the clock (a predicted train by its per-stop forecasts)
    const plan = trip.stopPlanTs;
    const anchor = plan != null && anchorVisit >= 0 ? { index: anchorVisit, elapsed: wallElapsed(plan, nowTs) } : undefined;
    return clockActiveStop(times, now, predicted, anchor);
  });

  const vti = $derived(activeStop.index);
  const isAtStop = $derived(activeStop.isAtStop);

  /* Stop announcements, GZM only (the recordings are ZTM's): `vti` is the stop being served while `isAtStop`, else
     the one being approached. Leaving the previous stop says "Następny przystanek" + `vti`; pulling into it (within
     ANNOUNCE_NEAR_M of the pole) or standing at it repeats its name alone (`stopToAnnounce`: each once per stop, so a
     poll that leaves `vti` alone or a fix jittering across the radius stays silent). The switch is in the settings
     (TopBar) and persists; switching it on applies the same rule at once. Unmount (the sheet is keyed by trip.gen)
     only ends the announcement in flight: the next live trip announces again while the switch is on */
  const ANNOUNCE_NEAR_M = 50;
  const canAnnounce = $derived(getPageCity() === "gzm" && zbCity === "gzm" && isLiveWithLoc && !notStarted);
  // shortcut: straight-line metres, so a stop beside an earlier part of a loop is repeated early; use stopAlong - dist_m if that bites
  const nearStop = $derived.by(() => {
    if (!canAnnounce || isAtStop) return isAtStop;
    const v = liveVeh ?? trip.vehicle;
    const s = stopByIndex.get(rawTimes[vti]?.index ?? -1);
    return !!v && !!s && haversineMeters(v.lat, v.lon, s.lat, s.lon) <= ANNOUNCE_NEAR_M;
  });
  let announced: Announced = { next: -1, name: -1 };
  $effect(() => {
    if (!announcer.current) return void (announced = { next: -1, name: -1 });
    const say = canAnnounce ? stopToAnnounce(announced, vti, isAtStop, nearStop) : null;
    if (!say) return;
    announced = say === "next" ? { ...announced, next: vti } : { next: Math.max(announced.next, vti), name: vti };
    const name = rawTimes[vti]?.stop_name;
    if (name) untrack(() => announceStop(name, say === "next"));
  });
  $effect(() => endAnnouncement);

  const activeProgress = $derived(Math.max(0, Math.min(1, activeStop.progress ?? (isAtStop ? 1 : 0.5))));
  /* the vehicle on the rail in stop units: k = at stop k, k + p = between stops k and k + 1 */
  const railPos = $derived(Math.min(rawTimes.length - 1, Math.max(-0.5, isAtStop ? vti : vti - 1 + activeProgress)));
  const rule = $derived(delayRule(currentVeh, isGzmTrip && !rail));
  const headerDelay = $derived(
    tripHeaderDelay(currentVeh, rawTimes[vti ?? -1]?.estimate?.time_diff, notStarted, trip.canceled),
  );
  const direction = $derived(trip.direction || vehMeta?.headsign);
  const first = $derived(rawTimes[0]);
  const loopStops = $derived(detectLoopStops(rawTimes));

  /* the visit the header speaks of and the list centres: the opened stop's, else the next one */
  const scrollTargetIdx = $derived.by(() => {
    if (vti == null) return -1;
    const tappedIdx = trip.stop ? stopVisitIndex(rawTimes, trip.stop, vti, trip.isLive) : -1;
    return tappedIdx >= 0 ? tappedIdx : vti;
  });


  function delayPhrase(td: number): string {
    if (Math.abs(td) <= 60) return "Na czas";
    const m = delayMinutes(td);
    return m > 0 ? `${m}\u00a0min spóźnienia` : `${-m}\u00a0min przed czasem`;
  }

  /* the header's one status line: segments joined by " · ", each a run of [text, class] pieces */
  type Piece = readonly [text: string, cls: string];
  const target = $derived.by((): Piece[][] => {
    if (loading || failed || trip.canceled || notStarted) return [];
    if (!trip.stop && !trip.isLive && !predicted) {
      return first ? [[[`kurs ${first.departure_time} z ${displayStopName(first.stop_name)}`, ""]]] : [];
    }
    const idx = scrollTargetIdx;
    const t = rawTimes[idx];
    if (!t) return [];
    const r = rowOf(t, idx);
    const name: Piece = [displayStopName(r.coord?.onRequest ? withoutRequestTail(t.stop_name) : t.stop_name), "text-text"];
    const soon = r.soon === "teraz" ? " teraz" : r.soon.endsWith(" min") ? ` za\u00a0${r.soon.replace(" ", "\u00a0")}` : "";
    const seg: Piece[] =
      isLiveWithLoc && idx === vti && isAtStop
        ? [[rail ? "Na stacji " : "Na przystanku ", ""], name]
        : (isLiveWithLoc || predicted) && r.passed
          ? [name, [` ${rail ? "minięta" : "minięty"} ${r.clock}`, ""]]
          : soon
            ? [name, [soon, "font-semibold text-text"]]
            : [name, [` o ${r.clock}`, ""]];
    return r.status ? [seg, [[r.status, "text-late"]]] : [seg];
  });
  const statusSegs = $derived.by((): Piece[][] => {
    if (liveMark === "canceled") return [[["Kurs odwołany", "font-medium text-late"]]];
    if (liveMark === "waiting") {
      const plan = notStartedEta(trip, now).split(" · ").slice(1);
      return [[["Czeka na odjazd", "font-medium text-late"]], ...plan.map((s): Piece[] => [[s, ""]])];
    }
    const delay: Piece | null =
      (isLiveWithLoc || predicted) && headerDelay != null
        ? [delayPhrase(headerDelay), `font-medium ${delayClass(headerDelay)}`]
        : null;
    const lead: Piece[][] =
      liveMark === "live"
        ? [delay ? [["Na żywo, ", "sr-only"], delay] : [["Na żywo", "font-medium text-text"]]]
        : [
            [[liveMark === "predicted" ? "Prognoza" : liveMark === "timetable" ? "Z rozkładu" : "Rozkładowy", "font-medium text-text"]],
            ...(delay ? [[delay]] : []),
          ];
    return [...lead, ...target];
  });

  /* centre the active row on open and while the user hasn't manually scrolled away: only scrolling input counts,
     a tap on a row, the bell or the flag does not */
  const SCROLL_KEYS = new Set(["PageUp", "PageDown", "Home", "End", "ArrowUp", "ArrowDown"]);
  let userScrolled = false;
  $effect(() => {
    const box = scrollEl;
    if (!box) return;
    const mark = () => {
      userScrolled = true;
    };
    const onKey = (e: KeyboardEvent) => {
      if (SCROLL_KEYS.has(e.key)) mark();
    };
    // a press right of the content box is on the scrollbar
    const onDown = (e: PointerEvent) => {
      if (e.target === box && e.offsetX >= box.clientWidth) mark();
    };
    box.addEventListener("wheel", mark, { passive: true });
    box.addEventListener("touchmove", mark, { passive: true });
    box.addEventListener("keydown", onKey);
    box.addEventListener("pointerdown", onDown);
    return () => {
      box.removeEventListener("wheel", mark);
      box.removeEventListener("touchmove", mark);
      box.removeEventListener("keydown", onKey);
      box.removeEventListener("pointerdown", onDown);
    };
  });
  $effect(() => {
    // read before the ?. chain: a short-circuit while the list is still loading would drop the dependency
    const idx = scrollTargetIdx;
    const box = scrollEl;
    const row = box?.querySelector("ol")?.children[idx];
    if (!box || !row || userScrolled) return;
    const b = box.getBoundingClientRect();
    const r = row.getBoundingClientRect();
    box.scrollTo({ top: box.scrollTop + r.top - b.top - (box.clientHeight - r.height) / 2, behavior: "smooth" });
  });

  /* close the ⋮ menu on a tap outside (including sheet drags), scroll, resize, or Escape */
  $effect(() => {
    if (!menuAt) return;
    const onDown = (e: PointerEvent) => {
      const t = e.target as Node;
      if (!menuEl?.contains(t) && !menuBtn?.contains(t)) menuAt = null;
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      menuAt = null;
      menuBtn?.focus();
    };
    const onDismiss = () => (menuAt = null);
    document.addEventListener("pointerdown", onDown);
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("resize", onDismiss);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("resize", onDismiss);
    };
  });

  function menuPos(): { top?: number; bottom?: number; right: number; maxH: number } | null {
    const r = menuBtn?.getBoundingClientRect();
    if (!r) return null;
    const right = Math.max(12, window.innerWidth - r.right);
    const spaceBelow = window.innerHeight - r.bottom - 18;
    const spaceAbove = r.top - 18;
    // Flip upward when near the bottom (e.g. mobile peek snap) so the menu never clips off-screen
    if (spaceBelow < 220 && spaceAbove > spaceBelow) {
      return { bottom: window.innerHeight - r.top + 6, right, maxH: Math.max(160, spaceAbove) };
    }
    return { top: r.bottom + 6, right, maxH: Math.max(160, spaceBelow) };
  }
  function toggleMenu() {
    menuAt = menuAt ? null : menuPos();
  }

  const feats = $derived(currentVeh?.features);
  const locateFix = $derived(
    currentVeh && Number.isFinite(currentVeh.lat) && Number.isFinite(currentVeh.lon) ? currentVeh : trip.vehicle,
  );
  const hasDetails = $derived(!loading && !failed);
  /* the bar's one tonal button: back to the stop the course was opened from (left), else close (right) */
  const exitLabel = $derived(onBack ? (backLabel ?? (rail ? "Wróć do stacji" : "Wróć do przystanku")) : "Zamknij trasę");
  const followLabel = $derived(
    following ? `Przestań śledzić ${rail ? "pociąg" : "pojazd"}` : `Śledź ${rail ? "pociąg" : "pojazd"} na mapie`,
  );

  /** One stop row's figures (the tsx computed them inline in the list). */
  function rowOf(t: TripTime, idx: number) {
    const passed = idx < vti;
    const planned = secsFromHHMM(t.departure_time);
    const canceled = t.canceled === true || trip.canceled === true;
    /* passed: the recorded arrival; ahead: the live forecast, by the same rule as the header (`delayRule`) */
    const forecast = notStarted ? null : stopDelay(rule, t.estimate?.time_diff, headerDelay);
    const actual =
      !(isLiveWithLoc || predicted) || notStarted || planned == null
        ? null
        : passed
          ? (trip.arrived?.[idx] ?? (forecast != null ? planned + forecast : null))
          : forecast != null
            ? planned + forecast
            : null;
    const rowDiff = actual != null && planned != null ? wrapDay(actual - planned) : null;
    /* ahead, a forecast in the header's own words is not repeated on every row; a passed stop keeps its record */
    const delayText =
      rowDiff == null
        ? ""
        : passed || headerDelay == null || delayPhrase(rowDiff) !== delayPhrase(headerDelay)
          ? delayPhrase(rowDiff)
          : "";
    const left = actual != null && !passed ? untilSecs(actual, now) : Infinity;
    const coord = stopByIndex.get(t.index);
    const selected = !!trip.stop && tripTimeMatchesStop(t, trip.stop);
    const last = idx === rawTimes.length - 1;
    return {
      isCurrent: idx === vti,
      passed,
      planned,
      actual,
      rowDiff,
      delayText,
      left,
      clock: actual != null && planned != null && !canceled ? stopClock(planned, rowDiff) : t.departure_time,
      soon: !canceled && left < 3600 ? countdown(actual, now) : "",
      coord,
      plat: formatPlatform(t.platform, isBusStation(t.stop_name, coord), coord?.rail),
      canceled,
      /* a passed stop's deviation is the struck plan beside the recorded time, so only a cancellation needs words */
      status: canceled ? (rail && !trip.canceled ? "bez postoju" : "odwołany") : "",
      selected,
      first: idx === 0,
      last,
    };
  }
</script>

<!-- Neutral vehicle-feature chip: a fact about the bus, so no colour of its own. -->
{#snippet feature(icon: IconDef, weight: "bold" | "fill", label: string, title?: string)}
  <span class="inline-flex items-center gap-1 rounded-full bg-tint/6 px-2 py-0.5 text-text-mute" {title}>
    <span class="text-[12px]"><Icon {icon} {weight} /></span>
    {label}
  </span>
{/snippet}

<!-- The live bus on the rail: `top` places it `off` stop units below its row's middle (a unit is one card's height, from
     a low passed row too: its middle is that far from the next card's). -->
{#snippet bus(off: number, low: boolean)}
  <span
    class="absolute left-[17px] z-10 grid h-[26px] w-[26px] -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full text-[15px] text-white transition-[top] duration-300 ease-out-soft"
    style:top="calc(50% + {off} * {low ? '3.5rem' : '100%'})"
    style:box-shadow="0 0 0 2.5px var(--row-bg), 0 2px 6px rgb(0 0 0 / 0.4)"
    style:background={lineColor}
  >
    <ModeIcon {mode} />
  </span>
{/snippet}

<!-- back (left of the badge) or close (right of the controls): the bar's one tonal circle -->
{#snippet exit()}
  <button
    type="button"
    onclick={onBack ?? onClose}
    aria-label={exitLabel}
    title={exitLabel}
    class="tap grid size-10 shrink-0 place-items-center rounded-full bg-surface-2 text-[19px] text-text transition-colors duration-150 ease-out-soft hover:bg-surface-3"
  >
    <Icon icon={onBack ? ArrowLeftIcon : XIcon} />
  </button>
{/snippet}

<!-- opens at half (2/4) screen so route & map vehicle are both visible; swipe up to 3/4 or down to peek. A swipe-down
     dismiss or Escape leaves this layer only: back to the stop or line the course was opened from -->
<BottomSheet {desktop} onClose={onBack ?? onClose} ariaLabel={`Trasa linii ${trip.line}`} {initialSnap}>
  {#snippet header()}
    <header class="pb-3 md:pt-2">
      <!-- one bar: badge, direction and the live controls; sharing sits in the menu -->
      <div class="flex min-h-16 items-center gap-2.5 py-1.5 pl-3 pr-2">
        {#if onBack}{@render exit()}{/if}
        <LineBadge
          line={trip.line}
          operator={isGzmTrip ? "GZM" : isMzkTrip ? "MZK" : "KB"}
          city={isGzmTrip ? zbCity : undefined}
          agency={tripAgency}
          big
        />
        <h2
          class="line-clamp-2 min-w-0 flex-1 text-[17px] font-[650] leading-[1.2] tracking-[-0.02em] text-balance wrap-break-word text-text"
        >
          {loading ? "Wczytywanie…" : direction ? displayStopName(direction) : `Linia ${trip.line}`}
        </h2>
        <div class="flex shrink-0 items-center">
          {#if isLiveWithLoc && locateFix}
            {@const fix = locateFix}
            <button
              type="button"
              onclick={() => {
                if (!following) onLocate({ id: currentVeh?.id ?? trip.execId, lat: fix.lat, lon: fix.lon });
                onToggleFollow();
              }}
              aria-label={followLabel}
              title={followLabel}
              aria-pressed={following}
              class="tap grid size-10 shrink-0 place-items-center rounded-full text-[19px] transition-colors duration-150 ease-out-soft {following
                ? 'bg-primary-dim text-primary'
                : 'text-text hover:bg-tint/8'}"
            >
              <Icon icon={CrosshairIcon} weight={following ? "fill" : "bold"} />
            </button>
          {/if}
          {#if hasDetails}
            <button
              bind:this={menuBtn}
              type="button"
              aria-label={ownAlerts.length ? `Szczegóły kursu, utrudnienia: ${ownAlerts.length}` : "Szczegóły kursu"}
              aria-haspopup="true"
              aria-expanded={menuAt != null}
              onclick={toggleMenu}
              class="tap relative grid size-10 shrink-0 place-items-center rounded-full text-[19px] text-text transition-colors duration-150 ease-out-soft {menuAt
                ? 'bg-tint/10'
                : 'hover:bg-tint/8'}"
            >
              <Icon icon={DotsThreeVerticalIcon} weight="bold" />
              {#if ownAlerts.length}
                <span class="absolute right-1.5 top-1.5 size-2 rounded-full bg-late ring-2 ring-surface" aria-hidden="true"
                ></span>
              {/if}
            </button>
          {/if}
          {#if !onBack}<span class="ml-1 flex">{@render exit()}</span>{/if}
        </div>
      </div>
      {#if hasDetails && menuAt}
        <!-- portaled to body: BottomSheet's translate3d would otherwise become the fixed containing block and shift it off-screen -->
        <div
          use:portal
          bind:this={menuEl}
          role="presentation"
          onpointerdown={(e) => e.stopPropagation()}
          class="surface kb-scroll fixed z-[1050] w-[min(300px,calc(100vw-24px))] overflow-y-auto rounded-[20px] p-2 text-[13.5px] animate-drop {menuAt.bottom != null
            ? 'origin-bottom-right'
            : 'origin-top-right'}"
          style:top={menuAt.top != null ? `${menuAt.top}px` : undefined}
          style:bottom={menuAt.bottom != null ? `${menuAt.bottom}px` : undefined}
          style:right="{menuAt.right}px"
          style:max-height="calc({menuAt.maxH}px - env(safe-area-inset-bottom, 0px))"
        >
          <div class="flex items-center gap-2 px-3 py-2">
            <span
              class="h-2 w-2 rounded-full {isGzmTrip ? 'bg-gzm' : isMzkTrip ? 'bg-mzk' : 'bg-kb'}"
              style:background={agency?.color ?? (rail ? CITY[zbCity].color : undefined)}
              aria-hidden="true"
            ></span>
            <span class="min-w-0 flex-1 text-[12px] font-medium text-text-faint"
              >{opName}{trip.tripName ? ` · ${trip.tripName}` : ""}</span
            >
          </div>
          <button
            type="button"
            onclick={async () => {
              menuAt = null;
              const title = `Linia ${trip.line}${direction ? ` → ${displayStopName(direction)}` : ""}`;
              if (await share(title, window.location.href)) onShowToast("Skopiowano link");
            }}
            class="tap-row flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left text-text hover:bg-tint/5 active:bg-tint/8"
          >
            <Icon icon={ShareNetworkIcon} class="text-[17px] text-text-mute" />
            <span class="min-w-0 flex-1">Udostępnij kurs</span>
          </button>
          <!-- how old the shown position is: the header names it only once stale -->
          {#if fixAge != null}
            <p class="flex items-center gap-3 px-3 py-2.5 text-text">
              <Icon icon={stale ? GpsSlashIcon : GpsFixIcon} class="shrink-0 text-[17px] {stale ? 'text-late' : 'text-text-mute'}" />
              <span class="min-w-0 flex-1">
                <span class="block">Ostatni sygnał GPS</span>
                <span class="block text-[12px] tabular-nums {stale ? 'text-late' : 'text-text-mute'}"
                  >{fixAge < 60 ? `${fixAge} s` : `${Math.floor(fixAge / 60)} min`} temu</span
                >
              </span>
            </p>
          {/if}
          {#if cardSide}
            {@const side = cardSide}
            <a
              href={`/brygady?${zbCity !== "bb" ? `city=${zbCity}&` : ""}tabor=${encodeURIComponent(side)}`}
              onclick={(e) => {
                // a modified click still opens the fleet page in a new tab
                if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
                e.preventDefault();
                menuAt = null;
                onOpenVehicleCard(side);
              }}
              class="tap-row group flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-text hover:bg-tint/5 active:bg-tint/8"
            >
              <Icon icon={CardsIcon} class="text-[17px] text-text-mute" />
              <span class="min-w-0 flex-1">
                <span class="block">Karta pojazdu</span>
                <span class="block truncate text-[12px] tabular-nums text-text-mute"
                  >{rail ? "" : "#"}{currentVeh?.side_number ?? side}{currentVeh?.model ? ` · ${currentVeh.model}` : ""}</span
                >
              </span>
              <Icon
                icon={ArrowRightIcon}
                class="text-[14px] text-text-faint transition-transform duration-200 group-hover:translate-x-0.5"
              />
            </a>
          {:else if vehLabel}
            <!-- a vehicle without a fleet card (KB) is still named here, as the header's chip did -->
            <p class="flex items-center gap-3 px-3 py-2.5 text-text">
              <span class="shrink-0 text-[17px] text-text-mute"><ModeIcon {mode} weight="bold" /></span>
              <span class="min-w-0 flex-1 truncate tabular-nums">{vehLabel}</span>
            </p>
          {/if}
          {#if ownAlerts.length || hasFeed}
            <button
              type="button"
              onclick={() => {
                menuAt = null;
                onOpenAlerts(alertsCtx);
              }}
              class="tap-row flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left text-text hover:bg-tint/5 active:bg-tint/8"
            >
              <Icon icon={WarningCircleIcon} class="text-[17px] {ownAlerts.length ? 'text-late' : 'text-text-mute'}" />
              <span class="min-w-0 flex-1">Utrudnienia</span>
              {#if alertCount > 0}
                <span class="text-[12.5px] tabular-nums text-text-mute">{alertCount}</span>
              {/if}
            </button>
          {/if}
          {#if loopStops.length > 0}
            <p
              class="flex items-center gap-3 px-3 py-2.5 text-text"
              title={`Kurs realizowany przez pętlę: ${loopStops.map(displayStopName).join(", ")}`}
            >
              <Icon icon={ArrowsClockwiseIcon} class="text-[17px] text-text-mute" />
              <span class="min-w-0 flex-1">
                przez {loopStops.map((l) => formatPrzezLoop(displayStopName(l))).join(", ")}
              </span>
            </p>
          {/if}
          {#if feats && SHOWN_FEATURES.some((k) => feats[k])}
            <div class="mt-1 flex flex-wrap gap-1.5 border-t border-hairline px-3 pb-1.5 pt-3 text-[11.5px]">
              {#if feats.electric}{@render feature(LightningIcon, "fill", "Elektryczny")}{/if}
              {#if feats.hydrogen}{@render feature(DropIcon, "fill", "Wodorowy")}{/if}
              {#if feats.hybrid}{@render feature(LeafIcon, "fill", "Hybrydowy")}{/if}
              {#if feats.airCondition}{@render feature(SnowflakeIcon, "bold", "Klimatyzowany")}{/if}
              {#if feats.lowFloor}{@render feature(WheelchairIcon, "bold", "Niskopodłogowy")}{/if}
              {#if feats.longVehicle}
                {@render feature(ArrowsHorizontalIcon, "bold", "Przegubowy", "Pojazd przegubowy, 18 m")}
              {/if}
              {#if feats.ticketMachine}{@render feature(TicketIcon, "bold", "Biletomat", "Biletomat na pokładzie")}{/if}
            </div>
          {/if}
        </div>
      {/if}
      <!-- one sentence: live or not, late or not, when the opened (else the next) stop comes -->
      <p class="mt-0.5 px-4 text-[13.5px] leading-[1.4] tabular-nums text-pretty text-text-mute" aria-live="polite">
        {#if liveMark === "live"}<span
            class="mr-1.5 inline-block size-2 rounded-full align-[1px] {stale ? 'bg-text-faint' : 'bg-good'}"
            aria-hidden="true"
          ></span>{/if}{#each statusSegs as seg, i (i)}{#if i}{"\u00a0· "}{/if}{#each seg as [text, cls], j (j)}<span
              class={cls}>{text}</span
            >{/each}{/each}{#if trip.status === "routing"}<span
            class="ml-1.5 inline-block size-3 animate-spin rounded-full border-[1.5px] border-text-faint border-t-text align-[-1px]"
            aria-hidden="true"
          ></span>{/if}
      </p>
      {#if liveMark === "live" && stale && fixAge != null}
        <p class="mt-0.5 px-4 text-[12.5px] tabular-nums text-text-faint">
          Ostatni sygnał GPS {Math.floor(fixAge / 60)} min temu
        </p>
      {/if}
      {#if trip.note}
        <p class="mt-1.5 px-4 text-[12.5px] font-medium text-late">{vehWord(trip.note)}</p>
      {/if}
    </header>
  {/snippet}

  <div bind:this={scrollEl} class="kb-scroll h-full overflow-y-auto">
    {#if failed}
      <ErrorState {onRetry} message={trip.errorMsg} />
    {:else if loading}
      <div aria-hidden="true" class="flex flex-col gap-1.5 px-3 pt-2" style:padding-bottom={SAFE_PAD}>
        {#each { length: 8 }, i (i)}
          <div class="flex min-h-14 items-center rounded-2xl bg-surface-2 pl-2 pr-4">
            <span class="flex w-12 shrink-0 justify-end"><span class="skeleton block h-3.5 w-9"></span></span>
            <span class="w-[34px] shrink-0"><span class="skeleton ml-[10px] block size-3.5 rounded-full"></span></span>
            <span class="skeleton ml-1 h-3.5 flex-1"></span>
            <span class="skeleton ml-4 h-3.5 w-12"></span>
          </div>
        {/each}
      </div>
    {:else if rawTimes.length === 0}
      <p class="px-5 pb-6 pt-3 text-[13px] text-text-mute">
        {isLiveWithLoc
          ? `Przewoźnik nie podaje teraz kursu tego ${rail ? "pociągu" : "pojazdu"}: skończył kursy na dziś, jedzie do zajezdni albo ma przerwę. Pozycja na mapie jest na żywo.`
          : rail
            ? "Brak stacji tego kursu."
            : "Brak przystanków tego kursu."}
      </p>
    {:else}
      <div class="px-3 pt-2" style:padding-bottom={SAFE_PAD}>
        <!-- the time left, the countdown right, the stop's delay under its name; the stops still ahead are cards 6 px
             apart, the passed ones lie flat and low on the sheet (a card fades out as the bus leaves it), the stop the
             course was opened from is tinted -->
        <ol class="stagger flex flex-col gap-1.5">
          {#each rawTimes as t, idx (`${t.index}-${idx}`)}
            {@const r = rowOf(t, idx)}
            {@const here = r.isCurrent && !r.canceled}
            {@const mins = r.left === Infinity || r.canceled ? null : Math.max(0, Math.round(r.left / 60))}
            <!-- --row-bg: the card's colour, which the hollow dot and the bus's ring take -->
            <li
              class="rounded-2xl bg-(--row-bg) transition-[background-color,box-shadow] duration-300 ease-out-soft {r.passed
                ? '[--row-bg:var(--color-surface)]'
                : r.selected
                  ? '[--row-bg:color-mix(in_srgb,var(--color-primary)_14%,var(--color-surface-2))]'
                  : '[--row-bg:var(--color-surface-2)]'}"
              style:box-shadow={here ? `inset 0 0 0 2px ${lineColor}` : "inset 0 0 0 2px transparent"}
            >
              <button
                type="button"
                disabled={!r.coord}
                onclick={() => r.coord && onFocusStop(r.coord)}
                class="tap-row flex w-full items-center rounded-[inherit] pl-2 pr-4 text-left {r.passed ? 'min-h-11' : 'min-h-14'} focus-visible:-outline-offset-2 {r.coord
                  ? 'hover:bg-tint/5 active:bg-tint/8'
                  : ''}"
              >
                <!-- the live time where known, else the plan -->
                <span
                  class="w-12 shrink-0 text-right tabular-nums transition-colors duration-300 ease-out-soft {r.passed ? 'text-[13.5px] leading-[18px]' : 'text-[15px] leading-5'} {r.canceled
                    ? 'text-text-faint line-through'
                    : r.passed
                      ? 'text-text-faint'
                      : here
                        ? 'font-[650] text-text'
                        : 'text-text'}">{r.clock}</span
                >

                <!-- rail: the travelled part at 45 %, the rest in the line colour; the live bus rides on it -->
                <span class="relative w-[34px] shrink-0 self-stretch" aria-hidden="true">
                  {#if !r.first}
                    <!-- the rail reaches 3 px into the 6 px gap, meeting the next card's -->
                    <span class="absolute -top-[3px] left-[15px] h-[calc(50%+3px)] w-1" style:background={railDim}>
                      <span
                        class="absolute inset-0 origin-bottom transition-transform duration-200 ease-out-soft"
                        style:transform="scaleY({1 - railScale(railPos - idx + 0.5)})"
                        style:background={lineColor}
                      ></span>
                    </span>
                  {/if}
                  {#if !r.last}
                    <span class="absolute -bottom-[3px] left-[15px] h-[calc(50%+3px)] w-1" style:background={railDim}>
                      <span
                        class="absolute inset-0 origin-bottom transition-transform duration-200 ease-out-soft"
                        style:transform="scaleY({1 - railScale(railPos - idx)})"
                        style:background={lineColor}
                      ></span>
                    </span>
                  {/if}
                  <span
                    class="absolute left-[10px] top-1/2 -mt-[7px] size-3.5 rounded-full border-[3px] transition-[background-color,border-color,box-shadow] duration-300 ease-out-soft"
                    style:background={here || (r.selected && !r.passed) ? lineColor : "var(--row-bg)"}
                    style:border-color={here ? "var(--row-bg)" : r.passed ? railDim : lineColor}
                    style:box-shadow={here ? `0 0 0 2px ${lineColor}` : undefined}
                  ></span>
                  {#if isLiveWithLoc && Math.round(railPos) === idx}
                    {@render bus(railPos - idx, r.passed)}
                  {/if}
                </span>

                <span class="ml-1 flex min-w-0 flex-1 items-center self-stretch">
                  <span class="min-w-0 flex-1 {r.passed ? 'py-2' : 'py-2.5'}">
                    <span
                      class="line-clamp-2 min-w-0 wrap-break-word transition-colors duration-300 ease-out-soft {r.passed
                        ? 'text-[13.5px] leading-[18px]'
                        : 'text-[15px] leading-5'} {here
                        ? 'font-[650]'
                        : r.selected && !r.passed && !r.canceled
                          ? 'font-semibold'
                          : 'font-[450]'} {r.canceled
                        ? 'text-text-faint line-through'
                        : r.passed
                          ? 'text-text-faint'
                          : 'text-text'}"
                    >
                      {displayStopName(r.coord?.onRequest ? withoutRequestTail(t.stop_name) : t.stop_name)}
                    </span>
                    <!-- request stop, then the stop's own delay (recorded once passed, forecast ahead), then the platform -->
                    {#if r.coord?.onRequest || r.status || r.delayText || r.plat}
                      {@const delay = r.status || r.delayText}
                      <span
                        class="mt-0.5 block truncate tabular-nums text-text-faint {r.passed ? 'text-[12px]' : 'text-[12.5px]'}"
                        >{#if r.coord?.onRequest}<RequestStopTag label dim={r.passed} />{delay || r.plat ? " · " : ""}{/if}{#if r.status}<span
                            class="text-late">{r.status}</span
                          >{:else if r.delayText}<span class={delayClass(r.rowDiff)}>{r.delayText}</span
                          >{/if}{delay && r.plat ? " · " : ""}{r.plat}</span
                      >
                    {/if}
                  </span>

                  {#if mins != null}
                    <span
                      class="ml-3 shrink-0 text-right tabular-nums {here
                        ? 'text-[14px] font-[650] text-text'
                        : 'text-[13px] text-text-mute'}"
                    >
                      {mins === 0 ? "teraz" : mins < 60 ? `za ${mins} min` : `za ${Math.floor(mins / 60)} h ${mins % 60} min`}
                    </span>
                  {/if}
                </span>
              </button>
            </li>
          {/each}
        </ol>
      </div>
    {/if}
  </div>
</BottomSheet>
